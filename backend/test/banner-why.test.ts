// 배너 바로 아래 '이 배너는 이렇게 골랐어요' 칸 (2026-12-15 사용자 요청)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
const site = (p: string) => new URL('../../웹사이트/' + p, import.meta.url);
const read = (p: string) => readFileSync(site(p), 'utf8');

test('배너와 원단 목록 사이에 추천한 이유 칸이 있다', () => {
  const html = read('index.html');
  const at = html.indexOf('id="banner-why"');
  assert.ok(at > html.indexOf('id="hero-pause"') && at < html.indexOf('id="fabrics"'));
});

test('배너가 넘어갈 때마다, 그리고 원단 목록을 열고 닫을 때마다 그 칸을 다시 그린다', () => {
  const src = read('js/main.js').replace(/\r\n/g, '\n');
  const fn = (name: string) => { const i = src.indexOf(`  function ${name}(`); return src.slice(i, src.indexOf('\n  }\n', i)); };
  assert.ok(fn('showSlide').includes('syncWhy()'));
  assert.ok(fn('render').includes('syncWhy()'));
  assert.ok(fn('syncWhy').includes('basisHTML('));
});

test('첫 화면 순서: 배너 → 추천한 이유 → 손님 작품 → 가게', () => {
  const html = read('index.html');
  const at = ['id="top"', 'id="banner-why"', 'id="works"', 'id="stores"'].map((id) => html.indexOf(id));
  assert.ok(at.every((x) => x > 0), String(at));
  assert.deepEqual(at, [...at].sort((a, b) => a - b));
});

test("'요즘 트렌드' 칸은 남은 것 없이 뺐다", () => {
  assert.doesNotMatch(read('index.html') + read('js/main.js') + read('js/kj-menu.js') + read('css/style.css'), /KJTrends|kj-trends|trend-pick|trend-grid|[?]trend=/);
  assert.equal(existsSync(site('js/kj-trends.js')), false);
  assert.equal(existsSync(site('images/trends')), false);
});

// 2026-12-15 에는 마우스를 올려도 계속 넘어가게 했지만, 2026-12-16 평가("설명을 보다가 사라짐")로 이유 칸에 마우스를 올린 동안만 멈춘다
test('이유 칸이 화면에 있으면 배너를 따라 넘어가고, 이유 칸에 마우스를 올려 읽는 동안만 멈춘다', () => {
  const src = read('js/main.js');
  assert.match(src, /view\.observe\(hero\);\s*view\.observe\(whyBox\);/); // 둘 중 하나라도 화면 아래쪽 절반에 걸쳐 있으면 멈추지 않는다
  assert.match(src, /whyBox\.addEventListener\('mouseenter', \(\) => \{ hold\.why = true; stopAuto\(\); \}\)/);
  assert.match(src, /whyBox\.addEventListener\('mouseleave', \(\) => \{ hold\.why = false; startAuto\(\); \}\)/);
  assert.match(src, /hold\.hover \|\| hold\.why \|\| hold\.focus/);
});
