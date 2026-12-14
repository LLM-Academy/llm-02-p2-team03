// 첫 화면 연결(웹사이트/js/kj-nav.js): 준비 중이던 메뉴를 실제 화면으로 잇고, 견적 도우미 입구를 넣는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const SRC = readFileSync(new URL('../../웹사이트/js/kj-nav.js', import.meta.url), 'utf8');
const INDEX = readFileSync(new URL('../../웹사이트/index.html', import.meta.url), 'utf8');

type El = Record<string, any>;
function boot() {
  const mk = (tag: string, text = '', attrs: Record<string, string> = {}): El => {
    const e: El = {
      tagName: tag.toUpperCase(), textContent: text, attrs: { ...attrs }, children: [] as El[], style: {}, className: '',
      getAttribute: (k: string) => (k in e.attrs ? e.attrs[k] : null),
      setAttribute: (k: string, v: string) => { e.attrs[k] = String(v); },
      removeAttribute: (k: string) => { delete e.attrs[k]; },
      appendChild: (c: El) => { e.children.push(c); c.parent = e; return c; },
      closest: (sel: string) => (sel === '#cart-btn' && e.attrs.id === 'cart-btn' ? e : sel === 'a' && e.tagName === 'A' ? e : null),
    };
    return e;
  };
  const links = ['로그인', '회원가입', '마이페이지', '상인 입점', '서문시장 상점'].map(t => mk('a', t, { href: '#', 'data-soon': '' }));
  const cart = mk('button', '', { id: 'cart-btn' });
  const nav = mk('nav', '', { id: 'main-nav' });
  const body = mk('body'), head = mk('head');
  const handlers: { type: string; fn: (e: any) => void; capture: unknown }[] = [];
  const location = { href: 'http://localhost/', pathname: '/' };
  const document: any = {
    body, head, readyState: 'complete',
    querySelectorAll: (sel: string) => (sel === 'a[data-soon]' ? links : []),
    getElementById: (id: string) => (id === 'cart-btn' ? cart : id === 'main-nav' ? nav : null),
    createElement: (tag: string) => mk(tag),
    addEventListener: (type: string, fn: (e: any) => void, capture: unknown) => { handlers.push({ type, fn, capture }); },
  };
  const win: any = { location, document };
  vm.runInContext(SRC, vm.createContext({ window: win, document, location, console }));
  const click = (target: El) => {
    const e = { target, stopped: false, prevented: false, stopImmediatePropagation() { this.stopped = true; }, stopPropagation() { this.stopped = true; }, preventDefault() { this.prevented = true; } };
    handlers.filter(h => h.type === 'click').forEach(h => h.fn(e));
    return e;
  };
  return { links, cart, nav, body, head, handlers, location, click, KJNav: win.KJNav };
}

test('targetFor: 메뉴 글자마다 갈 곳이 정해져 있고, 모르는 글자는 null', () => {
  const { KJNav } = boot();
  assert.equal(KJNav.targetFor('로그인'), '/login/');
  assert.equal(KJNav.targetFor(' 회원가입 '), '/login/#signup');
  assert.equal(KJNav.targetFor('마이페이지'), '/cart/#orders');
  assert.equal(KJNav.targetFor('상인 입점'), '/quote/merchant.html');
  assert.equal(KJNav.targetFor('상인 입점 신청'), '/quote/merchant.html');
  assert.equal(KJNav.targetFor('서문시장 상점'), null);
});

test('아는 메뉴는 주소를 넣고 "준비 중" 표시를 떼며, 모르는 메뉴는 그대로 둔다', () => {
  const { links } = boot();
  assert.deepEqual(links.map(a => a.attrs.href), ['/login/', '/login/#signup', '/cart/#orders', '/quote/merchant.html', '#']);
  assert.deepEqual(links.map(a => 'data-soon' in a.attrs), [false, false, false, false, true]);
});

test('이은 메뉴를 누르면 첫 화면의 "준비 중" 처리가 끼어들지 못한다 (문서 단계에서 먼저 잡아 전달을 멈춤)', () => {
  const { links, handlers, click } = boot();
  assert.ok(handlers.some(h => h.type === 'click' && h.capture === true));
  const e = click(links[0]);
  assert.equal(e.stopped, true);
  assert.equal(e.prevented, false, '링크의 기본 이동은 막지 않는다');
  const other = click(links[4]);
  assert.equal(other.stopped, false, '모르는 메뉴는 건드리지 않는다');
});

test('장바구니 버튼을 누르면 장바구니 화면으로 간다', () => {
  const { cart, click, location } = boot();
  const e = click(cart);
  assert.equal(e.stopped, true);
  assert.equal(location.href, '/cart/');
});

test('견적 도우미 입구: 주 메뉴에 링크 하나, 화면 구석에 떠 있는 버튼 하나', () => {
  const { nav, body } = boot();
  assert.equal(nav.children.length, 1);
  assert.equal(nav.children[0].attrs.href, '/quote/');
  assert.equal(nav.children[0].textContent, '견적 도우미');
  const fab = body.children.find((c: El) => c.attrs.id === 'kj-quote-fab');
  assert.ok(fab);
  assert.equal(fab.attrs.href, '/quote/');
  assert.ok(String(fab.textContent).includes('견적 도우미'));
});

test('첫 화면이 kj-nav.js를 main.js 뒤에 불러온다', () => {
  assert.ok(INDEX.indexOf('js/kj-nav.js') > INDEX.indexOf('js/main.js'));
});
