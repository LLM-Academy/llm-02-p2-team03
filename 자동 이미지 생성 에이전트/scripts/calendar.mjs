// 달력 판단: 실행 날짜와 공휴일 목록으로 ①~④ 칸의 주제를 정한다. AI 없음.
// 실행: '자동 이미지 생성 에이전트' 폴더에서 `npm run themes -- 2026-12-21`
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, readJson, addDays, daysBetween, periodStart, monthDay, inMonthDayRange, todayKst, CYCLE_DAYS, CYCLE_ANCHOR } from './lib.mjs';

/** 배너 7칸 (2026-12-11 사용자 요청: 행사·계절·DIY·아기 엄마·패션 트렌드·손님 검색 + 작성자가 더한 '새로 들어온 원단'). 순서와 id 는 바꾸지 않는다. */
export const SLOTS = [
  { slot: 'holiday', label: '행사·기념일' },
  { slot: 'season', label: '계절 원단' },
  { slot: 'diy', label: 'DIY 추천' },
  { slot: 'baby', label: '아기 엄마' },
  { slot: 'trend', label: '패션 트렌드' },
  { slot: 'search', label: '손님이 많이 찾는 원단' },
  { slot: 'new', label: '새로 들어온 원단' },
];
export const NEW_DAYS = 28; // 이번 주 월요일 기준 며칠 안에 들어온 원단을 '새로 들어온' 것으로 본다
const LABEL = Object.fromEntries(SLOTS.map((s) => [s.slot, s.label]));

export function loadRules() {
  return {
    season: readJson('rules/season.json'),
    events: readJson('rules/events.json'),
    school: readJson('rules/school.json'),
    diy: readJson('rules/diy.json'),
  };
}

/** rules/holidays_<해>.json 에서 그 주의 해와 다음 해 공휴일을 읽는다. 없는 해는 missing 에 담는다. */
export function loadHolidays(week) {
  const year = Number(week.slice(0, 4));
  const items = [];
  const missing = [];
  for (const y of [year, year + 1]) {
    const file = path.join(ROOT, 'rules', `holidays_${y}.json`);
    if (fs.existsSync(file)) items.push(...JSON.parse(fs.readFileSync(file, 'utf8')).items);
    else missing.push(y);
  }
  return { items, missing };
}

/** 실행 날짜 + leadDays 가 든 달의 계절 (바뀌기 2주 전부터 다음 계절) */
export function seasonFor(week, seasonRules) {
  const month = Number(addDays(week, seasonRules.leadDays).slice(5, 7));
  const found = seasonRules.seasons.find((s) => s.months.includes(month));
  if (!found) throw new Error(`계절표에 ${month}월이 없습니다`);
  return found;
}

/** 행사표의 행사마다 week 이후 가장 이른 날짜. 가까운 순. */
function upcomingEvents(week, holidays, events) {
  const year = Number(week.slice(0, 4));
  const found = [];
  for (const ev of events) {
    const dates = holidays.filter((h) => ev.kasiNames.includes(h.name)).map((h) => h.date);
    if (ev.fixed) dates.push(`${year}-${ev.fixed}`, `${year + 1}-${ev.fixed}`);
    const next = dates.filter((d) => d >= week).sort()[0];
    if (next) found.push({ ev, date: next, daysLeft: daysBetween(week, next) });
  }
  return found.sort((a, b) => a.daysLeft - b.daysLeft || a.ev.id.localeCompare(b.ev.id));
}

function eventTheme({ ev, date, daysLeft }, extra) {
  const memorial = ev.kind === 'memorial';
  return {
    slot: 'holiday', label: LABEL.holiday, theme: ev.name, eventId: ev.id, date, daysLeft,
    scene: ev.scene, fabrics: ev.fabrics, colors: ev.colors ?? [], memorial, showMore: !memorial, early: false, ...extra, // colors: 행사 색 (2026-12-14)
  };
}

