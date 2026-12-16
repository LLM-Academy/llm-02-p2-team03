// 배너 사진 속 실제 원단 (2026-12-15 사용자: "가방이 나온다면 그 배너 분위기와 맞는 실제 원단으로 만든 걸로").
// 웹사이트에 올라가 있는 실제 원단(웹사이트/data/catalog.json) 중에서 칸마다 후보를 뽑아 제미나이에게 주고,
// 제미나이가 고른 원단의 실제 사진 조각(data/photo-fabrics/)을 그림 AI 에게 같이 보여 준다.
//   - 조각은 자·접힌 모서리·번호 스티커를 뺀 것 (scripts/make_photo_fabrics.py). 조각이 없는 원단은 배너 사진에 쓰지 않는다
//   - 원단 자료나 조각이 없으면 plan.mjs 가 회차를 멈춘다. 글로만 그린 가상 원단으로 대신하지 않는다 (2026-12-15 사용자: "무조건 실제 데이터")
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib.mjs';

export const CATALOG = path.join(ROOT, '..', '웹사이트', 'data', 'catalog.json');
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
  플란넬: ['플란넬', '기모'], 플리스: ['플리스'], '폴라 플리스': ['플리스'], 뽀글이: ['뽀글이'], 'Vegan Fur': ['퍼'], Velour: ['벨벳', '극세사'],
  벨벳: ['벨벳'], 벨베틴: ['벨벳', '코듀로이'], 골덴: ['코듀로이'], 'Quilted Knit': ['누빔'], 멜톤: ['멜톤', '펠트'], 트위드: ['트위드'], 거즈: ['거즈', '이중거즈'], // 이중거즈는 사이트에 없어 같은 거즈로
 
  시어서커: ['시어서커'], 옥스포드: ['옥스포드'], 캔버스: ['캔버스'], 데님: ['데님'], 샴브레이: ['데님', '샴브레이'], 쉬폰: ['시폰'], 조젯: ['시폰'],
  새틴: ['새틴'], '크레이프 새틴': ['새틴'], 샤무즈: ['새틴'], 오간자: ['노방', '한복 원단'], 자카드: ['자카드'], '클립 자카드': ['자카드'], '자카드 니트': ['자카드'],
  레이스: ['레이스'], '크로셰 레이스': ['레이스'], 아일렛: ['레이스', '아일렛'], 튤: ['튤'], '장식 튤': ['튤'], 메쉬: ['메쉬'], PVC: ['방수천'], 립스탑: ['립스탑'],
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

// 겉이 보송하거나 굵은 원단: 면이어도 '면 20수' 같은 평평한 면으로 치지 않는다
const PILE = ['뽀글이', '플리스', '폴라 플리스', '코듀로이', '골덴', '벨베틴', '벨벳', 'Velour', '테리', '트위드', '데님', '멜톤'];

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
  if (/Quilted|누빔/.test(fin)) add('누빔');
  if (/sequin|foil|metallic|glitter/i.test(f.nameEn ?? '') || /메탈사/.test(f.blend ?? '')) add('반짝이');
  if (/^가죽 대체/.test(f.kind ?? '')) { add(...(KIND[kind] ?? [])); return [...out]; } // 인조가죽·스웨이드·퍼: 바탕 섬유(레이온·폴리)로 고르지 않는다
  const cotton = share(f.blend, /면|Cotton/);
  const wool = share(f.blend, /울|캐시미어|Wool|Alpaca|Mohair/);
  const poly = share(f.blend, /폴리에스터|Polyester/);
  if (/오가닉|Organic Cotton/.test(f.blend)) add('오가닉 면');
  if (cotton >= 95) add('순면');
  if (cotton >= 50) add('면', ...(PILE.includes(kind) ? [] : [{ 얇음: '면 40수', 두꺼움: '면 10수' }[f.thickness] ?? '면 20수']));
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
  if (/극세사|밍크/.test(f.name ?? '') || (['플리스', '폴라 플리스'].includes(kind) && poly >= 90)) add('극세사');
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
    storeId: f.storeId ?? '',
    store: String(stores[f.storeId] ?? '').replace(/\s*\(가상\)\s*$/, ''),
    kind: f.kind ?? '',
    blend: f.blend ?? '',
    materials: materialsOf(f, patterns),
    patterns,
    photoColors, // 사진에 실제로 찍힌 색 (그 밖의 색은 사진이 없어서 쓰지 않는다)
    colors: [...new Set(photoColors.flatMap((c) => [c, ...(COLOR[c] ?? [])]))],
    thickness: THICK[f.thickness] ?? f.thickness ?? '',
    uses: f.uses ?? [],
    isNew: Boolean(f.isNew), // 웹사이트에서 새 원단으로 표시한 것
  };
}

