import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGeminiClient, DEFAULT_GEMINI_MODELS } from '../src/agent/gemini.ts';
import { createLlmClient, geminiModels } from '../src/agent/client.ts';
import { runTurn } from '../src/agent/run.ts';
import { newSession } from '../src/agent/session.ts';
import { createProductStore } from '../src/catalog/products.ts';
import { products as list, rules } from './helpers.ts';

const KEY = 'test-key-123';
// 준비한 응답을 차례로 돌려주고 받은 요청을 기록하는 가짜 fetch
const fakeFetch = (responses: { status?: number; body: unknown }[]) => {
  const calls: { url: string; headers: Record<string, string>; body: any }[] = [];
  let i = 0;
  const f = async (url: any, init: any) => {
    calls.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body) });
    const r = responses[Math.min(i++, responses.length - 1)];
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  };
  return Object.assign(f as unknown as typeof fetch, { calls });
};
const textReply = (text: string) => ({ body: { candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }] } });
const callReply = (name: string, args: unknown, extra: object = {}) =>
  ({ body: { candidates: [{ content: { role: 'model', parts: [{ functionCall: { name, args }, ...extra }] }, finishReason: 'STOP' }] } });
const tools = [{ name: 'quote', description: '견적', input_schema: {
  type: 'object', properties: { productIds: { type: 'array', items: { type: 'string' }, minItems: 1 } }, required: ['productIds'], additionalProperties: false } }];
const mk = (f: typeof fetch) => createGeminiClient({ apiKey: KEY, models: DEFAULT_GEMINI_MODELS, fetch: f });

