// 문의·견본 신청·알림 (api/_talk.mjs, 웹사이트/js/kj-talk.js)과 회원 탈퇴 (api/_leave.mjs). 2026-12-17 사용자 요청
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
// @ts-expect-error 타입 선언이 없는 .mjs
import { handleTalk, brevoMail, supabasePerson, MAX_BODY, MAX_NOTES, PER_MINUTE, threadId } from '../../api/_talk.mjs';
// @ts-expect-error 타입 선언이 없는 .mjs
import { handleLeave, leaveDb } from '../../api/_leave.mjs';
// @ts-expect-error 타입 선언이 없는 .mjs
import handler from '../../api/hit.mjs';

const read = (p: string) => readFileSync(new URL('../../웹사이트/' + p, import.meta.url), 'utf8');
const require = createRequire(import.meta.url);

/** 진짜 Redis 처럼 답하는 작은 저장소. 모르는 명령은 던진다 */
function store() {
  const kv = new Map<string, any>();
  const at = (k: string, make: () => any) => kv.get(k) ?? kv.set(k, make()).get(k);
  const H = (k: string) => at(k, () => new Map()), S = (k: string) => at(k, () => new Set()), L = (k: string) => at(k, () => []);
  const cut = (a: any[], s: number, e: number) => a.slice(s, e < 0 ? a.length + e + 1 : e + 1);
  const run: any = {
    GET: (k: string) => kv.get(k) ?? null, DEL: (k: string) => Number(kv.delete(k)), ECHO: (v: string) => v,
    SET: (k: string, v: string, ...o: any[]) => (o.includes('NX') && kv.has(k) ? null : (kv.set(k, v), 'OK')),
    INCR: (k: string) => { kv.set(k, Number(kv.get(k) ?? 0) + 1); return kv.get(k); },
    HSET: (k: string, ...p: any[]) => { for (let i = 0; i < p.length; i += 2) H(k).set(p[i], String(p[i + 1])); return 1; }, HGETALL: (k: string) => (kv.has(k) ? [...H(k)].flat() : []), HDEL: (k: string, f: string) => Number(H(k).delete(f)), HGET: (k: string, f: string) => H(k).get(f) ?? null,
    RPUSH: (k: string, v: string) => L(k).push(v), LPUSH: (k: string, v: string) => L(k).unshift(v), LLEN: (k: string) => (kv.get(k) || []).length, LRANGE: (k: string, s: number, e: number) => cut(kv.get(k) || [], s, e), LTRIM: (k: string, s: number, e: number) => { kv.set(k, cut(L(k), s, e)); return 'OK'; },
    ZADD: (k: string, n: number, m: string) => { H(k).set(m, n); return 1; }, ZCARD: (k: string) => (kv.get(k) || new Map()).size, ZREM: (k: string, m: string) => Number(H(k).delete(m)),
    ZRANGE: (k: string, s: number, e: number, rev?: string) => { const a = [...(kv.get(k) || new Map())].sort((x: any, y: any) => x[1] - y[1]).map((x: any) => x[0]); return cut(rev ? a.reverse() : a, s, e); },
    SADD: (k: string, v: string) => { S(k).add(v); return 1; }, SREM: (k: string, v: string) => Number((kv.get(k) || new Set()).delete(v)), SCARD: (k: string) => (kv.get(k) || new Set()).size, SISMEMBER: (k: string, v: string) => Number((kv.get(k) || new Set()).has(v)),
  };
  return { kv, redis: async (cmds: any[][]) => cmds.map(([c, ...a]) => run[c](...a)) };
}
const people: any = {
  kim: { id: 'u-kim', name: '김바늘', role: 'customer', storeId: null }, lee: { id: 'u-lee', name: '이단추', role: 'customer', storeId: null },
  s1: { id: 'u-s1', name: '한올', role: 'merchant', storeId: 'S01' }, s2: { id: 'u-s2', name: '모시', role: 'merchant', storeId: 'S02' }, adm: { id: 'u-a', name: '관리자', role: 'admin', storeId: null },
};
function setup(rows: any = {}) {
  const { kv, redis } = store();
  const db = {
    product: async (id: string) => (id === 'F1' || id === 'F2' ? { id, name: '흰 린넨', store_id: 'S01', store_name: '한올상회', status: 'visible', thumb_path: 'S01/a.jpg' } : id === 'HID' ? { id, store_id: 'S01', status: 'hidden' } : null),
    order: async (id: string) => rows.order?.[id] ?? null, item: async (id: string) => rows.item?.[id] ?? null, quote: async (id: string) => rows.quote?.[id] ?? null,
  };
  let tick = 0; const mails: any[] = [];
  const deps: any = { redis, db, who: async (h: any) => people[h.who] ?? null, mail: { on: true, send: async (t: any, n: any) => { mails.push([t, n]); } }, now: () => new Date(Date.UTC(2026, 11, 17, 0, 0, tick++)) };
  const call = (who: string | null, body?: any, url = '/api/hit?view=talk') => handleTalk({ method: body ? 'POST' : 'GET', url, body, headers: { who } } as any, deps) as Promise<any>;
  return { kv, redis, call, mails, rest: () => [...kv.keys()].filter(k => k.startsWith('talk:rate')).forEach(k => kv.delete(k)) };
}
const to = { name: '김바늘', phone: '010-1234-5678', address: '대구 중구 큰장로 26 101호' };

