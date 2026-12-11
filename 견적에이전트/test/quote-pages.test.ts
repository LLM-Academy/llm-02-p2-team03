import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { STATUS_LABEL } from '../src/quote/transitions.ts';

const read = (name: string) => readFileSync(new URL(`../../웹사이트/quote/${name}`, import.meta.url), 'utf8');
const COMMON = read('common.js');
const CUSTOMER = read('customer.js');
const MERCHANT = read('merchant.js');

const plain = (v: unknown) => JSON.parse(JSON.stringify(v));
const flush = async () => { for (let i = 0; i < 12; i++) await new Promise(r => setImmediate(r)); };

// ── 가짜 브라우저 ────────────────────────────────────────────

function fakeDom() {
  const els = new Map<string, any>();
  const mk = (tag = 'div'): any => {
    const e: any = {
      nodeType: 1, tagName: String(tag).toUpperCase(), children: [], style: {}, hidden: false, textContent: '', value: '',
      className: '', disabled: false, listeners: {} as Record<string, any[]>, attrs: {} as Record<string, string>,
      addEventListener(t: string, f: any) { (e.listeners[t] ??= []).push(f); },
      append(...n: any[]) { e.children.push(...n); },
      replaceChildren(...n: any[]) { e.children = n; },
      setAttribute(k: string, v: string) { e.attrs[k] = v; },
      removeAttribute(k: string) { delete e.attrs[k]; },
      querySelectorAll: () => [], focus() {}, remove() {},
    };
    return e;
  };
  const document = {
    getElementById(id: string) { if (!els.has(id)) els.set(id, mk()); return els.get(id); },
    createElement: mk,
    createTextNode: (t: string) => ({ nodeType: 3, textContent: t }),
    body: mk('body'),
  };
  return { document, els };
}

const textOf = (n: any): string => (n.nodeType === 3 ? n.textContent : (n.children ?? []).map(textOf).join(''));
function findAll(root: any, pred: (e: any) => boolean, out: any[] = []) {
  if (root.nodeType === 1 && pred(root)) out.push(root);
  for (const c of root.children ?? []) findAll(c, pred, out);
  return out;
}
const button = (root: any, label: string) => findAll(root, e => e.tagName === 'BUTTON' && textOf(e) === label)[0];
const click = (el: any) => el.listeners.click[0]({ preventDefault() {} });

const UUID = '3f2b8c1e-9d4a-4b6f-8a7e-1c2d3e4f5a6b';
const NEW_UUID = '0a1b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d';

type KJStub = Record<string, any>;
function boot(page: 'customer' | 'merchant', kj: KJStub, search = '') {
  const { document, els } = fakeDom();
  const replaced: string[] = [];
  const location = { pathname: '/quote/', search, href: '' };
  const history = { replaceState: (_a: unknown, _b: unknown, url: string) => { replaced.push(url); } };
  const win: any = { KJ: kj, location };
  const ctx = vm.createContext({
    window: win, document, location, history, console, setTimeout, clearTimeout, setInterval, clearInterval,
    crypto: { randomUUID: () => NEW_UUID },
  });
  vm.runInContext(COMMON, ctx);
  vm.runInContext(page === 'customer' ? CUSTOMER : MERCHANT, ctx);
  return { els, replaced, win, $: (id: string) => document.getElementById(id) };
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
  assert.equal(p.$('alert').textContent, '대화를 찾지 못했어요');
  assert.equal(p.$('alert').hidden, false);
  assert.deepEqual(p.replaced, ['/quote/?s=' + NEW_UUID]);
  assert.equal(p.$('text').disabled, false);
});

