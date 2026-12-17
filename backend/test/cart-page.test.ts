import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { plain, flush, fakeDom, textOf, findAll } from './fake-dom.ts';

const webDir = new URL('../../웹사이트/', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, webDir), 'utf8');
const COMMON = read('quote/common.js');
const CART = read('cart/cart.js');
const KJPAY = read('js/kj-pay.js');
const CART_HTML = read('cart/index.html');

// ── 가짜 서버 ───────────────────────────────────────────────

const P1 = { id: 'P001', storeId: 'S1', name: '리넨 내추럴', sellUnitMa: 0.5, minMa: 2, pricePerMa: 5000, thumbPath: 'S1/a.jpg', inStock: true, status: 'visible' };
const P2 = { id: 'P002', storeId: 'S2', name: '새틴 아이보리', sellUnitMa: 1, minMa: 1, pricePerMa: 3000, inStock: true, status: 'visible' };
const PH = { id: 'P009', storeId: 'S1', name: '숨긴 원단', sellUnitMa: 1, minMa: 1, pricePerMa: 4000, inStock: true, status: 'hidden' };
const PO = { id: 'P010', storeId: 'S1', name: '품절 원단', sellUnitMa: 1, minMa: 1, pricePerMa: 2000, inStock: false, status: 'visible' };
const ALL: any[] = [P1, P2, PH, PO];
const STORES = [{ id: 'S1', name: '한결원단' }, { id: 'S2', name: '다온상회' }];

const snake = (p: any) => ({ id: p.id, store_id: p.storeId, name: p.name, sell_unit_ma: p.sellUnitMa, min_ma: p.minMa, price_per_ma: p.pricePerMa, thumb_path: p.thumbPath ?? null, in_stock: p.inStock, status: p.status });

type Call = { method: string; path: string; body?: any };
function shop(o: { cart?: Record<string, number>; likes?: string[]; role?: string; fail?: (c: Call) => { status: number; message: string } | null; ready?: boolean; user?: any; order?: (view: any) => any; orders?: any[] } = {}) {
  let orders = [...(o.orders ?? [])];
  const cart = new Map<string, number>(Object.entries(o.cart ?? {}));
  let likes = [...(o.likes ?? [])];
  const calls: Call[] = [];
  const reads: { table: string; ids: string[] }[] = [];
  const byId = (id: string) => ALL.find(p => p.id === id);
  const view = () => {
    const items = [...cart].map(([id, qtyMa]) => {
      const product = byId(id);
      const problem = product.status === 'hidden' ? '지금은 살 수 없어요' : !product.inStock ? '품절이에요' : (o as any).problems?.[id] ?? null;
      return { product, qtyMa, amount: Math.round(qtyMa * product.pricePerMa), problem };
    });
    return { items, total: items.filter(i => i.problem === null).reduce((s, i) => s + i.amount, 0) };
  };
  const err = (status: number, message: string) => Object.assign(new Error(message), { status });
  const kj: any = {
    ready: o.ready ?? true, showSetupNotice() {},
    requireLogin: async () => o.user === undefined ? { id: 'u1', role: o.role ?? 'customer' } : o.user,
    api: async (path: string, body?: any, method?: string) => {
      if (path === '/api/hit?view=works') return { works: {} }; // 작품 하트·댓글: 장바구니 호출 기록에는 넣지 않는다
      const call: Call = { method: method ?? (body !== undefined ? 'POST' : 'GET'), path, body };
      calls.push(call);
      const f = o.fail?.(call);
      if (f) throw err(f.status, f.message);
      if (o.role === 'merchant') throw err(403, '손님 계정으로 이용해 주세요');
      let m = /^\/api\/shop\/cart(?:\/([^/]+))?$/.exec(path);
      if (m) {
        if (call.method === 'GET') return view();
        if (call.method === 'PUT') { cart.set(m[1], body.qtyMa); return view(); }
        if (call.method === 'DELETE') { cart.delete(m[1]); return view(); }
      }
      if (path === '/api/shop/orders' && call.method === 'GET') return orders.map(x => ({ ...x }));
      m = /^\/api\/shop\/orders\/([^/]+)\/cancel$/.exec(path);
      if (m && call.method === 'POST') {
        const id = decodeURIComponent(m[1]);
        orders = orders.map(x => (x.id === id ? { ...x, status: 'cancelled' } : x));
        return { ok: true, order: orders.find(x => x.id === id) };
      }
      if (path === '/api/shop/orders' && call.method === 'POST') {
        const v = view();
        return o.order ? o.order(v) : { id: 'OCART2345678', source: 'cart', status: 'pending_payment', totalAmount: v.total, items: v.items.map(i => ({ productName: i.product.name })) };
      }
      m = /^\/api\/shop\/likes(?:\/([^/]+))?$/.exec(path);
      if (m) {
        if (call.method === 'GET') return { productIds: [...likes] };
        if (call.method === 'DELETE') { likes = likes.filter(x => x !== m![1]); return { productIds: [...likes] }; }
      }
      throw new Error('예상 못한 호출 ' + call.method + ' ' + path);
    },
    sb: {
      from: (table: string) => ({
        select: () => ({
          in: async (_col: string, ids: string[]) => {
            reads.push({ table, ids });
            if (table === 'products') return { data: ALL.filter(p => ids.includes(p.id) && p.status === 'visible').map(snake), error: null };
            return { data: STORES.filter(s => ids.includes(s.id)), error: null };
          },
        }),
      }),
      storage: { from: () => ({ getPublicUrl: (p: string) => ({ data: { publicUrl: 'https://cdn.test/thumbs/' + p } }) }) },
    },
  };
  return { kj, calls, reads, cart, likes: () => likes, orders: () => orders };
}

function boot(kj: any, search = '', hash = '', more: any = {}) {
  const { document, els } = fakeDom();
  const replaced: string[] = [];
  const location = { pathname: '/cart/', search, hash, href: '', origin: 'https://shop.test' };
  const history: any = { replaceState: (_a: unknown, _b: unknown, url: string) => { replaced.push(url); } };
  const win: any = { KJ: kj, location, ...more };
  const ctx = vm.createContext({ window: win, document, location, history, console, setTimeout, clearTimeout, setInterval, clearInterval });
  vm.runInContext(COMMON, ctx);
  vm.runInContext(KJPAY, ctx);
  vm.runInContext(CART, ctx);
  return { els, replaced, win, location, history, document, $: (id: string) => document.getElementById(id) };
}

const act = (root: any, action: string, id?: string) => findAll(root, e => e.tagName === 'BUTTON' && e.attrs['data-action'] === action && (id === undefined || e.attrs['data-id'] === id))[0];
const press = async (el: any) => { el.listeners.click[0]({ preventDefault() {} }); await flush(); };
const lines = (p: any) => findAll(p.$('cart-list'), e => e.tagName === 'LI');
// 빈 화면의 추천 원단(QL-…) 읽기는 빼고, 주소·찜·장바구니 때문에 읽은 것만
const ownReads = (s: any) => s.reads.filter((r: any) => r.table === 'products' && !r.ids.some((id: string) => /^QL-/.test(id)));
const puts = (calls: Call[]) => calls.filter(c => c.method === 'PUT').map(c => ({ ...c, body: plain(c.body) }));

// ── 순수 함수 ───────────────────────────────────────────────

function lib() {
  const ctx = vm.createContext({ window: {}, document: fakeDom().document });
  vm.runInContext(COMMON, ctx);
  vm.runInContext(KJPAY, ctx);
  vm.runInContext(CART, ctx);
  return (ctx as any).window.KJCart;
}

test('stepQty: 판매 단위만큼 늘고 줄고, 최소 아래와 1000 위로는 가지 않는다 (정수 계산)', () => {
  const { stepQty } = lib();
  assert.equal(stepQty(P1, 2, 1), 2.5);
  assert.equal(stepQty(P1, 2, -1), null, '최소 2마 아래로는 못 내려간다');
  assert.equal(stepQty(P1, 2.5, -1), 2);
  assert.equal(stepQty(P1, 999.5, 1), 1000);
  assert.equal(stepQty(P1, 1000, 1), null);
  assert.equal(stepQty(P2, 1, -1), null);
  assert.equal(stepQty(P2, 1, 1), 2);
  const tenth = { sellUnitMa: 0.1, minMa: 0.1 };
  assert.equal(stepQty(tenth, 0.7, 1), 0.8, '0.7 + 0.1 이 0.7999999 가 되지 않는다');
  assert.equal(stepQty(tenth, 0.3, -1), 0.2);
  assert.equal(stepQty(tenth, 0.1, -1), null);
  assert.equal(stepQty(null, 1, 1), null);
  assert.equal(stepQty(P1, 2, 0), null);
});

test('stepQty: 단위 칸에서 벗어난 수량은 가까운 칸으로 돌아오고, 최소 아래·최소가 칸 밖인 경우도 닿을 수 있다', () => {
  const { stepQty } = lib();
  assert.equal(stepQty(P1, 2.3, 1), 2.5);
  assert.equal(stepQty(P1, 2.3, -1), 2);
  assert.equal(stepQty(P1, 2.7, 1), 3);
  assert.equal(stepQty(P1, 2.7, -1), 2.5);
  assert.equal(stepQty(P1, 2.1, -1), 2);
  assert.equal(stepQty(P1, 2.1, 1), 2.5);
  assert.equal(stepQty(P1, 999.7, 1), 1000);
  assert.equal(stepQty(P1, 1000.2, 1), null);
  const low = { sellUnitMa: 1, minMa: 2 };
  assert.equal(stepQty(low, 1, 1), 2, '최소 미만에서 + 는 최소로');
  assert.equal(stepQty(low, 1, -1), null);
  assert.equal(stepQty(low, 0.4, 1), 2);
  const off = { sellUnitMa: 0.5, minMa: 1.2 };
  assert.equal(stepQty(off, 1.5, -1), null, '1.5 가 닿을 수 있는 가장 작은 양');
  assert.equal(stepQty(off, 2, -1), 1.5);
  assert.equal(stepQty(off, 1.2, 1), 1.5);
  assert.equal(stepQty(off, 1.2, -1), null);
  assert.equal(stepQty(off, 0.5, 1), 1.5);
});

test('canPay: 비어 있거나 문제 줄이 있으면 false', () => {
  const { canPay } = lib();
  const ok = { product: P1, qtyMa: 2, amount: 10000, problem: null };
  assert.equal(canPay({ items: [ok], total: 10000 }), true);
  assert.equal(canPay({ items: [], total: 0 }), false);
  assert.equal(canPay({ items: [ok, { ...ok, problem: '품절이에요' }], total: 10000 }), false);
  assert.equal(canPay(null), false);
  assert.equal(canPay({}), false);
});

test('parseAdd: 없음 / 올바름 / 잘못됨', () => {
  const { parseAdd } = lib();
  assert.deepEqual(plain(parseAdd('')), { state: 'none', id: null });
  assert.deepEqual(plain(parseAdd('?x=1')), { state: 'none', id: null });
  assert.deepEqual(plain(parseAdd('?add=P002')), { state: 'ok', id: 'P002' });
  assert.deepEqual(plain(parseAdd('?a=1&add=P-0_2&b=2')), { state: 'ok', id: 'P-0_2' });
  for (const bad of ['?add=', '?add=a/b', '?add=..%2Fx', '?add=%E0%A4%A', '?add=a%20b', '?add=' + 'x'.repeat(65)]) {
    assert.deepEqual(plain(parseAdd(bad)), { state: 'bad', id: null }, bad);
  }
  assert.equal(parseAdd('?add=' + 'x'.repeat(64)).state, 'ok');
});

