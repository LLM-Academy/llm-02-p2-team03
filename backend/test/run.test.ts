import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runTurn, explainCounter, FAIL_TEXT, cleanReply, type LlmClient } from '../src/agent/run.ts';
import { messagesForView } from '../src/routes/quote.ts';
import { buildSystemPrompt } from '../src/agent/prompt.ts';
import { newSession } from '../src/agent/session.ts';
import { createProductStore, MATERIALS, USES } from '../src/catalog/products.ts';
import { newRequest, merchantRespond } from '../src/quote/transitions.ts';
import { calcQuote } from '../src/calc/quote.ts';
import { P, products as list, rules } from './helpers.ts';

const NOW = new Date('2026-12-11T00:00:00Z');
const products = createProductStore(list);
const fake = (responses: { stop_reason: string; content: any[] }[]) => {
  const calls: any[] = [];
  let i = 0;
  const client: LlmClient = { beta: { messages: { create: async (params: object) => {
    calls.push(structuredClone(params));
    return responses[i++];
  } } } };
  return Object.assign(client, { calls });
};
const boom: LlmClient = { beta: { messages: { create: async () => { throw new Error('boom'); } } } };
/** 일부러 낸 오류의 로그를 화면에 찍지 않는다 */
async function muted<T>(fn: () => Promise<T>): Promise<T> {
  const orig = console.error;
  console.error = () => {};
  try { return await fn(); } finally { console.error = orig; }
}