test('문의: 손님이 물어보면 그 가게만 보고, 답하면 손님에게 알림이 간다', async () => {
  const t = setup();
  const r = await t.call('kim', { action: 'ask', fabric: 'F1', body: ' 30마 있나요?\u0007 ' });
  assert.equal(r.status, 200);
  const shop = (await t.call('s1')).body;
  assert.deepEqual([shop.threads.length, shop.threads[0].name, shop.threads[0].lines[0].body, shop.threads[0].unread, shop.unread], [1, '김바늘', '30마 있나요?', 1, 1]);
  assert.equal(JSON.stringify(shop).includes('u-kim'), false, '사람 번호는 나가지 않는다');
  assert.equal((await t.call('s2')).body.threads.length, 0);
  assert.equal((await t.call('lee')).body.threads.length, 0);
  for (const who of ['s2', 'lee']) assert.equal((await t.call(who, { action: 'reply', id: r.body.id, body: '끼어들기' })).status, 404);
  assert.equal((await t.call('s1', { action: 'reply', id: r.body.id, body: '네, 있어요' })).status, 200);
  const mine = (await t.call('kim')).body;
  assert.deepEqual(mine.threads[0].lines.map((l: any) => [l.mine, l.body]), [[true, '30마 있나요?'], [false, '네, 있어요']]);
  assert.deepEqual([mine.threads[0].unread, mine.notes[0].title, mine.notes[0].href, mine.unread], [1, '가게에서 답이 왔어요', '/cart/#talk', 1]);
  await t.call('kim', { action: 'read', id: r.body.id }); await t.call('kim', { action: 'seen' });
  const after = (await t.call('kim')).body;
  assert.deepEqual([after.threads[0].unread, after.unread], [0, 0]);
});

test('문의: 같은 원단은 한 대화로 이어지고, 둘이 같이 써도 글이 사라지지 않는다', async () => {
  const t = setup();
  const { id } = (await t.call('kim', { action: 'ask', fabric: 'F1', body: '하나' })).body;
  await Promise.all([t.call('kim', { action: 'ask', fabric: 'F1', body: '둘' }), t.call('s1', { action: 'reply', id, body: '셋' })]);
  await t.call('kim', { action: 'ask', fabric: 'F2', body: '다른 원단' });
  const { threads } = (await t.call('kim')).body;
  assert.equal(threads.length, 2);
  assert.equal(threads.find((x: any) => x.id === id).lines.length, 3);
  assert.equal(threads[0].fabric, 'F2', '새 대화가 위');
});

