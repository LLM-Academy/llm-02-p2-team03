// 근거(basis) 없이 올라간 회차 배너에, 배너를 만들 때 쓴 규칙표·자료로 근거를 다시 맞춰 붙인다.
// 2026-12-14 사용자: "근거를 넣어서 알려줘야지 … 사는 사람은 무슨 근거로 하냐. 근거 채워넣어"
//   - 12-14 회차는 근거를 current.json 에 싣는 코드(site.mjs slotBasis)가 들어가기 전에 만들어져서 근거가 없다.
//   - ①~④·⑥·⑦은 규칙표·자료가 정해져 있어서 그대로 다시 계산된다(배너와 맞는지 확인한 칸만).
//   - ⑤ 트렌드는 그날 AI 웹 검색이 찾은 기사 주소가 저장되지 않아 되살릴 수 없다.
//     배너 단어를 서울패션위크 단어표·계절표와 맞춰 보고, 어디에도 없는 단어는 '출처 확인 못 함'으로 따로 적는다.
// 쓰는 법: node scripts/backfill_basis.mjs [current.json 주소·파일] [history.json 주소·파일] [--out=파일]
//   기본: 올려 둔 사이트(keunjang-banner.pages.dev)에서 받아 ../웹사이트/data/banner-basis.json 에 쓴다.
//   웹사이트는 같은 회차·같은 시각에 만든 배너에만 이 근거를 쓰고, 배너 자체에 근거가 있으면 그것을 쓴다.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, readJson, addDays, CYCLE_DAYS } from './lib.mjs';
import { loadRules, loadHolidays, seasonFor, pickEventTheme, pickDiyTheme, pickNewTheme } from './calendar.mjs';
import { slotBasis } from './site.mjs';
import { runwayFor } from './trend.mjs';

export const SITE_URL = 'https://keunjang-banner.pages.dev';
const norm = (w) => String(w ?? '').replace(/\s+/g, '');
const has = (list, w) => (list ?? []).some((x) => norm(x) === norm(w));
const overlap = (a = [], b = []) => a.filter((x) => has(b, x)).length;
const PLAIN = /무지|솔리드|민무늬/;

/**
 * ⑤ 트렌드: 배너가 고른 소재·색·무늬를 서울패션위크 단어표(data/runway.json)와 계절표에 맞춰 본다.
 * fromRunway: 서울패션위크 컬렉션 단어와 같은 것, fromSeason: 계절표에만 있는 것, unsourced: 어디에도 없어 출처를 댈 수 없는 것
 */