test('safeImg: https:// 와 / 로 시작하는 주소만', () => {
  const { safeImg } = lib();
  assert.equal(safeImg('https://cdn.test/a.jpg'), 'https://cdn.test/a.jpg');
  assert.equal(safeImg('/images/a.jpg'), '/images/a.jpg');
  assert.equal(safeImg('HTTPS://cdn.test/a.jpg'), 'HTTPS://cdn.test/a.jpg', '대문자 HTTPS 도 받는다');
  for (const bad of ['/\\evil.test/a.jpg', '/\t/evil.test/a.jpg', '/a\nb.jpg', 'https://cdn.test/a\u0000.jpg', '/a\u007f.jpg', 'http://x/a.jpg', '//evil.test/a.jpg', 'javascript:alert(1)', 'data:image/png;base64,AA', '', null, undefined, 5]) {
    assert.equal(safeImg(bad as any), null, String(bad));
  }
});

test('형식: 금액은 ko-KR 천 단위 + 원, 양은 .0 없이 + 마', () => {
  const { formatWon, formatQty } = lib();
  assert.equal(formatWon(1234567), '1,234,567원');
  assert.equal(formatWon(0), '0원');
  assert.equal(formatQty(2), '2마');
  assert.equal(formatQty(2.5), '2.5마');
  assert.equal(formatQty(0.1 + 0.2), '0.3마');
});

// ── 화면 ────────────────────────────────────────────────────

test('설정이 비어 있으면 안내만 보이고 서버를 부르지 않는다', async () => {
  const s = shop({ ready: false });
  let notice: unknown = null;
  s.kj.showSetupNotice = (el: unknown) => { notice = el; };
  const p = boot(s.kj);
  await flush();
  assert.equal(notice, p.$('setup'));
  assert.equal(s.calls.length, 0);
});

test('로그아웃이면 아무것도 담지 않는다 (주소의 ?add는 KJ.requireLogin이 로그인 주소에 실어 보낸다)', async () => {
  const s = shop({ user: null });
  const p = boot(s.kj, '?add=P002');
  await flush();
  assert.equal(s.calls.length, 0);
  assert.deepEqual(p.replaced, [], '로그인 뒤에 다시 와야 하니 주소를 지우지 않는다');
});

test('실제 KJ.requireLogin은 ?add 를 next 에 담아 로그인으로 보낸다', async () => {
  const src = readFileSync(new URL('../../웹사이트/js/kj-client.js', import.meta.url), 'utf8');
  const location: any = { pathname: '/cart/', search: '?add=P002', hash: '#likes', href: '' };
  const win: any = { location, KJ_CONFIG: {} };
  vm.runInContext(src, vm.createContext({ window: win, document: { getElementById: () => null, createElement: () => ({ style: {}, setAttribute() {} }) }, location, console, encodeURIComponent }));
  await win.KJ.requireLogin();
  assert.equal(location.href, '/login/?next=' + encodeURIComponent('/cart/?add=P002#likes'));
});

test('빈 장바구니: 안내 문구, 합계 0원, 결제하기 꺼짐', async () => {
  const s = shop();
  const p = boot(s.kj);
  await flush();
  assert.equal(p.$('cart-empty').textContent, '장바구니가 비어 있어요');
  assert.equal(p.$('cart-empty').hidden, false);
  assert.equal(lines(p).length, 0);
  assert.equal(p.$('cart-total').textContent, '0원');
  assert.equal(p.$('cart-pay').disabled, true);
});

test('줄: 사진·이름·가게·단가·수량·금액, 사진 없으면 빈 블록, 합계는 서버 값', async () => {
  const s = shop({ cart: { P001: 2, P002: 3 } });
  const p = boot(s.kj);
  await flush();
  const ls = lines(p);
  assert.equal(ls.length, 2);
  const t = textOf(ls[0]);
  for (const w of ['리넨 내추럴', '한결원단', '5,000원', '2마', '10,000원']) assert.ok(t.includes(w), w);
  const img = findAll(ls[0], e => e.tagName === 'IMG')[0];
  assert.equal(img.attrs.src, 'https://cdn.test/thumbs/S1/a.jpg');
  assert.equal(findAll(ls[1], e => e.tagName === 'IMG').length, 0);
  assert.equal(findAll(ls[1], e => /thumb-empty/.test(e.className)).length, 1);
  assert.ok(textOf(ls[1]).includes('다온상회'));
  assert.equal(p.$('cart-total').textContent, '19,000원');
  assert.equal(p.$('cart-empty').hidden, true);
});

test('+ 는 판매 단위만큼 PUT 하고 응답으로 화면을 바꾼다. 최소에서는 −가 꺼져 있고 1000에서는 +가 꺼져 있다', async () => {
  const s = shop({ cart: { P001: 2, P002: 1000 } });
  const p = boot(s.kj);
  await flush();
  assert.equal(act(lines(p)[0], 'dec').disabled, true);
  assert.equal(act(lines(p)[0], 'inc').disabled, false);
  assert.equal(act(lines(p)[1], 'inc').disabled, true);
  assert.equal(act(lines(p)[1], 'dec').disabled, false);
  await press(act(lines(p)[0], 'inc'));
  assert.deepEqual(puts(s.calls).map(c => [c.path, c.body]), [['/api/shop/cart/P001', { qtyMa: 2.5 }]]);
  assert.ok(textOf(lines(p)[0]).includes('2.5마'));
  assert.ok(textOf(lines(p)[0]).includes('12,500원'));
  assert.equal(act(lines(p)[0], 'dec').disabled, false);
  await press(act(lines(p)[0], 'dec'));
  assert.deepEqual(puts(s.calls).map(c => c.body.qtyMa), [2.5, 2]);
});

test('요청 중에는 모든 단추가 꺼지고, 끝나면 켜진다. 겹쳐 누르면 한 번만 보낸다', async () => {
  const s = shop({ cart: { P001: 4 } });
  const p = boot(s.kj);
  await flush();
  const realApi = s.kj.api;
  let release: any;
  s.kj.api = (path: string, body?: any, method?: string) => method === 'PUT' ? new Promise(r => { release = () => r(realApi(path, body, method)); }) : realApi(path, body, method);
  const inc = act(lines(p)[0], 'inc');
  inc.listeners.click[0]({});
  inc.listeners.click[0]({});
  await flush();
  for (const a of ['inc', 'dec', 'remove']) assert.equal(act(lines(p)[0], a).disabled, true, a);
  assert.equal(p.$('cart-pay').disabled, true);
  release();
  await flush();
  assert.equal(act(lines(p)[0], 'inc').disabled, false);
  assert.equal(s.cart.get('P001'), 4.5, '한 번만 늘어난다');
});

test('수량 변경이 실패하면 서버 문구를 보이고 장바구니를 다시 읽는다', async () => {
  const s = shop({ cart: { P001: 2 }, fail: c => c.method === 'PUT' ? { status: 409, message: '품절이에요' } : null });
  const p = boot(s.kj);
  await flush();
  const before = s.calls.filter(c => c.method === 'GET').length;
  await press(act(lines(p)[0], 'inc'));
  assert.equal(p.$('cart-alert').textContent, '품절이에요');
  assert.equal(p.$('cart-alert').attrs['aria-live'], 'polite');
  assert.equal(s.calls.filter(c => c.method === 'GET').length, before + 1);
  assert.equal(act(lines(p)[0], 'inc').disabled, false);
});

test('문제 줄: 문제 글자를 보이고, 숨김·품절은 수량 단추가 꺼지며 빼기는 켜져 있고, 수량 문제는 조절할 수 있다. 결제 불가', async () => {
  const s = shop({ cart: { P001: 2, P009: 1, P010: 1 } });
  const p = boot(s.kj);
  await flush();
  const [a, hidden, out] = lines(p);
  assert.ok(textOf(hidden).includes('지금은 살 수 없어요'));
  assert.ok(textOf(out).includes('품절이에요'));
  assert.ok(!textOf(a).includes('살 수 없어요'));
  for (const l of [hidden, out]) {
    assert.equal(act(l, 'inc').disabled, true);
    assert.equal(act(l, 'dec').disabled, true);
    assert.equal(act(l, 'remove').disabled, false);
    assert.equal(findAll(l, e => e.attrs.role === 'alert').length, 0, '줄마다 role=alert를 쓰지 않는다');
  }
  assert.equal(p.$('cart-total').textContent, '10,000원', '문제 줄은 합계에서 빠진 서버 값');
  assert.equal(p.$('cart-pay').disabled, true);

  const o: any = { cart: { P001: 2.3 } };
  const s2 = shop(o);
  o.problems = { P001: '0.5마 단위로 살 수 있어요' };
  const p2 = boot(s2.kj);
  await flush();
  assert.ok(textOf(lines(p2)[0]).includes('0.5마 단위로 살 수 있어요'));
  assert.equal(act(lines(p2)[0], 'inc').disabled, false, '수량 문제는 고칠 수 있어야 한다');
  assert.equal(act(lines(p2)[0], 'dec').disabled, false);
  await press(act(lines(p2)[0], 'inc'));
  await press(act(lines(p2)[0], 'dec'));
  assert.deepEqual(puts(s2.calls).map(c => c.body), [{ qtyMa: 2.5 }, { qtyMa: 2 }], '2.3 → 2.5(위 칸) → 2(아래 칸)');
  const o3: any = { cart: { P001: 2.3 } };
  const s3 = shop(o3);
  const p3 = boot(s3.kj);
  await flush();
  await press(act(lines(p3)[0], 'dec'));
  assert.deepEqual(puts(s3.calls).map(c => c.body), [{ qtyMa: 2 }], '2.3 에서 − 는 아래 칸 2');
});

test('빼기: DELETE 하고 응답으로 바꾼다', async () => {
  const s = shop({ cart: { P001: 2, P002: 1 } });
  const p = boot(s.kj);
  await flush();
  await press(act(lines(p)[0], 'remove'));
  assert.ok(s.calls.some(c => c.method === 'DELETE' && c.path === '/api/shop/cart/P001'));
  assert.equal(lines(p).length, 1);
  assert.equal(p.$('cart-total').textContent, '3,000원');
  await press(act(lines(p)[0], 'remove'));
  assert.equal(p.$('cart-empty').hidden, false);
});

test('결제하기: 처음부터 연결돼 있어 담을 수 있는 장바구니에서 켜지고, hooks.onPay를 바꿔 끼우면 그것을 부른다', async () => {
  const s = shop({ cart: { P001: 2 } });
  const p = boot(s.kj);
  await flush();
  assert.equal(p.$('cart-pay').disabled, false);
  assert.equal(typeof p.win.KJCart.hooks.onPay, 'function');
  let got: any = null;
  p.win.KJCart.hooks.onPay = (view: any) => { got = view; };
  await press(act(lines(p)[0], 'inc'));
  p.$('cart-pay').listeners.click[0]({});
  assert.equal(got.total, 12500);
  assert.equal(p.win.KJCart.getView().total, 12500);
  p.win.KJCart.hooks.onPay = null;
  await press(act(lines(p)[0], 'inc'));
  assert.equal(p.$('cart-pay').disabled, true, '연결이 없으면 꺼진다');
});

test('?add=: 장바구니에 없으면 최소 판매 단위만큼 담고 주소에서 add를 지운다', async () => {
  const s = shop();
  const p = boot(s.kj, '?add=P002&x=1', '#likes');
  await flush();
  assert.deepEqual(puts(s.calls).map(c => [c.path, c.body]), [['/api/shop/cart/P002', { qtyMa: 1 }]]);
  assert.deepEqual(plain(s.reads.filter(r => r.table === 'products')[0].ids), ['P002']);
  assert.deepEqual(p.replaced, ['/cart/?x=1#likes']);
  assert.ok(textOf(lines(p)[0]).includes('새틴 아이보리'));
  const s1 = shop();
  const p1 = boot(s1.kj, '?add=P001');
  await flush();
  assert.equal(puts(s1.calls)[0].body.qtyMa, 2, '최소 판매 단위(2마)');
  assert.deepEqual(p1.replaced, ['/cart/']);
});

