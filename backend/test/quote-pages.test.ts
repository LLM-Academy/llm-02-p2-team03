import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync, readdirSync } from 'node:fs';
import { STATUS_LABEL } from '../src/quote/transitions.ts';
import { plain, flush, fakeDom, textOf, findAll, button, click } from './fake-dom.ts';
import { ITEM_FABRICS } from '../src/catalog/products.ts';

const read = (name: string) => readFileSync(new URL(`../../웹사이트/quote/${name}`, import.meta.url), 'utf8');
const COMMON = read('common.js');
const CUSTOMER = read('customer.js');
const MERCHANT = read('merchant.js');
const PAY = readFileSync(new URL('../../웹사이트/pay/pay.js', import.meta.url), 'utf8');
const KJPAY = readFileSync(new URL('../../웹사이트/js/kj-pay.js', import.meta.url), 'utf8');
const QUOTE_HTML = read('index.html');
const MERCHANT_HTML = read('merchant.html');

const UUID = '3f2b8c1e-9d4a-4b6f-8a7e-1c2d3e4f5a6b';
const NEW_UUID = '0a1b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d';

type KJStub = Record<string, any>;
function boot(page: 'customer' | 'merchant', kj: KJStub, search = '') {
  const { document, els } = fakeDom();
  const replaced: string[] = [];
  const location = { pathname: '/quote/', search, href: '', origin: 'https://shop.test' };
  const history = { replaceState: (_a: unknown, _b: unknown, url: string) => { replaced.push(url); } };
  const win: any = { KJ: kj, location };
  let seen: any = null; // 첫 화면에서 보고 있는 목록
  const see = (v: any) => { seen = v; win.KJQuoteSee(); };
  if (page === 'customer') {
    // 손님 화면은 첫 화면의 견적 창(js/kj-dock.js) 안에서만 열려요. 결제는 창이 첫 화면의 KJToss 로 넘겨요
    win.parent = { KJDock: { seeing: () => seen, remember() {}, login() {}, close() {}, pay: (o: unknown) => win.KJToss.open(o) } };
    Object.assign(document, { addEventListener() {}, querySelector: () => null });
    kj.user ??= kj.requireLogin;
  }
  const ctx = vm.createContext({
    window: win, document, location, history, console, setTimeout, clearTimeout, setInterval, clearInterval,
    URLSearchParams, // customer.js 가 주소의 원단 번호를 읽을 때 써요
    crypto: { randomUUID: () => NEW_UUID },
  });
  vm.runInContext(COMMON, ctx);
  if (page === 'customer') vm.runInContext(KJPAY, ctx);
  vm.runInContext(page === 'customer' ? CUSTOMER : MERCHANT, ctx);
  return { els, replaced, win, document, see, $: (id: string) => document.getElementById(id) };
}

// ── 순수 함수 ────────────────────────────────────────────────

function common() {
  const ctx = vm.createContext({ window: {}, document: fakeDom().document, setInterval, clearInterval });
  vm.runInContext(COMMON, ctx);
  return (ctx as any).window.KJQuote;
}

test('statusView: 일곱 상태의 이름·안내·버튼', () => {
  const { statusView } = common();
  const want: Record<string, { message: string; canPay: boolean; canDecide: boolean; locked: boolean }> = {
    requested: { message: '사장님 확인을 기다리고 있어요', canPay: false, canDecide: true, locked: false },
    countered: { message: '사장님이 다시 제안하셨어요', canPay: false, canDecide: true, locked: false },
    awaiting_payment: { message: '결제를 기다리고 있어요', canPay: true, canDecide: false, locked: false },
    preparing: { message: '사장님이 준비하고 있어요', canPay: false, canDecide: false, locked: false },
    ready: { message: '준비가 끝났어요', canPay: false, canDecide: false, locked: true },
    rejected: { message: '사장님이 어렵다고 하셨어요', canPay: false, canDecide: false, locked: true },
    cancelled: { message: '요청을 취소했어요', canPay: false, canDecide: false, locked: true },
  };
  assert.deepEqual(Object.keys(want).sort(), Object.keys(STATUS_LABEL).sort());
  for (const [status, w] of Object.entries(want)) {
    const v = plain(statusView({ status }));
    assert.deepEqual(v, { label: (STATUS_LABEL as Record<string, string>)[status], ...w }, status);
  }
});

test('statusView: 모르는 상태나 빈 값에서도 죽지 않는다', () => {
  const { statusView } = common();
  assert.deepEqual(plain(statusView({ status: 'weird' })), { label: 'weird', message: '', canPay: false, canDecide: false, locked: false });
  assert.deepEqual(plain(statusView({ status: 'toString' })).canPay, false);
  assert.deepEqual(plain(statusView(null)), { label: '', message: '', canPay: false, canDecide: false, locked: false });
});

test('sessionIdFromUrl: UUID일 때만 돌려준다', () => {
  const { sessionIdFromUrl } = common();
  assert.equal(sessionIdFromUrl('?s=' + UUID), UUID);
  assert.equal(sessionIdFromUrl('?x=1&s=' + UUID + '&y=2'), UUID);
  assert.equal(sessionIdFromUrl('?s=' + UUID.toUpperCase()), UUID.toUpperCase());
  assert.equal(sessionIdFromUrl('?s=abc'), null);
  assert.equal(sessionIdFromUrl('?s='), null);
  assert.equal(sessionIdFromUrl(''), null);
  assert.equal(sessionIdFromUrl('?t=' + UUID), null);
  assert.equal(sessionIdFromUrl('?s=' + UUID + 'x'), null);
  assert.equal(sessionIdFromUrl('?s=%E0%A4%A'), null);
  assert.equal(sessionIdFromUrl(undefined), null);
});

test('isLocked: quoteRequestId가 있으면 잠긴 대화', () => {
  const { isLocked } = common();
  assert.equal(isLocked({ id: 'a', quoteRequestId: 'QABC234' }), true);
  assert.equal(isLocked({ id: 'a' }), false);
  assert.equal(isLocked({ id: 'a', quoteRequestId: '' }), false);
  assert.equal(isLocked(null), false);
});

function fakeTimers() {
  const timers: { id: number; fn: () => void; ms: number }[] = [];
  const cleared: number[] = [];
  let next = 1;
  return {
    timers, cleared,
    setTimer: (fn: () => void, ms: number) => { const id = next++; timers.push({ id, fn, ms }); return id; },
    clearTimer: (id: number) => { cleared.push(id); const i = timers.findIndex(t => t.id === id); if (i >= 0) timers.splice(i, 1); },
  };
}

test('startWatch: 실시간이 건강하면 묻지 않고, 끊기면 10초마다 묻고, 되살아나면 멈춘다', () => {
  const { startWatch } = common();
  const ft = fakeTimers();
  let onEvent: any, onStatus: any, polls = 0, unsubscribed = 0;
  const w = startWatch({
    subscribe: (e: any, s: any) => { onEvent = e; onStatus = s; return () => { unsubscribed++; }; },
    poll: () => { polls++; }, setTimer: ft.setTimer, clearTimer: ft.clearTimer,
  });
  assert.equal(ft.timers.length, 0, '연결되는 동안에는 타이머가 없다');
  onStatus('SUBSCRIBED');
  assert.equal(ft.timers.length, 0);
  assert.equal(polls, 0);
  onEvent({});                      // 실시간 알림이 오면 한 번 읽는다
  assert.equal(polls, 1);
  onStatus('CLOSED');
  assert.equal(ft.timers.length, 1);
  assert.equal(ft.timers[0].ms, 10000);
  onStatus('CHANNEL_ERROR');        // 이미 돌고 있으면 타이머를 또 만들지 않는다
  assert.equal(ft.timers.length, 1);
  ft.timers[0].fn(); ft.timers[0].fn();
  assert.equal(polls, 3);
  onStatus('SUBSCRIBED');           // 되살아남: 타이머를 끄고 놓친 것을 한 번 따라잡는다
  assert.equal(ft.timers.length, 0);
  assert.equal(polls, 4);
  onStatus('TIMED_OUT');
  assert.equal(ft.timers.length, 1);
  w.stop();
  assert.equal(unsubscribed, 1);
  assert.equal(ft.timers.length, 0);
  onStatus('CLOSED');               // 멈춘 뒤에는 아무것도 안 한다
  assert.equal(ft.timers.length, 0);
});

