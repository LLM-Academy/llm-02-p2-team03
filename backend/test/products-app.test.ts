import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProductsApp } from '../src/routes/products.ts';
import { memoryRepo } from '../src/repo/memory.ts';
import { StoreInfoNotReady } from '../src/repo/repo.ts';
import { fakeAuth } from '../src/auth/auth.ts';
import { contractRow } from './repo.contract.ts';
import { testDeps } from './deps.ts';
import type { ProductRow } from '../src/types.ts';

const users = [
  { id: 'c1', role: 'customer' as const, name: '손님' },
  { id: 'm1', role: 'merchant' as const, storeId: 'S01', name: '사장1' },
  { id: 'm2', role: 'merchant' as const, storeId: 'S02', name: '사장2' },
  { id: 'm0', role: 'merchant' as const, name: '가게없음' },
];
const draft = {
  name: '리넨', widthCm: 110, sellUnitMa: 1, minMa: 1, pricePerMa: 5000,
  material: '린넨', thickness: '보통', color: '베이지', uses: ['옷'],
};

function setup(seed: ProductRow[] = []) {
  const repo = memoryRepo({ products: seed });
  const app = createProductsApp(testDeps({ repo, auth: fakeAuth(users) }));
  const call = (method: string, path: string, token: string | undefined, body?: unknown) => app({ method, path, token, body });
  return { repo, call };
}

