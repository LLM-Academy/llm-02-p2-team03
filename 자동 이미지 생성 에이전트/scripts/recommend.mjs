// 3단계: '더보기' 추천. 배너의 원단 조건과 등록 원단을 비교해 점수를 매기고 후보를 추린다. AI 없음.
// 실행: 배너에이전트 폴더에서 `npm run recommend -- 2026-12-21 baby`
import { pathToFileURL } from 'node:url';
import { readJson, todayKst } from './lib.mjs';
import { pickCalendarThemes, loadRules, loadHolidays } from './calendar.mjs';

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

const avoided = (fabric, avoid = []) =>
  avoid.some((a) => [fabric.name, ...(fabric.materials ?? [])].some((v) => same(a, v)));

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
    const { items: fabrics } = readJson('data/fabrics.json');
    const candidates = shortlist(fabrics, queryFromTheme(theme));
    const { items, needsHelper } = finalizeRecommendations([], candidates);
    const byId = new Map(fabrics.map((f) => [f.id, f]));
    console.log(`${themes.week} 주 ${theme.label}: ${theme.theme}`);
    console.log(`조건 원단: ${theme.fabrics.join(', ')}  → 후보 ${candidates.length}개 중 ${items.length}개 (시연용 가상 데이터)\n`);
    items.forEach((it, i) => {
      const f = byId.get(it.fabricId);
      console.log(`${i + 1}. ${f.name} · ${f.thickness} · ${f.store} ${f.floor} · ${it.score}점\n   "${it.reason}"`);
    });
    if (needsHelper) console.log(`\n맞는 원단이 적어요 → 화면에서 '비슷한 원단 더 찾기'를 보여줍니다.`);
  }
}

// ── '더보기' = 관련 원단 전부 (2026-12-11 사용자 결정: 점수로 고르는 추천은 하지 않음) ──
/** 배너의 원단 조건 중 '관련'을 정하는 것: 소재 또는 용도가 하나라도 같으면 관련 원단 */
export function relatedQuery(banner) {
  const q = banner.fabricQuery ?? {};
  return {
    materials: [...new Set(q.materials ?? [])],
    uses: [...new Set(q.uses ?? [])],
    avoid: q.avoid ?? [],
    newOnly: banner.slot === 'new',
  };
}

/**
 * 관련 원단 전부. 품절·숨김·피할 것은 뺀다.
 * 순서는 점수 없이 가게를 돌아가며(A·B·C·A·B·C…), 가게 순서는 회차(round)마다 한 칸씩 밀어서 같은 가게가 늘 앞에 오지 않게 한다.
 */
export function relatedFabrics(fabrics, rq, { round = 0, newIds = [] } = {}) {
  const hit = (list, values) => list.some((q) => (values ?? []).some((v) => same(q, v)));
  const ok = fabrics.filter((f) => !f.soldOut && !f.hidden && !avoided(f, rq.avoid)
    && (rq.newOnly ? newIds.includes(f.id) : hit(rq.materials, f.materials) || hit(rq.uses, f.uses)));
  const byStore = new Map();
  for (const f of [...ok].sort((a, b) => a.id.localeCompare(b.id))) {
    if (!byStore.has(f.store)) byStore.set(f.store, []);
    byStore.get(f.store).push(f);
  }
  const stores = [...byStore.keys()].sort((a, b) => a.localeCompare(b));
  const shift = stores.length ? ((round % stores.length) + stores.length) % stores.length : 0;
  const order = [...stores.slice(shift), ...stores.slice(0, shift)].map((s) => byStore.get(s));
  const out = [];
  for (let i = 0; order.some((list) => list[i]); i++) for (const list of order) if (list[i]) out.push(list[i]);
  return out;
}