test('?add=: 이미 담겨 있으면 수량을 건드리지 않고 주소만 지운다', async () => {
  const s = shop({ cart: { P001: 5 } });
  const p = boot(s.kj, '?add=P001');
  await flush();
  assert.equal(puts(s.calls).length, 0);
  assert.equal(s.cart.get('P001'), 5);
  assert.deepEqual(p.replaced, ['/cart/']);
});

test('?add=: 올바르지 않은 번호는 무시하고 안내한다 (서버도 상품도 부르지 않는다)', async () => {
  const s = shop();
  const p = boot(s.kj, '?add=..%2Fetc');
  await flush();
  assert.equal(puts(s.calls).length, 0);
  assert.equal(ownReads(s).length, 0);
  assert.equal(p.$('cart-alert').textContent, '상품 주소가 올바르지 않아요');
  assert.deepEqual(p.replaced, ['/cart/']);
});

test('?add=: 서버가 409면 그 문구를 보이고 다시 담지 않는다', async () => {
  const s = shop({ fail: c => c.method === 'PUT' ? { status: 409, message: '품절이에요' } : null });
  const p = boot(s.kj, '?add=P010');
  await flush();
  assert.equal(p.$('cart-alert').textContent, '품절이에요');
  assert.equal(puts(s.calls).length, 1);
  assert.deepEqual(p.replaced, ['/cart/']);
});

test('?add=: 보이지 않는 상품(숨김·없음)은 담지 않고 안내한다', async () => {
  const s = shop();
  const p = boot(s.kj, '?add=P009');
  await flush();
  assert.equal(puts(s.calls).length, 0);
  assert.equal(p.$('cart-alert').textContent, '지금은 살 수 없어요');
});

test('상인 계정: 안내와 상인 화면 링크만 보이고 탭은 숨긴다 (역할로도, 403으로도)', async () => {
  const s = shop({ role: 'merchant' });
  const p = boot(s.kj, '?add=P002');
  await flush();
  assert.equal(p.$('merchant-msg').textContent, '손님 계정으로 이용해 주세요');
  assert.equal(p.$('merchant-note').hidden, false);
  assert.equal(p.$('tabs').hidden, true);
  assert.equal(p.$('panel-cart').hidden, true);
  assert.equal(p.$('panel-likes').hidden, true);
  assert.equal(p.$('panel-orders').hidden, true);
  assert.equal(p.$('panel-works').hidden, true);
  assert.equal(puts(s.calls).length, 0);

  // 역할을 customer 로 알려 줬는데 서버가 403 이면 똑같이 처리한다
  const s2 = shop({ fail: () => ({ status: 403, message: '손님 계정으로 이용해 주세요' }) });
  const p2 = boot(s2.kj);
  await flush();
  assert.equal(p2.$('merchant-note').hidden, false);
  assert.equal(p2.$('tabs').hidden, true);
});

// ── 찜 탭 ──────────────────────────────────────────────────

test('탭: role 과 aria-selected, #likes 로 찜 탭이 열린다', async () => {
  const s = shop();
  const p = boot(s.kj);
  await flush();
  assert.equal(p.$('tab-cart').attrs.role, 'tab');
  assert.equal(p.$('tab-likes').attrs.role, 'tab');
  assert.equal(p.$('panel-cart').attrs.role, 'tabpanel');
  assert.equal(p.$('panel-likes').attrs.role, 'tabpanel');
  assert.equal(p.$('tab-cart').attrs['aria-selected'], 'true');
  assert.equal(p.$('panel-likes').hidden, true);
  await press(p.$('tab-likes'));
  assert.equal(p.$('tab-likes').attrs['aria-selected'], 'true');
  assert.equal(p.$('tab-cart').attrs['aria-selected'], 'false');
  assert.equal(p.$('panel-likes').hidden, false);
  assert.equal(p.$('panel-cart').hidden, true);
  assert.deepEqual(p.replaced, ['/cart/#likes']);
  await press(p.$('tab-cart'));
  assert.equal(p.$('panel-cart').hidden, false);
  assert.deepEqual(p.replaced.at(-1), '/cart/');

  const q = boot(shop().kj, '', '#likes');
  await flush();
  assert.equal(q.$('tab-likes').attrs['aria-selected'], 'true');
  assert.equal(q.$('panel-likes').hidden, false);
});

// ── 작품 하트·댓글 탭 (2026-12-16 사용자 요청) ─────────────────

const DEMO_WORKS = ['w01', 'w02', 'w03', 'w04', 'w05'].map(id => ({ id, title: '작품 ' + id, author: '만든이', photo: 'images/' + id + '.jpg' }));
const said = (at: string, body: string, more = {}) => ({ id: body, at, body, mine: true, ...more });
const TALK = {
  w01: { liked: true, comments: [] },
  w02: { liked: false, comments: [said('2026-12-16T01:00:00Z', '먼저'), said('2026-12-16T09:00:00Z', '다른 손님 글', { mine: false })] },
  w03: { liked: true, comments: [said('2026-12-16T02:00:00Z', '처음'), said('2026-12-16T03:00:00Z', '나중')] },
  w04: { liked: false, comments: [said('2026-12-16T08:00:00Z', '관리자가 지울 수 있는 글', { other: true })] },
};
function withWorks(s: any, talk: any) {
  const api = s.kj.api;
  s.kj.api = async (path: string, ...rest: any[]) => {
    if (path !== '/api/hit?view=works') return api(path, ...rest);
    if (talk instanceof Error) throw talk;
    return { works: talk };
  };
  return { fetch: async (u: string) => ({ ok: u === '/data/works.json', json: async () => ({ works: DEMO_WORKS }) }) };
}

test('작품 하트·댓글: 내 것만, 댓글을 최근에 단 작품부터 보인다', async () => {
  const s = shop();
  const p = boot(s.kj, '', '#works', withWorks(s, TALK));
  await flush();
  assert.equal(p.$('panel-works').hidden, false);
  assert.equal(p.$('tab-works').attrs['aria-selected'], 'true');
  assert.equal(p.$('n-works').textContent, '3');
  const cards = findAll(p.$('works-list'), e => e.className === 'w-card');
  assert.deepEqual(cards.map(c => c.attrs['data-work']), ['w03', 'w02', 'w01']);
  assert.match(textOf(cards[0]), /하트 누름.*내 댓글 2개.*처음.*나중/);
  assert.doesNotMatch(textOf(p.$('works-list')), /다른 손님 글|관리자가 지울/);
  assert.equal(findAll(cards[0], e => e.tagName === 'A')[0].attrs.href, '/#work-w03');
  assert.equal(p.$('works-empty').hidden, true);
});

test('작품 하트·댓글: 남긴 것이 없으면 안내, 못 읽으면 이 탭에서만 알린다', async () => {
  const s = shop();
  const p = boot(s.kj, '', '#works', withWorks(s, {}));
  await flush();
  assert.equal(p.$('works-empty').hidden, false);
  assert.equal(p.$('n-works').textContent, '');

  const s2 = shop(), more = withWorks(s2, new Error('지금은 하트·댓글을 읽지 못해요'));
  const q = boot(s2.kj, '', '', more);
  await flush();
  assert.equal(q.$('cart-alert').textContent, ''); // 장바구니를 보는 중에는 조용히
  await press(q.$('tab-works'));
  assert.equal(q.$('cart-alert').textContent, '지금은 하트·댓글을 읽지 못해요');
  assert.equal(q.$('works-empty').hidden, true); // 못 읽은 것을 '없어요'로 말하지 않는다
});

test('찜 목록: 보이는 상품은 정보와 담기/빼기, 숨긴 상품은 흐리게 + 찜 빼기만', async () => {
  const s = shop({ likes: ['P009', 'P002', 'P001'], cart: { P002: 1 } });
  const p = boot(s.kj, '', '#likes');
  await flush();
  const read = s.reads.find(r => r.table === 'products')!;
  assert.deepEqual(plain([...read.ids]).sort(), ['P001', 'P002', 'P009']);
  const items = findAll(p.$('likes-list'), e => e.tagName === 'LI');
  assert.equal(items.length, 3, '서버가 준 순서(최근 찜 먼저) 그대로');
  const [hidden, inCart, fresh] = items;
  assert.ok(textOf(hidden).includes('지금은 살 수 없어요'));
  assert.ok(/dim/.test(hidden.className));
  assert.equal(act(hidden, 'add-cart'), undefined);
  assert.ok(act(hidden, 'unlike'));
  assert.equal(textOf(act(hidden, 'unlike')), '찜 빼기');
  assert.ok(textOf(inCart).includes('이미 담겨 있어요'));
  assert.equal(act(inCart, 'add-cart'), undefined);
  assert.ok(textOf(fresh).includes('리넨 내추럴') && textOf(fresh).includes('한결원단') && textOf(fresh).includes('5,000원'));
  assert.equal(textOf(act(fresh, 'add-cart')), '장바구니에 담기');
});

test('찜에서 담기: 최소 판매 단위로 PUT 하고 응답으로 장바구니·찜 탭이 같이 바뀐다', async () => {
  const s = shop({ likes: ['P001'] });
  const p = boot(s.kj, '', '#likes');
  await flush();
  await press(act(p.$('likes-list'), 'add-cart', 'P001'));
  assert.deepEqual(puts(s.calls).map(c => [c.path, c.body]), [['/api/shop/cart/P001', { qtyMa: 2 }]]);
  assert.ok(textOf(p.$('likes-list')).includes('이미 담겨 있어요'));
  assert.equal(lines(p).length, 1);
});

test('찜 빼기: DELETE 하고 목록에서 사라진다. 비면 안내', async () => {
  const s = shop({ likes: ['P001', 'P009'] });
  const p = boot(s.kj, '', '#likes');
  await flush();
  await press(act(p.$('likes-list'), 'unlike', 'P009'));
  assert.ok(s.calls.some(c => c.method === 'DELETE' && c.path === '/api/shop/likes/P009'));
  assert.equal(findAll(p.$('likes-list'), e => e.tagName === 'LI').length, 1);
  await press(act(p.$('likes-list'), 'unlike', 'P001'));
  assert.equal(p.$('likes-empty').textContent, '찜한 상품이 없어요');
  assert.equal(p.$('likes-empty').hidden, false);
});

test('찜이 하나도 없으면 상품을 읽지 않고 안내만 보인다', async () => {
  const s = shop();
  const p = boot(s.kj, '', '#likes');
  await flush();
  assert.equal(ownReads(s).length, 0);
  assert.equal(p.$('likes-empty').hidden, false);
});

test('찜 목록의 품절 상품은 담기 단추 대신 품절 글자', async () => {
  const s = shop({ likes: ['P010'] });
  const p = boot(s.kj, '', '#likes');
  await flush();
  assert.equal(act(p.$('likes-list'), 'add-cart'), undefined);
  assert.ok(textOf(p.$('likes-list')).includes('품절이에요'));
});

test('찜 담기가 실패하면 서버 문구를 보인다', async () => {
  const s = shop({ likes: ['P002'], fail: c => c.method === 'PUT' ? { status: 409, message: '품절이에요' } : null });
  const p = boot(s.kj, '', '#likes');
  await flush();
  await press(act(p.$('likes-list'), 'add-cart', 'P002'));
  assert.equal(p.$('cart-alert').textContent, '품절이에요');
});