test('startWatch: 구독을 못 쓰거나 던지면 바로 10초 간격으로 묻는다 (간격은 바꿀 수 있다)', () => {
  const { startWatch } = common();
  for (const subscribe of [undefined, null, () => { throw new Error('x'); }]) {
    const ft = fakeTimers();
    let polls = 0;
    const w = startWatch({ subscribe, poll: () => { polls++; }, setTimer: ft.setTimer, clearTimer: ft.clearTimer });
    assert.equal(ft.timers.length, 1);
    assert.equal(ft.timers[0].ms, 10000);
    ft.timers[0].fn();
    assert.equal(polls, 1);
    w.stop();
    assert.deepEqual(ft.cleared, [1]);
  }
  const ft = fakeTimers();
  startWatch({ subscribe: null, poll() {}, intervalMs: 2500, setTimer: ft.setTimer, clearTimer: ft.clearTimer });
  assert.equal(ft.timers[0].ms, 2500);
});

test('startWatch: poll이 던지거나 거절해도 밖으로 새지 않는다', async () => {
  const { startWatch } = common();
  const ft = fakeTimers();
  const bad = [() => { throw new Error('a'); }, () => Promise.reject(new Error('b'))];
  for (const poll of bad) {
    const w = startWatch({ subscribe: null, poll, setTimer: ft.setTimer, clearTimer: ft.clearTimer });
    assert.doesNotThrow(() => ft.timers[ft.timers.length - 1].fn());
    w.stop();
  }
  await flush(); // 처리 안 된 거절이 있으면 테스트 러너가 실패로 잡는다
});

// ── 화면 (가짜 브라우저) ─────────────────────────────────────

test('설정이 비어 있으면 두 화면 모두 안내만 보이고 죽지 않는다', async () => {
  for (const page of ['customer', 'merchant'] as const) {
    let notice: unknown = null;
    const kj = { ready: false, showSetupNotice: (el: unknown) => { notice = el; } };
    const p = boot(page, kj);
    await flush();
    assert.equal(notice, p.$('setup'), page);
    if (page === 'customer') {
      assert.equal(p.$('text').disabled, true);
      assert.equal(p.$('sendBtn').disabled, true);
    }
  }
});

test('손님: 열면 로그인을 확인하고, 없는 대화(404)는 안내 후 새 대화로 연다', async () => {
  let loginCalls = 0;
  const paths: string[] = [];
  const kj = {
    ready: true, showSetupNotice() {},
    requireLogin: async () => { loginCalls++; return { id: 'u1', role: 'customer' }; },
    api: async (path: string) => {
      paths.push(path);
      if (path === '/api/quote/sessions') return [];
      throw Object.assign(new Error('대화를 찾지 못했어요'), { status: 404 });
    },
    onChange: () => () => {},
  };
  const p = boot('customer', kj, '?s=' + UUID);
  await flush();
  assert.equal(loginCalls, 1);
  assert.ok(paths.includes('/api/quote/sessions/' + UUID));
  assert.ok(!p.$('alert').textContent, '없는 대화는 조용히 새로 시작한다');
  assert.deepEqual(p.replaced, ['/quote/?dock=1&s=' + NEW_UUID]);
  assert.equal(p.$('text').disabled, false);
});

test('손님: 주소에 ?s가 없으면 새 UUID를 주소에 넣는다', async () => {
  const kj = {
    ready: true, requireLogin: async () => ({ id: 'u1' }),
    api: async () => [], onChange: () => () => {},
  };
  const p = boot('customer', kj, '');
  await flush();
  assert.deepEqual(p.replaced, ['/quote/?dock=1&s=' + NEW_UUID]);
  assert.ok(p.$('log').children.length > 0, '인사말');
});

function sendChat(p: any, text: string) {
  p.$('text').value = text;
  p.$('send').listeners.submit[0]({ preventDefault() {} });
}

test('손님: chat이 503이면 서버 문구를 알림에 보이고 입력 칸을 다시 연다', async () => {
  const kj = {
    ready: true, requireLogin: async () => ({ id: 'u1' }), onChange: () => () => {},
    api: async (path: string) => {
      if (path === '/api/quote/chat') throw Object.assign(new Error('서버 설정이 아직 끝나지 않았어요'), { status: 503 });
      return [];
    },
  };
  const p = boot('customer', kj);
  await flush();
  sendChat(p, '아기 원피스 만들고 싶어요');
  await flush();
  assert.equal(p.$('alert').textContent, '서버 설정이 아직 끝나지 않았어요');
  assert.equal(p.$('text').disabled, false);
  assert.equal(p.$('sendBtn').disabled, false);
});

test('손님: 409 읽기 전용 답이면 입력 칸을 잠그고 그 문구를 보인다', async () => {
  const RO = '견적을 요청한 대화는 이어 쓸 수 없어요';
  const kj = {
    ready: true, requireLogin: async () => ({ id: 'u1' }), onChange: () => () => {},
    api: async (path: string) => {
      if (path === '/api/quote/chat') throw Object.assign(new Error(RO), { status: 409 });
      return [];
    },
  };
  const p = boot('customer', kj);
  await flush();
  sendChat(p, '안녕하세요');
  await flush();
  assert.equal(p.$('alert').textContent, RO);
  assert.equal(p.$('text').disabled, true);
  assert.equal(p.$('lockNote').textContent, RO);
  assert.equal(p.$('lockNote').hidden, false);
});

const PAY_QUOTE = {
  id: 'QAB2C3D', productName: '리넨', status: 'awaiting_payment', requestedAt: '2026-12-11T01:00:00Z', orderId: 'OAB2C3D4E5F6',
  final: { buyMa: 2, pricePerMa: 5000, amount: 10000, readyIn: '내일' },
};
const PAY_ORDER = {
  id: 'OAB2C3D4E5F6', userId: 'u1', source: 'quote', quoteRequestId: 'QAB2C3D', totalAmount: 10000, status: 'pending_payment',
  createdAt: '2026-12-11T01:00:00Z', items: [],
};

/** 견적을 요청한 대화를 여는 손님 화면. 주문 목록·POST를 기록하는 가짜 서버 */
function payPage(o: { quote?: any; orders?: any[]; posts?: { path: string; body: unknown }[]; subs?: any[]; failPost?: Error } = {}) {
  const quote = o.quote ?? PAY_QUOTE;
  const posts = o.posts ?? [];
  const reads: string[] = [];
  const kj = {
    ready: true, requireLogin: async () => ({ id: 'u1' }),
    onChange: (table: string, filter: string, cb: unknown, st: unknown) => { (o.subs ?? []).push({ table, filter, cb, st }); return () => {}; },
    api: async (path: string, body?: unknown) => {
      if (body !== undefined) {
        posts.push({ path, body });
        if (o.failPost) throw o.failPost;
        return { ok: true };
      }
      reads.push(path);
      if (path === '/api/quote/sessions') return [{ id: UUID, title: '아기 원피스', updatedAt: 'x', quoteRequestId: quote.id }];
      if (path === '/api/quote/sessions/' + UUID) return { id: UUID, title: 't', quoteRequestId: quote.id, messages: [{ role: 'user', text: '[고객 확인 완료] 고른 원단: 리넨' }, { role: 'user', text: '원피스요' }, { role: 'assistant', text: '추천해 드려요' }] };
      if (path === '/api/quote/quotes/' + quote.id) return quote;
      if (path === '/api/shop/orders') return o.orders ?? [PAY_ORDER];
      throw new Error('예상 못한 호출 ' + path);
    },
  };
  const p = boot('customer', kj, '?s=' + UUID);
  return { p, posts, reads };
}
const payButton = (p: any) => findAll(p.$('log'), e => e.attrs && e.attrs['data-action'] === 'pay')[0];

test('손님: 견적을 요청한 대화를 열면 잠그고 견적 카드를 그리며 실시간을 구독하고, 결제 대기면 결제하기 버튼이 켜진다', async () => {
  const subs: any[] = [];
  const { p } = payPage({ subs });
  await flush();
  assert.equal(p.$('text').disabled, true);
  assert.equal(p.$('lockNote').textContent, '견적을 요청한 대화는 이어 쓸 수 없어요');
  const log = p.$('log');
  const texts = log.children.map(textOf);
  assert.ok(!texts.some((t: string) => t.includes('[고객 확인 완료]')), '서버가 넣은 확인 표시 글은 다시 그릴 때 감춘다');
  assert.ok(texts.includes('원피스요') && texts.includes('추천해 드려요'), '지난 글은 다시 그린다');
  assert.ok(texts.some((t: string) => t.includes('결제를 기다리고 있어요')));
  const pay = payButton(p);
  assert.ok(pay, '결제하기 버튼');
  assert.equal(pay.attrs['aria-disabled'], undefined);
  assert.equal(pay.disabled, false);
  assert.ok(!texts.some((t: string) => t.includes('결제는 곧 연결돼요')));
  assert.ok(button(log, '주문 취소'), '결제 전 주문은 취소할 수 있다');
  assert.equal(subs.length, 1);
  assert.equal(subs[0].table, 'quote_requests');
  assert.equal(subs[0].filter, 'id=eq.' + PAY_QUOTE.id);
  assert.equal(typeof subs[0].st, 'function', '구독 상태를 받아야 끊김을 알 수 있다');
  const item = findAll(p.$('sessionList'), e => e.tagName === 'BUTTON')[0];
  assert.equal(item.attrs['aria-current'], 'true');
});

