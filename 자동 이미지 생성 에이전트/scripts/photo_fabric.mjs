// 배너 사진 속 실제 원단 (2026-12-15 사용자: "가방이 나온다면 그 배너 분위기와 맞는 실제 원단으로 만든 걸로").
// 웹사이트에 올라가 있는 실제 원단(웹사이트/data/catalog.json) 중에서 칸마다 후보를 뽑아 제미나이에게 주고,
// 제미나이가 고른 원단의 실제 사진 조각(data/photo-fabrics/)을 그림 AI 에게 같이 보여 준다.
//   - 조각은 자·접힌 모서리·번호 스티커를 뺀 것 (scripts/make_photo_fabrics.py). 조각이 없는 원단은 배너 사진에 쓰지 않는다
//   - 원단 자료나 조각이 없으면 빈 목록 → 지금까지처럼 글로만 그린다 (회차는 멈추지 않음)
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib.mjs';

const CATALOG = path.join(ROOT, '..', '웹사이트', 'data', 'catalog.json');
const REF_DIR = path.join(ROOT, 'data', 'photo-fabrics');
/** 제미나이에게 보여 줄 후보 수 */
export const CANDIDATES = 12;
const PER_STORE = 4; // 한 가게 원단만 나오지 않게
const ENOUGH = 3;    // 칸 소재에 맞는 원단이 이보다 적으면 이번 계절 소재로 채운다

const norm = (s) => String(s ?? '').replace(/\s+/g, '');
const refFile = (id, dir = REF_DIR) => path.join(dir, `${id}.jpg`);

/** 원단의 실제 사진 조각(JPEG). 없으면 null */
export function fabricRef(id, dir = REF_DIR) {
  if (!/^[A-Za-z0-9-]+$/.test(String(id ?? ''))) return null; // 번호가 아닌 것으로 다른 파일을 읽지 않게
  try { return fs.readFileSync(refFile(id, dir)); } catch { return null; }
}

// ── 사이트 원단 → 배너가 쓰는 말 (rules/*.json 의 소재·색·무늬 이름) ──
const KIND = {
  플란넬: ['플란넬', '기모'], 플리스: ['플리스'], '폴라 플리스': ['플리스'], 뽀글이: ['뽀글이'], 'Vegan Fur': ['퍼', '뽀글이'], Velour: ['벨벳', '극세사'],
  벨벳: ['벨벳'], 벨베틴: ['벨벳', '코듀로이'], 골덴: ['코듀로이'], 'Quilted Knit': ['누빔'], 멜톤: ['멜톤', '펠트'], 트위드: ['트위드'], 거즈: ['거즈'],
  시어서커: ['시어서커'], 옥스포드: ['옥스포드'], 캔버스: ['캔버스'], 데님: ['데님'], 샴브레이: ['데님', '샴브레이'], 쉬폰: ['시폰'], 조젯: ['시폰'],
  새틴: ['새틴'], '크레이프 새틴': ['새틴'], 샤무즈: ['새틴'], 오간자: ['노방', '한복 원단'], 자카드: ['자카드'], '클립 자카드': ['자카드'], '자카드 니트': ['자카드'],
  레이스: ['레이스'], '크로셰 레이스': ['레이스'], 아일렛: ['레이스', '아일렛'], 튤: ['튤'], '장식 튤': ['튤'], 메쉬: ['메쉬'], PVC: ['방수천'],
  '비건 레더': ['레더', '인조가죽'], '비건 스웨이드': ['스웨이드', '인조 스웨이드'], 보일: ['커튼 원단'],
};
const PATTERN = { 꽃무늬: '플라워', '타탄 체크': '체크', '깅엄 체크': '체크', '글렌 체크': '체크', '그림 프린트': '프린트' };
// 사진에 찍힌 색(dbColor) → 배너 쪽에서 같은 색으로 보는 말
const COLOR = {
  아이보리: ['크림'], 하늘색: ['블루', '스카이블루', '파스텔'], 연두: ['연그린', '파스텔'], 연핑크: ['핑크', '파스텔'], 카멜: ['브라운'],
  딥그린: ['그린'], 라벤더: ['파스텔'], '더스티 핑크': ['핑크', '인디핑크'], 노랑: ['옐로', '옐로우', '머스타드'], 실버: ['그레이'], 와인: ['버건디'],
  청록: ['민트', '터키블루'], 살구: ['파스텔'], 브릭: ['벽돌색', '브라운'], 시안: ['블루'], 마젠타: ['핑크'], 골드: ['머스타드'],
};
const THICK = { 보통: '중간' };