/** ① 칸: 기리는 날(이번 주) → 4주 안 판매 행사 → 6주 안(미리 준비) → 시즌 행사 → 가장 가까운 판매 행사(미리 준비) */
export function pickHolidayTheme(week, holidays, eventRules) {
  const upcoming = upcomingEvents(week, holidays, eventRules.events);

  const memorial = upcoming.find((u) => u.ev.kind === 'memorial' && u.daysLeft <= 6);
  if (memorial) return eventTheme(memorial, { source: 'memorial' });

  const sales = upcoming.filter((u) => u.ev.kind === 'sale');
  const near = sales.find((u) => u.daysLeft <= eventRules.windowDays);
  if (near) return eventTheme(near, { source: 'event' });
  const soon = sales.find((u) => u.daysLeft <= eventRules.earlyWindowDays);
  if (soon) return eventTheme(soon, { early: true, source: 'event' });

  const md = monthDay(week);
  const seasonal = eventRules.seasonEvents.find((s) => inMonthDayRange(md, s.from, s.to));
  if (seasonal) {
    return {
      slot: 'holiday', label: LABEL.holiday, theme: seasonal.name, eventId: seasonal.id,
      scene: seasonal.scene, fabrics: seasonal.fabrics, colors: seasonal.colors ?? [], memorial: false, showMore: true, early: false, source: 'season-event',
    };
  }

  if (sales[0]) return eventTheme(sales[0], { early: true, source: 'nearest' });
  throw new Error(`${week} 주의 ① 칸에 걸 행사가 없습니다. rules/events.json 을 확인하세요.`);
}

/** ③ 칸: 기간 안의 학교 행사, 없으면 가장 가까운 다음 행사(미리 준비) */
export function pickSchoolTheme(week, schoolRules) {
  const md = monthDay(week);
  const make = (ev, early, daysLeft) => ({
    slot: 'school', label: '졸업·입학', theme: ev.name, eventId: ev.id,
    scene: ev.scene, fabrics: ev.fabrics, colors: ev.colors ?? [], memorial: false, showMore: true, early, // colors: 행사 색 (2026-12-15)
    ...(early ? { daysLeft } : {}), source: 'school',
  });

  const now = schoolRules.events.find((ev) => inMonthDayRange(md, ev.from, ev.to));
  if (now) return make(now, false);

  const year = Number(week.slice(0, 4));
  const next = schoolRules.events
    .map((ev) => {
      let start = `${year}-${ev.from}`;
      if (start < week) start = `${year + 1}-${ev.from}`;
      return { ev, daysLeft: daysBetween(week, start) };
    })
    .sort((a, b) => a.daysLeft - b.daysLeft)[0];
  return make(next.ev, true, next.daysLeft);
}

/** ① 칸 최종: 공휴일·기념일과 학교 행사를 함께 본다.
 *  기리는 날·4주 안 판매 행사 → 졸업·입학 기간 → 6주 안 미리 준비·시즌 행사 → 소풍·방학 → 가장 가까운 판매 행사 */
export function pickEventTheme(week, holidays, rules) {
  const holiday = pickHolidayTheme(week, holidays, rules.events);
  if (holiday.source === 'memorial' || (holiday.source === 'event' && !holiday.early)) return holiday;
  const school = pickSchoolTheme(week, rules.school);
  const main = rules.school.events.find((e) => e.id === school.eventId)?.main;
  const asEvent = { ...school, slot: 'holiday', label: LABEL.holiday };
  if (!school.early && main) return asEvent; // 졸업·입학 기간
  if (holiday.source !== 'nearest') return holiday; // 미리 준비·시즌 행사
  if (!school.early) return asEvent; // 그 밖의 학교 행사(소풍·방학)는 걸 행사가 없을 때만
  return holiday;
}