test('도구를 실행하고 결과를 한 메시지로 돌려보낸 뒤 텍스트로 끝난다', async () => {
  const c = fake([
    { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'find_fabrics', input: { use: '아기 옷' } }] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: '이 원단들을 추천해요' }] },
  ]);
  const session = newSession('s1', 'U1', NOW);
  const r = await runTurn({ client: c, session, userText: '아기 원피스 만들고 싶어요', products, rules });
  assert.equal(r.text, '이 원단들을 추천해요');
  assert.equal(r.cards[0].type, 'recommend');
  const second = c.calls[1].messages;
  assert.equal(second.at(-1).role, 'user');
  assert.deepEqual(second.at(-1).content.map((b: any) => [b.type, b.tool_use_id]), [['tool_result', 't1']]);
  assert.equal(session.messages.length, 4);
});
test('요청 모양', async () => {
  const c = fake([{ stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }] }]);
  await runTurn({ client: c, session: newSession('s', 'U1', NOW), userText: 'hi', products, rules });
  const p = c.calls[0];
  assert.equal(p.model, 'auto');
  assert.equal(p.fallbacks, 'default');
  assert.equal(p.max_tokens, 16000);
  assert.deepEqual(p.output_config, { effort: 'medium' });
  assert.deepEqual(p.betas, ['server-side-fallback-2026-07-01']);
  assert.deepEqual(p.tools.map((t: any) => t.name), ['find_fabrics', 'check_inputs', 'quote']);
  assert.deepEqual(Object.keys(p.tools[0]).sort(), ['description', 'input_schema', 'name']);
  assert.ok(p.system.includes('해요체'));
  assert.ok(!('tool_choice' in p) && !('thinking' in p) && !('temperature' in p));
});
test('도구 오류는 is_error로 돌려보낸다', async () => {
  const c = fake([
    { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'quote', input: { productIds: ['P001'] } },
                                         { type: 'tool_use', id: 't2', name: 'nope', input: {} }] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: '확인 카드를 봐 주세요' }] },
  ]);
  await runTurn({ client: c, session: newSession('s', 'U1', NOW), userText: 'x', products, rules });
  assert.deepEqual(c.calls[1].messages.at(-1).content.map((b: any) => b.is_error), [true, true]);
});
test('refusal이면 도구를 실행하지 않고 실패 문구', async () => {
  const c = fake([{ stop_reason: 'refusal', content: [{ type: 'tool_use', id: 't1', name: 'find_fabrics', input: { use: '커튼' } }] }]);
  const session = newSession('s', 'U1', NOW);
  const r = await runTurn({ client: c, session, userText: 'x', products, rules });
  assert.deepEqual([r.failed, r.text, r.cards.length], ['refusal', FAIL_TEXT, 0]);
  assert.equal(session.conditions, undefined);
  assert.equal(session.messages.length, 0);
});
test('도구 호출이 8번을 넘으면 멈춘다', async () => {
  const loop = { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't', name: 'find_fabrics', input: { use: '커튼' } }] };
  const c = fake(Array(20).fill(loop));
  const session = newSession('s', 'U1', NOW);
  const r = await runTurn({ client: c, session, userText: 'x', products, rules });
  assert.equal(r.failed, 'too_many_steps');
  assert.equal(c.calls.length, 8);
  assert.equal(session.messages.length, 0);
});
test('API 오류 뒤에도 세션이 다음 턴에 쓸 수 있는 상태다', async () => {
  const session = newSession('s', 'U1', NOW);
  const r = await muted(() => runTurn({ client: boom, session, userText: 'x', products, rules }));
  assert.deepEqual([r.failed, r.text], ['api_error', FAIL_TEXT]);
  assert.equal(session.messages.length, 0);
});
test('max_tokens로 잘리면 실패로 본다', async () => {
  const c = fake([{ stop_reason: 'max_tokens', content: [{ type: 'tool_use', id: 't1', name: 'find_fabrics', input: {} }] }]);
  const r = await runTurn({ client: c, session: newSession('s', 'U1', NOW), userText: 'x', products, rules });
  assert.equal(r.failed, 'api_error');
});
test('재제안 설명: 실패하면 코드가 만든 문장', async () => {
  const q = newRequest({
    id: 'Q1', user: { id: 'U1', role: 'customer', name: '손님' }, sessionId: 's', product: P('P001'), itemText: '아기 원피스',
    inputs: { type: 'clothes', item: '아기 원피스', size: 90, count: 1 }, quote: calcQuote(110, P('P001')), now: new Date('2026-12-15T01:00:00Z'),
  });
  const counteredTo3Ma = merchantRespond(q, { kind: 'counter', buyMa: 3, reason: '이 제품은 원단이 더 들어요', readyIn: '오늘' });
  const text = await muted(() => explainCounter({ client: boom, request: counteredTo3Ma }));
  assert.ok(text.includes('3마') && text.includes('15,000원'));
  const c = fake([{ stop_reason: 'end_turn', content: [{ type: 'text', text: '사장님이 1마 더 필요하다고 하셨어요.' }] }]);
  assert.equal(await explainCounter({ client: c, request: counteredTo3Ma }), '사장님이 1마 더 필요하다고 하셨어요.');
  assert.ok(c.calls[0].messages[0].content.includes('15000') && !('tools' in c.calls[0]));
});
test('시스템 프롬프트에 핵심 규칙이 있다', () => {
  const s = buildSystemPrompt({ materials: MATERIALS, uses: USES, supportedItems: ['아기 원피스', '파우치', '창문 커튼'] });
  for (const k of ['뼘', '사장님 확인 전 예상 금액', '[고객 확인 완료]', '필요한 양 계산이 아직 안 돼요', '맞는 원단이 아직 등록되어 있지 않아요', '가방', 'direct']) assert.ok(s.includes(k), k);
});
test('find_fabrics를 부르면 용도와 소재 단어가 searches에 들어간다', async () => {
  const c = fake([
    { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'find_fabrics', input: { use: '아기 옷', materials: ['면', ' 면 '] } }] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: '추천해요' }] },
  ]);
  const r = await runTurn({ client: c, session: newSession('s', 'U1', NOW), userText: '아기 옷 원단 찾아요', products, rules });
  assert.deepEqual(r.searches, [{ word: '아기 옷', kind: 'use' }, { word: '면', kind: 'material' }]);
});
test('실패한 턴은 메시지를 되돌리고 searches가 비어 있다', async () => {
  const c = fake([
    { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'find_fabrics', input: { use: '아기 옷' } }] },
    { stop_reason: 'refusal', content: [] },
  ]);
  const session = newSession('s', 'U1', NOW);
  const r = await runTurn({ client: c, session, userText: 'x', products, rules });
  assert.deepEqual([r.failed, r.searches, session.messages.length], ['refusal', [], 0]);
});
test('모르는 블록은 저장하지 않는다', async () => {
  const c = fake([{ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '속생각', signature: 's' }, { type: 'text', text: '네' }] }]);
  const session = newSession('s', 'U1', NOW);
  await runTurn({ client: c, session, userText: 'x', products, rules });
  assert.deepEqual(session.messages.at(-1), { role: 'assistant', content: [{ type: 'text', text: '네' }] });
});
test('실패한 턴은 conditions·itemText 같은 세션 칸도 되돌린다', async () => {
  const loop = { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't', name: 'find_fabrics', input: { use: '커튼', item: '창문 커튼' } }] };
  const c = fake([loop, { stop_reason: 'refusal', content: [] }]);
  const session = newSession('s', 'U1', NOW);
  session.itemText = '파우치';
  session.conditions = { use: '아기 옷' } as any;
  const r = await runTurn({ client: c, session, userText: 'x', products, rules });
  assert.equal(r.failed, 'refusal');
  assert.equal(session.itemText, '파우치');
  assert.deepEqual(session.conditions, { use: '아기 옷' });
  assert.equal(session.messages.length, 0);
  const fresh = newSession('s2', 'U1', NOW);
  await runTurn({ client: fake([loop, { stop_reason: 'refusal', content: [] }]), session: fresh, userText: 'x', products, rules });
  assert.equal('conditions' in fresh && fresh.conditions !== undefined, false);
  assert.equal(fresh.itemText, undefined);
});
test('provider용 _part는 저장되고 다음 요청에도 실린다', async () => {
  const part = { functionCall: { name: 'find_fabrics', args: { use: '아기 옷' } }, thoughtSignature: 'SIG' };
  const c = fake([
    { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'find_fabrics', input: { use: '아기 옷' }, _part: part }] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: '끝' }] },
  ]);
  const session = newSession('s', 'U1', NOW);
  await runTurn({ client: c, session, userText: 'x', products, rules });
  assert.deepEqual((session.messages[1].content as any[])[0]._part, part);
  assert.deepEqual(c.calls[1].messages[1].content[0]._part, part);
});
test('남는 블록이 없는 응답은 실패한 턴이다', async () => {
  const c = fake([{ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '..', signature: 's' }] }]);
  const session = newSession('s', 'U1', NOW);
  const r = await runTurn({ client: c, session, userText: 'x', products, rules });
  assert.deepEqual([r.failed, r.text, session.messages.length], ['api_error', FAIL_TEXT, 0]);
});