test('손님: 주문을 못 찾으면 결제 버튼 없이 안내만 보인다', async () => {
  const { p } = payPage({ orders: [] });
  await flush();
  assert.equal(payButton(p), undefined);
  assert.ok(p.$('log').children.map(textOf).some((t: string) => t.includes('주문을 찾지 못했어요')));
});

test('손님: 토스 열쇠가 비었으면 결제 설정 안내만 하고 아무것도 부르지 않는다', async () => {
  const { p, posts, reads } = payPage();
  await flush();
  let tossCalls = 0;
  p.win.TossPayments = () => { tossCalls++; };
  const before = reads.length;
  p.win.KJ_CONFIG = { tossClientKey: '' };
  click(payButton(p));
  await flush();
  assert.equal(p.$('alert').textContent, '결제 설정이 필요해요');
  assert.equal(tossCalls, 0);
  assert.equal(reads.length, before, '주문을 다시 읽지도 않는다');
  assert.deepEqual(posts, []);
});

test('손님: live_ 열쇠는 거절한다', async () => {
  const { p } = payPage();
  await flush();
  let tossCalls = 0;
  p.win.TossPayments = () => { tossCalls++; };
  p.win.KJ_CONFIG = { tossClientKey: 'live_ck_abc' };
  click(payButton(p));
  await flush();
  assert.equal(p.$('alert').textContent, '시험용 결제 열쇠만 쓸 수 있어요');
  assert.equal(tossCalls, 0);
});

test('손님: 결제하기는 SDK를 한 번만 불러오고 주문 금액·번호·상품 이름으로 결제창을 연다', async () => {
  const { p } = payPage({ quote: { ...PAY_QUOTE, productName: '  리넨   혼방 ' } });
  await flush();
  const calls: { key: unknown; customer: unknown; req: unknown }[] = [];
  p.win.KJ_CONFIG = { tossClientKey: 'test_ck_abc' };
  click(payButton(p));
  await flush();
  // 스크립트 태그가 한 번 만들어졌다: 가짜 문서의 body에 붙는다
  const doc = p.document as any;
  const tags = doc.body.children.filter((c: any) => c.tagName === 'SCRIPT');
  assert.equal(tags.length, 1);
  assert.equal(tags[0].src, 'https://js.tosspayments.com/v2/standard');
  p.win.TossPayments = (key: unknown) => ({
    payment: (o: unknown) => ({ requestPayment: async (req: unknown) => { calls.push({ key, customer: o, req }); } }),
  });
  tags[0].listeners.load[0]();
  await flush();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].key, 'test_ck_abc');
  assert.deepEqual(plain(calls[0].customer), { customerKey: 'u1' });
  assert.deepEqual(plain(calls[0].req), {
    method: 'CARD', amount: { currency: 'KRW', value: 10000 }, orderId: 'OAB2C3D4E5F6', orderName: '리넨 혼방',
    successUrl: 'https://shop.test/pay/success.html', failUrl: 'https://shop.test/pay/fail.html',
  });
  click(payButton(p));
  await flush();
  assert.equal(calls.length, 2);
  assert.equal(doc.body.children.filter((c: any) => c.tagName === 'SCRIPT').length, 1, 'SDK는 한 번만 불러온다');
});

test('손님: 결제창 오류(창 닫기 등)는 그 문구를 알림에 보이고 버튼을 다시 연다', async () => {
  const { p } = payPage();
  await flush();
  p.win.KJ_CONFIG = { tossClientKey: 'test_ck_abc' };
  p.win.TossPayments = () => ({ payment: () => ({ requestPayment: async () => { throw Object.assign(new Error('사용자가 결제를 취소했어요'), { code: 'USER_CANCEL' }); } }) });
  const btn = payButton(p);
  click(btn);
  await flush();
  assert.equal(p.$('alert').textContent, '사용자가 결제를 취소했어요');
  assert.equal(btn.disabled, false);
});

test('손님: 결제 직전에 주문이 이미 결제·취소됐으면 결제창을 열지 않는다', async () => {
  const orders = [PAY_ORDER];
  const { p } = payPage({ orders });
  await flush();
  let tossCalls = 0;
  p.win.KJ_CONFIG = { tossClientKey: 'test_ck_abc' };
  p.win.TossPayments = () => { tossCalls++; return { payment: () => ({ requestPayment: async () => {} }) }; };
  orders[0] = { ...PAY_ORDER, status: 'paid' };
  click(payButton(p));
  await flush();
  assert.equal(tossCalls, 0);
  assert.equal(p.$('alert').textContent, '이미 결제됐거나 취소된 주문이에요');
});

test('손님: 주문 취소는 물어본 뒤에만 보내고, 취소하겠다고 하면 /api/shop/orders/:id/cancel', async () => {
  const { p, posts } = payPage();
  await flush();
  p.win.confirm = () => false;
  click(button(p.$('log'), '주문 취소'));
  await flush();
  assert.deepEqual(posts, []);
  let asked = '';
  p.win.confirm = (m: string) => { asked = m; return true; };
  click(button(p.$('log'), '주문 취소'));
  await flush();
  assert.equal(asked, '주문을 취소할까요?');
  assert.deepEqual(plain(posts), [{ path: '/api/shop/orders/OAB2C3D4E5F6/cancel', body: {} }]);
});

test('손님: 주문 취소가 409면 그 문구를 보인다', async () => {
  const { p } = payPage({ failPost: Object.assign(new Error('이미 결제됐거나 취소된 주문이에요'), { status: 409 }) });
  await flush();
  p.win.confirm = () => true;
  click(button(p.$('log'), '주문 취소'));
  await flush();
  assert.equal(p.$('alert').textContent, '이미 결제됐거나 취소된 주문이에요');
});

test('손님: 결제 뒤 품절로 불가가 된 견적은 환불 안내를 보이고 결제 버튼은 없다', async () => {
  const quote = { ...PAY_QUOTE, status: 'rejected', merchant: { kind: 'reject', reason: '품절' } };
  const { p } = payPage({ quote });
  await flush();
  const texts = p.$('log').children.map(textOf);
  assert.ok(texts.some((t: string) => t.includes('품절로 취소되어 환불됐어요')));
  assert.equal(payButton(p), undefined);
});

test('KJQuote 결제 판단: 열쇠 확인, 주문 이름, 주문 찾기, 환불 안내, 버튼 정하기', () => {
  const Q = common();
  assert.deepEqual(plain(Q.tossKeyCheck('')), { ok: false, message: '결제 설정이 필요해요' });
  assert.deepEqual(plain(Q.tossKeyCheck('   ')), { ok: false, message: '결제 설정이 필요해요' });
  assert.deepEqual(plain(Q.tossKeyCheck(undefined)), { ok: false, message: '결제 설정이 필요해요' });
  assert.deepEqual(plain(Q.tossKeyCheck('live_ck_x')), { ok: false, message: '시험용 결제 열쇠만 쓸 수 있어요' });
  assert.deepEqual(plain(Q.tossKeyCheck('abc')), { ok: false, message: '시험용 결제 열쇠만 쓸 수 있어요' });
  assert.deepEqual(plain(Q.tossKeyCheck(' test_ck_x ')), { ok: true, key: 'test_ck_x' });

  assert.equal(Q.orderNameOf('  리넨\n 혼방  '), '리넨 혼방');
  assert.equal(Q.orderNameOf(''), '원단 주문');
  assert.equal(Q.orderNameOf(null), '원단 주문');
  assert.equal(Array.from(Q.orderNameOf('가'.repeat(100))).length, 100);
  assert.equal(Q.orderNameOf('가'.repeat(100)), '가'.repeat(100));
  const long = Q.orderNameOf('나'.repeat(150));
  assert.equal(Array.from(long).length, 100);
  assert.ok(long.endsWith('…'));
  assert.equal(Array.from(Q.orderNameOf('😀'.repeat(120))).length, 100, '글자 단위로 자른다(이모지를 반으로 가르지 않는다)');

  const orders = [{ id: 'O1', quoteRequestId: 'Q9' }, { id: 'O2', quoteRequestId: 'Q1' }];
  assert.equal(Q.orderForQuote(orders, { id: 'Q1', orderId: 'O1' }).id, 'O1');
  assert.equal(Q.orderForQuote(orders, { id: 'Q1' }).id, 'O2');
  assert.equal(Q.orderForQuote(orders, { id: 'Q404' }), null);
  assert.equal(Q.orderForQuote(null, { id: 'Q1' }), null);

  const sold = { id: 'Q1', status: 'rejected', orderId: 'O1', merchant: { reason: '품절' } };
  assert.equal(Q.refundNote(sold), '품절로 취소되어 환불됐어요');
  assert.equal(Q.refundNote({ ...sold, orderId: undefined }), '', '주문이 없는(결제 전) 품절 거절은 환불이 아니다');
  assert.equal(Q.refundNote({ ...sold, merchant: { reason: '소량 판매 안 함' } }), '');
  assert.equal(Q.refundNote({ ...sold, status: 'preparing' }), '');

  const aw = { id: 'Q1', status: 'awaiting_payment', orderId: 'O1' };
  const plan = (q: unknown, o: unknown) => plain(Q.payPlan(q, o));
  assert.deepEqual(plan(aw, { status: 'pending_payment' }), { canPay: true, canCancelOrder: true, note: '' });
  assert.equal(plan(aw, undefined).canPay, false);
  assert.equal(plan(aw, null).canPay, false);
  assert.equal(plan(aw, { status: 'paid' }).canPay, false);
  assert.equal(plan(aw, { status: 'cancelled' }).canPay, false);
  assert.equal(plan({ ...aw, status: 'preparing' }, { status: 'pending_payment' }).canPay, false, '견적이 결제 대기가 아니면 켜지 않는다');
  assert.equal(plan(sold, { status: 'cancelled' }).note, '품절로 취소되어 환불됐어요');

  assert.deepEqual(plain(Q.itemView({ prepStatus: 'preparing' })), { visible: true, label: '준비 중', actions: true });
  assert.deepEqual(plain(Q.itemView({ prepStatus: 'ready' })), { visible: true, label: '준비 완료', actions: false });
  assert.deepEqual(plain(Q.itemView({ prepStatus: 'cancelled' })), { visible: true, label: '품절로 취소', actions: false });
  assert.equal(Q.itemView({ prepStatus: 'pending' }).visible, false);
  assert.equal(Q.itemView({ prepStatus: 'toString' }).visible, false);
});

