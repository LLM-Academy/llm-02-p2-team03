// 3단계: '더보기' 추천. 배너의 원단 조건과 등록 원단을 비교해 점수를 매기고 후보를 추린다. AI 없음.
// 실행: '자동 이미지 생성 에이전트' 폴더에서 `npm run recommend -- 2026-12-21 baby`
import { pathToFileURL } from 'node:url';
import { todayKst } from './lib.mjs';
import { pickCalendarThemes, loadRules, loadHolidays } from './calendar.mjs';
import { siteFabrics } from './site_fabrics.mjs';

/** 칸별 점수 (작성자 판단: 기획서 '더보기' 절) */
export const WEIGHTS = { materials: 3, uses: 2, colors: 2, thickness: 1, patterns: 1 };

const norm = (s) => String(s).replace(/\s+/g, '');
/** 같거나 한쪽이 다른 쪽을 품으면 맞음 (예: '면' 과 '면 20수') */
export const same = (a, b) => { const x = norm(a); const y = norm(b); return x === y || x.includes(y) || y.includes(x); };

/** 원단 하나의 점수와 맞은 조건. 칸마다 하나라도 맞으면 그 칸 점수를 준다. */
export function scoreFabric(fabric, query) {
  let score = 0;
  const matched = [];
  for (const field of ['materials', 'uses', 'colors', 'patterns']) {
    const hit = (query[field] ?? []).find((q) => (fabric[field] ?? []).some((v) => same(q, v)));
    if (hit) { score += WEIGHTS[field]; matched.push({ field, value: hit }); }
  }
  if (query.thickness && fabric.thickness && query.thickness.split('~').includes(fabric.thickness)) {
    score += WEIGHTS.thickness;
    matched.push({ field: 'thickness', value: fabric.thickness });
  }
  // 보여줄 때 읽기 좋게 소재 → 용도 → 색 → 두께 → 무늬 순으로
  const order = ['materials', 'uses', 'colors', 'thickness', 'patterns'];
  matched.sort((a, b) => order.indexOf(a.field) - order.indexOf(b.field));
  return { score, matched };
}

// 한 글자 말('울')은 원단 이름에 섞이기 쉬워서('겨울 체크') 소재로만 비교한다 (2026-12-13)
const avoided = (fabric, avoid = []) =>
  avoid.some((a) => [...(norm(a).length > 1 ? [fabric.name] : []), ...(fabric.materials ?? [])].some((v) => v && same(a, v)));

/** 품절·숨김·피할 것·minScore 미만을 빼고, 한 가게 perStore 개까지, 점수 순으로 limit 개 */
export function shortlist(fabrics, query, { limit = 20, perStore = 2, minScore = 3 } = {}) {
  const scored = fabrics
    .filter((f) => !f.soldOut && !f.hidden && !avoided(f, query.avoid))
    .map((fabric) => ({ fabric, ...scoreFabric(fabric, query) }))
    .filter((c) => c.score >= minScore)
    .sort((a, b) => b.score - a.score || a.fabric.id.localeCompare(b.fabric.id));
  const perStoreCount = new Map();
  const out = [];
  for (const c of scored) {
    const used = perStoreCount.get(c.fabric.store) ?? 0;
    if (used >= perStore) continue;
    perStoreCount.set(c.fabric.store, used + 1);
    out.push(c);
    if (out.length >= limit) break;
  }
  return out;
}

/** 받침이 있으면 '과', 없으면 '와' */
const gwaWa = (word) => {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  return code >= 0 && code <= 11171 && code % 28 !== 0 ? '과' : '와';
};

/** AI 없이 코드가 쓰는 추천 이유 (가장 앞에 맞은 조건 하나로) */
export function fallbackReason(matched) {
  const first = matched[0];
  if (!first) return '이 배너와 어울리는 원단이에요';
  const v = first.value;
  switch (first.field) {
    case 'materials': return `소재가 이 배너의 ${v}${gwaWa(v)} 같아요`;
    case 'uses': return `${v} 만들기에 좋아요`;
    case 'colors': return `이 배너의 ${v} 색과 어울려요`;
    case 'thickness': return `두께가 이 계절에 맞는 ${v}이에요`;
    default: return `${v} 무늬가 이 배너와 어울려요`;
  }
}