test('도우미 답에 내부 표시 글자([고객 확인 완료])가 섞여 와도 손님에게는 보이지 않는다', async () => {
  const c = fake([{ stop_reason: 'end_turn', content: [{ type: 'text', text: '[고객 확인 완료] 원단은 20수 면 평직이고, 아기 원피스 90 사이즈 1벌이에요.' }] }]);
  const session = newSession('s-mark', 'U1', NOW);
  const r = await runTurn({ client: c, session, userText: '이 원단으로 볼게요', products, rules });
  assert.equal(r.text, '원단은 20수 면 평직이고, 아기 원피스 90 사이즈 1벌이에요.');
  // 지난 대화를 다시 읽을 때도 같다. 손님 쪽 글은 그대로 둔다(화면이 따로 감춘다).
  const view = messagesForView([
    { role: 'user', content: '[고객 확인 완료] 고른 원단: P001' },
    ...session.messages.slice(-1),
    { role: 'assistant', content: '네, [고객 확인 완료]  확인했어요.' },
  ]);
  assert.deepEqual(view.map(m => m.text), ['[고객 확인 완료] 고른 원단: P001', '원단은 20수 면 평직이고, 아기 원피스 90 사이즈 1벌이에요.', '네, 확인했어요.']);
  assert.equal(cleanReply('[고객 확인 완료]'), '');
});

test('제품과 크기를 한 번에 말했는데 모델이 추천을 빠뜨리면 추천 카드를 채운다 (2026-12-17)', async () => {
  const size = { type: 'clothes', item: '아기 원피스', size: 90, count: 1 };
  const turns = () => [
    { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'check_inputs', input: size }] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: '확인 카드를 봐 주세요' }] },
  ];
  const userText = '90 사이즈 아기 원피스 한 벌 만들래요';
  const session = newSession('s', 'U1', NOW);
  const r = await runTurn({ client: fake(turns()), session, userText, products, rules });
  assert.deepEqual(r.cards.map(c => c.type), ['confirm', 'recommend']);
  assert.equal(session.conditions?.use, '아기 옷');
  // 이미 추천했거나 원단을 골랐으면 다시 내지 않는다
  assert.deepEqual((await runTurn({ client: fake(turns()), session, userText, products, rules })).cards.map(c => c.type), ['confirm']);
  const picked = { ...newSession('s', 'U1', NOW), selectedProductIds: ['P001'] };
  assert.deepEqual((await runTurn({ client: fake(turns()), session: picked, userText, products, rules })).cards.map(c => c.type), ['confirm']);
});
