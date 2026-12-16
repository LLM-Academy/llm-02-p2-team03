// 첫 AI 모델이 답 없이 멈춰도 다음 모델로 넘어가는지 (2026-12-16: 가게 정보 말로 채우기가 30초 뒤 504 로 끝났다)
import { test } from 'node:test';
import assert from 'node:assert/strict';

async function run(hangs: (model: string) => boolean) {
  const env = { GEMINI_API_KEY: 'x', SUPABASE_URL: 'https://sb.test', SUPABASE_SECRET_KEY: 's' };
  const oldEnv = { ...process.env }, oldFetch = globalThis.fetch, oldTimeout = AbortSignal.timeout;
  const waits: number[] = [];
  const J = (o: unknown) => new Response(JSON.stringify(o));
  Object.assign(process.env, env);
  AbortSignal.timeout = (ms: number) => { waits.push(ms); const c = new AbortController(); setTimeout(() => c.abort(new DOMException('시간 초과', 'TimeoutError')), 5); return c.signal; };
  globalThis.fetch = (async (u: string | URL | Request, o: RequestInit = {}) => {
    const url = String(u);
    if (url.includes('/auth/v1/user')) return J({ id: 'u1' });
    if (url.includes('profiles')) return J([{ role: 'merchant', store_id: 'S01', name: '가게' }]);
    if (hangs(url)) return new Promise<Response>((_, no) => { if (!o.signal) return no(new Error('제한 시간이 없어요')); o.signal.addEventListener('abort', () => no(o.signal!.reason)); });
    return J({ candidates: [{ content: { parts: [{ text: '{"name":"한올상회"}' }] } }] });
  }) as typeof fetch;
  try {
    // @ts-expect-error 버셀 함수(mjs)에는 타입이 없다
    const { default: handler } = await import('../../api/analyze.mjs');
    let status = 0, body: any;
    const res = { status(s: number) { status = s; return res; }, json(b: unknown) { body = b; return res; }, setHeader() {} };
    await handler({ method: 'POST', headers: { authorization: 'Bearer t' }, body: { mode: 'shop', said: '한올상회예요' } }, res);
    return { status, body, waits };
  } finally { process.env = oldEnv; globalThis.fetch = oldFetch; AbortSignal.timeout = oldTimeout; }
}

test('가게 정보는 빠른 모델을 먼저 부른다', async () => {
  const r = await run(() => false);
  assert.equal(r.status, 200);
  assert.match(r.body.model, /lite/);
  assert.equal(r.waits.length, 1);
});

test('첫 모델이 멈추면 다음 모델이 가게 정보를 채운다', async () => {
  const r = await run(u => u.includes('lite'));
  assert.equal(r.status, 200);
  assert.equal(r.body.data.name, '한올상회');
});

test('모델이 모두 멈춰도 함수 제한(30초) 전에 안내를 돌려준다', async () => {
  const r = await run(() => true);
  assert.equal(r.status, 429);
  assert.equal(r.body.error, 'busy');
  assert.ok(r.waits.every(ms => ms > 0 && ms < 30_000) && r.waits[0] < 15_000);
});
