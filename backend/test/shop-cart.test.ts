import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createShopApp } from '../src/routes/shop.ts';
import { memoryRepo } from '../src/repo/memory.ts';
import { fakeAuth } from '../src/auth/auth.ts';
import type { Repo } from '../src/repo/repo.ts';
import type { ProductRow } from '../src/types.ts';
import { contractRow } from './repo.contract.ts';
import { testDeps } from './deps.ts';

const users = [
  { id: 'c1', role: 'customer' as const, name: '손님1' },
  { id: 'c2', role: 'customer' as const, name: '손님2' },
  { id: 'm1', role: 'merchant' as const, storeId: 'S01', name: '사장1' },
];
const SOLD_OUT = '품절이에요';
const NOT_BUYABLE = '지금은 살 수 없어요';

const products: ProductRow[] = [
  contractRow('P001', 'S01', { pricePerMa: 5000 }),
  contractRow('P002', 'S01', { pricePerMa: 7000 }),
  contractRow('P003', 'S02', { pricePerMa: 3000, minMa: 2 }),
  contractRow('P004', 'S02', { pricePerMa: 7001, sellUnitMa: 0.5, minMa: 0.5, thumbPath: 'S02/a.png', intro: '소개', tags: ['a'] }),
  contractRow('P005', 'S01', { inStock: false }),
  contractRow('P006', 'S01', { status: 'hidden', intro: '숨긴 상품 소개', tags: ['비밀'], sources: { widthCm: '말' } }),
];

type Res = { status: number; json: any };
function setup(wrap: (r: Repo) => Repo = r => r) {
  const base = memoryRepo({ products });
  const repo = wrap(base);
  const app = createShopApp(testDeps({ repo, auth: fakeAuth(users), now: () => new Date('2026-12-15T01:00:00Z') }));
  const call = (method: string, path: string, token: string | undefined, body?: unknown) =>
    app({ method, path, token, body }) as Promise<Res>;
  return { repo: base, call };
}
const ids = (r: Res) => r.json.items.map((i: any) => i.product.id);

// ───────── 담기와 금액 ─────────

test('담으면 금액이 수량 × 단가다 (P002 2마 → 14000)', async () => {
  const { call } = setup();
  const r = await call('PUT', '/cart/P002', 'c1', { qtyMa: 2 });
  assert.equal(r.status, 200);
  assert.equal(r.json.items.length, 1);
  assert.equal(r.json.items[0].product.id, 'P002');
  assert.equal(r.json.items[0].qtyMa, 2);
  assert.equal(r.json.items[0].amount, 14000);
  assert.equal(r.json.items[0].problem, null);
  assert.equal(r.json.total, 14000);
});

test('금액은 원 단위 정수다: 0.5마 × 홀수 단가(7001)는 반올림해 3501', async () => {
  const { call } = setup();
  const r = await call('PUT', '/cart/P004', 'c1', { qtyMa: 0.5 });
  assert.equal(r.status, 200);
  assert.equal(r.json.items[0].amount, 3501);
  assert.equal(r.json.total, 3501);
  assert.ok(Number.isInteger(r.json.total));
});

test('같은 상품을 다시 담으면 줄이 늘지 않고 수량이 바뀐다', async () => {
  const { call } = setup();
  await call('PUT', '/cart/P001', 'c1', { qtyMa: 1 });
  const r = await call('PUT', '/cart/P001', 'c1', { qtyMa: 3 });
  assert.equal(r.json.items.length, 1);
  assert.equal(r.json.items[0].qtyMa, 3);
  assert.equal(r.json.items[0].amount, 15000);
  assert.equal((await call('GET', '/cart', 'c1')).json.items.length, 1);
});

test('줄은 처음 담은 순서(오래된 것이 먼저)이고, 수량을 바꿔도 자리는 그대로다', async () => {
  const { call } = setup();
  await call('PUT', '/cart/P002', 'c1', { qtyMa: 1 });
  await call('PUT', '/cart/P001', 'c1', { qtyMa: 1 });
  await call('PUT', '/cart/P002', 'c1', { qtyMa: 5 });
  assert.deepEqual(ids(await call('GET', '/cart', 'c1')), ['P002', 'P001']);
});

test('손님마다 장바구니가 따로다', async () => {
  const { call } = setup();
  await call('PUT', '/cart/P001', 'c1', { qtyMa: 1 });
  assert.deepEqual((await call('GET', '/cart', 'c2')).json, { items: [], total: 0 });
});

