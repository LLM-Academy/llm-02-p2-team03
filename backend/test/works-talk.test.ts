// 손님 작품의 하트·댓글 (api/_works.mjs, api/hit.mjs?view=works, 웹사이트/js/works.js). 2026-12-16 사용자: 손님 계정으로 하트·댓글이 안 눌러짐
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// @ts-expect-error 타입 선언이 없는 .mjs
import { handleWorks, supabaseUser, MAX_BODY, PER_MINUTE } from '../../api/_works.mjs';
// @ts-expect-error 타입 선언이 없는 .mjs
import handler from '../../api/hit.mjs';

/** 아주 작은 가짜 Redis */
function fake() {
  const sets = new Map<string, Set<string>>(), hashes = new Map<string, Map<string, string>>(), nums = new Map<string, number>();
  const S = (k: string) => sets.get(k) ?? sets.set(k, new Set()).get(k)!, H = (k: string) => hashes.get(k) ?? hashes.set(k, new Map()).get(k)!;
  const run: Record<string, (...a: any[]) => any> = {
    SADD: (k, v) => { const n = S(k).size; S(k).add(v); return S(k).size - n; }, SREM: (k, v) => (S(k).delete(v) ? 1 : 0), SCARD: (k) => S(k).size, SISMEMBER: (k, v) => (S(k).has(v) ? 1 : 0),
    HSET: (k, f, v) => { H(k).set(f, v); return 1; }, HGET: (k, f) => H(k).get(f) ?? null, HDEL: (k, f) => (H(k).delete(f) ? 1 : 0), HLEN: (k) => H(k).size, HGETALL: (k) => [...H(k)].flat(),
    SET: (k) => { if (nums.has(k)) return null; nums.set(k, 0); return 'OK'; }, INCR: (k) => { nums.set(k, (nums.get(k) ?? 0) + 1); return nums.get(k); }, ECHO: (v) => v,
  };
  return async (cmds: any[][]) => cmds.map(([c, ...a]) => run[c](...a));
}
const people: any = { a: { id: 'u-a', name: '첫손님', admin: false }, b: { id: 'u-b', name: '둘째손님', admin: false }, adm: { id: 'u-z', name: '관리자', admin: true } };
function setup() {
  const redis = fake(); let tick = 0;
  const call = (who: string | null, body?: any) => handleWorks({ method: body ? 'POST' : 'GET', body, headers: { who } }, { redis, user: async (h: any) => people[h.who] ?? null, now: () => new Date(Date.UTC(2026, 11, 16, 0, 0, tick++)) } as any) as Promise<any>;
  return call;
}

test('하트: 한 사람이 한 작품에 하나, 다시 누르면 빠진다', async () => {
  const call = setup();
  assert.deepEqual((await call('a', { action: 'like', work: 'w01', on: true })).body, { likes: 1, liked: true });
  assert.deepEqual((await call('a', { action: 'like', work: 'w01', on: true })).body, { likes: 1, liked: true });
  assert.equal((await call('b', { action: 'like', work: 'w01', on: true })).body.likes, 2);
  assert.equal((await call('a')).body.works.w01.liked, true);
  assert.equal((await call(null)).body.works.w01.liked, false);
  assert.deepEqual((await call('a', { action: 'like', work: 'w01', on: false })).body, { likes: 1, liked: false });
});

test('댓글: 남기면 누구에게나 이름과 함께 보이고, 사람 번호는 나가지 않으며, 쓴 사람과 관리자만 지운다', async () => {
  const call = setup();
  const made = await call('a', { action: 'comment', work: 'w02', body: '  예뻐요!  ' });
  assert.equal(made.status, 201);
  assert.equal(made.body.comment.body, '예뻐요!');
  await call('b', { action: 'comment', work: 'w02', body: '저도 만들래요' });
  const all = await call(null);
  assert.deepEqual(all.body.works.w02.comments.map((c: any) => [c.author, c.body, c.mine]), [['첫손님', '예뻐요!', false], ['둘째손님', '저도 만들래요', false]]);
  assert.doesNotMatch(JSON.stringify(all.body), /u-a|u-b|uid/);
  assert.deepEqual((await call('a')).body.works.w02.comments.map((c: any) => c.mine), [true, false]);
  const id = made.body.comment.id;
  assert.equal((await call('b', { action: 'uncomment', work: 'w02', id })).status, 403);
  assert.equal((await call('adm', { action: 'uncomment', work: 'w02', id })).status, 200);
  assert.equal((await call('a', { action: 'uncomment', work: 'w02', id })).status, 404);
});