test('health는 토큰 없이 열려 있다', async () => {
  assert.equal((await setup().call('GET', '/health', undefined)).status, 200);
});
test('토큰이 없으면 401', async () => assert.equal((await setup().call('POST', '/', undefined, draft)).status, 401));
test('손님은 등록할 수 없다 (403)', async () => {
  assert.equal((await setup().call('POST', '/', 'c1', draft)).status, 403);
});
test('가게가 없는 상인은 403', async () => {
  const { call } = setup();
  assert.equal((await call('POST', '/', 'm0', draft)).status, 403);
  assert.equal((await call('GET', '/mine', 'm0')).status, 403);
});
test('등록하면 로그인한 상인의 가게로 들어가고 견적용 칸이 그대로 남는다', async () => {
  const { call, repo } = setup();
  const r = await call('POST', '/', 'm1', draft);
  assert.equal(r.status, 200);
  const p = r.json as ProductRow;
  assert.equal(p.storeId, 'S01');
  assert.deepEqual([p.widthCm, p.sellUnitMa, p.minMa, p.pricePerMa], [110, 1, 1, 5000]);
  assert.equal(p.inStock, true);
  assert.equal(p.status, 'visible');
  assert.deepEqual(await repo.getProduct(p.id), p);
});
test('본문에 storeId·id를 넣어도 무시한다', async () => {
  const { call } = setup([contractRow('P001', 'S02')]);
  const p = (await call('POST', '/', 'm1', { ...draft, storeId: 'S02', id: 'P001' })).json as ProductRow;
  assert.equal(p.storeId, 'S01');
  assert.notEqual(p.id, 'P001');
});
test('판매 단위가 0.5의 배수가 아니면 400', async () => {
  assert.equal((await setup().call('POST', '/', 'm1', { ...draft, sellUnitMa: 0.3 })).status, 400);
});
test('남의 가게 상품을 고치면 404이고 값이 그대로다', async () => {
  const { call, repo } = setup([contractRow('P001', 'S02')]);
  const r = await call('PATCH', '/P001', 'm1', { name: '해킹' });
  assert.equal(r.status, 404);
  assert.deepEqual(r.json, { error: '상품을 찾지 못했어요' });
  assert.equal((await repo.getProduct('P001'))?.name, 'P001');
});
test('없는 상품도 같은 404', async () => {
  const r = await setup().call('PATCH', '/P404', 'm1', { name: 'x' });
  assert.equal(r.status, 404);
  assert.deepEqual(r.json, { error: '상품을 찾지 못했어요' });
  assert.equal((await setup().call('POST', '/P404/hide', 'm1', { hidden: true })).status, 404);
});
test('PATCH는 inStock과 일부 칸을 고치고, 아는 칸이 없으면 400', async () => {
  const { call } = setup([contractRow('P001', 'S01')]);
  const r = await call('PATCH', '/P001', 'm1', { inStock: false, storeId: 'S02' });
  assert.equal(r.status, 200);
  assert.equal((r.json as ProductRow).inStock, false);
  assert.equal((r.json as ProductRow).storeId, 'S01');
  assert.equal((await call('PATCH', '/P001', 'm1', { storeId: 'S02' })).status, 400);
  assert.equal((await call('PATCH', '/P001', 'm1', {})).status, 400);
});
test('숨기면 listProducts() 기본 목록에서 빠지고 mine에는 남는다', async () => {
  const { call, repo } = setup([contractRow('P001', 'S01')]);
  assert.equal(((await call('POST', '/P001/hide', 'm1', { hidden: true })).json as ProductRow).status, 'hidden');
  assert.deepEqual(await repo.listProducts(), []);
  assert.deepEqual(((await call('GET', '/mine', 'm1')).json as ProductRow[]).map(p => p.id), ['P001']);
});
test('hidden:false로 다시 보이게 한다', async () => {
  const { call, repo } = setup([contractRow('P001', 'S01', { status: 'hidden' })]);
  assert.equal(((await call('POST', '/P001/hide', 'm1', { hidden: false })).json as ProductRow).status, 'visible');
  assert.equal((await repo.listProducts()).length, 1);
  assert.equal((await call('POST', '/P001/hide', 'm1', { hidden: 'yes' })).status, 400);
});
test('다른 가게 상인은 숨긴 상품을 mine에서 볼 수 없다', async () => {
  const { call } = setup([contractRow('P001', 'S01', { status: 'hidden' })]);
  assert.deepEqual((await call('GET', '/mine', 'm2')).json, []);
  assert.equal((await call('POST', '/P001/hide', 'm2', { hidden: false })).status, 404);
});
test('thumbPath가 다른 가게 경로면 400, 자기 가게 경로는 통과', async () => {
  const { call } = setup([contractRow('P001', 'S01')]);
  for (const bad of ['S02/a.png', 'S01/../S02/a.png', 'S01/a.gif', 'S011/a.png', 'S01/a/b.png'])
    assert.equal((await call('POST', '/', 'm1', { ...draft, thumbPath: bad })).status, 400, bad);
  assert.equal((await call('PATCH', '/P001', 'm1', { thumbPath: 'S02/a.png' })).status, 400);
  assert.equal((await call('POST', '/', 'm1', { ...draft, thumbPath: 'S01/ab-12.webp' })).status, 200);
});
test('글자 칸 101자는 400, 100자는 통과', async () => {
  const { call } = setup();
  assert.equal((await call('POST', '/', 'm1', { ...draft, intro: 'a'.repeat(101) })).status, 400);
  assert.equal((await call('POST', '/', 'm1', { ...draft, intro: 'a'.repeat(100) })).status, 200);
});
test('tags는 10개까지', async () => {
  const { call } = setup();
  const tags = (n: number) => Array.from({ length: n }, (_, i) => 't' + i);
  assert.equal((await call('POST', '/', 'm1', { ...draft, tags: tags(11) })).status, 400);
  assert.equal((await call('POST', '/', 'm1', { ...draft, tags: tags(10) })).status, 200);
});
test('sources 값은 네 가지만', async () => {
  const { call } = setup();
  assert.equal((await call('POST', '/', 'm1', { ...draft, sources: { widthCm: '소문' } })).status, 400);
  assert.equal((await call('POST', '/', 'm1', { ...draft, sources: { widthCm: '말', color: '직접 확인' } })).status, 200);
});
test('thumb-url은 가게 번호와 uuid로 경로를 만든다', async () => {
  const { call } = setup();
  const r = await call('POST', '/thumb-url', 'm1', { ext: 'png' });
  assert.equal(r.status, 200);
  const j = r.json as { path: string; uploadUrl: string; token: string };
  assert.match(j.path, /^S01\/[0-9a-f-]{36}\.png$/);
  assert.equal(j.uploadUrl, 'memory://' + j.path);
  assert.equal(j.token, 't');
  assert.equal((await call('POST', '/thumb-url', 'm1', { ext: 'exe' })).status, 400);
  assert.equal((await call('POST', '/thumb-url', 'c1', { ext: 'png' })).status, 403);
});