test('DELETE /cart/:productId는 그 줄을 빼고 장바구니를 돌려준다(없어도 200)', async () => {
  const { call } = setup();
  await call('PUT', '/cart/P001', 'c1', { qtyMa: 1 });
  await call('PUT', '/cart/P002', 'c1', { qtyMa: 1 });
  const r = await call('DELETE', '/cart/P001', 'c1');
  assert.equal(r.status, 200);
  assert.deepEqual(ids(r), ['P002']);
  assert.equal(r.json.total, 7000);
  assert.deepEqual(ids(await call('DELETE', '/cart/P404', 'c1')), ['P002']);
});

// ───────── 담을 수 없는 경우 ─────────

test('품절 상품은 담을 수 없다 (409)', async () => {
  const { call, repo } = setup();
  const r = await call('PUT', '/cart/P005', 'c1', { qtyMa: 1 });
  assert.equal(r.status, 409);
  assert.equal(r.json.error, SOLD_OUT);
  assert.deepEqual(await repo.listCart('c1'), []);
});

test('없는 상품과 숨긴 상품은 같은 409 "지금은 살 수 없어요"다', async () => {
  const { call, repo } = setup();
  for (const id of ['P404', 'P006']) {
    const r = await call('PUT', `/cart/${id}`, 'c1', { qtyMa: 1 });
    assert.equal(r.status, 409, id);
    assert.equal(r.json.error, NOT_BUYABLE, id);
  }
  assert.deepEqual(await repo.listCart('c1'), []);
});

test('검사 순서: 숨김이면서 품절인 상품은 "지금은 살 수 없어요", 품절이면서 수량이 틀려도 "품절이에요"', async () => {
  const { call, repo } = setup();
  await repo.updateProduct('P006', 'S01', { inStock: false });
  assert.equal((await call('PUT', '/cart/P006', 'c1', { qtyMa: 1 })).json.error, NOT_BUYABLE);
  assert.equal((await call('PUT', '/cart/P005', 'c1', { qtyMa: 0.3 })).json.error, SOLD_OUT);
});

test('수량 문제는 400과 qtyProblem의 글자다', async () => {
  const { call, repo } = setup();
  const cases: [string, number, string][] = [
    ['P003', 1, '최소 2마부터 살 수 있어요'],
    ['P004', 1.3, '0.5마 단위로 살 수 있어요'],
    ['P001', 2.5, '1마 단위로 살 수 있어요'],
    ['P001', 0, '수량을 다시 확인해 주세요'],
    ['P001', -1, '수량을 다시 확인해 주세요'],
    ['P001', 1001, '수량을 다시 확인해 주세요'],
  ];
  for (const [id, qtyMa, msg] of cases) {
    const r = await call('PUT', `/cart/${id}`, 'c1', { qtyMa });
    assert.equal(r.status, 400, `${id} ${qtyMa}`);
    assert.equal(r.json.error, msg, `${id} ${qtyMa}`);
  }
  assert.deepEqual(await repo.listCart('c1'), []);
});

test('0.5마 단위 상품에 1.5마, 0.1+0.2 같은 값도 오차 없이 맞게 받는다', async () => {
  const { call, repo } = setup();
  assert.equal((await call('PUT', '/cart/P004', 'c1', { qtyMa: 1.5 })).status, 200);
  await repo.updateProduct('P004', 'S02', { sellUnitMa: 0.1, minMa: 0.1 });
  assert.equal((await call('PUT', '/cart/P004', 'c1', { qtyMa: 0.1 + 0.2 })).status, 200);
  assert.equal((await call('PUT', '/cart/P004', 'c1', { qtyMa: 2.5000000001 })).status, 400);
});

test('본문의 qtyMa가 숫자가 아니면 400이다 (상품 검사보다 먼저)', async () => {
  const { call } = setup();
  for (const body of [{ qtyMa: '2' }, {}, undefined, { qtyMa: null }]) {
    assert.equal((await call('PUT', '/cart/P005', 'c1', body)).status, 400, JSON.stringify(body));
  }
});

test('장바구니에는 서로 다른 상품 50개까지: 51번째를 담으면 400, 이미 있는 것의 수량은 바꿀 수 있다', async () => {
  const many = Array.from({ length: 51 }, (_, i) => contractRow('Q' + String(i).padStart(3, '0'), 'S01'));
  const repo = memoryRepo({ products: many });
  const app = createShopApp(testDeps({ repo, auth: fakeAuth(users) }));
  const call = (id: string, qtyMa: number) => app({ method: 'PUT', path: `/cart/${id}`, token: 'c1', body: { qtyMa } }) as Promise<Res>;
  for (const p of many.slice(0, 50)) assert.equal((await call(p.id, 1)).status, 200);
  const r = await call('Q050', 1);
  assert.equal(r.status, 400);
  assert.equal(r.json.error, '장바구니에는 50개까지 담을 수 있어요');
  assert.equal((await repo.listCart('c1')).length, 50);
  assert.equal((await call('Q007', 4)).status, 200);   // 이미 있는 것은 수량을 바꿀 수 있다
  assert.equal((await repo.listCart('c1')).find(x => x.productId === 'Q007')?.qtyMa, 4);
});

