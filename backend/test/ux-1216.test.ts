// 2026-12-16 사용자 입장 점검에서 고친 여섯 가지: 검색, 상품 고치기, 원단 창에서 견적 묻기, 떠 있는 견적 단추, 휴대폰 메뉴·배너
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const site = new URL('../../웹사이트/', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, site), 'utf8');
const fabrics: any[] = JSON.parse(read('data/catalog.json')).fabrics;
const win: any = {};
vm.runInNewContext(read('js/kj-search.js'), { window: win });
const S = win.KJSearch;
const find = (q: string) => { const u = S.understand(q, fabrics); return { ...u, list: fabrics.filter((f) => S.matches(f, u.query)) }; };
const plain = (x: any) => JSON.parse(JSON.stringify(x));

test('검색: 전에 0개였던 옷 이름·계절로도 원단이 나오고, 짐작으로 찾은 것은 알려 준다', () => {
  for (const q of ['후드티', '겨울 코트', '기모 후드', '여름 원피스', '치마', '자켓', '체크무늬', '린넨 원단', '데님원단']) assert.ok(find(q).list.length > 0, q);
  assert.equal(S.guideOf('후드티')[0].word, '후드티');
});

test('검색: 값을 말로 적어도 알아듣는다', () => {
  const p = (q: string) => { const x = S.priceOf(q); return x && [x.min, x.max]; };
  assert.deepEqual(p('만원 이하'), [0, 10000]);
  assert.deepEqual(p('2만원대 체크'), [20000, 29999]);
  assert.deepEqual(p('1만5천원 이하'), [0, 15000]);
  assert.deepEqual(p('15,000원 이상 린넨'), [15000, Infinity]);
  assert.equal(p('체크'), null);
  const cheap = find('15,000원 이하 린넨').list;
  assert.ok(cheap.length > 0 && cheap.every((f: { price: number }) => f.price <= 15000));
});

test('검색: 잘못 적은 말은 고쳐 찾고, 다 맞는 원단이 없으면 무엇을 뺐는지 알린다', () => {
  assert.deepEqual(plain(find('린낸').fixed), [['린낸', '린넨']]);
  assert.deepEqual(plain(find('옥스포트').fixed), [['옥스포트', '옥스포드']]);
  const r = find('기모 분홍 체크');
  assert.ok(r.list.length > 0 && r.dropped.length > 0);
  assert.equal(find('없는원단이름').list.length, 0);
  assert.deepEqual(plain(S.understand('블랙 체크', fabrics)), { query: '블랙 체크', fixed: [], dropped: [] }); // 나오는 말은 건드리지 않는다
  const main = read('js/main.js');
  assert.match(main, /대신 <b>‘/); assert.match(main, /모두 맞는 원단은 없어서/);
});

test('상인: 올린 상품의 이름·값·폭을 고치고, 바뀐 것만 보낸다', async () => {
  const w: any = { addEventListener() {}, location: { search: '', hash: '' } };
  const document: any = { readyState: 'loading', addEventListener() {}, getElementById: () => null, querySelector: () => null, createElement: () => ({ style: {}, setAttribute() {}, append() {} }) };
  vm.runInNewContext(read('js/kj-seller.js'), { window: w, document, console, setInterval() {}, URLSearchParams });
  const K = w.KJSeller, m = { id: 'QL-1', name: '면 평직', pricePerMa: 5000, widthCm: 110, blend: '면 100%' };
  assert.deepEqual(plain(K.editPatch(m, { name: '면 평직', price: '5,500', width: '110', blend: null })), { patch: { pricePerMa: 5500 } });
  assert.deepEqual(plain(K.editPatch(m, { name: ' 면 평직 ', price: '5000', width: '110', blend: '면 100%' })), { patch: {} });
  for (const bad of [{ name: '', price: '1', width: '1' }, { name: 'a', price: '', width: '110' }, { name: 'a', price: '50', width: '110' }, { name: 'a', price: '5000', width: '0' }]) assert.ok(K.editPatch(m, bad).error);
  const sent: any[] = [];
  await K.edit({ api: async (...a: any[]) => { sent.push(a); return { ...m, pricePerMa: 5500, createdAt: '2026-12-16' }; } }, m, { pricePerMa: 5500 });
  assert.deepEqual(plain(sent[0]), ['/api/products/QL-1', { pricePerMa: 5500 }, 'PATCH']);
  assert.equal(m.pricePerMa, 5500);
  assert.match(read('seller/index.html'), /data-a="edit"/);
  assert.doesNotMatch(read('css/seller-kwon.css'), /\.pe[\s{:-]/); // .pe 는 포스터 글자 고치기(seller/index.html)가 쓰는 이름. 겹쳐서 포스터가 깨졌었다
});

test('원단 창에서 견적 묻기: 그 원단을 골라 둔 채 견적 도우미가 열린다', () => {
  assert.match(read('js/main.js'), /class="fd-quote" href="\/\?quote=1&fabric=\$\{encodeURIComponent\(f\.id\)\}"/);
  const q = read('quote/customer.js');
  assert.match(q, /call\('\/select', \{ sessionId: sessionId, productIds: \[id\] \}\)/);
  assert.match(q, /else if \(fabric\) await startWithFabric\(fabric\)/);
  assert.match(q, /'이 원단으로 볼게요: ' \+ first\.name/);
});

test('떠 있는 견적 단추는 얼굴만 남아 작아지고 맨 아래 글 위로 올라간다, 휴대폰 메뉴·배너에 겹치거나 빈 곳이 없다', () => {
  const nav = read('js/kj-nav.js');
  assert.match(nav, /fab\.classList\.add\('is-small'\)/);
  assert.match(nav, /fab\.style\.marginBottom = lift > 0/);
  const css = read('css/style.css');
  assert.match(css, /\.main-nav:has\(\.mega-col\[data-col="stores"\]\) > \[data-page\] \{ display: none; \}/);
  assert.match(css, /\.hero\.is-editorial\.has-ad-set:not\(\.has-ad\) \.hero-media \{ height: calc\(62vw \+ var\(--ad-h, 116px\) \+ 8px\); \}/);
});

test('디자이너 권 새 그림 두 장: 기다리는 동안은 줄자로 재는 권, 안내할 때는 견본을 든 권 (2026-12-16 사용자)', () => {
  const size = (n: string) => { const b = readFileSync(new URL(`images/kwon/${n}.webp`, site)); return b.length; };
  for (const n of ['kwon-work', 'kwon-stand']) assert.ok(size(n) > 5000 && size(n) < 120000, n);
  assert.match(read('index.html'), /kwon-stand\.webp/);
  assert.match(read('css/style.css'), /\.hero\.is-loading::after \{[^}]*kwon-work\.webp/);
  assert.match(read('js/main.js'), /class="empty-kwon" src="images\/kwon\/kwon-sorry\.webp"/);
  assert.match(read('quote/quote.css'), /\.msg\.q-wait::before \{ background-image: url\(\/images\/kwon\/kwon-work\.webp\)/);
  assert.match(read('quote/customer.js'), /q-hello/);
  for (const p of ['login/index.html', 'admin/index.html']) assert.match(read(p), /kwon-stand\.webp/, p);
  for (const p of ['404.html', 'pay/fail.html']) assert.match(read(p), /kwon-sorry\.webp/, p); // 미안한 순간에는 난처한 권
  assert.match(read('cart/cart.js'), /function kwonFace/);
  assert.match(read('js/kj-admin-kwon.js'), /mood: b\.making \? 'work' : 'basic'/);
});
