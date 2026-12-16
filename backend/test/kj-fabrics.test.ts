// 첫 화면 원단에 데이터베이스의 지금 상태(품절·가격·숨기기·새 원단)를 얹는 도우미 (웹사이트/js/kj-fabrics.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const SITE = path.resolve(import.meta.dirname, '..', '..', '웹사이트');
const read = (f: string) => fs.readFileSync(path.join(SITE, f), 'utf8');
const win: any = {};
vm.runInNewContext(read('js/kj-fabrics.js'), { window: win });
const { KJFabrics } = win;
const catalog = JSON.parse(read('data/catalog.json'));
const plain = (v: unknown) => JSON.parse(JSON.stringify(v));

/** 원단 자료와 똑같은 데이터베이스 줄 */
const rowOf = (f: any) => ({ id: f.id, name: f.name, width_cm: f.widthCm, price_per_ma: f.price, min_ma: f.minMa, sell_unit_ma: f.sellUnitMa, in_stock: true });
const rows = (): any[] => catalog.fabrics.map(rowOf);
const NEW = {
  id: 'P101', store_id: 'S01', name: '연핑크 꽃무늬 거즈', width_cm: 110, price_per_ma: 4000, min_ma: 1, sell_unit_ma: 0.5, in_stock: true,
  material: '면', thickness: '얇음', color: '연핑크', uses: ['아기 옷'], pattern: '꽃무늬', blend: null, stretch: null, thumb_path: null, created_at: '2026-12-15T01:00:00Z',
};
const photo = (p: string) => `https://x/${p}`;

test('데이터베이스가 원단 자료와 같으면 바꿀 것이 없다(null)', () => {
  assert.equal(KJFabrics.apply(catalog, rows(), [], photo), null);
});

test('품절·가격·최소 주문이 바뀐 원단만 바꾸고, 원래 자료는 건드리지 않는다', () => {
  const now = rows();
  now[0].in_stock = false;
  now[1].price_per_ma = 123; now[1].min_ma = 3;
  const before = JSON.stringify(catalog);
  const got = KJFabrics.apply(catalog, now, [], photo);
  assert.deepEqual(plain(got.changed), [now[0].id, now[1].id]);
  assert.equal(got.catalog.fabrics[0].soldOut, true);
  assert.deepEqual([got.catalog.fabrics[1].price, got.catalog.fabrics[1].minMa], [123, 3]);
  assert.equal(got.catalog.stores.find((s: any) => s.id === catalog.fabrics[1].storeId).minPrice, 123, '가게의 가장 싼 값도 다시');
  assert.equal(got.catalog.fabrics.length, catalog.fabrics.length);
  assert.equal(JSON.stringify(catalog), before);
});

test('숨긴 원단은 빠지고, 종류·조건·가게의 개수도 줄어든다', () => {
  const gone = catalog.fabrics[0];
  const got = KJFabrics.apply(catalog, rows().slice(1), [], photo).catalog;
  assert.ok(!got.fabrics.some((f: any) => f.id === gone.id));
  assert.equal(got.categories[0].count, catalog.categories[0].count - 1);
  assert.equal(got.categories.find((c: any) => c.id === gone.category).count, catalog.categories.find((c: any) => c.id === gone.category).count - 1);
  assert.equal(got.stores.find((s: any) => s.id === gone.storeId).count, catalog.stores.find((s: any) => s.id === gone.storeId).count - 1);
});

test('상인이 새로 올린 원단은 더하고, 모르는 칸은 비워 둔다', () => {
  const got = KJFabrics.apply(catalog, [...rows(), rowOf({ ...NEW, widthCm: 110, price: 4000, minMa: 1, sellUnitMa: 0.5 })], [NEW], photo).catalog;
  const f = plain(got.fabrics.at(-1));
  assert.deepEqual([f.id, f.category, f.fibers, f.patternGroups, f.price, f.minMa, f.soldOut], ['P101', 'cotton', ['면'], ['꽃·자연'], 4000, 1, false]);
  assert.deepEqual([f.gsm, f.origin, f.sourceUrl, f.image, f.tone], [null, '', '', null, '#f3d3dc']);
  assert.equal(got.categories[0].count, catalog.categories[0].count + 1);
  // 자료의 다른 원단과 같은 칸을 모두 가진다 (화면 코드가 없는 칸에서 멈추지 않게)
  for (const k of Object.keys(catalog.fabrics[0])) assert.ok(k in f, k);
  const withPhoto = KJFabrics.toFabric({ ...NEW, thumb_path: 'S01/a.jpg' }, photo('S01/a.jpg'), 1);
  assert.equal(withPhoto.image, 'https://x/S01/a.jpg');
});

test('첫 화면에 없는 가게의 원단과 시연용 원단은 더하지 않는다', () => {
  const row = (p: any) => ({ ...rowOf(p), id: p.id });
  const other = { ...NEW, id: 'P102', store_id: 'S99' };
  assert.equal(KJFabrics.apply(catalog, [...rows(), row(other), row({ ...NEW, id: 'P001' })], [other], photo), null);
});

