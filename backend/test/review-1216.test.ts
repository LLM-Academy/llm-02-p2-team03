// 2026-12-16 사이트 평가 반영: 첫 화면 배너·메뉴·찜·불러오는 중 표시, 상인 페이지 머리, 견적 상태
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const site = new URL('../../웹사이트/', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, site), 'utf8');
const M = createRequire(import.meta.url)('../../웹사이트/js/kj-menu.js');

test('위 메뉴: 상점·작품도 펼침 칸이 있고, 마우스를 올리면 그 칸이 열린다', () => {
  const cat = { stores: [{ id: 'S1', name: '가', count: 3 }, { id: 'S2', name: '나', count: 9 }] };
  const [stores, works] = M.extras(cat, [{ title: '파우치' }]);
  assert.equal(stores.id, 'stores');
  assert.deepEqual(stores.items.map((x: any) => x.label), ['모든 상점 보기', '나', '가']); // 원단이 많은 상점부터
  assert.equal(stores.items[1].href, '/?store=S2');
  assert.deepEqual(works.items.map((x: any) => x.label), ['모든 작품 보기', '파우치']);
  const html = M.panelHTML([stores, works]);
  assert.match(html, /data-col="stores"[^]*href="\/\?page=stores"/);
  assert.equal(M.extras(cat, []).length, 1); // 작품이 없으면 작품 칸은 뺀다
  assert.match(read('js/kj-menu.js'), /var cat = a\.dataset\.cat \|\| a\.dataset\.page;/);
  assert.match(read('js/main.js'), /KJMenu\.columns\(data\)\.concat\(window\.KJMenu\.extras\(data, menuWorks\)\)/);
});

test('모두 지우기: 아래에서 고른 조건이 있으면 위 메뉴 종류는 남기고, 종류만 남았으면 종류까지 지운다', () => {
  const lace = { cat: 'lace', type: 'georgette' };
  const on = (category: string, type: string) => ({ category, type });
  assert.deepEqual(M.afterReset(lace, on('lace', 'georgette'), true), { cat: 'lace', type: 'georgette' });
  assert.deepEqual(M.afterReset(lace, on('lace', 'georgette'), false), { cat: 'all', type: '' }); // 눌러도 아무 일이 없던 경우
  assert.deepEqual(M.afterReset({ cat: 'lace', type: '' }, on('lace', 'georgette'), false), { cat: 'lace', type: '' }); // 세부 종류만 아래에서 고름
  assert.deepEqual(M.afterReset({ cat: 'lace', type: '' }, on('lace', ''), false), { cat: 'all', type: '' });
  assert.deepEqual(M.afterReset(lace, on('all', ''), true), { cat: 'all', type: '' }); // 이미 뺀 종류를 되살리지 않는다
  assert.deepEqual(M.afterReset(lace, on('lace', ''), true), { cat: 'lace', type: '' });
  assert.deepEqual(M.afterReset({ cat: '', type: '' }, on('cotton', ''), false), { cat: 'all', type: '' });
  assert.match(read('js/main.js'), /KJMenu\.afterReset\(NOW, state, extra\)/);
});

test('원단 상세 창의 사진은 글을 내려도 따라 내려오지 않는다', () => {
  const rules = read('css/style.css').match(/\.fd-media \{[^}]*\}/g) || [];
  assert.ok(rules.length);
  for (const r of rules) assert.doesNotMatch(r, /sticky|fixed/);
});

