import { pathToFileURL } from 'node:url';
// 네트워크 없는 검사. 실행: 배너에이전트 폴더에서 `npm test`
import assert from 'node:assert/strict';
import { weekStart, periodStart, addDays, daysBetween, readJson, cleanEnv, CYCLE_ANCHOR, CYCLE_DAYS } from './lib.mjs';
import { createRequire } from 'node:module';
import { pickCalendarThemes, newArrivals, pickNewTheme, loadRules, loadHolidays } from './calendar.mjs';
import { scoreFabric, shortlist, finalizeRecommendations, fallbackReason, queryFromTheme, relatedQuery, relatedFabrics, relatedTier } from './recommend.mjs';
import { askJson, makeAi, explainError } from './ai.mjs';
import { makeClaude } from './providers/claude.mjs';
import { makeGemini } from './providers/gemini.mjs';
import { summarizeTrends } from './trend.mjs';
import { renderPage, designPhotosHtml } from './render.mjs';
import { pickSearchWord, recentSearchWords, sameFabric, seasonWord } from './search_rank.mjs';
import { runWeekly } from './run_weekly.mjs';
import { makeImageSource, makePixabayCandidates, searchTerms, isFabricPhoto, sideQueries, sidePrompts, drawBanners, explainImageError } from './image.mjs';
import os from 'node:os';
import fsx from 'node:fs';
import pathx from 'node:path';
import { checkDraft, contrastRatio, pickTextColor, planBanners, bannedWords, imageSalesWords, cleanImagePrompt } from './plan.mjs';
import { pickRecommendations } from './pick.mjs';
import { parseHolidayItems, fetchHolidayYear, maskKey, unknownNames } from './holidays.mjs';
import { parseCsv, materialsOf, toFabric } from './import_real_fabrics.mjs';

let n = 0;
const t = (name, fn) => { fn(); n++; console.log(`ok - ${name}`); };
const tt = async (name, fn) => { await fn(); n++; console.log(`ok - ${name}`); };

const rules = loadRules();
const H = (...pairs) => pairs.map(([date, name]) => ({ date, name }));
const pick = (date, holidays = []) => pickCalendarThemes(date, holidays, rules);

// ── 날짜 도구 ──────────────────────────────────────────
t('weekStart 는 그 주 월요일을 돌려준다', () => {
  assert.equal(weekStart('2026-12-21'), '2026-12-21'); // 월
  assert.equal(weekStart('2026-12-23'), '2026-12-21'); // 수
  assert.equal(weekStart('2026-12-27'), '2026-12-21'); // 일
  assert.equal(weekStart('2027-01-01'), '2026-12-28'); // 해를 넘는 주
});

t('addDays, daysBetween 은 달과 해를 넘어도 맞다', () => {
  assert.equal(addDays('2026-12-28', 40), '2027-02-06');
  assert.equal(daysBetween('2026-12-28', '2027-02-06'), 40);
  assert.equal(daysBetween('2027-01-25', '2027-02-06'), 12);
});

t('잘못된 날짜는 오류로 알린다', () => {
  assert.throws(() => weekStart('2027-02-30'), /날짜/);
  assert.throws(() => weekStart('2027/02/01'), /날짜/);
});

// ── ① 공휴일·기념일 ───────────────────────────────────
t('2026-12-21 주: 크리스마스 4일 남음 (기획서 예시 주)', () => {
  const r = pick('2026-12-21', H(['2026-12-25', '기독탄신일']));
  assert.equal(r.week, '2026-12-21');
  assert.equal(r.holiday.theme, '크리스마스·연말');
  assert.equal(r.holiday.daysLeft, 4);
  assert.equal(r.holiday.early, false);
  assert.equal(r.holiday.showMore, true);
  assert.equal(r.season.season, '겨울');
  assert.equal(r.school.theme, '졸업');
  assert.ok(r.baby.fabrics.includes('누빔'));
});

t('3일 회차: 회차 중간 날짜도 그 회차 첫날로 맞춘다 (첫 회차 2026-12-14)', () => {
  assert.equal(periodStart('2026-12-14'), '2026-12-14');
  assert.equal(periodStart('2026-12-16'), '2026-12-14');
  assert.equal(periodStart('2026-12-17'), '2026-12-17');
  assert.equal(periodStart('2026-12-24'), '2026-12-23');
  assert.equal(periodStart('2026-12-13'), '2026-12-11'); // 첫 회차 전 날짜도 3일 단위
  const r = pick(periodStart('2026-12-24'), H(['2026-12-25', '기독탄신일']));
  assert.equal(r.week, '2026-12-23');
  assert.equal(r.holiday.daysLeft, 2);
});

t('공휴일 파일이 없어도 날짜가 정해진 행사는 잡는다', () => {
  assert.equal(pick('2026-12-21', []).holiday.theme, '크리스마스·연말');
});

t('설날 2주 전: 설날 12일 남음', () => {
  const r = pick('2027-01-25', H(['2027-02-06', '설날'], ['2027-02-07', '설날'], ['2027-02-08', '설날'], ['2027-02-09', '대체공휴일']));
  assert.equal(r.holiday.theme, '설날');
  assert.equal(r.holiday.daysLeft, 12);
  assert.equal(r.holiday.early, false);
  assert.equal(r.school.theme, '졸업');
});

t('3·1절이 든 주: 기념 배너, 더보기 없음', () => {
  const r = pick('2027-03-01', H(['2027-03-01', '삼일절']));
  assert.equal(r.holiday.theme, '3·1절');
  assert.equal(r.holiday.memorial, true);
  assert.equal(r.holiday.showMore, false);
  assert.equal(r.season.season, '봄');
  assert.equal(r.school.theme, '입학 준비');
});

t('광복절이 든 주: 추석이 6주 안이어도 기념 배너가 먼저', () => {
  const r = pick('2027-08-09', H(['2027-08-15', '광복절'], ['2027-09-15', '추석']));
  assert.equal(r.holiday.theme, '광복절');
  assert.equal(r.holiday.memorial, true);
});

t('7월: 판매 행사가 멀면 시즌 행사(장마). 여름방학 같은 학교 기간은 그 뒤', () => {
  const r = pick('2027-07-05', H(['2027-08-15', '광복절'], ['2027-09-15', '추석']));
  assert.equal(r.holiday.theme, '장마');
  assert.equal(r.holiday.label, '행사·기념일');
  assert.equal(r.season.season, '여름');
});

t('10월 초: 할로윈이 4주 안 (개천절·한글날은 건너뜀)', () => {
  const r = pick('2027-10-04', H(['2027-09-15', '추석'], ['2027-10-03', '개천절'], ['2027-10-09', '한글날'], ['2027-12-25', '기독탄신일']));
  assert.equal(r.holiday.theme, '할로윈');
  assert.equal(r.holiday.daysLeft, 27);
});

t('9월 말: 할로윈 6주 전이면 미리 준비로', () => {
  const r = pick('2027-09-20', H(['2027-09-15', '추석'], ['2027-12-25', '기독탄신일']));
  assert.equal(r.holiday.theme, '할로윈');
  assert.equal(r.holiday.early, true);
});

t('5월 중순: 어린이날이 지나면 가정의 달 (크리스마스 미리 준비가 아님)', () => {
  const r = pick('2027-05-10', H(['2027-05-05', '어린이날'], ['2027-09-15', '추석']));
  assert.equal(r.holiday.theme, '가정의 달');
});

t('3월 둘째 주: 입학 준비 기간이면 ① 칸은 입학 준비', () => {
  const r = pick('2027-03-08', H(['2027-03-01', '삼일절'], ['2027-05-05', '어린이날']));
  assert.equal(r.holiday.theme, '입학 준비');
});

t('3월 셋째 주: 입학 준비가 끝나고 어린이날이 6주보다 멀면 봄맞이 시즌 행사', () => {
  const r = pick('2027-03-15', H(['2027-03-01', '삼일절'], ['2027-05-05', '어린이날']));
  assert.equal(r.holiday.theme, '봄맞이 집 꾸미기');
});

t('6주 안에도, 시즌 행사도 없으면 가장 가까운 판매 행사를 미리 준비로', () => {
  const noSeasonEvents = { ...rules, events: { ...rules.events, seasonEvents: [] } };
  const r = pickCalendarThemes('2027-03-15', H(['2027-03-01', '삼일절'], ['2027-05-05', '어린이날']), noSeasonEvents);
  assert.equal(r.holiday.theme, '어린이날·어버이날');
  assert.equal(r.holiday.early, true);
  assert.equal(r.holiday.source, 'nearest');
  assert.equal(r.holiday.daysLeft, 51);
});

t('12월 말: 설날이 아직 6주 거리면 지금 기간인 졸업이 ① 칸 (신정은 건너뜀)', () => {
  const r = pick('2026-12-28', H(['2026-12-25', '기독탄신일'], ['2027-01-01', '1월1일'], ['2027-02-06', '설날']));
  assert.equal(r.holiday.theme, '졸업');
  assert.equal(r.holiday.slot, 'holiday');
});

t('① 칸: 4주 안 판매 행사가 졸업보다 먼저 (크리스마스 주, 설날 2주 전)', () => {
  assert.equal(pick('2026-12-21', H(['2026-12-25', '기독탄신일'])).holiday.theme, '크리스마스·연말');
  assert.equal(pick('2027-01-25', H(['2027-02-06', '설날'])).holiday.theme, '설날');
});

t('③ DIY 칸: 크리스마스 오너먼트는 12/25 까지만, 1월엔 설 보자기', () => {
  assert.ok(['2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25'].every((d) => pick(d).diy.projectId !== 'ornament'));
  assert.ok(['2027-01-04', '2027-01-11', '2027-01-18'].some((d) => pick(d).diy.projectId === 'bojagi'));
});

t('③ DIY 칸: 계절 만들기 거리가 회차(3일)마다 바뀐다', () => {
  const w = ['2026-12-14', '2026-12-17', '2026-12-20', '2026-12-23'].map((d) => pick(d).diy);
  assert.equal(w[0].label, 'DIY 추천');
  assert.ok(new Set(w.slice(0, 3).map((x) => x.projectId)).size >= 2); // 크리스마스 주엔 행사 칸과 재료가 같은 오너먼트를 빼서 2개를 번갈아
  assert.ok(w.every((x) => x.projectId !== 'ornament'));
  assert.notEqual(w[1].projectId, w[0].projectId);
  assert.notEqual(w[3].projectId, w[2].projectId); // 연이은 회차는 다른 만들기
  assert.equal(pick('2027-07-05').diy.season, '여름');
});

t('⑦ 새로 들어온 원단: 4주 안에 들어온 원단만, 품절·숨김은 빼고', () => {
  const fabrics = [
    { id: 'a', addedAt: '2026-12-01', materials: ['누빔'] },
    { id: 'b', addedAt: '2026-10-01', materials: ['린넨'] },
    { id: 'c', addedAt: '2026-12-10', materials: ['울'], soldOut: true },
    { id: 'd', addedAt: '2026-12-23', materials: ['기모'] },
    { id: 'e', addedAt: '2026-12-24', materials: ['벨벳'] }, // 다음 회차(12/24~)에 들어올 원단: 이번 회차에는 안 셈
  ];
  assert.deepEqual(newArrivals('2026-12-21', fabrics, 28, 2).map((f) => f.id), ['a', 'd']);
  assert.deepEqual(newArrivals('2026-12-21', fabrics).map((f) => f.id), ['d', 'a', 'b']); // 적으면 최근에 들어온 순으로 채움
  const t7 = pickNewTheme('2026-12-21', fabrics, { thickness: '두꺼움' });
  assert.deepEqual(t7.fabrics, ['기모', '누빔', '린넨']);
  assert.equal(t7.label, '최근 들어온 원단'); // 4주 안에 2개뿐이라 예전 것으로 채움 → '새로' 라고 하지 않음
});

// ── ② 계절, ③ 학교, ④ 아기 ────────────────────────────
t('계절은 바뀌기 2주 전부터 다음 계절', () => {
  assert.equal(pick('2027-02-08').season.season, '겨울');
  assert.equal(pick('2027-02-15').season.season, '봄');
  assert.deepEqual(pick('2027-02-15').season.fabrics, ['면 20수', '린넨', '거즈', '얇은 니트']);
});

t('학교 행사 기간이 아니면 다음 행사를 미리 준비로', () => {
  const r = pick('2026-12-07');
  assert.equal(r.school.theme, '졸업');
  assert.equal(r.school.early, true);
  assert.equal(pick('2026-12-21').school.early, false);
});

t('아기 엄마 칸은 매주 그 계절의 아기 원단', () => {
  assert.deepEqual(pick('2027-07-05').baby.fabrics, ['이중거즈']);
  assert.equal(pick('2027-07-05').baby.theme, '여름 아기 원단');
});

t('네 칸 모두 칸 이름이 붙는다', () => {
  const r = pick('2026-12-21');
  assert.deepEqual(
    [r.holiday.label, r.season.label, r.diy.label, r.baby.label],
    ['행사·기념일', '계절 원단', 'DIY 추천', '아기 엄마'],
  );
});

// ── 2단계: 특일 정보 API (네트워크 없이, 가짜 응답으로) ─────────────
const res = (items) => ({ response: { header: { resultCode: '00', resultMsg: 'NORMAL SERVICE.' }, body: { items } } });

t('응답 파싱: item 이 배열이면 쉬는 날만 남긴다', () => {
  const got = parseHolidayItems(res({ item: [
    { dateName: '설날', isHoliday: 'Y', locdate: 20270207 },
    { dateName: '어떤 기념일', isHoliday: 'N', locdate: 20270210 },
  ] }));
  assert.deepEqual(got, [{ date: '2027-02-07', name: '설날' }]);
});

t('응답 파싱: item 이 하나라서 객체여도, 비어 있어도 받는다', () => {
  assert.deepEqual(parseHolidayItems(res({ item: { dateName: '삼일절', isHoliday: 'Y', locdate: 20270301 } })), [{ date: '2027-03-01', name: '삼일절' }]);
  assert.deepEqual(parseHolidayItems(res('')), []);
});

t('응답 파싱: 결과 코드가 00 이 아니면 오류', () => {
  assert.throws(() => parseHolidayItems({ response: { header: { resultCode: '30', resultMsg: 'SERVICE_KEY_IS_NOT_REGISTERED_ERROR' } } }), /특일 정보 API 오류: 30/);
});

await tt('한 해를 12달로 나눠 받고, 키는 오류에 찍히지 않는다', async () => {
  const urls = [];
  const fakeFetch = async (url) => { urls.push(url); return { status: 200, text: async () => JSON.stringify(res(url.includes('solMonth=12') ? { item: { dateName: '기독탄신일', isHoliday: 'Y', locdate: 20271225 } } : '')) }; };
  const got = await fetchHolidayYear(2027, { key: 'abc+/=', fetchFn: fakeFetch });
  assert.equal(urls.length, 12);
  assert.ok(urls[1].includes('solYear=2027&solMonth=02'));
  assert.ok(urls[0].includes('serviceKey=abc%2B%2F%3D')); // Decoding 키는 인코딩해서 보낸다
  assert.deepEqual(got, [{ date: '2027-12-25', name: '기독탄신일' }]);

  const xmlFetch = async () => ({ status: 200, text: async () => '<OpenAPI_ServiceResponse><returnAuthMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</returnAuthMsg></OpenAPI_ServiceResponse>' });
  await assert.rejects(fetchHolidayYear(2027, { key: 'SECRET', fetchFn: xmlFetch }), (err) => /활용신청/.test(err.message) && !err.message.includes('SECRET'));
  await assert.rejects(fetchHolidayYear(2027, { key: '', fetchFn: xmlFetch }), /DATA_GO_KR_KEY 가 없습니다/);
});

t('maskKey 는 주소 속 키를 가린다', () => {
  assert.equal(maskKey('https://x/y?serviceKey=SECRET&solYear=2027'), 'https://x/y?serviceKey=***&solYear=2027');
});

t('행사표에 없는 공휴일 이름을 찾아낸다 (건너뛰는 날은 빼고)', () => {
  assert.deepEqual(unknownNames(H(['2027-12-25', '기독탄신일'], ['2027-10-03', '개천절'], ['2026-06-03', '전국동시지방선거'], ['2027-05-03', '대체공휴일(노동절)'], ['2027-01-01', '어떤 새 공휴일']), rules.events), ['어떤 새 공휴일']);
});

// ── 3단계: 연습용 원단과 추천 점수 ─────────────────────────
const F = (id, store, extra = {}) => ({
  id, name: id, kind: '원단', materials: [], colors: [], thickness: '중간', patterns: [], uses: [],
  widthCm: 110, store, floor: '1층', photo: null, soldOut: false, hidden: false, demo: true, ...extra,
});
const winterBaby = { materials: ['누빔', '극세사'], thickness: '두꺼움', colors: ['크림'], patterns: ['무지'], uses: ['속싸개'], avoid: [] };

t('점수: 소재 3, 용도 2, 색 2, 두께 1, 무늬 1', () => {
  const all = F('F-1', 'A', { materials: ['누빔', '면'], colors: ['크림'], thickness: '두꺼움', patterns: ['무지'], uses: ['속싸개', '이불'] });
  assert.equal(scoreFabric(all, winterBaby).score, 9);
  assert.equal(scoreFabric(F('F-2', 'A', { materials: ['극세사'] }), winterBaby).score, 3);
  assert.equal(scoreFabric(F('F-3', 'A', { thickness: '두꺼움', patterns: ['무지'] }), winterBaby).score, 2);
});

t('소재는 "면"이 "면 20수"를 잡듯 포함 관계도 맞는 것으로 본다', () => {
  assert.equal(scoreFabric(F('F-1', 'A', { materials: ['면 20수'] }), { materials: ['면'] }).score, 3);
  assert.equal(scoreFabric(F('F-1', 'A', { thickness: '얇음' }), { thickness: '얇음~중간' }).score, 1);
});

t('후보: 3점 미만·품절·숨김은 빼고, 한 가게 2개, 20개까지, 점수 순(같으면 id 순)', () => {
  const fabrics = [
    F('F-01', 'A', { materials: ['누빔'] }),
    F('F-02', 'A', { materials: ['누빔'], colors: ['크림'] }),
    F('F-03', 'A', { materials: ['누빔'], colors: ['크림'], uses: ['속싸개'] }), // A 가게 3번째 → 점수 낮은 F-01 이 빠짐
    F('F-04', 'B', { materials: ['극세사'], soldOut: true }),
    F('F-05', 'B', { materials: ['극세사'], hidden: true }),
    F('F-06', 'B', { thickness: '두꺼움', patterns: ['무지'] }), // 2점
    F('F-07', 'C', { materials: ['극세사'] }),
  ];
  assert.deepEqual(shortlist(fabrics, winterBaby).map((c) => c.fabric.id), ['F-03', 'F-02', 'F-07']);
  const many = Array.from({ length: 30 }, (_, i) => F(`F-${String(i).padStart(2, '0')}`, `S${i}`, { materials: ['누빔'] }));
  assert.equal(shortlist(many, winterBaby).length, 20);
});

t('피할 것에 걸린 원단은 뺀다', () => {
  const fabrics = [F('F-1', 'A', { materials: ['극세사', '털 빠짐 많음'] }), F('F-2', 'B', { materials: ['누빔'] })];
  assert.deepEqual(shortlist(fabrics, { ...winterBaby, avoid: ['털 빠짐'] }).map((c) => c.fabric.id), ['F-2']);
});

t('추천 마무리: 후보에 없는 id 는 버리고 6개까지 채운다', () => {
  const cands = shortlist(Array.from({ length: 10 }, (_, i) => F(`F-${i}`, `S${i}`, { materials: ['누빔'] })), winterBaby);
  const got = finalizeRecommendations([{ fabricId: 'F-3', reason: '누빔이라 따뜻해요' }, { fabricId: 'F-999', reason: '없는 원단' }], cands);
  assert.equal(got.items.length, 6);
  assert.deepEqual(got.items[0], { fabricId: 'F-3', reason: '누빔이라 따뜻해요', score: 3 });
  assert.ok(!got.items.some((it) => it.fabricId === 'F-999'));
  assert.equal(got.items[1].reason, '소재가 이 배너의 누빔과 같아요');
  assert.equal(got.needsHelper, false);
});

t('맞는 원단이 3개보다 적으면 빈 화면 대신 needsHelper', () => {
  const cands = shortlist([F('F-1', 'A', { materials: ['누빔'] }), F('F-2', 'B', { materials: ['극세사'] })], winterBaby);
  const got = finalizeRecommendations([], cands);
  assert.equal(got.items.length, 2);
  assert.equal(got.needsHelper, true);
});

t('더보기 = 관련 원단: 소재나 용도가 맞으면 넣고, 품절·숨김은 빼고, 소재가 맞는 원단 먼저, 문구에 먼저 적힌 소재 먼저, 그 안에서 가게를 돌아가며 회차마다 순서를 민다', () => {
  const fs2 = [
    F('A1', 'A', { materials: ['누빔'] }), F('A2', 'A', { materials: ['면'], uses: ['방석'] }), F('A3', 'A', { materials: ['린넨'] }),
    F('B1', 'B', { materials: ['누빔'], soldOut: true }), F('B2', 'B', { materials: ['기모'] }),
    F('C1', 'C', { materials: ['누빔'], hidden: true }), F('C2', 'C', { uses: ['방석'] }),
  ];
  const rq = relatedQuery({ slot: 'diy', fabricQuery: { materials: ['누빔', '기모'], uses: ['방석'], colors: ['크림'] } });
  assert.deepEqual(rq, { materials: ['누빔', '기모'], uses: ['방석'], colors: [], patterns: [], avoid: [], fill: [], newOnly: false }); // 색·무늬는 ⑤ 트렌드 칸만
  assert.deepEqual(relatedFabrics(fs2, rq, { round: 0 }).map((f) => f.id), ['A1', 'B2', 'A2', 'C2']);
  // 회차가 바뀌어도 먼저 적힌 소재(누빔) 원단이 기모 원단보다 앞. 같은 자리(용도만 맞은 A2·C2)끼리는 가게 순서를 민다 (2026-12-13 밤)
  assert.deepEqual(relatedFabrics(fs2, rq, { round: 1 }).map((f) => f.id), ['A1', 'B2', 'C2', 'A2']);
  const nq = relatedQuery({ slot: 'new', fabricQuery: { materials: ['누빔'] } });
  assert.deepEqual(relatedFabrics(fs2, nq, { newIds: ['A3', 'B1'] }).map((f) => f.id), ['A3']); // 새 원단이어도 품절이면 뺀다
});

t('추천 이유의 조사: 누빔과 / 거즈와', () => {
  assert.equal(fallbackReason([{ field: 'materials', value: '거즈' }]), '소재가 이 배너의 거즈와 같아요');
  assert.equal(fallbackReason([{ field: 'uses', value: '속싸개' }]), '속싸개 만들기에 좋아요');
});

t('연습용 원단 파일: 72개, id 가 겹치지 않고, 모두 시연용 표시', () => {
  // 2026-12-12 사용자 결정: 실제 원단 데이터(SWATCHON) 대신 다시 시연용 가상 데이터. 실제 데이터는 npm run fabrics:real 로 언제든 바꿀 수 있다
  const data = readJson('data/demo-fabrics.json');
  assert.match(data.note, /시연용 가상 데이터/);
  assert.equal(data.items.length, 72);
  assert.equal(new Set(data.items.map((f) => f.id)).size, 72);
  assert.ok(data.items.every((f) => f.demo === true));
});

t('실제 원단 바꾸기: 영어 분류를 규칙표의 한국어 소재 이름으로 옮긴다', () => {
  const row = (o) => ({ 원단코드: 'QL-1', '원단명(영문)': 'x', 상태: 'published', 원단종류: '', 섬유구성: '', 패턴: 'Solid', '가공/후가공': '', 기능: '', 추천용도: '', '중량(gsm)': '200', '폭(inch)': '58', '컬러 목록': '#1 Ivory; #2 Deep Green; #3 #REF', 공급사코드: 'KRAA1', 신규입고: 'False', ...o });
  assert.deepEqual(materialsOf(row({ 원단종류: 'Woven > Twill Weave > Flannel', 섬유구성: 'Cotton 100%', 패턴: 'Plaid', '가공/후가공': 'Mechanical > Brushed (front)' })),
    ['순면', '면', '플란넬', '기모', '체크 기모', '면 체크', '체크']);
  assert.deepEqual(materialsOf(row({ 원단종류: 'Knit > Pile Knit > Sherpa', 섬유구성: 'Polyester 100%' })), ['폴리에스터', '뽀글이']);
  assert.ok(materialsOf(row({ 원단종류: 'Knit > Double > Quilted Knit', 섬유구성: 'Cotton 60%, Polyester 40%' })).includes('누빔'));
  assert.ok(materialsOf(row({ 원단종류: 'Woven > Plain > Plain Weave', 섬유구성: 'Wool 50%, Polyester 50%' })).includes('울 혼방'));
  const f = toFabric(row({ 원단종류: 'Woven > Plain > Gauze', 섬유구성: 'Cotton 100%', 신규입고: 'True', '중량(gsm)': '90' }));
  assert.deepEqual(f.colors, ['아이보리', '그린']);
  assert.equal(f.thickness, '얇음');
  assert.equal(f.widthCm, 147);
  assert.equal(f.addedAt, '2026-12-11');
  assert.equal(f.store, '공급사 KRAA1');
  assert.equal(toFabric(row({ 섬유구성: 'Spandex 100%' })), null); // 옮길 소재가 없으면 뺀다
  const csv = parseCsv('﻿a,b\n"1, 2","x ""y"""\n');
  assert.deepEqual(csv, [{ a: '1, 2', b: 'x "y"' }]);
});

t('1년 52주 내내 ①~④ 칸마다 더보기 원단이 3개 이상 나온다', () => {
  const { items: fabrics } = readJson('data/demo-fabrics.json');
  let week = '2026-12-21';
  for (let i = 0; i < 53; i++, week = addDays(week, 7)) {
    const themes = pickCalendarThemes(week, loadHolidays(week).items, rules);
    for (const slot of ['holiday', 'season', 'diy', 'baby']) {
      if (!themes[slot].showMore) continue;
      const got = finalizeRecommendations([], shortlist(fabrics, queryFromTheme(themes[slot])));
      assert.ok(got.items.length >= 3, `${week} ${slot} ${themes[slot].theme}: ${got.items.length}개`);
    }
  }
});

// ── 4단계: AI 연결 (가짜 AI 로, 네트워크 없이) ─────────────
/** 정해 둔 응답을 차례로 돌려주고, 받은 요청을 calls 에 모으는 가짜 client */
function fakeClient(responses) {
  const calls = [];
  return { calls, beta: { messages: { create: async (params) => { calls.push(structuredClone(params)); return responses.shift(); } } } };
}
const reply = (obj, extra = {}) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: typeof obj === 'string' ? obj : JSON.stringify(obj) }], ...extra });
const winter = rules.season.seasons.find((s) => s.name === '겨울');
const summer = rules.season.seasons.find((s) => s.name === '여름');
const babyTheme = pick('2026-12-21').baby;
const goodBaby = {
  slot: 'baby', theme: '겨울 아기 이불', eyebrow: '포근하게 재우는', title: '우리 아기 낮잠 이불',
  titleFont: 'sans', desc: ['누빔과 극세사로', '직접 만드는 겨울 이불'], pointColor: '#6B4A33', imagePrompt: 'quilted baby blanket on a bed, soft light, blanket on the left half, the right side softly blurred',
  fabricQuery: { materials: ['누빔', '극세사', '순면'], thickness: '두꺼움', colors: ['크림'], patterns: ['무지'], uses: ['낮잠 이불'], avoid: [] },
};

t('글자 대비: 흰색과 검정은 21:1, 밝은 상자에는 검은 글자, 어두운 상자에는 흰 글자', () => {
  assert.equal(Math.round(contrastRatio('#FFFFFF', '#000000')), 21);
  assert.equal(pickTextColor('#EFE6DA'), '#1A1A1A');
  assert.equal(pickTextColor('#1F3A5F'), '#FFFFFF');
});

t('문구 검사: 기획서 예시 배너는 통과', () => {
  const { errors } = checkDraft(goodBaby, { theme: babyTheme, season: winter });
  assert.deepEqual(errors, []);
});

t('문구 검사: 13자 제목, 가격, 할인, 다른 계절 소재를 잡는다', () => {
  const bad = { ...goodBaby, title: '우리 아기 낮잠 이불 만들기', desc: ['한 마에 9,900원', '지금 할인 중'] };
  const { errors } = checkDraft(bad, { theme: babyTheme, season: winter });
  assert.ok(errors.some((e) => /제목/.test(e)));
  assert.ok(errors.some((e) => /9,900원/.test(e)));
  assert.ok(errors.some((e) => /할인/.test(e)));
  const augustBaby = { ...goodBaby, fabricQuery: { ...goodBaby.fabricQuery, materials: ['기모'] } };
  const summerBaby = pick('2027-08-02').baby;
  assert.ok(checkDraft(augustBaby, { theme: summerBaby, season: summer }).errors.some((e) => /기모/.test(e)));
});

t('문구 검사: 영어 SALE, 글씨체, 크림 바탕에서 안 보이는 제목 색을 잡는다', () => {
  const check = (patch) => checkDraft({ ...goodBaby, ...patch }, { theme: babyTheme, season: winter }).errors;
  assert.ok(check({ title: '겨울 이불 SALE' }).some((e) => /SALE/.test(e)));
  assert.ok(check({ titleFont: 'comic' }).some((e) => /글씨체/.test(e)));
  assert.ok(check({ pointColor: '#E8C9A0' }).some((e) => /너무 밝아요/.test(e)));
  assert.deepEqual(check({ titleFont: 'serif', pointColor: '#9B1C2E' }), []);
});

t('문구 검사: 기리는 날에는 판매 말을 쓰지 않는다', () => {
  const memorial = pick('2027-03-01', H(['2027-03-01', '삼일절'])).holiday;
  const draft = { ...goodBaby, slot: 'holiday', eyebrow: '1919년 3월 1일', titleFont: 'serif', title: '그날을 기억합니다', desc: ['태극기 원단 구매하기', ''], fabricQuery: { materials: [], thickness: '', colors: [], patterns: [], uses: [], avoid: [] } };
  const errs = checkDraft(draft, { theme: memorial, season: rules.season.seasons[0] }).errors;
  assert.ok(errs.some((e) => /기리는 날에는 판매 말/.test(e)));
  const calm = { ...draft, desc: ['그날의 외침을 기억해요', ''], titleFont: 'sans' };
  assert.deepEqual(checkDraft(calm, { theme: memorial, season: rules.season.seasons[0] }).errors, ['행사·기념일: 기리는 날 제목은 명조(serif)로']);
});

await tt('Claude askJson: 기본 모델·거절 대비·JSON 모양을 보내고, 검사에 걸리면 한 번 다시 묻는다', async () => {
  const client = fakeClient([reply({ n: 1 }), reply({ n: 2 })]);
  const got = await askJson({ ai: makeClaude({ client }), system: 's', prompt: 'p', schema: { type: 'object' }, validate: (d) => (d.n === 2 ? [] : ['n 은 2여야 해요']) });
  assert.deepEqual(got, { n: 2 });
  assert.equal(client.calls.length, 2);
  assert.equal(client.calls[0].model, 'claude-opus-5-5');
  assert.deepEqual(client.calls[0].betas, ['server-side-fallback-2026-07-01']);
  assert.equal(client.calls[0].fallbacks, 'default');
  assert.equal(client.calls[0].output_config.format.type, 'json_schema');
  assert.match(client.calls[1].messages[0].content, /n 은 2여야 해요/);
});

await tt('Claude askJson: 거절하면 알아듣기 쉬운 오류', async () => {
  const client = fakeClient([{ stop_reason: 'refusal', content: [], stop_details: { category: null } }]);
  await assert.rejects(askJson({ ai: makeClaude({ client }), system: 's', prompt: 'p', schema: {} }), /거절/);
});

await tt('Claude 웹 검색: 중간에 멈추면(pause_turn) 이어서 묻고, 출처 링크를 모은다', async () => {
  const client = fakeClient([
    { stop_reason: 'pause_turn', container: { id: 'c1' }, content: [
      { type: 'server_tool_use', id: 'srv1', name: 'web_search', input: { query: '겨울 원단 트렌드' } },
      { type: 'web_search_tool_result', tool_use_id: 'srv1', content: [{ type: 'web_search_result', url: 'https://example.com/a', title: '기사 A' }] },
    ] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: '올겨울은 버건디와 부클레가 많이 보여요.' }] },
  ]);
  const got = await makeClaude({ client }).search({ system: 's', prompt: 'p' });
  assert.equal(client.calls.length, 2);
  assert.equal(client.calls[1].container, 'c1');
  assert.equal(client.calls[1].messages.at(-1).role, 'assistant');
  assert.match(got.text, /버건디/);
  assert.deepEqual(got.sources, [{ title: '기사 A', url: 'https://example.com/a' }]);
});

// 칸마다 제목을 다르게 (같은 제목은 칸끼리 겹침으로 걸린다)
const SLOT_TITLES = { new: '이번에 온 원단', search: '많이 찾는 원단', trend: '겨울 감성 컬러', baby: '우리 아기 낮잠 이불', diy: '넥워머 만들기', season: '포근한 겨울 원단', holiday: '성탄 준비 원단' };
const sixDrafts = (overrides = {}) => ['new', 'search', 'trend', 'baby', 'diy', 'season', 'holiday'].map((slot) => ({ ...goodBaby, slot, title: SLOT_TITLES[slot], ...(overrides[slot] ?? {}) }));

await tt('배너 기획: 6칸을 칸 순서대로 돌려주고, 문제가 있는 칸만 다시 쓴 것으로 바꾼다', async () => {
  const themes = pick('2026-12-21', H(['2026-12-25', '기독탄신일']));
  const trends = { colors: ['버건디', '크림', '네이비'], materials: ['누빔', '기모', '울'], patterns: ['체크', '헤링본', '무지'], summary: '', sources: [] };
  const first = sixDrafts({ diy: { title: '넥워머 만들기 특가' } });
  const second = sixDrafts({ diy: { title: '넥워머 만들기' } });
  const client = fakeClient([reply({ banners: first }), reply({ banners: second })]);
  const drafts = await planBanners({ ai: makeClaude({ client }), week: themes.week, themes, trends, searchWord: '누빔', rules });
  assert.deepEqual(drafts.map((d) => d.slot), ['holiday', 'season', 'diy', 'baby', 'trend', 'search', 'new']);
  assert.equal(drafts[2].title, '넥워머 만들기');
  assert.deepEqual(drafts[2].errors, []);
  assert.equal(client.calls.length, 2);
});

await tt('배너 기획: 트렌드 검색을 못 한 주에는 ⑤칸에 인기·유행 같은 말을 못 쓴다', async () => {
  const themes = pick('2026-12-21', H(['2026-12-25', '기독탄신일']));
  const trends = { colors: ['레드', '그린', '네이비'], materials: ['기모', '플리스', '누빔'], patterns: ['체크', '헤링본', '무지'], summary: '', sources: [], fallback: true };
  const first = sixDrafts({ trend: { eyebrow: '겨울 인기 스타일' } });
  const second = sixDrafts({ trend: { eyebrow: '이번 주 겨울 제안' } });
  const client = fakeClient([reply({ banners: first }), reply({ banners: second })]);
  const drafts = await planBanners({ ai: makeClaude({ client }), week: themes.week, themes, trends, searchWord: '누빔', rules });
  assert.equal(drafts[4].eyebrow, '이번 주 겨울 제안');
  assert.deepEqual(drafts[4].errors, []);
  assert.match(client.calls[1].messages[0].content, /인기/);
});

await tt('배너 기획: 지난 회차 사진 장면을 보내고, 같은 칸 장면과 다르게 쓰라고 한다', async () => {
  const themes = pick('2026-12-21', H(['2026-12-25', '기독탄신일']));
  const trends = { colors: ['버건디', '크림', '네이비'], materials: ['누빔', '기모', '울'], patterns: ['체크', '헤링본', '무지'], summary: '', sources: [] };
  const client = fakeClient([reply({ banners: sixDrafts() })]);
  const previous = { week: '2026-12-18', legacy: false, scenes: { holiday: { image: 'quilted tree ornaments on a snowy windowsill', design: ['gift wrap close-up', 'ribbon spools'] } } };
  await planBanners({ ai: makeClaude({ client }), week: themes.week, themes, trends, searchWord: '누빔', rules, previous });
  const sent = client.calls[0].messages[0].content;
  assert.match(sent, /지난 회차\(2026-12-18\) 사진/);
  assert.match(sent, /행사·기념일 큰 사진: quilted tree ornaments on a snowy windowsill/);
  assert.match(sent, /gift wrap close-up \/ ribbon spools/);
  assert.match(client.calls[0].system, /지난 사진과 겹치지 않게/);
  // 지난 회차가 없으면 아무것도 붙이지 않는다
  const none = fakeClient([reply({ banners: sixDrafts() })]);
  await planBanners({ ai: makeClaude({ client: none }), week: themes.week, themes, trends, searchWord: '누빔', rules });
  assert.doesNotMatch(none.calls[0].messages[0].content, /지난 회차/);
});

await tt('지난 회차 장면 읽기: 이 컴퓨터의 plan.json → 사이트 기록 → 고정 장면 시절 순서로 찾는다', async () => {
  const { previousScenes, describePrevious, LEGACY_SCENE } = await import('./scenes.mjs');
  const fsx = await import('node:fs'); const pathx = await import('node:path'); const osx = await import('node:os');
  const out = fsx.mkdtempSync(pathx.join(osx.tmpdir(), 'scenes-'));
  const put = (rel, data) => { fsx.mkdirSync(pathx.dirname(pathx.join(out, rel)), { recursive: true }); fsx.writeFileSync(pathx.join(out, rel), JSON.stringify(data)); };
  assert.equal(previousScenes('2026-12-17', out), null); // 걸린 회차가 없음
  put('current.json', { week: '2026-12-14' });
  assert.equal(previousScenes('2026-12-14', out), null); // 같은 회차를 다시 만들 때
  // 1) 사이트 기록에 장면이 없으면 = 고정 장면 시절
  put('history.json', [{ week: '2026-12-14', searchWord: '기모' }]);
  const legacy = previousScenes('2026-12-17', out);
  assert.equal(legacy.legacy, true);
  assert.match(describePrevious(legacy), new RegExp(LEGACY_SCENE));
  // 2) 사이트 기록에 장면이 있으면 그것
  put('history.json', [{ week: '2026-12-14', searchWord: '기모', scenes: { baby: { image: 'pastel nursery shelf', design: [] } } }]);
  assert.deepEqual(previousScenes('2026-12-17', out), { week: '2026-12-14', legacy: false, scenes: { baby: { image: 'pastel nursery shelf', design: [] } } });
  // 3) 이 컴퓨터에 새 방식 plan.json 이 있으면 그것이 먼저
  put('2026-12-14/plan.json', { freeScene: true, banners: [{ slot: 'diy', imagePrompt: 'apron on a workbench', designPrompts: ['apron pocket detail'] }] });
  assert.deepEqual(previousScenes('2026-12-17', out).scenes, { diy: { image: 'apron on a workbench', design: ['apron pocket detail'] } });
  assert.equal(describePrevious(null), '');
  fsx.rmSync(out, { recursive: true, force: true });
});

