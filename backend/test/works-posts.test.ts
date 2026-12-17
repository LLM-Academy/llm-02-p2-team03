// 손님 작품 올리기 (api/_works_posts.mjs, 웹사이트/js/work-post.js, 마이페이지·관리자 화면). 2026-12-17 사용자 요청
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
// @ts-expect-error 타입 선언이 없는 .mjs
import { handleWorks } from '../../api/_works.mjs';
// @ts-expect-error 타입 선언이 없는 .mjs
import { supabasePhotos } from '../../api/ads.mjs';
// @ts-expect-error 타입 선언이 없는 .mjs
import { MAX_TITLE, MAX_TEXT, MAX_FABRICS, MAX_POSTS } from '../../api/_works_posts.mjs';

const read = (p: string) => readFileSync(new URL('../../웹사이트/' + p, import.meta.url), 'utf8');
const people: any = { a: { id: 'uid-a', name: '첫손님', admin: false }, b: { id: 'uid-b', name: '둘째손님', admin: false }, adm: { id: 'uid-z', name: '관리자', admin: true }, shop: { id: 'uid-s', name: '상인', admin: false, merchant: true } };
function setup() {
  const kv = new Map<string, any>(), files = new Map<string, any>();
  const H = (k: string) => kv.get(k) ?? kv.set(k, new Map()).get(k), S = (k: string) => kv.get(k) ?? kv.set(k, new Set()).get(k);
  const run: any = {
    GET: (k: string) => kv.get(k) ?? null, SET: (k: string, v: string) => { kv.set(k, v); return 'OK'; }, DEL: (k: string) => (kv.delete(k) ? 1 : 0), ECHO: (v: string) => v,
    INCR: (k: string) => { kv.set(k, Number(kv.get(k) ?? 0) + 1); return kv.get(k); },
    HSET: (k: string, f: string, v: string) => { H(k).set(f, v); return 1; }, HGET: (k: string, f: string) => H(k).get(f) ?? null, HDEL: (k: string, f: string) => (H(k).delete(f) ? 1 : 0), HLEN: (k: string) => H(k).size, HGETALL: (k: string) => [...H(k)].flat(),
    SADD: (k: string, v: string) => { S(k).add(v); return 1; }, SREM: (k: string, v: string) => (S(k).delete(v) ? 1 : 0), SCARD: (k: string) => S(k).size, SISMEMBER: (k: string, v: string) => (S(k).has(v) ? 1 : 0),
  };
  const redis = async (cmds: any[][]) => cmds.map(([c, ...a]) => run[c](...a));
  const photos = { sign: async (n: string) => ({ path: 'works/' + n, token: 't' }), find: async (n: string) => files.get(n) ?? null, remove: async (ns: string[]) => ns.forEach(n => files.delete(n)), url: (n: string) => 'https://sb/works/' + n };
  let tick = 0;
  const call = (who: string | null, body?: any) => handleWorks({ method: body ? 'POST' : 'GET', body, headers: { who } }, { redis, photos, user: async (h: any) => people[h.who] ?? null, now: () => new Date(Date.UTC(2026, 11, 17, 0, 0, tick++)) } as any) as Promise<any>;
  const shoot = async (who: string) => { const p = (await call(who, { action: 'photo' })).body.photo; files.set(p, { name: p, type: 'image/jpeg', size: 9 }); return p; };
  const post = async (who: string, more = {}) => call(who, { action: 'post', photo: await shoot(who), title: '린넨 앞치마', body: '주말에 만들었어요', fabrics: ['QL-060549'], ...more });
  return { call, shoot, post, files, kv };
}