test('요청 모양: 주소, 키 헤더, 시스템 프롬프트, 도구', async () => {
  const f = fakeFetch([textReply('네')]);
  const r = await mk(f).beta.messages.create({ model: 'claude-opus-5-5', max_tokens: 16000, system: '규칙', tools, messages: [{ role: 'user', content: '안녕' }] });
  assert.deepEqual(r, { stop_reason: 'end_turn', content: [{ type: 'text', text: '네' }] });
  const c = f.calls[0];
  assert.equal(c.url, `https://generativelanguage.googleapis.com/v1beta/models/${DEFAULT_GEMINI_MODELS[0]}:generateContent`);
  assert.deepEqual(DEFAULT_GEMINI_MODELS, ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash']);
  assert.equal(c.headers['x-goog-api-key'], KEY);
  assert.ok(!c.url.includes(KEY));
  assert.deepEqual(c.body.systemInstruction, { parts: [{ text: '규칙' }] });
  assert.deepEqual(c.body.contents, [{ role: 'user', parts: [{ text: '안녕' }] }]);
  const decl = c.body.tools[0].functionDeclarations[0];
  assert.deepEqual([decl.name, decl.description], ['quote', '견적']);
  assert.ok(!JSON.stringify(decl).includes('additionalProperties'));
  assert.equal(decl.parameters.properties.productIds.minItems, 1);
  assert.equal(c.body.generationConfig.maxOutputTokens, 16000);
  for (const k of ['betas', 'fallbacks', 'output_config', 'model', 'messages']) assert.ok(!(k in c.body), k);
});
test('gemini로 시작하는 모델 이름은 그대로 쓴다', async () => {
  const f = fakeFetch([textReply('네')]);
  await mk(f).beta.messages.create({ model: 'gemini-3.8-flash', messages: [{ role: 'user', content: 'x' }] });
  assert.ok(f.calls[0].url.endsWith('/models/gemini-3.8-flash:generateContent'));
  assert.ok(!('tools' in f.calls[0].body) && !('systemInstruction' in f.calls[0].body));
});
test('함수 호출을 tool_use로 바꾸고, 다음 요청에 원래 조각과 결과를 돌려보낸다', async () => {
  const f = fakeFetch([callReply('quote', { productIds: ['P001'] }, { thoughtSignature: 'SIG' }), textReply('끝')]);
  const client = mk(f);
  const first = await client.beta.messages.create({ tools, messages: [{ role: 'user', content: 'x' }] });
  assert.equal(first.stop_reason, 'tool_use');
  const use = first.content[0];
  assert.deepEqual([use.type, use.name, use.input], ['tool_use', 'quote', { productIds: ['P001'] }]);
  assert.equal(typeof use.id, 'string');
  await client.beta.messages.create({ tools, messages: [
    { role: 'user', content: 'x' },
    { role: 'assistant', content: first.content },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: use.id, content: '{"mode":"single"}' }] },
  ] });
  const sent = f.calls[1].body.contents;
  assert.deepEqual(sent[1], { role: 'model', parts: [{ functionCall: { name: 'quote', args: { productIds: ['P001'] } }, thoughtSignature: 'SIG' }] });
  assert.deepEqual(sent[2], { role: 'user', parts: [{ functionResponse: { name: 'quote', response: { mode: 'single' } } }] });
});
test('함수 호출 id가 있으면 결과에 같은 id를 붙이고, 오류와 글 결과도 객체로 싼다', async () => {
  const f = fakeFetch([{ body: { candidates: [{ content: { role: 'model', parts: [
    { functionCall: { id: 'c1', name: 'quote', args: {} } }, { functionCall: { id: 'c2', name: 'quote', args: {} } }] }, finishReason: 'STOP' }] } }, textReply('끝')]);
  const client = mk(f);
  const first = await client.beta.messages.create({ messages: [{ role: 'user', content: 'x' }] });
  assert.deepEqual(first.content.map((b: any) => b.id), ['c1', 'c2']);
  await client.beta.messages.create({ messages: [
    { role: 'user', content: 'x' }, { role: 'assistant', content: first.content },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: '없는 상품이에요', is_error: true },
                              { type: 'tool_result', tool_use_id: 'c2', content: '아직 계산할 수 없어요' }] }] });
  assert.deepEqual(f.calls[1].body.contents[2].parts, [
    { functionResponse: { id: 'c1', name: 'quote', response: { error: '없는 상품이에요' } } },
    { functionResponse: { id: 'c2', name: 'quote', response: { result: '아직 계산할 수 없어요' } } }]);
});
test('생각 조각은 답변 글에 넣지 않는다', async () => {
  const f = fakeFetch([{ body: { candidates: [{ content: { role: 'model', parts: [{ text: '속생각', thought: true }, { text: '답변' }] }, finishReason: 'STOP' }] } }]);
  const r = await mk(f).beta.messages.create({ messages: [{ role: 'user', content: 'x' }] });
  assert.deepEqual(r.content.filter((b: any) => b.type === 'text').map((b: any) => b.text), ['답변']);
});
test('막힌 요청은 refusal, 잘린 응답은 max_tokens', async () => {
  const blocked = await mk(fakeFetch([{ body: { promptFeedback: { blockReason: 'SAFETY' } } }])).beta.messages.create({ messages: [{ role: 'user', content: 'x' }] });
  assert.equal(blocked.stop_reason, 'refusal');
  const safety = await mk(fakeFetch([{ body: { candidates: [{ finishReason: 'SAFETY' }] } }])).beta.messages.create({ messages: [{ role: 'user', content: 'x' }] });
  assert.equal(safety.stop_reason, 'refusal');
  const cut = await mk(fakeFetch([{ body: { candidates: [{ content: { parts: [{ text: '잘' }] }, finishReason: 'MAX_TOKENS' }] } }])).beta.messages.create({ messages: [{ role: 'user', content: 'x' }] });
  assert.equal(cut.stop_reason, 'max_tokens');
  await assert.rejects(mk(fakeFetch([{ body: { candidates: [{ finishReason: 'MALFORMED_FUNCTION_CALL' }] } }])).beta.messages.create({ messages: [{ role: 'user', content: 'x' }] }), /MALFORMED_FUNCTION_CALL/);
});
test('HTTP 오류는 던지고 키를 흘리지 않는다', async () => {
  const f = fakeFetch([{ status: 400, body: { error: { message: `API key not valid: ${KEY}` } } }]);
  await assert.rejects(mk(f).beta.messages.create({ messages: [{ role: 'user', content: 'x' }] }), (e: Error) => e.message.includes('400') && !e.message.includes(KEY));
  assert.equal(f.calls.length, 1);
});
test('Gemini: 첫 모델이 429면 기다리지 않고 둘째 모델을 부른다', async () => {
  const f = fakeFetch([{ status: 429, body: {} }, textReply('네')]);
  const t0 = Date.now();
  const r = await mk(f).beta.messages.create({ messages: [{ role: 'user', content: 'x' }] });
  assert.ok(Date.now() - t0 < 50);
  assert.equal(r.stop_reason, 'end_turn');
  assert.deepEqual(f.calls.map(c => c.url.split('/models/')[1].split(':')[0]), DEFAULT_GEMINI_MODELS.slice(0, 2));
});
test('Gemini: 503 다음 429여도 세 번째 모델이 성공하면 돌려준다', async () => {
  const f = fakeFetch([{ status: 503, body: {} }, { status: 429, body: {} }, textReply('네')]);
  assert.equal((await mk(f).beta.messages.create({ messages: [{ role: 'user', content: 'x' }] })).stop_reason, 'end_turn');
  assert.equal(f.calls.length, 3);
});
test('Gemini: 모든 모델이 429면 던진다', async () => {
  const f = fakeFetch([{ status: 429, body: {} }]);
  await assert.rejects(mk(f).beta.messages.create({ messages: [{ role: 'user', content: 'x' }] }), /429/);
  assert.equal(f.calls.length, 3);
});
test('Gemini: 400이면 다음 모델을 부르지 않는다', async () => {
  const f = fakeFetch([{ status: 400, body: {} }, textReply('네')]);
  await assert.rejects(mk(f).beta.messages.create({ messages: [{ role: 'user', content: 'x' }] }), /400/);
  assert.equal(f.calls.length, 1);
});
test('Gemini: 모델 목록이 비면 기본 목록을 쓴다', async () => {
  const f = fakeFetch([{ status: 429, body: {} }, textReply('네')]);
  await createGeminiClient({ apiKey: KEY, models: [], fetch: f }).beta.messages.create({ messages: [{ role: 'user', content: 'x' }] });
  assert.equal(f.calls.length, 2);
});
test('GEMINI_MODELS는 쉼표로 나누고 다듬는다', () => {
  assert.deepEqual(geminiModels({ GEMINI_MODELS: ' a, b ,,c', GEMINI_MODEL: 'z' }), ['a', 'b', 'c']);
  assert.deepEqual(geminiModels({ GEMINI_MODEL: 'z' }), ['z']);
  assert.deepEqual(geminiModels({ GEMINI_MODELS: ' , ' }), DEFAULT_GEMINI_MODELS);
});
test('runTurn과 함께: 원단 찾기 도구를 돌리고 글로 끝난다', async () => {
  const f = fakeFetch([callReply('find_fabrics', { use: '아기 옷' }), textReply('이 원단들을 추천해요')]);
  const session = newSession('g', 'U1', new Date('2026-12-11T00:00:00Z'));
  const r = await runTurn({ client: mk(f), session, userText: '아기 원피스 만들고 싶어요', products: createProductStore(list), rules });
  assert.deepEqual([r.text, r.cards[0]?.type, r.failed], ['이 원단들을 추천해요', 'recommend', undefined]);
  assert.equal(f.calls[1].body.contents[2].parts[0].functionResponse.name, 'find_fabrics');
  assert.equal(f.calls[0].body.tools[0].functionDeclarations.length, 3);
});
test('제공자 고르기', async () => {
  await assert.rejects(createLlmClient({ LLM_PROVIDER: 'gemini' }), /GEMINI_API_KEY/);
  await assert.rejects(createLlmClient({ LLM_PROVIDER: 'gpt' }), /LLM_PROVIDER/);
  const g = await createLlmClient({ LLM_PROVIDER: 'gemini', GEMINI_API_KEY: KEY });
  assert.equal(g.provider, 'gemini');
  assert.equal((await createLlmClient({ ANTHROPIC_API_KEY: 'x' })).provider, 'claude');
});
test('geminiModels 기본값은 공유 배열이 아니라 복사본이다', () => {
  const m = geminiModels({});
  assert.deepEqual(m, DEFAULT_GEMINI_MODELS);
  assert.notEqual(m, DEFAULT_GEMINI_MODELS);
});

test('LLM_PROVIDER가 없으면 있는 열쇠로 정한다: Gemini 열쇠만 있으면 Gemini, 그 밖에는 Claude', async () => {
  assert.equal((await createLlmClient({ GEMINI_API_KEY: KEY })).provider, 'gemini');
  assert.equal((await createLlmClient({ LLM_PROVIDER: ' ', GEMINI_API_KEY: KEY })).provider, 'gemini');
  assert.equal((await createLlmClient({ GEMINI_API_KEY: KEY, ANTHROPIC_API_KEY: 'a' })).provider, 'claude');
  assert.equal((await createLlmClient({ ANTHROPIC_API_KEY: 'a' })).provider, 'claude');
  assert.equal((await createLlmClient({ LLM_PROVIDER: 'claude', GEMINI_API_KEY: KEY, ANTHROPIC_API_KEY: 'a' })).provider, 'claude');
});
