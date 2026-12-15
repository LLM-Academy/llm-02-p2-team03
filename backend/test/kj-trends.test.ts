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

test("'레드' 카드: 무대에서 본 것은 레드 색이라, 체크로 좁히지 않고 레드 원단을 모두 모은다", () => {
  const red = KJTrends.pick(fabrics, 'red');
  assert.ok(red.length && red.every((f: { name: string }) => /레드/.test(f.name)));
  assert.equal(red.length, fabrics.filter((f: { name: string }) => /레드/.test(f.name)).length);
  assert.doesNotMatch(KJTrends.get('red').title + KJTrends.get('red').desc, /체크/);
});

test('출처 문장은 본 만큼만 말한다 (전체 흐름이라고 하지 않는다)', () => {
  const js = readFileSync(site('js/main.js'), 'utf8');
  assert.match(js, /컬렉션 일부를 보고 고른 원단이에요\. 링크에서 2026 FW를 골라 보세요\. 사진은 AI로 만들었어요\./);
  assert.doesNotMatch(js, /에서 본 흐름이에요/);
});

test('주소 /?trend= 는 원단 페이지, 모르는 트렌드는 첫 화면', () => {
  assert.equal(KJMenu.parse('?trend=quilt').page, 'fabrics');
  assert.equal(KJMenu.parse('?trend=quilt').trend, 'quilt');
  assert.equal(KJMenu.parse('?trend=<x>').page, '');
  assert.deepEqual(KJTrends.pick(fabrics, 'none'), []);
});
