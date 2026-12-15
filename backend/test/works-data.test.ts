// 예시 작품 (웹사이트/data/works.json): 쓴 원단이 첫 화면 원단 500개에 있고, 디자이너 권 댓글은 쓴 원단의 가게마다 있다
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const SITE = path.resolve(import.meta.dirname, '..', '..', '웹사이트');
const read = (f: string) => JSON.parse(fs.readFileSync(path.join(SITE, f), 'utf8'));
const works = read('data/works.json').works;
const catalog = read('data/catalog.json');
const storeOf: Record<string, string> = Object.fromEntries(catalog.fabrics.map((f: any) => [f.id, f.storeId]));

test('예시 작품: 6개, 번호가 겹치지 않음, 사진이 있음', () => {
  assert.equal(works.length, 6);
  assert.equal(new Set(works.map((w: any) => w.id)).size, works.length);
  for (const w of works) assert.ok(fs.existsSync(path.join(SITE, w.photo)), w.photo);
});

test('위쪽 메뉴에서 손님 작품 페이지로 바로 간다 (2026-12-15 요청)', () => {
  const html = fs.readFileSync(path.join(SITE, 'index.html'), 'utf8');
  const nav = html.slice(html.indexOf('id="main-nav"'), html.indexOf('</nav>', html.indexOf('id="main-nav"')));
  assert.match(nav, /<a href="\/\?page=works"[^>]*>(<svg.*<\/svg>)?손님 작품<\/a>/);
  assert.match(html, /<section[^>]* id="works"/);
});

test('예시 작품: 쓴 원단은 첫 화면 원단 500개 안에, 권 댓글은 쓴 원단의 가게마다 하나씩', () => {
  for (const w of works) {
    for (const id of w.fabrics) assert.ok(storeOf[id], `${w.id} ${id}`);
    const stores = [...new Set(w.fabrics.map((id: string) => storeOf[id]))].sort();
    assert.deepEqual(Object.keys(w.kwon).sort(), stores, w.id);
  }
});

test('예시 작품: 가게 5곳 모두 어느 작품엔가 쓰였다 (어느 가게를 광고해도 권 댓글이 하나는 보임)', () => {
  const used = new Set(works.flatMap((w: any) => Object.keys(w.kwon)));
  assert.deepEqual([...used].sort(), catalog.stores.map((s: any) => s.id).sort());
});