const MERCHANT_USER = { id: 'm1', role: 'merchant', storeId: 's01', name: '김상인' };

test('상인: 로그인 안 했으면 requireLogin, 상인이 아니면 안내와 /login/ 링크만 (이동 없음)', async () => {
  let login = 0; const apiCalls: string[] = [];
  const base = { ready: true, requireLogin: async () => { login++; return null; }, api: async (p: string) => { apiCalls.push(p); return []; }, onChange: () => () => {} };
  boot('merchant', { ...base, user: async () => null });
  await flush();
  assert.equal(login, 1);

  login = 0;
  const p = boot('merchant', { ...base, user: async () => ({ id: 'c1', role: 'customer', storeId: null, name: '' }) });
  await flush();
  assert.equal(login, 0);
  assert.equal(p.$('gateText').textContent, '상인 계정으로 로그인해 주세요');
  assert.equal(p.$('gate').hidden, false);
  assert.deepEqual(apiCalls, []);
});

test('상인: 목록을 읽고 내 가게 필터로 견적과 주문 줄을 구독한다', async () => {
  const subs: any[] = [];
  const kj = {
    ready: true, user: async () => MERCHANT_USER, requireLogin: async () => MERCHANT_USER,
    api: async () => [],
    onChange: (t: string, f: string, cb: unknown, st: unknown) => { subs.push({ t, f, cb, st }); return () => {}; },
  };
  const p = boot('merchant', kj);
  await flush();
  assert.deepEqual(subs.map(x => [x.t, x.f]), [['quote_requests', 'store_id=eq.s01'], ['order_items', 'store_id=eq.s01']]);
  for (const x of subs) { assert.equal(typeof x.cb, 'function'); assert.equal(typeof x.st, 'function'); }
  assert.equal(p.$('emptyNote').hidden, false);
  assert.equal(p.$('ordersBox').hidden, false);
  assert.equal(p.$('emptyOrders').hidden, false);
});

const QUOTE_ROW = {
  id: 'QAB2C3D', customerName: '손님', productName: '리넨', itemText: '원피스', needMa: 2, buyMa: 2, pricePerMa: 5000, amount: 10000,
  belowMin: false, direct: false, status: 'requested', requestedAt: '2026-12-11T01:00:00Z', storeId: 's01',
};

test('상인: 수락 요청 본문 모양, 그리고 409 "이미 처리된 요청이에요"면 목록을 다시 읽고 문구를 보인다', async () => {
  const q = QUOTE_ROW;
  const posts: { path: string; body: unknown }[] = [];
  let listReads = 0;
  const kj = {
    ready: true, user: async () => MERCHANT_USER, requireLogin: async () => MERCHANT_USER, onChange: () => () => {},
    api: async (path: string, body?: unknown) => {
      if (body !== undefined) {
        posts.push({ path, body });
        throw Object.assign(new Error('이미 처리된 요청이에요'), { status: 409 });
      }
      if (path === '/api/shop/orders') return [];
      listReads++;
      return [q];
    },
  };
  const p = boot('merchant', kj);
  await flush();
  assert.equal(listReads, 1);
  const list = p.$('list');
  assert.equal(findAll(list, e => e.tagName === 'ARTICLE').length, 1);
  click(button(list, '수락'));
  click(button(list, '수락 확정'));
  await flush();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].path, '/api/quote/quotes/QAB2C3D/merchant');
  assert.equal((posts[0].body as any).kind, 'accept');
  assert.ok('readyIn' in (posts[0].body as any));
  assert.equal(p.$('alert').textContent, '이미 처리된 요청이에요');
  assert.equal(listReads, 2, '409 뒤에 목록을 다시 읽는다');
});

test('상인: 재제안 카드의 금액은 서버가 준 counterAmount다 (화면에서 곱하지 않는다)', async () => {
  const q = { ...QUOTE_ROW, status: 'countered', merchant: { kind: 'counter', buyMa: 1.5, pricePerMa: 3333, reason: '기타', readyIn: '오늘' }, counterAmount: 5000 };
  const kj = {
    ready: true, user: async () => MERCHANT_USER, requireLogin: async () => MERCHANT_USER, onChange: () => () => {},
    api: async (path: string) => (path === '/api/shop/orders' ? [] : [q]),
  };
  const p = boot('merchant', kj);
  await flush();
  const t = textOf(p.$('list'));
  assert.ok(t.includes('1.5마 · 5,000원') && t.includes('다시 제안을 보냈어요'), t);
  assert.ok(!t.includes('4,999'), t);
});

// ── 상인: 결제된 주문 ────────────────────────────────────────

const mItem = (id: string, prepStatus: string, o: Record<string, unknown> = {}) =>
  ({ id, orderId: 'OAB2C3D4E5F6', productId: 'P001', storeId: 's01', productName: '리넨', qtyMa: 2, pricePerMa: 5000, amount: 10000, prepStatus, ...o });
const mOrder = (items: unknown[], o: Record<string, unknown> = {}) =>
  ({ id: 'OAB2C3D4E5F6', source: 'quote', quoteRequestId: 'QAB2C3D', status: 'paid', createdAt: '2026-12-11T01:00:00Z', items, ...o });

function orderPage(o: { orders: () => any[]; fail?: Error; hold?: Promise<void> }) {
  const subs: any[] = [];
  const posts: { path: string; body: unknown }[] = [];
  const reads: string[] = [];
  const kj = {
    ready: true, user: async () => MERCHANT_USER, requireLogin: async () => MERCHANT_USER,
    onChange: (t: string, f: string, cb: unknown, st: unknown) => { subs.push({ t, f, cb, st }); return () => {}; },
    api: async (path: string, body?: unknown) => {
      if (body !== undefined) {
        posts.push({ path, body });
        if (o.hold) await o.hold;
        if (o.fail) throw o.fail;
        return { ok: true };
      }
      reads.push(path);
      if (path === '/api/shop/orders') return o.orders();
      return [];
    },
  };
  return { p: boot('merchant', kj), subs, posts, reads };
}

test('상인: 결제된 주문은 준비 중인 줄에만 버튼이 있고, 결제 전(pending) 줄은 보이지 않는다', async () => {
  const { p, reads } = orderPage({ orders: () => [
    mOrder([mItem('I1', 'preparing'), mItem('I2', 'ready'), mItem('I3', 'cancelled'), mItem('I4', 'pending')]),
    mOrder([mItem('I5', 'pending')], { id: 'OPENDING0001' }),
  ] });
  await flush();
  assert.ok(reads.includes('/api/shop/orders'));
  const box = p.$('orderList');
  assert.equal(findAll(box, e => e.tagName === 'ARTICLE').length, 1, '보일 줄이 없는 주문은 카드가 없다');
  assert.equal(findAll(box, e => e.className === 'row item').length, 3);
  assert.equal(findAll(box, e => e.tagName === 'BUTTON' && textOf(e) === '준비 완료').length, 1);
  assert.equal(findAll(box, e => e.tagName === 'BUTTON' && textOf(e) === '품절로 취소').length, 1);
  const text = textOf(box);
  assert.ok(text.includes('주문 번호OAB2C3D4E5F6') && text.includes('견적 번호QAB2C3D'));
  assert.ok(text.includes('준비 완료') && text.includes('품절로 취소') && text.includes('준비 중'));
  assert.equal(p.$('emptyOrders').hidden, true);
});

