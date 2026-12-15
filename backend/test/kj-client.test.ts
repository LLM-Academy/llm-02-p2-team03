import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const SRC = readFileSync(new URL('../../웹사이트/js/kj-client.js', import.meta.url), 'utf8');

type Opts = {
  config?: Record<string, string>;
  supabase?: unknown;
  fetch?: (url: string, init: any) => Promise<any>;
  path?: string;
  storage?: Record<string, string>;
};

// 브라우저 대신 가짜 window/document/location/fetch를 넣고 kj-client.js를 실행한다.
function load(opts: Opts = {}) {
  const location: any = {
    pathname: '/cart/', search: '?a=1', hash: '', origin: 'http://localhost:4310', href: '',
    ...(opts.path ? { pathname: opts.path } : {}),
  };
  const store = opts.storage ?? {};
  const localStorage = {
    get length() { return Object.keys(store).length; },
    key: (i: number) => Object.keys(store)[i] ?? null,
    getItem: (k: string) => (k in store ? store[k] : null),
    removeItem: (k: string) => { delete store[k]; },
  };
  const win: any = { location, KJ_CONFIG: opts.config, localStorage };
  if (opts.supabase) win.supabase = opts.supabase;
  const document: any = { getElementById: () => null, createElement: () => ({ style: {}, setAttribute() {} }) };
  const fetchStub = opts.fetch ?? (async () => { throw new Error('fetch가 불리면 안 돼요'); });
  const ctx = vm.createContext({ window: win, document, location, fetch: fetchStub, console, encodeURIComponent });
  vm.runInContext(SRC, ctx);
  return { KJ: win.KJ, location, win };
}

// vm 안에서 만든 객체는 프로토타입이 달라 deepEqual이 실패하므로 JSON으로 풀어 비교한다.
const plain = (v: unknown) => JSON.parse(JSON.stringify(v));

const FULL = { supabaseUrl: 'https://x.supabase.co', supabaseKey: 'pk', tossClientKey: '' };

function fakeSupabase(token: string | null, profile: any = null, profileError: any = null) {
  const removed: unknown[] = [];
  const channels: any[] = [];
  const client = {
    auth: {
      getSession: async () => ({ data: { session: token ? { access_token: token, user: { id: 'u1' } } : null } }),
      signOut: async () => ({}),
    },
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: profile, error: profileError }) }) }),
    }),
    channel: (name: string) => {
      const ch: any = {
        name,
        on(type: string, filter: unknown, cb: unknown) { ch.args = { type, filter, cb }; return ch; },
        subscribe() { return ch; },
      };
      channels.push(ch);
      return ch;
    },
    removeChannel: (ch: unknown) => { removed.push(ch); },
  };
  return { createClient: () => client, client, removed, channels };
}

test('safeNext: 같은 사이트 경로만 받는다', () => {
  const { KJ } = load();
  assert.equal(KJ.safeNext('/cart/'), '/cart/');
  assert.equal(KJ.safeNext('/quote/merchant.html?x=1#y'), '/quote/merchant.html?x=1#y');
  assert.equal(KJ.safeNext('https://example.com'), '/');
  assert.equal(KJ.safeNext('//evil.com'), '/');
  assert.equal(KJ.safeNext('/\\evil.com'), '/');
  assert.equal(KJ.safeNext('/\t/evil.com'), '/');
  assert.equal(KJ.safeNext(''), '/');
  assert.equal(KJ.safeNext(undefined), '/');
  assert.equal(KJ.safeNext(null), '/');
});

test('homeFor: 상인은 상인 화면, 나머지는 첫 화면', () => {
  const { KJ } = load();
  assert.equal(KJ.homeFor('merchant'), '/');
  assert.equal(KJ.homeFor('customer'), '/');
  assert.equal(KJ.homeFor(undefined), '/');
});

test('emailLooksValid: 형식만 본다', () => {
  const { KJ } = load();
  assert.equal(KJ.emailLooksValid('a@b.co'), true);
  assert.equal(KJ.emailLooksValid(' a@b.co '), true);
  assert.equal(KJ.emailLooksValid('a@b'), false);
  assert.equal(KJ.emailLooksValid('a b@c.com'), false);
  assert.equal(KJ.emailLooksValid(''), false);
  assert.equal(KJ.emailLooksValid(undefined), false);
});