test('화면 코드는 innerHTML 등 마크업 해석을 쓰지 않는다 (cart/*.js 모두)', () => {
  const dir = new URL('cart/', webDir);
  const files = readdirSync(dir).filter(f => f.endsWith('.js'));
  assert.ok(files.length >= 1, 'cart/*.js를 찾았다');
  for (const f of files) {
    assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(readFileSync(new URL(f, dir), 'utf8')), f);
  }
});

// ── 결제 (Task 16) ─────────────────────────────────────────

function tossStub(p: any, o: { fail?: Error; hold?: Promise<void> } = {}) {
  const calls: { key: unknown; customer: unknown; req: any }[] = [];
  p.win.TossPayments = (key: unknown) => ({
    payment: (customer: unknown) => ({
      requestPayment: async (req: unknown) => {
        calls.push({ key, customer, req: plain(req) });
        if (o.hold) await o.hold;
        if (o.fail) throw o.fail;
      },
    }),
  });
  return calls;
}
const posts = (calls: Call[]) => calls.filter(c => c.method === 'POST').map(c => ({ path: c.path, body: plain(c.body) }));

test('cartOrderName: 한 줄이면 이름만, 여러 줄이면 "<첫 상품 이름> 외 N건", 100자를 넘지 않는다', () => {
  const ctx = vm.createContext({ window: {}, document: fakeDom().document, location: {} });
  vm.runInContext(KJPAY, ctx);
  const { cartOrderName } = (ctx as any).window.KJToss;
  assert.equal(cartOrderName([{ productName: '리넨  내추럴 ' }]), '리넨 내추럴');
  assert.equal(cartOrderName([{ productName: '리넨' }, { productName: '면' }, { productName: '실크' }]), '리넨 외 2건');
  const long = cartOrderName([{ productName: '가'.repeat(150) }, { productName: '면' }]);
  assert.equal(Array.from(long).length, 100);
  assert.ok(long.endsWith('… 외 1건'), long);
  assert.equal(Array.from(cartOrderName([{ productName: '가'.repeat(150) }])).length, 100);
  assert.equal(cartOrderName([{ productName: '' }]), '원단');
  assert.equal(cartOrderName([]), '원단');
});

test('결제하기: 서버에 주문을 만들고, 서버 주문의 금액·번호와 "<첫 상품> 외 N건"으로 토스 결제창을 연다', async () => {
  const s = shop({ cart: { P001: 2, P002: 1 }, order: () => ({ id: 'OSRV23456789', source: 'cart', status: 'pending_payment', totalAmount: 12345, items: [{ productName: '리넨 내추럴' }, { productName: '새틴 아이보리' }] }) });
  const p = boot(s.kj);
  await flush();
  p.win.KJ_CONFIG = { tossClientKey: 'test_ck_abc' };
  const toss = tossStub(p);
  await press(p.$('cart-pay'));
  assert.deepEqual(posts(s.calls), [{ path: '/api/shop/orders', body: {} }]);
  assert.equal(toss.length, 1);
  assert.equal(toss[0].key, 'test_ck_abc');
  assert.deepEqual(plain(toss[0].customer), { customerKey: 'u1' });
  assert.deepEqual(toss[0].req, {
    method: 'CARD', amount: { currency: 'KRW', value: 12345 }, orderId: 'OSRV23456789', orderName: '리넨 내추럴 외 1건',
    successUrl: 'https://shop.test/pay/success.html', failUrl: 'https://shop.test/pay/fail.html',
  });
  assert.equal(p.$('cart-alert').textContent, '');
  assert.equal(s.cart.size, 2, '장바구니는 결제가 끝나야(서버) 빈다');
});

test('결제하기: SDK를 처음 누를 때 한 번만 불러온다', async () => {
  const s = shop({ cart: { P001: 2 } });
  const p = boot(s.kj);
  await flush();
  p.win.KJ_CONFIG = { tossClientKey: 'test_ck_abc' };
  p.$('cart-pay').listeners.click[0]({});
  await flush();
  const tags = (p.document as any).body.children.filter((c: any) => c.tagName === 'SCRIPT');
  assert.equal(tags.length, 1);
  assert.equal(tags[0].src, 'https://js.tosspayments.com/v2/standard');
  const toss = tossStub(p);
  tags[0].listeners.load[0]();
  await flush();
  assert.equal(toss.length, 1);
  assert.equal(toss[0].req.orderName, '리넨 내추럴');
  await press(p.$('cart-pay'));
  assert.equal(toss.length, 2);
  assert.equal((p.document as any).body.children.filter((c: any) => c.tagName === 'SCRIPT').length, 1);
});

test('결제하기: 요청 중에는 결제하기와 줄 단추가 꺼지고, 겹쳐 눌러도 주문은 한 번만 만든다', async () => {
  const s = shop({ cart: { P001: 2 } });
  const p = boot(s.kj);
  await flush();
  p.win.KJ_CONFIG = { tossClientKey: 'test_ck_abc' };
  let release!: () => void;
  const toss = tossStub(p, { hold: new Promise<void>(r => { release = r; }) });
  p.$('cart-pay').listeners.click[0]({});
  p.$('cart-pay').listeners.click[0]({});
  await flush();
  assert.equal(p.$('cart-pay').disabled, true);
  assert.equal(act(lines(p)[0], 'remove').disabled, true);
  p.$('cart-pay').listeners.click[0]({});
  await flush();
  assert.equal(posts(s.calls).length, 1);
  assert.equal(toss.length, 1);
  release();
  await flush();
  assert.equal(p.$('cart-pay').disabled, false);
});

test('결제하기: 409(장바구니를 다시 확인)면 문구를 보이고 장바구니를 다시 읽으며 결제창을 열지 않는다', async () => {
  const o: any = { cart: { P001: 2, P002: 1 }, fail: (c: Call) => (c.method === 'POST' ? { status: 409, message: '장바구니를 다시 확인해 주세요' } : null) };
  const s = shop(o);
  const p = boot(s.kj);
  await flush();
  p.win.KJ_CONFIG = { tossClientKey: 'test_ck_abc' };
  const toss = tossStub(p);
  const before = s.calls.filter(c => c.method === 'GET' && c.path === '/api/shop/cart').length;
  o.problems = { P002: '품절이에요' };   // 그 사이 서버에서 품절이 됐다
  await press(p.$('cart-pay'));
  assert.equal(p.$('cart-alert').textContent, '장바구니를 다시 확인해 주세요');
  assert.equal(s.calls.filter(c => c.method === 'GET' && c.path === '/api/shop/cart').length, before + 1);
  assert.equal(toss.length, 0);
  assert.ok(textOf(lines(p)[1]).includes('품절이에요'), '다시 읽은 장바구니에 문제 줄이 보인다');
  assert.equal(p.$('cart-pay').disabled, true, '문제 줄이 있으면 결제할 수 없다');
});

test('결제하기: 결제창을 닫거나 오류가 나면 그 문구를 보이고 장바구니는 그대로, 단추는 다시 켜진다', async () => {
  const s = shop({ cart: { P001: 2 } });
  const p = boot(s.kj);
  await flush();
  p.win.KJ_CONFIG = { tossClientKey: 'test_ck_abc' };
  tossStub(p, { fail: Object.assign(new Error('사용자가 결제를 취소했어요'), { code: 'USER_CANCEL' }) });
  await press(p.$('cart-pay'));
  assert.equal(p.$('cart-alert').textContent, '사용자가 결제를 취소했어요');
  assert.equal(s.calls.filter(c => c.method === 'DELETE').length, 0);
  assert.equal(s.cart.size, 1);
  assert.equal(lines(p).length, 1);
  assert.equal(p.$('cart-pay').disabled, false);
});

test('결제하기: 결제창을 닫으면 방금 만든 결제 대기 주문을 취소한다 (주문 내역에 "결제를 기다리고 있어요"로 남지 않게)', async () => {
  const s = shop({ cart: { P001: 2 } });
  const p = boot(s.kj);
  await flush();
  p.win.KJ_CONFIG = { tossClientKey: 'test_ck_abc' };
  tossStub(p, { fail: Object.assign(new Error('사용자가 결제를 취소했어요'), { code: 'USER_CANCEL' }) });
  await press(p.$('cart-pay'));
  assert.deepEqual(posts(s.calls), [
    { path: '/api/shop/orders', body: {} },
    { path: '/api/shop/orders/OCART2345678/cancel', body: {} },
  ]);
  assert.equal(p.$('cart-alert').textContent, '사용자가 결제를 취소했어요', '취소 문구는 그대로 보인다');
});

test('결제하기: 주문 취소가 거절돼도(승인이 진행 중) 결제창 문구를 그대로 보이고 단추는 다시 켜진다', async () => {
  const s = shop({ cart: { P001: 2 }, fail: (c: Call) => (/\/cancel$/.test(c.path) ? { status: 409, message: '결제 대기 주문이 아니에요' } : null) });
  const p = boot(s.kj);
  await flush();
  p.win.KJ_CONFIG = { tossClientKey: 'test_ck_abc' };
  tossStub(p, { fail: Object.assign(new Error('사용자가 결제를 취소했어요'), { code: 'USER_CANCEL' }) });
  await press(p.$('cart-pay'));
  assert.equal(p.$('cart-alert').textContent, '사용자가 결제를 취소했어요');
  assert.equal(p.$('cart-pay').disabled, false);
});

test('결제하기: 토스 열쇠가 비었거나 시험 열쇠가 아니면 안내만 하고 주문을 만들지 않는다', async () => {
  for (const [key, msg] of [['', '결제 설정이 필요해요'], ['live_ck_abc', '시험용 결제 열쇠만 쓸 수 있어요']]) {
    const s = shop({ cart: { P001: 2 } });
    const p = boot(s.kj);
    await flush();
    p.win.KJ_CONFIG = { tossClientKey: key };
    const toss = tossStub(p);
    await press(p.$('cart-pay'));
    assert.equal(p.$('cart-alert').textContent, msg, key);
    assert.deepEqual(posts(s.calls), [], key);
    assert.equal(toss.length, 0);
    assert.equal(p.$('cart-pay').disabled, false);
  }
});

test('cart/index.html: "결제는 곧 연결돼요" 안내가 없고, kj-pay.js를 cart.js보다 먼저 불러온다', () => {
  assert.ok(!CART_HTML.includes('결제는 곧 연결돼요'));
  assert.ok(!CART_HTML.includes('cart-pay-hint'));
  const pay = CART_HTML.indexOf('src="/js/kj-pay.js"'), cart = CART_HTML.indexOf('src="/cart/cart.js"'), common = CART_HTML.indexOf('src="/quote/common.js"');
  assert.ok(pay > 0 && common > 0 && common < pay && pay < cart, '순서: common.js → kj-pay.js → cart.js');
  assert.ok(!KJPAY.includes('innerHTML'));
});

// ── 고침 1차 ────────────────────────────────────────────────