export function trendBackfill(banner, week, { runway = runwayFor(week), season }) {
  const rq = banner?.related ?? {};
  const words = { colors: [...(rq.colors ?? [])], materials: [...(rq.materials ?? [])], patterns: (rq.patterns ?? []).filter((p) => !PLAIN.test(p)) };
  const all = [...words.materials, ...words.colors, ...words.patterns];
  const rw = runway ? [...(runway.materials ?? []), ...(runway.colors ?? []), ...(runway.patterns ?? [])] : [];
  const se = [...(season?.materials ?? []), ...(season?.colors ?? []), ...(season?.patterns ?? [])];
  const fromRunway = all.filter((w) => has(rw, w));
  const fromSeason = all.filter((w) => !has(rw, w) && has(se, w));
  const unsourced = all.filter((w) => !has(rw, w) && !has(se, w));
  return {
    via: fromRunway.length ? 'runway' : 'season',
    backfill: 'trend',
    runway: fromRunway.length ? runway?.name ?? null : null,
    runwaySeen: fromRunway.length ? String(runway?.seen ?? '') : '',
    season: season?.name ?? '',
    fromRunway, fromSeason, unsourced, words, summary: '',
    sources: fromRunway.length ? (runway?.sources ?? []).filter((s) => /^https?:\/\//.test(String(s?.url ?? ''))).map((s) => ({ title: String(s.title ?? ''), url: String(s.url) })) : [],
  };
}

/** 이번 회차 바로 전 두 회차에 ⑥칸에 쓴 단어 (올려 둔 history.json 에서, search_rank.mjs recentSearchWords 와 같은 규칙) */
export function recentFromHistory(history, week) {
  const words = [];
  for (const back of [CYCLE_DAYS, 2 * CYCLE_DAYS]) {
    const h = (history ?? []).find((x) => x.week === addDays(week, -back));
    if (h?.searchWord && !words.includes(h.searchWord)) words.push(h.searchWord);
  }
  return words;
}

/**
 * 올려 둔 current.json 으로 칸마다 근거를 다시 맞춘다. 배너에 이미 근거가 있으면 건드리지 않는다.
 * 규칙표 결과가 배너와 맞지 않으면(그 사이 규칙이 바뀜 등) 날짜·원단은 비운 채로 둔다 (slotBasis 와 같음).
 * @returns {{week, updatedAt, made, note, banners: Record<string, object>, missing: string[]}}
 */
export function backfillBasis(current, { history = [], ctx = {}, now = new Date() } = {}) {
  const week = current?.week;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(week ?? ''))) throw new Error('current.json 에 회차(week)가 없어요');
  ctx.rules ??= loadRules();
  ctx.recent ??= recentFromHistory(history, week);
  const season = seasonFor(week, ctx.rules.season);
  const bySlot = Object.fromEntries((current.banners ?? []).map((b) => [b.slot, b]));
  const plan = {
    searchWord: current.searchWord ?? bySlot.search?.title ?? '',
    searchFrom: /이맘때/.test(String(bySlot.search?.label ?? '')) ? 'season' : 'search',
  };
  const out = {};
  const missing = [];
  for (const b of current.banners ?? []) {
    if (!b?.slot || b.memorial) continue;
    if (b.basis && typeof b.basis === 'object') continue; // 배너에 근거가 실려 있으면 그것을 쓴다
    const rq = b.related ?? {};
    const pb = { slot: b.slot, label: b.label, title: b.title, theme: b.title };
    if (b.slot === 'holiday') {
      ctx.holidays ??= loadHolidays(week).items;
      ctx.holiday ??= pickEventTheme(week, ctx.holidays, ctx.rules);
      const t = ctx.holiday;
      if (t && overlap(rq.materials, t.fabrics) >= Math.min(2, (t.fabrics ?? []).length || 1)) pb.theme = t.theme;
    } else if (b.slot === 'diy') {
      ctx.holidays ??= loadHolidays(week).items;
      ctx.holiday ??= pickEventTheme(week, ctx.holidays, ctx.rules);
      const t = ctx.holiday;
      const p = pickDiyTheme(week, season, ctx.rules.diy, t && !t.memorial ? t.fabrics ?? [] : []);
      const uses = `${(rq.uses ?? []).join(' ')} ${b.title ?? ''}`;
      const named = String(p.theme ?? '').split('·').some((part) => { const key = part.trim().split(/\s+/).at(-1); return key && uses.includes(key); });
      if (named || overlap(rq.materials, p.fabrics) >= 2) pb.theme = p.theme;
    } else if (b.slot === 'new') {
      ctx.fabrics ??= readJson('data/demo-fabrics.json'); // 12-14 회차는 시연용 원단으로 만든 배너라 그 자료로 맞춰 본다
      const nt = pickNewTheme(week, ctx.fabrics.items ?? [], season);
      if (overlap(rq.materials, nt.fabrics) >= 1) pb.newIds = nt.fabricIds;
    } else if (b.slot === 'search') {
      pb.theme = plan.searchWord;
    }
    const basis = b.slot === 'trend' ? trendBackfill(b, week, { season }) : slotBasis(pb, plan, week, ctx);
    if (!basis) { missing.push(b.slot); continue; }
    out[b.slot] = { ...basis, backfilled: true };
  }
  return {
    note: '배너에 근거가 실리기 전에 만든 회차라, 배너를 만들 때 쓴 규칙표·자료로 근거를 다시 맞춰 둔 파일 (자동 이미지 생성 에이전트/scripts/backfill_basis.mjs)',
    week, updatedAt: current.updatedAt ?? null, made: now.toISOString(), banners: out, missing,
  };
}

async function readSource(src) {
  if (/^https?:\/\//.test(src)) {
    const res = await fetch(src, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`${src} 를 받지 못했어요 (${res.status})`);
    return res.json();
  }
  return JSON.parse(fs.readFileSync(src, 'utf8').replace(/^﻿/, ''));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2).filter((a) => !a.startsWith('--out='));
  const outArg = process.argv.slice(2).find((a) => a.startsWith('--out='));
  const outFile = outArg ? outArg.slice(6) : path.join(ROOT, '..', '웹사이트', 'data', 'banner-basis.json');
  const current = await readSource(args[0] ?? `${SITE_URL}/current.json`);
  let history = [];
  try { history = await readSource(args[1] ?? `${SITE_URL}/history.json`); } catch (err) { console.log(`history.json 을 못 받아 ⑥칸 '건너뛴 단어' 이유는 비워요: ${err.message}`); }
  const r = backfillBasis(current, { history });
  // 눈으로 골라 둔 '사진과 가장 비슷한 원단'(similar)은 같은 회차면 그대로 둔다
  try { const old = await readSource(outFile); if (old.week === r.week && old.similar) r.similar = old.similar; } catch { /* 처음 만드는 날 */ }
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, `${JSON.stringify(r, null, 2)}\n`);
  console.log(`${r.week} 회차 (${r.updatedAt} 에 만든 배너) 근거 다시 맞춤 → ${outFile}`);
  for (const b of current.banners ?? []) {
    const x = r.banners[b.slot];
    const tag = b.basis ? '배너에 근거 있음' : !x ? '근거 없음' : x.backfill === 'trend' && x.unsourced.length ? `일부 (출처 확인 못 함: ${x.unsourced.join('·')})` : '채움';
    console.log(`  ${b.slot.padEnd(8)} ${b.title} → ${tag}`);
  }
}
