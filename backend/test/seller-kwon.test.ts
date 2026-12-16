// 상인 페이지의 디자이너 권 (웹사이트/js/kj-seller-kwon.js): 열린 칸에서 할 일을 실제 숫자로 말해 준다. 2026-12-15 사용자 요청
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
const K = createRequire(import.meta.url)('../../웹사이트/js/kj-seller-kwon.js');
const site = new URL('../../웹사이트/', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, site), 'utf8');
const jobs = (x: object = {}) => ({ new: 0, prep: 0, pay: 0, late: 0, live: true, ...x });
const reg = (x: object = {}) => ({ tab: 'reg', role: 'live', reg: { step: 0, miss: [], ...x } });

test('대시보드: 새 요청과 준비할 주문을 더해서 할 일로 말하고 견적·주문 칸으로 데려간다', () => {
  const t = K.say({ tab: 'dash', role: 'live', jobs: jobs({ new: 1, prep: 2 }) });
  assert.match(t.title, /3건/);
  assert.match(t.text, /새 요청 1건에 답하고, 주문 2건을 준비해 주세요/);
  assert.deepEqual(t.links.map((l: any) => l.go), ['quote']);
});

test('하루 넘게 기다린 건이 있으면 비상 권이 먼저 말한다', () => {
  const t = K.say({ tab: 'dash', role: 'live', jobs: jobs({ new: 2, late: 1 }) });
  assert.equal(t.mood, 'alert');
  assert.match(t.title, /하루 넘게 기다린 건이 1건/);
});

test('상품 등록: 단계마다 다른 말을 하고, 빈 칸 이름을 그대로 알려 준다', () => {
  const titles = [reg(), reg({ file: true }), reg({ step: 1 }), reg({ step: 2, miss: ['가격', '혼용률'] }), reg({ step: 2 }), reg({ step: 3, saved: true })].map((f) => K.say(f).title);
  assert.equal(new Set(titles).size, titles.length);
  const t = K.say(reg({ step: 2, miss: ['가격', '혼용률'] }));
  assert.match(t.title, /2칸/);
  assert.match(t.text, /가격, 혼용률/);
});

test('내 상품: 원단이 없을 때·품절이 있을 때·팔고 있을 때를 나눠 말하고 새 원단 등록으로 데려간다', () => {
  const say = (m: object) => K.say({ tab: 'mine', role: 'live', mine: { load: 'ok', all: 0, sale: 0, out: 0, need: 0, hide: 0, ...m } });
  assert.match(say({}).title, /첫 원단/);
  assert.match(say({ all: 5, sale: 3, out: 2 }).title, /품절인 원단이 2개/);
  assert.match(say({ all: 5, sale: 5 }).title, /원단 5개/);
  for (const t of [say({}), say({ all: 5, sale: 5 })]) assert.deepEqual(t.links.map((l: any) => l.go), ['reg']);
});

test('광고 비상은 얼굴을 바꾸고 접히지 않는다. 다른 광고 쪽지는 분석·확인하는 동안 접는다', () => {
  const basic = { mood: 'basic' };
  assert.equal(K.mood(basic, 'alert'), 'alert');
  assert.equal(K.mood(basic, 'thanks'), 'thanks');
  assert.equal(K.mood({ mood: 'run' }, 'thanks'), 'run');
  assert.equal(K.adRest(reg({ step: 1 }), 'basic'), true);
  assert.equal(K.adRest(reg({ step: 2 }), 'alert'), false);
  assert.equal(K.adRest(reg(), 'basic'), false);
});

test('메뉴 숫자는 로그인한 상인의 실제 건수만, 주머니의 예시 숫자는 대시보드 칸에서만 보인다', () => {
  assert.equal(K.badge({ role: 'live', jobs: jobs({ new: 1, prep: 2, pay: 9 }) }), 3);
  assert.equal(K.badge({ role: 'login', jobs: { new: 1, prep: 2, live: false } }), 0);
  assert.deepEqual(K.pockets({ tab: 'reg', jobs: { new: 1, prep: 2, pay: 0, late: 0 } }), []);
  assert.deepEqual(K.pockets({ tab: 'reg' }), []);
  assert.deepEqual(K.pockets({ tab: 'reg', role: 'live' }).map((x: any) => [x.n, x.hot]), Array(4).fill(['–', false])); // 세는 동안
  const p = K.pockets({ tab: 'mine', jobs: jobs({ new: 1, pay: 4 }) });
  assert.deepEqual(p.map((x: any) => x.n), [1, 0, 4, 0]);
  assert.deepEqual(p.map((x: any) => x.hot), [true, false, false, false]); // 사장님이 할 일만 벽돌색
});

test('상인 페이지에 권의 띠·광고 쪽지·주머니 자리와 파일이 있고, 얼굴 그림이 모두 있다', () => {
  const html = read('seller/index.html');
  for (const id of ['kw', 'kw-fig', 'kw-title', 'kw-text', 'kw-go', 'kw-facts', 'kw-ad']) assert.equal(html.split(`id="${id}"`).length, 2, id);
  assert.match(html, /href="\/css\/seller-kwon\.css"/);
  assert.ok(html.indexOf('/js/kj-dashboard.js') < html.indexOf('/js/kj-seller-kwon.js'));
  for (const f of Object.values(K.FACES) as any[]) { assert.ok(existsSync(new URL('.' + f.src, site)), f.src); assert.ok(f.alt); }
});

test('상인 페이지는 화면 끝까지 쓰고, 견적 카드는 여러 줄로 나뉜다 (빈칸이 많다는 요청)', () => {
  assert.match(read('css/seller-kwon.css'), /\.wrap\{max-width:none/);
  const css = read('quote/quote.css');
  assert.match(css, /\.kj-embed \.q-main \{ max-width: none/);
  assert.match(css, /\.kj-embed #list[^}]*auto-fit/);
});

test('글자가 칸에 맞게: 가게 위치 칸은 휴대폰에서 지구 한 줄·층과 호수 한 줄, 대시보드 금액·단추는 꺾이거나 넘치지 않는다 (2026-12-16 점검)', () => {
  const css = read('css/seller-kwon.css');
  assert.match(css, /@media \(max-width:599px\)\{\.sform \.row2:has\(select\)\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)\}\.sform \.row2:has\(select\) select\{grid-column:1\/-1\}\}/);
  assert.match(css, /@media \(min-width:600px\)\{\.sform \.row2:has\(select\)\{/); // 넓은 화면 규칙이 휴대폰 규칙을 덮지 않게
  assert.match(css, /#v-dash \.kd-big b\{white-space:nowrap\}/);
  assert.match(css, /#v-dash \.kd-row \.btn\{flex:none;white-space:nowrap\}/);
  const html = read('seller/index.html');
  assert.match(html, /placeholder="예: 1층"/);
  assert.match(html, /placeholder="예: 23호"/);
});

test('등록 확인 칸: 가격 안내 글이 다 보이고, 휴대폰에서는 한 칸씩 (2026-12-16 점검)', () => {
  const css = read('css/seller-kwon.css');
  assert.match(css, /\.fgrid \.mini\.num\{width:100%;max-width:220px\}/);
  assert.match(css, /@media \(max-width:480px\)\{\.fgrid\{grid-template-columns:minmax\(0,1fr\)\}/);
});
