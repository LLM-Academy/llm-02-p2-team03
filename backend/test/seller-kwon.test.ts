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

test('글자가 칸에 맞게: 가게 카드의 위치 칸은 좁으면 줄을 바꾸고, 대시보드 금액·단추는 꺾이거나 넘치지 않는다 (2026-12-16 점검)', () => {
  const css = read('css/seller-kwon.css');
  assert.match(css, /#v-dash \.kd-big b\{white-space:nowrap\}/);
  assert.match(css, /#v-dash \.kd-row \.btn\{flex:none;white-space:nowrap\}/);
  const html = read('seller/index.html');
  // 층·호수는 손님에게 보이는 가게 카드에서 바로 고친다 (PR 69)
  assert.match(html, /\.shopposter \.sloc\{display:flex;flex-wrap:wrap;/);
  assert.match(html, /<div class="sloc" data-row="loc">[^\n]*\$\{PE\('floor',x\.floor,'층',1\)\}층 \$\{PE\('ho',x\.ho,'호수',1\)\}호<\/div>/);
});

test('상품 등록: 글로 적기 칸과 확인 단계 없이 분석이 끝나면 바로 확인하기로 간다 (2026-12-17 사용자)', () => {
  const html = read('seller/index.html');
  assert.match(html, /\['영상 올리기','AI 분석','확인하기','등록 완료'\]/);
  assert.doesNotMatch(html, /id="said"|내용이 맞는지 확인해 주세요|st\.step=2\b|id="toCheck"/);
  assert.equal(html.match(/st\.step=3;render\(\);topGo\(\)/g)?.length, 4);
  // 채우고 고치는 일은 한 화면(posterEdit)에서: 빈칸은 위에 모으고, 채운 내용은 글로만 보이다가 누르면 칸이 열린다
  const poster = html.slice(html.indexOf('if(st.step===3)return'), html.indexOf('id="regBtn"'));
  for (const w of ['st.p.warn', 'posterEdit()']) assert.ok(poster.includes(w), w);
  // 분석 화면의 순서 글은 화면을 읽어 주는 기기에만 남긴다 (뛰어가는 권의 위치도 이걸로 셈한다)
  assert.match(html, /<ul class="prog sr" id="prog">/);
});

// 2026-12-16 사용자: 완료되면 권의 얼굴도 말도 바뀌어야 한다 (등록이 끝나면 곧바로 첫 단계로 돌아가서 기본 얼굴로 처음 말만 했음)
test('한 가지를 끝내면 두 팔을 든 권이 무엇이 끝났는지 말하고, 광고 비상보다도 먼저다', () => {
  const f = { ...reg(), done: { tab: 'reg', title: '새 원단을 등록했어요!', text: '면 평직', links: [{ label: '내 상품 보기', go: 'mine' }] } };
  const s = K.say(f);
  assert.equal(s.title, '새 원단을 등록했어요!');
  assert.equal(K.mood(s, 'alert'), 'thanks');
  assert.notEqual(K.say({ ...f, tab: 'quote', role: 'live', jobs: jobs({ new: 1 }) }).title, s.title); // 다른 칸에서는 그 칸의 말
});

test('견적·주문: 누른 것만으로는 끝났다고 하지 않고, 건수가 정말 줄었을 때만 무엇이 끝났는지 말한다', () => {
  assert.equal(K.ended('수락 확정', jobs({ new: 1 }), jobs({ new: 1 })), null);
  assert.equal(K.ended('수락', jobs({ new: 1 }), jobs({ new: 0 })), null); // 아직 확정하지 않은 단추
  assert.match(K.ended('수락 확정', jobs({ new: 2 }), jobs({ new: 1, pay: 1 })).join(' '), /수락했어요.*남은 할 일은 1건/);
  assert.match(K.ended('준비 완료', jobs({ prep: 1 }), jobs()).join(' '), /준비 완료를 알렸어요.*밀린 일이 없어요/);
  // 단추 이름이 바뀌면 권이 못 알아차리므로 견적 화면의 글자와 같은지 본다
  const m = read('quote/merchant.js');
  for (const label of ['수락 확정', '다시 제안 보내기', '불가 확정', '준비 완료', '품절로 취소']) assert.ok(m.includes(`'${label}'`), label);
});

test('여러 원단 한 번에: 보는 중·빈칸·준비 끝·실패를 나눠 말한다', () => {
  const b = (x: object) => K.say({ ...reg({ batch: { total: 3, busy: 0, ready: 0, ok: 0, err: 0, fail: 0, done: 0, saving: false, ...x } }) });
  assert.equal(b({ busy: 2, ready: 1 }).mood, 'work');
  assert.match(b({ ready: 3, ok: 1 }).title, /2개에 빈칸/);
  assert.deepEqual([b({ ready: 3, ok: 3 }).mood, b({ ready: 2, ok: 2, err: 1 }).mood, b({ ready: 1, ok: 1, fail: 1 }).mood, b({ ready: 3, ok: 3, saving: true }).mood], ['thanks', 'alert', 'alert', 'run']);
});

test('그림: 영상을 보는 동안은 줄자로 재는 권, 확인할 차례면 견본을 들고 선 권 (2026-12-16 사용자가 보낸 그림)', () => {
  assert.equal(K.say(reg({ step: 1 })).mood, 'work');
  assert.equal(K.say(reg({ step: 2, miss: ['가격'] })).mood, 'check');
  assert.match(K.FACES.work.src, /kwon-work/); assert.match(K.FACES.check.src, /kwon-stand/);
});

test('등록 단계: 포스터가 나오면 말이 바뀌고, 저장하지 못하면 비상이다. 화면이 끝난 일을 권에게 알린다', () => {
  assert.equal(K.say(reg({ step: 2, poster: true })).mood, 'thanks');
  assert.equal(K.say(reg({ step: 2, poster: true, err: true })).mood, 'alert');
  const html = read('seller/index.html');
  for (const w of ['새 원단을 등록했어요!', '상품을 고쳤어요!', '가게 정보를 저장했어요!']) assert.ok(html.includes(`cheer('${w}'`), w);
  assert.match(html, /cheer\(`원단 \$\{okN\}개를 등록했어요!`/);
  assert.match(html, /const bDraw=\(\)=>\{tellReg\(\);/);
});

test('가게 정보: 빈칸이 있으면 몇 칸인지 말하고, 다 찼을 때만 다 채웠다고 한다 (2026-12-16)', () => {
  const some = K.say({ tab: 'shop', shop: { miss: ['위치', '연락처'] } });
  assert.match(some.title, /2칸이 비어 있어요/);
  assert.equal(some.mood, 'sorry');
  assert.match(some.text, /비워 두고 저장해도 돼요/);
  assert.match(K.say({ tab: 'shop', shop: { miss: [] } }).title, /다 채웠어요/);
  // 꼭 채워야 저장되는 가게 이름·위치만 권에게 알린다 (PR 69)
  assert.ok(read('seller/index.html').includes("tell('shop',{miss:m.filter(k=>k==='가게 이름'||k==='위치')})"), '화면이 꼭 필요한 빈칸을 권에게 알려 준다');
});

test('분석하는 동안 뛰어가는 권: 앞으로만 가고, 끝났다는 소식 전에는 단추에 닿지 않는다', () => {
  for (const n of [2, 4]) {
    let last = 0;
    for (let i = 0; i < n; i++) for (const now of ['run', 'done']) {
      const { x, ms } = K.runTo(Array.from({ length: n }, (_, k) => (k < i ? 'done' : k === i ? now : '')));
      assert.ok(x > last && ms > 0, `${n}줄 중 ${i + 1}번째 ${now}`);
      if (now === 'run') assert.ok(x < 1);
      last = x;
    }
    assert.equal(last, 1);
  }
  assert.deepEqual(K.runTo(['', '', '', '']), { x: 0, ms: 0 });
  assert.ok(K.runTo(['done', 'run', '', '']).ms >= 20000, 'AI 를 기다리는 20~40초 동안 계속 나아간다');
});
