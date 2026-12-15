import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { route, needMerchant, parse, HttpError } from '../src/http/app.ts';
import { fakeAuth } from '../src/auth/auth.ts';
import { QuoteError } from '../src/quote/transitions.ts';
import { SessionConflict, DuplicateQuoteForSession } from '../src/repo/repo.ts';

const auth = fakeAuth([{ id: 'u1', role: 'customer', name: '손님' }, { id: 'm1', role: 'merchant', storeId: 'S01', name: '사장' }, { id: 'a1', role: 'admin', name: '관리자' }]);
const app = route(auth, {
  'GET /me': c => c.user,
  'GET /health': () => ({ ok: true }),
  'POST /quotes/:id/merchant': c => { needMerchant(c.user); return { id: c.params.id }; },
  'POST /echo': c => parse(z.object({ n: z.number() }), c.req.body),
  'GET /http': () => { throw new HttpError(418, '차예요'); },
  'GET /q/nf': () => { throw new QuoteError('not_found', '없어요'); },
  'GET /q/bs': () => { throw new QuoteError('bad_state', '상태가 달라요'); },
  'GET /q/inv': () => { throw new QuoteError('invalid', '값이 틀려요'); },
  'GET /boom': () => { throw new Error('secret detail'); },
  'GET /sc': () => { throw new SessionConflict('s1'); },
  'GET /dq': () => { throw new DuplicateQuoteForSession('s1'); },
}, { public: ['GET /health'] });

const get = (path: string, token?: string) => app({ method: 'GET', path, body: undefined, token });

test('토큰이 없으면 401', async () => assert.equal((await app({ method: 'GET', path: '/me', body: undefined })).status, 401));
test('틀린 토큰도 401', async () => assert.equal((await get('/me', 'zzz')).status, 401));
test('토큰이 맞으면 회원을 넣어 준다', async () => assert.equal(((await app({ method: 'GET', path: '/me', body: undefined, token: 'u1' })).json as any).id, 'u1'));
test('손님이 상인 경로를 부르면 403', async () => assert.equal((await app({ method: 'POST', path: '/quotes/Q1/merchant', body: {}, token: 'u1' })).status, 403));
test('경로의 :id를 꺼낸다', async () => assert.deepEqual((await app({ method: 'POST', path: '/quotes/Q1/merchant', body: {}, token: 'm1' })).json, { id: 'Q1' }));
test('경로의 :id는 주소 인코딩을 푼다', async () => assert.deepEqual((await app({ method: 'POST', path: '/quotes/a%20b/merchant', body: {}, token: 'm1' })).json, { id: 'a b' }));
test('공개 경로는 토큰 없이 200', async () => {
  const r = await get('/health');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true });
});
test('공개가 아닌 경로는 공개 목록이 있어도 401', async () => assert.equal((await get('/me')).status, 401));
test('없는 경로는 404, json.error 글자가 있다', async () => {
  const r = await get('/nope', 'u1');
  assert.equal(r.status, 404);
  assert.equal(typeof (r.json as any).error, 'string');
});
test('HttpError는 그 상태와 글자로', async () => {
  const r = await get('/http', 'u1');
  assert.equal(r.status, 418);
  assert.deepEqual(r.json, { error: '차예요' });
});
test('QuoteError는 not_found 404, bad_state 409, invalid 400', async () => {
  assert.equal((await get('/q/nf', 'u1')).status, 404);
  assert.equal((await get('/q/bs', 'u1')).status, 409);
  const r = await get('/q/inv', 'u1');
  assert.equal(r.status, 400);
  assert.deepEqual(r.json, { error: '값이 틀려요' });
});
test('SessionConflict와 DuplicateQuoteForSession은 409 읽기 전용 문구이고 로그를 남기지 않는다', async () => {
  const orig = console.error;
  let logged = 0;
  console.error = () => { logged++; };
  try {
    for (const p of ['/sc', '/dq']) {
      assert.deepEqual(await get(p, 'u1'), { status: 409, json: { error: '견적을 요청한 대화는 이어 쓸 수 없어요' } }, p);
    }
    assert.equal(logged, 0);
  } finally { console.error = orig; }
});
test('parse가 틀리면 400', async () => {
  const r = await app({ method: 'POST', path: '/echo', body: { n: 'x' }, token: 'u1' });
  assert.equal(r.status, 400);
  assert.match((r.json as any).error, /^요청 내용을 다시 확인해 주세요: n/);
  assert.deepEqual((await app({ method: 'POST', path: '/echo', body: { n: 3 }, token: 'u1' })).json, { n: 3 });
});
test('모르는 오류는 500이고 글자는 "서버에서 문제가 생겼어요"', async () => {
  const orig = console.error;
  const logged: unknown[][] = [];
  console.error = (...a: unknown[]) => { logged.push(a); };
  try {
    const r = await get('/boom', 'u1');
    assert.equal(r.status, 500);
    assert.deepEqual(r.json, { error: '서버에서 문제가 생겼어요' });
    assert.equal(logged.length, 1);
  } finally {
    console.error = orig;
  }
});

test('주소 인코딩이 잘못되면 400이고 로그를 남기지 않는다', async () => {
  const orig = console.error;
  let logged = 0;
  console.error = () => { logged++; };
  try {
    const r = await app({ method: 'POST', path: '/quotes/%zz/merchant', body: {}, token: 'm1' });
    assert.equal(r.status, 400);
    assert.deepEqual(r.json, { error: '주소 형식이 올바르지 않아요' });
    assert.equal(logged, 0);
  } finally {
    console.error = orig;
  }
});

test('관리자 계정은 손님·상인용 경로를 못 쓴다(403), 로그인 없이 여는 경로는 그대로', async () => {
  const r = await get('/me', 'a1');
  assert.equal(r.status, 403);
  assert.equal((r.json as any).error, '관리자 계정은 관리자 화면만 쓸 수 있어요');
  assert.equal((await get('/health', 'a1')).status, 200);
});
