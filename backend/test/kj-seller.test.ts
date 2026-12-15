import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('../../웹사이트/', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), 'utf8');

function load() {
  const win: any = {};
  vm.runInNewContext(read('js/kj-seller.js'), { window: win });
  return win.KJSeller;
}

test('modeFor: 가게가 있는 상인만 실제 견적 화면, 로그인 전은 로그인 안내, 그 밖은 예시', () => {
  const S = load();
  assert.equal(S.modeFor(null), 'login');
  assert.equal(S.modeFor({ role: 'merchant', storeId: 'S01' }), 'live');
  assert.equal(S.modeFor({ role: 'merchant', storeId: null }), 'other');
  assert.equal(S.modeFor({ role: 'customer' }), 'other');
  assert.equal(S.modeFor({ role: 'admin' }), 'other');
});

test('상인 센터는 로그인 도우미와 kj-seller.js 를 순서대로 불러온다', () => {
  const html = read('seller/index.html');
  const order = ['@supabase/supabase-js@2', '/js/kj-config.js', '/js/kj-client.js', '/js/kj-seller.js'].map(s => html.indexOf(s));
  assert.ok(order.every(i => i > 0), '네 스크립트가 모두 있어야 해요');
  assert.deepEqual([...order].sort((a, b) => a - b), order);
});

test('견적 화면은 embed=1 이면 머리 부분을 감춘다', () => {
  assert.match(read('quote/merchant.js'), /embed=1[\s\S]{0,80}kj-embed/);
  assert.match(read('quote/quote.css'), /\.kj-embed \.q-head \{ display: none; \}/);
  assert.match(read('js/kj-seller.js'), /\/quote\/merchant\.html\?embed=1/);
});

// ── 광고 끝 알림 (2026-12-15 사용자: 끝나기 일주일 전에 상인에게 알림) ──
import { fakeDom, flush, textOf, button, click, findAll } from './fake-dom.ts';

function loadWithDom() {
  const win: any = {};
  const { document } = fakeDom();
  vm.runInNewContext(read('js/kj-seller.js'), { window: win, document });
  return { S: win.KJSeller, document };
}
const NOTICE = { id: 7, storeName: '포근원단 (가상)', endsOn: '2026-12-22', daysLeft: 7, asked: false };

test('adNoticeText: 가게 이름(가상 뗌)·끝나는 날·요일, 오늘 끝나는 날, 문의한 뒤 문구', () => {
  const { S } = loadWithDom();
  assert.equal(S.adNoticeText(NOTICE), '사장님, 포근원단 광고가 12월 22일(화)에 끝나요. 광고를 한 달 더 연장하시겠어요?');
  assert.equal(S.adNoticeText({ ...NOTICE, endsOn: '2026-12-15', daysLeft: 0 }), '사장님, 포근원단 광고가 오늘(12월 15일 화요일) 끝나요. 광고를 한 달 더 연장하시겠어요?');
  assert.equal(S.adNoticeText({ ...NOTICE, asked: true }), '연장 문의를 보냈어요. 관리자가 곧 연락드릴게요.');
});

test('mountAdNotice: 권 얼굴과 두 버튼, [연장 문의하기]는 ask-extend 를 보내고 문구가 바뀐다', async () => {
  const { S, document } = loadWithDom();
  const host = document.createElement('div');
  const sent: any[] = [];
  const box = S.mountAdNotice(host, NOTICE, (action: string, id: number) => { sent.push([action, id]); return Promise.resolve({ ok: true }); });
  assert.equal(host.children[0], box);
  assert.ok(findAll(box, (e) => e.tagName === 'IMG' && String(e.attrs.src).includes('/images/kwon/')).length === 1);
  assert.ok(button(box, '이번엔 괜찮아요'));
  click(button(box, '연장 문의하기'));
  await flush();
  assert.deepEqual(sent, [['ask-extend', 7]]);
  assert.ok(textOf(box).includes('연장 문의를 보냈어요'));
  assert.equal(button(box, '연장 문의하기'), undefined);
});

test('mountAdNotice: [이번엔 괜찮아요]는 dismiss 를 보내고 알림을 감춘다, 이미 문의했으면 버튼 없이 안내만', async () => {
  const { S, document } = loadWithDom();
  const host = document.createElement('div');
  const sent: any[] = [];
  const box = S.mountAdNotice(host, NOTICE, (action: string, id: number) => { sent.push([action, id]); return Promise.resolve({ ok: true }); });
  click(button(box, '이번엔 괜찮아요'));
  await flush();
  assert.deepEqual(sent, [['dismiss', 7]]);
  assert.equal(box.hidden, true);
  const asked = S.mountAdNotice(document.createElement('div'), { ...NOTICE, asked: true }, () => Promise.resolve());
  assert.equal(findAll(asked, (e) => e.tagName === 'BUTTON').length, 0);
});