await tt('원단 고르기: 후보 id 만 고를 수 있게 하고, 후보가 없으면 AI 를 부르지 않는다', async () => {
  const { items: fabrics } = readJson('data/demo-fabrics.json');
  const cands = shortlist(fabrics, goodBaby.fabricQuery);
  const client = fakeClient([reply({ picks: [{ fabricId: cands[0].fabric.id, reason: '누빔이라 따뜻해요' }] })]);
  const picks = await pickRecommendations({ ai: makeClaude({ client }), banner: goodBaby, candidates: cands });
  assert.deepEqual(picks, [{ fabricId: cands[0].fabric.id, reason: '누빔이라 따뜻해요' }]);
  const idSchema = client.calls[0].output_config.format.schema.properties.picks.items.properties.fabricId;
  assert.deepEqual(idSchema.enum, cands.map((c) => c.fabric.id));
  const empty = fakeClient([]);
  assert.deepEqual(await pickRecommendations({ ai: makeClaude({ client: empty }), banner: goodBaby, candidates: [] }), []);
  assert.equal(empty.calls.length, 0);
});

// ── 제미나이 (가짜 인터넷으로) ──────────────────────────
/** 정해 둔 [상태 번호, 몸통] 을 차례로 돌려주고, 받은 요청을 calls 에 모으는 가짜 fetch */
function fakeFetch(replies) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    const [status, body] = replies.shift();
    return { ok: status < 300, status, text: async () => JSON.stringify(body) };
  };
  return Object.assign(fn, { calls });
}
const gem = (text, extra = {}) => [200, { candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: '생각 중...', thought: true }, { text }] }, ...extra }] }];
const ask = (ai) => ai.json({ system: 's', prompt: 'p', schema: {} });

t('AI 고르기: 열쇠가 있는 쪽, 둘 다 있으면 제미나이, AI_PROVIDER 가 먼저', () => {
  assert.equal(makeAi({ env: { GEMINI_API_KEY: 'g' } }).name, 'gemini');
  assert.equal(makeAi({ env: { ANTHROPIC_API_KEY: 'a' } }).name, 'claude');
  assert.equal(makeAi({ env: { GEMINI_API_KEY: 'g', ANTHROPIC_API_KEY: 'a' } }).name, 'gemini');
  assert.equal(makeAi({ env: { GEMINI_API_KEY: 'g', ANTHROPIC_API_KEY: 'a', AI_PROVIDER: 'claude' } }).name, 'claude');
  assert.equal(makeAi({ env: { GEMINI_API_KEY: 'g' } }).model, 'gemini-3.8-flash');
  assert.equal(makeAi({ env: { GEMINI_API_KEY: 'g', GEMINI_MODEL: 'gemini-x' } }).model, 'gemini-x');
  assert.throws(() => makeAi({ env: {} }), /GEMINI_API_KEY/);
});

await tt('제미나이 JSON: 열쇠는 머리글로만 보내고, JSON 모양을 요청하고, 생각 조각은 뺀다', async () => {
  const f = fakeFetch([gem('{"n":2}')]);
  const got = await askJson({ ai: makeGemini({ key: 'SECRET-KEY', fetchFn: f }), system: 's', prompt: 'p', schema: { type: 'object' } });
  assert.deepEqual(got, { n: 2 });
  assert.match(f.calls[0].url, /\/v1beta\/models\/gemini-3\.8-flash:generateContent$/);
  assert.ok(!f.calls[0].url.includes('SECRET-KEY'));
  assert.equal(f.calls[0].headers['x-goog-api-key'], 'SECRET-KEY');
  assert.equal(f.calls[0].body.systemInstruction.parts[0].text, 's');
  assert.equal(f.calls[0].body.generationConfig.responseMimeType, 'application/json');
  assert.deepEqual(f.calls[0].body.generationConfig.responseJsonSchema, { type: 'object' });
});

await tt('제미나이 검색: 구글 검색 도구를 켜고, 출처 링크를 겹치지 않게 모으고, 막히면 다시 묻지 않는다', async () => {
  const web = { web: { uri: 'https://example.com/a', title: 'example.com' } };
  const f = fakeFetch([gem('올겨울은 버건디가 많이 보여요.', { groundingMetadata: { groundingChunks: [web, web] } })]);
  const got = await makeGemini({ key: 'k', fetchFn: f }).search({ system: 's', prompt: 'p' });
  assert.deepEqual(f.calls[0].body.tools, [{ googleSearch: {} }]);
  assert.equal(f.calls[0].body.generationConfig, undefined);
  assert.match(got.text, /버건디/);
  assert.deepEqual(got.sources, [{ title: 'example.com', url: 'https://example.com/a' }]);

  const quota = fakeFetch([[429, { error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'quota' } }], gem('안 쓰임')]);
  await assert.rejects(makeGemini({ key: 'k', fetchFn: quota, sleep: async () => {} }).search({ system: 's', prompt: 'p' }));
  assert.equal(quota.calls.length, 1); // 검색은 다시 묻지 않는다
});

await tt('제미나이: 거절, 사용량 초과, 틀린 열쇠, 없는 모델을 알아듣기 쉬운 말로', async () => {
  await assert.rejects(ask(makeGemini({ key: 'k', fetchFn: fakeFetch([[200, { promptFeedback: { blockReason: 'SAFETY' } }]]) })), /거절/);
  await assert.rejects(ask(makeGemini({ key: 'k', fetchFn: fakeFetch([[200, { candidates: [{ finishReason: 'SAFETY', content: { parts: [] } }] }]]) })), /거절/);

  const waits = [];
  const retryInfo = { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '7s' };
  const once = fakeFetch([[429, { error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'quota', details: [retryInfo] } }], gem('{"ok":true}')]);
  assert.equal(await ask(makeGemini({ key: 'k', fetchFn: once, sleep: async (ms) => waits.push(ms) })), '{"ok":true}');
  assert.deepEqual(waits, [7000]);

  const quota = [429, { error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'quota' } }];
  const busy = fakeFetch([quota, quota, quota]);
  const busyErr = await ask(makeGemini({ key: 'k', fetchFn: busy, sleep: async () => {}, backupModel: null })).catch((e) => e);
  assert.equal(busy.calls.length, 3);
  assert.match(explainError(busyErr), /무료 사용량/);

  const bad = fakeFetch([[400, { error: { code: 400, status: 'INVALID_ARGUMENT', message: 'API key not valid. (bad-key-123)' } }]]);
  const badErr = await ask(makeGemini({ key: 'bad-key-123', fetchFn: bad })).catch((e) => e);
  assert.equal(bad.calls.length, 1);
  assert.ok(!badErr.message.includes('bad-key-123'));
  assert.match(explainError(badErr), /GEMINI_API_KEY/);

  const missing = fakeFetch([[404, { error: { code: 404, status: 'NOT_FOUND', message: 'models/gemini-x is not found' } }]]);
  // 예비 모델이 없을 때만 바로 오류 안내 (예비 모델이 있으면 그쪽으로 바꾼다: 아래 '모델을 찾을 수 없으면' 시험)
  assert.match(explainError(await ask(makeGemini({ key: 'k', model: 'gemini-x', backupModel: null, fetchFn: missing })).catch((e) => e)), /GEMINI_MODEL/);
});

await tt('제미나이: 기본 모델이 계속 바쁘면 예비 모델로 바꿔 타고, 그 뒤로는 예비 모델만 쓴다', async () => {
  const busy = [503, { error: { code: 503, status: 'UNAVAILABLE', message: 'high demand' } }];
  const f = fakeFetch([busy, busy, busy, gem('{"a":1}'), gem('{"b":2}')]);
  const said = [];
  const ai = makeGemini({ key: 'k', fetchFn: f, sleep: async () => {}, log: (m) => said.push(m) });
  assert.equal(await ask(ai), '{"a":1}');
  assert.equal(await ask(ai), '{"b":2}');
  assert.deepEqual(f.calls.map((c) => c.url.match(/models\/(.+):/)[1]), ['gemini-3.8-flash', 'gemini-3.8-flash', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.6-flash']);
  assert.equal(ai.model, 'gemini-3.6-flash');
  assert.match(said[0], /바빠서/);
});

t('배너 그리기: AI 글은 HTML 로 바꿔 넣고, 가운데 정렬 배너·넘겨 보기·더보기 버튼을 그린다', () => {
  const { items: fabrics } = readJson('data/demo-fabrics.json');
  const f = fabrics[0];
  const base = { ...goodBaby, label: '아기 엄마', memorial: false, showMore: true, errors: [], related: { materials: ['누빔'], uses: ['방석'], newOnly: false }, relatedIds: [f.id] };
  const html = renderPage({ week: '2026-12-21', ai: 'gemini test', trends: { fallback: true }, banners: [
    { ...base, slot: 'baby', title: '<script>alert(1)</script>' },
    { ...base, slot: 'holiday', memorial: true, showMore: false, titleFont: 'serif', pointColor: 'red; background:url(x)' },
    { ...base, slot: 'season', image: 'images/season.jpg' },
    { ...base, slot: 'school', images: { left: 'images/school-left.jpg', right: 'images/school-right.jpg' } },
  ] }, fabrics);
  assert.ok(!html.includes('<script>alert(1)'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.match(html, /Noto\+Serif\+KR/);
  assert.match(html, /pretendard/);
  assert.match(html, /class="title sans"/);
  assert.match(html, /class="title serif"/);
  assert.equal(html.match(/class="slide"/g).length, 4); // 넘겨 보기 칸
  assert.equal(html.match(/aria-label="\d번째 배너"/g).length, 4); // 점
  assert.equal(html.match(/class="more"/g).length, 6); // 더보기 있는 2장 × (넘겨 보기 + 칸별 확인). 기리는 날은 없다
  assert.match(html, /--point:#6B4A33/);
  assert.ok(!html.includes('url(x)')); // 이상한 색 값은 기본 색으로
  assert.match(html, /<img src="images\/season.jpg"/);
  assert.match(html, /class="banner wide text-right"/); // 사진 한 장이면 사진 위에 글
  assert.match(html, /class="ai-badge"[^>]*>AI 생성</); // 법: AI 생성 표시
  assert.match(html, /<img class="pic l" src="images\/school-left.jpg"/);
  assert.match(html, /<img class="pic r" src="images\/school-right.jpg"/);
  assert.match(html, /사진 자리/);
  assert.ok(html.includes(f.name));
  assert.match(html, /소재\(누빔\) 또는 용도\(방석\)가 맞는 원단 전부/);
  assert.match(html, /계절 기본값/);
  assert.ok(!/가격|할인/.test(html));
});

await tt('사진 넣기(Pexels): 소품 목록으로 검색하고, 열쇠는 머리글로만, 사진과 출처를 저장한다', async () => {
  assert.deepEqual(sideQueries('red plaid fabric, pine branches, thread spools.'), { left: 'red plaid fabric', right: 'pine branches' });
  assert.ok(sidePrompts('red plaid fabric.').left.endsWith('red plaid fabric.'));
  assert.ok(!/cream|window|empty|no text|no people/i.test(sidePrompts('red plaid fabric.').right));

  const jpg = Buffer.from('fake-jpeg');
  const calls = [];
  let n = 0;
  const photo = () => ({ id: ++n, url: `https://www.pexels.com/photo/${n}/`, photographer: '홍길동', photographer_url: 'https://www.pexels.com/@hong', alt: 'red fabric', src: { large2x: `https://images.pexels.com/${n}.jpg` } });
  const fetchFn = async (url, init) => {
    calls.push({ url, init });
    if (url.startsWith('https://api.pexels.com/')) return { ok: true, status: 200, text: async () => JSON.stringify({ photos: [photo(), photo()] }) };
    return { ok: true, status: 200, arrayBuffer: async () => jpg };
  };
  const imageAi = makeImageSource({ env: { PEXELS_API_KEY: 'KEY-123' }, fetchFn });
  assert.equal(imageAi.name, 'pexels');
  const dir = fsx.mkdtempSync(pathx.join(os.tmpdir(), 'banner-test-'));
  const banners = [{ slot: 'holiday', label: '공휴일', imagePrompt: 'red plaid fabric, pine branches.' }, { slot: 'season', label: '계절', imagePrompt: '' }];
  await drawBanners({ imageAi, banners, dir });
  const searches = calls.filter((c) => c.url.startsWith('https://api.pexels.com/v1/search?'));
  assert.equal(searches.length, 2); // 사진 주문서가 없는 칸은 건너뛴다
  assert.match(searches[0].url, /query=red\+plaid\+fabric/);
  assert.match(searches[0].url, /orientation=square/);
  assert.equal(searches[0].init.headers.authorization, 'KEY-123');
  assert.ok(calls.every((c) => !c.url.includes('KEY-123')));
  assert.deepEqual(banners[0].images, { left: 'images/holiday-left.jpg', right: 'images/holiday-right.jpg' });
  assert.equal(banners[0].imageCredits.left.photographer, '홍길동');
  assert.notEqual(banners[0].imageCredits.left.url, banners[0].imageCredits.right.url); // 같은 사진 두 번 안 씀
  assert.deepEqual(fsx.readFileSync(pathx.join(dir, 'images/holiday-left.jpg')), jpg);
  const before = calls.length;
  await drawBanners({ imageAi, banners, dir }); // 이미 있는 사진은 다시 받지 않는다
  assert.equal(calls.length, before);
  assert.equal(banners[0].imageCredits.left.photographer, '홍길동'); // 출처는 남는다
  fsx.rmSync(dir, { recursive: true, force: true });

  const bad = makeImageSource({ env: { PEXELS_API_KEY: 'KEY-123' }, fetchFn: async () => ({ ok: false, status: 401, text: async () => JSON.stringify({ error: 'bad key KEY-123' }) }) });
  const err = await bad.get({ subject: 'x', side: 'left' }).catch((e) => e);
  assert.ok(!err.message.includes('KEY-123'));
  assert.match(explainImageError(err), /PEXELS_API_KEY/);
  });

await tt('사진 넣기(Pixabay): 열쇠가 든 주소는 오류에 안 나오고, 사진을 내려받아 출처와 함께 저장한다', async () => {
  const jpg = Buffer.from('pixabay-jpg');
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(url);
    if (url.startsWith('https://pixabay.com/api/?')) return { ok: true, status: 200, text: async () => JSON.stringify({ hits: [
      { id: 1, pageURL: 'https://pixabay.com/photos/a-1/', user: 'kim', user_id: 9, tags: 'woman, fashion, fabric', largeImageURL: 'https://pixabay.com/get/1_1280.jpg' },
      { id: 2, pageURL: 'https://pixabay.com/photos/b-2/', user: 'lee', user_id: 8, tags: 'plaid, fabric, textile', largeImageURL: 'https://pixabay.com/get/2_1280.jpg' },
      { id: 3, pageURL: 'https://pixabay.com/photos/c-3/', user: 'park', user_id: 7, tags: 'sewing, thread', largeImageURL: 'https://pixabay.com/get/3_1280.jpg' },
    ] }) };
    return { ok: true, status: 200, arrayBuffer: async () => jpg };
  };
  const imageAi = makeImageSource({ env: { PIXABAY_API_KEY: 'PK-999', PEXELS_API_KEY: 'x' }, fetchFn });
  assert.equal(imageAi.name, 'pixabay'); // 둘 다 있으면 Pixabay 먼저
  const dir = fsx.mkdtempSync(pathx.join(os.tmpdir(), 'banner-test-'));
  const banners = [{ slot: 'holiday', label: '공휴일', imagePrompt: 'red plaid fabric, pine branches.' }];
  await drawBanners({ imageAi, banners, dir });
  const search = new URL(calls[0]);
  assert.equal(search.searchParams.get('q'), 'red plaid fabric');
  assert.deepEqual(searchTerms('folded red and green tartan flannel fabric'), ['tartan flannel fabric', 'flannel fabric']);
  assert.ok(isFabricPhoto('plaid, flannel, fabric') && !isFabricPhoto('macarons, dessert, fabric') && !isFabricPhoto('car, leather'));
  assert.equal(search.searchParams.get('image_type'), 'photo');
  assert.equal(search.searchParams.get('safesearch'), 'true');
  assert.equal(banners[0].imageCredits.left.source, 'Pixabay');
  assert.equal(banners[0].imageCredits.left.photographerUrl, 'https://pixabay.com/users/lee-8/');
  assert.equal(banners[0].imageCredits.left.photographer, 'lee'); // 사람이 나온 사진은 건너뜀
  assert.deepEqual(fsx.readFileSync(pathx.join(dir, 'images/holiday-left.jpg')), jpg);
  fsx.rmSync(dir, { recursive: true, force: true });

  const html = renderPage({ week: '2026-12-21', banners: [{ ...banners[0], theme: 't', eyebrow: 'e', title: '제목', desc: ['d1', 'd2'], pointColor: '#9B1C2E', titleFont: 'sans', recommendations: [] }] }, []);
  assert.match(html, /사진 제공 <a href="https:\/\/pixabay.com"/);

  const bad = makeImageSource({ env: { PIXABAY_API_KEY: 'PK-999' }, fetchFn: async (url) => ({ ok: false, status: 400, text: async () => `[ERROR 400] Invalid API key ${url}` }) });
  const err = await bad.get({ subject: 'x', side: 'left' }).catch((e) => e);
  assert.ok(!err.message.includes('PK-999'));
  const down = makeImageSource({ env: { PIXABAY_API_KEY: 'PK-999' }, fetchFn: async (url) => { throw new Error(`fetch failed ${url}`); } });
  const err2 = await down.get({ subject: 'x', side: 'left' }).catch((e) => e);
  assert.ok(!err2.message.includes('PK-999'));
  assert.throws(() => makeImageSource({ env: {} }), /PIXABAY_API_KEY/);
});

await tt('사진 고르기: 후보를 모아 AI 에게 사진을 보여 주고, 고른 두 장을 저장한다', async () => {
  const hits = [
    { id: 11, pageURL: 'p11', user: 'a', user_id: 1, tags: 'plaid, fabric', webformatURL: 'w11', largeImageURL: 'L11' },
    { id: 12, pageURL: 'p12', user: 'b', user_id: 2, tags: 'macarons, dessert', webformatURL: 'w12', largeImageURL: 'L12' },
    { id: 13, pageURL: 'p13', user: 'c', user_id: 3, tags: 'sewing, thread', webformatURL: 'w13', largeImageURL: 'L13' },
  ];
  const got = [];
  const fetchFn = async (url) => {
    got.push(url);
    if (url.startsWith('https://pixabay.com/api/?')) return { ok: true, status: 200, text: async () => JSON.stringify({ hits }) };
    return { ok: true, status: 200, arrayBuffer: async () => Buffer.from(url) };
  };
  const candidates = makePixabayCandidates({ key: 'PK-1', fetchFn });
  const asked = [];
  const ai = { name: 'fake', model: 'm', json: async (req) => { asked.push(req); return JSON.stringify({ left: '13', right: '11', reason: '체크 원단과 실이 크리스마스와 어울려요' }); } };
  const dir = fsx.mkdtempSync(pathx.join(os.tmpdir(), 'banner-test-'));
  const banners = [{ slot: 'holiday', label: '공휴일', title: '설레는 크리스마스', desc: ['a', 'b'], imagePrompt: 'red tartan fabric, wooden thread spools.' }];
  await drawBanners({ imageAi: { name: 'pixabay' }, banners, dir, ai, candidates, fetchFn });
  assert.equal(asked[0].images.length, 2); // 디저트 사진은 후보에서 빠짐
  assert.match(asked[0].prompt, /설레는 크리스마스/);
  assert.deepEqual(asked[0].schema.properties.left.enum, ['11', '13']);
  assert.equal(fsx.readFileSync(pathx.join(dir, 'images/holiday-left.jpg')).toString(), 'L13');
  assert.equal(fsx.readFileSync(pathx.join(dir, 'images/holiday-right.jpg')).toString(), 'L11');
  assert.equal(banners[0].imageCredits.left.photographer, 'c');
  assert.match(banners[0].imageReason, /크리스마스/);
  assert.ok(got.every((u) => !u.includes('PK-1') || u.startsWith('https://pixabay.com/api/?')));
  const n = asked.length;
  await drawBanners({ imageAi: { name: 'pixabay' }, banners, dir, ai, candidates, fetchFn }); // 이미 있으면 다시 고르지 않음
  assert.equal(asked.length, n);
  fsx.rmSync(dir, { recursive: true, force: true });
});

await tt('사진 순서: Cloudflare 먼저 그리고, 안 되는 칸만 Pixabay 로 골라 넣는다', async () => {
  const env = { CLOUDFLARE_ACCOUNT_ID: 'acc', CLOUDFLARE_API_TOKEN: 'T', PIXABAY_API_KEY: 'P' };
  assert.equal(makeImageSource({ env }).name, 'cloudflare'); // 둘 다 있으면 Cloudflare 먼저
  let cfCalls = 0;
  const fetchFn = async (url) => {
    if (url.startsWith('https://api.cloudflare.com/')) {
      cfCalls++;
      if (cfCalls > 1) return { ok: false, status: 429, text: async () => JSON.stringify({ errors: [{ message: 'neurons used up' }] }) };
      return { ok: true, status: 200, text: async () => JSON.stringify({ result: { image: Buffer.from('cf').toString('base64') } }) };
    }
    if (url.startsWith('https://pixabay.com/api/?')) return { ok: true, status: 200, text: async () => JSON.stringify({ hits: [
      { id: 1, pageURL: 'p1', user: 'a', user_id: 1, tags: 'fabric', webformatURL: 'w1', largeImageURL: 'L1' },
      { id: 2, pageURL: 'p2', user: 'b', user_id: 2, tags: 'sewing', webformatURL: 'w2', largeImageURL: 'L2' },
    ] }) };
    return { ok: true, status: 200, arrayBuffer: async () => Buffer.from(url) };
  };
  const imageAi = makeImageSource({ env, fetchFn, retry: { sleep: async () => {} } }); // 다시 하기는 기다리지 않고
  const ai = { name: 'fake', model: 'm', json: async () => JSON.stringify({ left: '1', right: '1', reason: '어울려요' }) }; // 같은 사진을 두 번 골라도 멈추지 않음
  const dir = fsx.mkdtempSync(pathx.join(os.tmpdir(), 'banner-test-'));
  const banners = [
    { slot: 'holiday', label: '공휴일', title: 't', desc: [], imagePrompt: 'red plaid fabric, pinecones.' },
    { slot: 'season', label: '계절', title: 't', desc: [], imagePrompt: 'wool fabric, buttons.' },
  ];
  const logs = [];
  await drawBanners({ imageAi, banners, dir, ai, candidates: makePixabayCandidates({ key: 'P', fetchFn }), fetchFn, log: (m) => logs.push(m) });
  assert.equal(banners[0].imageSource, 'cloudflare');
  assert.equal(banners[0].image, 'images/holiday.jpg'); // 넓은 사진 한 장
  assert.equal(banners[0].images, undefined);
  assert.equal(fsx.readFileSync(pathx.join(dir, 'images/holiday.jpg')).toString(), 'cf');
  assert.equal(banners[1].imageSource, 'pixabay'); // 무료 양이 끝나서 Pixabay 로
  assert.equal(banners[1].image, undefined);
  assert.equal(fsx.readFileSync(pathx.join(dir, 'images/season-left.jpg')).toString(), 'L1');
  assert.equal(fsx.readFileSync(pathx.join(dir, 'images/season-right.jpg')).toString(), 'L2');
  assert.ok(logs.some((m) => /차선책\(Pixabay\)으로 바꿔요/.test(m)));
  assert.equal(logs.filter((m) => /초 뒤 다시/.test(m)).length, 3); // 429 는 세 번 더 해 보고 넘어감
  assert.equal(cfCalls, 5);
  fsx.rmSync(dir, { recursive: true, force: true });
});

t('⑥칸 단어: 최근 검색량이 가장 많은 단어(같으면 많이 는 단어), 지난 두 회차에 쓴 단어는 뺀다', () => {
  const rows = [
    { word: '누빔', counts: [40, 52, 66, 81, 95] },
    { word: '뽀글이', counts: [30, 42, 58, 70, 79] },
    { word: '린넨', counts: [60, 55, 48, 40, 33] },
  ];
  assert.equal(pickSearchWord(rows), '누빔');
  assert.equal(pickSearchWord(rows, ['누빔']), '뽀글이');
  assert.equal(pickSearchWord([], []), '누빔'); // 데이터가 없으면 기본 단어
  // 최근 검색량이 우선: 많이 늘었어도 최근 검색이 적으면 뒤로 (2026-12-13 사용자 결정)
  assert.equal(pickSearchWord([{ word: '벨벳', counts: [5, 10, 20, 40, 60] }, { word: '기모', counts: [90, 88, 85, 82, 80] }]), '기모');
  assert.equal(pickSearchWord([{ word: '벨벳', counts: [10, 50] }, { word: '기모', counts: [40, 50] }]), '벨벳'); // 같으면 많이 는 쪽
  const out = fsx.mkdtempSync(pathx.join(os.tmpdir(), 'banner-out-'));
  for (const [w, word] of [['2026-12-20', '누빔'], ['2026-12-17', '기모'], ['2026-12-14', '체크']]) {
    fsx.mkdirSync(pathx.join(out, w));
    fsx.writeFileSync(pathx.join(out, w, 'plan.json'), JSON.stringify({ searchWord: word }));
  }
  assert.deepEqual(recentSearchWords('2026-12-23', out), ['누빔', '기모']); // 세 회차 전은 다시 써도 됨
  fsx.rmSync(out, { recursive: true, force: true });
});

t('한 번에 돌리기: 모든 단계가 되면 current.json 을 바꾸고, 중간에 실패하면 그대로 둔다', () => {
  const out = fsx.mkdtempSync(pathx.join(os.tmpdir(), 'banner-out-'));
  const ran = [];
  const ok = runWeekly({ week: '2026-12-21', searchWord: '누빔', outDir: out, log: () => {}, run: (file, args) => { ran.push([file, ...args].join(' ')); return true; }, now: () => new Date('2026-12-21T05:00:00+09:00') });
  assert.equal(ok.ok, true);
  assert.deepEqual(ran, ['plan.mjs 2026-12-21 누빔', 'image.mjs 2026-12-21', 'design_photos.mjs 2026-12-21', 'review.mjs 2026-12-21', 'render.mjs 2026-12-21']); // 공휴일 파일은 이미 있음
  const cur = JSON.parse(fsx.readFileSync(pathx.join(out, 'current.json'), 'utf8'));
  assert.equal(cur.page, '2026-12-21/banners.html');

  const bad = runWeekly({ week: '2026-12-28', searchWord: '기모', outDir: out, log: () => {}, run: (file) => file !== 'image.mjs' });
  assert.equal(bad.ok, false);
  assert.equal(bad.failedAt, '배너 사진');
  assert.equal(JSON.parse(fsx.readFileSync(pathx.join(out, 'current.json'), 'utf8')).week, '2026-12-21'); // 지난주 배너 그대로
  fsx.rmSync(out, { recursive: true, force: true });
});

await tt('사진 그리기(Cloudflare): 열쇠를 Bearer 머리글로 보내고 그림을 받는다', async () => {
  const calls = [];
  const fetchFn = async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200, text: async () => JSON.stringify({ success: true, result: { image: Buffer.from('jpg').toString('base64') } }) }; };
  const wideAi = makeImageSource({ env: { IMAGE_PROVIDER: 'cloudflare', CLOUDFLARE_ACCOUNT_ID: 'acc1', CLOUDFLARE_API_TOKEN: 'TOKEN-123' }, fetchFn });
  assert.equal(wideAi.model, '@cf/black-forest-labs/flux-2-klein-4b');
  await wideAi.drawWide({ subject: 'quilted fabric christmas tree.' });
  const form = calls[0].init.body;
  assert.equal(form.get('width'), '1600');
  // 주문서는 AI 가 쓴 묘사 그대로. 사용자가 정하지 않은 장면 조건(크림색 방·창가 빛·탁자·빈 자리·글씨/사람 금지)은 붙이지 않는다
  assert.ok(form.get('prompt').endsWith('quilted fabric christmas tree.'));
  assert.ok(!/cream|window|table|empty|no text|no people|no hands|logo/i.test(form.get('prompt')));
  calls.length = 0;
  const imageAi = makeImageSource({ env: { IMAGE_PROVIDER: 'cloudflare', CF_IMAGE_MODEL: '@cf/black-forest-labs/flux-1-schnell', CLOUDFLARE_ACCOUNT_ID: 'acc1', CLOUDFLARE_API_TOKEN: 'TOKEN-123' }, fetchFn });
  const { buffer } = await imageAi.get({ subject: 'red plaid fabric.', side: 'right', seed: 1 });
  assert.equal(buffer.toString(), 'jpg');
  assert.equal(calls[0].url, 'https://api.cloudflare.com/client/v4/accounts/acc1/ai/run/@cf/black-forest-labs/flux-1-schnell');
  assert.equal(calls[0].init.headers.authorization, 'Bearer TOKEN-123');
  assert.ok(JSON.parse(calls[0].init.body).prompt.endsWith('red plaid fabric.'));
});

await tt('트렌드: 검색이 막히거나 출처가 없으면 계절 기본값, 되면 출처를 붙인다', async () => {
  const never = async () => { throw new Error('부르면 안 돼요'); };
  const blocked = { name: 'fake', model: 'fake', json: never, search: async () => { throw new Error('검색 막힘'); } };
  const noNews = async () => { throw new Error('뉴스 막힘'); };
  const fb = await summarizeTrends({ runway: null, ai: blocked, week: '2026-12-21', season: winter, fetchFn: noNews });
  assert.equal(fb.fallback, true);
  assert.deepEqual(fb.colors, ['레드', '그린', '네이비']);
  assert.deepEqual(fb.patterns, ['체크', '헤링본', '무지']);
  assert.deepEqual(fb.sources, []);
  assert.match(fb.searchError, /검색 막힘/);

  const noSource = { ...blocked, search: async () => ({ text: '요즘은 버건디래요', sources: [] }) };
  assert.equal((await summarizeTrends({ runway: null, ai: noSource, week: '2026-12-21', season: winter, fetchFn: noNews })).fallback, true);

  const found = {
    name: 'fake', model: 'fake',
    search: async () => ({ text: '버건디와 누빔', sources: [{ title: 'A', url: 'https://example.com/a' }] }),
    json: async () => JSON.stringify({ colors: ['버건디', '크림', '네이비'], materials: ['누빔', '기모', '울'], patterns: ['체크', '헤링본', '무지'], summary: '따뜻한 색' }),
  };
  const tr = await summarizeTrends({ runway: null, ai: found, week: '2026-12-21', season: winter });
  assert.equal(tr.fallback, false);
  assert.deepEqual(tr.colors, ['버건디', '크림', '네이비']);
  assert.deepEqual(tr.sources, [{ title: 'A', url: 'https://example.com/a' }]);
});

await tt('트렌드: AI 검색이 막히면 뉴스 기사 제목으로 고르고, 근거 기사를 출처로 남긴다', async () => {
  const item = (title, src, day) => `<item><title>${title} - ${src}</title><link>https://news.example/${day}</link><pubDate>${new Date(Date.UTC(2026, 11, day)).toUTCString()}</pubDate><source url="x">${src}</source></item>`;
  const rss = `<rss><channel>${item('올겨울 버건디 &amp; 코듀로이 유행', '보그', 5)}${item('겨울 니트 트렌드 컬러는 크림', '엘르', 3)}${item('헤링본 코트가 돌아왔다', '바자', 1)}${item('아주 옛날 기사', '옛신문', 1).replace('2026', '2025')}</channel></rss>`;
  const urls = [];
  const fetchFn = async (u) => { urls.push(u); return { ok: true, text: async () => rss }; };
  let prompt = '';
  const ai = {
    name: 'fake', model: 'fake',
    search: async () => { throw new Error('429 막힘'); },
    json: async ({ prompt: p }) => { prompt = p; return JSON.stringify({ colors: ['버건디', '크림', '네이비'], materials: ['코듀로이', '울', '기모'], patterns: ['헤링본', '체크', '무지'], summary: '버건디와 코듀로이', used: [1, 3] }); },
  };
  const logs = [];
  const tr = await summarizeTrends({ runway: null, ai, week: '2026-12-11', season: winter, fetchFn, now: new Date(Date.UTC(2026, 11, 11)), log: (m) => logs.push(m) });
  assert.equal(tr.fallback, false);
  assert.equal(tr.via, 'news');
  assert.deepEqual(tr.materials, ['코듀로이', '울', '기모']);
  assert.equal(tr.used, undefined);
  assert.deepEqual(tr.sources.map((s) => s.title), ['올겨울 버건디 & 코듀로이 유행 - 보그', '헤링본 코트가 돌아왔다 - 바자']);
  assert.match(prompt, /1\. 올겨울 버건디 & 코듀로이 유행 \(보그\)/);
  assert.doesNotMatch(prompt, /옛날 기사/);
  assert.match(urls[0], /news\.google\.com\/rss\/search\?q=.*when%3A60d/);
  assert.match(logs[0], /뉴스 기사 제목/);
});

await tt('트렌드: AI 가 기사 제목도 못 읽는 날은 단어표로 고르고, 서울의 울 같은 건 안 센다', async () => {
  const item = (title, day) => `<item><title>${title} - 잡지</title><link>https://news.example/${day}</link><pubDate>${new Date(Date.UTC(2026, 11, day)).toUTCString()}</pubDate><source url="x">잡지</source></item>`;
  const rss = `<rss><channel>${item('올겨울 골덴 바지와 버건디 니트', 5)}${item('서울 겨울 여행 트렌드', 4)}${item('코듀로이 재킷, 체크 머플러와 함께', 3)}</channel></rss>`;
  const ai = { name: 'fake', model: 'fake', search: async () => { throw new Error('429'); }, json: async () => { throw new Error('429 오늘 다 씀'); } };
  const logs = [];
  const tr = await summarizeTrends({ runway: null, ai, week: '2026-12-11', season: winter, fetchFn: async () => ({ ok: true, text: async () => rss }), now: new Date(Date.UTC(2026, 11, 11)), log: (m) => logs.push(m) });
  assert.equal(tr.fallback, false);
  assert.equal(tr.via, 'news-words');
  assert.deepEqual(tr.colors, ['버건디']); // 계절 기본값(레드·그린)으로 채우지 않는다 (2026-12-13 사용자 결정)
  assert.equal(tr.materials[0], '코듀로이');
  assert.ok(tr.materials.includes('니트'));
  assert.ok(!tr.materials.includes('울'));
  assert.equal(tr.patterns[0], '체크');
  assert.equal(tr.sources.length, 2);
  assert.match(logs.at(-1), /단어표/);
});

await tt('웹 올리기: 이번 주 페이지·쓰는 사진·배너 자료만 모으고 참고 배너(compare)는 빼며, 지난 단어 기록을 이어 간다', async () => {
  const { buildSite, pullSite } = await import('./site.mjs');
  const { recentSearchWords } = await import('./search_rank.mjs');
  const fsx = await import('node:fs'); const pathx = await import('node:path'); const osx = await import('node:os');
  const tmp = fsx.mkdtempSync(pathx.join(osx.tmpdir(), 'site-test-'));
  const outDir = pathx.join(tmp, 'out'); const siteDir = pathx.join(tmp, 'site');
  const wk = pathx.join(outDir, '2027-01-04');
  fsx.mkdirSync(pathx.join(wk, 'images'), { recursive: true });
  fsx.writeFileSync(pathx.join(wk, 'banners.html'), 'page');
  fsx.writeFileSync(pathx.join(wk, 'compare.html'), 'refs');
  fsx.writeFileSync(pathx.join(wk, 'images/holiday.jpg'), 'img');
  fsx.writeFileSync(pathx.join(wk, 'images/holiday-left.jpg'), 'old');
  fsx.mkdirSync(pathx.join(wk, 'images/design'), { recursive: true });
  fsx.writeFileSync(pathx.join(wk, 'images/design/holiday-a.jpg'), 'set');
  fsx.writeFileSync(pathx.join(wk, 'plan.json'), JSON.stringify({ searchWord: '기모', banners: [{ slot: 'holiday', title: '새해', imagePrompt: 'bojagi gift on a hanji screen', designPrompts: ['knot close-up'], image: 'images/holiday.jpg', photos: { a: 'images/design/holiday-a.jpg' }, showMore: true, related: { materials: ['면'], uses: [], newOnly: false }, relatedIds: ['f1'] }] }));
  // 사이트에서 받은 기록 (fetch 흉내)
  const fetchFn = async (url) => url.includes('history.json')
    ? { ok: true, json: async () => [{ week: '2027-01-01', searchWord: '누빔', scenes: { holiday: { image: 'old scene', design: [] } } }, { week: '2026-12-29', searchWord: '뽀글이' }] }
    : { ok: false, status: 404 };
  await pullSite({ siteUrl: 'https://x.pages.dev/', outDir, fetchFn, log: () => {} });
  assert.deepEqual(recentSearchWords('2027-01-04', outDir), ['누빔', '뽀글이']);
  buildSite({ week: '2027-01-04', outDir, siteDir, now: () => new Date('2027-01-04T00:00:00Z') });
  const ls = (d) => fsx.readdirSync(d).sort();
  assert.deepEqual(ls(pathx.join(siteDir, '2027-01-04')), ['banners.html', 'images']);
  assert.deepEqual(ls(pathx.join(siteDir, '2027-01-04/images')), ['design', 'holiday.jpg']);
  assert.deepEqual(ls(pathx.join(siteDir, '2027-01-04/images/design')), ['holiday-a.jpg']);
  const cur = JSON.parse(fsx.readFileSync(pathx.join(siteDir, 'current.json'), 'utf8'));
  assert.equal(cur.banners[0].image, '2027-01-04/images/holiday.jpg');
  assert.deepEqual(cur.banners[0].photos, { a: '2027-01-04/images/design/holiday-a.jpg' });
  assert.deepEqual(cur.banners[0].related, { materials: ['면'], uses: [], colors: [], patterns: [], avoid: [], fill: [], newOnly: false });
  assert.deepEqual(cur.banners[0].relatedIds, ['f1']);
  assert.ok(fsx.existsSync(pathx.join(siteDir, 'embed.js'))); // 웹사이트에 붙이는 스크립트
  // 자동 검사가 읽는 검수 기록 (2026-12-14)
  const chk = JSON.parse(fsx.readFileSync(pathx.join(siteDir, 'check.json'), 'utf8'));
  assert.equal(chk.week, '2027-01-04');
  assert.ok(chk.banners.every((c) => 'review' in c && Array.isArray(c.errors)));
  // 원단 자료도 승인 묶음에 같이 올린다 (웹사이트가 GitHub 원본을 바로 읽지 않게)
  assert.equal(JSON.parse(fsx.readFileSync(pathx.join(siteDir, 'fabrics.json'), 'utf8')).items.length, 500); // 웹사이트의 실제 원단
  const firstPhoto = JSON.parse(fsx.readFileSync(pathx.join(siteDir, 'fabrics.json'), 'utf8')).items.find((f) => f.photo)?.photo;
  assert.match(firstPhoto, /^https:\/\/axaa-three\.vercel\.app\/images\/fabrics\/QL-/);
  assert.match(fsx.readFileSync(pathx.join(siteDir, '_headers'), 'utf8'), /\/fabrics\.json\n  Access-Control-Allow-Origin: \*/);
  assert.equal(cur.banners[0].aiLabel.text, 'AI 생성');
  const hist = JSON.parse(fsx.readFileSync(pathx.join(siteDir, 'history.json'), 'utf8'));
  assert.deepEqual(hist.map((h) => h.searchWord), ['기모', '누빔', '뽀글이']);
  // 사진 장면은 이번 회차에만 남긴다 (다음 회차가 '저번과 다른 장면'을 고를 때 씀)
  assert.deepEqual(hist[0].scenes, { holiday: { image: 'bojagi gift on a hanji screen', design: ['knot close-up'] } });
  assert.ok(hist.slice(1).every((h) => !('scenes' in h)));
  fsx.rmSync(tmp, { recursive: true, force: true });
});

await tt('AI 가 안 되는 날: 규칙표 문구로 7칸을 새로 만들고, 일 년 내내 검사를 통과한다', async () => {
  const failing = { name: 'fake', json: async () => { throw new Error('429 무료 양 끝'); } };
  const trends = { colors: [], materials: [], patterns: [], summary: '', sources: [], fallback: true };
  const { items: fabrics } = readJson('data/demo-fabrics.json');
  const log = console.log; console.log = () => {};
  try {
    for (let d = '2026-12-14'; d < '2027-12-14'; d = addDays(d, 9)) {
      const hol = loadHolidays(d).items;
      const themes = pickCalendarThemes(d, hol, rules);
      const drafts = await planBanners({ ai: failing, week: d, themes, trends, searchWord: '누빔', rules, fabrics });
      assert.equal(drafts.length, 7, d);
      for (const b of drafts) {
        assert.ok(b.ruleCopy, `${d} ${b.slot} 규칙 문구`);
        assert.deepEqual(b.errors, [], `${d} ${b.slot}: ${b.errors.join(' / ')}`);
        assert.ok(b.imagePrompt && !/[가-힣]/.test(b.imagePrompt), `${d} ${b.slot} 사진 주문서는 영어로: ${b.imagePrompt}`);
      }
    }
  } finally { console.log = log; }
});

await tt('사진 차선책: AI 가 못 고르면 검색 순서대로, Pixabay 도 안 되면 사진 없이 글만', async () => {
  const fsx = await import('node:fs'); const pathx = await import('node:path');
  const { drawBanners } = await import('./image.mjs');
  const dir = fsx.mkdtempSync(pathx.join(os.tmpdir(), 'banner-fb-'));
  fsx.mkdirSync(pathx.join(dir, 'images'));
  const down = { name: 'cloudflare', wide: true, drawWide: async () => { throw new Error('연결 끊김'); } };
  const okFetch = async (url) => ({ ok: true, status: 200, arrayBuffer: async () => Buffer.from(String(url)) });
  const cands = async () => [{ id: 7, imageURL: 'L7', previewURL: 'p7', credit: { source: 'Pixabay' } }, { id: 8, imageURL: 'L8', previewURL: 'p8', credit: { source: 'Pixabay' } }];
  const badAi = { name: 'fake', json: async () => { throw new Error('429'); } };
  const [a] = await drawBanners({ imageAi: down, banners: [{ slot: 'diy', label: 'DIY', imagePrompt: 'felt.' }], dir, ai: badAi, candidates: cands, fetchFn: okFetch });
  assert.equal(a.imageSource, 'pixabay');
  assert.deepEqual([a.imageCredits.left.id, a.imageCredits.right.id], [7, 8]);
  const [b] = await drawBanners({ imageAi: down, banners: [{ slot: 'baby', label: '아기', imagePrompt: 'gauze.' }], dir, ai: badAi, candidates: async () => { throw new Error('pixabay down'); }, fetchFn: okFetch });
  assert.equal(b.imageSource, 'none');
  assert.equal(b.image, undefined); assert.equal(b.images, undefined);
  fsx.rmSync(dir, { recursive: true, force: true });
});

t('열쇠 앞뒤 줄바꿈·빈칸은 지운다 (GitHub Secrets 붙여 넣기)', () => {
  const env = { PIXABAY_API_KEY: 'abc\r\n', CLOUDFLARE_ACCOUNT_ID: '  id1\n\n ', SITE_URL: 'https://x \n', OTHER: ' keep ' };
  cleanEnv(env);
  assert.deepEqual(env, { PIXABAY_API_KEY: 'abc', CLOUDFLARE_ACCOUNT_ID: 'id1', SITE_URL: 'https://x', OTHER: ' keep ' });
});

await tt('웹사이트 디자인 사진: 칸마다 자리 수만큼 그리고, 한 장이 실패해도 나머지는 남긴다', async () => {
  const { drawDesignPhotos, designPrompts, PHOTO_SETS } = await import('./design_photos.mjs');
  const fsx = await import('node:fs'); const pathx = await import('node:path'); const osx = await import('node:os');
  const dir = fsx.mkdtempSync(pathx.join(osx.tmpdir(), 'design-'));
  const banners = [
    { slot: 'season', label: '계절', imagePrompt: 'folded cream fleece fabric, sky blue minky blanket, wooden spoon, pine cones.', designPrompts: ['a fleece throw on a sofa.', 'minky blanket close-up.'] },
    { slot: 'new', label: '새', imagePrompt: 'ivory cotton fabric, mint quilted cotton fabric.' },
    { slot: 'holiday', label: '기리는 날', memorial: true, imagePrompt: 'a single white magnolia flower in a small vase' },
  ];
  const shots = designPrompts(banners[0]);
  assert.equal(shots.length, PHOTO_SETS.season.length);
  assert.ok(shots.every((p) => p.width && p.height));
  // 장면은 제미나이가 쓴 묘사 그대로, 코드가 붙이는 조건(글씨·사람 금지, 탁자 등)은 없다
  assert.ok(shots[0].prompt.endsWith('a fleece throw on a sofa.') && shots[1].prompt.endsWith('minky blanket close-up.'));
  assert.ok(shots.every((p) => !/no text|no people|table|walnut|cream linen/i.test(p.prompt.replace(banners[0].imagePrompt, ''))));
  assert.ok(shots[2].prompt.endsWith(banners[0].imagePrompt)); // 묘사가 모자란 자리는 큰 사진 묘사
  assert.ok(designPrompts(banners[2]).every((p) => p.prompt.endsWith('magnolia flower in a small vase')));
  let calls = 0;
  const draw = async ({ width }) => { calls++; if (calls === 2) throw new Error('잠깐 막힘'); return Buffer.from(`img${width}`); };
  const r = await drawDesignPhotos({ draw, banners, dir });
  assert.equal(r.failed, 1);
  assert.deepEqual(Object.keys(banners[0].photos).sort(), ['a', 'c']); // b 는 실패 → 웹사이트 기본 사진
  assert.deepEqual(banners[1].photos, { a: 'images/design/new-a.jpg' });
  assert.ok(fsx.existsSync(pathx.join(dir, 'images/design/season-c.jpg')));
  // 다시 돌리면 있는 사진은 건너뛴다
  const before = calls; await drawDesignPhotos({ draw: async () => Buffer.from('x'), banners: [banners[1]], dir });
  assert.equal(calls, before);
  // 하루 무료 양이 끝나면 다시 시도하지 않고 바로 멈춘다
  const { isDailyLimit } = await import('./design_photos.mjs');
  let tries = 0;
  const limited = await drawDesignPhotos({ draw: async () => { tries++; throw new Error('you have used up your daily free allocation of 10,000 neurons (code 4006)'); }, banners: [{ slot: 'baby', imagePrompt: 'pink gauze fabric' }], dir });
  assert.equal(limited.limited, true); assert.equal(tries, 1);
  assert.ok(isDailyLimit('AiError: daily free allocation') && !isDailyLimit('잠깐 막힘'));
  fsx.rmSync(dir, { recursive: true, force: true });
});

await tt('사진 검수: 통과·다시 그려 통과·두 번 떨어지면 글만·디자인 사진은 비우기·AI 가 안 되면 건너뜀', async () => {
  const { reviewBanners, photosOf, saferSubject } = await import('./review.mjs');
  const dir = '/fake';
  const readFile = () => Buffer.from('jpg');
  // 묻기 도구 흉내: 부를 때마다 준비한 판정을 차례로 돌려준다
  const fakeAi = (answers) => ({ name: 'fake', calls: 0, async json({ images }) { const a = answers[this.calls++]; if (a instanceof Error) throw a; assert.ok(images.length > 0); return JSON.stringify({ photos: a }); } });
  const ok = (key) => ({ key, ok: true, problems: [], note: '괜찮아요' });
  const bad = (key, p = '글씨') => ({ key, ok: false, problems: [p], note: '글씨가 보여요' });
  const mk = (extra = {}) => ({ slot: 'diy', label: 'DIY', title: '방석', imagePrompt: 'quilted cushion.', image: 'images/diy.jpg', imageSource: 'cloudflare', ...extra });

  // 1) 모두 통과
  let b = mk({ photos: { a: 'images/design/diy-a.jpg' } });
  assert.deepEqual(photosOf(b).map((p) => p.key), ['main', 'photo-a']);
  let t = await reviewBanners({ ai: fakeAi([[ok('main'), ok('photo-a')]]), banners: [b], dir, readFile });
  assert.equal(b.review.status, 'pass'); assert.equal(t.pass, 1); assert.equal(b.image, 'images/diy.jpg');

  // 2) 큰 사진이 떨어짐 → 다시 그림 → 통과
  b = mk(); const drawn = [];
  t = await reviewBanners({ ai: fakeAi([[bad('main')], [ok('main')]]), banners: [b], dir, readFile, writeFile: (f) => drawn.push(f), redrawWide: async ({ subject }) => { assert.match(subject, /no people/); return Buffer.from('new'); } });
  assert.equal(b.review.status, 'fixed'); assert.equal(b.review.rounds, 2); assert.equal(drawn.length, 1); assert.equal(b.image, 'images/diy.jpg');

  // 3) 두 번 떨어짐 → 사진 없이 글만
  b = mk();
  await reviewBanners({ ai: fakeAi([[bad('main', '글씨')], [bad('main', '글씨')]]), banners: [b], dir, readFile, writeFile: () => {}, redrawWide: async () => Buffer.from('x') });
  assert.equal(b.review.status, 'dropped'); assert.equal(b.image, undefined); assert.equal(b.imageSource, 'none');

  // 4) Pixabay 사진은 다시 그릴 수 없어 바로 글만
  b = mk({ imageSource: 'pixabay' });
  await reviewBanners({ ai: fakeAi([[bad('main')]]), banners: [b], dir, readFile, redrawWide: async () => { throw new Error('부르면 안 됨'); } });
  assert.equal(b.review.status, 'dropped');

  // 5) 디자인 사진만 떨어짐 → 그 자리만 비움(웹사이트 기본 사진), 큰 사진은 그대로
  b = mk({ photos: { a: 'images/design/diy-a.jpg', b: 'images/design/diy-b.jpg' } });
  await reviewBanners({ ai: fakeAi([[ok('main'), bad('photo-a', '이상한 모양'), ok('photo-b')]]), banners: [b], dir, readFile });
  assert.deepEqual(b.photos, { b: 'images/design/diy-b.jpg' }); assert.equal(b.review.status, 'fixed'); assert.equal(b.image, 'images/diy.jpg');

  // 6) AI 가 안 되는 날 → 건너뛰고 기록, 사진은 그대로
  b = mk();
  t = await reviewBanners({ ai: fakeAi([new Error('429 무료 양 끝')]), banners: [b], dir, readFile });
  assert.equal(b.review.status, 'skipped'); assert.equal(t.skipped, 1); assert.equal(b.image, 'images/diy.jpg');

  // 사진이 없는 칸(기리는 날 글만 등)은 검수하지 않는다
  const none = { slot: 'holiday', imageSource: 'none' };
  await reviewBanners({ ai: fakeAi([]), banners: [none], dir, readFile });
  assert.equal(none.review, undefined);
  assert.ok(saferSubject('a red blanket.').startsWith('a red blanket. Only fabrics and the handmade fabric items named above'));
});

t('승인 미리보기: 웹사이트 디자인 사진과 검수 결과를 보여 주고, 빠진 자리는 기본 사진으로 적는다', () => {
  const b = { slot: 'season', photos: { a: 'images/design/season-a.jpg', c: 'images/design/season-c.jpg' },
    review: { photos: { 'photo-a': { ok: true, problems: [], note: '좋아요' }, 'photo-b': { ok: false, problems: ['글씨'], note: '글씨가 보여요' } } } };
  const html = designPhotosHtml(b);
  assert.ok(html.includes('웹사이트에 들어갈 사진 3장'));
  assert.ok(html.includes('src="images/design/season-a.jpg"'));
  assert.ok(html.includes('검수 떨어짐(글씨)') && html.includes('웹사이트 기본 사진'));
  assert.ok(html.includes('c · 검수 안 함'));
  assert.equal(designPhotosHtml({ slot: 'new' }), '');
});

await tt('Cloudflare 하루 양이 끝나면 다시 하지 않고, 남은 칸은 부르지도 않는다', async () => {
  const { makeCloudflare, explainImageError } = await import('./image.mjs');
  let calls = 0;
  const f = async () => { calls++; return new Response(JSON.stringify({ success: false, errors: [{ code: 4006, message: 'you have used up your daily free allocation of 10,000 neurons' }] }), { status: 429 }); };
  const waits = [];
  const cf = makeCloudflare({ account: 'a', token: 't', fetchFn: f, retry: { sleep: async (ms) => waits.push(ms) } });
  const e1 = await cf.drawWide({ subject: 'red fabric' }).catch((e) => e);
  assert.equal(calls, 1);
  assert.deepEqual(waits, []);
  assert.match(explainImageError(e1), /하루 무료 양/);
  await assert.rejects(cf.drawWide({ subject: 'blue fabric' }));
  assert.equal(calls, 1);
});

await tt('제미나이: 오늘 양이 끝나면 기다리지 않고 예비 모델로 한 번, 둘 다 끝나면 묻지도 않는다', async () => {
  const daily = [429, { error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'You exceeded your current quota', details: [
    { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] },
    { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '40s' }] } }];
  const waits = [];
  const f = fakeFetch([daily, daily]);
  const ai = makeGemini({ key: 'k', fetchFn: f, sleep: async (ms) => waits.push(ms) });
  const e1 = await ask(ai).catch((e) => e);
  assert.deepEqual(waits, []);
  assert.deepEqual(f.calls.map((c) => c.url.match(/models\/(.+):/)[1]), ['gemini-3.8-flash', 'gemini-3.6-flash']);
  assert.match(explainError(e1), /오늘 무료 양/);
  await assert.rejects(ask(ai));
  assert.equal(f.calls.length, 2); // 두 모델 모두 끝: 더 부르지 않음
  // 기본 모델만 끝났으면 예비 모델로 계속 쓴다
  const g = fakeFetch([daily, gem('{"a":1}'), gem('{"b":2}')]);
  const ai2 = makeGemini({ key: 'k', fetchFn: g, sleep: async (ms) => waits.push(ms) });
  assert.equal(await ask(ai2), '{"a":1}');
  assert.equal(await ask(ai2), '{"b":2}');
  assert.deepEqual(waits, []);
});