// ───────── 보기: 문제 줄과 합계 ─────────

test('담은 뒤 상인이 숨기면 GET /cart에 problem이 붙고 total에서 빠진다', async () => {
  const { call, repo } = setup();
  await call('PUT', '/cart/P001', 'c1', { qtyMa: 1 });
  await call('PUT', '/cart/P002', 'c1', { qtyMa: 2 });
  await repo.updateProduct('P002', 'S01', { status: 'hidden' });
  const r = await call('GET', '/cart', 'c1');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.items.map((i: any) => [i.product.id, i.problem, i.amount]), [['P001', null, 5000], ['P002', NOT_BUYABLE, 14000]]);
  assert.equal(r.json.total, 5000);
});

test('problem 우선순위: 숨김 > 품절 > 수량 > 없음. 품절·수량 문제 줄도 total에서 빠진다', async () => {
  const { call, repo } = setup();
  for (const id of ['P001', 'P002', 'P003', 'P004']) await call('PUT', `/cart/${id}`, 'c1', { qtyMa: id === 'P003' ? 2 : 1 });
  await repo.updateProduct('P001', 'S01', { status: 'hidden', inStock: false });   // 숨김 + 품절
  await repo.updateProduct('P002', 'S01', { inStock: false });                     // 품절
  await repo.updateProduct('P003', 'S02', { minMa: 4 });                           // 담은 2마가 최소 미달
  const r = await call('GET', '/cart', 'c1');
  assert.deepEqual(r.json.items.map((i: any) => [i.product.id, i.problem]), [
    ['P001', NOT_BUYABLE], ['P002', SOLD_OUT], ['P003', '최소 4마부터 살 수 있어요'], ['P004', null],
  ]);
  assert.equal(r.json.total, 7001);   // P004 1마만
});

test('GET /cart: 사라진 상품의 줄은 응답에서 빼고 저장소에서도 지운다', async () => {
  const { call, repo } = setup();
  await call('PUT', '/cart/P001', 'c1', { qtyMa: 1 });
  await repo.setCartItem('c1', 'P404', 2);   // 상품이 지워진 줄
  const r = await call('GET', '/cart', 'c1');
  assert.deepEqual(ids(r), ['P001']);
  assert.equal(r.json.total, 5000);
  assert.deepEqual((await repo.listCart('c1')).map(x => x.productId), ['P001']);
});

test('GET /cart: 사라진 줄을 지우다 오류가 나도 응답은 그대로 간다(로그만 남는다)', async () => {
  const { call, repo } = setup(r => ({ ...r, removeCartItem: async () => { throw new Error('저장소 오류'); } }));
  await repo.setCartItem('c1', 'P404', 2);
  await repo.setCartItem('c1', 'P001', 1);
  const orig = console.error;
  const logs: string[] = [];
  console.error = (...a: unknown[]) => { logs.push(a.map(String).join(' ')); };
  try {
    const r = await call('GET', '/cart', 'c1');
    assert.equal(r.status, 200);
    assert.deepEqual(ids(r), ['P001']);
  } finally { console.error = orig; }
  assert.ok(logs.some(l => l.includes('P404')));
});

test('줄의 product는 공개 모양이다: 보이는 상품은 그대로, 숨긴 상품은 소개·태그 같은 상세를 뺀다', async () => {
  const { call, repo } = setup();
  await call('PUT', '/cart/P004', 'c1', { qtyMa: 1 });
  await repo.setCartItem('c1', 'P006', 1);
  const r = await call('GET', '/cart', 'c1');
  const [vis, hid] = r.json.items.map((i: any) => i.product);
  assert.deepEqual(vis, (await repo.getProduct('P004')));
  assert.equal(hid.id, 'P006');
  assert.equal(hid.name, 'P006');
  for (const k of ['intro', 'tags', 'sources', 'pattern', 'touch', 'sheer', 'stretch', 'blend', 'fireproof', 'wash', 'yarn']) assert.equal(k in hid, false, k);
});

// ───────── 권한 ─────────