/**
 * Claude 가 고른 원단(picks)을 검사하고 6개까지 채운다.
 * 후보에 없는 id 는 버리고, 모자라면 점수 순 다음 후보를 코드가 쓴 이유와 함께 넣는다.
 * 3개보다 적으면 needsHelper: true (화면에서 '비슷한 원단 더 찾기'로 주문 도우미를 연다).
 */
export function finalizeRecommendations(picks, candidates, { max = 6, minShow = 3 } = {}) {
  const byId = new Map(candidates.map((c) => [c.fabric.id, c]));
  const items = [];
  const seen = new Set();
  for (const p of picks ?? []) {
    const c = byId.get(p.fabricId);
    if (!c || seen.has(p.fabricId) || items.length >= max) continue;
    seen.add(p.fabricId);
    items.push({ fabricId: p.fabricId, reason: String(p.reason ?? '').trim() || fallbackReason(c.matched), score: c.score });
  }
  for (const c of candidates) {
    if (items.length >= max) break;
    if (seen.has(c.fabric.id)) continue;
    seen.add(c.fabric.id);
    items.push({ fabricId: c.fabric.id, reason: fallbackReason(c.matched), score: c.score });
  }
  return { items, needsHelper: items.length < minShow };
}

/** Claude 의 원단 조건이 없을 때(4단계 전) 달력 주제로 만든 조건 */
export function queryFromTheme(theme) {
  return {
    materials: theme.fabrics ?? [],
    thickness: theme.thickness ?? null,
    colors: theme.colors ?? [],
    patterns: [],
    uses: [],
    avoid: [],
  };
}

// ── 명령줄: 그 주 한 칸의 '더보기' 추천을 보여준다 ──
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [date = todayKst(), slot = 'baby'] = process.argv.slice(2);
  const themes = pickCalendarThemes(date, loadHolidays(date).items, loadRules());
  const theme = themes[slot];
  if (!theme) {
    console.log(`칸 이름은 holiday, season, diy, baby 중 하나로 넣어 주세요. (trend·search·new 는 배너를 쓸 때 정합니다)`);
  } else if (!theme.showMore) {
    console.log(`${themes.week} 주 ${theme.label}: ${theme.theme} → 기념 배너라 '더보기'가 없어요.`);
  } else {
    const { items: fabrics } = siteFabrics();
    const candidates = shortlist(fabrics, queryFromTheme(theme));
    const { items, needsHelper } = finalizeRecommendations([], candidates);
    const byId = new Map(fabrics.map((f) => [f.id, f]));
    console.log(`${themes.week} 주 ${theme.label}: ${theme.theme}`);
    console.log(`조건 원단: ${theme.fabrics.join(', ')}  → 후보 ${candidates.length}개 중 ${items.length}개\n`);
    items.forEach((it, i) => {
      const f = byId.get(it.fabricId);
      console.log(`${i + 1}. ${f.name} · ${f.thickness} · ${f.store} ${f.floor} · ${it.score}점\n   "${it.reason}"`);
    });
    if (needsHelper) console.log(`\n맞는 원단이 적어요 → 화면에서 '비슷한 원단 더 찾기'를 보여줍니다.`);
  }
}

// ── '더보기' = 관련 원단, 잘 맞는 30개까지 (2026-12-11: 점수로 고르는 추천은 하지 않음 · 12-13 밤: 30개) ──
/** 배너의 원단 조건 중 '관련'을 정하는 것: 소재·용도(모든 칸), 색·무늬(⑤ 트렌드 칸), 피할 것(avoid), 모자랄 때 채울 소재(fill) */
const NOT_PATTERN = new Set(['무지', '솔리드', '민무늬']);

