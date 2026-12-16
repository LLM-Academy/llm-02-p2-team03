// 디자이너 권 견적 창(웹사이트/js/kj-dock.js): 견적 도우미를 새 화면 대신 보던 화면 오른쪽에 나란히 연다 (2026-12-16 사용자 요청)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fakeDom, flush, textOf, findAll, button, click } from './fake-dom.ts';

const read = (p: string) => readFileSync(new URL('../../웹사이트/' + p, import.meta.url), 'utf8');
const UUID = '3f2b8c1e-9d4a-4b6f-8a7e-1c2d3e4f5a6b';
const NEW_UUID = '0a1b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d';

function dock() {
  const win: any = {};
  vm.runInContext(read('js/kj-dock.js'), vm.createContext({ window: win, document: {}, URL }));
  return win.KJDock;
}

test('srcFor: 손님 견적 링크만 창으로 열고, 원단과 대화 번호를 넘긴다', () => {
  const { srcFor } = dock();
  const at = 'https://shop.test/?cat=cotton';
  assert.equal(srcFor('/?quote=1', at), '/quote/?dock=1');
  assert.equal(srcFor('/?quote=1&fabric=QL-059885', at), '/quote/?dock=1&fabric=QL-059885');
  assert.equal(srcFor('/', at), null, '그냥 첫 화면');
  assert.equal(srcFor('/cart/?quote=1', at), null, '창은 첫 화면에만 있다');
  // 예전 주소
  assert.equal(srcFor('/quote/', at), '/quote/?dock=1');
  assert.equal(srcFor('/quote/?fabric=QL-059885', at), '/quote/?dock=1&fabric=QL-059885');
  assert.equal(srcFor('/quote/?s=' + UUID, at), '/quote/?dock=1&s=' + UUID);
  for (const no of ['/quote/merchant.html', '/cart/', '#top', 'https://other.test/quote/', 'http://[']) assert.equal(srcFor(no, at), null, no);
  assert.equal(srcFor('/quote/?fabric=%22%3E%3Cscript%3E', at), '/quote/?dock=1', '이상한 값은 버린다');
});

test('fitWidth: 창은 360px 보다 좁지 않고, 보던 화면을 640px 은 남긴다', () => {
  const { fitWidth } = dock();
  assert.equal(fitWidth(0, 1906), 460);
  assert.equal(fitWidth(0, 1366), 420);
  assert.equal(fitWidth(2000, 1906), 760);
  assert.equal(fitWidth(700, 1200), 560);
  assert.equal(fitWidth(100, 1906), 360);
});

test('보던 화면의 폭 조건과 vw 를 남은 폭에 맞춰 옮긴다', () => {
  const { shiftQuery, shiftVw } = dock();
  assert.equal(shiftQuery('(min-width: 961px) and (max-width: 1280px)', 420), '(min-width: 1381px) and (max-width: 1700px)');
  assert.equal(shiftQuery('(prefers-reduced-motion: reduce)', 420), '(prefers-reduced-motion: reduce)');
  assert.equal(shiftVw('font-size: clamp(30px, 3.4vw, 58px); height: .9vw'), 'font-size: clamp(30px, calc(3.4 * var(--kj-vw)), 58px); height: calc(.9 * var(--kj-vw))');
  assert.equal(shiftVw('height: calc(100vh - 170px)'), 'height: calc(100vh - 170px)');
});

test('견적 창은 첫 화면에만 있고, kj-nav.js 보다 먼저 불러온다 (링크를 먼저 잡아야 한다)', () => {
  const html = read('index.html');
  assert.match(html, /css\/kj-dock\.css/);
  assert.ok(html.indexOf('js/kj-dock.js') > 0 && html.indexOf('js/kj-dock.js') < html.indexOf('js/kj-nav.js'));
  for (const page of ['cart/index.html', 'quote/index.html']) assert.doesNotMatch(read(page), /(src|href)="[^"]*kj-dock\.(js|css)"/, page);
});