test('올리면 확인 중: 올린 사람과 관리자에게만 보이고, 관리자가 보여 주기를 눌러야 모두에게 보인다', async () => {
  const { call, post } = setup();
  const made = await post('a');
  assert.equal(made.status, 201);
  const id = made.body.work.id;
  assert.equal(made.body.work.status, 'wait');
  assert.deepEqual((await call(null)).body.posts, []);
  assert.equal((await call(null)).body.mine, undefined);
  assert.equal((await call(null)).body.waiting, undefined);
  assert.deepEqual((await call('b')).body.mine, []);
  assert.equal((await call('b')).body.waiting, undefined);
  assert.equal((await call('a')).body.mine[0].status, 'wait');
  const w = (await call('adm')).body.waiting[0];
  assert.equal((await call('b', { action: 'approve', work: id, rev: w.rev })).status, 403);
  assert.equal((await call('a', { action: 'approve', work: id, rev: w.rev })).status, 403);
  assert.equal((await call('adm', { action: 'approve', work: id, rev: w.rev })).status, 200);
  const all = (await call(null)).body;
  assert.deepEqual([all.posts[0].title, all.posts[0].author, all.posts[0].date, all.posts[0].fabrics], ['린넨 앞치마', '첫손님', '2026-12-17', ['QL-060549']]);
  assert.doesNotMatch(JSON.stringify(all), /uid/);
});

test('하트·댓글은 보이는 작품에만 남긴다', async () => {
  const { call, post } = setup();
  const id = (await post('a')).body.work.id;
  assert.equal((await call('b', { action: 'like', work: id, on: true })).status, 400);
  await call('adm', { action: 'approve', work: id, rev: 1 });
  assert.equal((await call('b', { action: 'like', work: id, on: true })).body.likes, 1);
  assert.equal((await call('b', { action: 'comment', work: id, body: '예뻐요' })).status, 201);
  assert.equal((await call(null)).body.works[id].comments[0].body, '예뻐요');
});

test('고치면 다시 확인 중이 되고, 관리자가 보던 옛 글은 승인되지 않는다. 남의 작품은 못 고치고 못 지운다', async () => {
  const { call, post, shoot, files } = setup();
  const work = (await post('a')).body.work, id = work.id, old = work.photo.split('/').pop();
  await call('adm', { action: 'approve', work: id, rev: 1 });
  assert.equal((await call('b', { action: 'edit', work: id, title: '남의 것' })).status, 403);
  assert.equal((await call('b', { action: 'delete', work: id })).status, 403);
  const photo = await shoot('a');
  const done = await call('a', { action: 'edit', work: id, title: '새 이름', body: '', fabrics: [], photo });
  assert.equal(done.body.work.status, 'wait');
  assert.equal(files.has(old), false, '예전 사진은 지운다');
  assert.deepEqual((await call(null)).body.posts, []);
  assert.equal((await call('adm', { action: 'approve', work: id, rev: 1 })).status, 409);
  assert.equal((await call('adm', { action: 'reject', work: id, rev: 2, reason: '사진이 흐려요' })).status, 200);
  assert.deepEqual((await call('a')).body.mine.map((m: any) => [m.status, m.reason, m.title]), [['no', '사진이 흐려요', '새 이름']]);
  assert.equal((await call('a', { action: 'edit', work: id, title: '글만 고침' })).body.work.photo, 'https://sb/works/' + photo);
});

test('지우면 글·사진·하트·댓글이 모두 없어진다', async () => {
  const { call, post, files, kv } = setup();
  const id = (await post('a')).body.work.id;
  await call('adm', { action: 'approve', work: id, rev: 1 });
  await call('b', { action: 'like', work: id, on: true });
  await call('b', { action: 'comment', work: id, body: '예뻐요' });
  assert.equal((await call('a', { action: 'delete', work: id })).status, 200);
  assert.equal(files.size, 0);
  assert.equal(kv.has('works:likes:' + id) || kv.has('works:comments:' + id), false);
  assert.equal((await call('a', { action: 'delete', work: id })).status, 404);
  const next = (await post('b')).body.work.id;
  assert.equal((await call('adm', { action: 'delete', work: next })).status, 200);
});