test('탭 키보드: 좌우·Home·End 로 옮기고 포커스도 따라가며, 안 쓰는 키는 그대로 둔다', async () => {
  const p = boot(shop().kj);
  await flush();
  const focused: string[] = [];
  for (const n of ['cart', 'likes', 'orders', 'news', 'talk', 'works']) p.$('tab-' + n).focus = () => { focused.push(n); };
  const key = (n: string, k: string) => { let prevented = false; p.$('tab-' + n).listeners.keydown[0]({ key: k, preventDefault() { prevented = true; } }); return prevented; };
  assert.equal(p.$('tab-likes').attrs.tabindex, '-1');
  assert.equal(key('cart', 'ArrowRight'), true);
  assert.equal(p.$('tab-likes').attrs['aria-selected'], 'true');
  assert.equal(p.$('tab-likes').attrs.tabindex, '0');
  assert.equal(p.$('panel-likes').hidden, false);
  assert.deepEqual(focused, ['likes']);
  key('likes', 'ArrowLeft');
  assert.equal(p.$('tab-cart').attrs['aria-selected'], 'true');
  assert.deepEqual(focused, ['likes', 'cart']);
  key('cart', 'End');
  assert.equal(p.$('tab-works').attrs['aria-selected'], 'true');
  key('works', 'Home');
  assert.equal(p.$('tab-cart').attrs['aria-selected'], 'true');
  key('cart', 'ArrowLeft');   // 처음에서 왼쪽은 끝(작품 하트·댓글)으로 돈다
  assert.equal(p.$('tab-works').attrs['aria-selected'], 'true');
  assert.equal(p.$('panel-works').hidden, false);
  key('works', 'ArrowLeft');
  assert.equal(p.$('tab-talk').attrs['aria-selected'], 'true'); // 문의·견본 (2026-12-17)
  assert.equal(p.$('panel-talk').hidden, false);
  key('talk', 'ArrowLeft');
  assert.equal(p.$('tab-news').attrs['aria-selected'], 'true'); // 알림 (2026-12-17)
  assert.equal(p.$('panel-news').hidden, false);
  key('news', 'ArrowLeft');
  assert.equal(p.$('tab-orders').attrs['aria-selected'], 'true');
  assert.equal(p.$('panel-orders').hidden, false);
  key('orders', 'ArrowLeft');
  assert.equal(p.$('tab-likes').attrs['aria-selected'], 'true');
  key('likes', 'ArrowRight');
  assert.equal(p.$('tab-orders').attrs['aria-selected'], 'true');
  key('orders', 'ArrowRight');
  key('news', 'ArrowRight');
  key('talk', 'ArrowRight');
  assert.equal(p.$('tab-works').attrs['aria-selected'], 'true');
  key('works', 'ArrowRight'); // 끝에서 오른쪽은 처음으로 돈다
  assert.equal(p.$('tab-cart').attrs['aria-selected'], 'true');
  assert.equal(key('cart', 'a'), false);
  assert.equal(p.$('tab-cart').attrs['aria-selected'], 'true');
});

test('주소에 들어가는 상품 번호는 encodeURIComponent 를 거친다', async () => {
  const s = shop({ cart: { 'P 1': 2 }, likes: [] });
  ALL.push({ id: 'P 1', storeId: 'S1', name: '공백', sellUnitMa: 1, minMa: 1, pricePerMa: 1000, inStock: true, status: 'visible' });
  try {
    const p = boot(s.kj);
    await flush();
    (s.kj.api as any) = ((orig: any) => async (path: string, b?: any, m?: string) => { s.calls.push({ method: m ?? 'GET', path: 'SEEN ' + path }); return orig(path.replace('P%201', 'P 1'), b, m); })(s.kj.api);
    await press(act(lines(p)[0], 'remove'));
    assert.ok(s.calls.some(c => c.path === 'SEEN /api/shop/cart/P%201'), s.calls.map(c => c.path).join());
  } finally { ALL.pop(); }
});

test('설정이 비어 있으면 탭과 패널도 숨긴다', async () => {
  const s = shop({ ready: false });
  const p = boot(s.kj);
  await flush();
  assert.equal(p.$('tabs').hidden, true);
  assert.equal(p.$('panel-cart').hidden, true);
  assert.equal(p.$('panel-likes').hidden, true);
  assert.equal(p.$('panel-orders').hidden, true);
});

test('장바구니를 못 읽으면 ?add 를 처리하지 않고 주소도 그대로 두며 오류를 보인다', async () => {
  const s = shop({ fail: c => c.method === 'GET' && c.path === '/api/shop/cart' ? { status: 500, message: '잠시 후 다시 시도해 주세요' } : null });
  const p = boot(s.kj, '?add=P002');
  await flush();
  assert.equal(puts(s.calls).length, 0);
  assert.equal(s.reads.length, 0);
  assert.deepEqual(p.replaced, []);
  assert.equal(p.$('cart-alert').textContent, '잠시 후 다시 시도해 주세요');
});

test('?add 를 담다가 네트워크 오류(상태 없음)면 주소에 add 를 남겨 새로고침이 다시 시도한다', async () => {
  const s = shop({ fail: c => null });
  const realApi = s.kj.api;
  s.kj.api = async (path: string, body?: any, method?: string) => {
    if (method === 'PUT') throw new Error('Failed to fetch');
    return realApi(path, body, method);
  };
  const p = boot(s.kj, '?add=P002&x=1');
  await flush();
  assert.equal(p.$('cart-alert').textContent, 'Failed to fetch');
  assert.deepEqual(p.replaced, [], '서버가 답하지 못했으니 add 를 지우지 않는다');
});

test('찜을 못 읽으면 빈 목록과 오류만 보이고, 이미 보이는 오류를 덮어쓰지 않는다', async () => {
  const s = shop({ likes: ['P001'], fail: c => c.path === '/api/shop/likes' ? { status: 500, message: '찜을 못 읽었어요' } : null });
  const p = boot(s.kj, '', '#likes');
  await flush();
  assert.equal(findAll(p.$('likes-list'), e => e.tagName === 'LI').length, 0);
  assert.equal(p.$('cart-alert').textContent, '찜을 못 읽었어요');
  assert.equal(p.$('likes-empty').hidden, true, '읽지 못한 것을 "찜 없음"으로 보이지 않는다');

  const s2 = shop({ likes: ['P001'], fail: c => c.path === '/api/shop/likes' ? { status: 500, message: '찜을 못 읽었어요' } : c.method === 'PUT' ? { status: 409, message: '품절이에요' } : null });
  const p2 = boot(s2.kj, '?add=P010');
  await flush();
  assert.equal(p2.$('cart-alert').textContent, '품절이에요', '먼저 뜬 오류가 남는다');
});

test('결제하기 클릭은 문제 줄이 있으면 아무것도 하지 않는다', async () => {
  const s = shop({ cart: { P001: 2, P010: 1 } });
  const p = boot(s.kj);
  await flush();
  p.$('cart-pay').listeners.click[0]({});
  await flush();
  assert.ok(!s.calls.some(c => c.path === '/api/shop/orders'));
});

test('상인 계정은 상품 읽기도 하지 않는다', async () => {
  const s = shop({ role: 'merchant' });
  boot(s.kj, '?add=P002', '#likes');
  await flush();
  assert.equal(s.reads.length, 0);
});

// ── 주문 내역 탭 ─────────────────────────────────────────────

const item = (id: string, productId: string, prepStatus: string, amount: number, extra: any = {}) =>
  ({ id, orderId: 'O', productId, storeId: 'S1', productName: '', qtyMa: 2, pricePerMa: amount / 2, amount, prepStatus, ...extra });
const cartOrd = (id: string, status: string, createdAt: string, items: any[], extra: any = {}) =>
  ({ id, userId: 'u1', source: 'cart', status, createdAt, totalAmount: items.reduce((s: number, i: any) => s + i.amount, 0), refundedAmount: 0, items, ...extra });

const PAID = cartOrd('OPAID0000001', 'paid', '2026-12-14T03:00:00.000Z', [
  item('I1', 'P001', 'preparing', 10000, { productName: '리넨 내추럴', qtyMa: 2 }),
  item('I2', 'P002', 'cancelled', 3000, { productName: '', qtyMa: 1 }),
], { refundedAmount: 3000 });
const NEVER_PAID = cartOrd('ONEVER000001', 'cancelled', '2026-12-15T03:00:00.000Z', [item('I3', 'P001', 'pending', 10000)]);
const ALL_REFUNDED = cartOrd('OREFUND00001', 'cancelled', '2026-12-13T03:00:00.000Z', [item('I4', 'P001', 'cancelled', 10000, { productName: '리넨 내추럴' })], { refundedAmount: 10000 });
const READY = cartOrd('OREADY000001', 'paid', '2026-12-12T03:00:00.000Z', [item('I5', 'P009', 'ready', 4000)]);
const QUOTE = { ...cartOrd('OQUOTE000001', 'paid', '2026-12-16T03:00:00.000Z', [item('I6', 'P001', 'preparing', 10000)]), source: 'quote' };
const PEND_OLD = cartOrd('OPENDOLD0001', 'pending_payment', '2026-12-15T01:00:00.000Z', [item('I7', 'P001', 'pending', 10000)]);
const PEND_NEW = cartOrd('OPENDNEW0001', 'pending_payment', '2026-12-15T05:00:00.000Z', [item('I8', 'P002', 'pending', 3000, { productName: '새틴 아이보리' })]);
const dateKo = (iso: string) => new Date(iso).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' });

test('orderHistory: 장바구니·견적 주문 모두, 결제 안 된 취소는 빼고, 장바구니의 결제 대기는 가장 새것 하나만, 새것이 위', () => {
  const { orderHistory } = lib();
  const out = plain(orderHistory([READY, PAID, NEVER_PAID, ALL_REFUNDED, QUOTE, PEND_OLD, PEND_NEW], { P002: '새틴 아이보리' }));
  assert.deepEqual(out.map((o: any) => o.id), ['OQUOTE000001', 'OPENDNEW0001', 'OPAID0000001', 'OREFUND00001', 'OREADY000001']);
  const [quote, pend, paid, refunded, ready] = out;
  assert.deepEqual([quote.quote, pend.quote], [true, false], '견적으로 결제한 주문도 보인다 (2026-12-15 점검)');
  assert.equal(pend.pending, true);
  assert.equal(pend.statusText, '결제를 기다리고 있어요');
  assert.equal(paid.pending, false);
  assert.deepEqual([paid.total, paid.refunded], [13000, 3000]);
  assert.deepEqual(paid.lines, [
    { name: '리넨 내추럴', qtyMa: 2, amount: 10000, statusText: '준비 중' },
    { name: '새틴 아이보리', qtyMa: 1, amount: 3000, statusText: '품절로 취소되어 환불됐어요' },
  ]);
  assert.equal(refunded.refunded, 10000);
  assert.equal(ready.lines[0].statusText, '준비 완료');
  assert.equal(ready.lines[0].name, 'P009', '저장된 이름도 읽은 이름도 없으면 상품 번호');
  assert.equal(paid.dateText, dateKo(PAID.createdAt));
  assert.deepEqual(plain(orderHistory([], {})), []);
  assert.deepEqual(plain(orderHistory(null, {})), []);
});

test('orderHistory: 결제를 기다리는 견적 주문은 모두 보이고, 어디서 결제하는지 알려 준다', () => {
  const { orderHistory } = lib();
  const Q1 = { ...PEND_OLD, id: 'OQPEND000001', source: 'quote' }, Q2 = { ...PEND_OLD, id: 'OQPEND000002', source: 'quote' };
  const out = plain(orderHistory([Q1, Q2, PEND_NEW], {}));
  assert.deepEqual(out.map((o: any) => o.id).sort(), ['OPENDNEW0001', 'OQPEND000001', 'OQPEND000002']);
  assert.match(out.find((o: any) => o.id === 'OQPEND000001').statusText, /견적 도우미/);
});

test('orderHistory: 결제 전 줄(pending)만 있어도 환불 금액이 있는 취소 주문(늦게 승인돼 전액 취소됨)은 보인다', () => {
  const { orderHistory } = lib();
  const LATE_REFUNDED = cartOrd('OLATE0000001', 'cancelled', '2026-12-14T05:00:00.000Z', [item('I9', 'P001', 'pending', 10000, { productName: '리넨 내추럴' })], { refundedAmount: 10000 });
  const out = plain(orderHistory([NEVER_PAID, LATE_REFUNDED], {}));
  assert.deepEqual(out.map((o: any) => o.id), ['OLATE0000001'], '결제 안 된 취소는 여전히 빠진다');
  assert.deepEqual([out[0].pending, out[0].total, out[0].refunded], [false, 10000, 10000]);
});