// 2026-12-16 사용자: 견적 도우미 페이지는 없애고 첫 화면 오른쪽에서만
test('견적 도우미 페이지는 따로 없다: 주소로 들어오면 첫 화면으로 보내고, 어느 화면도 그 주소로 잇지 않는다', () => {
  const html = read('quote/index.html');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)![1];
  const enter = (search: string, framed = false) => {
    const went: string[] = [], root: any = {};
    const win: any = {}; win.parent = framed ? {} : win;
    vm.runInNewContext(script, { window: win, document: { documentElement: root }, location: { search, replace: (u: string) => went.push(u) } });
    return { went, hidden: !!root.hidden };
  };
  assert.deepEqual(enter(''), { went: ['/?quote=1'], hidden: true });
  assert.deepEqual(enter('?s=' + UUID), { went: ['/?quote=1&s=' + UUID], hidden: true });
  assert.deepEqual(enter('?dock=1', true), { went: [], hidden: false }, '창 안에서는 그대로');
  assert.doesNotMatch(html, /class="site-header/);
  for (const f of ['index.html', '404.html', 'cart/index.html', 'cart/cart.js', 'pay/success.html', 'pay/fail.html', 'pay/pay.js', 'quote/index.html', 'quote/merchant.html', 'js/main.js', 'js/kj-nav.js']) {
    assert.doesNotMatch(read(f), /['"]\/quote\/(\?[^'"]*)?['"]/, f);
  }
});

// ── 창 안의 견적 화면 (quote/customer.js, ?dock=1) ───────────────

function inDock(kj: any, search = '?dock=1') {
  const { document } = fakeDom();
  Object.assign(document, { addEventListener() {}, querySelector: () => null });
  const asked: any[] = [], replaced: string[] = [];
  const KJDock = { remember: (id: string) => asked.push(['remember', id]), login: (s?: boolean) => asked.push(['login', !!s]), close: () => asked.push(['close']), pay: async (o: any) => { asked.push(['pay', o.orderId, o.amount]); } };
  const location = { pathname: '/quote/', search, href: '', origin: 'https://shop.test' };
  const win: any = { KJ: kj, location, parent: { KJDock }, KJ_CONFIG: { tossClientKey: 'test_ck_x' } };
  const ctx = vm.createContext({
    window: win, document, location, history: { replaceState: (_a: unknown, _b: unknown, u: string) => { replaced.push(u); } },
    console, setTimeout, clearTimeout, setInterval, clearInterval, URLSearchParams, crypto: { randomUUID: () => NEW_UUID },
  });
  for (const f of ['quote/common.js', 'js/kj-pay.js', 'quote/customer.js']) vm.runInContext(read(f), ctx);
  return { $: (id: string) => document.getElementById(id), asked, replaced };
}

test('창 안: 로그인 전이면 화면을 옮기지 않고 권이 로그인 단추를 보여 준다', async () => {
  let moved = 0;
  const p = inDock({ ready: true, user: async () => null, requireLogin: async () => { moved++; return null; }, api: async () => [], onChange: () => () => {} });
  await flush();
  assert.equal(moved, 0, '창이 통째로 로그인 화면으로 바뀌지 않는다');
  assert.equal(p.$('kwonSay').textContent, '로그인하면 바로 도와드려요');
  assert.equal(p.$('send').hidden, true);
  click(button(p.$('log'), '로그인하고 물어보기'));
  click(button(p.$('log'), '회원가입'));
  assert.deepEqual(p.asked, [['login', false], ['login', true]]);
});

test('창 안: 주소에 dock=1 을 남기고 지금 대화를 창에 알려 준다. 없는 대화는 조용히 새로 시작한다', async () => {
  const kj = {
    ready: true, user: async () => ({ id: 'u1', role: 'customer' }), onChange: () => () => {},
    api: async (path: string) => { if (path === '/api/quote/sessions') return []; throw Object.assign(new Error('대화를 찾지 못했어요'), { status: 404 }); },
  };
  const p = inDock(kj, '?dock=1&s=' + UUID);
  await flush();
  assert.deepEqual(p.replaced, ['/quote/?dock=1&s=' + NEW_UUID]);
  assert.deepEqual(p.asked, [['remember', NEW_UUID]]);
  assert.ok(!p.$('alert').textContent, '한마디도 안 한 대화라 빨간 글을 띄우지 않는다');
  assert.equal(p.$('kwonSay').textContent, '무엇을 만드실 거예요?');
});

