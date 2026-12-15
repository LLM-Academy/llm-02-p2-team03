// 배너 밑 '요즘 트렌드' 칸 (웹사이트/js/kj-trends.js, 2026-12-15 사용자 요청)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
const req = createRequire(import.meta.url);
const KJTrends = req('../../웹사이트/js/kj-trends.js');
const KJMenu = req('../../웹사이트/js/kj-menu.js');
const site = (p: string) => new URL('../../웹사이트/' + p, import.meta.url);
const { fabrics } = JSON.parse(readFileSync(site('data/catalog.json'), 'utf8'));

test('트렌드 카드 세 장: 사진이 있고, 누르면 나올 실제 원단이 4개 이상이다', () => {
  assert.equal(KJTrends.list.length, 3);
  for (const t of KJTrends.list) {
    assert.ok(existsSync(site(t.image)), t.image);
    assert.ok(t.title && t.desc && t.en && t.alt, t.id);
    assert.ok(KJTrends.pick(fabrics, t.id).length >= 4, t.id);
  }
});

test('트렌드 근거(출처)가 배너 에이전트가 모은 자료와 같다', () => {
  const basis = JSON.parse(readFileSync(site('data/banner-basis.json'), 'utf8')).banners.trend;
  assert.equal(KJTrends.source.name, basis.runway);
  assert.equal(KJTrends.source.url, basis.sources[0].url);
  for (const t of KJTrends.list) assert.ok(basis.runwaySeen.includes(t.seen), t.seen);
});

test('레드 체크는 빨강이면서 체크인 원단만', () => {
  for (const f of KJTrends.pick(fabrics, 'red-check')) assert.ok(/레드/.test(f.name) && f.patternGroups.includes('체크'), f.name);
});

test('주소 /?trend= 는 원단 페이지, 모르는 트렌드는 첫 화면', () => {
  assert.equal(KJMenu.parse('?trend=quilt').page, 'fabrics');
  assert.equal(KJMenu.parse('?trend=quilt').trend, 'quilt');
  assert.equal(KJMenu.parse('?trend=<x>').page, '');
  assert.deepEqual(KJTrends.pick(fabrics, 'none'), []);
});
