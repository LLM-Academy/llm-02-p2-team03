import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runTurn, explainCounter, FAIL_TEXT, type LlmClient } from '../src/agent/run.ts';
import { buildSystemPrompt } from '../src/agent/prompt.ts';
import { newSession } from '../src/agent/session.ts';
import { createProductStore, MATERIALS, USES } from '../src/store/products.ts';
import { newRequest, merchantRespond } from '../src/quote/transitions.ts';
import { calcQuote } from '../src/calc/quote.ts';
import { P, products as list, rules } from './helpers.ts';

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

test('도구를 실행하고 결과를 한 메시지로 돌려보낸 뒤 텍스트로 끝난다', async () => {
  const c = fake([
    { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'find_fabrics', input: { use: '아기 옷' } }] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: '이 원단들을 추천해요' }] },
  ]);
  const session = newSession('s1');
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
  await runTurn({ client: c, session: newSession('s'), userText: 'hi', products, rules });
  const p = c.calls[0];
  assert.equal(p.model, 'claude-opus-5-5');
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
  await runTurn({ client: c, session: newSession('s'), userText: 'x', products, rules });
  assert.deepEqual(c.calls[1].messages.at(-1).content.map((b: any) => b.is_error), [true, true]);
});
test('refusal이면 도구를 실행하지 않고 실패 문구', async () => {
  const c = fake([{ stop_reason: 'refusal', content: [{ type: 'tool_use', id: 't1', name: 'find_fabrics', input: { use: '커튼' } }] }]);
  const session = newSession('s');
  const r = await runTurn({ client: c, session, userText: 'x', products, rules });
  assert.deepEqual([r.failed, r.text, r.cards.length], ['refusal', FAIL_TEXT, 0]);
  assert.equal(session.conditions, undefined);
  assert.equal(session.messages.length, 0);
});
test('도구 호출이 8번을 넘으면 멈춘다', async () => {
  const loop = { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't', name: 'find_fabrics', input: { use: '커튼' } }] };
  const c = fake(Array(20).fill(loop));
  const session = newSession('s');
  const r = await runTurn({ client: c, session, userText: 'x', products, rules });
  assert.equal(r.failed, 'too_many_steps');
  assert.equal(c.calls.length, 8);
  assert.equal(session.messages.length, 0);
});
test('API 오류 뒤에도 세션이 다음 턴에 쓸 수 있는 상태다', async () => {
  const session = newSession('s');
  const r = await runTurn({ client: boom, session, userText: 'x', products, rules });
  assert.deepEqual([r.failed, r.text], ['api_error', FAIL_TEXT]);
  assert.equal(session.messages.length, 0);
});
test('max_tokens로 잘리면 실패로 본다', async () => {
  const c = fake([{ stop_reason: 'max_tokens', content: [{ type: 'tool_use', id: 't1', name: 'find_fabrics', input: {} }] }]);
  const r = await runTurn({ client: c, session: newSession('s'), userText: 'x', products, rules });
  assert.equal(r.failed, 'api_error');
});
test('재제안 설명: 실패하면 코드가 만든 문장', async () => {
  const q = newRequest({
    id: 'Q1', user: { id: 'U1', role: 'customer', name: '손님' }, sessionId: 's', product: P('P001'), itemText: '아기 원피스',
    inputs: { type: 'clothes', item: '아기 원피스', size: 90, count: 1 }, quote: calcQuote(110, P('P001')), now: new Date('2026-12-15T01:00:00Z'),
  });
  const counteredTo3Ma = merchantRespond(q, { kind: 'counter', buyMa: 3, reason: '이 제품은 원단이 더 들어요', readyIn: '오늘' });
  const text = await explainCounter({ client: boom, request: counteredTo3Ma });
  assert.ok(text.includes('3마') && text.includes('15,000원'));
  const c = fake([{ stop_reason: 'end_turn', content: [{ type: 'text', text: '사장님이 1마 더 필요하다고 하셨어요.' }] }]);
  assert.equal(await explainCounter({ client: c, request: counteredTo3Ma }), '사장님이 1마 더 필요하다고 하셨어요.');
  assert.ok(c.calls[0].messages[0].content.includes('15000') && !('tools' in c.calls[0]));
});
test('시스템 프롬프트에 핵심 규칙이 있다', () => {
  const s = buildSystemPrompt({ materials: MATERIALS, uses: USES, supportedItems: ['아기 원피스', '파우치', '창문 커튼'] });
  for (const k of ['뼘', '사장님 확인 전 예상 금액', '[고객 확인 완료]', '필요한 양 계산이 아직 안 돼요', '맞는 원단이 아직 등록되어 있지 않아요', '가방', 'direct']) assert.ok(s.includes(k), k);
});