test('상인: 결제된 주문 카드에 출처(견적 주문 / 장바구니 주문)를 보이고, 장바구니 주문 줄에도 같은 버튼이 있다', async () => {
  const { p } = orderPage({ orders: () => [
    mOrder([mItem('I1', 'preparing')]),
    mOrder([mItem('I2', 'preparing', { productName: '면' }), mItem('I3', 'ready', { productName: '실크' })], { id: 'OCART2345678', source: 'cart', quoteRequestId: undefined }),
  ] });
  await flush();
  const cards = findAll(p.$('orderList'), e => e.tagName === 'ARTICLE');
  assert.equal(cards.length, 2);
  assert.ok(textOf(cards[0]).includes('견적 주문') && !textOf(cards[0]).includes('장바구니 주문'), textOf(cards[0]));
  assert.ok(textOf(cards[1]).includes('장바구니 주문') && !textOf(cards[1]).includes('견적 주문'), textOf(cards[1]));
  assert.ok(textOf(cards[1]).includes('주문 번호OCART2345678') && !textOf(cards[1]).includes('견적 번호'));
  assert.equal(findAll(cards[1], e => e.tagName === 'BUTTON' && textOf(e) === '준비 완료').length, 1);
  assert.equal(findAll(cards[1], e => e.tagName === 'BUTTON' && textOf(e) === '품절로 취소').length, 1);
});

test('견적 화면 HTML: common.js 다음에 customer.js. 결제창은 첫 화면이 열어서 여기서는 kj-pay.js 를 부르지 않는다', () => {
  const at = (src: string) => QUOTE_HTML.indexOf('src="' + src + '"');
  assert.ok(at('/quote/common.js') > 0 && at('/quote/common.js') < at('/quote/customer.js'));
  assert.equal(at('/js/kj-pay.js'), -1);
  assert.ok(!CUSTOMER.includes('js.tosspayments.com'), '결제창 불러오기는 kj-pay.js 한 곳에만 있다');
  assert.ok(MERCHANT_HTML.includes('결제된 주문'));
});

test('상인: 준비 완료 버튼은 /api/shop/order-items/:id/ready 로 보내고, 누르는 동안 버튼을 막고, 끝나면 목록을 다시 읽는다', async () => {
  let release!: () => void;
  const hold = new Promise<void>(r => { release = r; });
  let status = 'preparing';
  const { p, posts, reads } = orderPage({ orders: () => [mOrder([mItem('IAB2C3D4E5F6', status)])], hold });
  await flush();
  const ready = button(p.$('orderList'), '준비 완료');
  const soldout = button(p.$('orderList'), '품절로 취소');
  click(ready);
  await flush();
  assert.deepEqual(plain(posts), [{ path: '/api/shop/order-items/IAB2C3D4E5F6/ready', body: {} }]);
  assert.equal(ready.disabled, true);
  assert.equal(soldout.disabled, true);
  click(ready);           // 보내는 중에 또 누르면 무시
  await flush();
  assert.equal(posts.length, 1);
  const before = reads.filter(r => r === '/api/shop/orders').length;
  status = 'ready';
  release();
  await flush();
  assert.equal(reads.filter(r => r === '/api/shop/orders').length, before + 1);
  assert.equal(button(p.$('orderList'), '준비 완료'), undefined, '준비가 끝난 줄에는 버튼이 없다');
});

test('상인: 품절로 취소는 "환불돼요. 취소할까요?"를 묻고, 아니라고 하면 아무것도 보내지 않는다', async () => {
  const { p, posts } = orderPage({ orders: () => [mOrder([mItem('IAB2C3D4E5F6', 'preparing')])] });
  await flush();
  const asked: string[] = [];
  p.win.confirm = (m: string) => { asked.push(m); return false; };
  click(button(p.$('orderList'), '품절로 취소'));
  await flush();
  assert.deepEqual(asked, ['환불돼요. 취소할까요?']);
  assert.deepEqual(posts, []);
  p.win.confirm = (m: string) => { asked.push(m); return true; };
  click(button(p.$('orderList'), '품절로 취소'));
  await flush();
  assert.deepEqual(plain(posts), [{ path: '/api/shop/order-items/IAB2C3D4E5F6/soldout', body: {} }]);
  assert.equal(asked.length, 2);
});

test('상인: 409·502 문구는 알림에 보이고 목록을 다시 읽고 버튼이 다시 켜진다', async () => {
  for (const [status, msg] of [[409, '이미 처리된 요청이에요'], [502, '카드사에서 취소하지 못했어요']] as const) {
    const { p, reads } = orderPage({ orders: () => [mOrder([mItem('IAB2C3D4E5F6', 'preparing')])], fail: Object.assign(new Error(msg), { status }) });
    await flush();
    p.win.confirm = () => true;
    const before = reads.filter(r => r === '/api/shop/orders').length;
    click(button(p.$('orderList'), '품절로 취소'));
    await flush();
    assert.equal(p.$('alert').textContent, msg, String(status));
    assert.equal(reads.filter(r => r === '/api/shop/orders').length, before + 1, String(status));
    const again = button(p.$('orderList'), '품절로 취소');
    assert.equal(again.disabled, false, '실패하면 다시 누를 수 있다');
  }
});

test('상인: order_items 변화를 받으면 주문 목록을 다시 읽는다', async () => {
  let items = [mItem('I1', 'preparing')];
  const { p, subs } = orderPage({ orders: () => [mOrder(items)] });
  await flush();
  assert.equal(findAll(p.$('orderList'), e => e.tagName === 'ARTICLE').length, 1);
  items = [mItem('I1', 'preparing'), mItem('I9', 'preparing', { productName: '면' })];
  subs.find(x => x.t === 'order_items').cb();
  await flush();
  assert.equal(findAll(p.$('orderList'), e => e.className === 'row item').length, 2);
});

// ── 결제 결과 화면 (pay/pay.js) ──────────────────────────────

function payVm() {
  const { document } = fakeDom();
  const ctx = vm.createContext({ window: {}, document, location: { search: '' } });
  vm.runInContext(PAY, ctx);
  return (ctx as any).window.KJPay;
}

test('parsePayParams: 올바른 주소만 통과시키고 amount는 숫자로 바꾼다', () => {
  const { parsePayParams } = payVm();
  assert.deepEqual(plain(parsePayParams('?paymentKey=tgen_abc&orderId=OAB2C3D4E5F6&amount=10000')), { ok: true, paymentKey: 'tgen_abc', orderId: 'OAB2C3D4E5F6', amount: 10000 });
  assert.deepEqual(plain(parsePayParams('?amount=500&orderId=ABC-def_12&paymentKey=k%2Fk')), { ok: true, paymentKey: 'k/k', orderId: 'ABC-def_12', amount: 500 });
  const bad = { ok: false, message: '결제 정보가 올바르지 않아요' };
  const base = 'paymentKey=pk&orderId=OAB2C3D4E5F6&amount=10000';
  for (const search of [
    '', '?', '?' + base.replace('paymentKey=pk&', ''), '?' + base.replace('orderId=OAB2C3D4E5F6&', ''), '?' + base.replace('&amount=10000', ''),
    '?paymentKey=&orderId=OAB2C3D4E5F6&amount=10000',
    '?paymentKey=' + 'k'.repeat(201) + '&orderId=OAB2C3D4E5F6&amount=10000',
    '?paymentKey=pk&orderId=SHORT&amount=10000',
    '?paymentKey=pk&orderId=' + 'A'.repeat(65) + '&amount=10000',
    '?paymentKey=pk&orderId=OAB2C3D4E5F6%2F..&amount=10000',
    '?paymentKey=pk&orderId=OAB2C3D4E5F6&amount=0',
    '?paymentKey=pk&orderId=OAB2C3D4E5F6&amount=-5',
    '?paymentKey=pk&orderId=OAB2C3D4E5F6&amount=1.5',
    '?paymentKey=pk&orderId=OAB2C3D4E5F6&amount=1e3',
    '?paymentKey=pk&orderId=OAB2C3D4E5F6&amount=010',
    '?paymentKey=pk&orderId=OAB2C3D4E5F6&amount=abc',
    '?paymentKey=pk&orderId=OAB2C3D4E5F6&amount=99999999999999999999',
    '?paymentKey=%E0%A4%A&orderId=OAB2C3D4E5F6&amount=1',
  ]) assert.deepEqual(plain(parsePayParams(search)), bad, search);
  assert.deepEqual(plain(parsePayParams(undefined)), bad);
  assert.equal(parsePayParams('?paymentKey=' + 'k'.repeat(200) + '&orderId=OAB2C3D4E5F6&amount=1').ok, true, '200자까지는 된다');
});