test('문의: 로그인·계정 종류·글자 수·없는 원단·너무 잦은 글을 막는다', async () => {
  const t = setup();
  const ask = (who: string | null, more = {}) => t.call(who, { action: 'ask', fabric: 'F1', body: '안녕하세요', ...more }).then(r => r.status);
  assert.equal(await ask(null), 401);
  assert.equal(await ask('s1'), 403);
  assert.equal(await ask('adm'), 403);
  assert.equal(await ask('kim', { body: '  ' }), 400);
  assert.equal(await ask('kim', { body: '가'.repeat(MAX_BODY + 1) }), 400);
  assert.equal(await ask('kim', { fabric: 'HID' }), 404);
  assert.equal(await ask('kim', { fabric: 'a/../b' }), 400);
  t.rest();
  for (let i = 0; i < PER_MINUTE; i++) assert.equal(await ask('kim'), 200);
  assert.equal(await ask('kim'), 429);
});

test('견본: 택배면 주소를 받고, 그 가게만 보며, 답하면 주소를 지운다', async () => {
  const t = setup();
  const ask = (more: any) => t.call('kim', { action: 'swatch', fabric: 'F1', way: 'parcel', to, ...more });
  assert.equal((await ask({ way: '비행기' })).status, 400);
  assert.equal((await ask({ to: { ...to, phone: '1234' } })).status, 400);
  assert.equal((await ask({ to: { ...to, address: '대구' } })).status, 400);
  const r = await ask({ body: '네이비로요' });
  assert.equal(r.status, 200);
  assert.equal((await ask({})).status, 409, '답을 기다리는 동안 또 신청하지 않는다');
  const shop = (await t.call('s1')).body.threads[0];
  assert.deepEqual(shop.swatch.to, to);
  assert.equal(JSON.stringify((await t.call('kim')).body).includes(to.address), false);
  assert.equal(JSON.stringify(t.mails).includes('큰장로'), false, '메일·알림에는 주소가 없다');
  assert.equal((await t.call('kim', { action: 'swatch-done', id: r.body.id, result: 'sent' })).status, 403);
  assert.equal((await t.call('s1', { action: 'swatch-done', id: r.body.id, result: 'sent' })).status, 200);
  assert.equal([...t.kv.values()].some(v => JSON.stringify(v instanceof Map ? [...v] : v instanceof Set ? [...v] : v).includes('큰장로')), false, '저장소 어디에도 주소가 남지 않는다');
  assert.equal((await t.call('s1', { action: 'swatch-done', id: r.body.id, result: 'no' })).status, 409);
  assert.equal((await t.call('kim')).body.notes[0].title, '견본을 보냈어요');
  t.rest();
  assert.equal((await t.call('kim', { action: 'swatch', fabric: 'F1', way: 'visit' })).status, 200, '끝난 뒤에는 다시 신청할 수 있다');
});

test('견본: 두 번 눌러도 신청은 하나', async () => {
  const t = setup();
  const r = await Promise.all([1, 2].map(() => t.call('kim', { action: 'swatch', fabric: 'F1', way: 'visit' })));
  assert.deepEqual(r.map(x => x.status).sort(), [200, 409]);
});

