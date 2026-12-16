// 위쪽 메뉴(웹사이트/js/kj-menu.js): 펼쳐지는 종류 목록과 종류별 원단 페이지 주소 (2026-12-15 사용자 요청)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const KJMenu = createRequire(import.meta.url)('../../웹사이트/js/kj-menu.js');
const catalog = JSON.parse(readFileSync(new URL('../../웹사이트/data/catalog.json', import.meta.url), 'utf8'));
const INDEX = readFileSync(new URL('../../웹사이트/index.html', import.meta.url), 'utf8');

test('펼침 메뉴의 모든 종류에 실제 원단이 있다 (눌렀을 때 빈 페이지가 없다)', () => {
  const cols = KJMenu.columns(catalog);
  assert.deepEqual(cols.map((c: any) => c.id).sort(), ['cotton', 'knit', 'natural', 'sheer', 'special', 'synthetic']);
  for (const c of cols) {
    assert.equal(c.count, catalog.fabrics.filter((f: any) => f.category === c.id).length);
    assert.equal(c.types.length, KJMenu.TYPES[c.id].length, `${c.label}: 원단이 0개인 종류가 있다`);
    for (const t of c.types) assert.ok(t.count > 0, t.label);
  }
});

test('원단이 없는 종류는 메뉴에서 빠진다', () => {
  const few = { ...catalog, fabrics: catalog.fabrics.filter((f: any) => f.kind.includes('데님')) };
  const cotton = KJMenu.columns(few).find((c: any) => c.id === 'cotton');
  assert.deepEqual(cotton.types.map((t: any) => t.id), ['denim']);
  assert.equal(KJMenu.columns(few).some((c: any) => c.id === 'knit'), false);
});

test('주소를 읽어 어느 페이지인지 정하고, 모르는 값이면 첫 화면', () => {
  const p = (q: string) => KJMenu.parse(q);
  assert.deepEqual(p('?cat=knit'), { page: 'fabrics', cat: 'knit', type: '', store: '', query: '' });
  assert.deepEqual(p('?cat=knit&type=fleece'), { page: 'fabrics', cat: 'knit', type: 'fleece', store: '', query: '' });
  assert.equal(p('?cat=knit&type=denim').type, ''); // 다른 종류의 것
  assert.equal(p('?page=stores').page, 'stores');
  assert.equal(p('?page=works').page, 'works');
  assert.equal(p('?store=S05').store, 'S05');
  assert.equal(p('?q=%EB%A6%B0%EB%84%A8').query, '린넨');
  for (const q of ['', '?cat=<b>', '?cat=constructor', '?page=x', '?slot=season', '?banner=local']) assert.equal(p(q).page, '', q);
});

test('종류 맞추기: 그 종류 원단만', () => {
  const list = catalog.fabrics.filter((f: any) => KJMenu.matches(f, 'knit', 'fleece'));
  assert.ok(list.length > 5 && list.every((f: any) => f.category === 'knit' && /플리스|뽀글이/.test(f.kind)));
});

test('위쪽 메뉴: 원단 아카이브는 없고, 손님 작품이 맨 뒤, 모두 새 페이지 주소', () => {
  const nav = /<nav class="main-nav"[\s\S]*?<\/nav>/.exec(INDEX)![0];
  assert.ok(!nav.includes('원단 아카이브'));
  const hrefs = [...nav.matchAll(/<a[^>]*href="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(hrefs, ['/?cat=cotton', '/?cat=knit', '/?cat=sheer', '/?cat=synthetic', '/?cat=natural', '/?cat=special', '/?page=stores', '/?page=works']);
});