/** 배너 사진에 쓸 수 있는 실제 원단: 지금 사이트에 있고 깨끗한 조각이 있는 원단. 자료가 없으면 [] */
/** 자료의 색과 견본 사진의 색이 다른 원단 (예: '그레이'인데 사진은 네이비). 배너 후보에서 뺀다 (2026-12-15) */
export const colorMismatch = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'color-mismatch.json'), 'utf8')).items.map((x) => x.id);

export function loadPhotoFabrics({ catalogFile = CATALOG, refDir = REF_DIR } = {}) {
  let data;
  try { data = JSON.parse(fs.readFileSync(catalogFile, 'utf8')); } catch { return []; }
  const stores = Object.fromEntries((data.stores ?? []).map((s) => [s.id, s.name]));
  const wrong = new Set(colorMismatch());
  return (data.fabrics ?? []).filter((f) => f?.id && !wrong.has(f.id) && fs.existsSync(refFile(f.id, refDir))).map((f) => toPhotoFabric(f, stores));
}

// ── 이름과 실물의 결이 다른 원단 (2026-12-16 사용자: "비슷한 원단 말고 실제 원단으로") ──
// 자료 이름은 'Sherpa(곱슬한 양털)'인데 실물은 매끈한 털이면, 그림 AI 가 견본보다 이름을 따라 곱슬 양털을 그린다.
// data/photo-look.json 에 견본을 눈으로 보고 적은 말로 주문서의 이름을 바꿔 보낸다. 다른 원단에는 쓰지 않는다(트위드·니트는 그대로가 더 잘 맞음).
export const photoLooks = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'photo-look.json'), 'utf8')).items;
const PILE_WORD = 'sherpa|teddy|boucl[eé]|fleece|shearling';
const NAME_WORD = 'embossed|brushed|double-sided|doubled-sided|geometric|textured|plush|soft|cozy|fluffy|curly|thick|warm|ivory|cream|white|beige|khaki|polyester|poly|knit';
const PILE_NAME = new RegExp(`(?:\\b(?:${NAME_WORD})\\b,?\\s+)*\\b(?:${PILE_WORD})\\b(?:\\s+(?:fleece|sherpa|knit|fabric|textile|cloth|material))*`, 'gi');
/** 사진 주문서에서 원단 이름을 실물 결에 맞는 말로 바꾼다. 적어 둔 원단이 아니면 그대로 */
export function withRealLook(prompt, id, looks = photoLooks()) {
  const look = looks.find((x) => x.id === id)?.look;
  const p = String(prompt ?? '');
  if (!look || p.includes(look)) return p;
  const out = p.replace(PILE_NAME, look);
  return out === p ? `${look}. ${p}` : out; // 이름이 안 적힌 주문서는 맨 앞에 알려 준다
}

