import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNvidiaClient } from '../eval/nvidia.ts';
import { createMeter } from '../eval/meter.ts';
import { clientFor, COMPARE_MODELS, keyNameOf } from '../eval/models.ts';
import { addResult, remaining, summarize, toMarkdown, type Result, type Run } from '../eval/record.ts';

const reply = (body: unknown, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });
const chat = (message: object, finish_reason = 'stop') => ({ choices: [{ message, finish_reason }], usage: { prompt_tokens: 10, completion_tokens: 3 } });
const ask = (f: unknown, params: object = {}) => createNvidiaClient({ apiKey: 'nv-key', model: 'nvidia/x', fetch: f as typeof fetch })
  .beta.messages.create({ messages: [{ role: 'user', content: '안녕' }], ...params });

test('NVIDIA: 대화·도구 기록을 OpenAI 모양으로 바꿔 보낸다', async () => {
  let sent: any, headers: any;
  await ask(async (_u: string, init: any) => { sent = JSON.parse(init.body); headers = init.headers; return reply(chat({ content: '네' })); }, {
    system: '규칙', max_tokens: 50, tools: [{ name: 'find', description: '찾기', input_schema: { type: 'object' } }],
    messages: [
      { role: 'user', content: '린넨' },
      { role: 'assistant', content: [{ type: 'text', text: '볼게요' }, { type: 'tool_use', id: 'c1', name: 'find', input: { q: '린넨' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: '1개' }] },
    ],
  });
  assert.equal(headers.authorization, 'Bearer nv-key');
  assert.equal(sent.model, 'nvidia/x');
  assert.deepEqual(sent.messages, [
    { role: 'system', content: '규칙' }, { role: 'user', content: '린넨' },
    { role: 'assistant', content: '볼게요', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'find', arguments: '{"q":"린넨"}' } }] },
    { role: 'tool', tool_call_id: 'c1', content: '1개' },
  ]);
  assert.deepEqual(sent.tools, [{ type: 'function', function: { name: 'find', description: '찾기', parameters: { type: 'object' } } }]);
});

test('NVIDIA: 답을 되돌려 바꾼다 (도구 호출, 깨진 값, 생각 빼기, 잘림)', async () => {
  const tool = (args: string) => chat({ content: null, tool_calls: [{ id: 'a', function: { name: 'find', arguments: args } }] }, 'tool_calls');
  assert.deepEqual(await ask(async () => reply(tool('{"q":1}'))), { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'a', name: 'find', input: { q: 1 } }] });
  assert.deepEqual((await ask(async () => reply(tool('{"q":')))).content[0].input, {});
  assert.deepEqual(await ask(async () => reply(chat({ content: '<think>음</think>\n네', reasoning_content: '음' }))), { stop_reason: 'end_turn', content: [{ type: 'text', text: '네' }] });
  assert.equal((await ask(async () => reply(chat({ content: '네' }, 'length')))).stop_reason, 'max_tokens');
});

test('NVIDIA: 오류 글에 열쇠가 남지 않는다', async () => {
  await assert.rejects(ask(async () => reply({ detail: 'bad nv-key' }, 401)), (e: Error) => /401/.test(e.message) && !e.message.includes('nv-key'));
});

test('재기: 한도에 걸리면 기다렸다 다시 부르고, 기다린 시간은 빼고 토큰을 센다', async () => {
  let clock = 0, n = 0;
  const waits: number[] = [];
  const m = createMeter({
    now: () => clock, sleep: async ms => { waits.push(ms); clock += ms; },
    fetch: (async () => { clock += 500; n++; return n === 1 ? reply({}, 429) : n === 2 ? reply({}, 503, { 'retry-after': '7' }) : reply({ usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 4, thoughtsTokenCount: 6 } }); }) as any,
  });
  assert.equal((await m.fetch('u', {})).status, 200);
  assert.deepEqual(waits, [10_000, 7_000]);
  assert.deepEqual(m.take(), { usage: { calls: 1, ms: 500, inputTokens: 20, outputTokens: 10 }, failure: null });
  assert.equal(m.take().usage.calls, 0);
});

