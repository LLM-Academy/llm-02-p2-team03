// 광고 가게 (api/_ads.mjs): 관리자가 넣은 광고 → 첫 화면 배너 자리·상인 알림. 2026-12-15 사용자 결정
import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error 타입 선언이 없는 .mjs
import { tossPay } from '../../api/_ads_pay.mjs';
// @ts-expect-error 타입 선언이 없는 .mjs
import { handleAds, roundOf, slotFor, AD_SLOTS, cleanPhone } from '../../api/_ads.mjs';

const STORES = ['S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07'].map((id) => ({ id, name: `가게${id}` }));
/** 메모리 저장소 (실제는 Supabase store_ads 표) */
function memStore() {
  const rows: any[] = [];
  const reqs: any[] = [];
  let next = 1;
  return {
    rows,
    list: async () => rows.map((r) => ({ ...r })),
    insert: async (row: any) => {
      const r = { id: next++, ended_at: null, extend_asked_at: null, notice_dismissed_at: null, created_at: '2026-12-15T00:00:00Z', ...row };
      rows.push(r);
      return { ...r };
    },
    update: async (id: number, patch: any) => {
      const r = rows.find((x) => x.id === id);
      Object.assign(r, patch);
      return { ...r };
    },
    reqs,
    requests: async () => reqs.map((r) => ({ ...r })),
    insertRequest: async (row: any) => { const r = { id: reqs.length + 1, done_at: null, created_at: '2026-12-15T03:00:00Z', ...row }; reqs.push(r); return r; },
    updateRequest: async (id: number, patch: any) => Object.assign(reqs.find((x) => x.id === id), patch),
    stores: async () => STORES,
  };
}
const WHO: Record<string, any> = { admin: { role: 'admin' }, cust: { role: 'customer' }, m05: { role: 'merchant', storeId: 'S05' }, m01: { role: 'merchant', storeId: 'S01' } };
const NOW = new Date('2026-12-15T03:00:00Z'); // 한국 2026-12-15 낮 12시
function setup(now = NOW) {
  const store = memStore();
  const paid: any[] = [];
  const toss = { answer: { ok: true } as any, confirm: async (a: any) => { paid.push(a); return toss.answer; } };
  const deps: any = { store, now, toss, who: async (input: any) => WHO[String(input.headers.authorization || '').replace('Bearer ', '')] || null };
  const call = (method: string, url: string, body?: any, token?: string) =>
    handleAds({ method, url, body: body === undefined ? undefined : JSON.stringify(body), headers: token ? { authorization: `Bearer ${token}` } : {} }, deps);
  const add = (storeId: string, startsOn: string, endsOn: string) => call('POST', '/api/ads', { action: 'add', storeId, startsOn, endsOn }, 'admin');
  /** 신청 → 결제까지 */
  const applyPaid = async (token: string, phone = '010-1234-5678', storeName = '가게') => {
    const o = (await call('POST', '/api/ads', { action: 'apply', storeName, phone }, token)).body;
    return call('POST', '/api/ads', { action: 'pay-confirm', paymentKey: 'pk', orderId: o.orderId, amount: o.amount }, token);
  };
  return { store, call, add, deps, toss, paid, applyPaid };
}

test('회차와 자리: 2026-12-14 부터 3일마다, 자리 k 는 (k-1+회차) 번째 배너', () => {
  assert.equal(roundOf('2026-12-14'), 0);
  assert.equal(roundOf('2026-12-16'), 0);
  assert.equal(roundOf('2026-12-17'), 1);
  assert.equal(roundOf('2026-12-13'), -1);
  assert.deepEqual(AD_SLOTS, ['holiday', 'season', 'diy', 'baby', 'trend', 'new']);
  assert.equal(slotFor(1, 0), 'holiday');
  assert.equal(slotFor(1, 1), 'season');
  assert.equal(slotFor(6, 1), 'holiday');
  assert.equal(slotFor(1, -1), 'new');
});

test('관리자가 광고를 넣으면 자리 1을 받고 공개 목록에 바로 나온다', async () => {
  const { call, add } = setup();
  const r = await add('S05', '2026-12-15', '2027-01-13');
  assert.equal(r.status, 201);
  assert.equal(r.body.ad.seat, 1);
  const pub = await call('GET', '/api/ads');
  assert.equal(pub.status, 200);
  assert.equal(pub.body.today, '2026-12-15');
  assert.equal(pub.body.round, 0);
  assert.deepEqual(pub.body.ads.map((a: any) => [a.storeId, a.storeName, a.seat, a.slot]), [['S05', '가게S05', 1, 'holiday']]);
});

test('시작 전 광고는 공개 목록에 없다', async () => {
  const { call, add } = setup();
  await add('S05', '2026-12-20', '2026-12-30');
  assert.deepEqual((await call('GET', '/api/ads')).body.ads, []);
});

test('같은 가게 기간이 겹치면 막는다', async () => {
  const { store, add } = setup();
  await add('S05', '2026-12-15', '2026-12-31');
  const r = await add('S05', '2026-12-30', '2027-01-10');
  assert.equal(r.status, 409);
  assert.match(r.body.message, /이미 광고/);
  assert.equal(store.rows.length, 1);
});

test('자리 6개가 그 기간에 모두 차면 막는다', async () => {
  const { store, add } = setup();
  for (const id of ['S01', 'S02', 'S03', 'S04', 'S05', 'S06']) assert.equal((await add(id, '2026-12-15', '2026-12-31')).status, 201);
  assert.deepEqual(store.rows.map((r) => r.seat), [1, 2, 3, 4, 5, 6]);
  const r = await add('S07', '2026-12-20', '2026-12-25');
  assert.equal(r.status, 409);
  assert.match(r.body.message, /자리 6개가 모두/);
  assert.equal((await add('S07', '2027-01-01', '2027-01-10')).status, 201); // 다 끝난 뒤는 된다
});

test('날짜·가게가 이상하면 400, 아무것도 저장 안 함', async () => {
  const { store, add } = setup();
  assert.equal((await add('S05', '2026-12-20', '2026-12-19')).status, 400);
  assert.equal((await add('S05', '2026-1-5', '2026-12-19')).status, 400);
  assert.equal((await add('S05', '2026-12-01', '2026-12-14')).status, 400); // 이미 지난 기간
  assert.equal((await add('S99', '2026-12-15', '2026-12-20')).status, 400);
  assert.equal(store.rows.length, 0);
});

test('로그인 안 했거나 손님이면 관리자 동작을 못 한다', async () => {
  const { store, call } = setup();
  const body = { action: 'add', storeId: 'S05', startsOn: '2026-12-15', endsOn: '2026-12-20' };
  assert.equal((await call('POST', '/api/ads', body)).status, 401);
  assert.equal((await call('POST', '/api/ads', body, 'cust')).status, 403);
  assert.equal((await call('POST', '/api/ads', body, 'm05')).status, 403);
  assert.equal((await call('GET', '/api/ads?view=admin', undefined, 'cust')).status, 403);
  assert.equal(store.rows.length, 0);
});

