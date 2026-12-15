// 관리자 확인(api/_admin_auth.mjs): 로그인 토큰을 Supabase에 확인하고 profiles.role이 admin일 때만 통과한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error 타입 선언이 없는 .mjs
import { isAdmin, requireAdmin } from '../../api/_admin_auth.mjs';

const env = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SECRET_KEY: 'sb_secret_test' };
const req = (token?: string) => ({ headers: token ? { authorization: `Bearer ${token}` } : {} });
/** 가짜 Supabase: 토큰 → 회원 id, 회원 id → 역할 */
function fakeFetch(users: Record<string, string>, roles: Record<string, string>, calls: any[] = []) {
  return async (url: string, init: any) => {
    calls.push({ url, init });
    if (url === 'https://x.supabase.co/auth/v1/user') {
      const id = users[String(init.headers.Authorization).replace('Bearer ', '')];
      return id ? { ok: true, status: 200, json: async () => ({ id }) } : { ok: false, status: 401, json: async () => ({}) };
    }
    const m = /^https:\/\/x\.supabase\.co\/rest\/v1\/profiles\?id=eq\.([^&]+)&select=role,name$/.exec(url);
    if (!m) throw new Error('모르는 주소: ' + url);
    const role = roles[decodeURIComponent(m[1])];
    return { ok: true, status: 200, json: async () => (role ? [{ role, name: '이름' }] : []) };
  };
}
const deps = (calls?: any[]) => ({ env, fetch: fakeFetch({ ta: 'ua', tc: 'uc', tn: 'un' }, { ua: 'admin', uc: 'customer' }, calls) });

test('관리자 토큰이면 통과하고, 회원 확인은 비밀 열쇠로 한다', async () => {
  const calls: any[] = [];
  const a = await isAdmin(req('ta'), deps(calls));
  assert.deepEqual(a, { ok: true, who: '이름' });
  assert.equal(calls[0].init.headers.apikey, 'sb_secret_test');
  assert.equal(calls[1].init.headers.Authorization, 'Bearer sb_secret_test');
});
test('토큰이 없거나 틀리면 401', async () => {
  assert.equal((await isAdmin(req(), deps())).status, 401);
  assert.equal((await isAdmin(req('zzz'), deps())).status, 401);
  assert.equal((await isAdmin({ headers: { authorization: 'Basic abc' } }, deps())).status, 401);
});
test('로그인했지만 관리자가 아니면 403 (손님, 프로필 없는 회원)', async () => {
  assert.equal((await isAdmin(req('tc'), deps())).status, 403);
  assert.equal((await isAdmin(req('tn'), deps())).status, 403);
});
test('서버 설정이 없으면 열어 두지 않고 503', async () => {
  const a = await isAdmin(req('ta'), { env: {}, fetch: async () => { throw new Error('부르면 안 돼요'); } });
  assert.equal(a.ok, false);
  assert.equal(a.status, 503);
});
test('Supabase가 응답하지 않으면 통과시키지 않는다(503)', async () => {
  const a = await isAdmin(req('ta'), { env, fetch: async () => { throw new Error('network'); } });
  assert.equal(a.status, 503);
});
test('requireAdmin: 관리자가 아니면 답을 보내고 null', async () => {
  const sent: any = {};
  const res = { status(c: number) { sent.status = c; return this; }, json(b: unknown) { sent.body = b; } };
  assert.equal(await requireAdmin(req('tc'), res, deps()), null);
  assert.equal(sent.status, 403);
  assert.equal(sent.body.error, 'auth');
  assert.equal((await requireAdmin(req('ta'), res, deps())).ok, true);
});