/** '면 60% · 폴리에스터 40%' 에서 이름이 맞는 섬유의 비율 합 */
function share(blend, re) {
  return String(blend ?? '').split('·').reduce((sum, part) => {
    const m = /^(.*?)\s*([\d.]+)\s*%/.exec(part.trim());
    return m && re.test(m[1]) ? sum + Number(m[2]) : sum;
  }, 0);
}

function materialsOf(f, patterns) {
  const out = new Set();
  const add = (...w) => w.forEach((x) => out.add(x));
  const kind = String(f.kind ?? '').split('·').pop().trim();
  const fin = (f.finishes ?? []).join(' ');
  const cotton = share(f.blend, /면|Cotton/);
  const wool = share(f.blend, /울|캐시미어|Wool|Alpaca|Mohair/);
  const poly = share(f.blend, /폴리에스터|Polyester/);
  if (/오가닉|Organic Cotton/.test(f.blend)) add('오가닉 면');
  if (cotton >= 95) add('순면');
  if (cotton >= 50) add('면', { 얇음: '면 40수', 두꺼움: '면 10수' }[f.thickness] ?? '면 20수');
  if (share(f.blend, /린넨|라미|Linen|Hemp/) >= 30) add('린넨');
  if (wool >= 50) add('울');
  if (wool >= 20 && wool < 95) add('울 혼방');
  if (share(f.blend, /레이온|리오셀|모달|뱀부|Rayon|Cupro/) >= 50) add('레이온');
  if (share(f.blend, /실크|Silk/) >= 50) add('실크');
  if (poly >= 50) add('폴리에스터');
  if (share(f.blend, /나일론|Nylon/) >= 50) add('나일론');
  add(...(KIND[kind] ?? []));
  if (/^니트/.test(f.kind ?? '') && !['레이스', '메쉬', '플리스', '폴라 플리스', '뽀글이', '벨벳', 'Velour', 'Quilted Knit'].includes(kind)) add('니트', ...(f.thickness === '얇음' ? ['얇은 니트'] : []));
  if (kind === '거즈' && /double/i.test(f.nameEn ?? '')) add('이중거즈');
  if (/기모/.test(fin)) add('기모');
  if (/Quilted|누빔/.test(fin)) add('누빔');
  if (/극세사|밍크/.test(f.name ?? '') || (['플리스', '폴라 플리스', 'Vegan Fur'].includes(kind) && poly >= 90)) add('극세사');
  if (/방수|발수|PU코팅|라미네이트/.test([fin, ...(f.functions ?? [])].join(' '))) add('방수천');
  if (/자카드/.test(kind) && share(f.blend, /실크|Silk|메탈사|Metallic/) > 0) add('양단', '한복 원단');
  if (cotton >= 50 && ['평직', '포플린', '옥스포드'].includes(kind)) add('보자기용 면');
  if (cotton >= 50 && patterns.includes('프린트')) add('캐릭터 면');
  if (patterns.includes('체크')) add('체크', ...(out.has('기모') ? ['체크 기모'] : []), ...(cotton >= 50 ? ['면 체크'] : []));
  return [...out];
}

/** 사이트 원단(catalog.json 한 줄) → 배너 사진 후보 원단 */
export function toPhotoFabric(f, stores = {}) {
  const patterns = [...new Set((f.patterns ?? []).map((p) => PATTERN[p] ?? p))];
  const photoColors = String(f.dbColor ?? '').split('·').map((c) => c.trim()).filter(Boolean);
  return {
    id: f.id,
    name: f.name,
    nameEn: f.nameEn ?? '',
    store: String(stores[f.storeId] ?? '').replace(/\s*\(가상\)\s*$/, ''),
    kind: f.kind ?? '',
    blend: f.blend ?? '',
    materials: materialsOf(f, patterns),
    patterns,
    photoColors, // 사진에 실제로 찍힌 색 (그 밖의 색은 사진이 없어서 쓰지 않는다)
    colors: [...new Set(photoColors.flatMap((c) => [c, ...(COLOR[c] ?? [])]))],
    thickness: THICK[f.thickness] ?? f.thickness ?? '',
    uses: f.uses ?? [],
  };
}