/** ③ DIY 칸: 계절 만들기 거리를 주마다 차례로 */
export function pickDiyTheme(week, season, diyRules, avoidFabrics = []) {
  // 그 주에 쓸 수 있는 만들기(기간이 있는 것은 그 기간만) 중 주마다 하나씩 돌린다. 지난주와 같으면 다음 것
  // ① 행사 칸과 재료가 똑같은 만들기는 뺀다('더보기'가 같은 목록이 됨, 2026-12-13: 크리스마스 주 오너먼트). 다 빠지면 그대로
  const key = (l) => [...new Set(l ?? [])].sort().join('|');
  const inRange = (w) => (diyRules.projects[season.name] ?? []).filter((p) => !p.from || inMonthDayRange(monthDay(w), p.from, p.to));
  const allowed = (w) => { const l = inRange(w); const k = avoidFabrics.length ? key(avoidFabrics) : null; const r = k ? l.filter((p) => key(p.fabrics) !== k) : l; return r.length ? r : l; };
  const n = (w) => Math.floor(daysBetween(CYCLE_ANCHOR, w) / CYCLE_DAYS);
  const at = (w, k = 0) => { const l = allowed(w); return l.length ? l[(((n(w) + k) % l.length) + l.length) % l.length] : null; };
  // 정해진 첫 회차(CYCLE_ANCHOR)부터 차례로 정해 와서, 바로 전 회차와 겹치지 않게 (어느 회차에 물어도 같은 답)
  let prev = null;
  let p = null;
  for (let back = Math.max(0, Math.min(n(week), 400)); back >= 0; back--) {
    const w = addDays(week, -CYCLE_DAYS * back);
    let cur = at(w);
    if (cur && prev && cur.id === prev.id && allowed(w).length > 1) cur = at(w, 1);
    prev = cur;
    p = cur;
  }
  if (!p) throw new Error(`rules/diy.json 에 ${season.name} 만들기가 없어요`);
  return {
    slot: 'diy', label: LABEL.diy, theme: p.name, projectId: p.id, season: season.name, scene: p.scene,
    fabrics: p.fabrics, thickness: season.thickness, memorial: false, showMore: true, early: false, source: 'diy',
  };
}

/** ⑦ 새로 들어온 원단: 지난 NEW_DAYS 일 안에 가게에 들어온 원단 (품절·숨김 빼고) */
export function newArrivals(week, fabrics, days = NEW_DAYS, min = 3) {
  return newArrivalsInfo(week, fabrics, days, min).items;
}
/**
 * stale: 4주 안에 들어온 원단이 min 개보다 적어서 예전 원단으로 채웠는지.
 * 그때는 '새로 들어온'이라고 하지 않고 '최근에 들어온'으로 말한다 (2026-12-11 점검: 옛 원단을 새 원단처럼 보여 줌).
 */
export function newArrivalsInfo(week, fabrics, days = NEW_DAYS, min = 3) {
  // 이 회차 마지막 날까지 들어온 원단만 (3일마다로 바꾼 뒤 남아 있던 '일주일(+6일)' 기준을 고침, 2026-12-11)
  const until = addDays(week, CYCLE_DAYS - 1);
  const ok = fabrics.filter((f) => f.addedAt && f.addedAt <= until && !f.soldOut && !f.hidden);
  const recent = ok.filter((f) => f.addedAt >= addDays(week, -days));
  if (recent.length >= min) return { items: recent, stale: false };
  // 4주 안에 들어온 게 적으면 가장 최근에 들어온 원단 6개
  return { items: ok.sort((a, b) => b.addedAt.localeCompare(a.addedAt)).slice(0, 6), stale: true };
}

/**
 * ⑦ 실제 원단 자료에는 입고 날짜가 없다 → '새로 들어온'이라고 지어내지 않고, 철에 맞는 실제 원단을 회차마다 돌아가며 소개한다
 * (2026-12-15 사용자: "무조건 실제 데이터"). 자료에 addedAt 이 생기면 저절로 예전처럼 새 원단을 소개한다.
 */
export const INTRO_LABEL = '이번에 소개하는 원단';
function introTheme(week, fabrics, season) {
  const words = season.materials ?? [];
  const round = Math.floor(daysBetween(CYCLE_ANCHOR, week) / CYCLE_DAYS);
  const live = fabrics.filter((f) => !f.soldOut && !f.hidden);
  const of = (w) => live.filter((f) => (f.materials ?? []).includes(w));
  const stocked = words.filter((w) => of(w).length >= 3);
  const materials = stocked.map((_, i) => stocked[(i + Math.max(0, round)) % stocked.length]).slice(0, 2); // 회차마다 다른 소재부터
  return {
    slot: 'new', label: INTRO_LABEL, theme: '이번 회차에 소개하는 원단', intro: true, stale: false,
    fabrics: materials, fabricIds: [...new Set(materials.flatMap((w) => of(w).map((f) => f.id)))],
    thickness: season.thickness, memorial: false, showMore: true, early: false, source: 'intro', scene: '',
  };
}

