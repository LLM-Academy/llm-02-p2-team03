// 원단 검색 (웹사이트/js/kj-search.js): 손님이 평소에 쓰는 말로도 원단이 나와야 한다
// (2026-12-15: 원단 자료는 '블랙·화이트'로 적혀 있어서 '검정·흰색'으로 찾으면 0개였음)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const SITE = path.resolve(import.meta.dirname, '..', '..', '웹사이트');
const read = (f: string) => fs.readFileSync(path.join(SITE, f), 'utf8');
const fabrics: any[] = JSON.parse(read('data/catalog.json')).fabrics;
const win: any = {};
vm.runInNewContext(read('js/kj-search.js'), { window: win });
const ids = (q: string) => fabrics.filter((f) => win.KJSearch.matches(f, q)).map((f) => f.id);
const same = (a: string, b: string) => { assert.ok(ids(a).length > 0, `'${a}' 0개`); assert.deepEqual(ids(a), ids(b), `${a} = ${b}`); };

test('검색: 우리말 색 이름이 자료의 색 이름과 같은 결과를 낸다', () => {
  for (const w of ['검정', '검은색', '검정색', '까만색', '검은']) same(w, '블랙');
  for (const w of ['흰색', '하얀색', '하양', '흰']) same(w, '화이트');
  for (const w of ['파란색', '파랑', '파란']) same(w, '블루');
  for (const w of ['빨강', '빨간색', '빨간']) same(w, '레드');
  same('회색', '그레이'); same('갈색', '브라운'); same('남색', '네이비'); same('초록', '그린'); same('초록색', '그린'); same('분홍', '핑크'); same('주황색', '오렌지'); same('보라색', '퍼플');
});

test("검색: 노랑은 자료에 '노랑'과 '옐로' 두 가지로 적혀 있어 둘 다 찾는다", () => {
  const all = ids('노란색');
  for (const id of [...ids('옐로'), ...fabrics.filter((f) => f.name.includes('노랑')).map((f) => f.id)]) assert.ok(all.includes(id), id);
  assert.deepEqual(ids('노랑'), all);
});

test('검색: 무늬·소재·기능도 평소 말로 찾는다', () => {
  same('땡땡이', '도트'); same('인견', '레이온'); same('신축성', '스판'); same('후리스', '플리스');
  assert.ok(ids('청지').length >= ids('데님').length && ids('데님').length > 0);
  assert.ok(ids('방수').length > 0);
});

test('검색: 여러 낱말은 모두 맞아야 하고, 없는 말은 0개, 빈 검색은 모두', () => {
  const both = ids('검정 체크');
  assert.ok(both.length > 0 && both.length < ids('검정').length && both.every((id) => ids('체크').includes(id)));
  assert.equal(ids('없는원단이름').length, 0);
  assert.equal(ids('  ').length, fabrics.length);
});

test('가격 거르기: 세 칸 모두 원단이 넉넉하고, 원단마다 한 칸에만 든다', () => {
  const ranges: any[] = win.KJSearch.PRICES;
  assert.equal(ranges.length, 3);
  for (const r of ranges) assert.ok(fabrics.filter((f) => win.KJSearch.priceIn(f.price, r.key)).length >= fabrics.length * 0.2, r.label);
  for (const f of fabrics) assert.equal(ranges.filter((r) => win.KJSearch.priceIn(f.price, r.key)).length, 1, `${f.id} ${f.price}`);
});

test('첫 화면: 검색 파일을 main.js 보다 먼저 읽고, 하지 않는 일을 한다고 적지 않는다', () => {
  const html = read('index.html');
  assert.ok(html.indexOf('js/kj-search.js') > 0 && html.indexOf('js/kj-search.js') < html.indexOf('js/main.js'));
  assert.ok(!html.includes('오늘 영업 중인 상점만')); // 영업 여부를 보는 기능이 없다
});

test('없는 주소: 한국어 안내 화면이 있고, 어느 주소에서 열려도 깨지지 않게 파일 주소가 / 로 시작한다', () => {
  const html = read('404.html');
  assert.match(html, /<html lang="ko">/); assert.match(html, /찾을 수 없어요/); assert.match(html, /href="\/"/);
  for (const [, u] of html.matchAll(/(?:src|href)="([^"#]+)"/g)) assert.ok(u.startsWith('/'), u);
});

test('검색: 사진과 이름이 그 말에 맞는 원단이 먼저, 색 선택지에만 있는 원단은 뒤에 나온다 (순서만 바꾸고 빼지 않는다)', () => {
  const hit = fabrics.filter((f) => win.KJSearch.matches(f, '검정'));
  const list: any[] = [...win.KJSearch.nameFirst(hit, '검정')];
  assert.equal(list.length, hit.length); assert.equal(new Set(list).size, hit.length);
  const black = hit.filter((f) => f.name.includes('블랙'));
  assert.ok(black.length > 10);
  assert.deepEqual(list.slice(0, black.length).map((f: any) => f.id), black.map((f) => f.id)); // 원래 순서 그대로
  assert.deepEqual([...win.KJSearch.nameFirst(hit, '')].map((f: any) => f.id), hit.map((f) => f.id));
});

test("검색: 자료에 없는 용도(이불·가방·아기…)는 그 물건에 많이 쓰는 종류로 찾고, 그렇게 찾았다고 알려 준다", () => {
  const kindsOf = (q: string) => new Set(fabrics.filter((f) => win.KJSearch.matches(f, q)).map((f) => f.kind.split(' · ').pop()));
  for (const w of ['이불', '쿠션', '가방', '파우치', '아기', '한복', '앞치마', '인형']) {
    const n = ids(w).length;
    assert.ok(n >= 5 && n < fabrics.length / 2, `${w} ${n}개`);
    const g = win.KJSearch.guideOf(w);
    assert.equal(g.length, 1, w); assert.equal(g[0].word, w); assert.ok(g[0].kinds.length > 0, w);
  }
  assert.ok(kindsOf('가방').has('캔버스') && !kindsOf('가방').has('쉬폰'));
  assert.ok(fabrics.filter((f) => win.KJSearch.matches(f, '가방')).every((f) => f.thickness !== '얇음'));
  assert.ok(fabrics.filter((f) => win.KJSearch.matches(f, '아기')).every((f) => f.fibers[0] === '면'));
  same('아기 옷', '아기'); same('아기옷', '아기'); same('이불 원단', '이불'); same('가방용', '가방'); same('침구', '이불');
  const white = ids('흰색 이불');
  assert.ok(white.length > 0 && white.length < ids('이불').length && white.every((id) => ids('흰색').includes(id)));
  for (const w of ['린넨', '검정', '원피스', '', '없는원단이름']) assert.equal(win.KJSearch.guideOf(w).length, 0, w); // 자료에 있는 말은 추측이 아니다
});

test('검색: 흔히 다르게 적는 원단 이름', () => {
  same('리넨', '린넨'); same('시폰', '쉬폰'); same('옥스퍼드', '옥스포드'); same('코듀로이', '골덴'); same('벨로아', '벨루어');
});