test('상인이 장바구니·찜을 부르면 403, 로그인하지 않았으면 401', async () => {
  const { call } = setup();
  const routes: [string, string, unknown][] = [
    ['GET', '/cart', undefined], ['PUT', '/cart/P001', { qtyMa: 1 }], ['DELETE', '/cart/P001', undefined],
    ['GET', '/likes', undefined], ['PUT', '/likes/P001', undefined], ['DELETE', '/likes/P001', undefined],
  ];
  for (const [m, p, b] of routes) {
    const r = await call(m, p, 'm1', b);
    assert.equal(r.status, 403, `${m} ${p}`);
    assert.equal(r.json.error, '손님 계정으로 이용해 주세요');
    assert.equal((await call(m, p, undefined, b)).status, 401, `${m} ${p}`);
  }
});

// ───────── 찜 ─────────

test('찜은 두 번 눌러도 한 번만 들어간다', async () => {
  const { call, repo } = setup();
  assert.deepEqual((await call('PUT', '/likes/P001', 'c1')).json, { productIds: ['P001'] });
  assert.deepEqual((await call('PUT', '/likes/P001', 'c1')).json, { productIds: ['P001'] });
  assert.deepEqual(await repo.listLikes('c1'), ['P001']);
});

test('찜 목록은 최근에 찜한 것이 먼저이고, 풀기는 두 번 눌러도 200이다', async () => {
  const { call } = setup();
  await call('PUT', '/likes/P001', 'c1');
  await call('PUT', '/likes/P002', 'c1');
  await call('PUT', '/likes/P001', 'c1');   // 다시 눌러도 자리는 그대로
  assert.deepEqual((await call('GET', '/likes', 'c1')).json, { productIds: ['P002', 'P001'] });
  assert.deepEqual((await call('GET', '/likes', 'c2')).json, { productIds: [] });
  assert.deepEqual((await call('DELETE', '/likes/P002', 'c1')).json, { productIds: ['P001'] });
  const again = await call('DELETE', '/likes/P002', 'c1');
  assert.equal(again.status, 200);
  assert.deepEqual(again.json, { productIds: ['P001'] });
});

test('없는 상품이나 숨긴 상품을 찜하면 404 "상품을 찾지 못했어요"', async () => {
  const { call, repo } = setup();
  for (const id of ['P404', 'P006']) {
    const r = await call('PUT', `/likes/${id}`, 'c1');
    assert.equal(r.status, 404, id);
    assert.equal(r.json.error, '상품을 찾지 못했어요');
  }
  assert.deepEqual(await repo.listLikes('c1'), []);
});

test('찜한 뒤 숨겨진 상품도 찜 풀기(DELETE)는 된다, 목록에는 그대로 남고, 사라진 상품은 목록에서 빠진다', async () => {
  const { call, repo } = setup();
  await call('PUT', '/likes/P001', 'c1');
  await call('PUT', '/likes/P002', 'c1');
  await repo.setLike('c1', 'P404', true);   // 상품이 지워진 찜
  await repo.updateProduct('P002', 'S01', { status: 'hidden' });
  assert.deepEqual((await call('GET', '/likes', 'c1')).json, { productIds: ['P002', 'P001'] });
  const r = await call('DELETE', '/likes/P002', 'c1');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { productIds: ['P001'] });
});

test('찜은 200개까지: 201번째는 400이고, 이미 찜한 것을 다시 누르는 것은 된다', async () => {
  const { call, repo } = setup();
  for (let i = 0; i < 200; i++) await repo.setLike('c1', `X${i}`, true);
  // 목록에는 상품이 있는 것만 나온다. 한도는 저장된 개수로 센다
  await repo.setLike('c1', 'X0', false);
  await repo.setLike('c1', 'P001', true);
  assert.equal((await call('PUT', '/likes/P001', 'c1')).status, 200);   // 이미 찜한 것
  const r = await call('PUT', '/likes/P002', 'c1');
  assert.equal(r.status, 400);
  assert.equal(r.json.error, '찜은 200개까지 할 수 있어요');
  assert.equal((await repo.listLikes('c1')).length, 200);
  await call('DELETE', '/likes/P001', 'c1');
  assert.equal((await call('PUT', '/likes/P002', 'c1')).status, 200);
});

// ───────── Task 16에서 마무리한 것 ─────────