test('parseFailParams: code와 message를 그대로(너무 길면 잘라서) 돌려준다', () => {
  const { parseFailParams } = payVm();
  assert.deepEqual(plain(parseFailParams('?code=PAY_PROCESS_CANCELED&message=%EC%82%AC%EC%9A%A9%EC%9E%90%EA%B0%80+%EC%B7%A8%EC%86%8C%ED%96%88%EC%96%B4%EC%9A%94&orderId=O1')), { code: 'PAY_PROCESS_CANCELED', message: '사용자가 취소했어요' });
  assert.deepEqual(plain(parseFailParams('')), { code: '', message: '' });
  assert.equal(parseFailParams('?message=' + 'a'.repeat(500)).message.length, 300);
});

function payPageBoot(page: 'success' | 'fail', search: string, kj?: KJStub) {
  const { document, els } = fakeDom();
  document.body.attrs['data-page'] = page;
  const location = { search, pathname: '/pay/' + page + '.html' };
  const ctx = vm.createContext({ window: { KJ: kj }, document, location, console });
  vm.runInContext(PAY, ctx);
  return { $: (id: string) => document.getElementById(id), els };
}
const GOOD = '?paymentKey=pk_test_1&orderId=OAB2C3D4E5F6&amount=10000';

test('결제 완료 화면: 로그인 확인 뒤 승인 요청을 한 번만 보내고, 성공하면 "결제가 끝났어요"와 대화 링크', async () => {
  const calls: { path: string; body?: unknown }[] = [];
  let login = 0;
  const kj = {
    ready: true, requireLogin: async () => { login++; return { id: 'u1' }; },
    api: async (path: string, body?: unknown) => {
      calls.push({ path, body });
      if (path === '/api/shop/payments/confirm') return { ok: true, order: { id: 'OAB2C3D4E5F6', quoteRequestId: 'QAB2C3D', status: 'paid' } };
      if (path === '/api/quote/quotes/QAB2C3D') return { id: 'QAB2C3D', sessionId: UUID };
      throw new Error('예상 못한 호출 ' + path);
    },
  };
  const p = payPageBoot('success', GOOD, kj);
  await flush();
  assert.equal(login, 1);
  assert.deepEqual(plain(calls[0]), { path: '/api/shop/payments/confirm', body: { paymentKey: 'pk_test_1', orderId: 'OAB2C3D4E5F6', amount: 10000 } });
  assert.equal(calls.filter(c => c.path === '/api/shop/payments/confirm').length, 1);
  assert.equal(p.$('resultTitle').textContent, '결제가 끝났어요');
  assert.equal(p.$('backLink').attrs.href, '/?quote=1&s=' + UUID);
  assert.equal(p.$('alert').textContent, '');
});

test('결제 완료 화면: 주문에서 대화를 못 찾으면 /quote/ 로 돌아가게 한다', async () => {
  const kj = {
    ready: true, requireLogin: async () => ({ id: 'u1' }),
    api: async (path: string) => {
      if (path === '/api/shop/payments/confirm') return { ok: true, order: { id: 'OAB2C3D4E5F6', source: 'quote', status: 'paid' } };
      throw new Error('부르면 안 돼요 ' + path);
    },
  };
  const p = payPageBoot('success', GOOD, kj);
  await flush();
  assert.equal(p.$('resultTitle').textContent, '결제가 끝났어요');
  assert.equal(p.$('backLink').attrs.href, '/?quote=1');
});

test('결제 완료 화면: 장바구니 주문이면(승인 응답의 source) 주문 내역(/cart/#orders) 링크이고 견적을 읽지 않는다', async () => {
  const calls: string[] = [];
  const kj = {
    ready: true, requireLogin: async () => ({ id: 'u1' }),
    api: async (path: string) => {
      calls.push(path);
      if (path === '/api/shop/payments/confirm') return { ok: true, order: { id: 'OAB2C3D4E5F6', source: 'cart', quoteRequestId: 'QAB2C3D', status: 'paid' } };
      throw new Error('부르면 안 돼요 ' + path);
    },
  };
  // 주소에 무엇이 있어도 응답으로 정한다
  const p = payPageBoot('success', GOOD + '&source=quote', kj);
  await flush();
  assert.deepEqual(calls, ['/api/shop/payments/confirm']);
  assert.equal(p.$('resultTitle').textContent, '결제가 끝났어요');
  assert.equal(p.$('backLink').attrs.href, '/cart/#orders');
  assert.equal(p.$('backLink').textContent, '주문 내역 보기');
  assert.ok(!p.$('resultText').textContent.includes('견적'), p.$('resultText').textContent);
});

test('결제 완료 화면: 견적 주문이면 링크 글자는 견적 화면 그대로다', async () => {
  const kj = {
    ready: true, requireLogin: async () => ({ id: 'u1' }),
    api: async (path: string) => {
      if (path === '/api/shop/payments/confirm') return { ok: true, order: { id: 'OAB2C3D4E5F6', source: 'quote', quoteRequestId: 'QAB2C3D', status: 'paid' } };
      if (path === '/api/quote/quotes/QAB2C3D') return { id: 'QAB2C3D', sessionId: UUID };
      throw new Error('예상 못한 호출 ' + path);
    },
  };
  const p = payPageBoot('success', GOOD, kj);
  await flush();
  assert.equal(p.$('backLink').attrs.href, '/?quote=1&s=' + UUID);
  assert.notEqual(p.$('backLink').textContent, '장바구니로 돌아가기');
});

test('결제 완료 화면: 서버가 거절하면 그 문구를 보이고, 승인은 한 번만 보낸다', async () => {
  let confirms = 0;
  const kj = {
    ready: true, requireLogin: async () => ({ id: 'u1' }),
    api: async (path: string) => { if (path === '/api/shop/payments/confirm') confirms++; throw Object.assign(new Error('결제 금액이 주문과 달라요'), { status: 400 }); },
  };
  const p = payPageBoot('success', GOOD, kj);
  await flush();
  assert.equal(confirms, 1);
  // 주문 목록도 못 읽으면 돌아갈 곳은 기본값(/quote/)이다
  assert.equal(p.$('backLink').attrs.href, '/?quote=1');
  assert.equal(p.$('alert').textContent, '결제 금액이 주문과 달라요');
  assert.equal(p.$('alert').hidden, false);
  assert.notEqual(p.$('resultTitle').textContent, '결제가 끝났어요');
});

test('결제 완료 화면: 주소가 잘못되면 서버를 부르지 않고 안내한다', async () => {
  let apiCalls = 0;
  const kj = { ready: true, requireLogin: async () => ({ id: 'u1' }), api: async () => { apiCalls++; return {}; } };
  const p = payPageBoot('success', '?paymentKey=pk&orderId=x&amount=1', kj);
  await flush();
  assert.equal(apiCalls, 0);
  assert.equal(p.$('alert').textContent, '결제 정보가 올바르지 않아요');
});

test('결제 완료 화면: 로그인 안 했으면 아무것도 보내지 않고, 설정이 비었으면 안내만 한다', async () => {
  let apiCalls = 0;
  payPageBoot('success', GOOD, { ready: true, requireLogin: async () => null, api: async () => { apiCalls++; return {}; } });
  await flush();
  assert.equal(apiCalls, 0);
  let notice: unknown = null;
  const p = payPageBoot('success', GOOD, { ready: false, showSetupNotice: (el: unknown) => { notice = el; } });
  await flush();
  assert.equal(notice, p.$('setup'));
});

test('결제 완료 화면: 승인이 실패해도 서버의 주문 목록에서 그 주문이 장바구니 주문이면 장바구니로 돌아가는 링크', async () => {
  const calls: string[] = [];
  const kj = {
    ready: true, requireLogin: async () => ({ id: 'u1' }),
    api: async (path: string) => {
      calls.push(path);
      if (path === '/api/shop/payments/confirm') throw Object.assign(new Error('장바구니를 다시 확인해 주세요'), { status: 409 });
      if (path === '/api/shop/orders') return [{ id: 'OZZZZZZZZZZZ', source: 'quote' }, { id: 'OAB2C3D4E5F6', source: 'cart' }];
      throw new Error('부르면 안 돼요 ' + path);
    },
  };
  const p = payPageBoot('success', GOOD, kj);
  await flush();
  assert.deepEqual(calls, ['/api/shop/payments/confirm', '/api/shop/orders']);
  assert.equal(p.$('alert').textContent, '장바구니를 다시 확인해 주세요');
  assert.equal(p.$('backLink').attrs.href, '/cart/');
  assert.equal(p.$('backLink').textContent, '장바구니로 돌아가기');
});