export function relatedQuery(banner) {
  const q = banner.fabricQuery ?? {};
  // 빈 글자는 뺀다: '' 는 모든 원단 이름에 들어 있는 것으로 쳐져서 '더보기'에 전부 나오거나(조건) 전부 빠진다(피할 것) (2026-12-13)
  const words = (l) => [...new Set((l ?? []).map((w) => String(w ?? '').trim()).filter(Boolean))];
  return {
    materials: words(q.materials),
    uses: words(q.uses),
    // ⑤ 트렌드 칸은 뉴스에서 찾은 색·무늬로도 원단을 찾는다 (2026-12-13 사용자 결정)
    // ① 행사 칸은 행사표의 행사 색 (2026-12-14 사용자: "크리스마스에 색깔도 참고")
    colors: ['trend', 'holiday'].includes(banner.slot) ? words(q.colors) : [],
    // 행사 색은 순서만 정한다: 색만 맞는 원단(레드 면 등)은 넣지 않는다. 트렌드 칸은 예전처럼 색만 맞아도 넣는다 (웹사이트 banner-agent.js 도 같음)
    ...(banner.slot === 'holiday' ? { colorAlone: false } : {}),
    // '무지'는 무늬가 아니라서 빼요 (원단 대부분이 무지라 넣으면 거의 다 걸림)
    patterns: banner.slot === 'trend' ? words(q.patterns).filter((p) => !NOT_PATTERN.has(p.replace(/\s+/g, ''))) : [],
    avoid: words(q.avoid),
    fill: words(q.fill),
    newOnly: banner.slot === 'new',
  };
}

/**
 * 원단이 '더보기' 조건에 얼마나 맞는지. 0 이 가장 잘 맞음, null 은 안 맞음. (2026-12-13 다시 정함: 모든 칸 공통)
 * 소재·무늬가 맞는 원단이 용도만 맞는 원단보다 앞에 온다.
 *  0: 소재·무늬 + (용도 또는 색)   1: 소재·무늬만   2: 용도 + 색   3: 용도만   4: 색만(트렌드 칸만 색을 봄)
 *  5: 채우기(fill) 소재만 맞음 — 위 0~4 가 FILL_MIN 개보다 적을 때만 FILL_UPTO 개까지 보탠다 (①③④⑥ 칸)
 * 웹사이트 웹사이트/js/banner-agent.js 의 relatedOf 와 같은 규칙. 하나를 바꾸면 둘 다 바꾼다.
 */
export const FILL_MIN = 4;
export const FILL_UPTO = 8;
/** '더보기'에 보여 줄 최대 개수: 가장 잘 맞는 원단부터 30개 (2026-12-13 밤 사용자 결정) */
export const MAX_RELATED = 30;
/** '더보기' 맞추기: 원단 쪽이 조건을 품을 때만 ('면' 조건 → '면 20수' 원단 O, '보자기용 면' 조건 → 그냥 '면' 원단 X). 2026-12-13: 구체적인 조건이 넓은 원단 전부와 맞던 것 */
export const covers = (q, v) => { const x = norm(q); const y = norm(v); return x === y || y.includes(x); };
export function relatedTier(f, rq) {
  const hit = (list, values) => (list ?? []).some((q) => (values ?? []).some((v) => covers(q, v)));
  const strong = hit(rq.materials, f.materials) || hit(rq.patterns, f.patterns);
  const use = hit(rq.uses, f.uses);
  const color = hit(rq.colors, f.colors);
  if (strong && (use || color)) return 0;
  if (strong) return 1;
  if (use && color) return 2;
  if (use) return 3;
  if (color && rq.colorAlone !== false) return 4;
  if (hit(rq.fill, f.materials)) return 5;
  return null;
}
/** 같은 묶음 안에서 더 잘 맞는 순서: 맞은 조건 종류(소재·무늬·용도·색) 개수. 많을수록 앞 */
export function relatedHits(f, rq) {
  const hit = (list, values) => (list ?? []).some((q) => (values ?? []).some((v) => covers(q, v)));
  return [hit(rq.materials, f.materials), hit(rq.patterns, f.patterns), hit(rq.uses, f.uses), hit(rq.colors, f.colors)].filter(Boolean).length;
}
/**
 * 맞은 소재 중 가장 앞 조건의 자리 (없으면 9). 같은 자리 안에서는 이 소재끼리 번갈아 넣는다(relatedFabrics):
 * '펠트·면' → 펠트·면·펠트·면… 그래서 넓은 소재(면) 원단이 많아도 문구에 적힌 다른 소재가 빠지지 않는다 (2026-12-13 밤)
 */