export function pickNewTheme(week, fabrics, season) {
  if (fabrics.length && !fabrics.some((f) => f.addedAt)) return introTheme(week, fabrics, season);
  const { items, stale } = newArrivalsInfo(week, fabrics);
  const materials = [...new Set(items.flatMap((f) => f.materials))];
  return {
    slot: 'new', label: stale ? '최근 들어온 원단' : LABEL.new, theme: stale ? '최근에 가게에 들어온 원단 (이번 달 새 원단은 아직 없음)' : '이번 주 새로 들어온 원단', stale,
    fabrics: materials, fabricIds: items.map((f) => f.id),
    thickness: season.thickness, memorial: false, showMore: true, early: false, source: 'new',
    scene: items.slice(0, 6).map((f) => f.name).join(', '),
  };
}

/**
 * ①~④ 칸 주제. ⑤ 트렌드와 ⑥ 검색은 데이터가 있어야 해서 4·6단계에서 정한다.
 * @param {string} date 회차 첫날 (CLI 가 periodStart 로 맞춰서 준다)
 * @param {{date:string,name:string}[]} holidays 그 해와 다음 해 공휴일
 * @param {{season:object,events:object,school:object}} rules loadRules() 결과
 */
export function pickCalendarThemes(date, holidays, rules) {
  const week = date;
  const s = seasonFor(week, rules.season);
  const holiday = pickEventTheme(week, holidays, rules);
  return {
    week,
    holiday,
    season: {
      slot: 'season', label: LABEL.season, theme: `${s.name} 원단`, season: s.name, scene: null,
      fabrics: s.materials, colors: s.colors, thickness: s.thickness,
      memorial: false, showMore: true, early: false, source: 'season',
    },
    school: pickSchoolTheme(week, rules.school), // ① 칸에 합쳐 쓰고, 참고용으로 남긴다
    diy: pickDiyTheme(week, s, rules.diy, holiday && !holiday.memorial ? holiday.fabrics ?? [] : []),
    baby: {
      slot: 'baby', label: LABEL.baby, theme: `${s.name} 아기 원단`, season: s.name, scene: null,
      fabrics: s.babyMaterials, thickness: s.thickness,
      memorial: false, showMore: true, early: false, source: 'season',
    },
  };
}

// ── 명령줄: 그 주의 ①~④ 주제를 보여준다 ──
function describe(theme) {
  const parts = [theme.theme];
  if (theme.memorial) parts.push('(기념 배너, 더보기 없음)');
  else if (theme.early) parts.push(`(미리 준비${theme.daysLeft !== undefined ? `, ${theme.daysLeft}일 남음` : ''})`);
  else if (theme.daysLeft !== undefined) parts.push(`(${theme.daysLeft}일 남음)`);
  if (theme.scene) parts.push(`\n      장면: ${theme.scene}`);
  if (theme.fabrics?.length) parts.push(`\n      원단: ${theme.fabrics.join(', ')}`);
  if (theme.thickness) parts.push(` · 두께: ${theme.thickness}`);
  if (theme.colors?.length) parts.push(` · 색: ${theme.colors.join(', ')}`);
  return parts.join(' ');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const date = process.argv[2] ?? todayKst();
  const week = periodStart(date);
  const { items, missing } = loadHolidays(week);
  if (missing.length) {
    console.log(`※ rules/holidays_${missing.join('.json, rules/holidays_')}.json 이 없어 양력으로 날짜가 정해진 행사만 봅니다. (2단계에서 받습니다)\n`);
  }
  const r = pickCalendarThemes(date, items, loadRules());
  console.log(`${r.week} 주 (${r.week} ~ ${addDays(r.week, 6)})\n`);
  const marks = ['①', '②', '③', '④', '⑤', '⑥', '⑦'];
  SLOTS.forEach((s, i) => {
    const theme = r[s.slot];
    const text = theme ? describe(theme)
      : s.slot === 'trend' ? 'AI 가 이번 주 트렌드를 읽고 정합니다'
        : s.slot === 'new' ? '가게에 새로 들어온 원단으로 정합니다'
          : '검색 데이터로 정합니다';
    console.log(`${marks[i]} ${s.label}: ${text}`);
  });
}
