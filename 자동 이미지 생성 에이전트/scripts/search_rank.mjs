// 6단계: ⑥ '손님이 많이 찾는 원단' 칸의 단어 고르기.
// 지난 4주 동안 검색 수가 가장 많이 늘어난 단어. 지난 2주 배너에 쓴 단어는 빼서 같은 배너가 계속 나오지 않게 한다.
// 데이터: data/search_counts.json (시연용 가상 데이터)
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, readJson, CYCLE_DAYS } from './lib.mjs';
import { seasonFor } from './calendar.mjs';

export const DEFAULT_SEARCH_WORD = '누빔';

/**
 * 이 계절에 맞지 않는 단어인지: 다른 계절 표에만 있고 이번 계절 표에는 없는 소재·무늬 (여름의 누빔, 겨울의 린넨).
 * 어느 계절 표에도 없는 단어(벨벳 등)는 계절을 타지 않는 것으로 본다. (2026-12-11 점검: 여름에도 누빔이 뽑힘)
 */
export function outOfSeason(word, season, seasons = []) {
  if (!season) return false;
  const inList = (s) => [...(s.materials ?? []), ...(s.babyMaterials ?? []), ...(s.patterns ?? [])].includes(word);
  return !inList(season) && seasons.some(inList);
}

/** rows: [{ word, counts: [주별 검색 수, 오래된 주 → 최근 주] }]. season·seasons 를 주면 철 지난 단어는 뺀다 */
export function pickSearchWord(rows, recentlyUsed = [], { season = null, seasons = [] } = {}) {
  const used = new Set(recentlyUsed);
  const fits = rows.filter((r) => !outOfSeason(r.word, season, seasons));
  const pool = fits.some((r) => !used.has(r.word)) ? fits : rows; // 다 철 지났으면 그냥 전체에서
  const ranked = pool
    .filter((r) => !used.has(r.word) && r.counts.length >= 2)
    .map((r) => {
      const last = r.counts.at(-1);
      const before = r.counts[Math.max(0, r.counts.length - 5)]; // 4주 전
      return { word: r.word, growth: last - before, last };
    })
    .sort((a, b) => b.growth - a.growth || b.last - a.last);
  if (ranked[0]) return ranked[0].word;
  return seasonWord(season, recentlyUsed);
}

/** 검색 자료가 없거나 오래됐을 때: 이번 계절 소재를 돌아가며 (지난 2회차에 쓴 것은 빼고) */
export function seasonWord(season, recentlyUsed = []) {
  const list = season?.materials ?? [];
  return list.find((w) => !recentlyUsed.includes(w)) ?? list[0] ?? DEFAULT_SEARCH_WORD;
}

/** 검색 자료의 마지막 주가 이번 회차보다 이만큼 넘게 오래되면 믿지 않는다 */
export const STALE_DAYS = 28;

/** 이번 주 바로 전 2주 동안 ⑥칸에 쓴 단어 (out/<주>/plan.json 에서) */
export function recentSearchWords(week, outDir = path.join(ROOT, 'out')) {
  const words = [];
  for (const back of [CYCLE_DAYS, 2 * CYCLE_DAYS]) {
    const d = new Date(`${week}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - back);
    const file = path.join(outDir, d.toISOString().slice(0, 10), 'plan.json');
    if (fs.existsSync(file)) {
      const w = JSON.parse(fs.readFileSync(file, 'utf8')).searchWord;
      if (w) words.push(w);
    }
  }
  // 웹에서 돌 때는 지난 주 폴더가 없으니, 올려 둔 사이트에서 받은 history.json 을 본다
  const hist = path.join(outDir, 'history.json');
  if (fs.existsSync(hist)) {
    for (const back of [CYCLE_DAYS, 2 * CYCLE_DAYS]) {
      const d = new Date(`${week}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() - back);
      const h = JSON.parse(fs.readFileSync(hist, 'utf8')).find((x) => x.week === d.toISOString().slice(0, 10));
      if (h?.searchWord && !words.includes(h.searchWord)) words.push(h.searchWord);
    }
  }
  return words;
}

/**
 * 이번 주 ⑥칸 단어. 이번 회차 이후의 주는 보지 않고, 자료가 4주 넘게 오래됐거나 없으면 이번 계절 소재를 돌아가며 쓴다.
 * (2026-12-11 점검: 고정된 시연 자료라서 1년 내내 누빔·뽀글이·체크만 나옴)
 */
export function searchWordFor(week, { data, seasons, avoid = [] } = {}) {
  const rules = readJson('rules/season.json');
  seasons ??= rules.seasons;
  const season = seasonFor(week, { ...rules, seasons }); // 바뀌기 2주 전부터 다음 계절 (calendar.mjs 와 같은 규칙)
  const used = [...recentSearchWords(week), ...avoid]; // avoid: 이번 회차 다른 칸의 주인공 원단 (plan.mjs busyWords)
  const file = path.join(ROOT, 'data', 'search_counts.json');
  data ??= fs.existsSync(file) ? readJson('data/search_counts.json') : null;
  if (!data?.rows?.length) return seasonWord(season, used);
  const weeks = data.weeks ?? [];
  if (weeks.length) {
    const upto = weeks.filter((w) => w <= week).length; // 이번 회차까지의 주만
    const lastWeek = weeks[upto - 1];
    const stale = !lastWeek || (new Date(`${week}T00:00:00Z`) - new Date(`${lastWeek}T00:00:00Z`)) / 86400000 > STALE_DAYS;
    if (stale) return seasonWord(season, used);
    const rows = data.rows.map((r) => ({ ...r, counts: r.counts.slice(0, upto) }));
    return pickSearchWord(rows, used, { season, seasons });
  }
  return pickSearchWord(data.rows, used, { season, seasons });
}
