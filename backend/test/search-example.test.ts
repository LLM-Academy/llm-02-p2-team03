// 검색창 예시 문구 (웹사이트/index.html): 적힌 예시를 그대로 검색하면 원단이 나와야 한다 (2026-12-15: '면 30수'가 0개였음)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const SITE = path.resolve(import.meta.dirname, '..', '..', '웹사이트');
const catalog = JSON.parse(fs.readFileSync(path.join(SITE, 'data/catalog.json'), 'utf8'));

test('검색창 예시: 예시마다 이름에 그 말이 모두 들어간 원단이 있다', () => {
  const html = fs.readFileSync(path.join(SITE, 'index.html'), 'utf8');
  const text = /id="search-input"[^>]*placeholder="([^"]+)"/.exec(html)?.[1] || '';
  const examples = text.replace(/\s*검색$/, '').split(',').map((x) => x.trim()).filter(Boolean);
  assert.ok(examples.length >= 1, text);
  for (const ex of examples) {
    const words = ex.split(/\s+/);
    assert.ok(catalog.fabrics.some((f: any) => words.every((w) => f.name.includes(w))), `'${ex}' 검색 결과가 0개`);
  }
});