await tt('트렌드: 웹 검색은 됐는데 정리가 실패해도 멈추지 않고 뉴스·계절 기본값으로 넘어간다', async () => {
  const { summarizeTrends } = await import('./trend.mjs');
  const { seasonFor, loadRules } = await import('./calendar.mjs');
  const season = seasonFor('2026-12-14', loadRules().season);
  const ai = { name: 'x', model: 'x', search: async () => ({ text: '올겨울 벨벳', sources: [{ title: 't', url: 'u' }] }), json: async () => { throw new Error('quota'); } };
  const noNews = async () => new Response('', { status: 503 });
  const t = await summarizeTrends({ runway: null, ai, week: '2026-12-14', season, fetchFn: noNews });
  assert.equal(t.fallback, true);
  assert.match(t.searchError, /정리하지 못함/);
});

await tt('⑦ 4주 안에 새 원단이 적으면 \'새로\' 라고 하지 않고 \'최근 들어온\' 으로 말한다', async () => {
  const { checkDraft, ruleBanner } = await import('./plan.mjs');
  const { seasonFor } = await import('./calendar.mjs');
  const season = seasonFor('2027-10-04', loadRules().season);
  const old = [{ id: 'a', name: '울 체크', addedAt: '2026-09-01', materials: ['울'] }, { id: 'b', name: '기모 무지', addedAt: '2026-09-20', materials: ['기모'] }];
  const th = pickNewTheme('2027-10-04', old, season);
  assert.equal(th.stale, true);
  assert.equal(th.label, '최근 들어온 원단');
  const fresh = pickNewTheme('2026-12-21', [{ id: 'x', name: 'n', addedAt: '2026-12-10', materials: ['울'] }, { id: 'y', name: 'n', addedAt: '2026-12-11', materials: ['울'] }, { id: 'z', name: 'n', addedAt: '2026-12-12', materials: ['울'] }], season);
  assert.equal(fresh.stale, false);
  assert.equal(fresh.label, '새로 들어온 원단');
  const lie = { eyebrow: '방금 입고', title: '새 원단', desc: ['울 체크', '만나요'], titleFont: 'sans', pointColor: '#5A3D6B', textSide: 'right', imagePrompt: 'x' };
  assert.ok(checkDraft(lie, { theme: th, season }).errors.some((e) => /최근에 들어온/.test(e)));
  const rule = ruleBanner('new', th, season, {});
  assert.deepEqual(checkDraft(rule, { theme: th, season }).errors, []);
});

await tt('⑥ 많이 찾는 원단: 철 지난 단어는 빼고, 자료가 오래되면 이번 계절 소재를 돌아가며', async () => {
  const { searchWordFor, outOfSeason } = await import('./search_rank.mjs');
  const seasons = loadRules().season.seasons;
  const summer = seasons.find((s) => s.name === '여름');
  assert.equal(outOfSeason('누빔', summer, seasons), true);
  assert.equal(outOfSeason('린넨', summer, seasons), false);
  assert.equal(outOfSeason('벨벳', summer, seasons), false); // 어느 계절에도 없는 단어는 계절을 안 탐
  const data = { weeks: ['2027-06-07', '2027-06-14', '2027-06-21', '2027-06-28', '2027-07-05'], rows: [
    { word: '누빔', counts: [10, 20, 40, 80, 160] }, { word: '린넨', counts: [10, 12, 14, 16, 18] }] };
  assert.equal(searchWordFor('2027-07-05', { data }), '린넨'); // 누빔이 제일 늘었지만 여름이라 뺌
  // 자료의 마지막 주가 4주 넘게 지난 회차: 계절 소재
  const winter = searchWordFor('2027-12-20', { data });
  assert.ok(seasons.find((s) => s.name === '겨울').materials.includes(winter));
  // 회차보다 뒤의 주는 보지 않는다: 6/21 회차에는 6/28·7/5 숫자를 안 씀
  const later = { weeks: data.weeks, rows: [{ word: '린넨', counts: [10, 30, 50, 51, 52] }, { word: '시어서커', counts: [10, 11, 12, 90, 200] }] };
  assert.equal(searchWordFor('2027-06-21', { data: later }), '린넨');
});

await tt('⑤ 트렌드 칸: 찾은 트렌드 소재(벨벳)는 계절표에 없어도 쓸 수 있고, 못 찾은 주는 계절표만', async () => {
  const { planBanners } = await import('./plan.mjs');
  const rules = loadRules();
  const week = '2026-12-14';
  const themes = pickCalendarThemes(week, [], rules);
  const seen = [];
  const ai = { name: 'x', model: 'x', json: async ({ prompt }) => { seen.push(prompt); throw new Error('quota'); } };
  const found = { colors: ['버건디', '크림', '네이비'], materials: ['벨벳', '레더', '울'], patterns: ['체크', '무지', '헤링본'], sources: [], fallback: false };
  await planBanners({ ai, week, themes, trends: found, searchWord: '누빔', rules });
  assert.match(seen[0], /벨벳/);
  const { checkDraft } = await import('./plan.mjs');
  const season = (await import('./calendar.mjs')).seasonFor(week, rules.season);
  const draft = { fabricQuery: { materials: ['벨벳'] } };
  const t = { slot: 'trend', label: '패션 트렌드', fabrics: ['벨벳', '레더', '울'] };
  assert.ok(!checkDraft(draft, { theme: t, season }).errors.some((e) => /소재표/.test(e)));
  assert.ok(checkDraft(draft, { theme: { ...t, fabrics: [] }, season }).errors.some((e) => /소재표/.test(e)));
});

await tt('칸끼리 겹침: ③ DIY 주인공 원단과 ⑥ 단어가 같으면 피하고, 같은 제목은 문제로 잡는다', async () => {
  const { busyWords, sameTitleErrors } = await import('./plan.mjs');
  const { searchWordFor } = await import('./search_rank.mjs');
  const themes = { holiday: { theme: '크리스마스', fabrics: ['체크 기모'] }, diy: { theme: '누빔 방석·쿠션 커버', scene: '누빔 방석, 울 쿠션 커버', fabrics: ['누빔', '울', '기모'] } };
  assert.deepEqual(busyWords(themes), ['체크 기모', '누빔', '울']); // 행사 칸 원단이 하나뿐이면 그것도 주인공 (2026-12-13)
  assert.deepEqual(busyWords({ holiday: { theme: '현충일', memorial: true, fabrics: ['무지'] } }), []);
  const data = { weeks: ['2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14'], rows: [
    { word: '누빔', counts: [40, 52, 66, 81, 95] }, { word: '뽀글이', counts: [30, 42, 58, 70, 79] }] };
  assert.equal(searchWordFor('2026-12-14', { data, avoid: [] }), '누빔');
  assert.equal(searchWordFor('2026-12-14', { data, avoid: ['누빔', '울'] }), '뽀글이');
  const e = sameTitleErrors([{ slot: 'season', title: '포근한 겨울' }, { slot: 'baby', title: '포근한  겨울' }, { slot: 'diy', title: '다른 제목' }]);
  assert.deepEqual(Object.keys(e), ['baby']);
});

await tt('글 자리: 제미나이 주문서에 왼쪽·오른쪽 구도가 없으면 다시 쓰게 하고, 규칙표 사진에는 구도를 적는다', async () => {
  const { mentionsTextRoom, ruleBanner, TEXT_ROOM } = await import('./plan.mjs');
  const { PROBLEMS, saferSubject } = await import('./review.mjs');
  const { seasonFor } = await import('./calendar.mjs');
  assert.equal(mentionsTextRoom('red fabric, pine branches, warm light'), false);
  assert.equal(mentionsTextRoom('red fabric on the left half, the right side softly blurred'), true);
  const season = seasonFor('2026-12-14', rules.season);
  // 배너 배치: 회차마다 7장이 모두 다른 배치, 같은 칸도 회차마다 바뀐다 (2026-12-13 밤)
  const { textRoomFor, withTextRoom, LOOK_ROOMS, LOOK_ORDER, assignLooks } = await import('./text_room.mjs');
  assert.equal(new Set(Object.values(LOOK_ROOMS)).size, LOOK_ORDER.length); // 배치마다 다른 글 자리
  assert.deepEqual(Object.keys(LOOK_ROOMS).sort(), [...LOOK_ORDER].sort());
  for (let r = -2; r < 20; r++) {
    const looks = Object.values(assignLooks(r));
    assert.equal(looks.length, 7);
    assert.equal(new Set(looks).size, 7, `회차 ${r}: 7장이 모두 달라야 함`);
    assert.notDeepEqual(assignLooks(r), assignLooks(r + 1)); // 회차마다 바뀜
  }
  const look0 = assignLooks(0);
  for (const slot of ['holiday', 'season', 'diy', 'baby', 'trend', 'search', 'new']) {
    const p = ruleBanner(slot, { theme: 'x', fabrics: ['누빔'] }, season, { searchWord: '누빔', look: look0[slot] }).imagePrompt;
    assert.ok(p.includes(textRoomFor(look0[slot])), slot);
    assert.ok(mentionsTextRoom(p), slot);
  }
  assert.equal(textRoomFor('right'), TEXT_ROOM);
  assert.equal(textRoomFor(''), TEXT_ROOM);
  assert.equal(textRoomFor('center', { memorial: true }), TEXT_ROOM);
  assert.ok(withTextRoom('red fabric.', 'band').endsWith(`${textRoomFor('band')}.`));
  assert.equal(withTextRoom(withTextRoom('red fabric.', 'band'), 'band'), withTextRoom('red fabric.', 'band'));
  assert.match(saferSubject('red fabric.', 'left'), /left side softly blurred/);
  // 웹사이트(main.js)도 같은 배치 순서·돌리는 규칙
  // Windows 에서 git 이 CRLF 로 꺼내도 같은 검사가 되게 줄바꿈을 LF 로 맞춘다
  const mainJs = fsx.readFileSync(pathx.join('..', '웹사이트', 'js', 'main.js'), 'utf8').replace(/\r\n/g, '\n');
  assert.ok(mainJs.includes(`const LOOK_ORDER = ${JSON.stringify(LOOK_ORDER).replace(/"/g, "'").replace(/,/g, ', ')};`), 'main.js LOOK_ORDER');
  const css = fsx.readFileSync(pathx.join('..', '웹사이트', 'css', 'style.css'), 'utf8').replace(/\r\n/g, '\n');
  for (const look of LOOK_ORDER) assert.ok(css.includes(`[data-look="${look}"]`), `style.css ${look}`);
  // 칸마다 다른 모양(2026-12-14): 7칸 모두 다른 모양이고, 모양마다 넓은 화면 CSS 가 있다
  const shapes = /const SHAPES = (\{[^}]*\});/.exec(mainJs);
  assert.ok(shapes, 'main.js SHAPES');
  const SHAPES = new Function(`return ${shapes[1]}`)();
  assert.deepEqual(Object.keys(SHAPES).sort(), ['baby', 'diy', 'holiday', 'new', 'search', 'season', 'trend']);
  assert.equal(new Set(Object.values(SHAPES)).size, 7);
  for (const sh of Object.values(SHAPES)) { assert.ok(css.includes(`[data-look="${sh}"]`), `style.css ${sh}`); assert.ok(css.includes(`[data-shape="${sh}"]`), `style.css shape ${sh}`); assert.ok(mainJs.includes(`case '${sh}':`), `main.js ${sh}`); }
  // 웹사이트 꾸밈 고르기(decoFor)가 어떤 회차·칸에서도 빈 값(undefined)을 내지 않는다 (2026-12-14: 음수 나머지로 빈 값이 나왔음)
  const deco = /const DECOS = (\{[\s\S]*?\n  \});\n  function decoFor\(slot, round\) \{([\s\S]*?)\n  \}\n/.exec(mainJs);
  assert.ok(deco, 'main.js decoFor');
  const decoFor = new Function('LOOK_SLOTS', 'slot', 'round', `const DECOS = ${deco[1]};${deco[2]}`);
  const SLOTS7 = ['holiday', 'season', 'diy', 'baby', 'trend', 'search', 'new'];
  const seen = new Set();
  for (let r = -5; r < 60; r++) for (const slot of SLOTS7) {
    const d = decoFor(SLOTS7, slot, r);
    assert.ok(Object.values(d).every((v) => typeof v === 'string' && v), `${r} ${slot} ${JSON.stringify(d)}`);
    seen.add(JSON.stringify(d));
  }
  assert.ok(seen.size > 200, `꾸밈 조합이 다양해야 함: ${seen.size}`);
  assert.ok(PROBLEMS.includes('글 자리 가림'));
  assert.ok(!PROBLEMS.includes('사람')); // 사람은 나와도 됨 (2026-12-13 사용자 결정)
  assert.match(saferSubject('red fabric.'), /left half/);
  // 기획: 첫 답에 구도가 없으면 그 칸만 다시 쓴 것으로
  const themes = pick('2026-12-21', H(['2026-12-25', '기독탄신일']));
  const trends = { colors: ['버건디', '크림', '네이비'], materials: ['누빔', '기모', '울'], patterns: ['체크', '헤링본', '무지'], summary: '', sources: [] };
  const first = sixDrafts({ diy: { imagePrompt: 'a quilted cushion, warm light' } });
  const client = fakeClient([reply({ banners: first }), reply({ banners: sixDrafts() })]);
  const drafts = await planBanners({ ai: makeClaude({ client }), week: themes.week, themes, trends, searchWord: '누빔', rules });
  assert.equal(client.calls.length, 2);
  assert.match(client.calls[1].messages[0].content, /사진글자리/);
  assert.deepEqual(drafts[2].errors, []);
  // 회차 배치: 7장 모두 다른 look, 사진 주문서에 그 look 의 글 자리
  assert.equal(new Set(drafts.map((d) => d.look)).size, 7);
  for (const d of drafts) assert.ok(d.imagePrompt.includes(textRoomFor(d.look)), d.slot);
});

await tt('저번과 같은 장면: 낱말이 많이 겹치거나 장소·빛이 똑같으면 다시 쓰게 한다', async () => {
  const { sceneTooSimilar, previousSceneErrors, LEGACY_SCENE } = await import('./scenes.mjs');
  const before = 'red tartan fabric, quilted tree ornaments, scissors, on a wooden kitchen table, warm candle light';
  assert.match(sceneTooSimilar('green velvet fabric, felt stars, thread, on a kitchen table, candle light glow', before), /장소/);
  // 소품이 많이 겹쳐도 장소·빛을 바꿨으면 통과 (같은 주제가 몇 회차 이어져도 막히지 않게)
  assert.equal(sceneTooSimilar('red tartan fabric, quilted tree ornaments, pine, dried orange slices, on a kitchen counter, evening lamp light', before), null);
  // 지난 주문서가 길어도 끝(장소·빛)이 남아서 비교된다
  const { scenesOf } = await import('./scenes.mjs');
  const long = `${'red tartan fabric, quilted ornaments, pine branches, thread spools, '.repeat(8)}on a rustic wooden table by a frosty window, warm morning window light`;
  const kept = scenesOf([{ slot: 'diy', imagePrompt: long }]).diy.image;
  assert.ok(kept.length <= 401 && kept.endsWith('morning window light') && kept.startsWith('red tartan fabric')); // 앞(주인공)도 남김
  assert.match(sceneTooSimilar('felt stars on a wooden table by the window, morning window light', kept), /장소/);
  assert.equal(sceneTooSimilar('green velvet fabric, felt stars, on a sunny windowsill, bright morning daylight', before), null);
  assert.equal(sceneTooSimilar('anything', null), null);
  const b = { slot: 'diy', imagePrompt: 'cushion on a table by the window in a cream room, soft window light', designPrompts: [] };
  assert.equal(previousSceneErrors(b, null).length, 0);
  assert.equal(previousSceneErrors(b, { week: '2026-12-11', legacy: true, scenes: {} }).length, 1); // 예전 고정 장면(크림색 방·창가 빛)과 같음
  assert.equal(previousSceneErrors({ ...b, imagePrompt: 'cushion on a garden bench, golden sunset' }, { week: '2026-12-11', legacy: true, scenes: {} }).length, 0);
  assert.ok(LEGACY_SCENE.includes('window'));
  const prev = { week: '2026-12-11', legacy: false, scenes: { diy: { image: before, design: ['tote bag on a sofa, evening lamp light'] } } };
  const errs = previousSceneErrors({ slot: 'diy', imagePrompt: 'felt garland in a garden, morning sunlight', designPrompts: ['pouch on a sofa, evening lamp glow'] }, prev);
  assert.equal(errs.length, 1);
  assert.match(errs[0], /웹사이트 사진 1번/);
});

await tt('사진 고르기: 미리보기가 1장만 내려받아지고 AI 가 같은 사진을 두 번 골라도 멈추지 않는다', async () => {
  const { pickPhotos } = await import('./image.mjs');
  const candidates = [{ id: 11, previewURL: 'p11', tags: 'fabric' }, { id: 22, previewURL: 'p22', tags: 'fabric' }];
  const fetchFn = async (u) => (u === 'p11' ? new Response(new Uint8Array([1, 2, 3])) : new Response('', { status: 404 }));
  const ai = { name: 'x', model: 'x', json: async () => JSON.stringify({ left: '11', right: '11', reason: '좋아요' }) };
  const got = await pickPhotos({ ai, banner: { label: '시험', title: 't' }, candidates, fetchFn });
  assert.equal(got.left, 11);
  assert.equal(got.right, 22);
  const none = async () => new Response('', { status: 404 });
  await assert.rejects(pickPhotos({ ai, banner: { label: '시험', title: 't' }, candidates, fetchFn: none }), /하나도/);
});

await tt('사이트 기록 받기: 처음(404)은 넘어가고, 인터넷·서버 오류는 멈춘다 (기록이 지워진 채 올라가지 않게)', async () => {
  const { pullSite } = await import('./site.mjs');
  const fsx = await import('node:fs'); const os = await import('node:os'); const pathx = await import('node:path');
  const outDir = fsx.mkdtempSync(pathx.join(os.tmpdir(), 'pull-'));
  await pullSite({ siteUrl: 'https://x', outDir, fetchFn: async () => new Response('', { status: 404 }), log: () => {} });
  await assert.rejects(pullSite({ siteUrl: 'https://x', outDir, fetchFn: async () => { throw new Error('network'); }, log: () => {} }), /멈춰요/);
  await assert.rejects(pullSite({ siteUrl: 'https://x', outDir, fetchFn: async () => new Response('', { status: 503 }), log: () => {} }), /503/);
  await assert.rejects(pullSite({ siteUrl: 'https://x', outDir, fetchFn: async () => new Response('<html>', { status: 200 }), log: () => {} }), /깨져/);
});

await tt('⑥칸: 검색 자료가 오래돼 계절로 고르면 \'손님이 많이 찾는\' 이라고 하지 않고, 계절 소재를 고루 돌린다', async () => {
  const { searchWordInfo, seasonWord } = await import('./search_rank.mjs');
  const { checkDraft, ruleBanner } = await import('./plan.mjs');
  const { seasonFor } = await import('./calendar.mjs');
  const data = { weeks: ['2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14'], rows: [{ word: '누빔', counts: [1, 2, 3, 4, 5] }] };
  assert.equal(searchWordInfo('2026-12-14', { data }).from, 'search');
  assert.equal(searchWordInfo('2027-07-05', { data }).from, 'season');
  const winter = rules.season.seasons.find((x) => x.name === '겨울');
  const seen = new Set([0, 1, 2, 3, 4].map((r) => seasonWord(winter, [], r)));
  assert.equal(seen.size, winter.materials.length); // 앞쪽 몇 개만 나오지 않음
  const season = seasonFor('2027-07-05', rules.season);
  const th = { slot: 'search', label: '이맘때 많이 쓰는 원단', theme: '린넨', fabrics: ['린넨'], fromSeason: true };
  const rule = ruleBanner('search', th, season, { searchWord: '린넨' });
  assert.equal(rule.eyebrow, '이맘때 많이 쓰는');
  assert.deepEqual(checkDraft(rule, { theme: th, season }).errors, []);
  assert.ok(checkDraft({ ...rule, eyebrow: '손님들이 자주 찾는' }, { theme: th, season }).errors.some((e) => /계절로 고른/.test(e)));
});

await tt('칸끼리 제목: 처음 답과 다시 쓴 답을 섞어도 같은 제목이 남지 않는다', async () => {
  const themes = pick('2026-12-21', H(['2026-12-25', '기독탄신일']));
  const trends = { colors: ['버건디', '크림', '네이비'], materials: ['누빔', '기모', '울'], patterns: ['체크', '헤링본', '무지'], summary: '', sources: [] };
  // 처음: holiday·season 이 같은 제목 → season 만 문제. 다시 쓴 답: holiday 를 바꾸고 season 은 그대로
  const first = sixDrafts({ season: { title: SLOT_TITLES.holiday } });
  const second = sixDrafts({ holiday: { title: '다른 성탄 제목' }, season: { title: SLOT_TITLES.holiday } });
  const client = fakeClient([reply({ banners: first }), reply({ banners: second })]);
  const drafts = await planBanners({ ai: makeClaude({ client }), week: themes.week, themes, trends, searchWord: '누빔', rules });
  const titles = drafts.map((d) => d.title.replace(/\s/g, ''));
  assert.equal(new Set(titles).size, titles.length);
});

await tt('제미나이: 웹 검색이 하루 양 끝으로 막혀도 글 쓰기는 기본 모델로 계속한다', async () => {
  const daily = [429, { error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'quota', details: [
    { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }] } }];
  const f = fakeFetch([daily, gem('{"a":1}')]);
  const ai = makeGemini({ key: 'k', fetchFn: f, sleep: async () => {} });
  await assert.rejects(ai.search({ system: 's', prompt: 'p' }));
  assert.equal(await ask(ai), '{"a":1}');
  assert.deepEqual(f.calls.map((c) => c.url.match(/models\/(.+):/)[1]), ['gemini-3.8-flash', 'gemini-3.8-flash']);
});

await tt('제미나이: 생각 줄이기(low)를 보내고, 끊기거나 늦으면 예비 모델로 한 번 더 묻는다', async () => {
  const sent = [];
  let n = 0;
  const f = async (url, opts) => { sent.push({ url, body: JSON.parse(opts.body), signal: opts.signal }); n++; if (n === 1) { const e = new TypeError('fetch failed'); e.cause = { code: 'UND_ERR_HEADERS_TIMEOUT' }; throw e; } return new Response(JSON.stringify(gem('{"ok":1}')[1])); };
  const said = [];
  const ai = makeGemini({ key: 'k', fetchFn: f, sleep: async () => {}, log: (m) => said.push(m) });
  assert.equal(await ask(ai), '{"ok":1}');
  assert.equal(sent[0].body.generationConfig.thinkingConfig.thinkingLevel, 'low');
  assert.ok(sent[0].signal); // 시간 제한이 걸려 있음
  assert.deepEqual(sent.map((c) => c.url.match(/models\/(.+):/)[1]), ['gemini-3.8-flash', 'gemini-3.6-flash']);
  assert.match(said[0], /답이 없어서/);
  // 두 모델 다 끊기면 알아듣기 쉬운 말로
  const down = async () => { throw new TypeError('fetch failed'); };
  const err = await ask(makeGemini({ key: 'k', fetchFn: down, sleep: async () => {} })).catch((e) => e);
  assert.match(explainError(err), /연결이 안 됐어요/);
  // thinking: null 이면 보내지 않음
  const g = fakeFetch([gem('{"a":1}')]);
  await ask(makeGemini({ key: 'k', fetchFn: g, thinking: null }));
  assert.equal(g.calls[0].body.generationConfig.thinkingConfig, undefined);
});