const ordersTab = async (o: any = {}) => {
  const s = shop({ cart: { P001: 2 }, ...o });
  const p = boot(s.kj, '', '#orders');
  await flush();
  return { s, p, cards: () => findAll(p.$('orders-list'), e => e.tagName === 'LI' && !!e.attrs['data-order']) };
};

test('주문 내역 탭: #orders 로 열리고, 결제된 두 줄 주문은 날짜·합계·환불 금액과 줄마다 이름·마·금액·상태를 보인다', async () => {
  const { s, p, cards } = await ordersTab({ orders: [PAID, NEVER_PAID] });
  assert.equal(p.$('tab-orders').attrs['aria-selected'], 'true');
  assert.equal(p.$('panel-orders').hidden, false);
  assert.equal(p.$('panel-cart').hidden, true);
  assert.equal(p.$('tab-orders').attrs.role, 'tab');
  assert.equal(p.$('panel-orders').attrs.role, 'tabpanel');
  assert.ok(s.calls.some(c => c.method === 'GET' && c.path === '/api/shop/orders'));
  assert.equal(cards().length, 1, '결제 안 된 취소 주문은 보이지 않는다');
  const t = textOf(cards()[0]);
  for (const want of ['13,000원', '환불 3,000원', '리넨 내추럴', '2마', '10,000원', '준비 중', '3,000원', '품절로 취소되어 환불됐어요', dateKo(PAID.createdAt)]) {
    assert.ok(t.includes(want), want + ' / ' + t);
  }
  // 저장된 이름이 없는 P002 는 상품 읽기로 이름을 채운다
  assert.ok(t.includes('새틴 아이보리'), t);
  assert.equal(p.$('orders-empty').hidden, true);
  assert.equal(findAll(cards()[0], e => e.tagName === 'BUTTON').length, 0, '결제된 주문에는 취소 단추가 없다');
});

test('주문 내역 탭: 보일 주문이 없으면 "주문 내역이 없어요"', async () => {
  const { p, cards } = await ordersTab({ orders: [NEVER_PAID] });
  assert.equal(cards().length, 0);
  assert.equal(p.$('orders-empty').hidden, false);
  assert.equal(p.$('orders-empty').textContent, '주문 내역이 없어요');
});

test('주문 내역 탭: 결제 대기 주문은 가장 새것만 "결제를 기다리고 있어요"와 주문 취소 단추. 묻고 나서 취소하고 다시 읽는다', async () => {
  const { s, p, cards } = await ordersTab({ orders: [PEND_OLD, PEND_NEW, PAID] });
  assert.deepEqual(cards().map(c => c.attrs['data-order']), ['OPENDNEW0001', 'OPAID0000001']);
  assert.ok(textOf(cards()[0]).includes('결제를 기다리고 있어요'));
  const cancel = act(cards()[0], 'cancel-order', 'OPENDNEW0001');
  assert.equal(textOf(cancel), '주문 취소');
  const asked: string[] = [];
  p.win.confirm = (q: string) => { asked.push(q); return false; };
  await press(cancel);
  assert.equal(asked.length, 1);
  assert.ok(!s.calls.some(c => c.path.endsWith('/cancel')), '"아니요"면 아무것도 보내지 않는다');
  p.win.confirm = () => true;
  const before = s.calls.filter(c => c.method === 'GET' && c.path === '/api/shop/orders').length;
  await press(act(cards()[0], 'cancel-order', 'OPENDNEW0001'));
  assert.ok(s.calls.some(c => c.method === 'POST' && c.path === '/api/shop/orders/OPENDNEW0001/cancel'));
  assert.equal(s.calls.filter(c => c.method === 'GET' && c.path === '/api/shop/orders').length, before + 1, '취소 뒤 다시 읽는다');
  assert.deepEqual(cards().map(c => c.attrs['data-order']), ['OPENDOLD0001', 'OPAID0000001']);
});

test('주문 내역 탭: 취소가 거절되면 서버 문구를 보이고 다시 읽는다', async () => {
  const { s, p } = await ordersTab({ orders: [PEND_NEW], fail: (c: Call) => c.path.endsWith('/cancel') ? { status: 409, message: '결제 대기 중인 주문이 아니에요' } : null });
  p.win.confirm = () => true;
  const n = s.calls.length;
  await press(act(p.$('orders-list'), 'cancel-order', 'OPENDNEW0001'));
  assert.equal(p.$('cart-alert').textContent, '결제 대기 중인 주문이 아니에요');
  assert.ok(s.calls.slice(n).some(c => c.method === 'GET' && c.path === '/api/shop/orders'));
});

test('주문 내역 탭: 탭을 열 때마다 다시 읽고, 장바구니 탭만 열면 주문을 읽지 않는다', async () => {
  const s = shop({ orders: [PAID] });
  const p = boot(s.kj);
  await flush();
  const reads = () => s.calls.filter(c => c.method === 'GET' && c.path === '/api/shop/orders').length;
  assert.equal(reads(), 0);
  await press(p.$('tab-orders'));
  assert.equal(reads(), 1);
  assert.equal(p.replaced.at(-1), '/cart/#orders');
  await press(p.$('tab-cart'));
  await press(p.$('tab-orders'));
  assert.equal(reads(), 2);
});

test('cart/index.html: 주문 내역 탭과 패널이 있다', () => {
  assert.ok(CART_HTML.includes('id="tab-orders"') && CART_HTML.includes('id="panel-orders"'));
  assert.ok(CART_HTML.includes('id="orders-list"') && CART_HTML.includes('id="orders-empty"'));
});

// ── 새 디자인과 디자이너 권 (2026-12-15 사용자 요청) ─────────────────

test('디자이너 권: 탭과 담은 개수에 맞는 말을 하고, 아직 못 읽었으면 개수를 말하지 않는다', () => {
  const { kwonSay } = lib();
  assert.match(kwonSay('cart', 0), /아직/);
  assert.match(kwonSay('cart', 2), /2가지/);
  assert.match(kwonSay('likes', 3), /3가지/);
  assert.match(kwonSay('orders', 1), /1건/);
  for (const t of ['cart', 'likes', 'orders']) assert.ok(kwonSay(t, null).length > 5 && !/null|\d/.test(kwonSay(t, null)), t);
});

test('탭을 바꾸면 큰 제목과 권의 말이 바뀌고, 탭에 개수가 나온다', async () => {
  const s = shop({ cart: { P001: 2, P002: 3 }, likes: ['P001'], orders: [PAID] });
  const p = boot(s.kj);
  await flush();
  assert.equal(p.$('page-title').textContent, '장바구니');
  assert.equal(p.$('n-cart').textContent, '2');
  assert.equal(p.$('n-likes').textContent, '1');
  assert.match(p.$('kwon-say').textContent, /2가지/);
  assert.equal(p.$('cart-count').textContent, '2가지');
  await press(p.$('tab-likes'));
  assert.equal(p.$('page-title').textContent, '찜한 원단');
  await press(p.$('tab-orders'));
  assert.equal(p.$('page-title').textContent, '주문 내역');
  assert.equal(p.$('n-orders').textContent, '1');
});

test('상인 계정에는 권의 말을 보이지 않는다', async () => {
  const p = boot(shop({ role: 'merchant' }).kj);
  await flush();
  assert.equal(p.$('kwon').hidden, true);
});

test('주문 내역: 원단 500개(QL-)의 주문 줄에는 원단 사진과 원단 화면 링크가 있고, 다른 상품에는 빈 블록', async () => {
  const ql = cartOrd('OQL000000001', 'paid', '2026-12-14T03:00:00.000Z', [item('I1', 'QL-060549', 'ready', 20600, { productName: '화이트 면 시어서커' }), item('I2', 'P001', 'ready', 10000, { productName: '리넨' })]);
  const { cards } = await ordersTab({ orders: [ql] });
  const card = cards()[0];
  assert.deepEqual(findAll(card, e => e.tagName === 'IMG').map(e => e.attrs.src), ['/images/fabrics/QL-060549.jpg']);
  assert.deepEqual(findAll(card, e => e.tagName === 'A').map(e => e.attrs.href), ['/#fabric-QL-060549', '/?page=works&make=QL-060549']); // 준비가 끝난 원단만 작품 올리기
  assert.equal(findAll(card, e => /thumb-empty/.test(e.className)).length, 1);
});

// ── 고른 색 (js/kj-colors.js) ──────────────────────────────

const COLORS = read('js/kj-colors.js');
function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, String(v)); }, removeItem: (k: string) => { m.delete(k); } };
}
function colorBook(localStorage: any = memoryStorage()) {
  const ctx = vm.createContext({ window: {}, localStorage });
  vm.runInContext(COLORS, ctx);
  return (ctx as any).window.KJColors;
}

test('고른 색: 손님마다 따로 기억하고, 장바구니에 없는 원단의 색은 잊는다', () => {
  const b = colorBook();
  b.set('u1', 'P001', '네이비'); b.set('u1', 'P002', '레드'); b.set('u2', 'P001', '그린');
  assert.equal(b.get('u1', 'P001'), '네이비');
  assert.equal(b.get('u2', 'P001'), '그린');
  b.keep('u1', ['P001']);
  assert.deepEqual(plain(b.pick('u1', ['P001', 'P002'])), { P001: '네이비' });
  b.set('u1', 'P001', '<b>x</b>');
  assert.equal(b.get('u1', 'P001'), '네이비', '색 이름이 아닌 글은 받지 않는다');
  assert.equal(b.get('', 'P001'), '');
});

test('고른 색: 저장을 막아 둔 브라우저나 깨진 저장값에서도 멈추지 않는다', () => {
  const broken = colorBook({ getItem() { throw new Error('막힘'); }, setItem() { throw new Error('막힘'); } });
  broken.set('u1', 'P001', '네이비');
  assert.equal(broken.get('u1', 'P001'), '');
  const junk = memoryStorage(); junk.setItem('kj-cart-colors:u1', '[1,');
  assert.equal(colorBook(junk).get('u1', 'P001'), '');
});

test('장바구니: 고른 색을 보여 주고, 주문할 때 함께 보낸다. 안 고른 원단은 고르러 가는 링크', async () => {
  const s = shop({ cart: { P001: 2, P002: 1 } });
  const book = colorBook();
  book.set('u1', 'P001', '네이비'); book.set('u1', 'P010', '레드');
  const p = boot(s.kj, '', '', { KJColors: book, KJ_CONFIG: { tossClientKey: 'test_ck_abc' } });
  await flush();
  assert.match(textOf(lines(p)[0]), /색: 네이비/);
  assert.doesNotMatch(textOf(lines(p)[1]), /색: /);
  assert.equal(book.get('u1', 'P010'), '', '장바구니에서 빠진 원단의 색은 잊는다');
  tossStub(p);
  await press(p.$('cart-pay'));
  assert.deepEqual(plain(posts(s.calls)[0].body), { colors: { P001: '네이비' } });
});

// ── 빈 화면 (2026-12-15 사용자 요청: 글 한 줄뿐이라 허전함) ─────────────────

const QL = (id: string, storeId: string, inStock = true) => ({ id, storeId, name: '원단 ' + id, sellUnitMa: 0.5, minMa: 1, pricePerMa: 15200, inStock, status: 'visible' });
async function withFabrics(list: any[], run: () => Promise<void>) {
  ALL.push(...list);
  try { await run(); } finally { ALL.splice(ALL.length - list.length, list.length); }
}