export function relatedRank(f, rq) {
  const i = (rq.materials ?? []).findIndex((q) => (f.materials ?? []).some((v) => covers(q, v)));
  return i < 0 ? 9 : Math.min(i, 9);
}

/** 가게를 돌아가며 한 장씩 (회차마다 맨 앞 가게를 한 칸씩 민다) */
function byStoreTurns(list, round) {
  const byStore = new Map();
  for (const f of [...list].sort((a, b) => a.id.localeCompare(b.id))) {
    if (!byStore.has(f.store)) byStore.set(f.store, []);
    byStore.get(f.store).push(f);
  }
  const stores = [...byStore.keys()].sort((a, b) => a.localeCompare(b));
  const shift = stores.length ? ((round % stores.length) + stores.length) % stores.length : 0;
  const order = [...stores.slice(shift), ...stores.slice(0, shift)].map((s) => byStore.get(s));
  const out = [];
  for (let i = 0; order.some((l) => l[i]); i++) for (const l of order) if (l[i]) out.push(l[i]);
  return out;
}

/**
 * '더보기' = 가장 잘 맞는 관련 원단 MAX_RELATED(30)개까지 (2026-12-13 밤 사용자 결정). 품절·숨김·피할 것은 뺀다.
 * 잘 맞는 묶음(relatedTier) → 맞은 조건이 많은 순(relatedHits), 같은 자리 안에서는 문구에 적힌 소재끼리 번갈아(relatedRank), 같은 자리 안에서는 가게를 돌아가며(A·B·C·A·B·C…) 보여 주고,
 * 가게 순서는 회차마다 한 칸씩 민다. 30개를 넘으면 가장 덜 맞는 쪽부터 빠진다.
 */
export function relatedFabrics(fabrics, rq, { round = 0, newIds = [] } = {}) {
  const ok = fabrics.filter((f) => !f.soldOut && !f.hidden && !avoided(f, rq.avoid)
    && (rq.newOnly ? newIds.includes(f.id) : relatedTier(f, rq) !== null));
  // 잘 맞는 묶음부터(트렌드 칸: 색+소재·무늬 → 소재·무늬 → 색만), 묶음 안에서는 가게를 돌아가며
  const tiers = new Map(); // 열쇠: 묶음 * 10 + (4 - 맞은 조건 수) → 작을수록 잘 맞음
  for (const f of ok) {
    const t = rq.newOnly ? 0 : relatedTier(f, rq);
    const k = t === 5 ? 50 : rq.newOnly ? 0 : t * 10 + (4 - relatedHits(f, rq));
    if (!tiers.has(k)) tiers.set(k, []);
    tiers.get(k).push(f);
  }
  // 같은 자리 안: 문구에 적힌 소재 순서대로 한 장씩 번갈아(각 소재 안에서는 가게를 돌아가며)
  const mix = (list) => {
    const byRank = new Map();
    for (const f of list) { const r = rq.newOnly ? 0 : relatedRank(f, rq); if (!byRank.has(r)) byRank.set(r, []); byRank.get(r).push(f); }
    const lanes = [...byRank.keys()].sort((a, b) => a - b).map((r) => byStoreTurns(byRank.get(r), round));
    const out = [];
    for (let i = 0; lanes.some((l) => l[i]); i++) for (const l of lanes) if (l[i]) out.push(l[i]);
    return out;
  };
  const main = [...tiers.keys()].filter((k) => k !== 50).sort((a, b) => a - b).flatMap((k) => mix(tiers.get(k))).slice(0, MAX_RELATED);
  // 맞는 원단이 너무 적으면(⑥ 칸 등) 비슷한 원단(fill 소재)으로 FILL_UPTO 개까지 채운다
  if (main.length >= FILL_MIN || !tiers.has(50)) return main;
  return [...main, ...byStoreTurns(tiers.get(50), round).slice(0, FILL_UPTO - main.length)];
}