test('로그인 안 함·상인·빈 이름·긴 글·남의 사진·안 올라온 사진·너무 많은 작품은 받지 않는다', async () => {
  const { call, post, shoot, files } = setup();
  assert.equal((await call(null, { action: 'photo' })).status, 401);
  assert.equal((await call('shop', { action: 'photo' })).status, 403);
  assert.equal((await post('a', { title: '  ' })).status, 400);
  assert.equal((await post('a', { title: '가'.repeat(MAX_TITLE + 1) })).status, 400);
  assert.equal((await post('a', { body: '가'.repeat(MAX_TEXT + 1) })).status, 400);
  assert.equal((await post('a', { fabrics: Array.from({ length: MAX_FABRICS + 1 }, (_, i) => 'Q' + i) })).status, 400);
  assert.equal((await post('a', { fabrics: ['<b>'] })).status, 400);
  assert.equal((await post('a', { photo: await shoot('b') })).status, 400);
  const empty = (await call('a', { action: 'photo' })).body.photo;
  assert.equal((await call('a', { action: 'post', photo: empty, title: '빈 사진' })).status, 400);
  assert.equal(files.size, 1, '쓰지 않은 예전 사진은 새 자리를 받을 때 지운다 (b 의 사진만 남음)');
  for (let i = 0; i < MAX_POSTS; i++) assert.equal((await post('a')).status, 201);
  assert.equal((await post('a')).status, 409);
});

test('작품 사진은 thumbs 통의 works/ 폴더에 둔다', async () => {
  const calls: any[] = [];
  const p = supabasePhotos({ folder: 'works', env: { SUPABASE_URL: 'https://sb.co', SUPABASE_SECRET_KEY: 'k' } as any, fetch: (async (url: string, init: any) => {
    calls.push([url, JSON.parse(init.body)]);
    return { ok: true, json: async () => (url.includes('/list/') ? [{ name: 'a.jpg.bak' }, { name: 'a.jpg', metadata: { mimetype: 'image/jpeg', size: 3 } }] : { url: '/x?token=abc' }) };
  }) as any });
  assert.deepEqual(await p.find('a.jpg'), { name: 'a.jpg', type: 'image/jpeg', size: 3 });
  assert.equal(await p.find('b.jpg'), null);
  assert.deepEqual(await p.sign('a.jpg'), { path: 'works/a.jpg', token: 'abc' });
  assert.equal(calls[0][1].prefix, 'works');
  assert.match(p.url('a.jpg'), /thumbs\/works\/a\.jpg$/);
});

test('화면: 글자 수가 서버와 같고, 사진은 모양 그대로 줄이며, 세 곳에서 열린다', () => {
  const js = read('js/work-post.js');
  assert.match(js, new RegExp(`title: ${MAX_TITLE}, body: ${MAX_TEXT}, fabrics: ${MAX_FABRICS} `));
  const K = createRequire(import.meta.url)('../../웹사이트/js/work-post.js');
  assert.deepEqual(K.fit(4000, 3000), { w: 1400, h: 1050 });
  assert.deepEqual(K.fit(300, 600), { w: 300, h: 600 });
  assert.doesNotMatch(read('js/works.js'), /다음 단계에서 열어요/);
  assert.match(read('index.html'), /js\/work-post\.js[^]*js\/works\.js/);
  assert.match(read('cart/cart.js'), /\/\?page=works&make=/);
  assert.match(read('cart/cart.js'), /\/\?page=works&edit=/);
  assert.match(read('admin/index.html'), /id="works-card"/);
  const A = createRequire(import.meta.url)('../../웹사이트/js/kj-admin-kwon.js');
  const t = A.say({ banner: { nextPeriod: '2026-12-20' }, requests: [], extend: [], works: 2 });
  assert.match(t.text, /손님 작품 2개가 확인을 기다려요/);
  assert.equal(t.links[0].href, '#works-card');
});