test('로그인 안 함·빈 댓글·긴 댓글·없는 작품·너무 빠른 댓글은 받지 않는다', async () => {
  const call = setup();
  assert.equal((await call(null, { action: 'like', work: 'w01', on: true })).status, 401);
  assert.equal((await call('a', { action: 'comment', work: 'w01', body: ' \n ' })).status, 400);
  assert.equal((await call('a', { action: 'comment', work: 'w01', body: '가'.repeat(MAX_BODY + 1) })).status, 400);
  assert.equal((await call('a', { action: 'like', work: 'x:y', on: true })).status, 400);
  for (let i = 0; i < PER_MINUTE; i++) assert.equal((await call('a', { action: 'comment', work: 'w01', body: `${i}` })).status, 201);
  assert.equal((await call('a', { action: 'comment', work: 'w01', body: '또' })).status, 429);
  assert.equal((await call('b', { action: 'comment', work: 'w01', body: '저는 돼요' })).status, 201);
});

test('로그인 확인: 토큰으로 사람과 이름을 읽고, 풀린 로그인은 null, 서버가 멈추면 던진다', async () => {
  const env = { SUPABASE_URL: 'https://db.test', SUPABASE_SECRET_KEY: 'k' } as any, headers = { authorization: 'Bearer t' };
  const f = (status: number) => async (u: string) => new Response(JSON.stringify(u.includes('/auth/') ? { id: 'u1' } : [{ role: 'customer', name: 'qwer' }]), { status: u.includes('/auth/') ? status : 200 });
  assert.deepEqual(await supabaseUser(headers, { env, fetch: f(200) as any }), { id: 'u1', name: 'qwer', admin: false });
  assert.equal(await supabaseUser(headers, { env, fetch: f(401) as any }), null);
  await assert.rejects(() => supabaseUser(headers, { env, fetch: f(503) as any }));
  assert.equal(await supabaseUser({}, { env }), null);
});

test('저장소가 없으면 조용히 넘기지 않고 저장하지 못한다고 답한다', async () => {
  const out: any = {}; const res: any = { setHeader() {}, status(n: number) { out.status = n; return res; }, json(b: any) { out.body = b; }, end() {} };
  await handler({ method: 'GET', url: '/api/hit?view=works', headers: {} } as any, res);
  assert.equal(out.status, 503);
});

test('관리자에게는 지울 수 있는 남의 댓글과 직접 쓴 댓글이 구분된다', async () => {
  const call = setup();
  await call('a', { action: 'comment', work: 'w03', body: '손님 글' });
  await call('adm', { action: 'comment', work: 'w03', body: '관리자 글' });
  const seen = (await call('adm')).body.works.w03.comments;
  assert.deepEqual(seen.map((c: any) => [c.body, c.mine, c.other]), [['손님 글', true, true], ['관리자 글', true, undefined]]);
  assert.equal('other' in (await call('a')).body.works.w03.comments[1], false);
});

test('화면: 하트·댓글이 안내 글이 아니라 실제로 저장하는 단추다', () => {
  const js = readFileSync(new URL('../../웹사이트/js/works.js', import.meta.url), 'utf8');
  assert.doesNotMatch(js, /data-work-soon/);
  assert.match(js, /data-work-like aria-pressed/);
  assert.match(js, /id="wd-form"/);
  assert.match(js, /'\/api\/hit\?view=works'/);
  assert.match(js, new RegExp(`const MAX = ${MAX_BODY};`));
});