/** 배너 사진에 쓸 수 있는 실제 원단: 지금 사이트에 있고 깨끗한 조각이 있는 원단. 자료가 없으면 [] */
export function loadPhotoFabrics({ catalogFile = CATALOG, refDir = REF_DIR } = {}) {
  let data;
  try { data = JSON.parse(fs.readFileSync(catalogFile, 'utf8')); } catch { return []; }
  const stores = Object.fromEntries((data.stores ?? []).map((s) => [s.id, s.name]));
  return (data.fabrics ?? []).filter((f) => f?.id && fs.existsSync(refFile(f.id, refDir))).map((f) => toPhotoFabric(f, stores));
}

/** 점수가 같은 원단의 순서를 회차마다 바꾼다 (늘 같은 원단이 먼저 나오지 않게, 다시 돌려도 같은 순서) */
function shuffleKey(id, week) {
  let h = 2166136261;
  for (const c of `${week}${id}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return h;
}

/**
 * 칸 하나의 사진 원단 후보 (잘 맞는 순). 제미나이가 이 중에서 배너 분위기에 가장 맞는 하나를 고른다.
 * 그 칸 소재에 맞는 원단만 넣고, 맞는 원단이 ENOUGH 개보다 적으면 이번 계절 소재로 채운다.
 * 순서: 행사·트렌드 색·무늬 → 계절 색·무늬 → 무늬 있는 원단(어느 원단인지 알아보기 쉬움) → 두께
 * recent: 지난 회차들에 쓴 원단(맨 뒤로), exclude: 넣지 않을 원단, avoid: 피할 소재(아기 칸)
 * want: 관리자가 다시 만들기에서 부탁한 색·무늬 { colors, patterns } → 맞는 원단을 소재보다 먼저
 */
export function photoCandidates(fabrics, { theme = {}, season = {}, week = '', recent = [], exclude = [], avoid = [], want = null, limit = CANDIDATES } = {}) {
  if (theme.memorial) return []; // 기리는 날은 원단을 보여 주지 않는다
  const has = (list, words) => (words ?? []).some((w) => (list ?? []).some((v) => norm(v) === norm(w)));
  const pool = (fabrics ?? []).filter((f) => !exclude.includes(f.id) && !has(f.materials, avoid));
  const solid = ['무지', '솔리드', '민무늬'];
  const real = (patterns) => (patterns ?? []).filter((p) => !solid.includes(p));
  const thick = String(theme.thickness ?? season.thickness ?? '').split('~');
  const score = (f) => (has(f.colors, theme.colors) ? 4 : 0) + (has(f.patterns, real(theme.patterns)) ? 4 : 0)
    + (has(f.colors, season.colors) ? 1 : 0) + (has(f.patterns, real(season.patterns)) ? 1 : 0)
    + (real(f.patterns).length ? 1 : 0) + (thick.includes(f.thickness) ? 1 : 0) - (recent.includes(f.id) ? 100 : 0);
  const order = (list) => list.map((f) => ({ f, s: score(f), k: shuffleKey(f.id, week) })).sort((a, b) => b.s - a.s || a.k - b.k).map((x) => x.f);
  const out = [];
  const stores = new Map();
  const take = (list, words) => {
    // 소재가 여러 개면 골고루: 한 소재(예: 기모)가 후보를 다 차지하지 않게 나눈다
    const lane = new Map();
    const most = Math.ceil(limit / Math.max(1, words.length)) + 1;
    for (const strict of [true, false]) {
      for (const f of order(list)) {
        if (out.length >= limit) return;
        const w = words.find((x) => has(f.materials, [x])) ?? '';
        if (out.includes(f) || (stores.get(f.store) ?? 0) >= PER_STORE || (strict && (lane.get(w) ?? 0) >= most)) continue;
        out.push(f);
        stores.set(f.store, (stores.get(f.store) ?? 0) + 1);
        lane.set(w, (lane.get(w) ?? 0) + 1);
      }
    }
  };
  const wanted = theme.fabrics?.length ? theme.fabrics : (season.materials ?? []);
  if (want?.colors?.length || want?.patterns?.length) {
    const asked = pool.filter((f) => (!want.colors?.length || has(f.colors, want.colors)) && (!want.patterns?.length || has(f.patterns, want.patterns)));
    take(asked.filter((f) => has(f.materials, wanted)), wanted);
    take(asked, []);
    if (out.length) return out;
  }
  take(pool.filter((f) => has(f.materials, wanted)), wanted);
  if (out.length < ENOUGH) take(pool.filter((f) => has(f.materials, season.materials)), season.materials ?? []);
  if (out.length < ENOUGH) take(pool, []);
  return out.sort((a, b) => score(b) - score(a) || 0);
}

/** 지난 회차들의 배너 사진에 쓴 원단 (history.json 의 photoFabrics). 같은 회차를 다시 만들 때는 그 회차를 뺀다 */
export function recentPhotoFabrics(week, outDir = path.join(ROOT, 'out')) {
  try {
    return JSON.parse(fs.readFileSync(path.join(outDir, 'history.json'), 'utf8')).filter((h) => h?.week !== week).flatMap((h) => h.photoFabrics ?? []);
  } catch { return []; }
}

const COLOR_EN = {
  베이지: 'beige', 화이트: 'white', 아이보리: 'ivory', 블랙: 'black', 블루: 'blue', 하늘색: 'sky blue', 브라운: 'brown', 그레이: 'gray', 네이비: 'navy', 연두: 'light green',
  연핑크: 'pale pink', 카멜: 'camel', 딥그린: 'deep green', 그린: 'green', 라벤더: 'lavender', '더스티 핑크': 'dusty pink', 레드: 'red', 노랑: 'yellow', 실버: 'silver', 차콜: 'charcoal',
  퍼플: 'purple', 오렌지: 'orange', 핑크: 'pink', 와인: 'wine', 청록: 'teal', 살구: 'apricot', 마젠타: 'magenta', 시안: 'cyan', 브릭: 'brick red', 투명: 'clear', 골드: 'gold',
};
/** 그림 AI 에게 쓸 영어 이름 (AI 없이 규칙표로 쓰는 날): 'red brushed cotton plaid twill fabric' */
export function fabricEn(f) {
  const color = f.photoColors.map((c) => COLOR_EN[c]).filter(Boolean).join(' and ');
  const name = String(f.nameEn).toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/\b(yarn|piece|pigment|cation|space|dope) dye\b/g, ' ').replace(/\b(other|miscellaneous|conversational|solid|fabric)\b/g, ' ')
    .replace(/checks\b/g, 'check').replace(/stripes\b/g, 'striped').replace(/[^a-z0-9' -]+/g, ' ').replace(/\s+/g, ' ').trim();
  return [color, name, 'fabric'].filter(Boolean).join(' ');
}

/** 제미나이에게 보여 줄 후보 한 줄 */
export const describeFabric = (f) => `${f.id} ${f.name} (${[f.nameEn, f.blend, `무늬 ${f.patterns.join('·')}`, `색 ${f.photoColors.join('·')}`, `두께 ${f.thickness}`, f.uses.length ? `쓰임 ${f.uses.slice(0, 4).join('·')}` : ''].filter(Boolean).join(', ')})`;

/**
 * 그림 AI 주문서 맨 앞에 붙이는 문장: 같이 보낸 원단 사진대로 만들라고 한다.
 * 장면·구도 조건이 아니라 '첨부한 사진이 무엇인지' 알려 주는 말이다.
 */
export const FABRIC_REF_LINE = 'The attached reference image is a close-up swatch of a real fabric. The main handmade item in this photo is sewn from exactly that fabric: same print, same colors, same weave, at a natural scale. Show the finished item, not the swatch itself.';
export const withFabricRef = (prompt) => `${FABRIC_REF_LINE} ${String(prompt ?? '').trim()}`;