test('pickPerStore: 가게마다 하나씩, 앞의 원단이 품절이거나 숨겨졌으면 뒤의 원단, 둘 다 없으면 그 가게는 뺀다', () => {
  const { pickPerStore } = lib();
  const groups = [['A1', 'A2'], ['B1', 'B2'], ['C1', 'C2']];
  const rows = [{ id: 'A1', inStock: true }, { id: 'A2', inStock: true }, { id: 'B1', inStock: false }, { id: 'B2', inStock: true }, { id: 'C1', inStock: false }];
  assert.deepEqual(plain(pickPerStore(groups, rows).map((r: any) => r.id)), ['A1', 'B2']);
  assert.deepEqual(plain(pickPerStore(groups, [])), []);
});

test('빈 장바구니: 가게마다 원단 하나씩 보여 주고, 가격은 서버 값, 누르면 원단 상세로 간다. 담긴 것이 있으면 안 보인다', async () => {
  await withFabrics([QL('QL-041868', 'S1'), QL('QL-059103', 'S2', false), QL('QL-060419', 'S2'), QL('QL-057642', 'S1')], async () => {
    const s = shop({ likes: ['P001'] });
    const p = boot(s.kj);
    await flush();
    assert.equal(p.$('picks').hidden, false);
    const cards = findAll(p.$('picks-list'), e => e.tagName === 'LI');
    assert.equal(cards.length, 3);
    const t = textOf(cards[1]);
    for (const w of ['원단 QL-060419', '다온상회', '15,200원']) assert.ok(t.includes(w), w);
    assert.equal(findAll(cards[1], e => e.tagName === 'A')[0].attrs.href, '/#fabric-QL-060419');
    assert.equal(findAll(cards[1], e => e.tagName === 'IMG')[0].attrs.src, '/images/fabrics/QL-060419.jpg');
    await press(p.$('tab-likes'));
    assert.equal(p.$('picks').hidden, true, '찜이 있는 탭에서는 안 보인다');
    await press(p.$('tab-orders'));
    assert.equal(p.$('picks').hidden, false, '주문이 없는 탭에서는 보인다');

    const full = shop({ cart: { P001: 2 } });
    const q = boot(full.kj);
    await flush();
    assert.equal(q.$('picks').hidden, true);
    assert.equal(full.reads.filter(r => r.ids.some(id => /^QL-/.test(id))).length, 0, '안 보일 때는 읽지도 않는다');
  });
});

test('빈 화면의 추천 원단을 못 읽거나 3개가 안 되면 조용히 감춘다 (오류를 띄우지 않는다)', async () => {
  const s = shop();
  const p = boot(s.kj);
  await flush();
  assert.equal(p.$('picks').hidden, true);
  assert.equal(p.$('cart-alert').textContent, '');
});

test('빈 화면에 쓰는 원단 사진이 실제로 있고, 네 탭 모두 같은 빈 화면 모양을 쓴다', () => {
  const { PICKS } = lib();
  const ids: string[] = Object.values(plain(PICKS)).flat() as string[];
  const storeOf = Object.fromEntries(JSON.parse(read('data/catalog.json')).fabrics.map((f: any) => [f.id, f.storeId]));
  for (const [store, list] of Object.entries(plain(PICKS)) as [string, string[]][]) {
    assert.ok(list.length >= 5, store + ': 광고 중일 때 다섯 칸을 채울 만큼');
    for (const id of list) assert.equal(storeOf[id], store, id);
  }
  assert.equal(new Set(ids).size, ids.length);
  for (const id of [...ids, ...[...read('cart/cart.css').matchAll(/fabrics\/(QL-\d+)\.jpg/g)].map(m => m[1])]) assert.ok(readFileSync(new URL(`images/fabrics/${id}.jpg`, webDir)).length > 1000, id);
  assert.equal(CART_HTML.split('class="c-empty"').length - 1, 4);
  assert.equal(CART_HTML.split('class="c-fan" aria-hidden="true"').length - 1, 4);
});

// ── 빈 화면의 원단을 광고 가게 것으로 (2026-12-15 사용자 요청) ────────────────

const KJAds = createRequire(import.meta.url)('../../웹사이트/js/kj-ads.js');
const adsToday = (ads: any[], round = 0) => ({ KJAds: { ...KJAds, load: async () => ({ today: '2026-12-15', round, ads }) } });
const ad = (seat: number, storeId: string, storeName: string) => ({ id: seat, seat, storeId, storeName, slot: 'holiday' });
const stock = (store: string, n = 7, out: string[] = []) => (plain(lib().PICKS)[store] as string[]).slice(0, n).map(id => QL(id, store, !out.includes(id)));

test('pickAds: 광고 가게 원단만 다섯 개. 가게가 여럿이면 번갈아, 3일마다(회차) 첫 가게가 바뀌고, 품절은 건너뛴다', () => {
  const { pickAds } = lib();
  const by = { A: ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'], B: ['B1', 'B2', 'B3'] };
  const rows = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'B1', 'B2', 'B3'].map(id => ({ id, inStock: id !== 'A2' }));
  const ids = (ads: any[], round: number, r = rows) => plain(pickAds(ads, round, by, r).map((x: any) => x.id));
  const A = { storeId: 'A', seat: 1 }, B = { storeId: 'B', seat: 2 };
  assert.deepEqual(ids([A], 0), ['A1', 'A3', 'A4', 'A5', 'A6']);
  assert.deepEqual(ids([B, A], 0), ['A1', 'B1', 'A3', 'B2', 'A4'], '자리 순서대로');
  assert.deepEqual(ids([A, B], 1), ['B1', 'A1', 'B2', 'A3', 'B3']);
  assert.deepEqual(ids([A, B], -1), ['B1', 'A1', 'B2', 'A3', 'B3'], '회차가 음수여도');
  assert.deepEqual(ids([B], 0), ['B1', 'B2', 'B3'], '모자라면 있는 만큼');
  assert.deepEqual(ids([], 0), []);
  assert.deepEqual(ids([{ storeId: '없는 가게', seat: 1 }], 0), []);
});

test("광고 가게가 있으면 빈 화면의 다섯 칸이 모두 그 가게 원단이고 '광고' 표시가 붙는다", async () => {
  STORES.push({ id: 'S05', name: '포근원단 (가상)' });
  try {
    await withFabrics([...stock('S05'), ...stock('S01'), ...stock('S02'), ...stock('S03')], async () => {
      const p = boot(shop().kj, '', '', adsToday([ad(1, 'S05', '포근원단 (가상)')]));
      await flush();
      assert.equal(p.$('picks').hidden, false);
      const cards = findAll(p.$('picks-list'), e => e.tagName === 'LI');
      assert.equal(cards.length, 5);
      for (const c of cards) assert.ok(textOf(c).includes('포근원단'), textOf(c));
      assert.equal(p.$('picks-title').textContent, '포근원단을 소개해요');
      assert.equal(p.$('picks-ad').hidden, false, '돈을 받고 보여 주는 것은 광고라고 밝힌다');

      const many = boot(shop().kj, '', '', adsToday([ad(1, 'S05', '포근원단 (가상)'), ad(2, 'S01', '한올상회 (가상)')]));
      await flush();
      assert.equal(many.$('picks-title').textContent, '가게 2곳의 원단을 소개해요');
    });
  } finally { STORES.pop(); }
});

test("광고가 없거나, 못 읽었거나, 광고 가게 원단이 3개가 안 되면 가게마다 하나씩이고 '광고' 표시가 없다", async () => {
  await withFabrics([...stock('S05', 2), ...stock('S01'), ...stock('S02'), ...stock('S03')], async () => {
    for (const more of [adsToday([]), adsToday([ad(1, 'S05', '포근원단 (가상)')]), { KJAds: { ...KJAds, load: async () => { throw new Error('끊김'); } } }, {}]) {
      const p = boot(shop().kj, '', '', more);
      await flush();
      assert.equal(p.$('picks').hidden, false);
      assert.equal(findAll(p.$('picks-list'), e => e.tagName === 'LI').length, 4);
      assert.equal(p.$('picks-title').textContent, '가게마다 원단 하나씩 골라 봤어요');
      assert.equal(p.$('picks-ad').hidden, true);
    }
  });
});

test("장바구니 페이지는 광고 읽는 파일을 cart.js 보다 먼저 싣고, '광고' 표시는 처음에 숨어 있다", () => {
  const at = CART_HTML.indexOf('/js/kj-ads.js');
  assert.ok(at > 0 && at < CART_HTML.indexOf('/cart/cart.js'));
  assert.match(CART_HTML, /<span id="picks-ad" class="ad-tag"[^>]* hidden>광고<\/span>/);
});

// ── 사이트를 써 본 사람의 말로 고침 (2026-12-16) ─────────────────────

test('큰 제목은 화면 읽기 프로그램에만 있고(.sr-only), 바로 아래 탭 이름과 두 번 보이지 않는다', () => {
  assert.match(CART_HTML, /<h1 id="page-title" class="sr-only">장바구니<\/h1>/);
  assert.match(CART_HTML, /id="tab-cart"[^>]*>장바구니</, '탭 이름은 그대로');
  const h1 = /\.c-hero h1\s*\{([^}]*)\}/.exec(read('cart/cart.css'))?.[1] ?? '';
  assert.doesNotMatch(h1, /font-size/, '숨긴 제목에 큰 글씨 모양을 남기지 않는다');
  assert.match(read('css/style.css'), /\.sr-only\s*\{[^}]*position:\s*absolute[^}]*clip/);
});

