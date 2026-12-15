// 가게 사진 (api/_store_photos.mjs): 사장님이 올린 사진, 없으면 기본 그림. 2026-12-15 사용자 요청
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import vm from 'node:vm';
// @ts-expect-error 타입 선언이 없는 .mjs
import { handleStorePhotos } from '../../api/_store_photos.mjs';
// @ts-expect-error 타입 선언이 없는 .mjs
import { supabasePhotos } from '../../api/ads.mjs';

const site = new URL('../../웹사이트/', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, site), 'utf8');
const jpg = (name: string, size = 200_000, type = 'image/jpeg') => ({ name, type, size });
function setup(files: any[] = []) {
  const bag = { files: [...files], removed: [] as string[] };
  const photos = {
    list: async () => bag.files,
    sign: async (name: string) => ({ path: 'stores/' + name, token: 'tok' }),
    remove: async (names: string[]) => { bag.removed.push(...names); bag.files = bag.files.filter((f) => !names.includes(f.name)); },
    url: (name: string) => 'https://x/' + name,
  };
  const WHO: any = { m1: { role: 'merchant', storeId: 'S01' }, m2: { role: 'merchant', storeId: 'S02' }, c: { role: 'customer', storeId: null }, a: { role: 'admin' } };
  const call = (method: string, body?: any, token?: string) => handleStorePhotos(
    { method, url: '/api/ads?view=store-photos', body, headers: { authorization: token ? 'Bearer ' + token : '' } },
    { photos, now: new Date(5000), who: async (i: any) => WHO[i.headers.authorization.replace('Bearer ', '')] || null });
  return { bag, call };
}

test('누구나: 가게마다 가장 나중에 올린 사진만 나온다. 너무 크거나 JPG 가 아닌 것은 뺀다', async () => {
  const { call } = setup([jpg('S01.1000.jpg'), jpg('S01.3000.jpg'), jpg('S01.2000.jpg'), jpg('S02.1.jpg', 9_000_000), jpg('S03.1.jpg', 10, 'text/html'), jpg('이상한이름.jpg')]);
  const r = await call('GET');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { photos: { S01: 'https://x/S01.3000.jpg' } });
});

test('저장소를 못 읽으면 빈 목록 (첫 화면은 기본 그림으로)', async () => {
  const r = await handleStorePhotos({ method: 'GET', url: '/', headers: {} }, { photos: { list: async () => { throw new Error('x'); } }, who: async () => null });
  assert.deepEqual([r.status, r.body], [200, { photos: {} }]);
});

test('상인은 자기 가게 자리만 받는다. 보낸 가게 번호는 믿지 않고, 지금 사진 앞의 것은 지운다', async () => {
  const { bag, call } = setup([jpg('S01.1000.jpg'), jpg('S01.3000.jpg'), jpg('S02.1.jpg')]);
  const r = await call('POST', { action: 'slot', storeId: 'S02' }, 'm1');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { storeId: 'S01', path: 'stores/S01.5000.jpg', token: 'tok', url: 'https://x/S01.5000.jpg' });
  assert.deepEqual(bag.removed, ['S01.1000.jpg']);
});

test('기본 그림으로 되돌리면 자기 가게 사진만 모두 지운다', async () => {
  const { bag, call } = setup([jpg('S01.1000.jpg'), jpg('S01.3000.jpg'), jpg('S02.1.jpg')]);
  assert.equal((await call('POST', { action: 'reset' }, 'm1')).status, 200);
  assert.deepEqual(bag.files.map((f) => f.name), ['S02.1.jpg']);
});

test('로그인 전 401, 손님과 관리자 403, 모르는 요청 400', async () => {
  const { bag, call } = setup([jpg('S01.1.jpg')]);
  assert.equal((await call('POST', { action: 'reset' })).status, 401);
  assert.equal((await call('POST', { action: 'reset' }, 'c')).status, 403);
  assert.equal((await call('POST', { action: 'slot' }, 'a')).status, 403);
  assert.equal((await call('POST', { action: 'x' }, 'm1')).status, 400);
  assert.equal((await call('DELETE', {}, 'm1')).status, 405);
  assert.equal(bag.files.length, 1);
});