test('passwordProblem: 8자 미만이면 안내 문구, 아니면 null', () => {
  const { KJ } = load();
  assert.equal(KJ.passwordProblem('1234567'), '비밀번호는 8자 이상이어야 해요');
  assert.equal(KJ.passwordProblem(''), '비밀번호는 8자 이상이어야 해요');
  assert.equal(KJ.passwordProblem(undefined), '비밀번호는 8자 이상이어야 해요');
  assert.equal(KJ.passwordProblem('12345678'), null);
});

test('설정이 비어 있으면: sb는 null, user는 null, 구독 해제는 no-op', async () => {
  const { KJ } = load({ config: { supabaseUrl: '', supabaseKey: '', tossClientKey: '' } });
  assert.equal(KJ.ready, false);
  assert.equal(KJ.sb, null);
  assert.equal(await KJ.user(), null);
  const off = KJ.onChange('quote_requests', 'id=eq.1', () => {});
  assert.equal(typeof off, 'function');
  off();
  await KJ.signOut();
});

test('설정이 비어 있어도 requireLogin은 로그인 페이지로 보낸다', async () => {
  const { KJ, location } = load({ config: {} });
  await KJ.requireLogin();
  assert.equal(location.href, '/login/?next=' + encodeURIComponent('/cart/?a=1'));
});

test('설정이 비어 있으면 api는 "설정이 필요해요"로 거절한다', async () => {
  const { KJ } = load();
  await assert.rejects(() => KJ.api('/api/shop/x'), { message: '설정이 필요해요' });
});

test('supabase 전역이 없어도 죽지 않고 준비 안 됨으로 본다', async () => {
  const { KJ } = load({ config: FULL });
  assert.equal(KJ.ready, false);
  assert.equal(KJ.sb, null);
  assert.equal(await KJ.user(), null);
});

test('api: Bearer 헤더를 붙이고 JSON을 돌려준다 (본문이 있으면 POST)', async () => {
  const calls: any[] = [];
  const sb = fakeSupabase('tok123');
  const { KJ } = load({
    config: FULL, supabase: sb,
    fetch: async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200, json: async () => ({ id: 7 }) }; },
  });
  const out = await KJ.api('/api/quote/sessions', { a: 1 });
  assert.deepEqual(out, { id: 7 });
  assert.equal(calls[0].url, '/api/quote/sessions');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer tok123');
  assert.equal(calls[0].init.headers['Content-Type'], 'application/json');
  assert.equal(calls[0].init.body, JSON.stringify({ a: 1 }));
  await KJ.api('/api/products/list');
  assert.equal(calls[1].init.method, 'GET');
  assert.equal(calls[1].init.body, undefined);
  await KJ.api('/api/products/1', { x: 1 }, 'PUT');
  assert.equal(calls[2].init.method, 'PUT');
});

test('api: 실패하면 { error } 글자로 Error를 던진다', async () => {
  const sb = fakeSupabase('tok');
  const { KJ } = load({
    config: FULL, supabase: sb,
    fetch: async () => ({ ok: false, status: 409, json: async () => ({ error: '이미 처리된 요청이에요' }) }),
  });
  await assert.rejects(() => KJ.api('/api/shop/x', {}), { message: '이미 처리된 요청이에요' });
});

test('api: 401이면 requireLogin을 부른다', async () => {
  const sb = fakeSupabase('tok');
  const { KJ } = load({
    config: FULL, supabase: sb,
    fetch: async () => ({ ok: false, status: 401, json: async () => ({ error: '로그인이 필요해요' }) }),
  });
  let called = 0;
  KJ.requireLogin = () => { called++; return Promise.resolve(); };
  await assert.rejects(() => KJ.api('/api/shop/x', {}), { message: '로그인이 필요해요' });
  assert.equal(called, 1);
});

test('api: 401이면 브라우저에 남은 로그인 토큰부터 지운다 (안 지우면 로그인 화면과 끝없이 오간다)', async () => {
  const storage = { 'sb-abc-auth-token': '{"access_token":"dead"}', 'kj-other': 'keep' };
  const { KJ, location } = load({
    config: FULL, supabase: fakeSupabase('dead'), storage,
    fetch: async () => ({ ok: false, status: 401, json: async () => ({ error: '로그인이 필요해요' }) }),
  });
  await assert.rejects(() => KJ.api('/api/shop/x', {}), { message: '로그인이 필요해요' });
  assert.deepEqual(Object.keys(storage), ['kj-other']);
  assert.match(location.href, /^\/login\/\?next=/);
});