/** 점수가 같은 원단의 순서를 회차마다 바꾼다 (늘 같은 원단이 먼저 나오지 않게, 다시 돌려도 같은 순서) */
function shuffleKey(id, week) {
  let h = 2166136261;
  for (const c of `${week}${id}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return h;
}

// 아기 칸 사진: 거칠거나 뻣뻣하거나 반짝이는 원단, 코트·정장감은 빼고 부드러운 색·실내복 원단을 앞에
const BABY = {
  avoid: ['퍼', '스웨이드', '인조가죽', '레더', '울', '울 혼방', '트위드', '멜톤', '펠트', '방수천', '캔버스', '데님', '메쉬', '나일론', '노방', '양단', '립스탑', '반짝이'],
  patterns: ['밀리터리', '애니멀'],
  hardUses: ['코트', '정장', '청바지', '카고바지', '바지', '파티복', '웨딩', '우비'],
  softUses: ['잠옷', '홈웨어', '티셔츠', '맨투맨', '블라우스', '원피스'],
  softColors: ['화이트', '아이보리', '파스텔', '베이지', '연핑크', '하늘색', '연두', '노랑'],
  darkColors: ['블랙', '차콜'],
};
const STRICT = ['방수천', '한복 원단', '노방', '양단']; // 소재가 곧 주제인 행사(장마·한복): 색을 맞추려고 다른 소재를 넣지 않는다

const has = (list, words) => (words ?? []).some((w) => (list ?? []).some((v) => norm(v) === norm(w)));
/** 그 칸 사진에 쓸 수 있는 원단 (아기 칸은 거친 원단을 뺀다). storeId 가 있으면 그 가게 원단만 */
const poolOf = (fabrics, { slot = '', exclude = [], avoid = [], storeId = '' }) => (fabrics ?? []).filter((f) => !exclude.includes(f.id) && !has(f.materials, avoid) && (!storeId || f.storeId === storeId)
  && !(slot === 'baby' && (has(f.materials, BABY.avoid) || has(f.patterns, BABY.patterns) || (f.uses.length && f.uses.every((u) => BABY.hardUses.includes(u))))));
/** 그 칸 주제의 소재 (정해 둔 것이 없으면 이번 계절 소재) */
export const themeWords = (theme = {}, season = {}) => (theme.fabrics?.length ? theme.fabrics : (season.materials ?? []));
/** 원단이 맞는 소재 말 하나 (words 앞쪽부터) | undefined */
export const matchOf = (f, words) => (words ?? []).find((w) => has(f.materials, [w]));
/** 그 칸 주제의 소재에 맞는 원단 전부: 광고 가게를 이 칸에 둘 수 있는지 볼 때 쓴다 */
export const themeMatches = (fabrics, { theme = {}, season = {}, ...rest } = {}) => (theme.memorial ? [] : poolOf(fabrics, rest).filter((f) => has(f.materials, themeWords(theme, season))));

// 소재 이름은 칸과 달라도 그 배너에 어울리는 원단 (광고 가게에 칸 소재가 하나도 없을 때만, 2026-12-15 사용자: "광고 받은 가게의 원단으로, 배너 조건에 맞는")
const COLD = ['기모', '플리스', '누빔', '뽀글이', '울', '울 혼방', '플란넬', '코듀로이', '멜톤', '벨벳', '극세사', '퍼', '트위드', '펠트'];
const HOT = ['린넨', '거즈', '이중거즈', '시어서커', '시폰', '메쉬', '노방', '레이스', '얇은 니트'];
const OFF_SEASON = { 겨울: HOT, 여름: COLD, 봄: ['기모', '플리스', '누빔', '뽀글이', '퍼', '멜톤', '울'], 가을: ['시어서커', '시폰', '메쉬'] };
const VAGUE = ['폴리에스터', '나일론', '반짝이', '보자기용 면', '캐릭터 면', '한복 원단', '양단', '커튼 원단', '체크']; // 글에 소재로 쓰기 어색한 말은 다른 말이 없을 때만
/**
 * 광고 가게 원단 중 이 배너의 계절·색·두께 조건에 맞는 것 { fabrics, words } | null. words: 글과 '더보기'에 쓸 그 원단의 소재 이름 하나
 * 행사 = 행사 색, 계절 = 이번 계절 두께(중간 두께는 계절 색까지), 만들기 = 철이 맞고 얇지 않은 것, 아기 = 부드러운 면과 연한 색, 트렌드 = 트렌드 색이나 무늬, 소개 칸 = 모두
 */
export function looseMatches(fabrics, { slot = '', theme = {}, season = {}, ...rest } = {}) {
  if (theme.memorial || has(theme.fabrics, STRICT)) return null;
  const off = OFF_SEASON[season.name] ?? [];
  const thick = String(theme.thickness ?? season.thickness ?? '').split('~');
  const inSeason = (f) => !has(f.materials, off);
  const fits = {
    holiday: (f) => (theme.colors?.length ? has(f.colors, theme.colors) && !f.patterns.includes('밀리터리') : inSeason(f) && thick.includes(f.thickness)),
    season: (f) => inSeason(f) && (thick.includes(f.thickness) || (f.thickness === '중간' && has(f.colors, season.colors))),
    diy: (f) => inSeason(f) && (thick.includes(f.thickness) || f.thickness === '중간'),
    baby: (f) => inSeason(f) && has(f.materials, ['면']) && has(f.colors, BABY.softColors),
    trend: (f) => has(f.colors, theme.colors) || has(f.patterns, theme.patterns),
    new: () => true,
  }[slot];
  const list = fits ? poolOf(fabrics, { slot, ...rest }).filter(fits) : [];
  if (!list.length) return null;
  const words = (skip) => { const n = new Map(); for (const f of list) for (const m of f.materials) if (!skip.includes(m) && !/^(순면|면 \d+수)$/.test(m)) n.set(m, (n.get(m) ?? 0) + 1); return [...n].sort((a, b) => b[1] - a[1])[0]?.[0]; };
  const word = words(VAGUE) ?? words([]);
  return word ? { fabrics: list.filter((f) => has(f.materials, [word])), words: [word] } : null;
}

/**
 * 칸 하나의 사진 원단 후보 (잘 맞는 순). 제미나이가 이 중에서 배너 분위기에 가장 맞는 하나를 고른다.
 * 그 칸 소재에 맞는 원단만 넣고, 맞는 원단이 ENOUGH 개보다 적으면 이번 계절 소재로 채운다. 행사 색이 모자라면 그 색의 도톰하기가 맞는 원단을 더한다.
 * 순서: 행사·트렌드 색·무늬 → 계절 색·무늬 → 무늬 있는 원단(어느 원단인지 알아보기 쉬움) → 두께
 * recent: 지난 회차들에 쓴 원단(맨 뒤로), exclude: 넣지 않을 원단, avoid: 피할 소재(아기 칸)
 * want: 관리자가 다시 만들기에서 부탁한 색·무늬 { colors, patterns } → 맞는 원단을 소재보다 먼저
 * storeId: 광고 칸이면 그 가게 원단만. 주제에 맞는 원단이 적어도 다른 소재로 채우지 않는다
 */
export function photoCandidates(fabrics, { slot = '', theme = {}, season = {}, week = '', recent = [], exclude = [], avoid = [], want = null, storeId = '', limit = CANDIDATES } = {}) {
  if (theme.memorial) return []; // 기리는 날은 원단을 보여 주지 않는다
  const baby = slot === 'baby';
  const pool = poolOf(fabrics, { slot, exclude, avoid, storeId });
  const solid = ['무지', '솔리드', '민무늬'];
  const real = (patterns) => (patterns ?? []).filter((p) => !solid.includes(p));
  const thick = String(theme.thickness ?? season.thickness ?? '').split('~');
  // 행사 색은 앞에 적힌 색일수록 (크리스마스: 레드·그린이 화이트보다 먼저)
  const colorScore = (f) => { const i = (theme.colors ?? []).findIndex((c) => has(f.colors, [c])); return i < 0 ? 0 : 4 - Math.min(i, 5) * 0.3; };
  const babyScore = (f) => (baby ? (has(f.colors, BABY.softColors) ? 1 : 0) + (has(f.uses, BABY.softUses) ? 1 : 0) - (has(f.colors, BABY.darkColors) ? 3 : 0) : 0);
  const wanted = themeWords(theme, season);
  const matScore = (f) => { const i = wanted.findIndex((w) => has(f.materials, [w])); return i < 0 ? 0 : 2 - Math.min(i, 3) * 0.3; }; // 칸 소재에 맞으면 앞에, 먼저 적힌 소재일수록
  const score = (f) => matScore(f) + colorScore(f) + babyScore(f) + (has(f.patterns, real(theme.patterns)) ? 4 : 0)
    + (has(f.colors, season.colors) ? 1 : 0) + (has(f.patterns, real(season.patterns)) ? 1 : 0)
    + (real(f.patterns).length ? 1 : 0) + (thick.includes(f.thickness) ? 1 : 0) - (recent.includes(f.id) ? 100 : 0);
  const order = (list) => list.map((f) => ({ f, s: score(f), k: shuffleKey(f.id, week) })).sort((a, b) => b.s - a.s || a.k - b.k).map((x) => x.f);
  const out = [];
  const stores = new Map();
  const take = (list, words, max = limit) => {
    // 소재가 여러 개면 골고루: 한 소재(예: 기모)가 후보를 다 차지하지 않게 나눈다
    const lane = new Map();
    const most = Math.ceil(limit / Math.max(1, words.length)) + 1;
    for (const step of ['골고루', '가게만', '끝까지']) { // 맞는 원단이 한 가게에만 있으면 마지막에는 그 가게 원단도 다 넣는다
      for (const f of order(list)) {
        if (out.length >= max) return;
        const w = words.find((x) => has(f.materials, [x])) ?? '';
        if (out.includes(f) || (step !== '끝까지' && (stores.get(f.store) ?? 0) >= PER_STORE) || (step === '골고루' && (lane.get(w) ?? 0) >= most)) continue;
        out.push(f);
        stores.set(f.store, (stores.get(f.store) ?? 0) + 1);
        lane.set(w, (lane.get(w) ?? 0) + 1);
      }
    }
  };
  if (want?.colors?.length || want?.patterns?.length) {
    const asked = pool.filter((f) => (!want.colors?.length || has(f.colors, want.colors)) && (!want.patterns?.length || has(f.patterns, want.patterns)));
    take(asked.filter((f) => has(f.materials, wanted)), wanted);
    take(asked, []);
    if (out.length) return out;
  }
  take(pool.filter((f) => has(f.materials, wanted)), wanted);
  if (!storeId && out.length < ENOUGH) take(pool.filter((f) => has(f.materials, season.materials)), season.materials ?? []);
  if (!storeId && out.length < ENOUGH) take(pool, []);
  // 행사 색 원단이 모자라면(지난 회차들에 쓴 것은 빼고 셈) 그 색의 계절 원단, 그다음 도톰하기가 맞는 원단으로 채운다
  const fresh = (f) => has(f.colors, theme.colors) && !recent.includes(f.id);
  if (!storeId && theme.colors?.length && !has(wanted, STRICT)) {
    const lack = () => ENOUGH + 1 - out.filter(fresh).length;
    const festive = pool.filter((f) => fresh(f) && !f.patterns.includes('밀리터리'));
    // 행사 칸만 다른 소재까지 (계절 칸에 겨울 린넨이 들어오지 않게, 2026-12-15)
    for (const list of slot !== 'holiday' ? [festive.filter((f) => has(f.materials, wanted))] : [festive.filter((f) => has(f.materials, season.materials)), festive.filter((f) => thick.includes(f.thickness)), festive.filter((f) => f.thickness === '중간')])
      if (lack() > 0) take(list, [], out.length + lack());
  }
  return out.sort((a, b) => score(b) - score(a)).slice(0, limit);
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

/** 지난 회차에 광고 가게가 나온 배너 { S05: 'diy' } (history.json 의 ads). 없으면 {} */
export function previousAdSlots(week, outDir = path.join(ROOT, 'out')) {
  try {
    return JSON.parse(fs.readFileSync(path.join(outDir, 'history.json'), 'utf8')).filter((h) => h?.week < week).sort((a, b) => (a.week < b.week ? 1 : -1))[0]?.ads ?? {};
  } catch { return {}; }
}

// ── 검수: AI 가 사진에서 본 색·무늬를 원단 자료와 맞춰 본다 (2026-12-15 사용자: "에이전트가 최대한 검수") ──
// AI 의 '통과'만 믿지 않는다: 검정 헤링본 원단인데 갈색 옷 사진을 통과시킨 적이 있다. 색·무늬를 따로 적게 하고 판단은 코드가 한다.
export const SEEN_COLORS = ['화이트', '아이보리', '베이지', '브라운', '카멜', '그레이', '차콜', '블랙', '레드', '와인', '핑크', '오렌지', '노랑', '연두', '그린', '청록', '하늘색', '블루', '네이비', '라벤더', '퍼플'];
export const SEEN_PATTERNS = ['무지', '체크', '줄무늬', '꽃·잎', '도트', '그 밖의 무늬'];
const NEAR = [['화이트', '아이보리', '베이지'], ['베이지', '카멜', '브라운'], ['브라운', '와인'], ['그레이', '차콜', '화이트'], ['차콜', '블랙'], ['레드', '와인', '오렌지'], ['핑크', '라벤더', '레드'], ['오렌지', '노랑', '카멜'],
  ['노랑', '베이지'], ['연두', '그린', '노랑'], ['그린', '청록'], ['청록', '블루', '하늘색'], ['하늘색', '블루', '화이트', '그레이'], ['블루', '네이비'], ['네이비', '블랙', '차콜'], ['라벤더', '퍼플', '하늘색'], ['퍼플', '와인']];
const SEEN_AS = { 연핑크: '핑크', '더스티 핑크': '핑크', 마젠타: '핑크', 딥그린: '그린', 살구: '핑크', 브릭: '레드', 실버: '그레이', 골드: '노랑', 시안: '하늘색', 카키: '그린' };
const isNear = (a, b) => a === b || NEAR.some((g) => g.includes(a) && g.includes(b));
const CHECKED = ['체크', '하운드투스', '아가일'];
/** 사진에서 본 { colors, pattern } 이 원단과 다르면 까닭(글), 맞거나 알 수 없으면 '' */
export function seenMismatch(f, seen) {
  if (!f || !seen) return '';
  const real = f.photoColors.map((c) => SEEN_AS[c] ?? c).filter((c) => SEEN_COLORS.includes(c));
  const colors = (seen.colors ?? []).filter((c) => SEEN_COLORS.includes(c));
  if (real.length && colors.length && !colors.some((c) => real.some((r) => isNear(c, r)))) return `원단은 ${f.photoColors.join('·')} 색인데 사진은 ${colors.join('·')} 색이에요`;
  const plain = !f.patterns.length || f.patterns.every((p) => ['무지', '솔리드', '민무늬'].includes(p));
  if (plain && ['체크', '줄무늬', '꽃·잎', '도트'].includes(seen.pattern)) return `원단은 무늬가 없는데 사진은 ${seen.pattern} 무늬예요`;
  if (has(f.patterns, CHECKED) && ['무지', '꽃·잎', '도트'].includes(seen.pattern)) return `원단은 ${f.patterns.join('·')} 무늬인데 사진은 ${seen.pattern}예요`;
  if (has(f.patterns, ['플라워']) && ['무지', '체크', '줄무늬'].includes(seen.pattern)) return `원단은 꽃무늬인데 사진은 ${seen.pattern}예요`;
  return '';
}

/**
 * 배너 글이 사진 속 원단의 자료와 다르면 까닭들 (2026-12-15 실제 AI 시험: 울 트윌에 '누빔', 면 혼방에 '순면'이라고 썼다)
 * words: 소재로 볼 말(원단 자료에 나오는 소재), ok: 그 칸 주제라 써도 되는 말
 */
export function copyMismatch(text, f, words, ok = []) {
  const out = [];
  const pure = /^\S+ 100%$/.test(String(f.blend ?? '').trim());
  if (/순면|순모|100\s*%/.test(text) && !(pure && (!/순면/.test(text) || has(f.materials, ['순면', '면'])))) out.push(`혼용률이 '${f.blend}'라서 '${text.match(/순면|순모|100\s*%/)[0]}' 같은 말은 쓸 수 없어요`);
  const mine = [f.name, f.kind, ...f.materials, ...ok].join(' ');
  const w = words.filter((x) => [...x].length > 1 && x !== '순면' && text.includes(x) && !mine.includes(x)).sort((a, b) => b.length - a.length)[0];
  if (w) out.push(`사진 속 원단(${f.name})은 '${w}' 원단이 아니에요`);
  const colors = f.photoColors.map((c) => SEEN_AS[c] ?? c).filter((c) => SEEN_COLORS.includes(c));
  const c = SEEN_COLORS.find((x) => text.includes(x) && !f.name.includes(x) && colors.length && !colors.some((y) => isNear(x, y)));
  if (c) out.push(`사진 속 원단은 ${f.photoColors.join('·')} 색이라 '${c}' 같은 말은 쓸 수 없어요`);
  return out;
}

/** 제미나이에게 보여 줄 후보 한 줄 */
export const describeFabric = (f) => `${f.id} ${f.name} (${[f.nameEn, f.blend, `무늬 ${f.patterns.join('·')}`, `색 ${f.photoColors.join('·')}`, `두께 ${f.thickness}`, f.uses.length ? `쓰임 ${f.uses.slice(0, 4).join('·')}` : '', f.store && `가게 ${f.store}`].filter(Boolean).join(', ')})`;

/**
 * 그림 AI 주문서 맨 앞에 붙이는 문장: 같이 보낸 원단 사진대로 만들라고 한다.
 * 장면·구도 조건이 아니라 '첨부한 사진이 무엇인지' 알려 주는 말이다.
 */
export const FABRIC_REF_LINE = 'The attached reference image is a close-up swatch of a real fabric. The main handmade item in this photo is sewn from exactly that fabric: same print, same colors, same weave, at a natural scale. Take the fabric colors from the reference image, even if the description names another color. Show the finished item, not the swatch itself.';
export const withFabricRef = (prompt) => `${FABRIC_REF_LINE} ${String(prompt ?? '').trim()}`;