test('저장소 주소: thumbs 통의 stores/ 폴더만 쓴다', async () => {
  const calls: any[] = [];
  const fetchFn = async (url: string, init: any) => {
    calls.push([init.method, url, init.body && JSON.parse(init.body)]);
    const d = url.includes('/list/') ? [{ name: 'S01.1.jpg', metadata: { mimetype: 'image/jpeg', size: 7 } }] : url.includes('/sign/') ? { url: '/object/upload/sign/thumbs/stores/S01.1.jpg?token=abc' } : [];
    return { ok: true, status: 200, json: async () => d };
  };
  const p = supabasePhotos({ env: { SUPABASE_URL: 'https://sb.co/', SUPABASE_SECRET_KEY: 'k' }, fetch: fetchFn });
  assert.deepEqual(await p.list(), [{ name: 'S01.1.jpg', type: 'image/jpeg', size: 7 }]);
  assert.deepEqual(await p.sign('S01.1.jpg'), { path: 'stores/S01.1.jpg', token: 'abc' });
  await p.remove(['S01.1.jpg']);
  assert.equal(p.url('S01.1.jpg'), 'https://sb.co/storage/v1/object/public/thumbs/stores/S01.1.jpg');
  assert.deepEqual(calls[2], ['DELETE', 'https://sb.co/storage/v1/object/thumbs', { prefixes: ['stores/S01.1.jpg'] }]);
});

test('모든 가게에 기본 그림이 있고, 가게 카드는 원단 네 장 대신 가게 사진 한 장을 쓴다', () => {
  const { stores } = JSON.parse(read('data/catalog.json'));
  for (const id of [...stores.map((s: any) => s.id), 'default']) assert.ok(existsSync(new URL(`images/stores/${id}.jpg`, site)), id);
  assert.doesNotMatch(read('js/main.js'), /s\.cover/);
  assert.match(read('js/main.js'), /view=store-photos/);
});

function seller() { const win: any = {}; vm.runInNewContext(read('js/kj-seller.js'), { window: win }); return win.KJSeller; }
test('상인 센터: 줄인 사진을 받은 자리에 올리고 새 주소를 돌려준다. 올리기에 실패하면 던진다', async () => {
  const S = seller();
  const log: any[] = [];
  const kj = (error: any) => ({
    api: async (p: string, b: any) => { log.push([p, b.action]); return { path: 'stores/S01.5.jpg', token: 't', url: 'https://x/S01.5.jpg' }; },
    sb: { storage: { from: (b: string) => ({ uploadToSignedUrl: async (...a: any[]) => { log.push([b, a[0], a[1], a[3].contentType]); return { error }; } }) } },
  });
  assert.equal(await S.saveStorePhoto(kj(null), 'blob'), 'https://x/S01.5.jpg');
  assert.deepEqual(log, [['/api/ads?view=store-photos', 'slot'], ['thumbs', 'stores/S01.5.jpg', 't', 'image/jpeg']]);
  await assert.rejects(S.saveStorePhoto(kj({ message: 'no' }), 'blob'));
  assert.match(read('seller/index.html'), /id="sphoto"/);
});
test('상인 센터: 사진은 가로 8 세로 5 로 가운데를 잘라 1200x750 이하로', () => {
  const S = seller();
  const same = (a: any, b: any) => assert.deepEqual({ ...a }, b);
  same(S.photoCrop(4000, 3000), { x: 0, y: 250, w: 4000, h: 2500, outW: 1200, outH: 750 });
  same(S.photoCrop(3000, 1000), { x: 700, y: 0, w: 1600, h: 1000, outW: 1200, outH: 750 });
  same(S.photoCrop(800, 800), { x: 0, y: 150, w: 800, h: 500, outW: 800, outH: 500 });
});