test('mountAdNotice: 보내지 못하면 알림은 남기고 다시 누르라고 알려 준다', async () => {
  const { S, document } = loadWithDom();
  const box = S.mountAdNotice(document.createElement('div'), NOTICE, () => Promise.reject(new Error('x')));
  click(button(box, '연장 문의하기'));
  await flush();
  assert.ok(textOf(box).includes('보내지 못했어요'));
  assert.ok(button(box, '연장 문의하기'));
});

test('start: 가게가 있는 상인이면 /api/ads?view=merchant 를 읽어 알림을 띄운다', () => {
  assert.match(read('js/kj-seller.js'), /mode === 'live'[\s\S]{0,200}\/api\/ads\?view=merchant/);
});

// ── 광고 권하기 (2026-12-15 사용자: 상인이 로그인하면 디자이너 권이 광고를 해 보라고 권하는 문구) ──
test('mountAdInvite: 권 전신 그림이 말풍선으로 광고를 권하고, 한 달·1주일 전 연장 안내·문의처를 알려 준다', () => {
  const { S, document } = loadWithDom();
  const host = document.createElement('div');
  const box = S.mountAdInvite(host, () => {});
  assert.equal(host.children[0], box);
  assert.equal(findAll(box, (e) => e.tagName === 'IMG' && e.attrs.src === '/images/kwon/kwon.webp' && e.attrs.alt === '디자이너 권').length, 1);
  const t = textOf(box);
  assert.ok(t.includes('광고 한번 해 보세요'), t);
  assert.ok(t.includes('한 달 동안'), t);
  assert.doesNotMatch(t, /배너/, '맞는 배너가 없는 가게는 가게 둘러보기 맨 앞에 나와서, 배너라고 약속하지 않아요');
  assert.ok(t.includes('1주일 전'), t);
  assert.ok(t.includes('상인 고객센터'), t);
  assert.doesNotMatch(t, /매출|보장|무료|[0-9,]+ ?원(?!단)/, '효과·가격을 지어내지 않아요');
});

test('mountAdInvite: [다음에 볼게요]를 누르면 감추고 알려 준다', () => {
  const { S, document } = loadWithDom();
  let later = 0;
  const box = S.mountAdInvite(document.createElement('div'), () => { later++; });
  click(button(box, '다음에 볼게요'));
  assert.equal(box.hidden, true);
  assert.equal(box.style.display, 'none');
  assert.equal(later, 1);
});

test('권하는 말은 광고가 없는 가게에만, [다음에 볼게요] 뒤 7일 동안은 쉰다 (가게마다 따로)', () => {
  const { S } = loadWithDom();
  const kept: Record<string, string> = {};
  const store = { getItem: (k: string) => (k in kept ? kept[k] : null), setItem: (k: string, v: string) => { kept[k] = v; } };
  const day = 86400_000, now = Date.parse('2026-12-15T03:00:00Z');
  const none = { storeId: 'S01', notice: null, hasAd: false };
  assert.equal(S.shouldInvite(none, store, now), true);
  assert.equal(S.shouldInvite({ ...none, hasAd: true }, store, now), false);
  assert.equal(S.shouldInvite({ ...none, hasAd: undefined }, store, now), false, '서버가 알려 주지 않으면 권하지 않아요');
  assert.equal(S.shouldInvite(null, store, now), false);
  S.inviteLater('S01', store, now);
  assert.equal(S.shouldInvite(none, store, now + 7 * day - 1), false);
  assert.equal(S.shouldInvite(none, store, now + 7 * day), true);
  assert.equal(S.shouldInvite({ ...none, storeId: 'S02' }, store, now), true);
  const broken = { getItem() { throw new Error('막힘'); }, setItem() { throw new Error('막힘'); } };
  assert.equal(S.shouldInvite(none, broken, now), true, '저장소가 막혀 있어도 화면은 그대로');
  S.inviteLater('S01', broken, now);
});

// ── 상품 등록 첫머리 (2026-12-15 사용자: 큰 소개 글은 없애고 '에이전트가 하는 일'을 크게) ──
test('상품 등록 화면: 큰 소개 글 없이 에이전트가 하는 일이 제목이고, 단계마다 한 줄 요약과 펼치는 설명이 있다', () => {
  const html = read('seller/index.html');
  assert.doesNotMatch(html, /영상 한 번이면|온라인 진열대에|class="stats"/);
  assert.match(html, /<h1>에이전트가 하는 일<\/h1>/);
  const notes = vm.runInNewContext('(' + /const NOTES=(\[[\s\S]*?\]\]);/.exec(html)![1] + ')') as string[][];
  assert.deepEqual([...notes.map((n) => n[0])], ['촬영', '분석', '확인', '등록']);
  for (const n of notes) {
    assert.equal(n.length, 3, '이름, 한 줄 요약, 자세한 설명');
    assert.ok(n[1].length <= 34, `요약은 한눈에: ${n[1]}`);
    assert.ok(n[2].length > n[1].length);
  }
});