test('결제 실패 화면: 로그인돼 있으면 주소의 orderId를 서버 주문 목록에서 찾아 장바구니 주문이면 장바구니로 돌려보낸다', async () => {
  const calls: string[] = [];
  const kj = {
    ready: true, user: async () => ({ id: 'u1' }), requireLogin: async () => { throw new Error('로그인으로 보내면 안 돼요'); },
    api: async (path: string) => { calls.push(path); if (path === '/api/shop/orders') return [{ id: 'OAB2C3D4E5F6', source: 'cart' }]; throw new Error('x'); },
  };
  const p = payPageBoot('fail', '?code=PAY_PROCESS_CANCELED&message=x&orderId=OAB2C3D4E5F6', kj);
  await flush();
  // 장바구니 주문이면 결제 대기 주문을 취소한다(주문 내역에 "결제를 기다리고 있어요"로 남지 않게). 취소가 거절돼도 화면은 그대로
  assert.deepEqual(calls, ['/api/shop/orders', '/api/shop/orders/OAB2C3D4E5F6/cancel']);
  assert.equal(p.$('backLink').attrs.href, '/cart/');
  assert.equal(p.$('backLink').textContent, '장바구니로 돌아가기');
  assert.ok(p.$('failHint').textContent.includes('장바구니'), p.$('failHint').textContent);
});

test('결제 실패 화면: 주문을 못 찾거나(목록에 없음·읽기 실패·로그인 안 함·주소에 orderId 없음) 견적 주문이면 /quote/ 그대로', async () => {
  const cases: [string, any][] = [
    ['?orderId=OAB2C3D4E5F6', { ready: true, user: async () => ({ id: 'u1' }), api: async () => [{ id: 'OOTHER000000', source: 'cart' }] }],
    ['?orderId=OAB2C3D4E5F6', { ready: true, user: async () => ({ id: 'u1' }), api: async () => { throw new Error('down'); } }],
    ['?orderId=OAB2C3D4E5F6', { ready: true, user: async () => null, api: async () => { throw new Error('부르면 안 돼요'); } }],
    ['?code=X', { ready: true, user: async () => ({ id: 'u1' }), api: async () => { throw new Error('부르면 안 돼요'); } }],
    ['?orderId=OAB2C3D4E5F6', { ready: true, user: async () => ({ id: 'u1' }), api: async (path: string) => { if (path !== '/api/shop/orders') throw new Error('견적 주문은 취소하면 안 돼요'); return [{ id: 'OAB2C3D4E5F6', source: 'quote' }]; } }],
  ];
  for (const [search, kj] of cases) {
    const p = payPageBoot('fail', search, kj);
    await flush();
    assert.equal(p.$('backLink').attrs.href ?? '/?quote=1', '/?quote=1', search);
    assert.notEqual(p.$('backLink').textContent, '장바구니로 돌아가기', search);
  }
});

test('결제 실패 화면 HTML: 서버에 물을 수 있게 kj-client.js를 pay.js 앞에서 불러오고 안내 문단에 id가 있다', () => {
  const html = readFileSync(new URL('../../웹사이트/pay/fail.html', import.meta.url), 'utf8');
  const at = (src: string) => html.indexOf(`<script src="${src}"></script>`);
  assert.ok(at('/js/kj-config.js') > 0 && at('/js/kj-config.js') < at('/js/kj-client.js') && at('/js/kj-client.js') < at('/pay/pay.js'));
  assert.ok(html.includes('id="failHint"'));
});

test('결제 실패 화면: 주소의 message 는 보여 주지 않고, code 에 맞는 우리 글만 보인다 (남이 꾸민 안내를 못 띄우게)', () => {
  const p = payPageBoot('fail', '?code=PAY_PROCESS_CANCELED&message=%3Cb%3E%EC%B7%A8%EC%86%8C%3C%2Fb%3E');
  assert.equal(p.$('alert').textContent, '결제를 취소했어요');
  assert.equal(p.$('failCode').textContent, '오류 코드: PAY_PROCESS_CANCELED');
  assert.equal(p.$('failCode').hidden, false);
  const none = payPageBoot('fail', '');
  assert.equal(none.$('alert').textContent, '결제를 마치지 못했어요');
  assert.equal(none.$('failCode').hidden, true);
});

test('화면 코드는 innerHTML 등 마크업 해석을 쓰지 않는다 (견적 화면과 결제 화면 모두)', () => {
  const dir = new URL('../../웹사이트/pay/', import.meta.url);
  const payFiles = readdirSync(dir).filter(f => f.endsWith('.js')).map(f => ['pay/' + f, readFileSync(new URL(f, dir), 'utf8')]);
  assert.ok(payFiles.length >= 1, 'pay/*.js를 찾았다');
  for (const [name, src] of [['common.js', COMMON], ['customer.js', CUSTOMER], ['merchant.js', MERCHANT], ['js/kj-pay.js', KJPAY], ...payFiles]) {
    assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(src), name);
  }
});

test('상인: 빈 목록 안내가 화면에서 빠진 뒤(id로 못 찾음)에도 다음 갱신에서 오류가 나지 않는다', async () => {
  const subs: any[] = [];
  let quotes: any[] = [];
  const kj = {
    ready: true, user: async () => MERCHANT_USER, requireLogin: async () => MERCHANT_USER,
    api: async (path: string) => (path.includes('order') ? [] : quotes),
    onChange: (t: string, _f: string, cb: () => void) => { subs.push({ t, cb }); return () => {}; },
  };
  const p = boot('merchant', kj);
  await flush();
  const note = p.$('emptyNote');
  const list = p.$('list');
  // 진짜 브라우저처럼: 목록에서 빠진 안내는 id로 찾아도 없다(null)
  const real = p.document.getElementById.bind(p.document);
  p.document.getElementById = (id: string) =>
    id === 'emptyNote' && !list.children.includes(note) ? null : real(id);
  const refresh = subs.find(x => x.t === 'quote_requests').cb;
  quotes = [{ id: 'QNOTE01', status: 'requested', customerName: '손님', storeId: 's01', productId: 'P001', createdAt: '2026-12-14T00:00:00Z', quantity: { requiredMa: 1, purchaseMa: 1 }, amount: 5000, product: { name: '원단', pricePerMa: 5000 } }];
  await refresh(); await flush();
  assert.equal(list.children.includes(note), false, '카드가 들어오면 안내는 목록에서 빠진다');
  quotes = [{ ...quotes[0], status: 'accepted' }];
  await refresh(); await flush();
  assert.equal(String(p.$('alert').textContent || ''), '', '두 번째 갱신에서 오류 안내가 뜨면 안 된다');
  quotes = [];
  await refresh(); await flush();
  assert.equal(list.children.includes(note), true, '목록이 비면 안내가 돌아온다');
  assert.equal(note.hidden, false);
});

test('productView: 상품 한 줄을 상품 보기 창의 값으로 바꾸고 빈 칸은 뺀다', () => {
  const { productView } = common();
  const v = productView({
    id: 'QL-000001', name: '하늘색 면 거즈', price_per_ma: 12000, sell_unit_ma: 1, min_ma: 3, material: '면', blend: '면 100%',
    width_cm: 140, thickness: '얇음', color: '하늘색', pattern: '무지', uses: ['아기 옷', '옷'], wash: null, tags: [],
    intro: '색상 3가지', thumb_path: 'S01/QL-000001.jpg', in_stock: true,
  }, '한올상회 (가상)');
  assert.equal(v.name, '하늘색 면 거즈');
  assert.equal(v.priceText, '12,000원 / 1마');
  assert.equal(v.thumbPath, 'S01/QL-000001.jpg');
  assert.equal(v.soldOut, false);
  assert.deepEqual(plain(v.facts), [
    ['가게', '한올상회 (가상)'], ['소재', '면 100%'], ['폭', '140cm'], ['두께', '얇음'], ['색', '하늘색'], ['무늬', '무지'],
    ['용도', '아기 옷, 옷'], ['최소 주문', '3마부터 (1마 단위)'],
  ]);
  assert.equal(productView(undefined, ''), null);
  const bare = productView({ id: 'P1', name: 'x', in_stock: false }, undefined);
  assert.equal(bare.priceText, '가격 문의');
  assert.equal(bare.soldOut, true);
  assert.deepEqual(plain(bare.facts), []);
});