test('주문 취소 단추는 흰 바탕에 진한 빨간 테두리·굵은 글씨, 44px 높이이고 .o-foot 안에 있다', async () => {
  const css = read('cart/cart.css');
  const rule = /\.o-foot button\[data-action="cancel-order"\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
  for (const want of [/background:\s*#fff\b/, /border:\s*1\.5px solid #a02a1c/, /(^|[\s;])color:\s*#a02a1c/, /font-weight:\s*700/, /min-height:\s*44px/]) assert.match(rule, want);
  assert.match(css, /\.o-foot button\[data-action="cancel-order"\]:hover:not\(:disabled\)\s*\{[^}]*background:\s*#a02a1c/);
  assert.match(css, /\.o-foot button\[data-action="cancel-order"\]:focus-visible\s*\{[^}]*outline:/);
  const { cards } = await ordersTab({ orders: [PEND_NEW] });
  const foot = findAll(cards()[0], e => e.className === 'o-foot')[0];
  assert.ok(foot.children.includes(act(cards()[0], 'cancel-order', 'OPENDNEW0001')), '위 모양이 붙는 자리');
});

const CATALOG = {
  stores: [{ id: 'S1', name: '한결원단' }],
  fabrics: [{ id: 'QL-041868', storeId: 'S1', name: '화이트 면 시어서커', kind: '직물 · 시어서커', blend: '면 100%', widthCm: 132, gsm: 162, thicknessMm: 0.52, thickness: '보통', stretch: false, patterns: ['무지'], uses: ['원피스', '블라우스'], price: 20600 }],
};
function catalogFetch() {
  const seen: string[] = [];
  return { seen, fetch: async (url: string) => { seen.push(url); return { ok: true, json: async () => CATALOG }; } };
}
// 가짜 <dialog>: showModal·close 와 close 이벤트 (Esc 도 브라우저가 close 로 닫아요)
function fakeDialog(p: any) {
  const dlg = p.$('fabric-pop');
  dlg.open = false;
  dlg.showModal = () => { dlg.open = true; };
  dlg.close = () => { if (!dlg.open) return; dlg.open = false; for (const f of dlg.listeners.close ?? []) f({}); };
  return dlg;
}
const fabricLink = (root: any, id: string) => findAll(root, e => e.tagName === 'A' && e.attrs['data-fabric'] === id)[0];
const clickLink = (a: any, ev: any = {}) => { let prevented = false; a.listeners.click[0]({ button: 0, ...ev, preventDefault() { prevented = true; } }); return prevented; };

test('cart/index.html: 원단 정보 창은 이름표(aria-labelledby)와 닫기 단추가 있는 <dialog>', () => {
  assert.match(CART_HTML, /<dialog id="fabric-pop" class="c-pop" aria-labelledby="fabric-pop-name">/);
  assert.match(CART_HTML, /<button type="button" id="fabric-pop-close"[^>]*aria-label="닫기"/);
  assert.match(CART_HTML, /id="fabric-pop-body"/);
});

test('원단 이름을 누르면 첫 화면으로 나가지 않고 이 화면에서 원단 정보 창이 열린다 (사진·이름·가게·1마 값·혼용률·폭·두께·무늬)', async () => {
  await withFabrics([QL('QL-041868', 'S1')], async () => {
    const cat = catalogFetch();
    const p = boot(shop({ cart: { 'QL-041868': 2 } }).kj, '', '', { fetch: cat.fetch });
    await flush();
    const dlg = fakeDialog(p);
    const link = fabricLink(lines(p)[0], 'QL-041868');
    assert.equal(link.attrs.href, '/#fabric-QL-041868', '창을 못 열면 예전처럼 첫 화면 원단 창으로 간다');
    assert.equal(clickLink(link), true, '링크로 나가지 않는다');
    assert.equal(dlg.open, true);
    const body = p.$('fabric-pop-body');
    assert.match(textOf(body), /원단 정보를 읽고 있어요/);
    await flush();
    assert.deepEqual(cat.seen.filter(u => u !== '/data/works.json'), ['/data/catalog.json']);
    const t = textOf(body);
    for (const w of ['원단 QL-041868', '한결원단', '15,200원', '/ 1마', '면 100%', '132cm (52인치)', '162g/㎡ · 보통 (0.52mm)', '무지', '스판 없음', '원피스, 블라우스']) assert.ok(t.includes(w), w + ' / ' + t);
    assert.ok(!t.includes('20,600원'), '값은 서버가 준 상품 값이 먼저');
    assert.ok(!t.includes('읽고 있어요'));
    assert.equal(findAll(body, e => e.tagName === 'H2')[0].attrs.id, 'fabric-pop-name', '창의 이름표');
    assert.equal(findAll(body, e => e.tagName === 'IMG')[0].attrs.src, '/images/fabrics/QL-041868.jpg');
    const home = findAll(body, e => e.tagName === 'A')[0];
    assert.deepEqual([home.attrs.href, textOf(home)], ['/#fabric-QL-041868', '첫 화면에서 보기']);

    // 닫기: 닫히고 누른 원단 이름으로 초점이 돌아온다 (Esc 도 같은 close 이벤트)
    let focused = 0;
    link.focus = () => { focused++; };
    p.$('fabric-pop-close').listeners.click[0]({});
    assert.equal(dlg.open, false);
    assert.equal(focused, 1);
    // 다시 열면 원단 자료를 또 읽지 않는다
    clickLink(link);
    await flush();
    assert.equal(cat.seen.filter(u => u === '/data/catalog.json').length, 1);
    // 창 안을 누르면 그대로, 바깥(어두운 곳)을 누르면 닫힌다
    dlg.listeners.click[0]({ target: body });
    assert.equal(dlg.open, true);
    dlg.listeners.click[0]({ target: dlg });
    assert.equal(dlg.open, false);
    assert.equal(focused, 2);
  });
});

test('주문 내역의 원단 이름도 이 화면에서 창을 열고 값·가게는 원단 자료에서 채운다. 자료를 못 읽으면 안내하고 다음에 다시 읽는다', async () => {
  const ql = cartOrd('OQL000000002', 'paid', '2026-12-14T03:00:00.000Z', [item('I1', 'QL-041868', 'ready', 41200, { productName: '화이트 면 시어서커' })]);
  let down = true;
  const seen: string[] = [];
  const fetch = async (url: string) => { seen.push(url); if (down) throw new Error('끊김'); return { ok: true, json: async () => CATALOG }; };
  const p = boot(shop({ orders: [ql] }).kj, '', '#orders', { fetch });
  await flush();
  const dlg = fakeDialog(p);
  const link = fabricLink(p.$('orders-list'), 'QL-041868');
  assert.equal(clickLink(link), true);
  await flush();
  let t = textOf(p.$('fabric-pop-body'));
  assert.ok(t.includes('화이트 면 시어서커') && t.includes('원단 정보를 지금은 읽지 못했어요'), t);
  assert.equal(p.$('cart-alert').textContent, '', '위쪽 오류 칸은 건드리지 않는다');
  dlg.close();
  down = false;
  clickLink(link);
  await flush();
  t = textOf(p.$('fabric-pop-body'));
  for (const w of ['화이트 면 시어서커', '한결원단', '20,600원', '면 100%']) assert.ok(t.includes(w), w + ' / ' + t);
  assert.equal(seen.filter(u => u === '/data/catalog.json').length, 2, '못 읽었으면 다음에 열 때 다시 읽는다');
});

test('창을 못 여는 브라우저이거나 새 탭으로 열면(Ctrl·가운데 단추 등) 예전처럼 링크대로 가고, 색 고르기 링크는 그대로다', async () => {
  await withFabrics([QL('QL-041868', 'S1')], async () => {
    const p = boot(shop({ cart: { 'QL-041868': 2 } }).kj, '', '', { fetch: catalogFetch().fetch });
    await flush();
    const link = fabricLink(lines(p)[0], 'QL-041868');
    assert.equal(clickLink(link), false, 'showModal 이 없으면 링크대로');
    const dlg = fakeDialog(p);
    for (const ev of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { button: 1 }]) assert.equal(clickLink(link, ev), false, JSON.stringify(ev));
    assert.equal(dlg.open, false);
    const color = findAll(lines(p)[0], e => e.tagName === 'A' && /c-color-link/.test(e.className))[0];
    assert.equal(color.attrs.href, '/#fabric-QL-041868');
    assert.equal(color.listeners.click, undefined);
  });
});

test('창을 열면 방문 기록을 한 칸 만들어 휴대폰의 뒤로 가기가 창만 닫고, 닫기로 닫으면 그 칸을 되돌린다', async () => {
  await withFabrics([QL('QL-041868', 'S1')], async () => {
    const p = boot(shop({ cart: { 'QL-041868': 2 } }).kj, '', '', { fetch: catalogFetch().fetch });
    await flush();
    const on: Record<string, any[]> = {};
    p.win.addEventListener = (t: string, f: any) => { (on[t] ??= []).push(f); };
    let backs = 0;
    p.history.pushState = (state: any) => { p.history.state = state; };
    p.history.back = () => { backs++; p.history.state = null; };
    const dlg = fakeDialog(p);
    const link = fabricLink(lines(p)[0], 'QL-041868');
    clickLink(link);
    assert.equal(p.history.state.kjFabricPop, true);
    p.history.state = null; // 뒤로 가기: 브라우저가 이미 한 칸 돌아갔으니 또 돌아가지 않는다
    on.popstate[0]({});
    assert.equal(dlg.open, false);
    assert.equal(backs, 0);
    clickLink(link);
    p.$('fabric-pop-close').listeners.click[0]({});
    assert.equal(backs, 1);
    assert.equal(on.popstate.length, 1, '뒤로 가기 듣기는 한 번만 단다');
  });
});

test('fabricFacts: 원단 자료에 있는 것만 표로 만든다 (없는 칸은 빼고 지어내지 않는다). 실제 원단 500개 모두 빈칸·undefined 가 없다', () => {
  const { fabricFacts } = lib();
  assert.deepEqual(plain(fabricFacts(CATALOG.fabrics[0])), [
    ['종류', '직물 · 시어서커'], ['혼용률', '면 100%'], ['폭', '132cm (52인치)'], ['무게·두께', '162g/㎡ · 보통 (0.52mm)'],
    ['신축성', '스판 없음'], ['무늬', '무지'], ['추천 용도', '원피스, 블라우스'],
  ]);
  assert.deepEqual(plain(fabricFacts({ blend: '폴리 100%', widthCm: null, thickness: '두꺼움', stretch: null, patterns: [] })), [['혼용률', '폴리 100%'], ['무게·두께', '두꺼움']]);
  assert.deepEqual(plain(fabricFacts(null)), []);
  for (const f of JSON.parse(read('data/catalog.json')).fabrics) {
    const rows = plain(fabricFacts(f));
    assert.ok(rows.length >= 5, f.id);
    assert.doesNotMatch(JSON.stringify(rows), /undefined|null|NaN/, f.id);
  }
});

test('이 화면에서 위쪽 마이페이지(#orders)를 누르면 주문 내역 탭으로 옮긴다 (주소만 바뀌고 가만히 있지 않게)', async () => {
  const on: Record<string, any[]> = {};
  const p = boot(shop({ cart: { P001: 2 } }).kj, '', '', { addEventListener: (t: string, f: any) => { (on[t] ??= []).push(f); } });
  await flush();
  assert.equal(p.$('tab-cart').attrs['aria-selected'], 'true');
  p.location.hash = '#orders';
  for (const f of on.hashchange) f({});
  await flush();
  assert.equal(p.$('tab-orders').attrs['aria-selected'], 'true');
  assert.equal(p.$('panel-orders').hidden, false);
  assert.equal(p.$('panel-cart').hidden, true);
  p.location.hash = '';
  for (const f of on.hashchange) f({});
  assert.equal(p.$('tab-cart').attrs['aria-selected'], 'true', '뒤로 가면 장바구니 탭으로 돌아온다');
});

// ── 내가 올린 작품 (2026-12-17 사용자 요청) ─────────────────

test('내가 올린 작품: 상태·고치기·지우기가 보이고, 지우면 사라진다', async () => {
  const s = shop(), sent: any[] = [], api = s.kj.api;
  const mine = [{ id: 'u1', title: '앞치마', photo: 'https://x/1.jpg', date: '2026-12-17', status: 'wait' }, { id: 'u2', title: '가방', photo: 'https://x/2.jpg', date: '2026-12-16', status: 'no', reason: '사진이 흐려요' }];
  s.kj.api = async (path: string, body: any, ...rest: any[]) => {
    if (path !== '/api/hit?view=works') return api(path, body, ...rest);
    if (body) { sent.push(body); return { ok: true }; }
    return { works: { u9: { liked: true, comments: [] } }, posts: [{ id: 'u9', title: '남의 작품', author: '이웃', photo: 'https://x/9.jpg' }], mine };
  };
  const p = boot(s.kj, '', '#works', { fetch: async () => ({ ok: true, json: async () => ({ works: [] }) }), confirm: () => true });
  await flush();
  assert.equal(p.$('posts-box').hidden, false);
  assert.equal(p.$('n-works').textContent, '3');
  const cards = () => findAll(p.$('posts-list'), e => e.className === 'w-card');
  assert.match(textOf(cards()[0]), /앞치마.*확인 중이에요.*고치기.*지우기/);
  assert.match(textOf(cards()[1]), /이유: 사진이 흐려요/);
  assert.equal(findAll(cards()[0], e => e.tagName === 'A')[0].attrs.href, '/?page=works&edit=u1');
  assert.match(textOf(p.$('works-list')), /남의 작품/);
  await press(findAll(cards()[0], e => e.attrs['data-action'] === 'post-delete')[0]);
  assert.deepEqual({ ...sent[0] }, { action: 'delete', work: 'u1' });
  assert.equal(cards().length, 1);
});