test('광고 끝내기: 공개 목록에서 바로 빠지고 관리자 목록에는 남는다', async () => {
  const { call, add } = setup();
  const id = (await add('S05', '2026-12-15', '2027-01-13')).body.ad.id;
  const r = await call('POST', '/api/ads', { action: 'end', id }, 'admin');
  assert.equal(r.status, 200);
  assert.deepEqual((await call('GET', '/api/ads')).body.ads, []);
  const adm = await call('GET', '/api/ads?view=admin', undefined, 'admin');
  assert.equal(adm.body.ads.length, 1);
  assert.equal(adm.body.ads[0].active, false);
  assert.equal(adm.body.ads[0].ended, true);
});

test('종료일이 지난 광고는 공개 목록에 없다 (그날까지는 있다)', async () => {
  const { call, add } = setup();
  await add('S05', '2026-12-15', '2026-12-15');
  assert.equal((await call('GET', '/api/ads')).body.ads.length, 1);
  const { call: callNext } = setup(new Date('2026-12-15T15:30:00Z')); // 한국 12-16 00:30
  assert.equal((await callNext('GET', '/api/ads')).body.ads.length, 0);
});

test('끝 날 바꾸기: 더 늦게만, 그 기간에 자리가 비어 있어야', async () => {
  const { store, call, add } = setup();
  const id = (await add('S05', '2026-12-15', '2026-12-20')).body.ad.id;
  assert.equal((await call('POST', '/api/ads', { action: 'extend', id, endsOn: '2026-12-31' }, 'admin')).status, 200);
  assert.equal(store.rows[0].ends_on, '2026-12-31');
  assert.equal((await call('POST', '/api/ads', { action: 'extend', id, endsOn: '2026-12-25' }, 'admin')).status, 400);
});

test('관리자 목록: 가게 이름, 이번 회차 배너, 남은 날, 가게 목록', async () => {
  const { call, add } = setup();
  await add('S05', '2026-12-15', '2026-12-22');
  const r = await call('GET', '/api/ads?view=admin', undefined, 'admin');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.stores, STORES);
  const a = r.body.ads[0];
  assert.deepEqual([a.storeName, a.seat, a.slot, a.active, a.upcoming, a.daysLeft, a.extendAsked], ['가게S05', 1, 'holiday', true, false, 7, false]);
});

test('상인 알림: 끝나기 7일 안이면 알림, 8일 남으면 없음', async () => {
  const a = setup();
  await a.add('S05', '2026-12-01', '2026-12-22');
  const r = await a.call('GET', '/api/ads?view=merchant', undefined, 'm05');
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.notice.storeName, r.body.notice.endsOn, r.body.notice.daysLeft, r.body.notice.asked], ['가게S05', '2026-12-22', 7, false]);
  const b = setup();
  await b.add('S05', '2026-12-01', '2026-12-23');
  assert.equal((await b.call('GET', '/api/ads?view=merchant', undefined, 'm05')).body.notice, null);
  assert.equal((await b.call('GET', '/api/ads?view=merchant', undefined, 'cust')).status, 403);
});

test('상인 연장 문의 → 관리자 목록에 표시, 이번엔 괜찮아요 → 알림 없음, 다른 가게는 못 함', async () => {
  const { call, add } = setup();
  const id = (await add('S05', '2026-12-01', '2026-12-20')).body.ad.id;
  assert.equal((await call('POST', '/api/ads', { action: 'dismiss', id }, 'm01')).status, 403);
  assert.equal((await call('POST', '/api/ads', { action: 'ask-extend', id }, 'm05')).status, 200);
  assert.equal((await call('GET', '/api/ads?view=merchant', undefined, 'm05')).body.notice.asked, true);
  assert.equal((await call('GET', '/api/ads?view=admin', undefined, 'admin')).body.ads[0].extendAsked, true);
  assert.equal((await call('POST', '/api/ads', { action: 'dismiss', id }, 'm05')).status, 200);
  assert.equal((await call('GET', '/api/ads?view=merchant', undefined, 'm05')).body.notice, null);
});

test('광고 표가 아직 없으면 첫 화면은 광고 없이, 관리자에게는 안내', async () => {
  const { store, call } = setup();
  store.list = async () => { throw Object.assign(new Error('없음'), { code: 'no-table' }); };
  const pub = await call('GET', '/api/ads');
  assert.equal(pub.status, 200);
  assert.deepEqual(pub.body.ads, []);
  const adm = await call('GET', '/api/ads?view=admin', undefined, 'admin');
  assert.equal(adm.status, 503);
  assert.match(adm.body.message, /008_store_ads\.sql/);
});

// ── 광고 신청서 · 만료까지 남은 날 (2026-12-15 사용자) ──
test('전화번호: 줄표를 넣어 맞추고, 이상한 것은 받지 않는다', () => {
  assert.equal(cleanPhone('01012345678'), '010-1234-5678');
  assert.equal(cleanPhone(' 053-123-4567 '), '053-123-4567');
  assert.equal(cleanPhone('02 123 4567'), '02-123-4567');
  assert.equal(cleanPhone('(053) 1234.5678'), '053-1234-5678');
  for (const bad of ['', '010-12', '12345678901', '010-1234-567a', '<b>01012345678</b>', null, '010123456789']) assert.equal(cleanPhone(bad), null, String(bad));
});

test('광고 신청: 결제가 끝나야 관리자 목록에 접수되고, 공개·상인 보기에는 전화번호가 안 나간다', async () => {
  const { store, call, paid } = setup();
  const r = await call('POST', '/api/ads', { action: 'apply', storeName: '  가게   오 ', phone: '01012345678', storeId: 'S01' }, 'm05');
  assert.equal(r.status, 201);
  assert.deepEqual([store.reqs[0].store_id, store.reqs[0].store_name, store.reqs[0].phone], ['S05', '가게 오', '010-1234-5678'], '가게 번호는 로그인한 가게로');
  assert.match(r.body.orderId, /^ad-[0-9a-f-]{36}$/);
  assert.equal(r.body.amount, 33000);
  assert.deepEqual((await call('GET', '/api/ads?view=admin', undefined, 'admin')).body.requests, [], '결제 전에는 관리자에게 안 보인다');
  assert.equal((await call('GET', '/api/ads?view=merchant', undefined, 'm05')).body.request, null);
  const pay = (body: any, token = 'm05') => call('POST', '/api/ads', { action: 'pay-confirm', paymentKey: 'pk1', orderId: r.body.orderId, amount: 33000, ...body }, token);
  assert.equal((await pay({ amount: 100 })).status, 400);
  assert.equal((await pay({}, 'm01')).status, 404, '남의 가게 신청은 결제 확인을 못 한다');
  assert.equal((await pay({}, 'cust')).status, 403);
  assert.equal(paid.length, 0);
  assert.equal((await pay({})).status, 200);
  assert.equal((await pay({})).status, 200, '새로고침해도 그대로');
  assert.deepEqual(paid, [{ paymentKey: 'pk1', orderId: r.body.orderId, amount: 33000 }], '토스 승인은 한 번만');
  const adm = await call('GET', '/api/ads?view=admin', undefined, 'admin');
  assert.deepEqual(adm.body.requests, [{ id: 1, storeId: 'S05', storeName: '가게S05', typedName: '가게 오', phone: '010-1234-5678', amount: 33000, paidAt: '2026-12-15T03:00:00.000Z' }]);
  const mer = await call('GET', '/api/ads?view=merchant', undefined, 'm05');
  assert.deepEqual(mer.body.request, { paidAt: '2026-12-15T03:00:00.000Z' });
  assert.doesNotMatch(JSON.stringify([mer.body, (await call('GET', '/api/ads')).body]), /1234/);
  assert.equal((await call('GET', '/api/ads?view=merchant', undefined, 'm01')).body.request, null);
});