test('배너 번호는 큰 화면에서 어느 배너든 가운데 아래, 휴대폰에서는 장마다 높이가 같다', () => {
  const css = read('css/style.css');
  assert.match(css, /\.hero \.hero-counter \{ left: 50% !important; right: auto !important; top: auto !important;/);
  assert.match(css, /\.hero\.has-ad-set \.hero-inner \{ padding-bottom: calc\(64px/);
  assert.match(read('js/main.js'), /hero\.classList\.toggle\('has-ad-set', slides\.some\(\(x\) => x\.ad\)\)/);
  assert.match(read('js/main.js'), /if \(heroAd\.offsetHeight\) hero\.style\.setProperty\('--ad-h'/);
});

test('떠 있는 견적 단추는 배너와 겹치는 동안 숨는다', () => {
  const nav = read('js/kj-nav.js');
  assert.match(nav, /#kj-quote-fab\.is-tucked\{opacity:0;visibility:hidden/);
  assert.match(nav, /fab\.classList\.toggle\('is-tucked', h\.height > 0 && h\.bottom > f\.top \+ 8 && h\.top < f\.bottom\)/);
});

test('이유 칸의 낱말은 단추 모양이 아니고, 찜 단추에는 마우스 효과가 있다', () => {
  const css = read('css/style.css');
  assert.match(css, /\.mb-words em \{ padding: 0; border: 0; border-radius: 0; background: none;/);
  assert.match(css, /\.like-btn:hover \{ color: var\(--accent\);/);
});

test('목록과 배너를 불러오는 동안 빈 화면 대신 자리를 보여 준다', () => {
  const html = read('index.html');
  for (const id of ['product-grid', 'store-grid', 'works-grid']) assert.match(html, new RegExp(`id="${id}"><!-- [^>]*-->(<li class="sk" aria-hidden="true">)`), id);
  assert.match(read('css/style.css'), /\.hero\.is-loading::after \{ content: "이번 주 배너를 불러오고 있어요"/);
  const main = read('js/main.js');
  assert.match(main, /querySelector\(':scope > li:not\(\.sk\)'\)\) renderStores\(\)/); // 자리만 있을 때 가게를 미리 그리지 않음
  assert.match(main, /'<li class="sk-note" role="status">원단 500가지를 불러오는 중이에요<\/li>'/);
});

test('상인 페이지: 상인 전용 표시가 크고, 로고와 링크로 손님 화면에 돌아갈 수 있다', () => {
  const html = read('seller/index.html');
  assert.match(html, /class="sbar"[^>]*><b>[^<]*상인 전용 페이지<\/b>/); // 맨 위 띠 하나로 (PR 66). 같은 말을 머리글에 되풀이하지 않는다
  assert.match(html, /<a class="logo" href="\/"/);
  assert.match(html, /<a class="sbar-go" href="\/">손님 화면/);
  assert.doesNotMatch(html + read('js/kj-seller.js'), /class="tbadge"|'tosite'/);
});

test('상인 견적·주문: 상태가 카드 맨 앞에, 상태마다 다른 색으로', () => {
  assert.match(read('quote/merchant.js'), /class: 'pill st-' \+ q\.status/);
  const css = read('quote/quote.css');
  for (const st of ['requested', 'awaiting_payment', 'ready', 'rejected']) assert.match(css, new RegExp(`\\.pill\\.st-${st}`), st);
  assert.match(css, /\.kj-embed \.card h2 \.pill \{ order: -1; \}/);
});

test('장바구니 화면(마이페이지) 위쪽 메뉴에는 마이페이지 글자가 없다 (같은 화면이라서)', () => {
  const html = read('cart/index.html');
  const nav = html.slice(html.indexOf('<nav class="account"'), html.indexOf('</nav>', html.indexOf('<nav class="account"')));
  assert.doesNotMatch(nav, />마이페이지</);
  assert.match(nav, />장바구니<\/a>/);
});

test('위쪽 메뉴 여덟 개와 펼침 칸 여덟 칸이 같은 순서·같은 칸 (넓은 화면)', () => {
  const ORDER = ['cotton', 'knit', 'sheer', 'synthetic', 'natural', 'special'];
  const html = read('index.html');
  const nav = /<nav class="main-nav"[\s\S]*?<\/nav>/.exec(html)![0];
  assert.deepEqual([...nav.matchAll(/data-cat="(\w+)"/g)].map((m) => m[1]), ORDER);
  assert.deepEqual(M.columns({ categories: ORDER.map((id) => ({ id, label: id })), fabrics: ORDER.map((id) => ({ category: id, kind: '', fibers: [], blend: '' })) }).map((c: any) => c.id), ORDER);
  assert.match(read('css/style.css'), /@media \(min-width: 1200px\) \{\s*\.main-nav \{ display: grid; grid-template-columns: repeat\(8, minmax\(0, 1fr\)\);/);
  assert.match(read('js/kj-menu.js'), /mega\.style\.paddingLeft = Math\.round\(n\.left - b\.left\) \+ 'px';/);
});