test('주문·견적 알림: 서버가 읽은 상태로만, 관계있는 사람이 부를 때만, 한 번만', async () => {
  const rows: any = {
    order: { O1: { user_id: 'u-kim', status: 'paid', items: [{ store_id: 'S01', product_name: '흰 린넨', prep_status: 'preparing' }, { store_id: 'S01', product_name: '검정 면', prep_status: 'preparing' }, { store_id: 'S02', product_name: '거즈', prep_status: 'preparing' }] }, O2: { user_id: 'u-kim', status: 'pending_payment', items: [] } },
    item: { I1: { store_id: 'S01', user_id: 'u-kim', product_name: '흰 린넨', amount: 12000, prep_status: 'preparing' } },
    quote: { Q1: { store_id: 'S01', user_id: 'u-kim', session_id: 's-1', product_name: '흰 린넨', status: 'requested' } },
  };
  const t = setup(rows);
  const ev = (who: string, kind: string, id: string) => t.call(who, { action: 'event', kind, id }).then(r => r.body.told);
  assert.equal(await ev('lee', 'order', 'O1'), 0, '남의 주문');
  assert.equal(await ev('kim', 'order', 'O2'), 0, '아직 결제 전');
  assert.equal(await ev('kim', 'order', 'O1'), 2, '가게마다 한 번');
  assert.equal(await ev('kim', 'order', 'O1'), 0, '두 번 불러도 다시 알리지 않는다');
  assert.match((await t.call('s1')).body.notes[0].text, /흰 린넨 외 1가지/);
  assert.equal(await ev('s1', 'item', 'I1'), 0, '준비 중일 때는 알릴 것이 없다');
  rows.item.I1.prep_status = 'cancelled';
  assert.equal(await ev('s2', 'item', 'I1'), 0);
  assert.equal(await ev('s1', 'item', 'I1'), 1);
  assert.match((await t.call('kim')).body.notes[0].text, /12,000원을 환불/);
  assert.equal(await ev('kim', 'quote', 'Q1'), 1);
  rows.quote.Q1.status = 'countered'; rows.quote.Q1.merchant_response = { kind: 'counter' };
  assert.equal(await ev('s1', 'quote', 'Q1'), 1);
  assert.equal((await t.call('kim')).body.notes[0].href, '/?quote=1&s=s-1');
  rows.quote.Q1.status = 'awaiting_payment';
  assert.equal(await ev('kim', 'quote', 'Q1'), 1);
  assert.equal((await t.call('s1')).body.notes[0].title, '손님이 제안을 받아들였어요');
});

test('알림은 30개까지, 글을 여러 번 써도 메일은 10분에 한 통', async () => {
  const t = setup();
  for (let i = 0; i < MAX_NOTES + 5; i++) { t.rest(); await t.call('kim', { action: 'ask', fabric: 'F1', body: `${i}번째` }); }
  const d = (await t.call('s1', undefined, '/api/hit?view=talk&only=notes')).body;
  assert.equal(d.notes.length, MAX_NOTES);
  assert.equal('threads' in d, false);
  assert.equal(t.mails.length, 1);
});

test('메일: 열쇠가 없으면 꺼져 있고, 시연 계정에는 보내지 않으며, 글 내용은 넣지 않는다', async () => {
  assert.equal(brevoMail({ env: {} as any }).on, false);
  const sent: any[] = [];
  const env: any = { BREVO_API_KEY: 'k', MAIL_FROM: 'a@b.c', SUPABASE_URL: 'https://sb', SUPABASE_SECRET_KEY: 's' };
  const fake: any = async (url: string, init: any = {}) => {
    if (url.includes('brevo')) { sent.push(JSON.parse(init.body)); return new Response('{}'); }
    if (url.includes('/profiles')) return Response.json([{ id: 'a' }, { id: 'b' }]);
    return Response.json({ email: url.endsWith('/a') ? 's01@keunjang.test' : 'real@shop.kr' });
  };
  const m = brevoMail({ env, fetch: fake });
  await m.send({ side: 's', id: 'S01' }, { title: '손님이 물어봤어요', text: '비밀 이야기', href: '/seller/#talk' });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to[0].email, 'real@shop.kr');
  assert.equal(JSON.stringify(sent).includes('비밀'), false);
});

// ── 탈퇴 ─────────────────────────────────────────────────