test('광고 신청: 결제 전에 다시 보내면 한 건을 고치고, 손님·로그인 안 한 사람·틀린 값·광고 중인 가게는 받지 않는다', async () => {
  const { store, call, add } = setup();
  const apply = (body: any, token?: string) => call('POST', '/api/ads', { action: 'apply', ...body }, token);
  const good = { storeName: '가게', phone: '010-1234-5678' };
  await apply(good, 'm05');
  await apply({ ...good, phone: '010-9999-8888' }, 'm05');
  assert.deepEqual(store.reqs.map((r) => r.phone), ['010-9999-8888']);
  assert.equal((await apply(good)).status, 401);
  assert.equal((await apply(good, 'cust')).status, 403);
  assert.equal((await apply({ ...good, storeName: ' ' }, 'm01')).status, 400);
  assert.equal((await apply({ ...good, phone: '123' }, 'm01')).status, 400);
  await add('S01', '2026-12-15', '2027-01-14');
  assert.equal((await apply(good, 'm01')).status, 409);
  assert.equal(store.reqs.length, 1);
});

test('광고 신청: [목록에서 빼기]를 누르거나 그 가게 광고를 넣으면 목록에서 빠진다', async () => {
  const { store, call, add, applyPaid } = setup();
  await applyPaid('m05');
  await applyPaid('m01');
  assert.equal((await call('GET', '/api/ads?view=admin', undefined, 'admin')).body.requests.length, 2);
  assert.equal((await call('POST', '/api/ads', { action: 'request-done', id: 1 }, 'm05')).status, 403);
  assert.equal((await call('POST', '/api/ads', { action: 'request-done', id: 9 }, 'admin')).status, 404);
  assert.equal((await call('POST', '/api/ads', { action: 'request-done', id: 1 }, 'admin')).status, 200);
  await add('S01', '2026-12-15', '2027-01-14');
  assert.ok(store.reqs.every((r) => r.done_at));
  assert.deepEqual((await call('GET', '/api/ads?view=admin', undefined, 'admin')).body.requests, []);
});

test('신청 표(010)가 아직 없어도 광고 목록·상인 보기는 그대로, 신청은 안내와 함께 503', async () => {
  const { store, call, add } = setup();
  await add('S05', '2026-12-15', '2027-01-14');
  store.requests = async () => { throw Object.assign(new Error('없음'), { code: 'no-table' }); };
  const adm = await call('GET', '/api/ads?view=admin', undefined, 'admin');
  assert.equal(adm.status, 200);
  assert.equal(adm.body.ads.length, 1);
  assert.match(adm.body.requestsNote, /010_ad_requests\.sql/);
  assert.equal((await call('GET', '/api/ads?view=merchant', undefined, 'm01')).status, 200);
  const r = await call('POST', '/api/ads', { action: 'apply', storeName: '가게', phone: '010-1234-5678' }, 'm01');
  assert.equal(r.status, 503);
  assert.match(r.body.message, /돈은 빠져나가지 않았어요/);
  assert.doesNotMatch(r.body.message, /고객센터/);
  assert.equal((await add('S02', '2026-12-15', '2027-01-14')).status, 201);
});

test('광고 결제: 승인이 안 되면 접수되지 않고, 열쇠가 없거나 자리가 다 찼거나 이미 결제했으면 결제 전에 막는다', async () => {
  const s = setup();
  s.toss.answer = { ok: false, code: 'REJECT_CARD_PAYMENT', down: false };
  assert.equal((await s.applyPaid('m05')).status, 402);
  s.toss.answer = { ok: false, code: 'NETWORK', down: true };
  assert.equal((await s.applyPaid('m05')).status, 502);
  assert.deepEqual((await s.call('GET', '/api/ads?view=admin', undefined, 'admin')).body.requests, []);
  s.toss.answer = { ok: true };
  assert.equal((await s.applyPaid('m05')).status, 200);
  const apply = (t: string) => s.call('POST', '/api/ads', { action: 'apply', storeName: '가게', phone: '010-1234-5678' }, t);
  assert.equal((await apply('m05')).status, 409);
  for (const id of ['S02', 'S03', 'S04', 'S06', 'S07']) await s.add(id, '2026-12-15', '2027-01-14');
  assert.match((await apply('m01')).body.message, /자리 6개가 모두/, '남은 한 자리는 결제하고 기다리는 가게 것');
  const n = setup(); n.deps.toss = null;
  assert.equal((await n.call('POST', '/api/ads', { action: 'apply', storeName: '가게', phone: '010-1234-5678' }, 'm05')).status, 503);
});

test('토스 확인: 시험 열쇠만, 이미 승인된 결제는 같은 주문·금액일 때만 받아들인다', async () => {
  assert.equal(tossPay({ env: {} }), null);
  assert.equal(tossPay({ env: { TOSS_SECRET_KEY: 'live_sk_x' } }), null);
  const res = (status: number, body: any) => ({ ok: status < 300, status, json: async () => body });
  const run = async (...answers: any[]) => { const calls: any[] = []; const r = await tossPay({ env: { TOSS_SECRET_KEY: 'test_sk_x' }, fetch: async (u: string, i: any) => { calls.push([u, i]); const a = answers.shift(); if (a instanceof Error) throw a; return a; } }).confirm({ paymentKey: 'pk', orderId: 'ad-1', amount: 33000 }); return { r, calls }; };
  const ok = await run(res(200, {}));
  assert.deepEqual(ok.r, { ok: true });
  assert.equal(ok.calls[0][1].headers['Idempotency-Key'], 'ad-ad-1');
  const dup = res(400, { code: 'ALREADY_PROCESSED_PAYMENT' });
  assert.equal((await run(dup, res(200, { orderId: 'ad-1', totalAmount: 33000, status: 'DONE' }))).r.ok, true);
  assert.equal((await run(dup, res(200, { orderId: 'ad-2', totalAmount: 33000, status: 'DONE' }))).r.ok, false);
  assert.equal((await run(dup, res(200, { orderId: 'ad-1', totalAmount: 33000, status: 'CANCELED' }))).r.ok, false);
  assert.equal((await run(new Error('x'))).r.down, true);
  assert.equal((await run(res(403, { code: 'REJECT_CARD_PAYMENT' }))).r.down, false);
});

test('상인 보기: 광고 만료까지 남은 날, 시작 전 광고, 광고가 없으면 없음', async () => {
  const { call, add } = setup();
  await add('S05', '2026-12-15', '2027-01-14');
  const a = (await call('GET', '/api/ads?view=merchant', undefined, 'm05')).body;
  assert.deepEqual(a.ad, { startsOn: '2026-12-15', endsOn: '2027-01-14', active: true, daysLeft: 30, asked: false, approvedAt: null });
  assert.equal(a.notice, null);
  assert.equal(a.storeName, '가게S05');
  assert.equal((await call('GET', '/api/ads?view=merchant', undefined, 'm01')).body.ad, null);
  await add('S01', '2026-12-20', '2027-01-19');
  assert.equal((await call('GET', '/api/ads?view=merchant', undefined, 'm01')).body.ad.active, false);
});

