import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createToss } from '../src/shop/toss.ts';
import { realDeps } from '../src/entry/deps.ts';
import { HttpError } from '../src/http/app.ts';

type Sent = { url: string; init: RequestInit };
/** 보낸 요청을 기록하고 정한 응답을 돌려주는 가짜 fetch */
function fakeFetch(reply: () => Response | Promise<Response>): { f: typeof fetch; sent: Sent[] } {
  const sent: Sent[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    sent.push({ url: String(url), init: init ?? {} });
    return reply();
  }) as typeof fetch;
  return { f, sent };
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const headers = (s: Sent) => new Headers(s.init.headers);

test('createToss: Basic 헤더는 base64("sk:")이고 실패 응답은 ok:false로 돌려준다', async () => {
  const ok = fakeFetch(() => json(200, { paymentKey: 'pk', method: '카드', approvedAt: '2026-12-15T10:05:00+09:00', status: 'DONE' }));
  const toss = createToss({ secretKey: 'test_sk_abc', fetch: ok.f });
  const r = await toss.confirm({ paymentKey: 'pk', orderId: 'OABCDEFGHJKLM', amount: 10000, idempotencyKey: 'confirm-OABCDEFGHJKLM-pk' });
  assert.deepEqual(r, { ok: true, method: '카드', approvedAt: '2026-12-15T10:05:00+09:00', raw: { paymentKey: 'pk', method: '카드', approvedAt: '2026-12-15T10:05:00+09:00', status: 'DONE' } });
  const s = ok.sent[0];
  assert.equal(s.url, 'https://api.tosspayments.com/v1/payments/confirm');
  assert.equal(s.init.method, 'POST');
  assert.equal(headers(s).get('authorization'), 'Basic ' + Buffer.from('test_sk_abc:').toString('base64'));
  assert.equal(headers(s).get('content-type'), 'application/json');
  assert.equal(headers(s).get('idempotency-key'), 'confirm-OABCDEFGHJKLM-pk');
  assert.deepEqual(JSON.parse(s.init.body as string), { paymentKey: 'pk', orderId: 'OABCDEFGHJKLM', amount: 10000 });
  assert.ok(s.init.signal instanceof AbortSignal, '10초 제한 신호를 붙인다');

  const bad = fakeFetch(() => json(400, { code: 'REJECT_CARD_PAYMENT', message: '한도초과 혹은 잔액부족으로 결제에 실패했습니다.' }));
  const r2 = await createToss({ secretKey: 'test_sk_abc', fetch: bad.f }).confirm({ paymentKey: 'pk', orderId: 'OABCDEFGHJKLM', amount: 10000 });
  assert.deepEqual(r2, { ok: false, code: 'REJECT_CARD_PAYMENT', message: '한도초과 혹은 잔액부족으로 결제에 실패했습니다.' });
  assert.equal(headers(bad.sent[0]).get('idempotency-key'), null, '멱등 키를 주지 않으면 헤더도 없다');
});

test('createToss: 취소는 paymentKey 주소로 보내고 Idempotency-Key 헤더를 붙인다', async () => {
  const ok = fakeFetch(() => json(200, { paymentKey: 'pk/1', status: 'PARTIAL_CANCELED' }));
  const toss = createToss({ secretKey: 'test_sk_abc', fetch: ok.f });
  const r = await toss.cancel({ paymentKey: 'pk/1', cancelAmount: 5000, cancelReason: '품절', idempotencyKey: 'soldout-IABCDEFGHJKLM' });
  assert.deepEqual(r, { ok: true, raw: { paymentKey: 'pk/1', status: 'PARTIAL_CANCELED' } });
  const s = ok.sent[0];
  assert.equal(s.url, 'https://api.tosspayments.com/v1/payments/pk%2F1/cancel');
  assert.equal(headers(s).get('idempotency-key'), 'soldout-IABCDEFGHJKLM');
  assert.deepEqual(JSON.parse(s.init.body as string), { cancelAmount: 5000, cancelReason: '품절' });
});

test('createToss: 네트워크 오류는 NETWORK, JSON이 아닌 응답은 BAD_RESPONSE', async () => {
  const down = fakeFetch(() => { throw new TypeError('fetch failed'); });
  assert.deepEqual(await createToss({ secretKey: 'test_sk_abc', fetch: down.f }).cancel({ paymentKey: 'pk', cancelAmount: 1, cancelReason: '품절' }),
    { ok: false, code: 'NETWORK', message: '결제 서버에 연결하지 못했어요' });
  const html = fakeFetch(() => new Response('<html>502 Bad Gateway</html>', { status: 502 }));
  assert.deepEqual(await createToss({ secretKey: 'test_sk_abc', fetch: html.f }).confirm({ paymentKey: 'pk', orderId: 'OABCDEFGHJKLM', amount: 1 }),
    { ok: false, code: 'BAD_RESPONSE', message: '결제 서버 응답을 읽지 못했어요' });
  // 2xx라도 읽지 못하면 성공으로 보지 않는다 (같은 멱등 키로 다시 하면 토스가 처음 결과를 준다)
  const empty = fakeFetch(() => new Response('', { status: 200 }));
  assert.equal((await createToss({ secretKey: 'test_sk_abc', fetch: empty.f }).confirm({ paymentKey: 'pk', orderId: 'OABCDEFGHJKLM', amount: 1 })).ok, false);
  // 코드·메시지가 없는 실패 응답
  const odd = fakeFetch(() => json(500, { what: 1 }));
  const r = await createToss({ secretKey: 'test_sk_abc', fetch: odd.f }).confirm({ paymentKey: 'pk', orderId: 'OABCDEFGHJKLM', amount: 1 });
  assert.deepEqual(r, { ok: false, code: 'HTTP_500', message: '결제 서버에서 문제가 생겼어요' });
});

test('createToss: test_로 시작하는 열쇠만 받는다 (빈 열쇠·live_·그 밖은 만들 때 거절하고, 오류에 열쇠를 담지 않는다)', () => {
  for (const key of ['', 'live_sk_secret123', 'sk_secret123', ' test_sk_secret123', 'TEST_sk_secret123']) {
    assert.throws(() => createToss({ secretKey: key }), (e: unknown) => e instanceof Error && !e.message.includes('secret123'), JSON.stringify(key));
  }
  assert.doesNotThrow(() => createToss({ secretKey: 'test_sk_abc' }));
});

test('realDeps.toss: 열쇠가 없거나 test_ 열쇠가 아니면 쓰는 순간 503', async () => {
  const is503 = (e: unknown) => e instanceof HttpError && e.status === 503;
  assert.throws(() => realDeps({}).toss.confirm, is503);
  const orig = console.error;
  const logged: string[] = [];
  console.error = (...a: unknown[]) => { logged.push(a.join(' ')); };
  try {
    assert.throws(() => realDeps({ TOSS_SECRET_KEY: 'live_sk_secret123' }).toss.cancel, is503);
    assert.throws(() => realDeps({ TOSS_SECRET_KEY: 'sk_secret123' }).toss.confirm, is503);
  } finally { console.error = orig; }
  assert.ok(logged.length > 0 && logged.every(l => !l.includes('secret123')), '로그에 열쇠가 없다');
  assert.equal(typeof realDeps({ TOSS_SECRET_KEY: 'test_sk_abc' }).toss.confirm, 'function');
});