test('손님: 주소에 ?s가 없으면 새 UUID를 주소에 넣는다', async () => {
  const kj = {
    ready: true, requireLogin: async () => ({ id: 'u1' }),
    api: async () => [], onChange: () => () => {},
  };
  const p = boot('customer', kj, '');
  await flush();
  assert.deepEqual(p.replaced, ['/quote/?s=' + NEW_UUID]);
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

test('손님: 견적을 요청한 대화를 열면 잠그고 견적 카드를 그리며 실시간을 구독한다 (결제 버튼은 자리만)', async () => {
  const quote = {
    id: 'QAB2C3D', productName: '리넨', status: 'awaiting_payment', requestedAt: '2026-12-11T01:00:00Z',
    final: { buyMa: 2, pricePerMa: 5000, amount: 10000, readyIn: '내일' },
  };
  const subs: any[] = [];
  const kj = {
    ready: true, requireLogin: async () => ({ id: 'u1' }),
    onChange: (table: string, filter: string, cb: unknown, st: unknown) => { subs.push({ table, filter, cb, st }); return () => {}; },
    api: async (path: string) => {
      if (path === '/api/quote/sessions') return [{ id: UUID, title: '아기 원피스', updatedAt: 'x', quoteRequestId: quote.id }];
      if (path === '/api/quote/sessions/' + UUID) return { id: UUID, title: 't', quoteRequestId: quote.id, messages: [{ role: 'user', text: '[고객 확인 완료] 고른 원단: 리넨' }, { role: 'user', text: '원피스요' }, { role: 'assistant', text: '추천해 드려요' }] };
      if (path === '/api/quote/quotes/' + quote.id) return quote;
      throw new Error('예상 못한 호출 ' + path);
    },
  };
  const p = boot('customer', kj, '?s=' + UUID);
  await flush();
  assert.equal(p.$('text').disabled, true);
  assert.equal(p.$('lockNote').textContent, '견적을 요청한 대화는 이어 쓸 수 없어요');
  const log = p.$('log');
  const texts = log.children.map(textOf);
  assert.ok(!texts.some((t: string) => t.includes('[고객 확인 완료]')));
  assert.ok(texts.includes('원피스요') && texts.includes('추천해 드려요'));
  assert.ok(texts.some((t: string) => t.includes('결제를 기다리고 있어요')));
  const pay = findAll(log, e => e.attrs && e.attrs['data-action'] === 'pay')[0];
  assert.ok(pay, '결제하기 버튼');
  assert.equal(pay.attrs['aria-disabled'], 'true');
  assert.ok(texts.some((t: string) => t.includes('결제는 곧 연결돼요')));
  assert.equal(subs.length, 1);
  assert.equal(subs[0].table, 'quote_requests');
  assert.equal(subs[0].filter, 'id=eq.' + quote.id);
  assert.equal(typeof subs[0].st, 'function', '구독 상태를 받아야 끊김을 알 수 있다');
  const item = findAll(p.$('sessionList'), e => e.tagName === 'BUTTON')[0];
  assert.equal(item.attrs['aria-current'], 'true');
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

test('상인: 목록을 읽고 내 가게 필터로 구독한다', async () => {
  const subs: any[] = [];
  const kj = {
    ready: true, user: async () => MERCHANT_USER, requireLogin: async () => MERCHANT_USER,
    api: async () => [],
    onChange: (t: string, f: string, cb: unknown, st: unknown) => { subs.push({ t, f, cb, st }); return () => {}; },
  };
  const p = boot('merchant', kj);
  await flush();
  assert.equal(subs.length, 1);
  assert.equal(subs[0].t, 'quote_requests');
  assert.equal(subs[0].f, 'store_id=eq.s01');
  assert.equal(typeof subs[0].cb, 'function');
  assert.equal(typeof subs[0].st, 'function');
  assert.equal(p.$('emptyNote').hidden, false);
});

test('상인: 수락 요청 본문 모양, 그리고 409 "이미 처리된 요청이에요"면 목록을 다시 읽고 문구를 보인다', async () => {
  const q = {
    id: 'QAB2C3D', customerName: '손님', productName: '리넨', itemText: '원피스', needMa: 2, buyMa: 2, pricePerMa: 5000, amount: 10000,
    belowMin: false, direct: false, status: 'requested', requestedAt: '2026-12-11T01:00:00Z', storeId: 's01',
  };
  const posts: { path: string; body: unknown }[] = [];
  let listReads = 0;
  const kj = {
    ready: true, user: async () => MERCHANT_USER, requireLogin: async () => MERCHANT_USER, onChange: () => () => {},
    api: async (path: string, body?: unknown) => {
      if (body !== undefined) {
        posts.push({ path, body });
        throw Object.assign(new Error('이미 처리된 요청이에요'), { status: 409 });
      }
      listReads++;
      return [q];
    },
  };
  const p = boot('merchant', kj);
  await flush();
  assert.equal(listReads, 1);
  const list = p.$('list');
  assert.equal(findAll(list, e => e.tagName === 'ARTICLE').length, 1);
  assert.equal(findAll(list, e => e.tagName === 'BUTTON' && textOf(e) === '준비 완료').length, 0, '준비 완료 버튼은 없다');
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

test('화면 코드는 innerHTML 등 마크업 해석을 쓰지 않는다', () => {
  for (const [name, src] of [['common.js', COMMON], ['customer.js', CUSTOMER], ['merchant.js', MERCHANT]]) {
    assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(src), name);
  }
});