// ── 배포 함수 (api/ads.mjs): Supabase store_ads 표 · 로그인 확인 ──
// @ts-expect-error 타입 선언이 없는 .mjs
import { supabaseStore, supabaseWho } from '../../api/ads.mjs';

const ENV = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SECRET_KEY: 'sb_secret_test' };
const res = (status: number, data: any) => ({ ok: status < 400, status, json: async () => data, text: async () => JSON.stringify(data) });

test('표가 없으면(PGRST205) code no-table 오류', async () => {
  const s = supabaseStore({ env: ENV, fetch: async () => res(404, { code: 'PGRST205', message: "Could not find the table 'public.store_ads'" }) });
  await assert.rejects(s.list(), (e: any) => e.code === 'no-table');
});

test('저장소는 비밀 열쇠로 store_ads 를 읽고 쓴다', async () => {
  const calls: any[] = [];
  const s = supabaseStore({ env: ENV, fetch: async (url: string, init: any) => { calls.push({ url, init }); return res(init?.method === 'POST' ? 201 : 200, [{ id: 1, store_id: 'S05' }]); } });
  assert.deepEqual(await s.list(), [{ id: 1, store_id: 'S05' }]);
  assert.deepEqual(await s.insert({ store_id: 'S05', seat: 1 }), { id: 1, store_id: 'S05' });
  await s.update(1, { ended_at: 'x' });
  assert.match(calls[0].url, /^https:\/\/x\.supabase\.co\/rest\/v1\/store_ads\?select=\*/);
  assert.equal(calls[0].init.headers.apikey, 'sb_secret_test');
  assert.equal(calls[1].init.method, 'POST');
  assert.equal(calls[2].init.method, 'PATCH');
  assert.match(calls[2].url, /store_ads\?id=eq\.1$/);
});

test('로그인 확인: 토큰 → 회원 → profiles 의 역할과 가게', async () => {
  const fetchFn = async (url: string, init: any) => {
    if (url.endsWith('/auth/v1/user')) return init.headers.Authorization === 'Bearer good' ? res(200, { id: 'u1' }) : res(401, {});
    if (/profiles\?id=eq\.u1&select=role,store_id$/.test(url)) return res(200, [{ role: 'merchant', store_id: 'S05' }]);
    throw new Error('모르는 주소 ' + url);
  };
  assert.deepEqual(await supabaseWho({ headers: { authorization: 'Bearer good' } }, { env: ENV, fetch: fetchFn }), { role: 'merchant', storeId: 'S05' });
  assert.equal(await supabaseWho({ headers: { authorization: 'Bearer bad' } }, { env: ENV, fetch: fetchFn }), null);
  assert.equal(await supabaseWho({ headers: {} }, { env: ENV, fetch: fetchFn }), null);
});

test('로그인 확인: Supabase 가 잠깐 멈추면(5xx·429) 로그인 안 함(401)이 아니라 503 (관리자가 로그아웃되지 않게)', async () => {
  for (const status of [500, 503, 429]) {
    const who = (input: any) => supabaseWho(input, { env: ENV, fetch: async () => res(status, {}) });
    const out = await handleAds({ method: 'GET', url: '/api/ads?view=admin', headers: { authorization: 'Bearer good' } }, { store: memStore(), now: NOW, who });
    assert.equal(out.status, 503, `Supabase ${status}`);
    assert.notEqual(out.body.error, 'auth');
    assert.match(out.body.message, /잠시 후/);
  }
});

// ── 첫 화면 배치 (웹사이트/js/kj-ads.js): 광고 가게 → 그 회차 배너 (맞는 원단이 없으면 다른 배너, 그래도 없으면 가게 칸 맨 앞) ──
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const KJAds = createRequire(import.meta.url)('../../웹사이트/js/kj-ads.js');
const storeOf = (id: string) => id.split('-')[0];
const SLOTS = [
  { slot: 'holiday', ids: ['S01-a', 'S05-a', 'S05-b', 'S05-c', 'S05-d'] },
  { slot: 'season', ids: ['S02-a'] },
  { slot: 'diy', ids: ['S04-a'] },
  { slot: 'baby', ids: ['S04-b', 'S01-b'] },
  { slot: 'trend', ids: ['S04-c'] },
  { slot: 'search', ids: ['S03-a'] },
  { slot: 'new', ids: ['S03-b'] },
];
const ad = (storeId: string, seat: number, slot: string) => ({ id: seat, storeId, storeName: storeId, seat, slot });

test('배치: 그 회차 배너에 그 가게 원단이 있으면 그 배너, 원단은 목록 순서대로 3개까지', () => {
  const r = KJAds.place([ad('S05', 1, 'holiday')], SLOTS, storeOf);
  assert.deepEqual(r.bySlot.holiday.ids, ['S05-a', 'S05-b', 'S05-c']);
  assert.equal(r.bySlot.holiday.ad.storeId, 'S05');
  assert.deepEqual(r.front, []);
});

test('배치: 그 배너에 맞는 원단이 없으면 다음 배너 중 맞는 빈 배너 (⑥ 은 건너뜀)', () => {
  const r = KJAds.place([ad('S03', 1, 'holiday')], SLOTS, storeOf);
  assert.deepEqual(Object.keys(r.bySlot), ['new']);
  assert.deepEqual(r.bySlot.new.ids, ['S03-b']);
});

test('배치: 어느 배너에도 맞는 원단이 없으면 가게 칸 맨 앞', () => {
  const r = KJAds.place([ad('S07', 1, 'holiday')], SLOTS, storeOf);
  assert.deepEqual(r.bySlot, {});
  assert.deepEqual(r.front.map((a: any) => a.storeId), ['S07']);
});

test('배치: 주제에 맞는 원단이 없는 가게도 남은 빈 배너에 그 가게 원단으로 바로 나온다 (2026-12-17 사용자)', () => {
  const any = (_slot: string, id: string) => [`${id}-x`, `${id}-y`];
  const r = KJAds.place([ad('S07', 1, 'holiday'), ad('S05', 2, 'season')], SLOTS, storeOf, any);
  assert.equal(r.bySlot.holiday.ad.storeId, 'S05'); // 주제에 맞는 가게가 먼저
  assert.ok(!r.bySlot.holiday.loose);
  assert.deepEqual([r.bySlot.season.ad.storeId, r.bySlot.season.ids, r.bySlot.season.loose], ['S07', ['S07-x', 'S07-y'], true]);
  assert.deepEqual(r.front, []);
  // 여섯 곳이 모두 나오고, 아기 배너는 맨 나중에 쓴다. ⑥ 검색 배너에는 광고가 없다
  const six = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'].map((s, i) => ad(s, i + 1, KJAds.AD_SLOTS[i]));
  const all = KJAds.place(six, SLOTS, storeOf, any);
  assert.deepEqual(Object.keys(all.bySlot).sort(), [...KJAds.AD_SLOTS].sort());
  assert.ok(!KJAds.place(six.slice(0, 5), SLOTS, storeOf, any).bySlot.baby);
  // 팔 원단이 하나도 없는 가게는 배너에 넣지 않는다
  assert.deepEqual(KJAds.place([ad('S07', 1, 'holiday')], SLOTS, storeOf, () => []).front.length, 1);
});