t('⑥칸: 비슷한 원단 이름도 겹치는 것으로 본다 (기모 ↔ 체크 기모)', () => {
  assert.equal(sameFabric('기모', '체크 기모'), true);
  assert.equal(sameFabric('삼중 누빔', '누빔'), true);
  assert.equal(sameFabric('면', '면 20수'), false); // 한 글자는 같을 때만
  assert.equal(sameFabric('면 20수', '면 40수'), false);
  assert.equal(seasonWord({ materials: ['기모', '플리스'] }, ['체크 기모']), '플리스');
  const rows = [{ word: '누빔', counts: [1, 9] }, { word: '벨벳', counts: [1, 5] }];
  assert.equal(pickSearchWord(rows, ['삼중 누빔']), '벨벳');
});


t('판촉 말: 배너 글과 사진 주문서에서 모음전·기획전·이벤트·한정·증정·무료·1+1 을 막는다', () => {
  for (const w of ['겨울 원단 모음전', '봄 기획전', '연말 이벤트', '한정 수량', '파우치 증정', '무료 배송', '1+1 원단', '2 + 1']) {
    assert.ok(bannedWords(w).length, w);
  }
  assert.deepEqual(bannedWords('포근한 겨울 원단으로 만드는 조끼'), []);
  assert.deepEqual(imageSalesWords('folded wool fabric, a red SALE sign, price tags, limited edition box, free gift, 1+1 label'), ['SALE sign', 'price tags', 'limited edition', 'free gift', '1+1']);
  // 판촉 말이 아닌 낱말은 그대로 둔다
  assert.deepEqual(imageSalesWords('clutter-free table, a limited color palette, soft light, main items on the left half, the right side softly blurred'), []);
  const cleaned = cleanImagePrompt('folded wool fabric, a sale sign, price tags, scissors, main items on the left half, the right side softly blurred.');
  assert.deepEqual(imageSalesWords(cleaned), []);
  assert.match(cleaned, /folded wool fabric/);
  assert.match(cleaned, /scissors/);
  assert.ok(!/,\s*,/.test(cleaned), cleaned);
});

t('판촉 말: 사진 주문서에 들어가면 checkDraft 가 다시 쓰게 한다', () => {
  const theme = { label: '계절 원단', fabrics: ['기모'], thickness: '두꺼움', memorial: false };
  const season = { name: '겨울', materials: ['기모', '플리스'], babyMaterials: [] };
  const draft = { eyebrow: '포근한 겨울 준비', title: '기모 원단', titleFont: 'sans', desc: ['따뜻한 잠옷과 맨투맨', '직접 만들어 봐요'], pointColor: '#24324A',
    imagePrompt: 'folded brushed fleece fabric with a big SALE sign, main items on the left half, the right side softly blurred', designPrompts: ['fleece pajamas, free gift box'],
    fabricQuery: { materials: ['기모'], thickness: '두꺼움', colors: [], patterns: [], uses: [], avoid: [] } };
  const { errors } = checkDraft(draft, { theme, season });
  assert.ok(errors.some((e) => /사진 주문서에 판촉 말/.test(e)), errors.join('\n'));
  assert.ok(!checkDraft({ ...draft, imagePrompt: 'folded brushed fleece fabric, main items on the left half, the right side softly blurred', designPrompts: ['fleece pajamas on a bed'] }, { theme, season }).errors.length);
});

await tt('제미나이: 모델을 찾을 수 없으면(404, 모델을 내림) 예비 모델로 바꿔 글을 쓰고, 검색도 예비 모델로', async () => {
  const calls = [];
  const f = async (url) => {
    calls.push(url);
    const gone = url.includes('old-model');
    return { ok: !gone, status: gone ? 404 : 200, text: async () => JSON.stringify(gone ? { error: { code: 404, status: 'NOT_FOUND', message: 'models/old-model is not found' } } : { candidates: [{ content: { parts: [{ text: '{"ok":true}' }] }, finishReason: 'STOP' }] }) };
  };
  const said = [];
  const g = makeGemini({ key: 'k', model: 'old-model', backupModel: 'new-model', fetchFn: f, sleep: async () => {}, log: (m) => said.push(m) });
  assert.equal(await g.json({ system: 's', prompt: 'p', schema: { type: 'object' } }), '{"ok":true}');
  assert.equal(g.model, 'new-model');
  assert.match(said[0], /없는 모델/);
  assert.equal(await g.json({ system: 's', prompt: 'p', schema: { type: 'object' } }), '{"ok":true}'); // 다음부터는 예비 모델만
  assert.equal(calls.filter((u) => u.includes('old-model')).length, 1);
  const s2 = await g.search({ system: 's', prompt: 'p' });
  assert.equal(s2.text, '{"ok":true}');
  // 예비 모델도 없으면 그대로 오류 (그러면 규칙표 문구로 넘어간다)
  const both = makeGemini({ key: 'k', model: 'old-model', backupModel: 'old-model-2', fetchFn: f, sleep: async () => {} });
  await assert.rejects(both.json({ system: 's', prompt: 'p', schema: { type: 'object' } }), (e) => e.httpStatus === 404);
});

await tt('자동 실행 알림: 실패·승인 대기 이슈, 관리자 결정으로 닫기 (.github/scripts/banner-issues.cjs)', async () => {
  const { createRequire } = await import('node:module');
  const h = createRequire(import.meta.url)('../../.github/scripts/banner-issues.cjs');
  const fake = () => {
    const issues = []; const comments = []; let no = 0;
    const rest = {
      issues: {
        listForRepo: async () => ({ data: issues.filter((i) => i.state === 'open') }),
        create: async ({ title, body }) => { const i = { number: ++no, title, body, state: 'open' }; issues.push(i); return { data: i }; },
        createComment: async ({ issue_number, body }) => { comments.push({ issue_number, body }); },
        update: async ({ issue_number, state }) => { issues.find((i) => i.number === issue_number).state = state; },
      },
    };
    return { github: { rest, paginate: async (fn, args) => (await fn(args)).data }, issues, comments };
  };
  const context = { runId: 99, serverUrl: 'https://github.com', repo: { owner: 'o', repo: 'r' } };
  const now = new Date('2026-12-14T01:00:00Z');
  assert.equal(h.kstDay(new Date('2026-12-13T16:00:00Z')), '2026-12-14');
  assert.equal(h.kstMidnightIso(now), '2026-12-13T15:00:00.000Z');
  const a = fake();
  await h.notifyFailure({ github: a.github, context, now });
  await h.notifyFailure({ github: a.github, context, now });
  assert.deepEqual(a.issues.map((i) => i.title), ['배너 만들기 실패 · 2026-12-14']);
  assert.equal(a.comments.length, 1);
  // 승인 대기 이슈는 관리자 페이지 주소를 알려 주고, 결정하면 닫힌다
  for (const [result, re] of [['published', /웹에 올렸어요/], ['rejected', /거절했어요/], ['late', /회차가 지나서/]]) {
    const b = fake();
    await h.notifyWaiting({ github: b.github, context, week: '2026-12-14', previewUrl: 'https://preview.x.pages.dev' });
    assert.match(b.issues[0].body, /preview\.x\.pages\.dev/);
    assert.ok(b.issues[0].body.includes(h.ADMIN_URL) && !/Review deployments/.test(b.issues[0].body));
    assert.equal(await h.closeWaiting({ github: b.github, context, week: '2026-12-14', result }), 1);
    assert.equal(b.issues[0].state, 'closed');
    assert.match(b.comments.at(-1).body, re);
  }
});

await tt('자동 검사(auto_check.mjs): 깨끗한 묶음은 통과, 판촉·욕설·연락처·깨진 사진·검수 못 함·칸 빠짐은 걸림. 걸린 배너는 한 번만 자동 승인에 보냄', async () => {
  const { checkSite, SLOTS } = await import('./auto_check.mjs');
  const siteFabrics = (await import('./photo_fabric.mjs')).loadPhotoFabrics();
  const os = await import('node:os');
  const make = (edit = () => {}, check = true) => {
    const dir = fsx.mkdtempSync(pathx.join(os.tmpdir(), 'kj-auto-'));
    const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(20_000, 1)]);
    fsx.mkdirSync(pathx.join(dir, 'w/images'), { recursive: true });
    fsx.writeFileSync(pathx.join(dir, 'w/banners.html'), '<html>');
    fsx.writeFileSync(pathx.join(dir, 'fabrics.json'), '{}');
    const banners = SLOTS.map((slot) => { fsx.writeFileSync(pathx.join(dir, `w/images/${slot}.jpg`), jpg); return { slot, label: slot, eyebrow: '포근한 겨울', title: '따뜻한 누빔', desc: ['누빔으로 만드는', '겨울 소품'], en: { kicker: 'Winter', title: 'Cozy Days' }, pointColor: '#6B4A33', image: `w/images/${slot}.jpg`, photos: null, aiLabel: { text: 'AI 생성' }, photoFabric: { id: siteFabrics[SLOTS.indexOf(slot)].id, name: siteFabrics[SLOTS.indexOf(slot)].name, store: '', shown: ['main'] } }; });
    const cur = { week: '2026-12-14', page: 'w/banners.html', banners };
    const chk = { week: '2026-12-14', banners: SLOTS.map((slot) => ({ slot, review: 'pass', photos: { main: true }, errors: [] })) };
    edit(cur, chk, dir);
    fsx.writeFileSync(pathx.join(dir, 'current.json'), JSON.stringify(cur));
    if (check) fsx.writeFileSync(pathx.join(dir, 'check.json'), JSON.stringify(chk));
    return dir;
  };
  assert.deepEqual(checkSite(make(), { period: '2026-12-14' }).problems, []);
  const bad = (edit, re, check) => { const r = checkSite(make(edit, check), { period: '2026-12-14' }); assert.ok(!r.ok && r.problems.some((p) => re.test(p)), JSON.stringify(r.problems)); };
  assert.ok(!checkSite(make(), { period: '2026-12-17' }).ok); // 지난 회차는 안 올림
  bad((c) => { c.banners[0].title = '반값 할인'; }, /판촉 말/);
  bad((c) => { c.banners[1].desc = ['문의 010-1234-5678']; }, /연락처/);
  bad((c) => { c.banners[2].en.title = 'Big Sale'; }, /영어 판촉/);
  bad((c) => { c.banners[3].eyebrow = '도박 같은 재미'; }, /쓰면 안 되는 말/);
  bad((c) => { c.banners[4].title = 'Winter'; }, /한글 제목/);
  bad((c) => { c.banners[5].title = '아주아주아주 긴 제목입니다요'; }, /제목이 길어요/);
  bad((c, k, dir) => { fsx.writeFileSync(pathx.join(dir, 'w/images/new.jpg'), 'x'); }, /너무 작음|그림 파일/);
  bad((c, k, dir) => { fsx.rmSync(pathx.join(dir, 'w/images/diy.jpg')); }, /파일 없음/);
  bad((c) => { c.banners.pop(); }, /'new' 칸이 없어요/);
  bad((c) => { for (const b of c.banners.slice(0, 3)) { b.image = null; b.memorial = true; } }, /큰 사진이 있는 칸이 4칸/);
  // 실제 원단만 (2026-12-15 사용자: 무조건 실제 데이터)
  bad((c) => { c.banners[1].photoFabric = null; }, /실제 원단이 아니에요/);
  bad((c) => { c.banners[1].photoFabric.id = 'QL-000000'; }, /실제 원단이 아니에요/);
  bad((c) => { c.banners[1].photoFabric.shown = []; }, /실제 원단을 보고 그리지 않은 사진/);
  bad((c) => { c.banners[1].photoFabric.ad = 'S99'; }, /광고 가게\(S99\)의 원단이 아니에요/);
  bad((c, k, dir) => { const pf = c.banners[1].photoFabric; pf.ad = siteFabrics.find((f) => f.id === pf.id).storeId; fsx.writeFileSync(pathx.join(dir, 'history.json'), JSON.stringify([{ week: '2026-12-11', ads: { [pf.ad]: c.banners[1].slot } }])); }, /지난 회차와 같은 배너/);
  bad((c, k) => { k.banners[0].look = ['글: 뜻이 안 통해요']; }, /글: 뜻이 안 통해요/);
  const real = checkSite(make((c) => { c.banners[1].image = null; c.banners[1].photoFabric.shown = []; }), { period: '2026-12-14' }); // 그린 사진이 다 떨어진 칸: 실제 원단 사진이 나오니 괜찮다
  assert.ok(real.ok && real.notes.some((x) => /실제 원단 사진을 보여/.test(x)), JSON.stringify(real));
  bad((c, k) => { k.banners[0].review = 'skipped'; }, /검수를 못 했어요/);
  bad((c, k) => { k.banners[1].photos.main = false; }, /떨어진 사진이 남아/);
  bad((c, k) => { k.banners[2].errors = ['제목이 길어요']; }, /규칙 검사 문제/);
  // 예전 묶음(check.json 없음)은 참고만 남기고 다른 검사로 판단
  const old = checkSite(make(() => {}, false), { period: '2026-12-14' });
  assert.ok(old.ok && old.notes.length === 1);
  // 기다리는 배너를 자동 승인(by=자동)에 한 번만 보낸다
  const { createRequire } = await import('node:module');
  const h = createRequire(import.meta.url)('../../.github/scripts/banner-issues.cjs');
  const sent = [];
  const github = { rest: { actions: { createWorkflowDispatch: async (a) => { sent.push(a); } } } };
  const context = { repo: { owner: 'o', repo: 'r' } };
  const item = { runId: 11, number: 11, week: '2026-12-14' };
  assert.equal(await h.autoApproveWaiting({ github, context, skip: { reason: 'waiting', item } }), true);
  assert.deepEqual(sent[0], { owner: 'o', repo: 'r', workflow_id: 'banner-publish.yml', ref: 'main', inputs: { run_id: '11', action: 'approve', by: '자동' } });
  assert.equal(await h.autoApproveWaiting({ github, context, skip: { reason: 'waiting', item, tried: true } }), false);
  assert.equal(await h.autoApproveWaiting({ github, context, skip: { reason: 'live', item: null } }), false);
  // 실패한 시도는 3번까지 다시 보냄, 도는 중·통과한 시도가 있으면 그만
  const t = (conclusion, status = 'completed') => ({ display_title: '배너 승인 11 (자동)', status, conclusion });
  assert.equal(h.autoTried([t('failure')], 11), false);
  assert.equal(h.autoTried([t('failure'), t('failure'), t('failure')], 11), true);
  assert.equal(h.autoTried([t(null, 'in_progress')], 11), true);
  assert.equal(h.autoTried([t('success')], 11), true);
  assert.equal(h.autoTried([{ display_title: '배너 승인 11', status: 'completed', conclusion: 'failure' }], 11), false); // 사람 승인은 안 셈
  // 자동 검사는 꾸러미 없이 돈다 (banner-publish.yml 은 npm install 을 하지 않음)
  const ac = fsx.readFileSync(pathx.join('scripts', 'auto_check.mjs'), 'utf8');
  assert.ok(!/from '\.\/(plan|ai|calendar|trend|image)\.mjs'/.test(ac));
  assert.ok(!/^import .* from '(?!node:|\.\/)/m.test(fsx.readFileSync(pathx.join('scripts', 'text_rules.mjs'), 'utf8')));
  assert.equal(sent.length, 1);
  // '배너 승인 11 (자동)' 실행도 승인 결정으로 읽힌다
  const S = createRequire(import.meta.url)('../../api/_banner_state.cjs');
  assert.equal(S.parseDecision({ display_title: '배너 승인 11 (자동)' }).runId, 11);
  // 워크플로: 자동 검사 → 통과하면 바로 올림, 기다리는 배너를 자동 검사에 보냄
  const yml = fsx.readFileSync(pathx.join('..', '.github', 'workflows', 'banner-weekly.yml'), 'utf8');
  assert.match(yml, /node scripts\/auto_check\.mjs site/);
  assert.match(yml, /if: steps\.auto\.outputs\.ok == 'true'/);
  assert.match(yml, /autoApproveWaiting/);
  const pub = fsx.readFileSync(pathx.join('..', '.github', 'workflows', 'banner-publish.yml'), 'utf8');
  assert.match(pub, /if: inputs\.action == 'approve' && inputs\.by == '자동'\r?\n\s+run: \|[\s\S]*?auto_check\.mjs site/);
});

await tt('고른 칸만 다시 만들기(redo.mjs·api/admin/redo.mjs): 고른 칸은 부탁 글과 새로, 나머지는 원래 배너 그대로', async () => {
  const R = await import('./redo.mjs');
  const r = R.parseRedo(JSON.stringify({ from: 'preview', slots: { season: '더 밝게\n<b>니트</b>', baby: '' } }));
  assert.deepEqual(r, { from: 'preview', slots: { season: '더 밝게 b니트/b', baby: '' } });
  assert.equal(R.parseRedo({ from: 'x', slots: { new: '' } }).from, 'live');
  assert.throws(() => R.parseRedo({ slots: {} }), /하나 이상/);
  assert.throws(() => R.parseRedo({ slots: { hack: '' } }), /없는 칸/);
  assert.equal(R.parseRedo({ slots: { diy: 'x'.repeat(500) } }).slots.diy.length, 200);
  assert.equal(R.sourceUrl('preview', 'https://keunjang-banner.pages.dev/'), 'https://preview.keunjang-banner.pages.dev');
  assert.equal(R.sourceUrl('live', 'https://keunjang-banner.pages.dev'), 'https://keunjang-banner.pages.dev');
  assert.throws(() => R.sourceUrl('live', ''), /SITE_URL/);
  const d = { slot: 'diy', label: 'DIY', eyebrow: 'e', title: '누빔 방석', desc: ['a'], image: '2026-12-14/images/diy.jpg', photos: { a: '2026-12-14/images/design/diy-a.jpg' }, aiLabel: { text: 'AI 생성' }, related: { materials: ['면'] }, relatedIds: ['f1'] };
  const k = R.keptBanner(d, '2026-12-14');
  assert.equal(k.image, 'images/diy.jpg');
  assert.equal(k.photos.a, 'images/design/diy-a.jpg');
  assert.ok(k.kept && k.showMore && !k.imagePrompt && k.imageSource === 'cloudflare'); // 다시 그리지 않음
  const notes = R.describeNotes({ season: '더 밝게' }, [{ slot: 'season', title: '포근한 겨울' }, d]);
  assert.match(notes, /season: 관리자가 사진 일부만 고쳐.*관리자 부탁: "더 밝게"/); // 부탁 글이 있으면 장면은 지키고 고침
  assert.match(R.describeNotes({ season: '완전히 새로 만들어줘' }, [{ slot: 'season', title: '포근한 겨울' }]), /season: 지난 배너 제목 '포근한 겨울'.*제목·장면을 확실히 다르게/);
  assert.match(notes, /바꾸지 않는 칸 제목\(겹치지 않게\): '누빔 방석'/);
  assert.equal(R.describeNotes({}, []), '');
  // 색만 바꿔 달라는 부탁: 원단·제목·글·'더보기'는 그대로, 색은 확실히 다르게 (2026-12-14 시뮬레이션)
  assert.ok(R.colorOnly('배너 색깔을 바꾸고 싶어요') && R.colorOnly('좀 더 밝은 톤으로') && !R.colorOnly('다른 원단으로 색도 바꿔') && !R.colorOnly('제목이랑 색 바꿔') && !R.colorOnly(''));
  const oldNew = { slot: 'new', eyebrow: '방금 도착', title: '머스타드 코듀로이 입고', titleFont: 'sans', desc: ['골감', '가방'], pointColor: '#7B5917', image: '2026-12-14/images/new.jpg', related: { materials: ['코듀로이'] }, relatedIds: ['F-1'] };
  assert.match(R.describeNotes({ new: '배너 색깔을 바꾸고 싶어요' }, [oldNew]), /색만 바꿔.*제목 '머스타드 코듀로이 입고'.*#7B5917/);
  const [cw] = R.keepWordsForColor([{ slot: 'new', title: '버건디 울의 온기', desc: ['x'], pointColor: '#5A1E2D', imagePrompt: 'p', relatedIds: ['F-9'] }], { new: '배너 색깔을 바꾸고 싶어요' }, [oldNew], '2026-12-14');
  assert.deepEqual([cw.title, cw.desc, cw.relatedIds, cw.pointColor, cw.imagePrompt, cw.keptWords], ['머스타드 코듀로이 입고', ['골감', '가방'], ['F-1'], '#5A1E2D', 'p', true]);
  assert.notEqual(R.keepWordsForColor([{ slot: 'new', pointColor: '#7A5918' }], { new: '색 바꿔' }, [oldNew])[0].pointColor, '#7A5918'); // 거의 같은 색이면 다른 색으로
  assert.equal(R.keepWordsForColor([{ slot: 'new', title: '새 제목' }], { new: '다른 원단으로' }, [oldNew])[0].title, '새 제목'); // 색만이 아니면 새로 쓴 그대로
  // 사진 일부만 고치는 부탁: 장면(가방)은 지키고 부탁한 곳만 (2026-12-14: '가방끈을 초록색으로' 했더니 가방이 사라짐)
  assert.deepEqual(['가방끈을 초록색으로 해줘', '배너 색깔을 바꾸고 싶어요', '', '완전히 새로 만들어줘', '가방 색상을 레드로 수정해줘', '다른 원단으로', '색 바꿔'].map(R.noteMode), ['edit', 'color', 'new', 'new', 'edit', 'edit', 'color']);
  const sc = { new: { image: 'mustard yellow corduroy tote bag with burgundy straps on a wooden table, thread spools', design: ['close-up of the corduroy tote bag handle'] } };
  const en = R.describeNotes({ new: '가방끈을 초록색으로 해줘' }, [oldNew], sc);
  assert.match(en, /사진 일부만 고쳐.*제목 '머스타드 코듀로이 입고'.*tote bag with burgundy straps.*주인공 물건을 빼거나/);
  assert.match(R.describeNotes({ new: '가방끈을 초록색으로 해줘' }, [oldNew]), /지난 사진 주문서를 몰라요.*가방/);
  const [ew] = R.keepWordsForColor([{ slot: 'new', title: '초록 끈 코듀로이', desc: ['y'], pointColor: '#2F4A3A', imagePrompt: 'p2' }], { new: '가방끈을 초록색으로 해줘' }, [oldNew], '2026-12-14');
  assert.deepEqual([ew.title, ew.desc, ew.pointColor, ew.imagePrompt, ew.redoNote], ['머스타드 코듀로이 입고', ['골감', '가방'], '#2F4A3A', 'p2', '가방끈을 초록색으로 해줘']);
  const merged = R.mergeKept([{ slot: 'season', title: '새' }, { slot: 'diy', title: '새로 쓴 것' }], [k]);
  assert.deepEqual(merged.map((x) => x.title), ['새', '누빔 방석']);
  // 원래 배너 받기: 안 고른 칸 사진만 받는다, 회차가 다르면 전부 새로(null)
  const os = await import('node:os');
  const outDir = fsx.mkdtempSync(pathx.join(os.tmpdir(), 'kj-redo-'));
  const asked = [];
  const fetchFn = async (url) => { asked.push(url); return url.includes('current.json') ? { ok: true, json: async () => ({ week: '2026-12-14', banners: [d, { slot: 'season', title: '포근한 겨울', image: '2026-12-14/images/season.jpg' }] }) } : { ok: true, arrayBuffer: async () => new Uint8Array([1, 2]).buffer }; };
  const fetchH = async (url) => (url.includes('history.json') ? { ok: true, json: async () => [{ week: '2026-12-14', scenes: { season: { image: 'cozy throw', design: [] } } }] } : fetchFn(url));
  const src = await R.fetchSource({ url: 'https://x', week: '2026-12-14', slots: { season: '' }, outDir, fetchFn: fetchH });
  assert.deepEqual(src.kept.map((x) => x.slot), ['diy']);
  assert.equal(src.scenes.season.image, 'cozy throw');
  assert.ok(fsx.existsSync(pathx.join(outDir, '2026-12-14/images/diy.jpg')) && !asked.some((u) => u.includes('season.jpg')));
  assert.equal(await R.fetchSource({ url: 'https://x', week: '2026-12-17', slots: { season: '' }, outDir, fetchFn }), null);
  // 검수는 그대로 둔 칸을 건너뛴다
  const { reviewBanners } = await import('./review.mjs');
  const t = await reviewBanners({ ai: { ask: async () => { throw new Error('부르면 안 됨'); } }, banners: [{ ...k }], dir: outDir });
  assert.deepEqual(t, { pass: 0, fixed: 0, dropped: 0, skipped: 0 });
  // 관리자 API: 받은 값 다듬기
  const api = await import(pathToFileURL(pathx.join('..', 'api', 'admin', 'redo.mjs')).href);
  assert.deepEqual(api.cleanRedo({ slots: [{ slot: 'baby', note: ' 아기 이불\n사진 ' }] }), { slots: { baby: '아기 이불 사진' } });
  assert.match(api.cleanRedo({ slots: [] }).error, /하나 이상/);
  assert.match(api.cleanRedo({ slots: [{ slot: '../x' }] }).error, /없는 칸/);
  // 워크플로·관리자 화면·웹사이트 비교 화면
  const yml = fsx.readFileSync(pathx.join('..', '.github', 'workflows', 'banner-weekly.yml'), 'utf8');
  assert.match(yml, /redo:\r?\n\s+description/);
  assert.match(yml, /export BANNER_REDO=/);
  const admin = fsx.readFileSync(pathx.join('..', '웹사이트', 'admin', 'index.html'), 'utf8');
  assert.match(admin, /\/api\/admin\/redo/);
  assert.match(admin, /data-pick=/);
  assert.match(admin, /textarea data-note=/);
  assert.match(admin, /id="flow"/); // 에이전트 흐름 그림 (맨 아래)
  assert.ok(admin.indexOf('id="h-flow"') > admin.indexOf('id="h-runs"'));
  assert.match(fsx.readFileSync(pathx.join('..', 'api', 'admin', 'status.mjs'), 'utf8'), /actions\/runs\/\$\{last\.id\}\/jobs/);
  assert.match(admin, /\/\?slot=\$\{encodeURIComponent\(slot\)\}/); // 실제 웹사이트 화면
  const main = fsx.readFileSync(pathx.join('..', '웹사이트', 'js', 'main.js'), 'utf8');
  assert.match(main, /CONFIG\.frameSlot \|\| reduceMotion/); // 비교 화면은 넘기지 않음
  assert.match(main, /if \(CONFIG\.frameSlot\) throw/); // 방문자로 안 셈
});

await tt('바뀌기 전 배너(previous/)를 같이 올리고, 열쇠가 없어도 깃허브를 읽어 관리자 비교를 보여 준다', async () => {
  const os = await import('node:os');
  const { pullPrevious } = await import('./site.mjs');
  const outDir = fsx.mkdtempSync(pathx.join(os.tmpdir(), 'kj-prev-'));
  const data = { week: '2026-12-11', banners: [{ slot: 'diy', image: '2026-12-11/images/diy.jpg', photos: { a: '2026-12-11/images/design/diy-a.jpg' } }] };
  const asked = [];
  const ok = await pullPrevious({ base: 'https://x', data, outDir, fetchFn: async (u) => { asked.push(u); return { ok: true, arrayBuffer: async () => new Uint8Array([1]).buffer }; } });
  assert.equal(ok, true);
  assert.ok(fsx.existsSync(pathx.join(outDir, 'previous/2026-12-11/images/design/diy-a.jpg')));
  assert.equal(JSON.parse(fsx.readFileSync(pathx.join(outDir, 'previous/current.json'), 'utf8')).week, '2026-12-11');
  assert.deepEqual(asked, ['https://x/2026-12-11/images/diy.jpg', 'https://x/2026-12-11/images/design/diy-a.jpg']);
  // 사진을 못 받으면 비교만 빠지고(폴더 지움) 멈추지 않는다
  assert.equal(await pullPrevious({ base: 'https://x', data, outDir, fetchFn: async () => ({ ok: false, status: 404 }), log: () => {} }), false);
  assert.ok(!fsx.existsSync(pathx.join(outDir, 'previous')));
  assert.equal(await pullPrevious({ base: 'https://x', data: { week: 'w', banners: [{ slot: 'a', image: '../../evil.jpg' }] }, outDir, fetchFn: async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) }), log: () => {} }), false);
  // 웹사이트 ?banner=previous
  const cfg = fsx.readFileSync(pathx.join('..', '웹사이트', 'js', 'config.js'), 'utf8');
  assert.match(cfg, /get\('banner'\) === 'previous'/);
  assert.match(fsx.readFileSync(pathx.join('scripts', 'site.mjs'), 'utf8'), /path\.join\(siteDir, 'previous'\)/);
  // 열쇠 없이: 읽기는 열쇠 없이 보내고, 쓰기는 막는다
  const realFetch = globalThis.fetch; const env = { ...process.env };
  try {
    delete process.env.BANNER_ADMIN_TOKEN;
    const seen = [];
    globalThis.fetch = async (url, init = {}) => { seen.push({ url: String(url), auth: init.headers?.Authorization }); return new Response('{"ok":1}', { status: 200 }); };
    const { gh } = await import('../../api/_github.mjs');
    assert.deepEqual(await gh('/repos/x/y'), { ok: 1 });
    assert.equal(seen[0].auth, undefined);
    await assert.rejects(gh('/repos/x/y/dispatches', { method: 'POST', body: '{}' }), /BANNER_ADMIN_TOKEN/);
    globalThis.fetch = async () => new Response('rate', { status: 403 });
    await assert.rejects(gh('/repos/x/y'), /열쇠 없이 읽지 못했어요/);
    // 깃허브를 못 읽어도 사이트·미리보기·바뀌기 전 배너는 보인다
    globalThis.fetch = async (url) => { url = String(url); if (url.includes('pages.dev')) return new Response(JSON.stringify({ week: url.includes('previous') ? '2026-12-11' : '2026-12-14', updatedAt: url.includes('previous') ? 'a' : 'b', banners: [{ slot: 'diy', title: 't' }] }), { status: 200 }); return new Response('x', { status: 403 }); };
    const { sitesOnly } = await import('../../api/admin/status.mjs');
    const so = await sitesOnly();
    assert.equal(so.live.week, '2026-12-14');
    assert.equal(so.previous.week, '2026-12-11');
  } finally {
    globalThis.fetch = realFetch;
    if ('BANNER_ADMIN_TOKEN' in env) process.env.BANNER_ADMIN_TOKEN = env.BANNER_ADMIN_TOKEN; else delete process.env.BANNER_ADMIN_TOKEN;
  }
  // 관리자 화면: 바뀌기 전 → 지금 사이트, 올리기 실행 결과로 흐름 칠하기
  const admin = fsx.readFileSync(pathx.join('..', '웹사이트', 'admin', 'index.html'), 'utf8');
  assert.match(admin, /function actionBoxes\(w, why, canRedo\)/);
  assert.match(admin, /<h3>고른 칸 다시 만들기<\/h3>/);
  assert.match(admin, /<h3>승인하기<\/h3>/);
  // 되돌린 배너는 다시 승인 대기
  const stx = (await import('module')).createRequire(import.meta.url)('../../api/_banner_state.cjs');
  const madeX = [{ runId: 7, week: '2026-12-14', createdAt: '2026-12-14T00:09:00Z', number: 12 }];
  const pubX = [{ display_title: '배너 승인 7 (자동)', created_at: '2026-12-14T01:39:12Z', status: 'completed', conclusion: 'success' }];
  assert.equal(stx.classify({ made: madeX, publishRuns: pubX, liveWeek: '2026-12-11', now: new Date('2026-12-14T13:00:00Z') })[0].state, 'waiting');
  assert.equal(stx.classify({ made: madeX, publishRuns: pubX, liveWeek: '2026-12-11', now: new Date('2026-12-14T01:40:30Z') })[0].state, 'approved'); // 누른 지 2분 안: 아직 올리는 중
  assert.equal(stx.classify({ made: madeX, publishRuns: pubX, liveWeek: '2026-12-11', now: new Date('2026-12-14T01:42:00Z') })[0].state, 'waiting'); // 2분 지남 + 올리기 끝남: 되돌린 것
  assert.equal(stx.classify({ made: madeX, publishRuns: pubX, liveWeek: '2026-12-14', now: new Date('2026-12-14T13:00:00Z') })[0].state, 'live');
  // 승인 버튼은 기다리는 배너가 없어도 보인다 (눌리지 않고 이유를 적음)
  assert.match(admin, /<div class="slotcard/);
  // 마지막 올리기가 멈췄는지는 관리자 화면의 권이 본다 (2026-12-16부터 js/kj-admin-kwon.js)
  assert.match(fsx.readFileSync(pathx.join('..', '웹사이트', 'js', 'kj-admin-kwon.js'), 'utf8'), /b\.lastPublish/);
  assert.match(admin, /states\[i\] === 'skip'\) states\[i\] = 'done'/);
});

await tt('관리자 승인 상태: 승인 대기·2일 지남·거절·올림 판단, 자동 실행이 새로 만들지 말아야 할 때 (api/_banner_state.cjs)', async () => {
  const { createRequire } = await import('node:module');
  const S = createRequire(import.meta.url)('../../api/_banner_state.cjs');
  // 회차 계산이 에이전트(lib.mjs)와 같다
  assert.equal(S.CYCLE_ANCHOR, CYCLE_ANCHOR); assert.equal(S.CYCLE_DAYS, CYCLE_DAYS);
  for (const d of ['2026-12-13', '2026-12-14', '2026-12-16', '2026-12-17', '2027-03-01']) assert.equal(S.periodStart(d), periodStart(d));
  assert.equal(S.nextPeriod('2026-12-15'), '2026-12-17');
  assert.equal(S.artifactWeek('banner-site-2026-12-14', '2026-12-14T00:00:00Z'), '2026-12-14');
  assert.equal(S.artifactWeek('banner-site', '2026-12-15T16:00:00Z'), '2026-12-14'); // 예전 이름: 실행한 날의 회차 (한국 12/16)
  assert.equal(S.artifactWeek('other', '2026-12-14T00:00:00Z'), null);
  const now = new Date('2026-12-14T03:00:00Z'); // 한국 12/14 12시
  const made = [{ runId: 11, number: 11, week: '2026-12-14', createdAt: '2026-12-14T00:01:00Z' }];
  const pub = (action, runId, at, conclusion = 'success', status = 'completed') => ({ display_title: `배너 ${action === 'approve' ? '승인' : '거절'} ${runId}`, created_at: at, conclusion, status });
  // 결정 없음 → 승인 대기, 자동 실행은 만들지 않음
  assert.equal(S.classify({ made, now })[0].state, 'waiting');
  assert.equal(S.skipReason({ made, publishRuns: [], liveWeek: '2026-12-11', now }).reason, 'waiting');
  // 이미 이 회차가 웹에 올라가 있으면 만들지 않음
  assert.equal(S.skipReason({ made: [], publishRuns: [], liveWeek: '2026-12-14', now }).reason, 'live');
  // 오늘 거절 → 오늘은 만들지 않음, 다음 날은 만든다
  const rej = [pub('reject', 11, '2026-12-14T02:00:00Z')];
  assert.equal(S.classify({ made, publishRuns: rej, now })[0].state, 'rejected');
  assert.equal(S.skipReason({ made, publishRuns: rej, liveWeek: '2026-12-11', now }).reason, 'rejected');
  assert.equal(S.skipReason({ made, publishRuns: rej, liveWeek: '2026-12-11', now: new Date('2026-12-14T22:00:00Z') }), null);
  // 승인했고 올리는 중 → 만들지 않음 / 올리기가 실패했으면 다시 승인 대기
  assert.equal(S.skipReason({ made, publishRuns: [pub('approve', 11, '2026-12-14T02:00:00Z', null, 'in_progress')], liveWeek: '2026-12-11', now }).reason, 'approved');
  assert.equal(S.classify({ made, publishRuns: [pub('approve', 11, '2026-12-14T02:00:00Z', 'failure')], now })[0].state, 'waiting');
  assert.equal(S.classify({ made, publishRuns: [pub('approve', 11, '2026-12-14T02:00:00Z')], liveWeek: '2026-12-14', now })[0].state, 'live');
  // 2일 넘게 결정 없음 → 지난 것으로 보고 새로 만든다
  const late = new Date('2026-12-16T01:00:00Z');
  assert.equal(S.classify({ made, now: late })[0].state, 'expired');
  assert.equal(S.skipReason({ made, publishRuns: [], liveWeek: '2026-12-11', now: late }), null);
  // 같은 회차에서 더 나중 배너를 승인했으면, 결정하지 않은 앞 배너는 '그래도 승인'으로 뜨지 않는다 (새 배너를 옛것이 덮는 것을 막음, 2026-12-15 점검)
  const two = [...made, { runId: 12, number: 12, week: '2026-12-14', createdAt: '2026-12-16T00:30:00Z' }];
  const ok12 = [pub('approve', 12, '2026-12-16T00:40:00Z')];
  assert.deepEqual(S.classify({ made: two, publishRuns: ok12, liveWeek: '2026-12-14', now: late }).map((m) => [m.runId, m.state]), [[12, 'live'], [11, 'replaced']]);
  assert.deepEqual(S.classify({ made: two, publishRuns: [], liveWeek: '2026-12-11', now: late }).map((m) => [m.runId, m.state]), [[12, 'waiting'], [11, 'expired']]); // 아직 아무것도 승인하지 않았으면 그대로
  assert.deepEqual(S.classify({ made: two, publishRuns: [pub('approve', 11, '2026-12-16T00:40:00Z')], liveWeek: '2026-12-14', now: late }).map((m) => [m.runId, m.state]), [[12, 'waiting'], [11, 'live']]); // 앞 배너를 올린 뒤의 새 배너는 승인할 수 있다
  // 회차가 바뀌면 지난 회차
  assert.equal(S.classify({ made, now: new Date('2026-12-17T01:00:00Z') })[0].state, 'old');
  // gather: 성공한 실행(또는 예전 방식 승인 대기)의 올릴 묶음만, 자기 실행은 빼고
  const api = {
    '/actions/workflows/banner-weekly.yml/runs': { workflow_runs: [
      { id: 1, run_number: 1, status: 'completed', conclusion: 'success', created_at: '2026-12-14T00:00:00Z' },
      { id: 2, run_number: 2, status: 'completed', conclusion: 'failure', created_at: '2026-12-14T00:00:00Z' },
      { id: 3, run_number: 3, status: 'waiting', conclusion: null, created_at: '2026-12-14T00:00:00Z' },
      { id: 4, run_number: 4, status: 'completed', conclusion: 'success', created_at: '2026-12-14T00:00:00Z' },
      { id: 5, run_number: 5, status: 'completed', conclusion: 'cancelled', created_at: '2026-12-14T00:00:00Z' },
      { id: 6, run_number: 6, status: 'completed', conclusion: 'cancelled', created_at: '2026-12-14T00:00:00Z' },
      { id: 99, run_number: 9, status: 'in_progress', conclusion: null, created_at: '2026-12-14T00:00:00Z' }] },
    // 묶음 목록 한 번으로 찾는다. 4(쉬고 끝남)·6(만들다 취소)은 묶음이 없고, 5 는 깃허브 승인을 없애며 취소한 것(#11): 관리자 페이지에서 승인
    '/actions/artifacts': { artifacts: [
      { name: 'banner-site-2026-12-14', expired: false, created_at: '2026-12-14T00:20:00Z', workflow_run: { id: 1 } },
      { name: 'banner-site', expired: false, created_at: '2026-12-14T00:20:00Z', workflow_run: { id: 3 } },
      { name: 'banner-site', expired: false, created_at: '2026-12-14T00:20:00Z', workflow_run: { id: 5 } },
      { name: 'banner-site-2026-12-11', expired: false, created_at: '2026-12-13T00:20:00Z', workflow_run: { id: 70 } }, // 최근 실행 30개 밖
      { name: 'banner-site-2026-12-11', expired: true, created_at: '2026-12-13T00:20:00Z', workflow_run: { id: 71 } },
      { name: 'other', expired: false, created_at: '2026-12-14T00:20:00Z', workflow_run: { id: 72 } },
      { name: 'banner-site-2026-12-14', expired: false, created_at: '2026-12-14T00:20:00Z', workflow_run: { id: 99 } },
      { name: 'banner-site-2026-12-05', expired: false, created_at: '2026-12-05T00:20:00Z', workflow_run: { id: 73 } }] }, // 4일보다 오래된 것
    '/actions/runs/70': { id: 70, run_number: 70, status: 'completed', conclusion: 'success', created_at: '2026-12-13T00:00:00Z' },
  };
  const get = async (p) => { const k = Object.keys(api).find((x) => p.includes(x)); if (!k) throw new Error('404'); return api[k]; };
  const g = await S.gather(get, { repo: 'o/r', now, excludeRunId: 99 });
  assert.deepEqual(g.made.map((m) => [m.runId, m.week]), [[1, '2026-12-14'], [3, '2026-12-14'], [5, '2026-12-14'], [70, '2026-12-11']]); // 70: 실행이 많아도 놓치지 않는다 (2026-12-15 점검)
  assert.deepEqual(g.publishRuns, []); // '배너 올리기' 실행이 아직 없어도 된다
});