function leaving(over: any = {}) {
  const t = setup(), did: string[] = [], gone: string[] = [];
  const db: any = { isDemoStore: async (id: string) => id === 'S02', storeBusy: async () => false, adWaiting: async () => false, customerBusy: async () => false,
    closeStore: async () => { did.push('store'); }, closeCustomer: async () => { did.push('customer'); }, removeUser: async (m: any) => { did.push('user:' + m.id); return false; }, ...over };
  const photos = { remove: async (n: string[]) => { gone.push(...n); } }, storePhotos = { list: async () => [{ name: 'S01.1.jpg' }, { name: 'S011.1.jpg' }], remove: photos.remove };
  const leave = (who: string | null, body?: any) => handleLeave({ method: body ? 'POST' : 'GET', body, headers: { who } } as any, { who: async (h: any) => people[h.who] ?? null, db, redis: t.redis, photos, storePhotos } as any) as Promise<any>;
  return { ...t, did, gone, leave };
}

test("탈퇴: '탈퇴'를 적어야 하고, 관리자·시연용 가게·준비 중인 주문이 있으면 막는다", async () => {
  const t = leaving();
  assert.equal((await t.leave(null, { confirm: '탈퇴' })).status, 401);
  assert.equal((await t.leave('kim', { confirm: '네' })).status, 400);
  assert.equal((await t.leave('adm', { confirm: '탈퇴' })).status, 403);
  assert.equal((await t.leave('s2', { confirm: '탈퇴' })).status, 403);
  const busy = leaving({ customerBusy: async () => true, storeBusy: async () => true });
  for (const who of ['kim', 's1']) { assert.equal((await busy.leave(who)).body.can, false); assert.equal((await busy.leave(who, { confirm: '탈퇴' })).status, 409); }
  assert.deepEqual([...t.did, ...busy.did], []);
});

test('탈퇴: 손님의 작품·하트·댓글·문의·알림만 지우고 남의 것은 남긴다', async () => {
  const t = leaving();
  await t.call('kim', { action: 'swatch', fabric: 'F1', way: 'parcel', to }); await t.call('lee', { action: 'ask', fabric: 'F1', body: '저는 남아요' });
  const post = (id: string, uid: string) => JSON.stringify({ id, uid, name: 'x', at: '2026-12-17', status: 'ok', photo: id + '.jpg', title: 't', body: '', fabrics: [] });
  await t.redis([['HSET', 'works:posts', 'u0123456789ab', post('u0123456789ab', 'u-kim'), 'uaaaaaaaaaaaa', post('uaaaaaaaaaaaa', 'u-lee')], ['SADD', 'works:likes:w01', 'u-kim'], ['SADD', 'works:likes:w01', 'u-lee'],
    ['HSET', 'works:comments:uaaaaaaaaaaaa', 'c1', JSON.stringify({ uid: 'u-kim', body: 'a' }), 'c2', JSON.stringify({ uid: 'u-lee', body: 'b' })]]);
  assert.equal((await t.leave('kim', { confirm: '탈퇴' })).status, 200);
  assert.deepEqual(t.did, ['customer', 'user:u-kim']);
  assert.deepEqual(t.gone, ['u0123456789ab.jpg']);
  const left = JSON.stringify([...t.kv].map(([k, v]) => [k, v instanceof Map || v instanceof Set ? [...v] : v]));
  assert.equal(left.includes('u-kim'), false, '내 번호가 어디에도 안 남는다');
  assert.equal(left.includes('큰장로'), false);
  assert.ok(left.includes('저는 남아요') && left.includes('c2') && left.includes('uaaaaaaaaaaaa'));
  assert.equal((await t.call('s1')).body.threads.length, 1, '가게에는 남은 손님의 대화만');
});

test('탈퇴: 상인이면 가게를 닫고, 손님은 나눈 글을 볼 수 있지만 더 쓸 수 없다', async () => {
  const t = leaving();
  const { id } = (await t.call('kim', { action: 'swatch', fabric: 'F1', way: 'parcel', to })).body;
  assert.equal((await t.leave('s1', { confirm: '탈퇴' })).status, 200);
  assert.deepEqual(t.did, ['store', 'user:u-s1']);
  assert.deepEqual(t.gone, ['S01.1.jpg'], '다른 가게(S011) 사진은 그대로');
  const mine = (await t.call('kim')).body.threads[0];
  assert.deepEqual([mine.closed, mine.storeName, mine.swatch.state, mine.lines.length], ['store', '탈퇴한 가게', 'no', 1]);
  assert.equal((await t.call('kim', { action: 'reply', id, body: '계세요?' })).status, 409);
  assert.equal(t.kv.has(`talk:to:${id}`), false);
});

