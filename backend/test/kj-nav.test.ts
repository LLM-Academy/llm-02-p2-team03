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
  return { links, cart, nav, body, head, handlers, location, click, win, KJNav: win.KJNav };
}

test('targetFor: 메뉴 글자마다 갈 곳이 정해져 있고, 모르는 글자는 null', () => {
  const { KJNav } = boot();
  assert.equal(KJNav.targetFor('로그인'), '/login/');
  assert.equal(KJNav.targetFor(' 회원가입 '), '/login/#signup');
  assert.equal(KJNav.targetFor('마이페이지'), '/cart/#orders');
  assert.equal(KJNav.targetFor('상인 입점'), '/seller/');
  assert.equal(KJNav.targetFor('상인 입점 신청'), '/seller/');
  assert.equal(KJNav.targetFor('서문시장 상점'), null);
});

test('아는 메뉴는 주소를 넣고 "준비 중" 표시를 떼며, 모르는 메뉴는 그대로 둔다', () => {
  const { links } = boot();
  assert.deepEqual(links.map(a => a.attrs.href), ['/login/', '/login/#signup', '/cart/#orders', '/seller/', '#']);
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
  // 디자이너 권 얼굴 + "Mr.권에게 견적 도와줘" (2026-12-15 사용자 요청). 읽어 주는 이름에는 '견적 도우미'를 남긴다
  assert.ok(String(fab.attrs['aria-label']).includes('견적 도우미'));
  const kids = fab.children;
  assert.ok(kids.some((c: El) => c.tagName === 'IMG' && String(c.attrs.src).includes('/images/kwon/')));
  assert.ok(kids.some((c: El) => c.textContent === 'Mr.권에게 견적 도와줘'));
});

test('첫 화면이 kj-nav.js를 main.js 뒤에 불러온다', () => {
  assert.ok(INDEX.indexOf('js/kj-nav.js') > INDEX.indexOf('js/main.js'));
});

test('applyAccount: 로그인한 사람에게는 이름과 로그아웃을 보여 주고, 마이페이지는 역할에 맞는 화면으로 간다', () => {
  const { links, KJNav } = boot();
  const kj = { accountLinks: () => ({ label: '다온상회님', home: '/quote/merchant.html' }) };
  assert.equal(KJNav.applyAccount(links.slice(0, 4), { role: 'merchant' }, kj), 3);
  assert.deepEqual(links.slice(0, 4).map(a => [a.textContent, a.attrs.href]), [
    ['다온상회님', '/quote/merchant.html'], ['로그아웃', '/'], ['마이페이지', '/quote/merchant.html'], ['상인 입점', '/seller/'],
  ]);
  assert.equal('data-kj-logout' in links[1].attrs, true);
  assert.equal(KJNav.applyAccount(boot().links, null, kj), 0, '로그인 안 했으면 그대로');
});

test('로그아웃을 누르면 이동을 막고 토큰을 지운 뒤 첫 화면을 새로 연다', async () => {
  const b = boot();
  let out = 0;
  (b as any).win.KJ = { signOut: async () => { out++; } };
  b.KJNav.applyAccount(b.links.slice(0, 4), { role: 'customer' }, { accountLinks: () => ({ label: '손님님', home: '/cart/#orders' }) });
  const e = b.click(b.links[1]);
  assert.equal(e.prevented, true);
  assert.equal(e.stopped, true);
  await new Promise(r => setTimeout(r, 0));
  assert.equal(out, 1);
  assert.equal(b.location.href, '/');
  const name = b.click(b.links[0]);
  assert.equal(name.prevented, false, '이름 링크는 그냥 이동');
});

test("위쪽 메뉴의 '상인 입점'은 감추고, 다른 링크는 그대로 보인다", () => {
  const { links } = boot();
  assert.deepEqual(links.map(a => a.style.display === 'none'), [false, false, false, true, false]);
});