test('창 안: 권의 말과 표정이 할 일을 따라 바뀌고, 막히면 난처한 얼굴이 된다', async () => {
  let fail = false;
  const kj = {
    ready: true, user: async () => ({ id: 'u1', role: 'customer' }), onChange: () => () => {},
    api: async (path: string) => {
      if (path !== '/api/quote/chat') return [];
      if (fail) throw Object.assign(new Error('잠시 뒤에 다시'), { status: 502 });
      return { text: '창 크기를 알려 주세요', cards: [{ type: 'form', inputs: { type: 'curtain', item: '커튼' }, missing: [] }] };
    },
  };
  const p = inDock(kj);
  await flush();
  const say = (t: string) => { p.$('text').value = t; p.$('send').listeners.submit[0]({ preventDefault() {} }); };
  say('커튼이요');
  await flush();
  assert.equal(p.$('kwonSay').textContent, '빈칸만 채워 주세요');
  fail = true;
  say('하나 더요');
  await flush();
  assert.equal(p.$('kwonSay').textContent, '앗, 잠깐 막혔어요');
  assert.match(p.$('kwonFig').attrs.src, /kwon-sorry\.webp$/);
});

test('창 안: 결제는 좁은 창이 아니라 보던 화면 전체에 띄운다', async () => {
  const quote = { id: 'QAB2C3D', productName: '리넨', status: 'awaiting_payment', requestedAt: '2026-12-11T01:00:00Z', orderId: 'OAB2C3D4E5F6', final: { buyMa: 2, pricePerMa: 5000, amount: 10000, readyIn: '내일' } };
  const kj = {
    ready: true, user: async () => ({ id: 'u1', role: 'customer' }), onChange: () => () => {},
    api: async (path: string) => {
      if (path === '/api/quote/sessions') return [];
      if (path === '/api/quote/sessions/' + UUID) return { id: UUID, quoteRequestId: quote.id, messages: [{ role: 'user', text: '원피스요' }] };
      if (path === '/api/quote/quotes/' + quote.id) return quote;
      return [{ id: quote.orderId, quoteRequestId: quote.id, totalAmount: 10000, status: 'pending_payment' }];
    },
  };
  const p = inDock(kj, '?dock=1&s=' + UUID);
  await flush();
  click(findAll(p.$('log'), (e) => e.attrs && e.attrs['data-action'] === 'pay')[0]);
  await flush();
  assert.deepEqual(p.asked.filter((x) => x[0] === 'pay'), [['pay', 'OAB2C3D4E5F6', 10000]]);
  assert.ok(textOf(p.$('log')).includes('결제하기'));
});

test('견적 화면: 디자이너 권이 있고, 권의 그림 파일이 모두 있다', () => {
  assert.match(read('quote/index.html'), /id="kwonFig"[^>]*alt="디자이너 권"/);
  const names = [...new Set([...read('quote/customer.js').matchAll(/: \['(kwon[a-z-]*)',/g)].map((m) => m[1]))];
  assert.ok(names.length >= 4);
  for (const n of names) readFileSync(new URL(`../../웹사이트/images/kwon/${n}.webp`, import.meta.url));
});

// 상인이 손님 화면을 볼 때 맨 위에 붙는 검은 띠가, 겹쳐 열린 창의 제목과 닫기 단추를 덮었어요 (2026-12-16 실제 사이트에서 찾음)
test('창과 뒤 가림막은 상인 안내 띠와 견적 단추보다 위에 있어요', () => {
  const css = readFileSync(new URL('../../웹사이트/css/kj-dock.css', import.meta.url), 'utf8');
  const nav = readFileSync(new URL('../../웹사이트/js/kj-nav.js', import.meta.url), 'utf8');
  const below = Math.max(...[...nav.matchAll(/z-index:\s*(\d+)/g)].map((m) => Number(m[1])));
  const ours = [...css.matchAll(/z-index:\s*(\d{3,})/g)].map((m) => Number(m[1]));
  assert.equal(ours.length, 2);
  for (const z of ours) assert.ok(z > below, `${z} 이 ${below} 보다 커야 해요`);
});
