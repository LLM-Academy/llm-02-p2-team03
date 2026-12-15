// 배너 바로 아래 '이 배너는 이렇게 골랐어요' 칸 (2026-12-15 사용자 요청)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

test('첫 화면 순서: 배너 → 추천한 이유 → 요즘 트렌드 → 손님 작품 → 가게', () => {
  const html = read('index.html');
  const at = ['id="top"', 'id="banner-why"', 'id="trend-pick"', 'id="works"', 'id="stores"'].map((id) => html.indexOf(id));
  assert.ok(at.every((x) => x > 0), String(at));
  assert.deepEqual(at, [...at].sort((a, b) => a - b));
  assert.ok(html.indexOf('id="fabrics"') < html.indexOf('id="trend-pick"')); // '원단 더보기' 목록은 배너 바로 아래에서 열린다
});