test('api: quiet이면 401이어도 로그인 화면으로 보내지 않고, 풀린 로그인만 지운다 (첫 화면)', async () => {
  const storage = { 'sb-abc-auth-token': '{"access_token":"dead"}' };
  const { KJ, location } = load({
    config: FULL, supabase: fakeSupabase('dead'), storage,
    fetch: async () => ({ ok: false, status: 401, json: async () => ({ error: '로그인이 필요해요' }) }),
  });
  const before = location.href;
  await assert.rejects(() => KJ.api('/api/shop/cart', undefined, 'GET', { quiet: true }), (e: any) => e.status === 401);
  assert.deepEqual([location.href, Object.keys(storage)], [before, []]);
});

test('api: 로그인 정보가 없으면 요청 없이 로그인으로 보낸다', async () => {
  const sb = fakeSupabase(null);
  const { KJ, location } = load({ config: FULL, supabase: sb });
  await assert.rejects(() => KJ.api('/api/shop/x'), { message: '로그인이 필요해요' });
  assert.match(location.href, /^\/login\/\?next=/);
});

test('user: profiles에서 역할·가게·이름을 읽는다', async () => {
  const sb = fakeSupabase('t', { id: 'u1', role: 'merchant', store_id: 's01', name: '김상인' });
  const { KJ } = load({ config: FULL, supabase: sb });
  assert.deepEqual(plain(await KJ.user()), { id: 'u1', role: 'merchant', storeId: 's01', name: '김상인' });
  const none = load({ config: FULL, supabase: fakeSupabase(null) });
  assert.equal(await none.KJ.user(), null);
});

test('onChange: postgres_changes로 구독하고 해제 함수가 채널을 없앤다', () => {
  const sb = fakeSupabase('t');
  const { KJ } = load({ config: FULL, supabase: sb });
  const cb = () => {};
  const off = KJ.onChange('quote_requests', 'id=eq.abc', cb);
  const ch = sb.channels[0];
  assert.equal(ch.args.type, 'postgres_changes');
  assert.deepEqual(plain(ch.args.filter), { event: '*', schema: 'public', table: 'quote_requests', filter: 'id=eq.abc' });
  assert.equal(ch.args.cb, cb);
  off();
  assert.deepEqual(sb.removed, [ch]);
  KJ.onChange('orders', null, cb);
  assert.deepEqual(plain(sb.channels[1].args.filter), { event: '*', schema: 'public', table: 'orders' });
});

test('user: profiles 읽기가 실패하면 customer로 둘러대지 않고 던진다', async () => {
  const sb = fakeSupabase('t', null, { message: 'permission denied' });
  const { KJ } = load({ config: FULL, supabase: sb });
  await assert.rejects(() => KJ.user(), { message: 'permission denied' });
});

test('user: 행이 정말 없으면(오류 없음) customer로 본다', async () => {
  const { KJ } = load({ config: FULL, supabase: fakeSupabase('t', null, null) });
  assert.deepEqual(plain(await KJ.user()), { id: 'u1', role: 'customer', storeId: null, name: '' });
});

test('api: /로 시작하는 한 사이트 경로가 아니면 토큰을 보내지 않고 거절한다', async () => {
  let fetched = 0;
  const { KJ } = load({
    config: FULL, supabase: fakeSupabase('tok'),
    fetch: async () => { fetched++; return { ok: true, status: 200, json: async () => ({}) }; },
  });
  for (const bad of ['https://evil.com/x', '//evil.com', '/\\evil.com', 'api/x', '']) {
    await assert.rejects(() => KJ.api(bad), { message: '주소가 올바르지 않아요' });
  }
  assert.equal(fetched, 0);
});

test('onChange: 구독 상태 글자를 onStatus로 넘기고, onStatus가 없어도 된다', () => {
  const sb = fakeSupabase('t');
  const subs: any[] = [];
  const orig = sb.client.channel;
  sb.client.channel = (name: string) => {
    const ch: any = orig(name);
    ch.subscribe = (fn: any) => { subs.push(fn); return ch; };
    return ch;
  };
  const { KJ } = load({ config: FULL, supabase: sb });
  const seen: string[] = [];
  KJ.onChange('quote_requests', 'id=eq.a', () => {}, (s: string) => seen.push(s));
  subs[0]('SUBSCRIBED');
  subs[0]('CLOSED');
  assert.deepEqual(seen, ['SUBSCRIBED', 'CLOSED']);
  KJ.onChange('quote_requests', 'id=eq.b', () => {});
  assert.doesNotThrow(() => subs[1]('SUBSCRIBED'));
});