test('video-url은 가게 번호와 uuid로 videos 통의 경로를 만든다 (mp4·webm만, 상인만)', async () => {
  const { call } = setup();
  const r = await call('POST', '/video-url', 'm1', { ext: 'mp4' });
  assert.equal(r.status, 200);
  const j = r.json as { path: string; uploadUrl: string; token: string };
  assert.match(j.path, /^S01\/[0-9a-f-]{36}\.mp4$/);
  assert.equal(j.uploadUrl, 'memory://videos/' + j.path);
  assert.equal((await call('POST', '/video-url', 'm1', { ext: 'webm' })).status, 200);
  assert.equal((await call('POST', '/video-url', 'm1', { ext: 'mov' })).status, 400);
  assert.equal((await call('POST', '/video-url', 'c1', { ext: 'mp4' })).status, 403);
});
test('videoPath는 내 가게 폴더의 mp4·webm만 받고, 저장한 값을 돌려준다', async () => {
  const { call } = setup();
  const ok = await call('POST', '/', 'm1', { ...draft, videoPath: 'S01/abc-123.mp4' });
  assert.equal(ok.status, 200);
  assert.equal((ok.json as { videoPath: string }).videoPath, 'S01/abc-123.mp4');
  assert.equal((await call('POST', '/', 'm1', { ...draft, videoPath: 'S02/abc.mp4' })).status, 400);
  assert.equal((await call('POST', '/', 'm1', { ...draft, videoPath: 'S01/abc.mov' })).status, 400);
  assert.equal((await call('POST', '/', 'm1', { ...draft, videoPath: 'S01/../x.mp4' })).status, 400);
});

// ───────── 가게 정보 ─────────
const shopInfo = {
  name: '가나상회', intro: '3대째 하는 커튼 가게', zone: '2지구', floor: '1', ho: '23', open: '09:00', close: '18:00',
  days: ['일'], closedEtc: '명절 당일', tel: '053-000-0000', items: ['커튼', '일반원단'], ways: ['택배 발송'],
};
test('가게 정보: 상인만 읽고 저장한다 (로그인 전 401, 손님·가게 없는 상인 403)', async () => {
  const { call } = setup();
  assert.equal((await call('GET', '/store', undefined)).status, 401);
  assert.equal((await call('GET', '/store', 'c1')).status, 403);
  assert.equal((await call('PUT', '/store', 'c1', shopInfo)).status, 403);
  assert.equal((await call('PUT', '/store', 'm0', shopInfo)).status, 403);
});
test('가게 정보: 저장한 값이 그대로 다시 읽히고, 내 가게에만 들어간다', async () => {
  const { call } = setup();
  const saved = await call('PUT', '/store', 'm1', { ...shopInfo, id: 'S02', storeId: 'S02' });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.json, shopInfo, '모르는 칸(id, storeId)은 버린다');
  assert.deepEqual((await call('GET', '/store', 'm1')).json, shopInfo);
  assert.equal(((await call('GET', '/store', 'm2')).json as { tel: string }).tel, '', '다른 가게는 그대로');
});
test('가게 정보: 이름이 비었거나 시간·전화번호 모양이 틀리면 400이고 저장하지 않는다', async () => {
  const { call } = setup();
  for (const bad of [{ name: '  ' }, { open: '25:00' }, { close: '9시' }, { tel: '전화 주세요' }, { days: ['매일'] }, { intro: '가'.repeat(61) }, { floor: '1층' }]) {
    assert.equal((await call('PUT', '/store', 'm1', { ...shopInfo, ...bad })).status, 400, JSON.stringify(bad));
  }
  const { name: _n, ...noName } = shopInfo;
  assert.equal((await call('PUT', '/store', 'm1', noName)).status, 400);
  assert.equal(((await call('GET', '/store', 'm1')).json as { tel: string }).tel, '');
});
test('가게 정보: 빈 칸은 빈 값으로 저장할 수 있다 (화면이 필수 칸을 따로 확인한다)', async () => {
  const { call } = setup();
  const blank = { ...shopInfo, intro: '', zone: '', floor: '', ho: '', open: '', close: '', days: [], closedEtc: '', tel: '', items: [], ways: [] };
  assert.deepEqual((await call('PUT', '/store', 'm1', blank)).json, blank);
});
test('가게 정보: info 칸이 아직 없으면(db/011 전) 503으로 알려 준다', async () => {
  const repo = memoryRepo();
  repo.saveStore = async () => { throw new StoreInfoNotReady(); };
  const app = createProductsApp(testDeps({ repo, auth: fakeAuth(users) }));
  const r = await app({ method: 'PUT', path: '/store', token: 'm1', body: shopInfo });
  assert.equal(r.status, 503);
  assert.match((r.json as { error: string }).error, /준비되지 않았어요/);
});