test('배치: 자기 배너에 맞는 광고가 먼저, 밀려난 광고는 빈 배너로', () => {
  // S04 는 기본 diy(맞음), S01 은 기본 holiday 인데 S01 이 baby 에도 있음 → S01 이 holiday 에 맞으니 holiday
  // S04 두 번째 광고가 아니라, 기본 칸에 맞는 원단이 없는 S02(기본 baby) 는 season 으로
  const r = KJAds.place([ad('S04', 3, 'diy'), ad('S02', 4, 'baby'), ad('S01', 1, 'holiday')], SLOTS, storeOf);
  assert.deepEqual(r.bySlot.diy.ids, ['S04-a']);
  assert.deepEqual(r.bySlot.holiday.ids, ['S01-a']);
  assert.deepEqual(r.bySlot.season.ids, ['S02-a']);
  assert.equal(r.bySlot.season.ad.storeId, 'S02');
});

test('배치: 다른 광고가 이미 차지한 배너로는 밀려 가지 않는다', () => {
  // S01 은 기본 trend(없음) → 다음 new(없음) → holiday(있지만 S05 가 차지) → season·diy(없음) → baby(있음)
  const r = KJAds.place([ad('S05', 1, 'holiday'), ad('S01', 5, 'trend')], SLOTS, storeOf);
  assert.equal(r.bySlot.holiday.ad.storeId, 'S05');
  assert.deepEqual(r.bySlot.baby.ids, ['S01-b']);
});

// 리뷰(2026-12-15): '비슷한 원단'으로 채운 칸은 배너 조건에 맞는 원단이 아니다 → 광고 원단으로 쓰지 않는다 (문구 "이 배너 조건에 맞는 원단" 실증)
test('배치: 목록 앞 matched 개(조건에 맞는 원단)만 광고 원단으로, 뒤의 비슷한 원단은 쓰지 않는다', () => {
  const slots = [
    { slot: 'holiday', ids: ['S01-a', 'S05-a', 'S05-b'], matched: 1 }, // S05 원단은 둘 다 '비슷한 원단'
    { slot: 'season', ids: ['S05-c', 'S02-a', 'S05-d'], matched: 2 }, // S05-c 만 조건에 맞음
  ];
  const r = KJAds.place([ad('S05', 1, 'holiday')], slots, storeOf);
  assert.equal(r.bySlot.holiday, undefined);
  assert.deepEqual(r.bySlot.season.ids, ['S05-c']);
  const none = KJAds.place([ad('S05', 1, 'holiday')], [{ slot: 'holiday', ids: ['S05-a'], matched: 0 }], storeOf);
  assert.deepEqual(none.front.map((a: any) => a.storeId), ['S05']);
});

test('더보기 광고 묶음: 배너에 보인 원단부터, 그 가게의 조건에 맞는 원단만 (비슷한 원단 빼고)', () => {
  const ids = ['S05-a', 'S01-a', 'S05-b', 'S05-c', 'S05-d'];
  assert.deepEqual(KJAds.adGroup(ids, 4, 'S05', storeOf, ['S05-b']), ['S05-b', 'S05-a', 'S05-c']);
  assert.deepEqual(KJAds.adGroup(ids, undefined, 'S05', storeOf, []), ['S05-a', 'S05-b', 'S05-c', 'S05-d']);
});

test('배치: 배너가 하나도 없으면(배너 에이전트를 못 읽은 날) 광고 가게는 모두 가게 칸 맨 앞', () => {
  const r = KJAds.place([ad('S05', 1, 'holiday'), ad('S01', 2, 'season')], [], storeOf);
  assert.deepEqual(r.front.map((a: any) => a.storeId), ['S05', 'S01']);
});

test('실제 위치: 광고마다 지금 나오는 배너, 맞는 배너가 없으면 front (관리자 화면 표시용)', () => {
  const ads = [ad('S01', 1, 'holiday'), ad('S04', 2, 'season'), ad('S09', 3, 'trend')];
  assert.deepEqual(KJAds.whereOf(KJAds.place(ads, SLOTS, storeOf)), { 1: 'holiday', 2: 'diy', 3: 'front' });
  assert.deepEqual(KJAds.whereOf(KJAds.place([], SLOTS, storeOf)), {});
});

// ── 광고 기간은 한 달 (2026-12-15 사용자: "광고를 받으면 1달 동안", 끝나기 1주일 전 연장 알림) ──
test('monthEnd: 시작한 날부터 한 달 (다음 달 같은 날의 하루 전), 그날이 없는 달은 그달 마지막 날', () => {
  const { monthEnd } = KJAds;
  assert.equal(monthEnd('2026-12-15'), '2027-01-14');
  assert.equal(monthEnd('2027-01-15'), '2027-02-14', '연장: 끝난 다음 날부터 한 달');
  assert.equal(monthEnd('2027-01-01'), '2027-01-31');
  assert.equal(monthEnd('2027-02-01'), '2027-02-28');
  assert.equal(monthEnd('2027-01-31'), '2027-02-28');
  assert.equal(monthEnd('2028-01-30'), '2028-02-29');
  assert.equal(monthEnd(''), '');
});

test('한 달 광고: 끝나기 7일 전부터 상인에게 연장 알림, 그 전에는 알림 없음', async () => {
  const at = async (iso: string) => {
    const { call, store } = setup(new Date(iso));
    await store.insert({ store_id: 'S05', seat: 1, starts_on: '2026-12-15', ends_on: KJAds.monthEnd('2026-12-15'), note: '' });
    return (await call('GET', '/api/ads?view=merchant', undefined, 'm05')).body;
  };
  assert.equal((await at('2027-01-06T03:00:00Z')).notice, null);
  assert.equal((await at('2027-01-07T03:00:00Z')).notice.daysLeft, 7);
  assert.equal((await at('2027-01-14T03:00:00Z')).notice.daysLeft, 0);
});

test('상인 보기 hasAd: 광고 중이거나 시작 전이면 true, 끝났거나 다른 가게 광고면 false', async () => {
  const { call, add, store } = setup();
  const has = async (who: string) => (await call('GET', '/api/ads?view=merchant', undefined, who)).body.hasAd;
  assert.equal(await has('m05'), false);
  await add('S05', '2026-12-15', '2027-01-14');
  assert.equal(await has('m05'), true);
  assert.equal(await has('m01'), false);
  await add('S01', '2027-02-01', '2027-02-28');
  assert.equal(await has('m01'), true, '시작 전 광고');
  store.rows[0].ended_at = '2026-12-15T02:00:00Z';
  assert.equal(await has('m05'), false, '끝낸 광고');
});

