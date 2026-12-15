// 첫 화면 원단 목록을 DB에서 읽는 도우미(웹사이트/js/kj-fabrics.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const SRC = readFileSync(new URL('../../웹사이트/js/kj-fabrics.js', import.meta.url), 'utf8');
const INDEX = readFileSync(new URL('../../웹사이트/index.html', import.meta.url), 'utf8');
const MAIN = readFileSync(new URL('../../웹사이트/js/main.js', import.meta.url), 'utf8');

function boot() {
  const win: any = {};
  vm.runInContext(SRC, vm.createContext({ window: win, console, Math, Promise, encodeURIComponent }));
  return win.KJFabrics;
}
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const row = (over: Record<string, unknown> = {}) => ({
  id: 'QL-000001', store_id: 'S01', name: '하늘색 면 거즈', width_cm: 140, sell_unit_ma: 1, min_ma: 3, price_per_ma: 12000,
  material: '면', thickness: '얇음', color: '하늘색·화이트', uses: ['아기 옷', '옷', '침구'], pattern: '줄무늬', blend: '면 100%',
  tags: ['이중거즈'], in_stock: true, thumb_path: 'S01/QL-000001.jpg', created_at: '2026-12-15T00:00:00Z', ...over,
});

test('DB 한 줄을 첫 화면 카드 모양으로 바꾼다', () => {
  const K = boot();
  const c = plain(K.toCard(row(), '한올상회 (가상)', 'https://x/thumbs/S01/QL-000001.jpg'));
  assert.equal(c.source, 'db');
  assert.equal(c.shop, '한올상회 (가상)');
  assert.equal(c.spec, '폭 140cm · 면 100% · 얇음');
  assert.equal(c.price, 12000);
  assert.equal(c.unit, '1마');
  assert.equal(c.image, 'https://x/thumbs/S01/QL-000001.jpg');
  assert.deepEqual(c.categories, ['cotton', 'apparel', 'bedding']);
  assert.equal(c.soldOut, false);
  assert.ok(c.keywords.includes('줄무늬') && c.keywords.includes('이중거즈'));
});

test('사진이 없으면 색 이름에 맞는 바탕색, 재고가 없으면 품절', () => {
  const K = boot();
  const c = K.toCard(row({ thumb_path: null, in_stock: false }), '', null);
  assert.equal(c.image, null);
  assert.equal(c.swatch, '#c5d6ee');
  assert.equal(c.soldOut, true);
});

test('종류: 소재와 용도로 정하고 여러 종류에 들 수 있다', () => {
  const K = boot();
  assert.deepEqual(plain(K.categoriesOf({ material: '린넨', uses: ['옷', '커튼'] })), ['linen', 'apparel', 'bedding']);
  assert.deepEqual(plain(K.categoriesOf({ material: '폴리에스터', uses: ['가방', '소품'] })), []);
});

test('기본 순서는 사진 있는 원단이 먼저고, 같은 자료면 늘 같다', () => {
  const K = boot();
  const cards = ['A', 'B', 'C', 'D'].map((id, i) => K.toCard(row({ id, thumb_path: i === 0 ? null : 'x' }), '', i === 0 ? null : 'u'));
  const once = K.order(cards).map((c: any) => c.id);
  assert.equal(once[3], 'A');
  assert.deepEqual(K.order(cards.slice().reverse()).map((c: any) => c.id), once);
});

test('담는 양: 처음은 최소 수량, 그다음은 판매 단위만큼 더한다', () => {
  const K = boot();
  const c = K.toCard(row({ min_ma: 3, sell_unit_ma: 0.5 }), '', null);
  assert.equal(K.nextQty(c, 0), 3);
  assert.equal(K.nextQty(c, 3), 3.5);
});

test('장바구니 응답을 상품 번호 → 마 수로 바꾼다', () => {
  const K = boot();
  assert.deepEqual(plain(K.cartMap({ items: [{ product: { id: 'P1' }, qtyMa: 2 }, { product: { id: 'P2' }, qtyMa: 1.5 }] })), { P1: 2, P2: 1.5 });
  assert.deepEqual(plain(K.cartMap(null)), {});
});

test('설정이 없으면 load는 null (첫 화면은 시연용 원단을 보여 준다)', async () => {
  const K = boot();
  assert.equal(await K.load(null), null);
  assert.equal(await K.load({ sb: null }), null);
  assert.equal(await K.account({ ready: false }), null);
});

test('load: 가게 이름과 사진 주소를 붙이고, 읽기에 실패하면 null', async () => {
  const K = boot();
  const kj = (products: unknown) => ({
    sb: {
      from: (t: string) => t === 'stores'
        ? { select: async () => ({ data: [{ id: 'S01', name: '한올상회' }], error: null }) }
        : { select: () => ({ eq: () => ({ order: () => ({ limit: async () => products }) }) }) },
      storage: { from: () => ({ getPublicUrl: (p: string) => ({ data: { publicUrl: `https://x/${p}` } }) }) },
    },
  });
  const cards = await K.load(kj({ data: [row()], error: null }));
  assert.equal(cards.length, 1);
  assert.equal(cards[0].shop, '한올상회');
  assert.equal(cards[0].image, 'https://x/S01/QL-000001.jpg');
  assert.equal(await K.load(kj({ data: null, error: { message: 'x' } })), null);
  assert.equal(await K.load(kj({ data: [], error: null })), null);
});

test('첫 화면이 Supabase 도우미와 kj-fabrics.js를 main.js보다 먼저 불러오고, main.js가 그것을 쓴다', () => {
  const at = (s: string) => INDEX.indexOf(s);
  assert.ok(at('supabase-js@2') > 0 && at('supabase-js@2') < at('js/kj-config.js'));
  assert.ok(at('js/kj-config.js') < at('js/kj-client.js'));
  assert.ok(at('js/kj-client.js') < at('js/kj-fabrics.js'));
  assert.ok(at('js/kj-fabrics.js') < at('js/main.js'));
  assert.ok(MAIN.includes('window.KJFabrics'));
});