test('상품 번호 모양(영문·숫자·-·_ 1~64자)이 아니면 없는 상품과 같은 답이고 저장소를 부르지 않는다', async () => {
  const touched: string[] = [];
  const { call, repo } = setup(r => ({
    ...r,
    getProduct: async id => { touched.push('get:' + id); return r.getProduct(id); },
    removeCartItem: async (u, id) => { touched.push('remove:' + id); return r.removeCartItem(u, id); },
    setLike: async (u, id, on) => { touched.push('like:' + id); return r.setLike(u, id, on); },
  }));
  await repo.setCartItem('c1', 'P001', 1);
  for (const bad of ['a.b', 'x'.repeat(65), '한글', 'a%2Fb', 'P001%20']) {
    const put = await call('PUT', `/cart/${bad}`, 'c1', { qtyMa: 1 });
    assert.deepEqual([put.status, put.json.error], [409, NOT_BUYABLE], bad);
    const like = await call('PUT', `/likes/${bad}`, 'c1');
    assert.deepEqual([like.status, like.json.error], [404, '상품을 찾지 못했어요'], bad);
    const del = await call('DELETE', `/cart/${bad}`, 'c1');
    assert.deepEqual([del.status, ids(del)], [200, ['P001']], bad);
    const unlike = await call('DELETE', `/likes/${bad}`, 'c1');
    assert.deepEqual([unlike.status, unlike.json.productIds], [200, []], bad);
  }
  assert.deepEqual(touched, []);
  assert.equal((await call('PUT', '/cart/' + 'P'.repeat(64), 'c1', { qtyMa: 1 })).json.error, NOT_BUYABLE, '64자는 모양이 맞고 없는 상품이다');
  assert.deepEqual(touched, ['get:' + 'P'.repeat(64)]);
});

test('수량은 판매 단위 격자에 맞춰 저장한다 (부동소수점 꼬리를 남기지 않는다)', async () => {
  const { call, repo } = setup();
  const r = await call('PUT', '/cart/P004', 'c1', { qtyMa: 1.5000000000001 });
  assert.equal(r.status, 200);
  assert.equal(r.json.items[0].qtyMa, 1.5);
  assert.deepEqual(await repo.listCart('c1'), [{ productId: 'P004', qtyMa: 1.5 }]);
  await repo.updateProduct('P004', 'S02', { sellUnitMa: 0.1, minMa: 0.1 });
  await call('PUT', '/cart/P004', 'c1', { qtyMa: 0.1 + 0.2 });
  assert.deepEqual(await repo.listCart('c1'), [{ productId: 'P004', qtyMa: 0.3 }]);
});

test('숨긴 상품 줄의 product는 정한 칸만 남긴다 (허용 목록)', async () => {
  const { call, repo } = setup();
  await repo.updateProduct('P006', 'S01', { thumbPath: 'S01/h.png', pattern: '체크', isDemo: true });
  await repo.setCartItem('c1', 'P006', 1);
  const hid = (await call('GET', '/cart', 'c1')).json.items[0].product;
  assert.deepEqual(hid, { id: 'P006', storeId: 'S01', name: 'P006', sellUnitMa: 1, minMa: 1, pricePerMa: 1000, thumbPath: 'S01/h.png', inStock: true, status: 'hidden' });
  await repo.updateProduct('P006', 'S01', { thumbPath: undefined });
  const noThumb = (await call('GET', '/cart', 'c1')).json.items[0].product;
  assert.equal('thumbPath' in noThumb, false);
});

test('nodeHandler를 거쳐 PUT(본문 있음)과 DELETE(본문 없음)가 된다', async () => {
  const { createServer } = await import('node:http');
  const { nodeHandler } = await import('../src/http/node.ts');
  const repo = memoryRepo({ products });
  const app = createShopApp(testDeps({ repo, auth: fakeAuth(users) }));
  const server = createServer(nodeHandler(app, '/api/shop'));
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  try {
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/shop`;
    const auth = { authorization: 'Bearer c1' };
    const put = await fetch(base + '/cart/P001', { method: 'PUT', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ qtyMa: 2 }) });
    assert.equal(put.status, 200);
    assert.deepEqual(((await put.json()) as any).items.map((i: any) => [i.product.id, i.qtyMa]), [['P001', 2]]);
    const del = await fetch(base + '/cart/P001', { method: 'DELETE', headers: auth });
    assert.equal(del.status, 200);
    assert.deepEqual(await del.json(), { items: [], total: 0 });
    const like = await fetch(base + '/likes/P002', { method: 'PUT', headers: auth });
    assert.deepEqual([like.status, await like.json()], [200, { productIds: ['P002'] }]);
    const unlike = await fetch(base + '/likes/P002', { method: 'DELETE', headers: auth });
    assert.deepEqual([unlike.status, await unlike.json()], [200, { productIds: [] }]);
  } finally {
    server.close();
  }
});