test('api: 실패한 Error에 HTTP 상태(status)가 붙는다', async () => {
  const { KJ } = load({
    config: FULL, supabase: fakeSupabase('tok'),
    fetch: async () => ({ ok: false, status: 404, json: async () => ({ error: '대화를 찾지 못했어요' }) }),
  });
  await assert.rejects(() => KJ.api('/api/quote/sessions/x'), (e: any) => e.status === 404 && e.message === '대화를 찾지 못했어요');
});

test('homeFor: 관리자는 관리자 화면으로 간다', () => {
  const { KJ } = load();
  assert.equal(KJ.homeFor('admin'), '/admin/');
  assert.equal(KJ.homeFor('merchant'), '/');
  assert.equal(KJ.homeFor('customer'), '/');
});

test('requireLogin: 관리자가 손님 화면에 오면 관리자 화면으로 보내고 null, 관리자 화면에서는 그대로', async () => {
  const admin = { id: 'u1', role: 'admin', store_id: null, name: '관리자' };
  const a = load({ config: FULL, supabase: fakeSupabase('tok', admin), path: '/cart/' });
  assert.equal(await a.KJ.requireLogin(), null);
  assert.equal(a.location.href, '/admin/');
  const b = load({ config: FULL, supabase: fakeSupabase('tok', admin), path: '/admin/' });
  assert.equal((await b.KJ.requireLogin()).role, 'admin');
  assert.equal(b.location.href, '');
  const c = load({ config: FULL, supabase: fakeSupabase('tok', { ...admin, role: 'customer' }), path: '/cart/' });
  assert.equal((await c.KJ.requireLogin()).role, 'customer');
  assert.equal(c.location.href, '');
});

test('signOut: 이 브라우저의 로그인만 풀고(다른 기기는 그대로), 남은 로그인 토큰을 지운다', async () => {
  const calls: unknown[] = [];
  const fs = fakeSupabase('tok');
  fs.client.auth.signOut = async (o?: unknown) => { calls.push(o ?? 'global'); return {}; };
  const storage = { 'sb-abc-auth-token': '{}', 'sb-abc-auth-token-code-verifier': 'v', 'kj-other': 'keep' };
  const { KJ } = load({ config: FULL, supabase: fs, storage });
  await KJ.signOut();
  assert.deepEqual(plain(calls), [{ scope: 'local' }]);
  assert.deepEqual(Object.keys(storage), ['kj-other']);
});

test('signOut: 서버 로그아웃이 실패해도(네트워크 오류) 이 브라우저의 토큰은 지운다', async () => {
  for (const fail of ['throw', 'error'] as const) {
    const fs = fakeSupabase('tok');
    fs.client.auth.signOut = async () => {
      if (fail === 'throw') throw new Error('network');
      return { error: { message: 'network' } };
    };
    const storage = { 'sb-abc-auth-token': '{"access_token":"t"}', 'kj-other': 'keep' };
    const { KJ } = load({ config: FULL, supabase: fs, storage });
    await KJ.signOut();
    assert.deepEqual(Object.keys(storage), ['kj-other'], fail);
  }
});

test('accountLinks: 역할에 따라 내 화면 주소와 이름 표시가 정해진다', () => {
  const { KJ } = load();
  assert.deepEqual(plain(KJ.accountLinks({ role: 'customer', name: '김하늘' })), { label: '김하늘님', home: '/cart/#orders' });
  assert.equal(KJ.accountLinks({ role: 'customer', name: '시험손님' }).label, '시험손님', "이름이 '님'으로 끝나면 또 붙이지 않는다");
  assert.deepEqual(plain(KJ.accountLinks({ role: 'merchant', name: '다온상회' })), { label: '다온상회님', home: '/seller/' });
  assert.deepEqual(plain(KJ.accountLinks({ role: 'admin', name: '' })), { label: '관리자님', home: '/admin/' });
  assert.deepEqual(plain(KJ.accountLinks({ role: 'customer', name: '  ' })), { label: '회원님', home: '/cart/#orders' });
});