const fakeKj = (tables: any[], fail = -1) => {
  let n = 0; const asked: string[] = [];
  const query: any = (cols: string) => {
    const q: any = { demo: false, eq(k: string) { if (k === 'is_demo') q.demo = true; asked.push(k); return q; }, order: () => q,
      range: async (from: number, to: number) => (n++ === fail ? { error: { message: 'x' }, data: null } : { error: null, data: (q.demo ? tables[1] : tables[0]).slice(from, to + 1) }) };
    asked.push(cols); return q;
  };
  return { asked, sb: { from: () => ({ select: query }), storage: { from: () => ({ getPublicUrl: (p: string) => ({ data: { publicUrl: photo(p) } }) }) } } };
};

test('refresh: 1,000줄이 넘어도 끝까지 읽는다', async () => {
  const many = [...Array.from({ length: 1200 }, (_, i) => ({ ...rows()[0], id: 'Z' + i })), ...rows()];
  assert.equal(await KJFabrics.refresh(fakeKj([many, []]), catalog), null, '뒤쪽 500개까지 읽어야 바뀐 것이 없다');
});

test('refresh: 읽다가 실패하거나 설정이 없으면 null (원단 자료 그대로 보여 준다)', async () => {
  assert.equal(await KJFabrics.refresh(null, catalog), null);
  assert.equal(await KJFabrics.refresh({ sb: null }, catalog), null);
  assert.equal(await KJFabrics.refresh(fakeKj([[], []]), catalog), null, '빈 답을 "모두 숨김"으로 보지 않는다');
  const many = [...Array.from({ length: 1200 }, (_, i) => ({ ...rows()[0], id: 'Z' + i })), ...rows()];
  assert.equal(await KJFabrics.refresh(fakeKj([many, []], 2), catalog), null, '중간에 끊기면 나머지를 숨긴 원단으로 보지 않는다');
});

test('첫 화면이 kj-fabrics.js를 main.js보다 먼저 불러오고, main.js가 그것을 쓴다', () => {
  const at = (s: string) => read('index.html').indexOf(`src="js/${s}"`);
  assert.ok(at('kj-fabrics.js') > 0 && at('kj-fabrics.js') < at('main.js'));
  assert.ok(read('js/main.js').includes('window.KJFabrics.refresh('));
});

test('storeInfo: 사장님이 적은 가게 정보를 카드 글로 바꾼다. 적지 않은 것은 빈 글', () => {
  const full = plain(KJFabrics.storeInfo({ id: 'S05', info: { zone: '동산상가', floor: '2', ho: '8', open: '09:00', close: '18:00', days: ['토', '일'], closedEtc: '명절 당일', tel: '053-000-0005', items: ['침구'], ways: ['택배 발송'] } }));
  assert.deepEqual(full, { place: '서문시장 동산상가 2층 8호', hours: '09:00 ~ 18:00', closed: '토·일요일, 명절 당일', tel: '053-000-0005', ways: ['택배 발송'] });
  const blank = { place: '', hours: '', closed: '', tel: '', ways: [] };
  assert.deepEqual(plain(KJFabrics.storeInfo({ id: 'S01', info: {} })), blank);
  assert.deepEqual(plain(KJFabrics.storeInfo({ id: 'S01' })), blank, 'info 칸이 없어도');
  assert.deepEqual(plain(KJFabrics.storeInfo({ info: { floor: '1', open: '09:00', days: 'x', tel: 5 } })), blank, '지구가 없으면 위치를, 닫는 시간이 없으면 영업시간을 보이지 않는다');
});

test('loadStoreInfo: stores 표에서 번호와 info만 읽고, 못 읽으면 빈 것', async () => {
  const asked: string[] = [];
  const kj = (res: any) => ({ sb: { from: (t: string) => ({ select: async (c: string) => { asked.push(t + ':' + c); return res; } }) } });
  const got = await KJFabrics.loadStoreInfo(kj({ data: [{ id: 'S02', info: { tel: '053-000-0002' } }], error: null }));
  assert.deepEqual(asked, ['stores:id, info']);
  assert.equal(got.S02.tel, '053-000-0002');
  assert.deepEqual(plain(await KJFabrics.loadStoreInfo(kj({ data: null, error: { message: 'x' } }))), {});
  assert.deepEqual(plain(await KJFabrics.loadStoreInfo(null)), {});
});

test('첫 화면 가게 카드: 가게 정보가 있으면 위치·영업·휴무·문의·판매 방식을 보인다', () => {
  const js = read('js/main.js');
  assert.match(js, /esc\(info\.place \|\| s\.place\)/);
  assert.match(js, /\['영업', i\.hours\], \['휴무', i\.closed\], \['문의', i\.tel\]/);
  assert.match(js, /class="store-ways"/);
  assert.match(read('css/style.css'), /\.store-info \{/);
});