test('관리자 화면: 시작하는 날을 고르면 끝나는 날이 한 달 뒤로, 연장도 한 달 더', () => {
  const html = readFileSync(new URL('../../웹사이트/admin/index.html', import.meta.url), 'utf8');
  assert.match(html, /<script src="\/js\/kj-ads\.js"><\/script>/);
  assert.match(html, /\[name=startsOn\]'\)\.addEventListener\('change'/);
  assert.match(html, /monthEnd\(addDay\(a\.endsOn, 1\)\)/);
  assert.doesNotMatch(html, /addDay\(d\.today, 29\)|addDay\(a\.endsOn, 30\)/);
});

test('배너 제목 아래에는 광고한 가게 원단만 나온다 (사진 속 원단이 다른 가게 것이면 그 가게 첫 원단)', () => {
  const of = (id: string) => id.split('-')[0];
  assert.equal(KJAds.mainFabric(['S05-a', 'S05-b'], 'S05-b', 'S05', of), 'S05-b');
  assert.equal(KJAds.mainFabric(['S05-a', 'S05-b'], 'S01-z', 'S05', of), 'S05-a');
  assert.equal(KJAds.mainFabric(['S05-a'], null, 'S05', of), 'S05-a');
  assert.equal(KJAds.mainFabric([], null, 'S05', of), '');
});

test('권이 소개하는 말: 가게 이름 받침에 맞게 을/를', () => {
  assert.equal(KJAds.withObject('포근원단'), '포근원단을');
  assert.equal(KJAds.withObject('한올상회'), '한올상회를');
  assert.equal(KJAds.withObject('ABC'), 'ABC을(를)');
  // 배너에서 권이 하는 말: 배너 주제에 맞춰 추천하는 광고 말투 (2026-12-17 사용자)
  assert.equal(KJAds.adSay('season', '포근원단'), '이번 계절엔 포근원단을 추천해요!');
  assert.equal(KJAds.adSay('baby', '한올상회'), '아기 옷 만들 땐 한올상회를 추천해요!');
  assert.equal(KJAds.adSay('모르는 칸', '한올상회'), '원단 찾으신다면 한올상회를 추천해요!');
  assert.equal(new Set(KJAds.AD_SLOTS.map((s: string) => KJAds.adSay(s, '포근원단'))).size, KJAds.AD_SLOTS.length); // 배너마다 다른 말
});

// ── 사진 속 원단도 광고 가게 원단 (2026-12-15 사용자: "여기에 뜨는것도 광고받은 가게의 원단이면") ──
test('배치: 배너 사진을 그린 원단이 광고 가게 것이면 그 배너가 먼저, 사진 속 원단이 광고 원단 맨 앞', () => {
  const slots = [
    { slot: 'holiday', ids: ['S01-a', 'S05-a'], matched: 2, photo: 'S01-a' },
    { slot: 'season', ids: ['S05-b', 'S05-c', 'S05-d', 'S05-e'], matched: 4, photo: 'S05-e' },
    { slot: 'diy', ids: ['S05-f'], matched: 1, photo: null },
  ];
  const r = KJAds.place([ad('S05', 1, 'holiday')], slots, storeOf); // 자기 칸(holiday)에도 맞는 원단이 있지만 사진은 다른 가게 원단
  assert.deepEqual(Object.keys(r.bySlot), ['season']);
  assert.deepEqual(r.bySlot.season.ids, ['S05-e', 'S05-b', 'S05-c']);
  const own = KJAds.place([ad('S05', 1, 'holiday'), ad('S01', 2, 'season')], slots, storeOf); // 서로 사진 속 가게 쪽으로
  assert.equal(own.bySlot.season.ad.storeId, 'S05');
  assert.equal(own.bySlot.holiday.ad.storeId, 'S01');
  assert.deepEqual(KJAds.place([ad('S05', 3, 'diy')], slots.slice(2), storeOf).bySlot.diy.ids, ['S05-f']); // 사진 원단을 모르면 예전처럼
});

test('설명 칸의 원단: AI가 상상해서 그린 사진이면 광고 가게 원단, 실제 원단을 보고 그린 사진이면 그 원단 그대로', () => {
  const s05 = { storeId: 'S05', ids: ['S05-a', 'S05-b'] };
  assert.deepEqual(KJAds.lead({ id: 'S03-a', kind: 'like' }, s05, storeOf), { id: 'S05-a', kind: 'ad' });
  assert.deepEqual(KJAds.lead({ id: 'S05-z', kind: 'like' }, s05, storeOf), { id: 'S05-z', kind: 'like' }); // 비슷한 원단이 이미 그 가게 것
  assert.deepEqual(KJAds.lead({ id: 'S03-a', kind: 'drawn' }, s05, storeOf), { id: 'S03-a', kind: 'drawn' }); // 사진을 속이지 않는다
  assert.deepEqual(KJAds.lead(null, s05, storeOf), { id: 'S05-a', kind: 'ad' });
  assert.deepEqual(KJAds.lead({ id: 'S03-a', kind: 'like' }, null, storeOf), { id: 'S03-a', kind: 'like' }); // 광고가 없으면 그대로
  assert.equal(KJAds.lead(null, null, storeOf), null);
});

test('더보기 광고 묶음: 먼저 보여 준 원단이 겹쳐 적혀 있어도 한 번만', () => {
  assert.deepEqual(KJAds.adGroup(['S05-a', 'S01-a', 'S05-b', 'S05-c'], 4, 'S05', storeOf, ['S05-b', 'S05-b', 'S01-a', null]), ['S05-b', 'S05-a', 'S05-c']);
});

// ── 미리보기 서버(웹사이트/serve.mjs)의 광고 (2026-12-15: 실제 사이트에는 광고가 있는데 미리보기에는 안 보였음) ──

test('미리보기: 이 컴퓨터에 저장한 광고가 없으면 실제 사이트의 광고를 읽어 보여 주고, 관리자·상인 보기와 쓰기는 실제 사이트로 보내지 않는다', async () => {
  const { createServer } = await import('node:http');
  const { spawn } = await import('node:child_process');
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const listen = (s: any) => new Promise<number>(r => s.listen(0, '127.0.0.1', () => r(s.address().port)));
  const asked: string[] = [];
  const live = createServer((q, r) => { asked.push(q.method + ' ' + q.url); r.setHeader('content-type', 'application/json'); r.end(JSON.stringify({ today: '2026-12-15', round: 0, ads: [{ id: 1, storeId: 'S05' }] })); });
  const livePort = await listen(live);
  const spare = createServer(); const port = await listen(spare); await new Promise(r => spare.close(r));
  const file = join(mkdtempSync(join(tmpdir(), 'kj-ads-')), 'store-ads.json');
  const server = spawn(process.execPath, [fileURLToPath(new URL('../../웹사이트/serve.mjs', import.meta.url)), `--port=${port}`, `--api=http://127.0.0.1:${livePort}`, `--ads-file=${file}`], { stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    await new Promise<void>((ok, no) => { server.stdout.once('data', () => ok()); server.once('exit', c => no(new Error('미리보기가 꺼짐 ' + c))); });
    const url = `http://127.0.0.1:${port}/api/ads`;
    const ids = async () => (await (await fetch(url)).json()).ads.map((a: any) => a.storeId);
    assert.deepEqual(await ids(), ['S05']);
    assert.deepEqual(asked, ['GET /api/ads']);
    await fetch(url + '?view=admin');
    await fetch(url, { method: 'POST', body: JSON.stringify({ action: 'add', storeId: 'S01' }) });
    assert.deepEqual(asked, ['GET /api/ads'], '읽기 하나만 실제 사이트로 간다');
    writeFileSync(file, JSON.stringify({ next: 2, rows: [{ id: 1, store_id: 'S02', seat: 1, starts_on: '2026-01-01', ends_on: '2026-01-31', ended_at: null }] }));
    assert.deepEqual(await ids(), [], '이 컴퓨터에서 광고를 시험 중이면 그 목록만 (끝난 광고는 안 나온다)');
    assert.equal(asked.length, 1);
  } finally { server.kill(); live.close(); }
});

test('배치: 배너를 만들 때 정해 둔 광고 가게(made)가 있으면 자기 차례 배너보다 그 배너에 먼저', () => {
  const slots = [{ slot: 'holiday', ids: ['S01-a', 'S05-a'] }, { slot: 'season', ids: ['S05-b', 'S01-b'], made: 'S05' }, { slot: 'diy', ids: ['S04-a'], made: 'S01' }];
  const r = KJAds.place([ad('S05', 1, 'holiday'), ad('S01', 2, 'season')], slots, storeOf);
  assert.equal(r.bySlot.season.ad.storeId, 'S05');
  assert.equal(r.bySlot.holiday.ad.storeId, 'S01'); // diy 로 정해 뒀지만 그 배너에 보여 줄 원단이 없으면 예전 순서로
  assert.equal(r.bySlot.diy, undefined);
  assert.deepEqual(Object.keys(KJAds.place([ad('S01', 2, 'season')], slots, storeOf).bySlot), ['season']); // 정해 둔 가게의 광고가 끝났으면 다른 가게가 쓸 수 있다
});

// ── 상인 화면의 권: 조건에 맞을 때마다 그림이 바뀐다 (2026-12-15 사용자) ──

test('상인 화면: 페이지를 열어 둔 채로도 조건이 바뀔 때마다 권이 바뀐다 (기본 → 기쁨 → 승인 소식 → 기본 → 비상 → 기쁨 → 기본)', async () => {
  const vm = await import('node:vm');
  const { fakeDom, flush, textOf, findAll, button, click } = await import('./fake-dom.ts');
  const { call, add, deps, applyPaid, store } = setup();
  const { document } = fakeDom() as any;
  const saved: Record<string, string> = {};
  const win: any = { setInterval: (f: any, ms: number) => { win.tick = f; win.every = ms; }, localStorage: { getItem: (k: string) => saved[k] ?? null, setItem: (k: string, v: string) => { saved[k] = v; } } };
  vm.runInNewContext(readFileSync(new URL('../../웹사이트/js/kj-seller.js', import.meta.url), 'utf8'), { window: win, document });
  let back: any;
  document.hidden = false;
  document.addEventListener = (type: string, f: any) => { if (type === 'visibilitychange') back = f; };
  let asked = 0;
  const kj = { api: async (url: string, body?: any) => {
    asked++;
    const r = await call(body ? 'POST' : 'GET', url, body, 'm05');
    if (r.status >= 400) throw new Error(r.body.message);
    return r.body;
  } };
  const host = document.createElement('div');
  const at = (day: string) => { deps.now = new Date(day + 'T03:00:00Z'); };
  const face = () => { const i = findAll(host, (e: any) => e.tagName === 'IMG' && !e.hidden); assert.equal(i.length, 1, '권은 하나만'); return i[0].attrs.src.replace('/images/kwon/', ''); };

  await win.KJSeller.watchAd(kj, host);
  assert.equal(face(), 'kwon.webp');
  assert.ok(button(host, '바로 신청하기'));

  click(button(host, '바로 신청하기'));
  const form = findAll(host, (e: any) => e.tagName === 'FORM')[0];
  await back(); await flush();
  assert.equal(findAll(host, (e: any) => e.tagName === 'FORM')[0], form, '달라진 것이 없으면 적던 신청서를 건드리지 않는다');

  await applyPaid('m05');
  await back(); await flush();
  assert.equal(face(), 'kwon-thanks.webp', '결제를 마치면');

  const id = (await add('S05', '2026-12-20', '2027-01-19')).body.ad.id;
  await back(); await flush();
  assert.equal(face(), 'kwon-thanks.webp', '신청한 가게의 광고를 관리자가 넣으면');
  assert.match(textOf(host), /관리자가 승인했어요.*12월 20일\(일\)에 시작/);
  click(button(host, '확인했어요')); await flush();
  assert.equal(face(), 'kwon.webp', '광고 시작 전');
  assert.match(textOf(host), /곧 광고를 시작해요/);

  at('2027-01-11');
  await win.tick(); await flush();
  assert.equal(face(), 'kwon.webp', '8일 남음');
  assert.match(textOf(host), /8일 남았어요/);

  deps.now = new Date('2027-01-11T15:00:00Z'); // 한국 1월 12일 0시
  await win.tick(); await flush();
  assert.equal(face(), 'kwon-alert.webp', '7일 남은 날이 되는 순간');

  click(button(host, '연장 신청하기')); await flush();
  assert.equal(face(), 'kwon-thanks.webp', '연장 신청하면');
  await win.tick(); await flush();
  assert.equal(face(), 'kwon-thanks.webp');

  await call('POST', '/api/ads', { action: 'extend', id, endsOn: '2027-02-18' }, 'admin');
  await back(); await flush();
  assert.equal(face(), 'kwon.webp', '관리자가 연장하면');

  at('2027-02-18');
  await win.tick(); await flush();
  assert.equal(face(), 'kwon-alert.webp', '끝나는 날');
  assert.match(textOf(host), /오늘/);
  at('2027-02-19');
  await win.tick(); await flush();
  assert.equal(face(), 'kwon.webp', '끝난 다음 날에는 다시 권한다');
  assert.ok(button(host, '바로 신청하기'));

  const n = asked;
  document.hidden = true;
  await win.tick(); await back();
  assert.equal(asked, n, '안 보는 동안에는 묻지 않는다');
  document.hidden = false;
  store.list = async () => { throw new Error('끊김'); };
  await win.tick(); await flush();
  assert.equal(face(), 'kwon.webp', '못 읽으면 보이던 것을 그대로 둔다');
  assert.ok(win.every >= 60000 && win.every <= 600000);
});

// ── 신청 승인 (2026-12-15 사용자: 관리자 화면에서 신청을 받고 승인하면 상인 화면에서 디자이너 권이 알려 준다) ──
test('신청 승인: 광고가 바로 들어가고 목록에서 빠지며, 그 상인 보기에만 승인한 때가 나온다', async () => {
  const { store, call, applyPaid } = setup();
  await applyPaid('m05');
  const approve = (body: any, token = 'admin') => call('POST', '/api/ads', { action: 'approve', id: 1, startsOn: '2026-12-15', endsOn: '2027-01-14', ...body }, token);
  assert.equal((await approve({}, 'm05')).status, 403, '상인이 스스로 승인할 수 없다');
  assert.equal((await approve({ id: 9 })).status, 404);
  assert.equal((await approve({ startsOn: '2026-13-01' })).status, 400);
  assert.equal(store.rows.length, 0, '틀린 요청은 아무것도 넣지 않는다');
  const r = await approve({ storeId: 'S01' });
  assert.equal(r.status, 201);
  assert.deepEqual([r.body.ad.storeId, r.body.ad.startsOn, r.body.ad.endsOn, r.body.ad.active], ['S05', '2026-12-15', '2027-01-14', true], '가게는 신청서의 가게로');
  const adm = (await call('GET', '/api/ads?view=admin', undefined, 'admin')).body;
  assert.deepEqual([adm.requests.length, adm.ads.length], [0, 1]);
  assert.equal((await call('GET', '/api/ads')).body.ads.length, 1, '첫 화면에 바로 나온다');
  const mer = (await call('GET', '/api/ads?view=merchant', undefined, 'm05')).body;
  assert.equal(mer.ad.approvedAt, NOW.toISOString());
  assert.equal(mer.request, null);
  assert.equal((await approve({})).status, 409, '두 번 눌러도 광고는 하나');
  assert.equal(store.rows.length, 1);
});

test('신청 승인: 자리가 없으면 승인되지 않고 신청이 그대로 남는다, 결제 전 신청은 승인할 수 없다', async () => {
  const { store, call, add, applyPaid } = setup();
  await applyPaid('m05');
  for (const id of ['S01', 'S02', 'S03', 'S04', 'S06', 'S07']) await add(id, '2026-12-15', '2027-01-14');
  const r = await call('POST', '/api/ads', { action: 'approve', id: 1, startsOn: '2026-12-15', endsOn: '2027-01-14' }, 'admin');
  assert.equal(r.status, 409);
  assert.match(r.body.message, /6개가 모두/);
  assert.equal((await call('GET', '/api/ads?view=admin', undefined, 'admin')).body.requests.length, 1);
  const n = setup();
  await n.call('POST', '/api/ads', { action: 'apply', storeName: '가게', phone: '010-1234-5678' }, 'm05');
  assert.equal((await n.call('POST', '/api/ads', { action: 'approve', id: 1, startsOn: '2026-12-15', endsOn: '2027-01-14' }, 'admin')).status, 404);
  assert.equal(n.store.rows.length, 0);
  assert.equal(store.rows.length, 6);
});

test('승인한 때: 신청 없이 관리자가 직접 넣은 광고나 목록에서만 뺀 신청에는 나오지 않고, 신청한 가게를 직접 넣으면 나온다', async () => {
  const { call, add, applyPaid, deps } = setup();
  const approvedAt = async (t: string) => (await call('GET', '/api/ads?view=merchant', undefined, t)).body.ad.approvedAt;
  await add('S01', '2026-12-15', '2027-01-14');
  assert.equal(await approvedAt('m01'), null);
  await applyPaid('m05');
  await call('POST', '/api/ads', { action: 'request-done', id: 1 }, 'admin');
  deps.now = new Date('2026-12-15T05:00:00Z');
  await add('S05', '2026-12-15', '2027-01-14');
  assert.equal(await approvedAt('m05'), null, '목록에서만 뺀 신청은 승인이 아니다');
  const b = setup();
  await b.applyPaid('m05');
  await b.add('S05', '2026-12-15', '2027-01-14');
  assert.equal((await b.call('GET', '/api/ads?view=merchant', undefined, 'm05')).body.ad.approvedAt, NOW.toISOString());
});

test('저장소: 기다리는 신청과 결제한 신청을 읽는다 (승인한 신청도 있어야 상인에게 알려 준다)', async () => {
  const urls: string[] = [];
  await supabaseStore({ env: ENV, fetch: (async (u: string) => { urls.push(u); return res(200, []); }) as any }).requests();
  assert.match(urls[0], /[?&]or=\(done_at\.is\.null,paid_at\.not\.is\.null\)/);
  assert.doesNotMatch(urls[0], /payment_key/);
});

test('광고 넣기 가게 고르기: 이미 광고 중이거나 곧 시작하는 가게는 빠지고, 끝난 가게는 다시 나온다 (2026-12-15 사용자)', () => {
  const ads = [{ storeId: 'S01', active: true }, { storeId: 'S02', upcoming: true }, { storeId: 'S03', ended: true }];
  assert.deepEqual(KJAds.openStores(STORES.slice(0, 4), ads).map((s: any) => s.id), ['S03', 'S04']);
  const html = readFileSync(new URL('../../웹사이트/admin/index.html', import.meta.url), 'utf8');
  assert.match(html, /KJAds\.openStores\(d\.stores, d\.ads\)/);
});

test('관리자 화면: 들어온 신청 칸은 신청이 없어도 보이고 [승인하기]가 있다', () => {
  const html = readFileSync(new URL('../../웹사이트/admin/index.html', import.meta.url), 'utf8');
  assert.match(html, /들어온 광고 신청/);
  assert.match(html, /지금 기다리는 신청이 없어요/);
  assert.match(html, /승인하기/);
  assert.match(html, /action: 'approve'/);
});

test('상인 화면: 관리자가 승인하면 권이 "관리자가 승인했어요"라고 알려 주고, [확인했어요]를 누르면 남은 날 안내로 바뀐다', async () => {
  const vm = await import('node:vm');
  const { fakeDom, flush, textOf, button, click } = await import('./fake-dom.ts');
  const { call, applyPaid } = setup();
  const { document } = fakeDom() as any;
  const saved: Record<string, string> = {};
  const open = async () => {
    const win: any = { setInterval: (f: any) => { win.tick = f; }, localStorage: { getItem: (k: string) => saved[k] ?? null, setItem: (k: string, v: string) => { saved[k] = v; } } };
    delete document.addEventListener; // 화면을 열자마자 로그인부터 묻는 부분은 빼고
    vm.runInNewContext(readFileSync(new URL('../../웹사이트/js/kj-seller.js', import.meta.url), 'utf8'), { window: win, document });
    document.addEventListener = () => {};
    const host = document.createElement('div');
    await win.KJSeller.watchAd({ api: async (url: string) => (await call('GET', url, undefined, 'm05')).body }, host);
    await flush();
    return { win, host };
  };
  await applyPaid('m05');
  const { win, host } = await open();
  assert.match(textOf(host), /관리자가 승인하면/, '기다리는 동안');
  await call('POST', '/api/ads', { action: 'approve', id: 1, startsOn: '2026-12-15', endsOn: '2027-01-14' }, 'admin');
  await win.tick(); await flush();
  assert.match(textOf(host), /관리자가 승인했어요/);
  assert.match(textOf(host), /1월 14일\(목\)까지/);
  assert.match(textOf((await open()).host), /관리자가 승인했어요/, '확인하기 전에는 다시 열어도 보인다');
  click(button(host, '확인했어요')); await flush();
  assert.doesNotMatch(textOf(host), /승인했어요/);
  assert.match(textOf(host), /만료까지 30일 남았어요/);
  assert.doesNotMatch(textOf((await open()).host), /승인했어요/, '확인한 뒤에는 다시 열어도 남은 날만');
});

test('관리자 화면 위쪽: 검은 줄 대신 사이트와 같은 로고와 메뉴 줄 (2026-12-15 사용자)', () => {
  const html = readFileSync(new URL('../../웹사이트/admin/index.html', import.meta.url), 'utf8');
  assert.match(html, /<header class="shead">[\s\S]*\/images\/logo\.png[\s\S]*<\/header>/);
  assert.doesNotMatch(html, /\.top\{|class="top"/);
  for (const [, id] of html.matchAll(/<a href="#([\w-]+)">/g)) assert.match(html, new RegExp(`id="${id}"`), `메뉴 ${id} 칸이 있어야 한다`);
});