test('탈퇴: 앞에서 실패하면 계정을 지우지 않는다', async () => {
  const t = leaving({ closeCustomer: async () => { throw new Error('db'); } });
  await assert.rejects(t.leave('kim', { confirm: '탈퇴' }));
  assert.deepEqual(t.did, []);
});

test('탈퇴: 결제 기록이 있으면 지우지 않고 이름·메일을 지워 잠근다, 없으면 계정을 지운다', async () => {
  for (const paid of [true, false]) {
    const calls: any[] = [];
    const fake: any = async (url: string, init: any) => {
      calls.push([init.method, url.replace('https://sb', ''), init.body && JSON.parse(init.body)]);
      if (url.includes('/payments')) return Response.json(paid ? [{ order_id: 'x' }] : []);
      if (url.includes('/admin/users') && init.method === 'GET') return Response.json({ user_metadata: { name: '김바늘', role: 'customer' } });
      return Response.json([]);
    };
    const kept = await leaveDb({ env: { SUPABASE_URL: 'https://sb', SUPABASE_SECRET_KEY: 's' } as any, fetch: fake }).removeUser({ id: 'u-kim', token: 't' } as any);
    assert.equal(kept, paid);
    assert.equal(calls.some(c => c[0] === 'DELETE' && c[1].includes('/admin/users/')), !paid);
    const put = calls.find(c => c[0] === 'PUT');
    if (!paid) { assert.equal(put, undefined); continue; }
    assert.deepEqual(put[2].user_metadata, { name: null, role: null });
    assert.equal(put[2].email, 'left-u-kim@leave.invalid');
    assert.ok(put[2].ban_duration && put[2].password.length >= 24);
  }
});

test('로그인 확인: 토큰이 틀리면 null, 서버가 멈췄으면 던진다 (로그아웃시키지 않게)', async () => {
  const env: any = { SUPABASE_URL: 'https://sb', SUPABASE_SECRET_KEY: 's' }, h = { authorization: 'Bearer x' };
  assert.equal(await supabasePerson({}, { env }), null);
  assert.equal(await supabasePerson(h, { env, fetch: (async () => new Response('{}', { status: 401 })) as any }), null);
  await assert.rejects(supabasePerson(h, { env, fetch: (async () => new Response('{}', { status: 503 })) as any }));
});

test('hit.mjs: 문의와 탈퇴는 설정이 없으면 503, 로그인이 없으면 401 이고 저장해 두지 않는다', async () => {
  for (const view of ['talk', 'leave']) {
    const got: any = { head: {} };
    const res: any = { setHeader: (k: string, v: string) => { got.head[k] = v; }, status: (s: number) => { got.status = s; return res; }, json: (b: any) => { got.body = b; } };
    await handler({ method: 'GET', url: `/api/hit?view=${view}`, headers: {} }, res);
    assert.equal(got.status, 401); assert.equal(got.head['Cache-Control'], 'no-store');
  }
});