test('손님: 대화를 다시 열면 서버가 준 추천 카드를 그리고, 이미 고른 원단은 표시해 둔다', async () => {
  const card = { type: 'recommend', conditions: { use: '아기 옷' }, items: [{ productId: 'P001', name: '리넨 내추럴', matched: ['용도: 아기 옷'] }, { productId: 'P002', name: '면 아사', matched: [] }] };
  const kj = {
    ready: true, requireLogin: async () => ({ id: 'u1' }), onChange: () => () => {},
    api: async (path: string) => {
      if (path === '/api/quote/sessions') return [{ id: UUID, title: '아기 옷', updatedAt: 'x' }];
      if (path === '/api/quote/sessions/' + UUID) return { id: UUID, title: 't', messages: [{ role: 'user', text: '아기 옷이요' }, { role: 'assistant', text: '추천해 드려요' }], cards: [card], selectedProductIds: ['P002'] };
      throw new Error('예상 못한 호출 ' + path);
    },
  };
  const p = boot('customer', kj, '?s=' + UUID);
  await flush();
  const log = p.$('log');
  const texts = log.children.map(textOf);
  assert.ok(texts.some((t: string) => t.includes('추천 원단') && t.includes('리넨 내추럴') && t.includes('면 아사')), '추천 카드가 다시 보인다');
  const boxes = findAll(log, e => e.tagName === 'INPUT' && e.attrs && e.attrs.type === 'checkbox');
  // 잠금(disabled)은 가짜 화면이 흉내 내지 못해서 브라우저에서 확인해요
  assert.deepEqual(boxes.map((b: any) => [b.attrs.value, !!b.checked]), [['P001', false], ['P002', true]]);
  assert.equal(p.$('text').disabled, false, '대화는 이어 쓸 수 있다');
});

test('손님 견적 창: 상인 계정이면 대화를 열지 않고 손님 계정으로 물어보라고 한다', () => {
  assert.match(CUSTOMER, /u\.role !== 'admin' && u\.role !== 'merchant'\) return u;/);
  assert.match(CUSTOMER, /merchant: \['kwon-stand', '지금은 상인 계정이에요'/);
});

test('손님 견적 창: 입력 칸의 최댓값이 서버와 같다', () => {
  const server = readFileSync(new URL('../src/routes/quote.ts', import.meta.url), 'utf8');
  assert.match(server, /upTo\(label, 1000, 'cm'\)/);
  assert.match(server, /upTo\('개수는', 100, '개'\)/);
  assert.match(server, /upTo\('필요한 양은', 10000, 'cm'\)/);
  assert.match(CUSTOMER, /LIMIT = \{ size: \[1000, ''\], count: \[100, '개'\], widthCm: \[1000, 'cm'\]/);
  assert.match(CUSTOMER, /MAX_NEED_CM = 10000;/);
});

test('손님: 첫 화면에서 종류를 고르면 아직 말하지 않은 대화에서만 그 목록의 원단을 먼저 추천한다 (2026-12-17 사용자)', async () => {
  const rows = [['A', ['아기 옷', '소품'], true], ['B', ['소품'], true], ['C', ['아기 옷'], false], ['F', ['옷'], true], ['D', ['아기 옷'], true], ['E', ['아기 옷'], true]]
    .map(([id, uses, in_stock]) => ({ id, store_id: 'S1', name: '원단' + id, uses, in_stock, price_per_ma: 1000 }));
  const calls: any[] = [];
  const kj = {
    ready: true, requireLogin: async () => ({ id: 'u1' }), onChange: () => () => {},
    sb: { from: (t: string) => ({ select: async () => ({ data: t === 'stores' ? [{ id: 'S1', name: '한올상회' }] : rows }) }) },
    api: async (path: string, body: any) => { calls.push([path, plain(body ?? null)]); return path.endsWith('/sessions') ? [] : path.endsWith('/chat') ? { text: '네', cards: [] } : {}; },
  };
  const p = boot('customer', kj);
  await flush();
  const log = () => textOf(p.$('log'));
  const names = () => [...new Set(log().match(/원단[A-F]/g) ?? [])];
  assert.match(log(), /안녕하세요, 디자이너 권이에요/);

  p.see({ label: '니트·다이마루', ids: ['A', 'B', 'C', 'F', 'D', 'E'] });
  assert.match(log(), /‘니트·다이마루’ 원단을 보고 계시네요/);
  assert.deepEqual(names(), ['원단A', '원단B', '원단D'], '품절(C)과 계산되는 제품에 안 맞는 원단(F)은 빼고 앞에서 세 개');
  assert.deepEqual(findAll(p.$('log'), e => e.attrs?.['aria-pressed'] !== undefined).map(textOf), ['아기 원피스', '파우치'], '맞는 원단이 있는 제품만');
  click(button(p.$('log'), '아기 원피스')); await flush();
  assert.deepEqual(names(), ['원단A', '원단D', '원단E'], '만들 것을 고르면 그 용도만');
  assert.equal(calls.some(c => c[0].endsWith('/chat')), false, '추천만 볼 때는 AI 를 부르지 않는다');

  p.see(null);
  assert.match(log(), /안녕하세요, 디자이너 권이에요/, '조건을 지우면 첫인사로');

  p.see({ label: '니트·다이마루', ids: ['D'] });
  click(button(p.$('log'), '아기 원피스')); await flush();
  click(button(p.$('log'), '이 원단으로 묻기')); await flush();
  assert.deepEqual(calls.find(c => c[0] === '/api/quote/select')[1].productIds, ['D']);
  assert.match(log(), /만들 제품: 아기 원피스사이즈\(키\)개수/, '크기 칸을 바로 보여 준다');
  assert.equal(calls.some(c => c[0].endsWith('/chat')), false);

  const before = log();
  p.see({ label: '면·데님', ids: ['A'] });
  assert.equal(log(), before, '하던 대화에는 끼어들지 않는다');
});

test('견적 창이 권하는 제품은 필요한 양을 계산할 수 있는 것뿐이다 (2026-12-17 사용자)', () => {
  const rules = JSON.parse(readFileSync(new URL('../data/rules.json', import.meta.url), 'utf8'));
  const items = ['clothes', 'flat', 'curtain'].flatMap(k => Object.keys(rules[k]));
  const make = vm.runInNewContext(/  function usedFor[\s\S]*?\n  var MAKE = \[[\s\S]*?\n  \];/.exec(CUSTOMER)![0] + ' MAKE') as [string, (p: any) => boolean, string, string][];
  assert.deepEqual(plain(make.map(m => m[0])).sort(), items.sort());
  for (const m of make) assert.ok(m[0] in rules[m[3]], m[0]);
  const fits = (p: any) => plain(make.filter(m => m[1](p)).map(m => m[0]));
  assert.deepEqual(fits({ name: '하늘색 면 거즈', uses: ['소품'], material: '면', thickness: '얇음' }), ['파우치', '손수건']);
  assert.deepEqual(fits({ name: '베이지 린넨 평직', uses: ['소품'], material: '린넨', thickness: '보통' }), ['파우치', '식탁보']);
  assert.deepEqual(fits({ name: '블랙 폴리에스터 플리스', uses: ['침구'], material: '폴리에스터', thickness: '두꺼움' }), ['무릎담요']);
  assert.deepEqual(fits({ name: '실버 폴리에틸렌 타이벡', uses: ['소품'], material: '폴리에틸렌', thickness: '보통' }), ['파우치'], '소품 용도라도 식탁보·손수건은 아니다');
  assert.doesNotMatch(CUSTOMER, /suggest\(\[[^\]]*앞치마/);
  // 말로 물었을 때(서버 ITEM_FABRICS)와 같은 원단을 권한다
  const cat = JSON.parse(readFileSync(new URL('../../웹사이트/data/catalog.json', import.meta.url), 'utf8'));
  const names: string[] = (Array.isArray(cat) ? cat : cat.products ?? cat.fabrics ?? cat.items).map((f: any) => f.name);
  assert.ok(names.length > 100);
  for (const [item, kind] of Object.entries(ITEM_FABRICS)) {
    const mine = make.find(m => m[0] === item)![1];
    for (const name of names) for (const material of ['면', '린넨', '폴리에스터']) for (const thickness of ['얇음', '보통', '두꺼움']) for (const uses of [['소품'], ['침구']]) {
      const p = { name, material, thickness, uses } as any;
      assert.equal(mine(p), kind.fits(p), `${item}: ${name}`);
    }
  }
});

test('첫 화면은 견적 창에 광고와 품절을 뺀 목록을 알려 준다', () => {
  const main = readFileSync(new URL('../../웹사이트/js/main.js', import.meta.url), 'utf8');
  assert.match(main, /KJDock\.see\(tags\.length \? \{[^\n]*!f\.soldOut && !state\.adIds\.has\(f\.id\)/);
});

test('대화가 길어져도 말풍선과 카드가 눌려 겹치지 않는다 (2026-12-17 사용자)', () => {
  const css = readFileSync(new URL('../../웹사이트/quote/kwon.css', import.meta.url), 'utf8');
  assert.match(css, /\.kq #log > \* \{ flex: none; \}/);
});