await tt('관리자 서버 함수: 관리자 계정 로그인 없으면 막고, 승인은 기다리는 배너만 banner-publish 로 보낸다, 방문 기록은 개인 정보 없이', async () => {
  const realFetch = globalThis.fetch;
  const env = { ...process.env };
  const sent = [];
  try {
    process.env.SUPABASE_URL = 'https://sb.test'; process.env.SUPABASE_SECRET_KEY = 'sk'; process.env.BANNER_ADMIN_TOKEN = 'tok';
    process.env.KV_REST_API_URL = 'https://redis.test'; process.env.KV_REST_API_TOKEN = 'k';
    globalThis.fetch = async (url, init = {}) => {
      url = String(url);
      const json = (o, status = 200) => new Response(JSON.stringify(o), { status });
      // 사이트 로그인(Supabase, PR #40): 'adm' 은 관리자 계정, 'usr' 는 일반 계정, 나머지는 로그인 안 됨
      if (url === 'https://sb.test/auth/v1/user') { const tk = String(init.headers?.Authorization || '').replace('Bearer ', ''); return tk === 'adm' ? json({ id: 'u1' }) : tk === 'usr' ? json({ id: 'u2' }) : json({}, 401); }
      if (url.startsWith('https://sb.test/rest/v1/profiles')) return json(url.includes('eq.u1') ? [{ role: 'admin', name: '관리자' }] : [{ role: 'user', name: '손님' }]);
      if (url.startsWith('https://redis.test')) { sent.push({ redis: JSON.parse(init.body) }); return json(JSON.parse(init.body).map(() => ({ result: 3 }))); }
      if (url.includes('keunjang-banner.pages.dev/current.json')) return json({ week: url.includes('preview') ? '2026-12-14' : '2026-12-11', banners: [] });
      if (init.method === 'POST') { sent.push({ url, auth: init.headers.Authorization, body: JSON.parse(init.body) }); return new Response(null, { status: 204 }); }
      if (url.includes('banner-weekly.yml/runs')) return json({ workflow_runs: [{ id: 11, run_number: 11, status: 'completed', conclusion: 'success', created_at: new Date(Date.now() - 3600_000).toISOString() }] });
      if (url.includes('/actions/artifacts')) return json({ artifacts: [{ name: `banner-site-${periodStart(new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10))}`, expired: false, created_at: new Date(Date.now() - 3000_000).toISOString(), workflow_run: { id: 11 } }] });
      if (url.includes('banner-publish.yml/runs')) return json({ workflow_runs: [] });
      if (url.includes('/runs/11/jobs')) return json({ jobs: [{ steps: [{ name: '배너 만들기', status: 'completed', conclusion: 'success' }] }] });
      return json({}, 404);
    };
    const call = async (mod, { method = 'GET', headers = {}, body } = {}) => {
      const out = { status: 200, body: null };
      const res = { status(c) { out.status = c; return this; }, setHeader() {}, json(o) { out.body = o; }, end() {} };
      await (await import(mod)).default({ method, headers, body }, res);
      return out;
    };
    const status = '../../api/admin/status.mjs', decide = '../../api/admin/decide.mjs', hit = '../../api/hit.mjs';
    assert.equal((await call(status)).status, 401);
    assert.equal((await call(status, { headers: { authorization: 'Bearer nope' } })).status, 401);
    const s = await call(status, { headers: { authorization: 'Bearer adm' } });
    assert.equal(s.status, 200);
    assert.equal(s.body.banner.data.waiting.runId, 11);
    assert.equal(s.body.canAct, true); // 깃허브 열쇠가 있으면 승인 가능 (값은 보내지 않음)
    assert.ok(!JSON.stringify(s.body).includes('tok'));
    // 지금·새 배너 비교 사진: 웹사이트와 같은 사진 (행사 칸은 넓은 사진, 나머지는 디자인 사진 먼저)
    const { pictureOf } = await import(status);
    assert.equal(pictureOf({ slot: 'holiday', image: 'w/h.jpg', photos: { a: 'w/a.jpg' } }, 'https://x'), 'https://x/w/h.jpg');
    assert.equal(pictureOf({ slot: 'season', image: 'w/s.jpg', photos: { b: 'w/b.jpg' } }, 'https://x'), 'https://x/w/b.jpg');
    assert.equal(pictureOf({ slot: 'diy', image: 'w/d.jpg' }, 'https://x'), 'https://x/w/d.jpg');
    assert.equal(pictureOf({ slot: 'diy' }, 'https://x'), null);
    assert.equal(s.body.visits.data.length, 7);
    // 흐름 그림: 최근 실행의 단계
    assert.deepEqual(s.body.banner.data.progress.steps, [{ name: '배너 만들기', status: 'completed', conclusion: 'success' }]);
    assert.equal(s.body.banner.data.progress.id, 11);
    const adminHtml = fsx.readFileSync(pathx.join('..', '웹사이트', 'admin', 'index.html'), 'utf8');
    assert.ok(!/data-fix=|\/api\/admin\/fix/.test(adminHtml)); // [해결하기]는 뺐다 (2026-12-14 사용자 결정)
    assert.match(adminHtml, /빨간 칸에서 멈췄어요/);
    assert.match(adminHtml, /BANNER_ADMIN_TOKEN\)가 Vercel 에 아직 없어요/); // 열쇠가 없으면 승인 칸 위에 빨갛게
    assert.match(adminHtml, /\{ t: '관리자 승인', d: [^}]*steps: \[\] \}/);
    assert.match(adminHtml, /repeat\(7,minmax/);
    // 실제 문제는 빨간색: 자동 검사 실패, 승인 뒤 올리기 실패
    assert.match(adminHtml, /if \(checkBad\) states\[4\] = 'fail'/);
    assert.match(adminHtml, /states\[6\] = pubRunning \? 'now' : pubFailed \? 'fail' : 'done'/);
    assert.match(adminHtml, /states\[5\] = 'now'; states\[6\] = ''/);
    assert.doesNotMatch(adminHtml, /사람 손 없이 바로/);
    // 자동 승인은 기본 꺼짐 (2026-12-14 밤 사용자 결정): 변수를 'true' 로 켜야만 웹에 올린다
    const wk = fsx.readFileSync(pathx.join('..', '.github', 'workflows', 'banner-weekly.yml'), 'utf8');
    assert.match(wk, /AUTO_PUBLISH: \$\{\{ vars\.BANNER_AUTO_PUBLISH == 'true' \}\}/);
    assert.match(wk, /if: steps\.auto\.outputs\.ok == 'true' && env\.AUTO_PUBLISH == 'true'/);
    // 없는 배너는 거절, 기다리는 배너는 banner-publish 를 승인으로 깨움
    assert.equal((await call(decide, { method: 'POST', headers: { authorization: 'Bearer adm' }, body: { runId: 5, action: 'approve' } })).status, 409);
    assert.equal((await call(decide, { method: 'POST', headers: { authorization: 'Bearer adm' }, body: { runId: 11, action: 'delete' } })).status, 400);
    const d = await call(decide, { method: 'POST', headers: { authorization: 'Bearer adm' }, body: JSON.stringify({ runId: 11, action: 'approve' }) });
    assert.equal(d.status, 200);
    const disp = sent.find((x) => x.url && x.url.endsWith('/banner-publish.yml/dispatches'));
    assert.deepEqual(disp.body, { ref: 'main', inputs: { run_id: '11', action: 'approve', by: '관리자' } });
    assert.equal(disp.auth, 'Bearer tok');
    // [지금 새로 만들기]: 승인 기다리는 배너가 있으면 막고, 비밀번호 없으면 막는다
    const make = '../../api/admin/make.mjs';
    assert.equal(s.body.banner.data.missing, false);
    assert.equal((await call(make, { method: 'POST', headers: { authorization: 'Bearer adm' } })).status, 409);
    assert.equal((await call(make, { method: 'POST', headers: { authorization: 'Bearer usr' } })).status, 403); // 관리자가 아닌 계정은 막음
    // 로그인 확인용 서버 설정이 없으면 열어 두지 않는다 (503)
    delete process.env.SUPABASE_SECRET_KEY;
    assert.equal((await call(status, { headers: { authorization: 'Bearer adm' } })).status, 503);
    // 방문 기록: 뜻 없는 번호만, 이상한 값·로봇은 안 셈
    sent.length = 0;
    assert.equal((await call(hit, { method: 'POST', headers: { 'user-agent': 'Mozilla' }, body: { vid: 'abc123def456' } })).status, 204);
    assert.deepEqual(sent[0].redis.map((c) => c[0]), ['INCR', 'EXPIRE', 'PFADD', 'EXPIRE']);
    assert.equal((await call(hit, { method: 'POST', headers: { 'user-agent': 'Mozilla' }, body: { vid: '<script>' } })).status, 400);
    sent.length = 0;
    await call(hit, { method: 'POST', headers: { 'user-agent': 'Googlebot' }, body: { vid: 'abc123def456' } });
    assert.equal(sent.length, 0);
  } finally {
    globalThis.fetch = realFetch;
    for (const k of ['SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'BANNER_ADMIN_TOKEN', 'KV_REST_API_URL', 'KV_REST_API_TOKEN']) { if (k in env) process.env[k] = env[k]; else delete process.env[k]; }
  }
});

t('⑤ 트렌드 칸 더보기: 소재·무늬·색으로 찾고, 소재·무늬+색 → 소재·무늬만 → 색만 순서. 웹사이트도 같은 순서', () => {
  const F = (id, store, materials, colors, patterns, extra = {}) => ({ id, store, materials, colors, patterns, uses: [], ...extra });
  const items = [
    F('F-1', '가', ['코듀로이'], ['머스타드'], ['무지']),   // 주제만 (소재)
    F('F-2', '나', ['울'], ['버건디'], ['체크']),           // 색 + 주제 (색, 무늬)
    F('F-3', '가', ['기모'], ['버건디'], ['무지']),         // 색만
    F('F-4', '다', ['린넨'], ['화이트'], ['무지']),         // 안 맞음
    F('F-5', '다', ['면'], ['크림'], ['체크']),             // 주제만 (무늬)
    F('F-6', '나', ['코듀로이'], ['버건디'], ['무지'], { soldOut: true }), // 품절은 빼기
  ];
  const banner = { slot: 'trend', fabricQuery: { materials: ['코듀로이'], colors: ['버건디'], patterns: ['체크'], uses: [] } };
  const rq = relatedQuery(banner);
  assert.deepEqual(rq.colors, ['버건디']);
  assert.deepEqual(rq.patterns, ['체크']);
  assert.deepEqual(relatedQuery({ slot: 'trend', fabricQuery: { patterns: ['체크', '무지', ' 무지 '] } }).patterns, ['체크']); // 무지는 무늬가 아님
  assert.equal(relatedTier(items[1], rq), 0);
  assert.equal(relatedTier(items[0], rq), 1);
  assert.equal(relatedTier(items[2], rq), 4);
  assert.equal(relatedTier(items[3], rq), null);
  const ids = relatedFabrics(items, rq).map((f) => f.id);
  assert.deepEqual(ids, ['F-2', 'F-1', 'F-5', 'F-3']);
  // 다른 칸은 색·무늬를 보지 않는다 (지금처럼 소재·용도만)
  const season = relatedQuery({ slot: 'season', fabricQuery: { materials: ['코듀로이'], colors: ['버건디'], patterns: ['체크'] } });
  assert.deepEqual(season.colors, []);
  assert.deepEqual(relatedFabrics(items, season).map((f) => f.id), ['F-1']);
  // 웹사이트(웹사이트/js/banner-agent.js)도 같은 순서
  const vm = createRequire(import.meta.url)('node:vm');
  const win = {};
  vm.runInNewContext(fsx.readFileSync(pathx.join('..', '웹사이트', 'js', 'banner-agent.js'), 'utf8'), { window: win, location: { href: 'http://x/', search: '' }, URL, URLSearchParams, console, setTimeout, clearTimeout, fetch: () => Promise.reject(new Error('no')) });
  const web = win.BannerAgent.relatedOf({ related: { materials: rq.materials, uses: rq.uses, colors: rq.colors, patterns: rq.patterns } }, items, '2026-12-14');
  const round = Math.floor(daysBetween(CYCLE_ANCHOR, '2026-12-14') / CYCLE_DAYS);
  assert.deepEqual([...web.ids], relatedFabrics(items, rq, { round }).map((f) => f.id));
  assert.match(web.why['F-2'], /버건디 색/);
  assert.match(web.why['F-2'], /체크 무늬/);
});

await tt('⑤ 트렌드 칸: 규칙표 문구로 만들어도 뉴스 트렌드의 색·무늬가 원단 조건에 들어간다', async () => {
  const rules = loadRules();
  const week = '2026-12-14';
  const themes = pickCalendarThemes(week, [], rules);
  const trends = { colors: ['버건디', '네이비', '머스타드'], materials: ['코듀로이', '울', '벨벳'], patterns: ['체크', '헤링본', '도트'], fallback: false };
  const log = console.log; console.log = () => {};
  const drafts = await planBanners({ ai: { name: 'x', json: async () => { throw new Error('quota'); } }, week, themes, trends, searchWord: '누빔', rules, fabrics: readJson('data/demo-fabrics.json').items });
  console.log = log;
  const t5 = drafts.find((d) => d.slot === 'trend');
  assert.deepEqual(t5.fabricQuery.colors.slice(0, 3), ['버건디', '네이비', '머스타드']);
  assert.deepEqual(t5.fabricQuery.patterns, ['체크', '헤링본', '도트']);
  const rel = relatedFabrics(readJson('data/demo-fabrics.json').items, relatedQuery(t5));
  const plainSeason = relatedFabrics(readJson('data/demo-fabrics.json').items, relatedQuery(drafts.find((d) => d.slot === 'season')));
  assert.ok(rel.length > 0);
  assert.notDeepEqual(rel.map((f) => f.id), plainSeason.map((f) => f.id)); // 계절 칸과 같은 목록이 아니다
});

await tt('영어 제목: 정해 둔 표에서만 고르고(판매 말 없음), 크리스마스는 Merry Christmas, 추모일은 없음', async () => {
  const { englishTitle, EN_EVENT, EN_SEASON, EN_SLOT } = await import('./english.mjs');
  const all = [...Object.values(EN_EVENT), ...Object.values(EN_SEASON), ...Object.values(EN_SLOT)].map((e) => `${e.kicker} ${e.title}`).join(' ');
  assert.ok(!/sale|event|limited|free|gift|discount|offer|deal|special|collection|1\+1/i.test(all), all);
  assert.equal(englishTitle('holiday', { eventId: 'christmas' }).title, 'Merry Christmas');
  assert.equal(englishTitle('holiday', { eventId: 'christmas', memorial: true }), null);
  assert.equal(englishTitle('season', {}, { name: '봄' }).title, 'Spring Bloom');
  const { publish } = { publish: (await import('./site.mjs')).bannerData };
  const [b] = publish({ banners: [{ slot: 'holiday', title: 'x', en: { kicker: 'Handmade Holiday', title: 'Merry Christmas' } }] }, '2026-12-14');
  assert.deepEqual(b.en, { kicker: 'Handmade Holiday', title: 'Merry Christmas' });
});

await tt('더보기: ⑥ 맞는 원단이 4개보다 적으면 비슷한 원단으로 채우고, ④ 아기 칸은 거친 원단을 뺀다. 웹사이트도 같다', async () => {
  const { BABY_AVOID } = await import('./plan.mjs');
  const fs3 = [
    F('A1', 'A', { materials: ['누빔'] }), F('B1', 'B', { materials: ['기모'] }), F('C1', 'C', { materials: ['플리스'] }),
    F('A2', 'A', { materials: ['기모'] }), F('B2', 'B', { materials: ['린넨'] }),
  ];
  const sq = relatedQuery({ slot: 'search', fabricQuery: { materials: ['누빔'], fill: ['기모', '플리스'] } });
  assert.deepEqual(relatedFabrics(fs3, sq).map((f) => f.id), ['A1', 'A2', 'B1', 'C1']); // 누빔 1개 + 비슷한 원단
  const many = relatedQuery({ slot: 'search', fabricQuery: { materials: ['누빔', '기모', '플리스'], fill: ['린넨'] } });
  assert.ok(!relatedFabrics(fs3, many).some((f) => f.id === 'B2')); // 4개 이상이면 채우지 않는다
  const fs4 = [F('A1', 'A', { materials: ['거즈'] }), F('B1', 'B', { materials: ['방수천'], name: '방수천 아이보리' }), F('C1', 'C', { materials: ['데님'] })];
  const bq = relatedQuery({ slot: 'baby', fabricQuery: { materials: ['거즈', '방수천', '데님'], avoid: BABY_AVOID } });
  assert.deepEqual(relatedFabrics(fs4, bq).map((f) => f.id), ['A1']);
  const vm = createRequire(import.meta.url)('node:vm');
  const win = {};
  vm.runInNewContext(fsx.readFileSync(pathx.join('..', '웹사이트', 'js', 'banner-agent.js'), 'utf8'), { window: win, location: { href: 'http://x/', search: '' }, URL, URLSearchParams, console, setTimeout, clearTimeout, fetch: () => Promise.reject(new Error('no')) });
  const web = Object.values(win).find((v) => v && v.relatedOf);
  const r1 = web.relatedOf({ related: sq }, fs3, '2026-12-14');
  assert.deepEqual([...r1.ids], relatedFabrics(fs3, sq, { round: Math.floor(daysBetween(CYCLE_ANCHOR, '2026-12-14') / CYCLE_DAYS) }).map((f) => f.id));
  assert.deepEqual([...web.relatedOf({ related: bq }, fs4, '2026-12-14').ids], ['A1']);
});

await tt('뉴스 트렌드: 판매 기사 제목은 빼고 긴 제목은 줄인다', async () => {
  const { newsHeadlines, TITLE_MAX } = await import('./news.mjs');
  const item = (title) => `<item><title>${title}</title><link>https://n.example/${encodeURIComponent(title)}</link><pubDate>${new Date('2026-12-10').toUTCString()}</pubDate></item>`;
  const xml = `<rss><channel>${item('올겨울 버건디 코트 유행')}${item('니트 1+1 특가 기획전')}${item('가'.repeat(120))}</channel></rss>`;
  const got = await newsHeadlines({ queries: ['패션'], fetchFn: async () => ({ ok: true, text: async () => xml }), now: new Date('2026-12-13') });
  assert.deepEqual(got.map((h) => h.title.length <= TITLE_MAX), [true, true]);
  assert.ok(got.some((h) => h.title === '올겨울 버건디 코트 유행'));
  assert.ok(!got.some((h) => /특가/.test(h.title)));
});

await tt('사진 분위기: 규칙표 문구 사진도 원단 무늬가 주인공인 카탈로그 연출, 판촉 말 없음', async () => {
  const { planBanners, CATALOG_LOOK, imageSalesWords } = await import('./plan.mjs');
  const week = '2026-12-14';
  const rules = loadRules();
  const themes = pickCalendarThemes(week, loadHolidays(week).items, rules);
  const log = console.log; console.log = () => {};
  const drafts = await planBanners({ ai: { name: 'x', json: async () => { throw new Error('quota'); } }, week, themes, trends: { colors: [], materials: [], patterns: [], fallback: true }, searchWord: '누빔', rules, fabrics: readJson('data/demo-fabrics.json').items });
  console.log = log;
  for (const d of drafts.filter((x) => !x.memorial)) {
    assert.ok(d.imagePrompt.includes(CATALOG_LOOK), d.slot);
    assert.deepEqual(imageSalesWords(d.imagePrompt), []);
    assert.ok(!/folded fabric, folded fabric/.test(d.imagePrompt), d.imagePrompt);
  }
});

await tt('남은 것 정리(12/13): 트렌드 소재·영어 문구 돌리기·아기 울·칸별 소품·기리는 날·미리보기 영어 제목·트렌드 출처', async () => {
  const { trendMaterials, planBanners, CATALOG_LOOK, withCatalogLook, BABY_AVOID } = await import('./plan.mjs');
  const { englishTitle } = await import('./english.mjs');
  const { newsQueries } = await import('./trend.mjs');
  // 트렌드: 색·무늬가 있으면 계절 칸 소재는 빼고, 없으면 그대로
  assert.deepEqual(trendMaterials(['기모', '코듀로이'], ['기모', '누빔'], ['버건디']), ['코듀로이']);
  assert.deepEqual(trendMaterials(['기모'], ['기모'], [], {}), ['기모']);
  // 영어 제목: 회차마다 돌고, 크리스마스는 그대로
  assert.notEqual(englishTitle('diy', {}, {}, 0).title, englishTitle('diy', {}, {}, 1).title);
  assert.equal(englishTitle('holiday', { eventId: 'christmas' }, {}, 5).title, 'Merry Christmas');
  // 아기 '울'은 소재로만: '겨울 체크' 이름의 면 원단은 남고 울 원단은 빠진다
  const fs5 = [F('A1', 'A', { materials: ['면'], name: '겨울 체크 면' }), F('B1', 'B', { materials: ['울'] })];
  const bq = relatedQuery({ slot: 'baby', fabricQuery: { materials: ['면', '울'], avoid: BABY_AVOID } });
  assert.deepEqual(relatedFabrics(fs5, bq).map((f) => f.id), ['A1']);
  // 카탈로그 연출: 빠졌을 때만 붙이고 두 번 붙이지 않는다
  assert.ok(withCatalogLook('red plaid fabric.').includes(CATALOG_LOOK));
  assert.equal(withCatalogLook(withCatalogLook('red plaid fabric.')), withCatalogLook('red plaid fabric.'));
  // 트렌드 출처에 패션위크·올해의 컬러
  assert.ok(newsQueries({ name: '겨울' }).some((q) => /패션위크/.test(q)));
  assert.ok(newsQueries({ name: '겨울' }).some((q) => /올해의 컬러/.test(q)));
  // 규칙표 문구: 칸마다 소품이 다르고, 기리는 날은 카탈로그 연출을 붙이지 않는다
  const week = '2026-12-14';
  const rules = loadRules();
  const themes = pickCalendarThemes(week, loadHolidays(week).items, rules);
  const log = console.log; console.log = () => {};
  const drafts = await planBanners({ ai: { name: 'x', json: async () => { throw new Error('quota'); } }, week, themes, trends: { colors: [], materials: [], patterns: [], fallback: true }, searchWord: '누빔', rules, fabrics: readJson('data/demo-fabrics.json').items });
  const memTheme = { ...themes.holiday, memorial: true, showMore: false, theme: '현충일' };
  const mem = await planBanners({ ai: { name: 'x', json: async () => { throw new Error('quota'); } }, week, themes: { ...themes, holiday: memTheme }, trends: { colors: [], materials: [], patterns: [], fallback: true }, searchWord: '누빔', rules, fabrics: readJson('data/demo-fabrics.json').items });
  console.log = log;
  assert.equal(drafts.filter((d) => /thread spools, small scissors, measuring tape/.test(d.imagePrompt)).length, 0);
  assert.ok(!mem.find((d) => d.slot === 'holiday').imagePrompt.includes(CATALOG_LOOK));
  assert.equal(mem.find((d) => d.slot === 'holiday').en, null);
  // 트렌드 '더보기' 앞 4개가 계절 칸과 같지 않다
  const items = readJson('data/demo-fabrics.json').items;
  const front = (slot) => relatedFabrics(items, relatedQuery(drafts.find((d) => d.slot === slot))).slice(0, 4).map((f) => f.id).join();
  assert.notEqual(front('trend'), front('season'));
});

await tt('트렌드 근거 칸: 트렌드 배너에만 어디서 봤는지·본 내용·출처를 싣고, 빈 낱말과 링크 아닌 출처는 뺀다', async () => {
  const { runwayFor, withRunway } = await import('./trend.mjs');
  const { bannerData, trendBasis } = await import('./site.mjs');
  const rw = runwayFor('2026-12-14');
  assert.match(rw.seen, /블랙/); // 사람이 컬렉션을 보고 적은 글
  const down = withRunway({ fallback: true, searchError: 'quota' }, rw);
  const b1 = trendBasis(down);
  assert.equal(b1.via, 'runway');
  assert.match(b1.runway, /서울패션위크/);
  assert.match(b1.runwaySeen, /블랙/);
  assert.ok(b1.sources.some((x) => /seoulfashionweek/.test(x.url)));
  const news = { colors: ['골드'], materials: ['레더'], patterns: ['', '헤링본'], summary: '기사', sources: [{ title: '기사 하나', url: 'https://news.example/a' }, { title: '주소 없음', url: '' }], fallback: false, via: 'news' };
  const b2 = trendBasis(news);
  assert.deepEqual(b2.words.patterns, ['헤링본']); // 빈 낱말은 뺀다
  assert.equal(b2.sources.length, 1);
  assert.equal(b2.runway, null);
  assert.equal(trendBasis({ ...news, fallback: true }).via, 'season');
  const out = bannerData({ trends: news, banners: [{ slot: 'trend', title: 't' }, { slot: 'season', title: 's' }] }, '2026-12-14');
  assert.equal(out[0].basis.via, 'news');
  assert.equal(out[1].basis.via, 'season-table'); // 다른 칸도 근거가 있다 (아래 시험)
  assert.equal(bannerData({ banners: [{ slot: 'trend', title: 't' }] }, '2026-12-14')[0].basis, null); // 트렌드 자료가 없던 옛 회차
});

await tt('행사 색: 크리스마스는 행사표의 색(레드·그린…)을 주제·AI 설명·더보기 조건에 싣고, AI 가 적은 색은 쓰지 않는다', async () => {
  const cal = await import('./calendar.mjs');
  const { relatedQuery, relatedFabrics } = await import('./recommend.mjs');
  const rules = cal.loadRules();
  const t = cal.pickEventTheme('2026-12-14', cal.loadHolidays('2026-12-14').items, rules);
  assert.equal(t.theme, '크리스마스·연말');
  assert.deepEqual(t.colors.slice(0, 2), ['레드', '그린']);
  assert.deepEqual(rules.events.events.find((e) => e.id === 'halloween').colors, ['오렌지', '블랙', '퍼플']); // 할로윈 색 (2026-12-15 사용자)
  // 다른 행사·시즌 행사·학교 행사도 ① 칸 주제에 행사 색이 실린다 (2026-12-15 사용자: "행사에 맞는 색깔도")
  const colorsOn = (w) => cal.pickEventTheme(w, cal.loadHolidays(w).items, rules);
  for (const [w, theme, first] of [['2027-01-25', '설날', '레드'], ['2027-02-15', '입학 준비', '네이비'], ['2027-03-20', '봄맞이 집 꾸미기', '아이보리'],
    ['2027-06-20', '장마', '옐로'], ['2027-09-01', '추석', '와인'], ['2027-12-28', '졸업', '화이트']]) {
    const x = colorsOn(w);
    assert.equal(x.theme, theme, w);
    assert.equal(x.colors[0], first, w);
  }
  // 행사 색은 원단 500개에 실제로 있는 색 이름만 (웹사이트는 색 이름이 같아야 맞춘다)
  const webColors = new Set(JSON.parse(fsx.readFileSync(new URL('../../웹사이트/data/catalog.json', import.meta.url), 'utf8')).fabrics.flatMap((f) => f.colors ?? []));
  for (const ev of [...rules.events.events, ...rules.events.seasonEvents, ...rules.school.events]) for (const col of ev.colors ?? []) assert.ok(webColors.has(col), `${ev.name} 색 '${col}'이 원단 500개에 없음`);
  const plan = fsx.readFileSync(new URL('./plan.mjs', import.meta.url), 'utf8');
  assert.match(plan, /info\.행사색 = \{ colors: t\.colors/); // AI 에게 문구·사진을 이 색 위주로
  assert.match(plan, /slot === 'holiday' \? \{ colors: slotThemes\.holiday\.colors \?\? \[\] \}/); // 색은 행사표 그대로
  const q = relatedQuery({ slot: 'holiday', fabricQuery: { materials: ['플란넬'], colors: ['레드', '그린'] } });
  assert.deepEqual(q.colors, ['레드', '그린']);
  assert.deepEqual(relatedQuery({ slot: 'season', fabricQuery: { materials: ['기모'], colors: ['레드'] } }).colors, []); // 다른 칸은 색 조건 없음
  // 같은 플란넬이면 레드가 앞에, 색만 맞는 원단(레드 면)은 넣지 않는다
  const fs3 = [
    { id: 'P1', name: '플란넬 (베이지)', materials: ['플란넬'], colors: ['베이지'], patterns: [], uses: [] },
    { id: 'P2', name: '플란넬 (레드)', materials: ['플란넬'], colors: ['레드'], patterns: [], uses: [] },
    { id: 'C1', name: '면 (레드)', materials: ['면'], colors: ['레드'], patterns: [], uses: [] },
  ];
  assert.deepEqual(relatedFabrics(fs3, q).map((f) => f.id), ['P2', 'P1']);
});

await tt('근거 다시 맞추기: 근거 없이 올라간 12-14 회차 배너 7장에 규칙표·자료로 근거를 채우고, 트렌드는 출처 없는 단어를 따로 적는다', async () => {
  const { backfillBasis, trendBackfill, recentFromHistory } = await import('./backfill_basis.mjs');
  const rel = (materials, extra = {}) => ({ materials, uses: [], colors: [], patterns: [], avoid: [], fill: [], newOnly: false, ...extra });
  // 2026-12-14 03:36 에 올라간 실제 회차와 같은 모양 (basis 없음)
  const current = {
    week: '2026-12-14', searchWord: '기모', updatedAt: '2026-12-14T03:36:30.839Z',
    banners: [
      { slot: 'holiday', label: '행사·기념일', title: '설레는 크리스마스', related: rel(['체크 기모', '플란넬', '펠트']) },
      { slot: 'season', label: '계절 원단', title: '포근한 겨울 텍스처', related: rel(['누빔', '뽀글이', '플리스']) },
      { slot: 'diy', label: 'DIY 추천', title: '포근 방한 소품 만들기', related: rel(['플리스', '극세사', '기모'], { uses: ['넥워머', '핫팩 파우치', '워머'] }) },
      { slot: 'baby', label: '아기 엄마', title: '아가의 첫 겨울 안식처', related: rel(['극세사', '누빔', '기모']) },
      { slot: 'trend', label: '패션 트렌드', title: '멋스러운 울 코트 룩', related: rel(['울', '기모'], { colors: ['네이비', '차콜', '블랙', '레드', '브라운', '그린'], patterns: ['플라워', '체크'] }) },
      { slot: 'search', label: '손님이 많이 찾는 원단', title: '기모 원단', related: rel(['기모']) },
      { slot: 'new', label: '새로 들어온 원단', title: '머스타드 코듀로이 입고', related: rel(['코듀로이', '울 혼방'], { newOnly: true }) },
    ],
  };
  const history = [{ week: '2026-12-14', searchWord: '기모' }, { week: '2026-12-11', searchWord: '누빔' }];
  assert.deepEqual(recentFromHistory(history, '2026-12-14'), ['누빔']); // 바로 전 회차(3일 전) 단어
  const r = backfillBasis(current, { history });
  assert.equal(r.week, '2026-12-14');
  assert.equal(r.updatedAt, '2026-12-14T03:36:30.839Z'); // 웹사이트는 같은 시각에 만든 배너에만 쓴다
  assert.deepEqual(r.missing, []);
  assert.deepEqual(Object.keys(r.banners), ['holiday', 'season', 'diy', 'baby', 'trend', 'search', 'new']);
  assert.ok(Object.values(r.banners).every((x) => x.backfilled === true)); // 다시 맞춘 근거라고 밝히게
  const { holiday: h, diy: d, trend: t, search: q, new: n } = r.banners;
  assert.equal(h.date, '2026-12-25'); // 배너 원단이 행사표와 맞아서 날짜까지
  assert.ok(h.words.colors.includes('레드')); // 색을 넣기 전 회차에도 행사표의 행사 색을 근거로
  assert.equal(h.daysLeft, 11);
  assert.equal(d.project, '포근한 넥워머·핫팩 파우치'); // 용도에 넥워머가 있어 만들기 목록과 맞음
  assert.equal(q.word, '기모');
  assert.equal(q.rank, 2); // 1위가 아니라 2위
  assert.deepEqual(q.skipped, [{ word: '누빔', why: 'recent' }]); // 1위 누빔은 지난 회차에 써서 건너뜀
  assert.equal(q.demo, true);
  assert.equal(n.count, 6);
  assert.equal(n.demo, true);
  assert.ok(t.fromRunway.includes('울') && t.fromRunway.includes('네이비') && t.fromRunway.includes('체크'));
  assert.deepEqual(t.fromSeason, ['기모']); // 서울패션위크 단어표엔 없고 겨울 계절표에 있음
  assert.deepEqual(t.unsourced, ['차콜']); // 어디에도 없어 출처를 댈 수 없는 단어는 따로
  assert.ok(t.sources.length && t.sources.every((x) => /^https:\/\//.test(x.url)));
  // 배너에 이미 근거가 있으면 건드리지 않는다
  const withBasis = { ...current, banners: current.banners.map((b) => (b.slot === 'season' ? { ...b, basis: { via: 'season-table' } } : b)) };
  assert.ok(!('season' in backfillBasis(withBasis, { history }).banners));
  // 행사표와 원단이 다른 배너는 날짜를 붙이지 않는다
  const odd = { ...current, banners: [{ slot: 'holiday', label: '행사·기념일', title: '봄 소풍', related: rel(['린넨']) }] };
  assert.equal(backfillBasis(odd, { history }).banners.holiday.date, null);
  // 서울패션위크 단어표가 없는 철이면 트렌드는 계절표·출처 없음으로만
  const t2 = trendBackfill(current.banners[4], '2026-12-14', { runway: null, season: { name: '겨울', materials: ['기모', '울'], colors: [], patterns: [] } });
  assert.equal(t2.via, 'season');
  assert.equal(t2.runway, null);
  assert.deepEqual(t2.fromRunway, []);
  assert.ok(t2.unsourced.includes('차콜') && t2.unsourced.includes('플라워'));
});

await tt('칸마다 근거 칸: 행사는 달력·행사표, 계절·아기는 계절표, DIY는 만들기 목록, 검색은 검색 숫자(시연이면 밝힘), 새 원단은 입고일', async () => {
  const { bannerData, slotBasis } = await import('./site.mjs');
  const week = '2026-12-14';
  const plan = {
    searchWord: '누빔', searchFrom: 'search',
    banners: [
      { slot: 'holiday', theme: '크리스마스·연말', title: 'h' },
      { slot: 'season', theme: '겨울 원단', title: 's' },
      { slot: 'diy', theme: '포근한 넥워머·핫팩 파우치', title: 'd' },
      { slot: 'baby', theme: '겨울 아기 원단', title: 'b' },
      { slot: 'search', theme: '누빔', title: 'q' },
      { slot: 'new', label: '새로 들어온 원단', newIds: ['F-0021', 'F-0056'], title: 'n' },
      { slot: 'holiday', theme: '현충일', memorial: true, title: 'm' },
    ],
  };
  const [h, s, d, baby, q, n, m] = bannerData(plan, week, { fabrics: readJson('data/demo-fabrics.json') }).map((x) => x.basis);
  assert.equal(h.via, 'calendar');
  assert.equal(h.event, '크리스마스·연말');
  assert.equal(h.date, '2026-12-25');
  assert.equal(h.daysLeft, 11);
  assert.deepEqual(h.words.materials, ['체크 기모', '펠트', '플란넬']); // 행사표에 적어 둔 원단
  assert.ok(h.words.colors.includes('레드') && h.words.colors.includes('그린')); // 행사 색 (2026-12-14 사용자: 크리스마스는 색도)
  assert.ok(h.sources.every((x) => /^https:\/\//.test(x.url)));
  assert.equal(s.season, '겨울');
  assert.ok(s.words.materials.includes('기모') && s.months.includes(12));
  assert.equal(d.project, '포근한 넥워머·핫팩 파우치');
  assert.ok(d.choices.includes('포근한 넥워머·핫팩 파우치') && d.choices.length >= 2); // 돌아가며 고르는 목록
  assert.ok(baby.words.materials.length >= 1);
  assert.equal(q.via, 'search');
  assert.equal(q.word, '누빔');
  assert.equal(q.counts.at(-1), 95); // 이번 회차 주의 검색 수
  assert.equal(q.top[0].word, '누빔');
  assert.equal(q.demo, true); // 시연용 가상 숫자라고 밝히게
  assert.equal(n.via, 'new-arrivals');
  assert.equal(n.count, 2);
  assert.ok(n.words.materials.includes('코듀로이'));
  assert.equal(m, null); // 기리는 날은 '더보기'가 없으니 근거 칸도 없다
  // 배너를 만든 때와 규칙이 달라 맞춰 볼 수 없으면 날짜·원단은 비운다
  const other = slotBasis({ slot: 'holiday', theme: '없는 행사' }, plan, week);
  assert.equal(other.event, '없는 행사');
  assert.equal(other.date, null);
  // 검색 자료가 없거나 오래돼 계절 소재로 고른 회차
  assert.equal(slotBasis({ slot: 'search', theme: '기모' }, { searchWord: '기모', searchFrom: 'season' }, week).via, 'season');
});

await tt('트렌드 근거: 서울패션위크(사람이 본 단어)·올해의 컬러를 더하고, 검색·뉴스가 막히면 계절 기본값 대신 서울패션위크', async () => {
  const { runwayFor, withRunway, summarizeTrends } = await import('./trend.mjs');
  const { trendsInStock } = await import('./plan.mjs');
  const rw = runwayFor('2026-12-14');
  assert.ok(rw && rw.colors.includes('레드') && rw.materials.includes('누빔'));
  assert.ok(!rw.colors.includes('민트')); // 올해의 컬러(아쿠아)는 3월부터
  assert.ok(runwayFor('2027-03-02').colors.includes('민트'));
  assert.equal(runwayFor('2027-04-01', { seasons: [{ validFrom: '2027-03-01', validTo: '2027-08-31', colors: [], materials: [], patterns: [] }] }), null); // 빈 시즌은 안 씀
  assert.equal(runwayFor('2027-10-01', { seasons: [{ validFrom: '2026-09-01', validTo: '2027-02-28', colors: ['레드'], materials: [], patterns: [] }] }), null); // 1년 지난 자료는 안 씀
  const merged = withRunway({ colors: ['퍼플'], materials: ['벨벳'], patterns: ['아가일'], summary: 's', sources: [{ title: 'a', url: 'u' }], fallback: false }, rw);
  assert.ok(merged.colors.includes('퍼플') && merged.colors.includes('레드'));
  assert.ok(merged.sources.some((x) => /seoulfashionweek/.test(x.url)));
  const season = { name: '겨울', colors: ['그린'], materials: ['기모'], patterns: ['체크'] };
  const down = await summarizeTrends({ week: '2026-12-14', season, ai: { search: async () => { throw new Error('quota'); } }, fetchFn: async () => { throw new Error('net'); } });
  assert.equal(down.via, 'runway');
  assert.equal(down.fallback, false);
  // 시장에 없는 단어(퍼플·벨벳·아가일)는 빠지고 있는 것만 남는다
  const items = readJson('data/demo-fabrics.json').items;
  const inStock = trendsInStock(merged, items, '2026-12-14');
  assert.ok(!inStock.colors.includes('퍼플') && inStock.colors.includes('레드'));
  assert.ok(!inStock.materials.includes('벨벳') && inStock.materials.includes('누빔'));
});

await tt('트렌드에 계절 기본값을 넣지 않는다: 빈 칸은 서울패션위크·시장 입고, 다 막혀도 시장 입고', async () => {
  const { summarizeTrends, marketTrend } = await import('./trend.mjs');
  const items = readJson('data/demo-fabrics.json').items;
  const season = { name: '겨울', colors: ['계절색'], materials: ['계절소재'], patterns: ['계절무늬'], thickness: '두꺼움' };
  const mk = marketTrend('2026-12-14', items);
  assert.ok(mk && mk.colors.length && mk.materials.length);
  const blocked = { search: async () => { throw new Error('quota'); }, json: async () => { throw new Error('quota'); } };
  // 서울패션위크 자료가 없는 시즌 + 검색·뉴스 다 막힘 → 시장 입고
  const t = await summarizeTrends({ runway: null, week: '2026-12-14', season, ai: blocked, fetchFn: async () => { throw new Error('net'); }, fabrics: items });
  assert.equal(t.via, 'market');
  assert.equal(t.fallback, false);
  assert.ok(![...t.colors, ...t.materials, ...t.patterns].some((w) => /^계절/.test(w)));
  // 규칙표 배너까지: 트렌드 칸 원단 조건에 계절 기본값이 없다
  const { planBanners } = await import('./plan.mjs');
  const rules = loadRules();
  const themes = pickCalendarThemes('2026-12-14', loadHolidays('2026-12-14').items, rules);
  const log = console.log; console.log = () => {};
  const d = await planBanners({ ai: { name: 'x', json: async () => { throw new Error('q'); } }, week: '2026-12-14', themes, trends: { colors: [], materials: [], patterns: [], fallback: true, sources: [] }, searchWord: '누빔', rules, fabrics: items });
  console.log = log;
  const tr = d.find((x) => x.slot === 'trend');
  assert.equal(tr.eyebrow, '요즘 시장에 많이 들어온');
  assert.deepEqual(tr.fabricQuery.colors.slice(0, mk.colors.length), mk.colors);
});

await tt('트렌드 문구: 20자를 넘으면 말이 잘리지 않게 줄인다', async () => {
  const { trendLine } = await import('./plan.mjs');
  assert.equal(trendLine(['블루', '머스타드'], ['스트라이프']), '블루 색·스트라이프 무늬 원단으로');
  assert.equal(trendLine(['레드', '네이비'], ['체크']), '레드·네이비 색·체크 무늬 원단으로');
  for (const t of [trendLine(['버건디', '머스타드'], ['페이즐리']), trendLine([], []), trendLine(['아이보리'], [])]) assert.ok(t.length <= 20 && t.endsWith('원단으로'), t);
});

await tt('꼼꼼 점검(12/13): 사진 주문 길이, 영어 제목이 한글 뜻과 맞음', async () => {
  const { fitPrompt, widePrompt } = await import('./image.mjs');
  const long = Array.from({ length: 400 }, (_, i) => `item ${i}`).join(', ');
  assert.ok(widePrompt(long).length <= 1900);
  assert.equal(fitPrompt('short prompt.'), 'short prompt.');
  const { englishTitle } = await import('./english.mjs');
  assert.equal(englishTitle('new', { stale: true }).title, 'Recent Arrivals');
  assert.equal(englishTitle('search', { fromSeason: true }).title, 'Made for the Season');
});

await tt('더보기 맞추기 방향: 구체적인 조건(보자기용 면)은 넓은 원단(면) 전부와 맞지 않고, 넓은 조건(면)은 면 20수와 맞는다. 웹사이트도 같다', async () => {
  const { covers } = await import('./recommend.mjs');
  assert.ok(covers('면', '면 20수'));
  assert.ok(!covers('보자기용 면', '면'));
  const fs6 = [F('A1', 'A', { materials: ['면'] }), F('B1', 'B', { materials: ['보자기용 면'] }), F('C1', 'C', { materials: ['면 20수'] })];
  const q = relatedQuery({ slot: 'holiday', fabricQuery: { materials: ['보자기용 면'] } });
  assert.deepEqual(relatedFabrics(fs6, q).map((f) => f.id), ['B1']);
  const vm = createRequire(import.meta.url)('node:vm');
  const win = {};
  vm.runInNewContext(fsx.readFileSync(pathx.join('..', '웹사이트', 'js', 'banner-agent.js'), 'utf8'), { window: win, location: { href: 'http://x/', search: '' }, URL, URLSearchParams, console, setTimeout, clearTimeout, fetch: () => Promise.reject(new Error('no')) });
  assert.deepEqual([...win.BannerAgent.relatedOf({ related: q }, fs6, '2026-12-14').ids], ['B1']);
});

await tt('트렌드 AI 답: 근거 없는 칸은 비워도 한 번에 통과하고(빈 칸은 시장 입고로), 셋 다 비우면 다시 묻는다', async () => {
  const { summarizeTrends, checkTrendWords } = await import('./trend.mjs');
  const items = readJson('data/demo-fabrics.json').items;
  const season = { name: '겨울', colors: ['계절색'], materials: ['계절소재'], patterns: ['계절무늬'] };
  let calls = 0;
  const ai = { search: async () => ({ text: '런웨이에 버건디와 네이비, 체크가 많았다', sources: [{ title: 's', url: 'https://x' }] }),
    json: async () => { calls++; return JSON.stringify({ colors: ['버건디', '네이비'], materials: [], patterns: ['체크'], summary: '버건디·네이비 체크' }); } };
  const t = await summarizeTrends({ runway: null, week: '2026-12-14', season, ai, fabrics: items });
  assert.equal(calls, 1); // 다시 묻지 않음 (제미나이 사용량 아낌)
  assert.equal(t.via, 'search');
  assert.deepEqual(t.colors, ['버건디', '네이비']);
  assert.ok(t.materials.length > 0 && !t.materials.includes('계절소재')); // 빈 소재는 시장 입고로
  assert.deepEqual(checkTrendWords({ colors: [], materials: [], patterns: [] }).length, 1);
  assert.deepEqual(checkTrendWords({ colors: ['a', 'b', 'c', 'd'], materials: [''], patterns: [] }).length, 2);
});

await tt('더보기 조건의 빈 글자는 무시한다 (전부 나오거나 전부 빠지지 않게), 웹사이트도 같다', async () => {
  const fs7 = [F('A1', 'A', { materials: ['누빔'] }), F('B1', 'B', { materials: ['린넨'] }), F('C1', 'C', { materials: ['면'] })];
  const q = relatedQuery({ slot: 'season', fabricQuery: { materials: ['누빔', '', '  '], uses: [''], avoid: [''], fill: [''] } });
  assert.deepEqual(q.materials, ['누빔']);
  assert.deepEqual(q.avoid, []);
  assert.deepEqual(relatedFabrics(fs7, q).map((f) => f.id), ['A1']);
  const vm = createRequire(import.meta.url)('node:vm');
  const win = {};
  vm.runInNewContext(fsx.readFileSync(pathx.join('..', '웹사이트', 'js', 'banner-agent.js'), 'utf8'), { window: win, location: { href: 'http://x/', search: '' }, URL, URLSearchParams, console, setTimeout, clearTimeout, fetch: () => Promise.reject(new Error('no')) });
  assert.deepEqual([...win.BannerAgent.relatedOf({ related: { materials: ['누빔', ''], uses: [''], avoid: [''] } }, fs7, '2026-12-14').ids], ['A1']);
});

await tt('더보기: 가장 잘 맞는 30개까지, 맞은 조건이 많은 원단이 앞 (2026-12-13 밤), 웹사이트도 같다', async () => {
  const R = await import('./recommend.mjs');
  assert.equal(R.MAX_RELATED, 30);
  // 색만 맞는 원단 40개 + 무늬·색 둘 다 맞는 원단 1개 → 둘 다 맞는 원단이 맨 앞, 전체 30개
  const many = Array.from({ length: 40 }, (_, i) => F(`C${String(i).padStart(2, '0')}`, `S${i % 7}`, { materials: ['면'], colors: ['레드'] }));
  const best = F('Z1', 'S9', { materials: ['면'], colors: ['레드'], patterns: ['체크'], uses: ['쿠션'] });
  const q = R.relatedQuery({ slot: 'trend', fabricQuery: { colors: ['레드'], patterns: ['체크'], uses: ['쿠션'] } });
  const got = R.relatedFabrics([...many, best], q).map((f) => f.id);
  assert.equal(got.length, 30);
  assert.equal(got[0], 'Z1');
  const vm = createRequire(import.meta.url)('node:vm');
  const win = {};
  vm.runInNewContext(fsx.readFileSync(pathx.join('..', '웹사이트', 'js', 'banner-agent.js'), 'utf8'), { window: win, location: { href: 'http://x/', search: '' }, URL, URLSearchParams, console, setTimeout, clearTimeout, fetch: () => Promise.reject(new Error('no')) });
  assert.deepEqual([...win.BannerAgent.relatedOf({ related: q }, [...many, best], '2026-12-14').ids], got);
});

await tt('실제 원단표로 33회차 모든 칸: 에이전트와 웹사이트 더보기가 똑같다, 30개를 넘지 않는다', async () => {
  const R = await import('./recommend.mjs'); const P = await import('./plan.mjs'); const T = await import('./trend.mjs'); const S = await import('./search_rank.mjs');
  const C = await import('./calendar.mjs'); const L = await import('./lib.mjs');
  const items = L.readJson('data/demo-fabrics.json').items; const rules = C.loadRules();
  const vm = createRequire(import.meta.url)('node:vm');
  const win = {};
  vm.runInNewContext(fsx.readFileSync(pathx.join('..', '웹사이트', 'js', 'banner-agent.js'), 'utf8'), { window: win, location: { href: 'http://x/', search: '' }, URL, URLSearchParams, console, setTimeout, clearTimeout, fetch: () => Promise.reject(new Error('no')) });
  const blocked = { search: async () => { throw new Error('q'); }, json: async () => { throw new Error('q'); } };
  const weeks = Array.from({ length: 30 }, (_, i) => L.addDays(L.CYCLE_ANCHOR, i * L.CYCLE_DAYS)).concat(['2027-04-06', '2027-07-11', '2027-10-09']);
  const log = console.log;
  let checked = 0;
  for (const week of weeks) {
    console.log = () => {};
    const season = C.seasonFor(week, rules.season);
    let hol = []; try { hol = C.loadHolidays(week).items; } catch { hol = []; }
    const themes = C.pickCalendarThemes(week, hol, rules);
    const trends = await T.summarizeTrends({ week, season, ai: blocked, fetchFn: async () => { throw new Error('net'); }, fabrics: items });
    const sw = S.searchWordInfo(week);
    const d = await P.planBanners({ ai: { name: 'x', json: blocked.json }, week, themes, trends, searchWord: sw.word, searchFrom: sw.from, rules, fabrics: items });
    console.log = log;
    const round = Math.floor(L.daysBetween(L.CYCLE_ANCHOR, week) / L.CYCLE_DAYS);
    for (const b of d.filter((x) => x.showMore)) {
      const rq = R.relatedQuery(b);
      const agent = R.relatedFabrics(items, rq, { round, newIds: b.newIds ?? [] }).map((f) => f.id);
      const web = [...win.BannerAgent.relatedOf({ related: rq, relatedIds: b.newIds ?? [] }, items, week).ids];
      assert.deepEqual(web, agent, `${week} ${b.slot}`);
      assert.ok(agent.length <= 30, `${week} ${b.slot} ${agent.length}개`);
      assert.ok(!/준비 준비/.test([b.eyebrow, b.title, ...(b.desc || [])].join(' ')), `${week} ${b.slot} ${b.title}`);
      checked++;
    }
  }
  assert.ok(checked > 200);
});

await tt('트렌드 사진: 문구와 같은 색·무늬, 계절 칸 소재는 빼기 · 행사 이름이 "준비"로 끝나면 한 번만', async () => {
  const P = await import('./plan.mjs');
  assert.equal(P.trendLook(['레드', '네이비', '그린'], ['플라워', '체크']), 'folded red and navy floral fashion fabrics');
  assert.equal(P.trendLook([], []), 'folded fashion fabrics in calm colors');
  const season = { materials: ['기모', '플리스', '누빔', '뽀글이'] };
  assert.deepEqual(P.trendPhotoFabrics(['누빔', '뽀글이', '새틴'], season, { colors: ['레드'] }), ['뽀글이', '새틴']);
  assert.deepEqual(P.trendPhotoFabrics(['누빔'], season, { colors: ['레드'] }), ['누빔']); // 다 빠지면 그대로
  const b = P.ruleBanner('holiday', { theme: '입학 준비', fabrics: ['옥스포드', '캔버스'] }, { name: '봄', materials: ['린넨'] });
  assert.equal(b.title, '입학 준비');
});

await tt('더보기: 넓은 소재(면)가 많아도 문구에 적힌 다른 소재(린넨·펠트)가 빠지지 않고 앞쪽에 나온다', async () => {
  const R = await import('./recommend.mjs');
  const cotton = Array.from({ length: 40 }, (_, i) => F(`M${String(i).padStart(2, '0')}`, `S${i % 9}`, { materials: ['면'] }));
  const linen = [F('L1', 'S1', { materials: ['린넨'] }), F('L2', 'S2', { materials: ['린넨'] })];
  const ribbon = [F('R1', 'S3', { materials: ['리본'] })];
  const q = R.relatedQuery({ slot: 'holiday', fabricQuery: { materials: ['면', '린넨', '리본'] } });
  const got = R.relatedFabrics([...cotton, ...linen, ...ribbon], q).map((f) => f.id);
  assert.equal(got.length, 30);
  assert.deepEqual(got.slice(0, 3).map((id) => id[0]), ['M', 'L', 'R']); // 면·린넨·리본 번갈아
  assert.ok(['L1', 'L2', 'R1'].every((id) => got.includes(id)));
  const felt = R.relatedFabrics([...cotton, F('P1', 'S5', { materials: ['펠트'] })], R.relatedQuery({ slot: 'holiday', fabricQuery: { materials: ['펠트', '면'] } })).map((f) => f.id);
  assert.equal(felt[0], 'P1'); // 문구 첫 소재가 맨 앞
  const vm = createRequire(import.meta.url)('node:vm');
  const win = {};
  vm.runInNewContext(fsx.readFileSync(pathx.join('..', '웹사이트', 'js', 'banner-agent.js'), 'utf8'), { window: win, location: { href: 'http://x/', search: '' }, URL, URLSearchParams, console, setTimeout, clearTimeout, fetch: () => Promise.reject(new Error('no')) });
  assert.deepEqual([...win.BannerAgent.relatedOf({ related: q }, [...cotton, ...linen, ...ribbon], '2026-12-14').ids], R.relatedFabrics([...cotton, ...linen, ...ribbon], q, { round: 0 }).map((f) => f.id));
});

await tt('상품 분석·음성 인식: 상인으로 로그인하지 않으면 AI 를 부르지 않는다 (2026-12-15 점검)', async () => {
  const realFetch = globalThis.fetch;
  const env = { ...process.env };
  const asked = [];
  try {
    Object.assign(process.env, { SUPABASE_URL: 'https://sb.test', SUPABASE_SECRET_KEY: 'sk', GEMINI_API_KEY: 'g', DEEPGRAM_API_KEY: 'd' });
    let down = false;
    globalThis.fetch = async (url, init = {}) => {
      url = String(url);
      const json = (o, status = 200) => new Response(JSON.stringify(o), { status });
      if (url === 'https://sb.test/auth/v1/user') { if (down) return json({}, 500); const tk = String(init.headers.Authorization).replace('Bearer ', ''); return ['mer', 'cus', 'adm'].includes(tk) ? json({ id: tk }) : json({}, 401); }
      if (url.startsWith('https://sb.test/rest/v1/profiles')) return json([{ role: url.includes('eq.mer') ? 'merchant' : url.includes('eq.adm') ? 'admin' : 'customer', store_id: null }]);
      asked.push(url);
      return url.includes('deepgram') ? json({ results: { channels: [{ alternatives: [{ transcript: '폭은 백십' }] }] } }) : json({ candidates: [{ content: { parts: [{ text: '{"v":{}}' }] } }] });
    };
    const call = async (name, body, token) => { const out = { status: 200 }; await (await import(`../../api/${name}.mjs`)).default({ method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body }, { status(c) { out.status = c; return this; }, json(o) { out.body = o; } }); return out; };
    for (const [name, body] of [['analyze', { said: '면 100%' }], ['transcribe', { audio: 'AAAA', mime: 'audio/webm' }]]) {
      assert.equal((await call(name, body)).status, 401);
      assert.equal((await call(name, body, 'dead')).status, 401);
      assert.equal((await call(name, body, 'cus')).status, 403);
      down = true; assert.equal((await call(name, body, 'mer')).status, 503); down = false; // 확인하지 못하면 통과시키지 않는다
      assert.equal(asked.length, 0, name);
      assert.equal((await call(name, body, 'mer')).status, 200);
      assert.equal((await call(name, body, 'adm')).status, 200);
      assert.equal(asked.length, 2); asked.length = 0;
    }
  } finally {
    globalThis.fetch = realFetch;
    for (const k of ['SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'GEMINI_API_KEY', 'DEEPGRAM_API_KEY']) { if (k in env) process.env[k] = env[k]; else delete process.env[k]; }
  }
});

await tt('예약 깨우기(Vercel 예약 → api/cron/wake): auto=true 로 깨우고, 예약이 아닌 부름은 막는다. 깃허브는 매시간 두 번 예약', async () => {
  const realFetch = globalThis.fetch;
  const env = { ...process.env };
  const calls = [];
  try {
    process.env.BANNER_ADMIN_TOKEN = 'tok'; delete process.env.CRON_SECRET;
    globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init }); return new Response(null, { status: 204 }); };
    const at = new Date('2026-12-15T21:50:00Z'); // 예약 시각(한국 시간 아침 6시 40분) 조금 뒤
    const call = async (headers, now = at) => { const out = { status: 200 }; await (await import('../../api/cron/wake.mjs')).default({ method: 'GET', headers }, { status(c) { out.status = c; return this; }, json(o) { out.body = o; } }, now); return out; };
    assert.equal((await call({ 'user-agent': 'Mozilla' })).status, 401);
    assert.equal(calls.length, 0);
    assert.equal((await call({ 'user-agent': 'vercel-cron/1.0' }, new Date('2026-12-15T05:00:00Z'))).status, 401); // 이름표는 흉내 낼 수 있어서 예약 시각 밖에는 막는다 (2026-12-15 점검)
    assert.equal(calls.length, 0);
    assert.equal((await call({ 'user-agent': 'vercel-cron/1.0' })).status, 200);
    assert.equal(calls[0].url, 'https://api.github.com/repos/LLM-Academy/llm-02-p2-team03/actions/workflows/banner-weekly.yml/dispatches');
    assert.deepEqual(JSON.parse(calls[0].init.body), { ref: 'main', inputs: { auto: 'true' } });
    process.env.CRON_SECRET = 's3';
    assert.equal((await call({ 'user-agent': 'vercel-cron/1.0' })).status, 401); // 비밀값이 있으면 그것만
    assert.equal((await call({ authorization: 'Bearer s3' })).status, 200);
    const v = JSON.parse(fsx.readFileSync(pathx.join('..', 'vercel.json'), 'utf8'));
    assert.deepEqual(v.crons.map((c) => c.path), ['/api/cron/wake']);
  } finally {
    globalThis.fetch = realFetch;
    for (const k of ['BANNER_ADMIN_TOKEN', 'CRON_SECRET']) { if (k in env) process.env[k] = env[k]; else delete process.env[k]; }
  }
  assert.ok(!fsx.existsSync(pathx.join('..', '.github', 'workflows', 'banner-wake-deploy.yml')), '깃허브 비밀 칸이 필요한 Cloudflare 깨우기는 없앰');
  // 깃허브 쪽: auto=true 도 '오늘 거절한 회차' 확인을 거친다
  const yml = fsx.readFileSync(pathx.join('..', '.github', 'workflows', 'banner-weekly.yml'), 'utf8');
  assert.match(yml, /\r?\n      auto:\r?\n/);
  assert.match(yml, /if: github\.event_name == 'schedule' \|\| inputs\.auto == 'true'/);
  assert.ok(!/environment:|banner-approval/.test(yml.replace(/^#.*$/gm, '')), '깃허브 승인 환경을 쓰지 않음 (관리자 페이지로)');
  assert.match(yml, /name: banner-site-\$\{\{ steps\.preview\.outputs\.week \}\}/);
  assert.match(yml, /cron: '17,47 /); // 매시간 두 번 (한 번 빠져도 30분 뒤)
});

// ── 배너 사진 속 실제 원단 (photo_fabric.mjs, 2026-12-15 사용자: "가상 원단 말고 실제 원단으로") ──
const PF = await import('./photo_fabric.mjs');
const siteFabrics = PF.loadPhotoFabrics();
const { seasonFor } = await import('./calendar.mjs');
const seasonOf = (week) => seasonFor(week, rules.season);

t('사진 원단: 웹사이트 원단 500개 중 깨끗한 조각이 있는 원단만, 사이트에 없는 원단은 없다', () => {
  const ids = new Set(JSON.parse(fsx.readFileSync(pathx.join('..', '웹사이트', 'data', 'catalog.json'), 'utf8')).fabrics.map((f) => f.id));
  assert.ok(siteFabrics.length > 400, `${siteFabrics.length}`);
  for (const f of siteFabrics) {
    assert.ok(ids.has(f.id), f.id);
    const ref = PF.fabricRef(f.id);
    assert.ok(ref && ref[0] === 0xff && ref[1] === 0xd8, `${f.id} 조각은 JPEG`);
    assert.ok(f.name && f.store && !/가상/.test(f.store), f.id);
  }
  assert.equal(PF.fabricRef('QL-000000'), null); // 없는 원단
  assert.equal(PF.fabricRef('../fabrics'), null); // 이상한 번호로 다른 파일을 읽지 않는다
  assert.deepEqual(PF.loadPhotoFabrics({ catalogFile: 'data/없음.json' }), []); // 자료가 없으면 빈 목록 (지금까지처럼 글로만 그림)
});

t('사진 원단: 사이트 원단을 배너가 쓰는 말로 바꾼다 (소재·색·무늬·두께)', () => {
  const f = PF.toPhotoFabric({ id: 'QL-1', storeId: 'S01', name: '레드 체크 면 플란넬', nameEn: 'Plaid Cotton Flannel', kind: '직물 · 플란넬', blend: '면 100%', fibers: ['면'], thickness: '두꺼움',
    patterns: ['타탄 체크'], uses: ['셔츠'], finishes: ['기모'], functions: [], dbColor: '레드·네이비' }, { S01: '한올상회 (가상)' });
  for (const m of ['면', '플란넬', '기모', '체크', '체크 기모', '면 체크']) assert.ok(f.materials.includes(m), `${m}: ${f.materials}`);
  assert.deepEqual(f.patterns, ['체크']);
  for (const c of ['레드', '네이비']) assert.ok(f.colors.includes(c), `${f.colors}`);
  assert.equal(f.store, '한올상회');
  const w = PF.toPhotoFabric({ id: 'QL-2', storeId: 'S01', name: '베이지 헤링본 울 트위드', nameEn: 'Herringbone Wool-blend Tweed', kind: '직물 · 트위드', blend: '울 60% · 폴리에스터 40%', fibers: ['울·캐시미어', '폴리'],
    thickness: '보통', patterns: ['헤링본'], uses: ['코트'], finishes: [], functions: [], dbColor: '베이지' }, {});
  assert.ok(w.materials.includes('울 혼방') && w.materials.includes('울') && !w.materials.includes('체크'));
  assert.equal(w.thickness, '중간');
  assert.deepEqual(w.patterns, ['헤링본']);
});

t('사진 원단 후보: 33회차 모든 판매 칸에 후보가 있고, 칸 소재에 맞는 원단이 있으면 그 원단만', () => {
  for (let i = 0; i < 33; i++) {
    const week = addDays('2026-12-14', i * 11);
    const themes = pickCalendarThemes(week, loadHolidays(week).items, rules);
    const season = seasonOf(week);
    for (const slot of ['holiday', 'season', 'diy', 'baby']) {
      const th = themes[slot];
      const c = PF.photoCandidates(siteFabrics, { slot, theme: th, season, week });
      if (th.memorial) { assert.deepEqual(c, [], `${week} ${slot}: 기리는 날은 원단을 고르지 않는다`); continue; }
      assert.ok(c.length >= 3 && c.length <= 12, `${week} ${slot} ${th.theme}: ${c.length}개`);
      const wanted = th.fabrics ?? season.materials;
      const any = siteFabrics.some((f) => f.materials.some((m) => wanted.includes(m)));
      // 행사 칸은 행사 색(크리스마스 레드·그린)의 다른 원단도 몇 개 들어온다 (검토 뒤 고침)
      const event = (f) => slot === 'holiday' && f.colors.some((x) => (th.colors ?? []).includes(x));
      if (any) assert.ok(c.every((f) => event(f) || f.materials.some((m) => wanted.includes(m))), `${week} ${slot} ${wanted}: ${c.map((f) => f.name)}`);
    }
  }
});

t('사진 원단 후보: 행사 색이 앞, 지난번에 쓴 원단은 뒤, 뺄 원단은 빠지고, 한 가게에 몰리지 않는다', () => {
  const week = '2026-12-14';
  const season = seasonOf(week);
  const theme = { theme: '크리스마스', fabrics: ['체크 기모', '플란넬', '펠트', '면'], colors: ['레드', '그린', '딥그린'] };
  const c = PF.photoCandidates(siteFabrics, { slot: 'holiday', theme, season, week });
  assert.ok(c[0].colors.some((x) => theme.colors.includes(x)), `${c[0].name} ${c[0].colors}`);
  const perStore = {}; for (const f of c) perStore[f.store] = (perStore[f.store] ?? 0) + 1;
  assert.ok(Math.max(...Object.values(perStore)) <= 4, JSON.stringify(perStore));
  const again = PF.photoCandidates(siteFabrics, { slot: 'holiday', theme, season, week, recent: [c[0].id] });
  assert.notEqual(again[0].id, c[0].id);
  assert.ok(!PF.photoCandidates(siteFabrics, { slot: 'holiday', theme, season, week, exclude: [c[0].id] }).some((f) => f.id === c[0].id));
  // 아기 칸: 피부에 거친 원단은 후보에 없다
  const baby = PF.photoCandidates(siteFabrics, { slot: 'baby', theme: { fabrics: season.babyMaterials }, season, week, avoid: ['캔버스', '데님', '울', '레더'] });
  assert.ok(baby.every((f) => !f.materials.some((m) => ['캔버스', '데님', '울', '레더'].includes(m))));
});

t('사진 원단 주문서: 그림 AI 에게 보낼 글 앞에 원단 사진대로 만들라고 적고, 견본·자는 그리지 말라고 한다', () => {
  const p = PF.withFabricRef('A tote bag on a chair.');
  assert.ok(p.endsWith('A tote bag on a chair.') && /reference image/i.test(p) && /same print/i.test(p));
  assert.ok(p.length < 420, `${p.length}`); // 주문서(1900자)를 많이 잡아먹지 않게
});

await tt('사진 원단: 고른 원단의 실제 사진을 그림 AI 에게 같이 보낸다 (큰 사진·디자인 사진), 원단이 없는 칸은 예전 그대로', async () => {
  const { makeCloudflare, drawBanners } = await import('./image.mjs');
  const { drawDesignPhotos, makeDesignDrawer } = await import('./design_photos.mjs');
  const id = siteFabrics[0].id;
  const sent = [];
  const fetchFn = async (url, { body }) => {
    const img = body.get('input_image_0');
    sent.push({ prompt: body.get('prompt'), image: img ? Buffer.from(await img.arrayBuffer()) : null, type: img?.type });
    return { ok: true, status: 200, text: async () => JSON.stringify({ result: { image: Buffer.from('jpg').toString('base64') } }) };
  };
  const dir = fsx.mkdtempSync(pathx.join(os.tmpdir(), 'ref-'));
  const banners = [
    { slot: 'diy', label: 'DIY', imagePrompt: 'a tote bag on a chair.', photoFabric: { id, name: 'x' } },
    { slot: 'new', label: '새', imagePrompt: 'folded fabric.' },
  ];
  await drawBanners({ imageAi: makeCloudflare({ account: 'a', token: 't', fetchFn }), banners, dir });
  assert.ok(sent[0].prompt.includes(PF.FABRIC_REF_LINE) && sent[0].prompt.endsWith('a tote bag on a chair.'));
  assert.deepEqual(sent[0].image, PF.fabricRef(id)); assert.equal(sent[0].type, 'image/jpeg');
  assert.ok(!sent[1].prompt.includes('reference image') && sent[1].image === null);
  assert.deepEqual(banners[0].fabricShown, ['main']);
  assert.equal(banners[1].fabricShown, undefined);
  sent.length = 0;
  await drawDesignPhotos({ draw: makeDesignDrawer({ account: 'a', token: 't', fetchFn }), banners, dir });
  assert.equal(sent.length, 3); // DIY 2장 + 새 원단 1장
  assert.ok(sent.slice(0, 2).every((x) => x.image && x.prompt.includes(PF.FABRIC_REF_LINE)) && sent[2].image === null);
  assert.deepEqual(banners[0].fabricShown, ['main', 'photo-a', 'photo-b']);
  // 다시 그리기: 같은 자리를 두 번 적지 않는다
  await drawDesignPhotos({ draw: makeDesignDrawer({ account: 'a', token: 't', fetchFn }), banners, dir, force: true });
  assert.deepEqual(banners[0].fabricShown, ['main', 'photo-a', 'photo-b']);
  fsx.rmSync(dir, { recursive: true, force: true });
});

await tt('사진 원단: 원단을 고른 칸은 그림이 안 되면 다른 원단이 찍힌 Pixabay 사진을 넣지 않고 비워 둔다 (웹사이트가 그 원단의 실제 사진을 보여 줌)', async () => {
  const dir = fsx.mkdtempSync(pathx.join(os.tmpdir(), 'ref2-'));
  fsx.mkdirSync(pathx.join(dir, 'images'));
  const down = { name: 'cloudflare', wide: true, drawWide: async () => { throw new Error('연결 끊김'); } };
  const cands = async () => [{ id: 7, imageURL: 'L7', credit: {} }, { id: 8, imageURL: 'L8', credit: {} }];
  const [a] = await drawBanners({ imageAi: down, dir, candidates: cands, ai: null, fetchFn: async () => ({ ok: true, status: 200, arrayBuffer: async () => Buffer.from('p') }),
    banners: [{ slot: 'diy', label: 'DIY', imagePrompt: 'felt.', photoFabric: { id: siteFabrics[0].id }, fabricShown: ['main'] }] });
  assert.equal(a.imageSource, 'none'); assert.equal(a.image, undefined); assert.equal(a.images, undefined); assert.deepEqual(a.fabricShown, []);
  const got = [];
  const ok = { name: 'cloudflare', wide: true, drawWide: async (o) => { got.push(o); return { buffer: Buffer.from('x') }; } };
  const [b] = await drawBanners({ imageAi: ok, dir, banners: [{ slot: 'baby', label: '아기', imagePrompt: 'gauze.', photoFabric: { id: 'QL-000000' } }] });
  assert.equal(got[0].ref, null); assert.deepEqual(b.fabricShown ?? [], []);
  fsx.rmSync(dir, { recursive: true, force: true });
});

await tt('사진 원단: 같은 회차를 다시 만들어 원단이 바뀌었으면, 폴더에 남은 예전 원단 사진을 쓰지 않고 새로 그린다', async () => {
  const { drawDesignPhotos } = await import('./design_photos.mjs');
  const dir = fsx.mkdtempSync(pathx.join(os.tmpdir(), 'ref3-'));
  fsx.mkdirSync(pathx.join(dir, 'images', 'design'), { recursive: true });
  const old = () => { fsx.writeFileSync(pathx.join(dir, 'images', 'diy.jpg'), 'old'); for (const k of ['a', 'b']) fsx.writeFileSync(pathx.join(dir, 'images', 'design', `diy-${k}.jpg`), 'old'); };
  const text = (f) => fsx.readFileSync(pathx.join(dir, 'images', f), 'utf8');
  const imageAi = { name: 'cloudflare', wide: true, drawWide: async () => ({ buffer: Buffer.from('new') }) };
  const draw = async () => Buffer.from('new');
  const make = async (b) => { old(); await drawBanners({ imageAi, dir, banners: [b] }); await drawDesignPhotos({ draw, dir, banners: [b] }); return b; };
  const mk = (x = {}) => ({ slot: 'diy', label: 'DIY', imagePrompt: 'felt.', photoFabric: { id: siteFabrics[0].id }, ...x });
  const b = await make(mk());
  assert.equal(text('diy.jpg'), 'new'); assert.equal(text('design/diy-a.jpg'), 'new');
  assert.deepEqual(b.fabricShown, ['main', 'photo-a', 'photo-b']);
  await make(mk({ fabricShown: ['main', 'photo-a', 'photo-b'] })); // 이미 그 원단으로 그린 사진
  assert.equal(text('diy.jpg'), 'old'); assert.equal(text('design/diy-b.jpg'), 'old');
  await make(mk({ kept: true })); // 다시 만들기에서 그대로 두는 칸
  assert.equal(text('diy.jpg'), 'old'); assert.equal(text('design/diy-a.jpg'), 'old');
  await make(mk({ photoFabric: undefined })); // 원단을 고르지 않은 칸은 예전처럼
  assert.equal(text('diy.jpg'), 'old');
  fsx.rmSync(dir, { recursive: true, force: true });
});

// 제미나이 흉내: 칸마다 후보 맨 앞 원단을 고르고(또는 pick 으로 바꿔서) 규칙에 맞는 배너를 쓴다
const fabricWeek = '2026-12-14';
const slotLines = (prompt) => Object.fromEntries(prompt.split('\n').filter((l) => l.startsWith('{"slot"')).map((l) => { const x = JSON.parse(l); return [x.slot, x]; }));
const fabricAi = (pick, seen = []) => ({ name: '흉내', model: 'x', json: async ({ prompt, system }) => {
  seen.push({ prompt, system });
  const lines = slotLines(prompt);
  const words = { holiday: '설레는 연말', season: '포근한 겨울', diy: '방석 만들기', baby: '우리 아기 담요', trend: '올겨울 색감', search: '누빔 원단', new: '최근 원단' };
  return JSON.stringify({ banners: Object.entries(lines).map(([slot, x], i) => ({ slot, theme: x.theme, eyebrow: '손으로 만드는 겨울', title: words[slot], titleFont: 'sans', desc: ['좋은 원단으로', '직접 만들어요'], pointColor: '#24324A',
    imagePrompt: `a handmade item number ${i}, ${x.사진글자리}`, designPrompts: (x.웹사이트사진자리 ?? []).map((_, k) => `scene ${i}-${k}`),
    photoFabric: pick(slot, (x.사진원단후보 ?? []).map((c) => c.split(' ')[0]), seen.length),
    fabricQuery: { materials: x.memorial ? [] : [x.쓸수있는소재[0]], thickness: '', colors: [], patterns: [], uses: [], avoid: [] } })) });
} });
const planFabric = (ai, extra = {}) => planBanners({ ai, week: fabricWeek, themes: pickCalendarThemes(fabricWeek, loadHolidays(fabricWeek).items, rules), rules, searchWord: '누빔',
  trends: { colors: ['네이비'], materials: ['울'], patterns: ['체크'], fallback: false, sources: [] }, fabrics: readJson('data/demo-fabrics.json').items, photoFabrics: siteFabrics, ...extra });

await tt('사진 원단 고르기: 칸마다 실제 원단 후보를 AI 에게 주고, AI 가 고른 원단을 배너에 적는다', async () => {
  const seen = [];
  const used = new Set();
  const d = await planFabric(fabricAi((slot, ids) => { const id = ids.find((x) => !used.has(x)); used.add(id); return id; }, seen));
  assert.equal(seen.length, 1); // 문제 없으면 한 번만 묻는다
  assert.match(seen[0].system, /photoFabric/);
  const lines = slotLines(seen[0].prompt);
  for (const b of d) {
    assert.ok(lines[b.slot].사진원단후보.length >= 3 && lines[b.slot].사진원단후보.length <= 12, b.slot);
    const f = siteFabrics.find((x) => x.id === b.photoFabric.id);
    assert.deepEqual(b.photoFabric, { id: f.id, name: f.name, store: f.store });
  }
  assert.equal(new Set(d.map((b) => b.photoFabric.id)).size, 7);
});

await tt('사진 원단 고르기: 후보에 없는 원단이나 다른 칸과 같은 원단을 고르면 다시 묻고, 그래도 없는 원단이면 코드가 실제 원단으로 바꾼다', async () => {
  const seen = [];
  const d = await planFabric(fabricAi((slot, ids, round) => (slot === 'baby' ? 'QL-000000' : slot === 'diy' && round === 1 ? 'QL-999999' : ids[0]), seen));
  assert.equal(seen.length, 2);
  assert.match(seen[1].prompt, /사진원단후보/);
  const by = Object.fromEntries(d.map((b) => [b.slot, b]));
  assert.ok(by.diy.photoFabric.id.startsWith('QL-') && by.diy.photoFabric.id !== 'QL-999999');
  // 끝내 없는 원단이면 코드가 실제 원단 후보에서 고르고 사진 주문서도 그 원단으로 (2026-12-15: 글로만 그린 가상 원단 금지)
  const baby = siteFabrics.find((x) => x.id === by.baby.photoFabric.id);
  assert.ok(baby && by.baby.imagePrompt.includes(PF.withRealLook(PF.fabricEn(baby), baby.id)) && by.baby.designPrompts === undefined);
  assert.ok(!by.baby.ruleCopy && by.baby.title === '우리 아기 담요'); // 원단을 잘못 골랐다고 문구까지 버리지 않는다
});

await tt('사진 원단 고르기: AI 가 안 되는 날은 코드가 칸마다 다른 원단을 고르고, 사진 주문서도 그 원단 이름(영어)으로 쓴다', async () => {
  const d = await planFabric({ name: 'x', json: async () => { throw new Error('quota'); } });
  assert.ok(d.every((b) => b.ruleCopy && b.photoFabric));
  assert.equal(new Set(d.map((b) => b.photoFabric.id)).size, 7);
  for (const b of d) {
    const f = siteFabrics.find((x) => x.id === b.photoFabric.id);
    assert.ok(b.imagePrompt.includes(PF.withRealLook(PF.fabricEn(f), f.id)), `${b.slot}: ${b.imagePrompt}`);
    assert.ok(!/[가-힣]/.test(b.imagePrompt), b.imagePrompt);
  }
});

t('사진 원단 영어 이름: 사진에 찍힌 색 + 무늬·소재, 모든 원단이 영어로만', () => {
  for (const f of siteFabrics) { const en = PF.fabricEn(f); assert.ok(en && /^[a-z0-9 ,'-]+$/.test(en), `${f.id} ${en}`); assert.ok(/fabric$/.test(en)); }
  const f = siteFabrics.find((x) => x.id === 'QL-038503'); // 레드 체크 면 트윌 (기모)
  assert.match(PF.fabricEn(f), /^red .*cotton.*twill fabric$/);
});

await tt('사진 원단 고르기: 원단 자료가 없거나 기리는 날이면 예전처럼 원단 없이', async () => {
  const seen = [];
  const d = await planFabric(fabricAi(() => '', seen), { photoFabrics: [] });
  assert.equal(seen.length, 1);
  assert.ok(d.every((b) => b.photoFabric === undefined) && !seen[0].prompt.includes('사진원단후보'));
  const themes = pickCalendarThemes('2027-05-31', loadHolidays('2027-05-31').items, rules);
  assert.ok(themes.holiday.memorial, '현충일 주');
  const m = await planBanners({ ai: { name: 'x', json: async () => { throw new Error('q'); } }, week: themes.week, themes, rules, searchWord: '린넨', trends: { colors: [], materials: [], patterns: [], fallback: true, sources: [] }, photoFabrics: siteFabrics });
  assert.equal(m[0].photoFabric, undefined);
  assert.ok(m[1].photoFabric);
});

await tt('사진 원단 다시 만들기: 색만·일부만 고치면 같은 원단, 원단·무늬를 바꿔 달라면 부탁에 맞는 다른 원단, 그대로 두는 칸의 원단과는 겹치지 않게', async () => {
  const { fabricPlan } = await import('./redo.mjs');
  const cur = { diy: 'QL-019679', season: 'QL-035834', baby: 'QL-022864', trend: 'QL-042044' };
  const all = Object.entries(cur).map(([slot, id]) => ({ slot, title: slot, photoFabric: { id, name: id, store: '' } })).concat([{ slot: 'search', title: 's' }]);
  const redo = fabricPlan({ diy: '가방끈을 초록색으로', season: '배너 색을 파란색으로', baby: '원단을 분홍색 원단으로 바꿔 줘', search: '가방을 더 크게' }, all);
  assert.deepEqual(redo.keep, { diy: cur.diy, season: cur.season, search: null });
  assert.ok(redo.exclude.includes(cur.trend) && redo.exclude.includes(cur.baby)); // 그대로 두는 칸의 원단, 바꿔 달라는 원단
  assert.deepEqual(redo.want.baby, { colors: ['핑크'], patterns: [] });
  const seen = [];
  const d = await planFabric(fabricAi((slot, ids) => ids[0] ?? '', seen), { redoFabric: redo, keepScene: ['diy', 'season', 'search'] });
  const by = Object.fromEntries(d.map((b) => [b.slot, b]));
  assert.equal(by.diy.photoFabric.id, cur.diy);
  assert.equal(by.season.photoFabric.id, cur.season);
  assert.ok(siteFabrics.some((x) => x.id === by.search.photoFabric.id)); // 실제 원단 전에 만든 배너의 장면을 지키는 부탁도 실제 원단으로 (2026-12-15)
  const pink = siteFabrics.find((x) => x.id === by.baby.photoFabric.id);
  assert.ok(pink.colors.includes('핑크'), pink.name);
  assert.ok(!slotLines(seen[0].prompt).holiday.사진원단후보.some((c) => c.startsWith(cur.trend)));
  // 새로 만들어 달라면 지난 원단은 빼고 새로 고른다
  assert.ok(fabricPlan({ diy: '' }, all).exclude.includes(cur.diy) && !('diy' in fabricPlan({ diy: '' }, all).keep));
});

t('사진 원단: 지난 회차들에 쓴 원단을 history.json 에서 읽는다 (같은 회차는 빼고)', () => {
  const dir = fsx.mkdtempSync(pathx.join(os.tmpdir(), 'hist-'));
  assert.deepEqual(PF.recentPhotoFabrics('2026-12-17', dir), []);
  fsx.writeFileSync(pathx.join(dir, 'history.json'), JSON.stringify([{ week: '2026-12-17', photoFabrics: ['QL-9'] }, { week: '2026-12-14', photoFabrics: ['QL-1', 'QL-2'] }, { week: '2026-12-11' }]));
  assert.deepEqual(PF.recentPhotoFabrics('2026-12-17', dir), ['QL-1', 'QL-2']);
  fsx.rmSync(dir, { recursive: true, force: true });
});

await tt('사진 검수: 진짜 원단 견본을 같이 보여 주고, 원단이 다르면 다시 그리고, 그래도 다르면 그 사진을 뺀다 (배너 사진과 원단 동그라미가 어긋나지 않게)', async () => {
  const { reviewBanners, PROBLEMS } = await import('./review.mjs');
  assert.ok(PROBLEMS.includes('원단이 다름'));
  const id = siteFabrics[0].id;
  const ok = (key) => ({ key, ok: true, problems: [], note: '괜찮아요' });
  const bad = (key, ...p) => ({ key, ok: false, problems: p.length ? p : ['원단이 다름'], note: '무늬가 달라요' });
  const asked = [];
  const ai = (answers) => { const left = [...answers]; return { name: 'fake', async json({ images, prompt, system }) { asked.push({ images, prompt, system }); const a = left.shift(); if (a instanceof Error) throw a; return JSON.stringify({ photos: a }); } }; };
  const mk = (extra = {}) => ({ slot: 'diy', label: 'DIY', title: '방석', imagePrompt: 'cushion.', image: 'images/diy.jpg', imageSource: 'cloudflare', photoFabric: { id, name: siteFabrics[0].name }, fabricShown: ['main', 'photo-a'], photos: { a: 'images/design/diy-a.jpg' }, ...extra });
  const files = {};
  const run = async (b, answers, redrawWide = async (o) => { files.ref = o.ref; return Buffer.from('new'); }, redrawPhoto = null) => {
    asked.length = 0; files.main = Buffer.from('old');
    await reviewBanners({ ai: ai(answers), banners: [b], dir: '/fake', readFile: (f) => (/diy\.jpg$/.test(f) ? files.main : Buffer.from('a')), writeFile: (f, buf) => { files.main = buf; }, redrawWide, redrawPhoto });
    return b;
  };
  // 통과: 견본은 맨 뒤에 한 장 더
  let b = await run(mk(), [[ok('main'), ok('photo-a')]]);
  assert.equal(asked[0].images.length, 3);
  assert.equal(asked[0].images[2].data, PF.fabricRef(id).toString('base64'));
  assert.match(asked[0].prompt, /견본/); assert.match(asked[0].system, /원단이 다름/);
  assert.deepEqual(b.fabricShown, ['main', 'photo-a']);
  // 큰 사진 원단이 다름 → 같은 원단 사진을 다시 주고 그려 통과
  b = await run(mk(), [[bad('main'), ok('photo-a')], [ok('main')]]);
  assert.deepEqual(files.ref, PF.fabricRef(id)); assert.equal(asked[1].images.length, 2);
  assert.equal(b.review.status, 'fixed'); assert.ok(b.fabricShown.includes('main'));
  // 또 원단이 다름 → 그 사진을 뺀다. 같은 원단으로 그린 디자인 사진은 남는다
  const gone = (x) => { assert.equal(x.image, undefined); assert.deepEqual(x.fabricShown, ['photo-a']); assert.deepEqual(x.photos, { a: 'images/design/diy-a.jpg' }); assert.equal(x.review.status, 'dropped'); };
  gone(await run(mk(), [[bad('main'), ok('photo-a')], [bad('main')]]));
  gone(await run(mk(), [[bad('main'), ok('photo-a')], [bad('main', '글씨')]]));
  // 다시 그리기를 못 하는 날에도 다른 원단 사진을 남기지 않는다
  gone(await run(mk(), [[bad('main'), ok('photo-a')]], async () => { throw new Error('끊김'); }));
  gone(await run(mk(), [[bad('main'), ok('photo-a')]], null));
  // 다른 문제가 있으면 예전처럼 글만
  b = await run(mk(), [[bad('main', '글씨', '원단이 다름'), ok('photo-a')], [bad('main', '글씨')]]);
  assert.equal(b.image, undefined); assert.deepEqual(b.fabricShown, ['photo-a']);
  // 디자인 사진이 떨어지면 그 자리와 표시를 같이 뺀다
  b = await run(mk(), [[ok('main'), bad('photo-a')]]);
  assert.equal(b.photos, undefined); assert.deepEqual(b.fabricShown, ['main']);
  // 디자인 사진도 원단이 다르면 같은 원단으로 한 번 다시 그려 본다
  const drawn = [];
  const redrawPhoto = async (o) => { drawn.push(o); return Buffer.from('new'); };
  b = await run(mk(), [[ok('main'), bad('photo-a')], [ok('photo-a')]], undefined, redrawPhoto);
  assert.equal(drawn.length, 1); assert.equal(drawn[0].key, 'a'); assert.deepEqual(drawn[0].ref, PF.fabricRef(id));
  assert.deepEqual(b.photos, { a: 'images/design/diy-a.jpg' }); assert.deepEqual(b.fabricShown, ['main', 'photo-a']);
  assert.equal(b.review.photos['photo-a'].ok, true); assert.equal(b.review.status, 'fixed');
  b = await run(mk(), [[ok('main'), bad('photo-a')], [bad('photo-a')]], undefined, redrawPhoto);
  assert.equal(b.photos, undefined); assert.deepEqual(b.fabricShown, ['main']);
  b = await run(mk(), [[ok('main'), bad('photo-a')]], undefined, async () => { throw new Error('하루 양 끝'); });
  assert.equal(b.photos, undefined); assert.equal(b.image, 'images/diy.jpg');
  drawn.length = 0;
  b = await run(mk(), [[ok('main'), bad('photo-a', '글씨')]], undefined, redrawPhoto); // 원단 말고 다른 문제는 예전처럼 비운다 (무료 양 아끼기)
  assert.equal(drawn.length, 0); assert.equal(b.photos, undefined);
  // 원단 없이 그린 배너에는 견본을 붙이지 않는다
  b = await run(mk({ photoFabric: undefined, fabricShown: undefined }), [[ok('main'), ok('photo-a')]]);
  assert.equal(asked[0].images.length, 2); assert.ok(!/견본/.test(asked[0].prompt));
});

await tt('사진 원단을 웹사이트로: 그 원단으로 그린 사진이 남아 있을 때만 적고, 그대로 두는 칸은 다시 만들어도 이어지고, 쓴 원단은 history 에 남는다', async () => {
  const { bannerData, buildSite } = await import('./site.mjs');
  const { keptBanner } = await import('./redo.mjs');
  const base = { slot: 'diy', label: 'DIY', title: '가방', desc: [], photoFabric: { id: 'QL-1', name: '레드 체크', store: '한올상회' } };
  const data = (b) => bannerData({ banners: [{ ...base, ...b }] }, 'W')[0];
  const full = data({ image: 'images/diy.jpg', photos: { a: 'images/design/diy-a.jpg' }, fabricShown: ['main', 'photo-a', 'photo-b'] });
  assert.deepEqual(full.photoFabric, { id: 'QL-1', name: '레드 체크', store: '한올상회', shown: ['main', 'photo-a'] });
  assert.deepEqual(data({ fabricShown: ['main'] }).photoFabric.shown, []); // 사진이 빠진 칸: 어느 원단이었는지만 남김 (다시 만들 때 씀)
  assert.deepEqual(data({ image: 'images/diy.jpg', fabricShown: [] }).photoFabric.shown, []);
  assert.equal(data({ image: 'images/diy.jpg', photoFabric: undefined }).photoFabric, null);
  const kept = keptBanner(full, 'W');
  assert.deepEqual(bannerData({ banners: [kept] }, 'W')[0].photoFabric, full.photoFabric);
  assert.ok(!('photoFabric' in keptBanner(data({ image: 'images/diy.jpg', photoFabric: undefined }), 'W')));

  const dir = fsx.mkdtempSync(pathx.join(os.tmpdir(), 'pf-'));
  const out = pathx.join(dir, 'out'); const src = pathx.join(out, '2026-12-17');
  fsx.mkdirSync(pathx.join(src, 'images', 'design'), { recursive: true });
  fsx.writeFileSync(pathx.join(src, 'banners.html'), 'x');
  fsx.writeFileSync(pathx.join(src, 'images', 'diy.jpg'), 'x');
  fsx.writeFileSync(pathx.join(src, 'plan.json'), JSON.stringify({ searchWord: '누빔', banners: [{ ...base, image: 'images/diy.jpg', fabricShown: ['main'] }, { slot: 'new', title: 'n', desc: [] }] }));
  fsx.writeFileSync(pathx.join(out, 'history.json'), JSON.stringify([{ week: '2026-12-14', searchWord: '기모', photoFabrics: ['QL-9'] }]));
  buildSite({ week: '2026-12-17', outDir: out, siteDir: pathx.join(dir, 'site') });
  const hist = JSON.parse(fsx.readFileSync(pathx.join(dir, 'site', 'history.json'), 'utf8'));
  assert.deepEqual(hist.map((h) => h.photoFabrics), [['QL-1'], ['QL-9']]);
  fsx.rmSync(dir, { recursive: true, force: true });
});

t('웹사이트: 사진 속 원단을 더보기 맨 앞에. 조건에 맞은 원단이면 자리만 옮기고, 아니면 따로 얹어 개수·광고 묶음에는 넣지 않는다', () => {
  const vm = createRequire(import.meta.url)('node:vm');
  const win = {};
  vm.runInNewContext(fsx.readFileSync(pathx.join('..', '웹사이트', 'js', 'banner-agent.js'), 'utf8'), { window: win, location: { href: 'http://x/', search: '' }, URL, URLSearchParams, console, setTimeout, clearTimeout, fetch: () => Promise.reject(new Error('x')) });
  const f = (...a) => JSON.parse(JSON.stringify(win.BannerAgent.photoFirst(...a)));
  assert.deepEqual(f(['a', 'b', 'c', 'd'], 3, 'c'), { ids: ['c', 'a', 'b', 'd'], extra: false });
  assert.deepEqual(f(['a', 'b', 'c', 'd'], 2, 'd'), { ids: ['d', 'a', 'b', 'c'], extra: true }); // '비슷한 원단'으로 채운 것
  assert.deepEqual(f(['a', 'b'], 2, 'z'), { ids: ['z', 'a', 'b'], extra: true });
  assert.deepEqual(f([], 0, 'z'), { ids: ['z'], extra: true });
  assert.deepEqual(f(['a', 'b'], 2, null), { ids: ['a', 'b'], extra: false });
});

t('사진 원단 후보(검토 뒤 고침): 겨울 행사에 한 가게 원단만 맞아도 모두 후보, 쓴 원단이 쌓여도 행사 색 원단이 계속 나온다', () => {
  const week = '2026-12-17';
  const theme = pickCalendarThemes(week, loadHolidays(week).items, rules).holiday;
  const season = seasonOf(week);
  const recent = [];
  for (let round = 0; round < 6; round++) {
    const c = PF.photoCandidates(siteFabrics, { slot: 'holiday', theme, season, week: addDays(week, round * 3), recent });
    const festive = c.filter((f) => !recent.includes(f.id) && f.colors.some((x) => theme.colors.includes(x)));
    assert.ok(festive.length >= 3, `${round}회차 행사 색 ${festive.length}개`);
    assert.ok(c[0].colors.some((x) => theme.colors.includes(x)), c[0].name);
    recent.push(c[0].id);
  }
});

t('사진 원단 후보(검토 뒤 고침): 아기 칸에는 인조 퍼·인조가죽·위장 무늬·코트감이 없고 부드러운 원단이 나온다, 인조 스웨이드는 레이온이 아니다', () => {
  const BAD = /인조 퍼|인조가죽|스웨이드|카모플라주|립스탑|데님|캔버스|멜톤|트위드|울|PVC|메쉬|시퀸/;
  for (const week of ['2026-12-17', '2027-01-07', '2027-01-31', '2027-03-15', '2027-06-21', '2027-07-19', '2027-10-04', '2027-11-01']) {
    const th = pickCalendarThemes(week, loadHolidays(week).items, rules);
    const c = PF.photoCandidates(siteFabrics, { slot: 'baby', theme: th.baby, season: seasonOf(week), week });
    assert.ok(c.length >= 3, week);
    for (const f of c) { assert.ok(!BAD.test(f.name), `${week} ${f.name}`); assert.ok(!f.uses.length || f.uses.some((u) => !/코트|정장|바지|파티|웨딩|우비/.test(u)), `${week} ${f.name} ${f.uses}`); }
    assert.ok(!/블랙|차콜/.test(c[0].name), `${week} 맨 앞 ${c[0].name}`);
    if (th.baby.fabrics.includes('이중거즈')) assert.ok(c.every((f) => /거즈/.test(f.name)), `${week} ${c.map((f) => f.name)}`);
  }
  for (const f of siteFabrics.filter((x) => /^가죽 대체/.test(x.kind))) assert.ok(!f.materials.some((m) => ['레이온', '면', '극세사', '뽀글이', '폴리에스터'].includes(m)), `${f.name} ${f.materials}`);
});

await tt('사진 원단 다시 만들기(검토 뒤 고침): "원단은 그대로"·"같은 원단으로"는 원단을 지키고, 지키는 칸의 원단은 다른 칸 후보에서 뺀다', async () => {
  const { fabricPlan, wantsFabric, describeNotes } = await import('./redo.mjs');
  for (const note of ['원단은 그대로 두고 배경만 밝게 해 주세요', '같은 원단으로 가방끈만 초록색으로', '무늬는 그대로 두고 소품을 줄여 줘', '지금 원단 유지하고 쿠션을 더 크게', '원단은 바꾸지 말고 조명만 어둡게', '체크 리본을 빼 줘'])
    assert.equal(wantsFabric(note), false, note);
  for (const note of ['원단을 분홍색 원단으로 바꿔 줘', '무늬를 바꿔 줘', '체크로 바꿔 줘', '배경은 그대로 두고 원단만 초록색으로', '소재가 겨울 같지 않아요'])
    assert.equal(wantsFabric(note), true, note);
  const all = [{ slot: 'diy', title: '가', photoFabric: { id: 'QL-1' } }, { slot: 'baby', title: '나', photoFabric: { id: 'QL-2' } }];
  const p = fabricPlan({ diy: '같은 원단으로 가방끈만 초록색으로', baby: '' }, all);
  assert.deepEqual(p.keep, { diy: 'QL-1' }); assert.deepEqual(p.want, {}); assert.ok(p.exclude.includes('QL-1'));
  // 원단을 바꿔 달라는 부탁에는 '원단 그대로'라고 시키지 않는다
  const scenes = { diy: { image: 'a tote bag', design: [] } };
  const change = describeNotes({ diy: '가방은 그대로 두고 원단만 초록색으로' }, all, scenes);
  assert.match(change, /사진원단후보/); assert.ok(!/원단 색은 그대로|물건\(예: 가방·쿠션\)과 원단·장소/.test(change), change);
  assert.match(describeNotes({ diy: '가방끈을 초록색으로' }, all, scenes), /원단 색은 그대로/);
});

await tt('사진 원단 고르기(검토 뒤 고침): 다시 물은 답을 섞어도 두 칸이 같은 원단을 쓰지 않는다', async () => {
  // 후보 12개는 원단 목록이 바뀌면 달라지니, 두 칸에 같이 나오는 원단이 있게 목록을 좁혀 시험한다 (2026-12-15)
  const few = siteFabrics.filter((f) => f.materials.some((m) => ['플리스', '뽀글이'].includes(m))).slice(0, 6);
  const pool = [...few, ...siteFabrics.filter((f) => !f.materials.some((m) => ['기모', '플리스', '누빔', '뽀글이', '울', '극세사'].includes(m)))];
  const common = (() => { const th = pickCalendarThemes(fabricWeek, loadHolidays(fabricWeek).items, rules); const c = (slot) => PF.photoCandidates(pool, { slot, theme: th[slot], season: seasonOf(fabricWeek), week: fabricWeek }).map((f) => f.id); return c('season').filter((id) => c('diy').includes(id)); })();
  assert.ok(common.length >= 2, '두 칸에 모두 있는 후보');
  const [x, y] = common;
  const used = {};
  const seen = [];
  const pickOther = (slot, ids) => { used[slot] ??= ids.find((i) => !common.includes(i) && !Object.values(used).includes(i)); return used[slot]; };
  // 첫 답: 계절 x, DIY 는 없는 원단 / 둘째 답: 계절 y, DIY x → 섞으면 둘 다 x
  const d = await planFabric(fabricAi((slot, ids, round) => (slot === 'season' ? (round === 1 ? x : y) : slot === 'diy' ? (round === 1 ? 'QL-000000' : x) : pickOther(slot, ids)), seen), { photoFabrics: pool });
  assert.equal(seen.length, 2);
  const by = Object.fromEntries(d.map((b) => [b.slot, b.photoFabric?.id]));
  assert.notEqual(by.season, by.diy); assert.equal(new Set(Object.values(by)).size, 7);
  assert.match(seen[0].system, /가게/); // 비슷하게 어울리면 여러 가게 원단이 고루 나오게
  assert.match(Object.values(slotLines(seen[0].prompt))[0].사진원단후보[0], /가게 /);
});

await tt('사진 속 원단(2026-12-15 사용자 "사진과 동그라미가 똑같이"): 원단을 정한 배너는 그 원단으로 그린 사진만 보여 주고, 그 원단이 늘 맨 앞이다', async () => {
  const { bannerData } = await import('./site.mjs');
  const win = {};
  const vm = createRequire(import.meta.url)('node:vm');
  vm.runInNewContext(fsx.readFileSync(pathx.join('..', '웹사이트', 'js', 'banner-agent.js'), 'utf8'), { window: win, location: { href: 'http://x/', search: '' }, URL, URLSearchParams, console, setTimeout, clearTimeout, fetch: () => Promise.reject(new Error('x')) });
  const BA = win.BannerAgent;
  const made = (b) => bannerData({ banners: [{ slot: 'holiday', title: 'x', desc: [], photoFabric: { id: 'QL-1', name: 'n', store: 's' }, image: 'images/h.jpg', photos: { a: 'images/design/h-a.jpg' }, ...b }] }, 'W')[0];
  const see = (b) => { const d = made(b); return JSON.parse(JSON.stringify([BA.photoFabricId(d), BA.ownPhotos(d)])); };
  assert.deepEqual(see({ fabricShown: ['main', 'photo-a'] }), ['QL-1', { image: 'W/images/h.jpg', images: null, photos: { a: 'W/images/design/h-a.jpg' } }]);
  assert.deepEqual(see({ fabricShown: ['photo-a'] }), ['QL-1', { image: null, images: null, photos: { a: 'W/images/design/h-a.jpg' } }]); // 다른 원단으로 나온 큰 사진은 안 보여 준다
  assert.deepEqual(see({ fabricShown: ['main'] }), ['QL-1', { image: 'W/images/h.jpg', images: null, photos: null }]);
  assert.deepEqual(see({ fabricShown: [] }), ['QL-1', { image: null, images: null, photos: null }]); // 쓸 사진이 없으면 그 원단의 실제 사진으로 (main.js)
  assert.deepEqual(see({ photoFabric: undefined, fabricShown: undefined }), [null, { image: 'W/images/h.jpg', images: null, photos: { a: 'W/images/design/h-a.jpg' } }]); // 예전 배너는 그대로
  // 글로만 그린 예전 회차: 눈으로 골라 둔 '가장 비슷한 원단' (같은 회차·같은 제목·실제 원단이 없는 배너에만)
  const fill = { week: '2026-12-14', similar: { season: { title: '포근한 겨울', id: 'QL-9' } } };
  const b = { slot: 'season', title: '포근한 겨울' };
  assert.equal(BA.similarFabricId(b, fill, '2026-12-14'), 'QL-9');
  assert.equal(BA.similarFabricId(b, fill, '2026-12-17'), null);
  assert.equal(BA.similarFabricId({ ...b, title: '새 제목' }, fill, '2026-12-14'), null);
  assert.equal(BA.similarFabricId({ ...b, photoFabric: { id: 'QL-1', shown: [] } }, fill, '2026-12-14'), null);
  assert.equal(BA.similarFabricId(b, null, '2026-12-14'), null);
  assert.equal(BA.similarFabricId({ ...b, slot: 'diy' }, fill, '2026-12-14'), null);
});

await tt('지금 걸린 회차의 비슷한 원단: 모두 사이트에 있는 원단이고, 근거를 다시 만들어도 지워지지 않는다', async () => {
  const site = JSON.parse(fsx.readFileSync(pathx.join('..', '웹사이트', 'data', 'banner-basis.json'), 'utf8'));
  const ids = new Set(JSON.parse(fsx.readFileSync(pathx.join('..', '웹사이트', 'data', 'catalog.json'), 'utf8')).fabrics.map((f) => f.id));
  const list = Object.values(site.similar ?? {});
  assert.equal(list.length, 7);
  assert.ok(list.every((x) => x.title && ids.has(x.id)));
});

await tt('넓은 사진 주문서: 글 자리는 비워 달라고만 하고 text·headline·banner 같은 말은 그림 AI 에게 보내지 않는다 (가짜 글씨·띠가 그려져서)', async () => {
  const { widePrompt } = await import('./image.mjs');
  const { LOOK_ROOMS } = await import('./text_room.mjs');
  for (const room of Object.values(LOOK_ROOMS)) {
    const sent = widePrompt(`red plaid tote bag on a chair, warm muted tones, ${room}`, { ref: Buffer.from('x') });
    assert.ok(!/\b(text|headline|title|titles|banner|card|band)\b/i.test(sent), sent);
    assert.ok(sent.includes('red plaid tote bag on a chair') && /\b(empty|plain|simple)\b/.test(sent), sent);
    assert.ok(sent.includes(room.split(',')[0]), sent); // 어디를 비울지는 그대로 알려 준다
  }
  assert.match(widePrompt('a wool scarf, the left side uncluttered for the shop title and text, soft light'), /the left side empty, soft light$/); // AI 가 말을 바꿔 써도
  assert.ok(widePrompt('a quilt made for a title ceremony').includes('a quilt made for a title ceremony')); // 장면에 나온 말은 건드리지 않는다
});

t('사진 원단 주문서: 원단 이름의 색과 사진의 색이 다르면 사진을 따르라고 적는다 ("아이보리 헤링본"인데 사진은 검정·흰색)', () => {
  assert.match(PF.FABRIC_REF_LINE, /colors? .*from the reference image, even if/i);
});

// ── 배너 글이 사실과 맞게 (2026-12-15 사용자: 점검에서 찾은 1~6번 고치기) ──
const TR = await import('./text_rules.mjs');
t('배너 글 오타: AI 가 자주 틀리는 말(도통한·다이)을 바로잡고, 비슷하게 생긴 맞는 말은 그대로 둔다', () => {
  assert.equal(TR.fixTypos('도통한 방석 만들기'), '도톰한 방석 만들기');
  assert.equal(TR.fixTypos('따뜻하고 도통해서'), '따뜻하고 도톰해서');
  assert.equal(TR.fixTypos('이번 주 다이와 함께'), '이번 주 DIY와 함께');
  assert.equal(TR.fixTypos('다이 소품 만들기'), 'DIY 소품 만들기');
  for (const ok of ['다이아몬드 무늬 누빔', '포근한 다이마루', '다이닝 테이블보', '도톰한 원단으로', '소통하는 가게']) assert.equal(TR.fixTypos(ok), ok);
  assert.equal(TR.fixTypos(undefined), ''); // 빠진 칸은 빈 글 (글자 수 검사에서 걸림)
});

const copyAi = (patch, seen = []) => { // 흉내 AI 가 쓴 글을 칸마다 바꿔 넣는다. patch(slot, 몇 번째 답, 후보 id 들) → 바꿀 값
  const base = fabricAi((slot, ids) => ids[0], seen);
  return { name: '흉내', model: 'x', json: async (o) => {
    const out = JSON.parse(await base.json(o));
    const lines = slotLines(o.prompt);
    const used = new Set();
    for (const b of out.banners) {
      const ids = (lines[b.slot].사진원단후보 ?? []).map((c) => c.split(' ')[0]);
      b.photoFabric = ids.find((x) => !used.has(x)) ?? '';
      Object.assign(b, patch(b.slot, seen.length, ids) ?? {});
      used.add(b.photoFabric);
    }
    return JSON.stringify(out);
  } };
};

await tt('배너 글 오타: AI 글의 오타는 다시 묻지 않고 바로 고쳐 싣고, 고친 뒤의 글자 수로 검사한다', async () => {
  const seen = [];
  const d = await planFabric(copyAi((slot) => (slot === 'diy' ? { eyebrow: '이번 주 다이와 함께', title: '도통한 방석 만들기' } : null), seen));
  const diy = d.find((b) => b.slot === 'diy');
  assert.deepEqual([diy.eyebrow, diy.title], ['이번 주 DIY와 함께', '도톰한 방석 만들기']);
  assert.equal(seen.length, 1);
  assert.match(seen[0].system, /맞춤법/); assert.match(seen[0].system, /지어낸/); // '포근한 보나 벨루어'처럼 없는 말도
});

await tt('배너 글 사실: 검색 칸에 "제일 많이 찾는·대세"라고 쓰면 다시 쓰게 하고, 그래도 쓰면 규칙표 문구로 바꾼다 (1위가 아닌 단어일 수 있음)', async () => {
  const seen = [];
  const d = await planFabric(copyAi((slot, round) => (slot === 'search' ? { eyebrow: round === 1 ? '요즘 제일 많이 찾는' : '손님들이 자주 찾는' } : null), seen));
  assert.equal(seen.length, 2);
  assert.match(seen[1].prompt, /'제일'/);
  assert.match(slotLines(seen[0].prompt).search.칸성격, /제일/); // 처음부터 쓰지 말라고 알려 준다
  assert.equal(d.find((b) => b.slot === 'search').eyebrow, '손님들이 자주 찾는');
  const bad = (await planFabric(copyAi((slot) => (slot === 'search' ? { desc: ['따뜻하고 도톰해서 대세', '겨울 옷의 완성'] } : null)))).find((b) => b.slot === 'search');
  assert.ok(bad.ruleCopy && !/대세|제일|가장/.test([bad.eyebrow, bad.title, ...bad.desc].join(' ')));
  // 다른 칸도 '가장 포근한' 같은 꾸밈말은 되지만 순위를 말하지는 못한다
  const season = seasonFor(fabricWeek, rules.season);
  const draft = { eyebrow: '가장 포근한 겨울', title: '겨울 원단', titleFont: 'sans', desc: ['좋은 원단으로', '만들어요'], pointColor: '#24324A', fabricQuery: { materials: [season.materials[0]] } };
  const th = { slot: 'season', label: '계절', fabrics: season.materials };
  assert.deepEqual(checkDraft(draft, { theme: th, season }).errors, []);
  assert.match(checkDraft({ ...draft, eyebrow: '가장 많이 팔린 원단' }, { theme: th, season }).errors.join(), /순위/);
});

await tt('배너 글 사실: ⑦ 칸은 사진에 쓴 원단(새로 들어온 원단이 아님)의 이름을 새 원단처럼 쓰지 못한다', async () => {
  const seen = [];
  let picked = null;
  const own = (id) => { const f = siteFabrics.find((x) => x.id === id); return f.name.split(' ').at(-1); };
  const d = await planFabric(copyAi((slot, round, ids) => {
    if (slot !== 'new') return null;
    // 새로 들어온 원단 목록에 없는 말이 이름에 든 후보
    picked = ids.find((id) => !/방수천|울|면|코듀로이|시어서커|노방/.test(own(id)));
    return round === 1 ? { photoFabric: picked, title: own(picked), desc: ['신상 소품 만들기', '직접 만들어요'] } : { photoFabric: picked, title: '새로 온 원단들' };
  }, seen));
  assert.equal(seen.length, 2);
  assert.ok(seen[1].prompt.includes(`'${own(picked)}'`) && /새로 들어온 원단이 아니/.test(seen[1].prompt));
  assert.match(slotLines(seen[0].prompt).new.칸성격, /사진원단후보.*새로 들어온 원단이 아니/);
  const n = d.find((b) => b.slot === 'new');
  assert.equal(n.title, '새로 온 원단들'); assert.equal(n.photoFabric.id, picked);
});

await tt('사진 원단과 더보기 조건: 글이 사진 원단을 부르는데(벨루어) 소재 조건이 다른 원단(극세사·플리스)이면 그 원단을 맨 앞에 두고 나머지는 채우기로 옮긴다', async () => {
  const velour = siteFabrics.filter((f) => /벨루어/.test(f.name));
  assert.ok(velour.length >= 2);
  const write = (copy, materials) => copyAi((slot) => (slot === 'baby' ? { ...copy, photoFabric: velour[0].id, fabricQuery: { materials, thickness: '', colors: [], patterns: [], uses: ['의류'], avoid: [] } } : null));
  const baby = async (copy, materials) => (await planFabric(write(copy, materials), { photoFabrics: [...velour, ...siteFabrics.filter((f) => !velour.includes(f) && !f.materials.includes('극세사'))] })).find((b) => b.slot === 'baby');
  const a = await baby({ title: '부드러운 아기 벨루어' }, ['극세사', '플리스']);
  assert.equal(a.photoFabric.id, velour[0].id);
  assert.deepEqual(a.fabricQuery.materials, ['벨루어', '극세사']); // 사진 원단이 가진 소재(극세사)는 남긴다
  assert.equal(a.fabricQuery.fill[0], '플리스'); assert.equal(new Set(a.fabricQuery.fill).size, a.fabricQuery.fill.length);
  assert.ok(a.fabricQuery.avoid.includes('캔버스')); // 아기 칸 규칙은 그대로
  const b = await baby({ title: '우리 아기 담요' }, ['극세사', '플리스']); // 글이 그 원단을 부르지 않으면 그대로
  assert.deepEqual(b.fabricQuery.materials, ['극세사', '플리스']);
  const { followPhoto } = await import('./plan.mjs');
  const quilt = siteFabrics.find((f) => /누빔 니트$/.test(f.name)); // 조건이 이미 사진 원단과 맞으면 그대로 (니트 전체로 넓히지 않음)
  const q = { materials: ['누빔'], fill: ['기모'] };
  assert.deepEqual(followPhoto({ eyebrow: '', title: '누빔 니트 방석', desc: [], fabricQuery: q }, quilt), q);
});

await tt('아기 배너 더보기: 검정·차콜 원단은 뒤로 (순서만 바꾸고 빼지는 않는다)', async () => {
  const win = {};
  const vm = createRequire(import.meta.url)('node:vm');
  vm.runInNewContext(fsx.readFileSync(pathx.join('..', '웹사이트', 'js', 'banner-agent.js'), 'utf8'), { window: win, location: { href: 'http://x/', search: '' }, URL, URLSearchParams, console, setTimeout, clearTimeout, fetch: () => Promise.reject(new Error('x')) });
  const list = [{ id: 1, dbColor: '블랙' }, { id: 2, dbColor: '아이보리' }, { id: 3, dbColor: '차콜·블랙' }, { id: 4, dbColor: '블랙·화이트' }, { id: 5 }];
  assert.equal(win.BannerAgent.softFirst('baby', list).map((f) => f.id).join(), '2,4,5,1,3');
  assert.equal(win.BannerAgent.softFirst('season', list).map((f) => f.id).join(), '1,2,3,4,5');
  const main = fsx.readFileSync(pathx.join('..', '웹사이트', 'js', 'main.js'), 'utf8');
  assert.equal(main.split('softFirst(b.slot,').length - 1, 2); // 맞는 원단과 채우는 원단 모두
});

t('사진 원단: 이름의 색과 사진의 색이 다른 원단(아이보리라는데 사진은 검정·흰색)과 쓰지 않기로 한 원단은 조각이 없어 배너 사진에 나오지 않는다', () => {
  const skip = fsx.readFileSync('scripts/make_photo_fabrics.py', 'utf8').match(/^SKIP = \{([\s\S]*?)^\}/m)[1].match(/QL-\d+/g);
  assert.ok(skip.includes('QL-014040'));
  for (const id of skip) assert.equal(PF.fabricRef(id), null, id);
  assert.ok(!siteFabrics.some((f) => skip.includes(f.id)));
});

t('사진 원단: 무늬 한 칸이 조각 안에 다 보이지 않는 원단은 후보에서 빠진다 (큰 체크가 잔 체크로 그려지던 문제, 2026-12-15)', () => {
  const py = fsx.readFileSync('scripts/make_photo_fabrics.py', 'utf8');
  const table = (name) => new Map([...py.match(new RegExp(`^${name} = \\{([\\s\\S]*?)^\\}`, 'm'))[1].matchAll(/'(QL-\d+)': (\([^)]*\)|'[^']*')/g)].map((m) => [m[1], m[2]]));
  const [crop, wide, skip] = ['CROP', 'WIDE', 'SKIP'].map(table);
  const big = ['QL-051209', 'QL-019339', 'QL-026339', 'QL-038931', 'QL-060717']; // 체크·줄·꽃 하나가 사진보다 크거나 스티커에 가린 원단
  for (const id of big) { assert.ok(skip.has(id), `${id} 는 쓰지 않는 원단`); assert.equal(PF.fabricRef(id), null, id); }
  for (const slot of ['holiday', 'season', 'diy', 'baby', 'trend', 'search', 'new']) {
    const c = PF.photoCandidates(siteFabrics, { slot, season: seasonOf('2026-12-17'), theme: { fabrics: ['체크', '폴리에스터', '면'], patterns: ['체크'] }, week: '2026-12-17', limit: 60 });
    assert.ok(c.length > 0, slot);
    assert.ok(!c.some((f) => skip.has(f.id)), slot);
  }
  // 넓게 자른 원단은 조각이 있고, 한 원단이 두 표에 같이 있지 않다
  assert.ok(wide.size > 20);
  for (const id of wide.keys()) { assert.ok(PF.fabricRef(id), id); assert.ok(!crop.has(id) && !skip.has(id), `${id} 는 한 표에만`); }
  for (const id of crop.keys()) assert.ok(!skip.has(id), `${id} 는 한 표에만`);
  // 체크 한 칸이 다 들어가게 옆으로 넓힌 조각 (정사각형이면 칸이 잘린다)
  const size = (b) => { for (let i = 2; i < b.length;) { const m = b[i + 1]; if (m >= 0xc0 && m <= 0xc2) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)]; i += 2 + b.readUInt16BE(i + 2); } return [0, 0]; };
  for (const id of ['QL-045905', 'QL-061002', 'QL-055660']) { const [w, h] = size(PF.fabricRef(id)); assert.ok(w > h && w <= 256, `${id} ${w}x${h}`); }
  // 문서에 적은 조각 수가 실제와 같다
  const made = fsx.readdirSync(pathx.join('data', 'photo-fabrics')).filter((f) => f.endsWith('.jpg')).length;
  assert.ok(fsx.readFileSync('상태판.md', 'utf8').includes(`\`data/photo-fabrics/\`(${made}개`), `조각 ${made}개`);
});

t('사이트 설명: 배너 사진은 무늬 크기도 실제와 다를 수 있다고 알린다 (누빔·체크가 실제보다 크게 그려짐, 2026-12-15)', () => {
  const main = fsx.readFileSync(pathx.join('..', '웹사이트', 'js', 'main.js'), 'utf8');
  const note = main.match(/drawn: \{ tag: '사진 속 원단', title: '([^']+)'/)[1];
  assert.match(note, /무늬 크기/); assert.match(note, /색/);
  assert.equal(main.split(/photoKind\([^)]*\)\.title/).length - 1, 3); // 원단 카드 표시 + 근거 칸 + 광고 배너의 가게 칸이 같은 표(PHOTO_KINDS)의 말을 쓴다
  const like = main.match(/like: \{ tag: '([^']+)', title: '([^']+)'/); // 글로만 그린 예전 사진: 그 원단으로 만들었다고 하지 않는다
  assert.equal(like[1], '사진과 비슷한 원단'); assert.match(like[2], /똑같은 원단은 없어요/);
  assert.ok(!/실제 색·무늬는 조금 다를 수/.test(main));
});

t('중간 너비(961~1280px) 배너: 동그라미를 다 감추지 않고 사진 속 원단 하나는 이름표와 함께 보인다', () => {
  const css = fsx.readFileSync(pathx.join('..', '웹사이트', 'css', 'style.css'), 'utf8');
  const from = css.lastIndexOf('@media (min-width: 961px) and (max-width: 1280px)'); // 칸마다 다른 모양(sh-)의 규칙은 뒤쪽 묶음
  const mid = css.slice(from, css.indexOf('\n}', from));
  assert.match(mid, /\[data-look\^="sh-"\] \.hero-swatches:has\(\.is-photo\) \{ display: flex;/);
  assert.match(mid, /li:not\(\.is-photo\)[^{]*\{ display: none; \}/);
  assert.match(mid, /\.is-photo::after \{ content: attr\(data-tag\);/); // 이름표는 main.js 의 PHOTO_KINDS (사진 속 원단 · 사진과 비슷한 원단)
  assert.match(fsx.readFileSync(pathx.join('..', '웹사이트', 'js', 'main.js'), 'utf8'), /class="is-photo" data-tag="\$\{tag\}"/);
});

t('사이트 설명: ⑦ 칸의 사진 속 원단이 새 원단이 아니면 그렇다고 적고, 검색 칸은 "가장 많이 찾은 단어"라고 하지 않는다', () => {
  const main = fsx.readFileSync(pathx.join('..', '웹사이트', 'js', 'main.js'), 'utf8');
  assert.match(main, /slot === 'new' && !f\.isNew && !intro \? '[^']*새로 들어온 원단은 아니에요/);
  assert.ok(!/손님이 최근 가장 많이 찾은 단어/.test(main));
});

await tt('작은 틀의 넓은 사진: 글 자리를 비워 둔 쪽이 아니라 물건이 있는 쪽을 보여 준다 (⑦ 가방의 오른쪽이 잘리던 것)', async () => {
  const win = {};
  const vm = createRequire(import.meta.url)('node:vm');
  vm.runInNewContext(fsx.readFileSync(pathx.join('..', '웹사이트', 'js', 'banner-agent.js'), 'utf8'), { window: win, location: { href: 'http://x/', search: '' }, URL, URLSearchParams, console, setTimeout, clearTimeout, fetch: () => Promise.reject(new Error('x')) });
  const { LOOK_ROOMS } = await import('./text_room.mjs');
  const at = win.BannerAgent.wideFocus;
  // 사진 주문서(text_room.mjs)가 물건을 두라고 한 쪽과 같아야 한다
  for (const [look, room] of Object.entries(LOOK_ROOMS)) {
    if (/left half|on the left and upper/.test(room)) assert.equal(at(look), '0% 50%', look);
    else if (/on the right/.test(room)) assert.equal(at(look), '100% 50%', look);
    else if (/items centered|upper two thirds|lower half/.test(room)) assert.equal(at(look), '50% 50%', look);
    else assert.notEqual(at(look), '50% 50%', `${look}: 가운데는 비어 있음`);
  }
  assert.equal(at(''), '50% 50%'); assert.equal(at(undefined), '50% 50%');
  const main = fsx.readFileSync(pathx.join('..', '웹사이트', 'js', 'main.js'), 'utf8').replace(/\r\n/g, '\n');
  const pic = /function shapePicHTML\(s, lazy\) \{([\s\S]*?)\n  \}\n/.exec(main)[1];
  const draw = new Function('s', 'lazy', 'esc', 'PATTERNS', 'window', pic);
  const html = (s) => draw({ slot: 'new', room: 'leftcard', swatches: [], ...s }, '', String, {}, win);
  const posOf = (h, u) => [...h.matchAll(/<img[^>]*src="([^"]+)"[^>]*>/g)].filter((m) => m[1] === u).map((m) => /object-position:([^"]+)"/.exec(m[0])?.[1] ?? '');
  assert.deepEqual(posOf(html({ look: 'sh-tag', image: 'wide.jpg', photos: {} }), 'wide.jpg'), ['100% 50%', '100% 50%']); // 휴대폰 사진 + 액자
  assert.deepEqual(posOf(html({ look: 'sh-tag', image: 'wide.jpg', photos: { a: 'a.jpg' } }), 'a.jpg'), ['', '']); // 디자인 사진은 그대로
  assert.deepEqual(posOf(html({ look: 'sh-poster', room: 'right', image: 'wide.jpg', photos: {} }), 'wide.jpg'), ['0% 50%', '']); // 넓은 화면 포스터는 사진 전체
  assert.deepEqual(posOf(html({ look: 'sh-window', room: 'left', image: 'wide.jpg', photos: { a: 'a.jpg' } }), 'wide.jpg'), ['100% 50%']); // 작은 동그라미
  assert.match(main, /s\.room = s\.look;/); // 모양 이름으로 바뀌기 전의 배치를 남긴다
});

// ── 광고 가게 원단으로 배너 사진 그리기 (2026-12-15 사용자: "광고받은 가게의 원단이 배너에 사용되도록") ──
const AP = await import('./ad_photo.mjs');
const SF = await import('./site_fabrics.mjs');
const SR = await import('./search_rank.mjs');
const adOf = (storeId, slot, seat = 1) => ({ id: seat, storeId, seat, slot, storeName: storeId });
const storeIdOf = (id) => siteFabrics.find((f) => f.id === id)?.storeId;
const firstFree = () => { const used = new Set(); return (slot, ids) => { const id = ids.find((x) => !used.has(x)) ?? ids[0]; used.add(id); return id; }; };

await tt('광고 사진: 광고 칸의 사진 원단 후보는 그 가게 원단뿐이고, 배너 주제 소재에 맞는 것만. 다른 칸은 전처럼', async () => {
  const seen = [];
  const d = await planFabric(fabricAi(firstFree(), seen), { ads: [adOf('S05', 'season')] });
  const lines = slotLines(seen[0].prompt);
  const ids = lines.season.사진원단후보.map((c) => c.split(' ')[0]);
  assert.ok(ids.length > 0 && ids.every((id) => storeIdOf(id) === 'S05'), `${ids}`);
  const warm = seasonOf(fabricWeek).materials;
  assert.ok(ids.every((id) => siteFabrics.find((f) => f.id === id).materials.some((m) => warm.includes(m))), `${ids}`);
  const season = d.find((b) => b.slot === 'season');
  assert.equal(storeIdOf(season.photoFabric.id), 'S05');
  assert.equal(season.adStore, 'S05');
  assert.ok(new Set(lines.trend.사진원단후보.map((c) => storeIdOf(c.split(' ')[0]))).size > 1); // 광고가 아닌 칸은 여러 가게
  assert.ok(d.filter((b) => b.slot !== 'season').every((b) => b.adStore === undefined));
  // 사진 원단의 소재가 '더보기' 조건에도 들어 있어, 광고 원단이 배너 조건에 맞는 원단으로 나온다
  const f = siteFabrics.find((x) => x.id === season.photoFabric.id);
  assert.ok(season.fabricQuery.materials.some((m) => f.materials.includes(m) || f.name.includes(m)), `${season.fabricQuery.materials} / ${f.materials}`);
});

await tt('광고 사진: 그 칸 주제에 맞는 원단이 없는 가게는 맞는 다음 칸으로 (웹사이트 kj-ads.js 와 같은 순서), 광고가 없으면 예전과 같다', async () => {
  const quota = { name: 'x', json: async () => { throw new Error('quota'); } };
  const only = siteFabrics.filter((f) => f.storeId !== 'S02' || f.materials.includes('울') || f.materials.includes('울 혼방')); // 울만 파는 가게: ④ 아기 칸에는 못 쓴다
  const d = await planFabric(quota, { photoFabrics: only, ads: [adOf('S02', 'baby')] });
  const baby = d.find((b) => b.slot === 'baby');
  assert.equal(baby.adStore, undefined);
  assert.ok(!d.some((b) => b.slot === 'search' && b.adStore)); // ⑥ 칸은 광고 없음
  const at = d.filter((b) => b.adStore === 'S02');
  assert.equal(at.length, 1);
  assert.equal(storeIdOf(at[0].photoFabric.id), 'S02');
  const strip = (x) => JSON.stringify(x);
  assert.equal(strip(await planFabric(quota, { ads: [] })), strip(await planFabric(quota)));
});

await tt('광고 사진: 모든 가게·모든 광고 칸에서, AI 가 안 되는 날에도 광고 칸 사진은 그 가게 원단이고 칸끼리 원단이 겹치지 않는다', async () => {
  const quota = { name: 'x', json: async () => { throw new Error('quota'); } };
  for (const store of ['S01', 'S02', 'S03', 'S04', 'S05']) for (const slot of ['holiday', 'season', 'diy', 'baby', 'trend', 'new']) {
    const d = await planFabric(quota, { ads: [adOf(store, slot)] });
    const at = d.filter((b) => b.adStore);
    assert.ok(at.length <= 1, `${store} ${slot}`);
    for (const b of at) assert.equal(storeIdOf(b.photoFabric.id), store, `${store} ${slot} → ${b.slot}`);
    assert.equal(new Set(d.map((b) => b.photoFabric.id)).size, 7, `${store} ${slot}`);
  }
});

await tt('광고 사진: 고른 칸만 다시 만들 때도 광고 가게 원단으로. 원단을 지키는 부탁이면 지금 원단 그대로', async () => {
  const { fabricPlan } = await import('./redo.mjs');
  const other = siteFabrics.find((f) => f.storeId === 'S01' && f.materials.includes('누빔')) ?? siteFabrics.find((f) => f.storeId === 'S01');
  const all = [{ slot: 'season', photoFabric: { id: other.id } }, { slot: 'diy' }];
  const quota = { name: 'x', json: async () => { throw new Error('quota'); } };
  const fresh = await planFabric(quota, { ads: [adOf('S05', 'season')], redoFabric: fabricPlan({ season: '' }, all) });
  assert.equal(storeIdOf(fresh.find((b) => b.slot === 'season').photoFabric.id), 'S05');
  const keep = await planFabric(quota, { ads: [adOf('S05', 'season')], redoFabric: fabricPlan({ season: '가방끈을 초록색으로' }, all) });
  assert.equal(keep.find((b) => b.slot === 'season').photoFabric.id, other.id);
});

await tt('광고 사진: 사진 속 원단은 웹사이트에서도 그 배너 조건에 맞는 원단이고, 웹사이트도 그 배너에 광고를 붙인다', async () => {
  // 웹사이트가 배너 원단을 고르는 코드(main.js)를 그대로 꺼내 쓴다
  const main = fsx.readFileSync(pathx.join('..', '웹사이트', 'js', 'main.js'), 'utf8').replace(/\r\n/g, '\n');
  const code = main.slice(main.indexOf('  const RELATED_MAX = '), main.indexOf('  /** 에이전트 배너의 관련 원단·견본을'));
  const win = {};
  (await import('node:vm')).runInNewContext(fsx.readFileSync(pathx.join('..', '웹사이트', 'js', 'banner-agent.js'), 'utf8'), { window: win, location: { href: 'http://x/' }, document: {}, console, URL, fetch: async () => ({ ok: false }) });
  const catalog = JSON.parse(fsx.readFileSync(pathx.join('..', '웹사이트', 'data', 'catalog.json'), 'utf8'));
  const related = new Function('catalog', 'catalogState', 'window', `${code}\nreturn relatedFromCatalog;`)(catalog, 'ready', { BannerAgent: win.BannerAgent });
  const KJAds = createRequire(import.meta.url)(pathx.resolve('..', '웹사이트', 'js', 'kj-ads.js'));
  const quota = { name: 'x', json: async () => { throw new Error('quota'); } };
  const storeOf = (id) => catalog.fabrics.find((f) => f.id === id)?.storeId;
  let seen = 0;
  for (const week of ['2026-12-17', '2027-02-03', '2027-04-28', '2027-07-15', '2027-09-06']) {
    const sw = { week, themes: pickCalendarThemes(week, loadHolidays(week).items, rules) };
    for (const store of ['S01', 'S02', 'S03', 'S04', 'S05']) for (const slot of ['holiday', 'season', 'diy', 'baby', 'trend', 'new']) {
      const ads = [adOf(store, slot)];
      const d = await planFabric(quota, { ...sw, ads });
      const at = d.find((b) => b.adStore);
      if (!at) continue;
      const where = `${week} ${store} ${slot} → ${at.slot} ${at.photoFabric.id} ${at.photoFabric.name} / ${at.fabricQuery?.materials}`;
      const lists = d.filter((b) => b.fabricQuery && b.slot !== 'search').map((b) => ({ slot: b.slot, photo: b.photoFabric?.id, ...related({ slot: b.slot, related: relatedQuery(b) }, [], b.photoFabric) }));
      const mine = lists.find((x) => x.slot === at.slot);
      assert.ok(mine && mine.ids.slice(0, mine.matched).includes(at.photoFabric.id), where);
      const placed = KJAds.place(ads, lists.map((x) => ({ ...x, made: d.find((b) => b.slot === x.slot).adStore ?? null, photo: x.ids.slice(0, x.matched).includes(x.photo) ? x.photo : null })), storeOf);
      assert.equal(placed.bySlot[at.slot]?.ids[0], at.photoFabric.id, where);
      seen += 1;
    }
  }
  assert.ok(seen > 120, `${seen}`);
});

await tt('광고 사진: 맞은 소재(match)가 current.json 에 실리고, 글을 그대로 두는 다시 만들기에서도 남는다', async () => {
  const { bannerData } = await import('./site.mjs');
  const { keptBanner, keepWordsForColor } = await import('./redo.mjs');
  const b = { slot: 'season', label: '계절', eyebrow: 'e', title: 't', titleFont: 'sans', desc: [], pointColor: '#24324A', showMore: true, related: { materials: ['누빔'] }, image: 'hero.jpg', fabricShown: ['main'],
    photoFabric: { id: 'QL-1', name: '누빔 원단', store: '포근원단', match: '누빔' } };
  const out = bannerData({ banners: [b] }, '2026-12-17')[0];
  assert.deepEqual(out.photoFabric, { id: 'QL-1', name: '누빔 원단', store: '포근원단', shown: ['main'], match: '누빔' });
  assert.equal(bannerData({ banners: [{ ...b, photoFabric: { id: 'QL-1', name: 'n', store: 's' } }] }, '2026-12-17')[0].photoFabric.match, undefined); // 광고가 아닌 칸은 예전 모양 그대로
  assert.equal(keptBanner(out, '2026-12-17').photoFabric.match, '누빔');
  const again = keepWordsForColor([{ ...b, photoFabric: { id: 'QL-1', name: '누빔 원단', store: '포근원단', match: '기모' }, related: { materials: ['기모'] } }], { season: '배너 색을 파란색으로' }, [out], '2026-12-17')[0];
  assert.deepEqual([again.related.materials, again.photoFabric.match], [['누빔'], '누빔']);
});

await tt('광고 읽기: 이번 회차 광고만 쓰고, 못 읽거나 회차가 다르면 광고 없이 계속 만든다', async () => {
  const log = [];
  const answer = (body, ok = true) => async () => ({ ok, status: ok ? 200 : 503, json: async () => body });
  const ads = [adOf('S05', 'season')];
  const run = (fetchFn, round = 1) => AP.loadAds({ round, fetchFn, log: (m) => log.push(m), wait: async () => {} });
  assert.deepEqual(await run(answer({ today: '2026-12-17', round: 1, ads })), ads);
  assert.deepEqual(await run(answer({ today: '2026-12-15', round: 0, ads })), []); // 다른 회차: 칸이 다르다
  assert.deepEqual(await run(answer({ message: '없음' }, false)), []);
  assert.deepEqual(await run(answer({ ads: '이상한 답' })), []);
  assert.deepEqual(await run(async () => { throw new Error('network'); }), []);
  assert.equal(log.length, 4);
  let calls = 0;
  assert.deepEqual(await run(async () => { calls += 1; if (calls === 1) throw new Error('잠깐 끊김'); return { ok: true, json: async () => ({ round: 1, ads }) }; }), ads); // 한 번은 다시 해 본다
});

// ── 무조건 실제 데이터 · 광고 6곳 · 에이전트 검수 (2026-12-15 사용자) ──
t('실제 원단만: 배너가 쓰는 원단은 웹사이트 원단 500개이고, 자료를 못 읽으면 가상 원단으로 대신하지 않고 멈춘다', () => {
  const { items } = SF.siteFabrics();
  assert.equal(items.length, 500);
  assert.ok(items.every((f) => /^QL-/.test(f.id) && !f.demo && Array.isArray(f.materials) && f.store));
  assert.throws(() => SF.siteFabrics({ catalogFile: 'none.json' }), /가상 원단으로는 만들지 않아요/);
  for (const f of ['plan', 'site', 'render', 'recommend']) assert.ok(!/(demo-)?fabrics\.json'\)\.?items|readJson\('data\/(demo-)?fabrics/.test(fsx.readFileSync(`scripts/${f}.mjs`, 'utf8')), f);
});

t('⑦ 칸: 입고 날짜가 없는 실제 원단이면 새로 들어왔다고 하지 않고, 철에 맞는 원단을 회차마다 바꿔 소개한다', () => {
  const { items } = SF.siteFabrics();
  const a = pickNewTheme('2026-12-17', items, seasonOf('2026-12-17')); const b = pickNewTheme('2026-12-20', items, seasonOf('2026-12-20'));
  assert.equal(a.label, '이번에 소개하는 원단');
  assert.ok(a.intro && a.fabrics.length && a.fabricIds.length >= 3 && a.fabricIds.every((id) => items.some((f) => f.id === id)));
  assert.notDeepEqual(a.fabrics, b.fabrics);
  const draft = { slot: 'new', eyebrow: '새로 들어왔어요', title: '누빔 원단', titleFont: 'sans', desc: ['누빔 원단을', '살펴보세요'], pointColor: '#24324A', imagePrompt: 'x', designPrompts: [], fabricQuery: { materials: ['누빔'] } };
  assert.ok(checkDraft(draft, { theme: a, season: seasonOf('2026-12-17') }).errors.some((e) => /언제 들어온/.test(e)));
  assert.deepEqual(checkDraft({ ...draft, eyebrow: '이번에 소개해요' }, { theme: a, season: seasonOf('2026-12-17') }).errors, []);
});

t('⑥ 칸: 시연용으로 지어낸 검색 수로는 많이 찾는 원단을 정하지 않고 계절 원단으로', () => {
  assert.equal(SR.searchWordInfo('2026-12-17').from, 'season');
});

await tt('광고 6곳: 3일마다 모두 다른 배너로 옮겨 가고, 한 배너에 한 곳씩, 사진은 늘 그 가게의 실제 원단이다 (20회차)', async () => {
  const quota = { name: 'x', json: async () => { throw new Error('quota'); } };
  const six = siteFabrics.map((f, i) => (i % 6 ? f : { ...f, storeId: 'S06' })); // 지금 원단이 있는 가게는 5곳이라 시험용으로 여섯째 가게를 나눈다
  const stores = ['S01', 'S02', 'S03', 'S04', 'S05', 'S06'];
  let prev = {}; let recent = []; let placed = 0; let total = 0;
  for (let r = 1; r <= 20; r++) {
    const week = addDays('2026-12-14', r * 3);
    const ads = stores.map((s, k) => adOf(s, AP.AD_SLOTS[(k + r) % 6], k + 1));
    const themes = pickCalendarThemes(week, loadHolidays(week).items, rules);
    const d = await planFabric(quota, { week, themes, ads, photoFabrics: six, recentFabrics: recent, previousAds: prev, fabrics: SF.siteFabrics().items });
    const at = {};
    for (const b of d) {
      if (!b.memorial) assert.ok(b.photoFabric && PF.fabricRef(b.photoFabric.id), `${week} ${b.slot}`);
      assert.deepEqual(b.errors, [], `${week} ${b.slot}`);
      if (!b.adStore) continue;
      assert.equal(six.find((f) => f.id === b.photoFabric.id).storeId, b.adStore);
      assert.ok(!at[b.adStore] && b.slot !== 'search'); at[b.adStore] = b.slot;
    }
    for (const s of stores) if (at[s]) assert.notEqual(at[s], prev[s], `${week} ${s} 가 또 ${at[s]}`);
    placed += Object.keys(at).length; total += themes.holiday.memorial ? 5 : 6;
    prev = at; recent = [...d.map((b) => b.photoFabric?.id).filter(Boolean), ...recent].slice(0, 56);
  }
  assert.ok(placed >= total - 2, `${placed}/${total}`);
});

t('검수: AI 가 본 색·무늬를 실제 원단 자료와 코드가 맞춰 본다 (비슷한 색은 통과)', () => {
  const f = (photoColors, patterns) => ({ photoColors, patterns });
  assert.match(PF.seenMismatch(f(['블랙'], ['헤링본']), { colors: ['브라운'], pattern: '무지' }), /블랙 색인데 사진은 브라운/); // 통과시켰던 실수
  assert.match(PF.seenMismatch(f(['화이트'], ['무지']), { colors: ['노랑'], pattern: '무지' }), /노랑/);
  assert.equal(PF.seenMismatch(f(['아이보리'], ['무지']), { colors: ['베이지'], pattern: '무지' }), '');
  assert.match(PF.seenMismatch(f(['레드'], ['체크']), { colors: ['레드'], pattern: '무지' }), /무늬인데/);
  assert.match(PF.seenMismatch(f(['레드'], ['무지']), { colors: ['레드'], pattern: '체크' }), /무늬가 없는데/);
  assert.equal(PF.seenMismatch(f(['레드'], ['체크']), { colors: ['레드', '블랙'], pattern: '체크' }), '');
  assert.equal(PF.seenMismatch(f(['블랙'], ['헤링본']), undefined), '');
});

await tt('검수: AI 가 통과시켜도 적은 색이 원단과 다르면 다시 그리고, 이상한 글은 규칙표 문구로 바꾸며, 관리자가 부탁한 글은 사람에게 알린다', async () => {
  const { reviewBanners } = await import('./review.mjs');
  const f = siteFabrics.find((x) => x.photoColors.join() === '블랙');
  const ans = (colors, copy = { ok: true, note: '' }) => JSON.stringify({ photos: [{ key: 'main', ok: true, problems: [], note: '좋아요', seen: { colors, pattern: '그 밖의 무늬' } }], copy });
  const run = async (b, list) => { let redrawn = 0; await reviewBanners({ ai: { name: 'x', json: async () => list.shift() }, banners: [b], dir: '/x', readFile: () => Buffer.from('a'), writeFile: () => {}, redrawWide: async () => { redrawn++; return Buffer.from('b'); } }); return redrawn; };
  const mk = (x = {}) => ({ slot: 'diy', label: 'DIY', eyebrow: 'e', title: '보나 벨루어', desc: ['a', 'b'], imagePrompt: 'bag.', image: 'images/diy.jpg', imageSource: 'cloudflare', photoFabric: { id: f.id, name: f.name }, fabricShown: ['main'], safeCopy: { eyebrow: '이번엔', title: '누빔 방석', desc: ['c', 'd'] }, ...x });
  let b = mk();
  assert.equal(await run(b, [ans(['브라운']), ans(['블랙'])]), 1);
  assert.ok(b.image && b.review.photos.main.ok);
  b = mk();
  await run(b, [ans(['브라운']), ans(['브라운'])]);
  assert.equal(b.image, undefined); // 끝내 다르면 사진을 빼고 실제 원단 사진을 보여 준다
  b = mk();
  await run(b, [ans(['블랙'], { ok: false, note: '없는 말이에요' })]);
  assert.equal(b.title, '누빔 방석'); assert.ok(b.review.copy.fixed && !b.review.look);
  b = mk({ redoNote: '제목을 바꿔 줘' });
  await run(b, [ans(['블랙'], { ok: false, note: '없는 말이에요' })]);
  assert.equal(b.title, '보나 벨루어'); assert.match(b.review.look[0], /없는 말/);
});

t('글과 원단: 사진 속 원단에 없는 소재·색, 혼방 원단에 순면이라고 쓰면 걸린다 (2026-12-15 실제 AI 시험에서 나온 실수)', () => {
  const words = [...new Set(siteFabrics.flatMap((f) => f.materials))];
  const of = (id) => siteFabrics.find((f) => f.id === id);
  assert.match(PF.copyMismatch('클래식 누빔 쿠션 고급스러운 헤링본 누빔으로', of('QL-014043'), words)[0], /'누빔' 원단이 아니에요/);
  assert.match(PF.copyMismatch('순면 포근 누빔 니트', of('QL-042002'), words)[0], /'순면' 같은 말은/);
  assert.deepEqual(PF.copyMismatch('베이지 누빔 스트라이프', of('QL-039061'), words), []);
  assert.deepEqual(PF.copyMismatch('레드 체크 순면 원단으로', of('QL-041868'), words), []);
  assert.match(PF.copyMismatch('포근한 네이비 체크', of('QL-041868'), words)[0], /'네이비' 같은 말은/);
});

t('자료의 색과 견본 사진의 색이 다른 원단은 배너에 쓰지 않는다', () => {
  const bad = PF.colorMismatch();
  const all = SF.siteFabrics().items;
  assert.ok(bad.length >= 20 && bad.every((id) => all.some((f) => f.id === id)));
  assert.ok(!siteFabrics.some((f) => bad.includes(f.id)));
});

t('이름(Sherpa)과 실물 결이 다른 원단은 사진 주문서를 실물대로 바꾼다 (2026-12-16)', () => {
  const looks = PF.photoLooks();
  const all = SF.siteFabrics().items;
  assert.ok(looks.length && looks.every((x) => all.some((f) => f.id === x.id && f.name === x.name) && PF.fabricRef(x.id)));
  const look = (id) => looks.find((x) => x.id === id).look;
  assert.equal(PF.withRealLook('ivory polyester sherpa fabric, made into a cozy winter vest, warm wool knit throw', 'QL-041377'), `${look('QL-041377')}, made into a cozy winter vest, warm wool knit throw`);
  assert.equal(PF.withRealLook('A vest sewn from Embossed Beige Polyester Geometric Sherpa fabric, a chair', 'QL-035834'), `A vest sewn from ${look('QL-035834')}, a chair`);
  assert.equal(PF.withRealLook('a folded blanket on a chair', 'QL-041377'), `${look('QL-041377')}. a folded blanket on a chair`);
  const once = PF.withRealLook('sherpa vest', 'QL-041377');
  assert.equal(PF.withRealLook(once, 'QL-041377'), once); // 두 번 거쳐도 그대로
  assert.equal(PF.withRealLook('beige sherpa fabric vest', 'QL-027288'), 'beige sherpa fabric vest'); // 진짜 양털은 그대로
  assert.equal(PF.withRealLook('navy tweed coat', undefined), 'navy tweed coat');
});

await tt('⑥ 칸: 손님이 실제로 검색한 원단으로 고른다. 적게 찾았거나 사진 만들 원단이 없거나 못 읽으면 계절로 (2026-12-17)', async () => {
  const SL = await import('./search_live.mjs');
  const photoFabrics = [{ materials: ['기모', '데님'] }];
  const weeks = ['2026-12-04', '2026-12-11'];
  const data = { weeks, rows: [{ word: '캐시미어', counts: [0, 90] }, { word: '데님', counts: [2, 9] }, { word: '기모', counts: [1, 4] }] };
  const got = await SL.loadSearches({ photoFabrics, fetchFn: async () => new Response(JSON.stringify(data)) });
  assert.deepEqual(got.rows.map((r) => r.word), ['데님']);
  assert.deepEqual(SR.searchWordInfo('2026-12-17', { data: got }), { word: '데님', from: 'search' });
  assert.deepEqual(SR.searchWordInfo('2026-12-17', { data: { weeks: weeks.slice(1), rows: [{ word: '데님', counts: [9] }] } }), { word: '데님', from: 'search' }); // 세기 시작한 첫 주
  for (const fetchFn of [async () => new Response('', { status: 503 }), async () => { throw new Error('끊김'); }, async () => new Response('{}'), async () => new Response(JSON.stringify({ weeks: [], rows: [] }))]) {
    assert.equal(await SL.loadSearches({ photoFabrics, fetchFn }), null);
  }
  const { slotBasis } = await import('./site.mjs');
  const basis = slotBasis({ slot: 'search', theme: '데님' }, { searchWord: '데님', searchFrom: 'search', searches: got }, '2026-12-17', { recent: [] });
  assert.deepEqual([basis.via, basis.rank, basis.demo, basis.counts], ['search', 1, false, [2, 9]]);
  assert.equal(slotBasis({ slot: 'search', theme: '데님' }, { searchWord: '데님', searchFrom: 'search', searchBasis: basis }, '2026-12-17', { recent: [] }), basis);
});

await tt('⑥ 칸만 다시 만들기: 계절로 골랐던 칸을 새로 만들 때 손님 검색 자료가 있으면 검색으로 고른다 (2026-12-17)', async () => {
  const { keptSearch } = await import('./redo.mjs');
  const season = { via: 'season', word: '플리스' }, search = { via: 'search', word: '데님' };
  assert.equal(keptSearch(season, { search: '' }, 'search'), null); // 새로 → 손님 검색으로
  assert.equal(keptSearch(season, { search: '' }, 'season'), season); // 검색 자료가 없으면 그대로
  assert.equal(keptSearch(season, { baby: '' }, 'search'), season); // 다른 칸만 고치면 그대로
  assert.equal(keptSearch(season, { search: '조금 더 밝게' }, 'search'), season); // 일부만 고치는 부탁이면 원단 그대로
  assert.equal(keptSearch(search, { search: '' }, 'search'), search); // 이미 검색으로 고른 칸은 순위가 바뀌어도 그대로
  assert.equal(keptSearch(undefined, { search: '' }, 'search'), null);
});

await tt('다시 만들기: 기다리는 배너가 없어도 이번 회차 배너에서 나머지 칸을 가져오고, 없으면 7칸 모두 새로 만든다고 먼저 묻는다 (2026-12-17)', async () => {
  const { planRedo } = await import('../../api/admin/redo.mjs');
  const period = '2026-12-17', old = { week: '2026-12-14' }, now = { week: period };
  const slots = { season: '' };
  // 승인을 기다리는 배너가 먼저다 (그 배너는 거절로 닫는다)
  assert.deepEqual(planRedo({ period, waiting: { runId: 7 }, live: old, preview: now }, { runId: 7 }, slots), { from: 'preview', reject: 7, label: 'preview:season' });
  // 이번 회차를 이미 올렸으면 사이트 배너에서
  assert.deepEqual(planRedo({ period, waiting: null, live: now, preview: now }, {}, slots), { from: 'live', reject: null, label: 'live:season' });
  // [모두 취소]했거나 다시 만들기가 실패한 뒤: 사이트는 지난 회차라도 이번 회차 미리보기에서
  assert.deepEqual(planRedo({ period, waiting: null, live: old, preview: now }, {}, { season: '', diy: 'x' }), { from: 'preview', reject: null, label: 'preview:season,diy' });
  // 이번 회차 배너가 어디에도 없으면 묻지 않고 7칸을 새로 만들지 않는다
  const none = { period, waiting: null, live: old, preview: old };
  assert.equal(planRedo(none, {}, slots).error, 'all');
  assert.match(planRedo(none, {}, slots).message, /7칸 모두/);
  assert.deepEqual(planRedo(none, { all: true }, slots), { from: 'live', reject: null, label: '' });
  // 오래된 화면에서 누르면: 그새 바뀐 배너를 건드리지 않는다
  assert.equal(planRedo({ period, waiting: { runId: 8 }, live: old, preview: now }, { runId: 7 }, slots).error, 'state');
  // 실행 이름에 다시 만드는 칸을 남긴다 → 관리자 화면이 읽는다
  const S = (await import('node:module')).createRequire(import.meta.url)('../../api/_banner_state.cjs');
  assert.deepEqual(S.parseRedoTitle('배너 다시 만들기 preview:season,diy'), { from: 'preview', slots: ['season', 'diy'] });
  assert.equal(S.parseRedoTitle('배너 만들기 (3일마다)'), null);
  assert.equal(S.parseRedoTitle(undefined), null);
  const yml = fsx.readFileSync(pathx.join('..', '.github', 'workflows', 'banner-weekly.yml'), 'utf8');
  assert.match(yml, /^run-name: .*inputs\.redo_label.*'배너 다시 만들기 \{0\}'.*'배너 만들기 \(3일마다\)'/m);
  assert.match(yml, /redo_label:\r?\n\s+description/);
});

await tt('관리자 화면: 몇 칸을 다시 만드는 동안 그 칸만 비우고 나머지 새 배너는 계속 보여 준다 (2026-12-17)', async () => {
  const K = (await import('node:module')).createRequire(import.meta.url)('../../웹사이트/js/kj-admin-kwon.js');
  const period = '2026-12-17', live = { week: '2026-12-14', banners: [] }, preview = { week: period, banners: [] };
  const making = (redo) => ({ id: 9, redo });
  assert.deepEqual(K.newSide({ period, live, preview, waiting: null, making: making({ from: 'preview', slots: ['season'] }) }), { data: preview, mode: 'preview', redoing: ['season'] });
  const live2 = { week: period, banners: [] };
  assert.deepEqual(K.newSide({ period, live: live2, preview: live, waiting: null, making: making({ from: 'live', slots: ['new'] }) }), { data: live2, mode: 'live', redoing: ['new'] });
  assert.equal(K.newSide({ period, live, preview, waiting: null, making: making(null) }), null); // 7칸 모두 새로 만드는 중
  assert.equal(K.newSide({ period, live, preview: live, waiting: null, making: making({ from: 'preview', slots: ['season'] }) }), null); // 지난 회차는 보여 주지 않는다
  assert.deepEqual(K.newSide({ period, live, preview, waiting: { week: period }, making: null }), { data: preview, mode: 'preview', redoing: [] });
  assert.equal(K.newSide({ period, live, preview: live, waiting: { week: period }, making: null }), null);
  assert.equal(K.newSide({ period, live, preview, waiting: null, making: null }), null); // 취소한 배너는 다시 보여 주지 않는다
});

await tt("다시 만들기: 그대로 둔 칸은 '고른 이유'(basis)도 그대로 (2026-12-17 행사·DIY 칸 이유가 지워짐)", async () => {
  const { keptBanner } = await import('./redo.mjs');
  const basis = { via: 'calendar', event: '크리스마스 레드 체크', words: { materials: ['면'] }, sources: [] };
  const kept = keptBanner({ slot: 'holiday', title: '따스한 체크', desc: ['a'], image: '2026-12-17/images/holiday.jpg', basis }, '2026-12-17');
  const site = await import('./site.mjs');
  const make = (b) => site.bannerData({ week: '2026-12-17', trends: null, banners: [b] }, '2026-12-17')[0].basis;
  assert.deepEqual(make(kept), basis);
  assert.notDeepEqual(make({ ...kept, kept: undefined }), basis); // 새로 만든 칸은 새로 맞춘다
});

console.log(`\n${n}개 통과`);