test('화면: 시각·견본 상태·순서·주소 확인', () => {
  const K = (() => { const g: any = globalThis; require('../../웹사이트/js/kj-talk.js'); return g.KJTalk; })();
  const now = Date.parse('2026-12-17T03:00:00Z');
  assert.equal(K.when('2026-12-17T00:05:00Z', now), '오늘 09:05');
  assert.equal(K.when('2026-12-15T15:30:00Z', now), '12월 16일 00:30');
  assert.equal(K.when('엉터리', now), '');
  const row = (id: string, last: string, unread = 0, state = '') => ({ id, last, unread, swatch: state ? { state } : null });
  const list = [row('a', '3'), row('b', '1', 2), row('c', '2', 0, 'asked')];
  assert.deepEqual(K.sort(list, 's').map((x: any) => x.id), ['c', 'b', 'a']);
  assert.deepEqual(K.sort(list, 'u').map((x: any) => x.id), ['b', 'a', 'c']);
  assert.equal(K.todo(list), 2);
  assert.equal(K.safeHref('//나쁜.곳'), '/'); assert.equal(K.safeHref('javascript:alert(1)'), '/'); assert.equal(K.safeHref('/?quote=1&s=ab-1'), '/?quote=1&s=ab-1');
});

test('화면: 원단 창·마이페이지·상인 페이지에 들어갈 자리가 있고, 글자 수는 서버와 같다', () => {
  const main = read('js/main.js'), cart = read('cart/index.html'), seller = read('seller/index.html'), js = read('js/kj-talk.js');
  assert.match(main, /data-fd-talk="ask">가게에 물어보기/);
  assert.match(main, /f\.swatch \? '<button[^']*data-fd-talk="swatch">견본 신청/);
  assert.ok(cart.includes('id="tab-news"') && cart.includes('id="news-box"') && cart.includes('id="tab-talk"') && cart.includes('id="panel-talk"') && cart.includes('id="leave-box"'));
  assert.ok(seller.includes('data-v="talk">손님 문의') && seller.includes('id="v-talk"') && seller.includes('id="leave-box"'));
  for (const html of [cart, seller, read('index.html')]) assert.ok(html.includes('kj-talk.js') && html.includes('kj-talk.css'));
  assert.ok(js.includes(`var MAX = ${MAX_BODY};`));
  assert.equal(/innerHTML/.test(js), false, '남이 쓴 글은 HTML 로 넣지 않는다');
  for (const p of ['privacy/index.html', 'terms/index.html']) assert.match(read(p), /탈퇴할 수 있어요/);
  assert.equal(threadId('a', 'F1') === threadId('b', 'F1'), false);
});

test('상인 페이지의 알림·문의·탈퇴 글자는 18px 아래로 쓰지 않는다', () => {
  const css = read('css/kj-talk.css').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of css.matchAll(/\.k[tl]-big[^{]*\{([^}]*)\}/g)) for (const n of m[1].matchAll(/(?:font-size|--k(?:-s)?):\s*([\d.]+)px/g)) assert.ok(Number(n[1]) >= 18, m[0]);
});

test('kj-client: 주문·견적이 바뀌는 일에만 알림을 부탁한다', () => {
  const src = read('js/kj-client.js'), from = src.indexOf('KJ.newsOf = '), KJ: any = {};
  new Function('KJ', src.slice(from, src.indexOf('\n  };', from) + 5).replace(/\r/g, ''))(KJ);
  const n = (path: string, body?: any, data?: any, method = 'POST') => KJ.newsOf(method, path, body, data);
  assert.deepEqual(n('/api/shop/payments/confirm', { orderId: 'O1' }), { kind: 'order', id: 'O1' });
  assert.deepEqual(n('/api/shop/order-items/I-1/ready'), { kind: 'item', id: 'I-1' });
  assert.deepEqual(n('/api/shop/order-items/I-1/soldout'), { kind: 'item', id: 'I-1' });
  assert.deepEqual(n('/api/quote/quotes', {}, { id: 'Q1' }), { kind: 'quote', id: 'Q1' });
  assert.deepEqual(n('/api/quote/quotes/Q1/customer'), { kind: 'quote', id: 'Q1' });
  for (const p of ['/api/quote/chat', '/api/shop/orders', '/api/shop/orders/O1/cancel', '/api/hit?view=talk']) assert.equal(n(p, {}, { id: 'x' }), null);
  assert.equal(n('/api/quote/quotes', null, [{ id: 'Q' }], 'GET'), null);
});
