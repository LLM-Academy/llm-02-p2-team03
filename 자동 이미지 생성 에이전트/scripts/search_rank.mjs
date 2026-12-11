// 6단계: ⑥ '손님이 많이 찾는 원단' 칸의 단어 고르기.
// 지난 4주 동안 검색 수가 가장 많이 늘어난 단어. 지난 2주 배너에 쓴 단어는 빼서 같은 배너가 계속 나오지 않게 한다.
// 데이터: data/search_counts.json (시연용 가상 데이터)
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, readJson, CYCLE_DAYS } from './lib.mjs';

export const DEFAULT_SEARCH_WORD = '누빔';

/** rows: [{ word, counts: [주별 검색 수, 오래된 주 → 최근 주] }] */
export function pickSearchWord(rows, recentlyUsed = []) {
  const used = new Set(recentlyUsed);
  const ranked = rows
    .filter((r) => !used.has(r.word) && r.counts.length >= 2)
    .map((r) => {
      const last = r.counts.at(-1);
      const before = r.counts[Math.max(0, r.counts.length - 5)]; // 4주 전
      return { word: r.word, growth: last - before, last };
    })
    .sort((a, b) => b.growth - a.growth || b.last - a.last);
  return ranked[0]?.growth > 0 ? ranked[0].word : (ranked[0]?.word ?? DEFAULT_SEARCH_WORD);
}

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

/** 이번 주 ⑥칸 단어. 데이터가 없으면 기본 단어 */
export function searchWordFor(week) {
  const file = path.join(ROOT, 'data', 'search_counts.json');
  if (!fs.existsSync(file)) return DEFAULT_SEARCH_WORD;
  return pickSearchWord(readJson('data/search_counts.json').rows, recentSearchWords(week));
}