test('재기: 잘못된 열쇠는 바로, 계속되는 한도는 네 번 기다린 뒤 호출 오류로 남긴다', async () => {
  for (const [status, waits] of [[401, 0], [429, 4]]) {
    let slept = 0;
    const m = createMeter({ sleep: async () => { slept++; }, fetch: (async () => reply({}, status)) as any });
    assert.equal((await m.fetch('u', {})).status, status);
    assert.equal(slept, waits);
    assert.equal(m.take().failure, `HTTP ${status}`);
  }
});

test('모델: 이름으로 열쇠를 고르고, 없으면 어느 열쇠인지 알려 준다', () => {
  assert.deepEqual([...new Set(COMPARE_MODELS.map(keyNameOf))].sort(), ['GEMINI_API_KEY', 'NVIDIA_API_KEY']);
  assert.throws(() => keyNameOf('gpt'), /모르는 모델/);
  assert.throws(() => clientFor('nvidia/x', {}, fetch), /NVIDIA_API_KEY/);
});

test('모델: Gemini는 한도에 걸려도 다른 모델로 넘어가지 않는다', async () => {
  const urls: string[] = [];
  const c = clientFor('gemini-a', { GEMINI_API_KEY: 'k' }, (async (u: string) => { urls.push(u); return reply({}, 429); }) as any);
  await assert.rejects(c.beta.messages.create({ model: 'auto', messages: [{ role: 'user', content: '안녕' }] }), /429/);
  assert.equal(urls.length, 1);
});

const result = (model: string, caseId: number, status: Result['status'], ms = 1000): Result => ({
  model, caseId, round: 1, status, problem: status === 'pass' ? null : '이유|있음', turns: [{ user: 'q', text: '답\n이에요', cards: [] }],
  usage: { calls: 1, ms, inputTokens: 1000, outputTokens: 5 }, at: '',
});
const mkRun = (): Run => ({ id: 'r1', startedAt: '', commit: 'abc', models: ['a', 'b'], caseIds: [1, 2], repeat: 1, results: [] });

test('기록: 호출 오류는 완료로 세지 않고, 이어 돌리면 다시 풀어 바꿔 넣는다', () => {
  const run = mkRun();
  [result('a', 1, 'pass', 1000), result('a', 2, 'fail', 3000), result('b', 1, 'error')].forEach(r => addResult(run, r));
  assert.deepEqual(remaining(run), [{ model: 'b', caseId: 1, round: 1 }, { model: 'b', caseId: 2, round: 1 }]);
  const [a, b] = summarize(run);
  assert.deepEqual([a.done, a.total, a.pass, a.errors, a.medianSec, a.inputTokens], [2, 2, 1, 0, 2, 2000]);
  assert.deepEqual([b.done, b.pass, b.errors], [0, 0, 1]);
  addResult(run, result('b', 1, 'pass'));
  assert.equal(run.results.length, 3);
  assert.equal(remaining(run).length, 1);
});

test('비교표: 몇 개 중 몇 개 완료, 모델별 통과율, 실패 이유', () => {
  const run = mkRun();
  [result('a', 1, 'pass'), result('a', 2, 'fail'), result('b', 1, 'error')].forEach(r => addResult(run, r));
  const md = toMarkdown(run, id => `문제${id}`);
  assert.match(md, /4개 중 2개 완료/);
  assert.match(md, /\| a \| 2\/2 \| 1 \| 50% \| 0 \| 1\.0초 \| 2,000 \| 10 \|/);
  assert.match(md, /\| 1 \| 문제1 \| 통과 \| 오류 \|/);
  assert.match(md, /\| 2 \| 문제2 \| \*\*실패\*\* \| - \|/);
  assert.match(md, /a · 2번\*\*: 이유\\\|있음\n  - 마지막 답: 답 이에요/);
});
