// 4단계: AI(제미나이 또는 Claude)가 6칸의 배너 문구·글씨체·포인트 색·사진 주문서·원단 조건을 쓰고, 코드가 규칙을 검사한다.
// 실행: 배너에이전트 폴더에서 `npm run plan -- 2026-12-21` (트렌드 → 배너 6장 → '더보기' 원단까지 한 번에)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, readJson, loadEnv, periodStart, todayKst, daysBetween, CYCLE_ANCHOR, CYCLE_DAYS } from './lib.mjs';
import { searchWordInfo, clashes } from './search_rank.mjs';
import { SLOTS, seasonFor, loadRules, loadHolidays, pickCalendarThemes, pickNewTheme } from './calendar.mjs';
import { askJson, makeAi, explainError } from './ai.mjs';
import { same, relatedQuery, relatedFabrics } from './recommend.mjs';
import { summarizeTrends } from './trend.mjs';
import { PHOTO_SETS, shapeOf } from './design_photos.mjs';
import { previousScenes, describePrevious, previousSceneErrors } from './scenes.mjs';

// ── 규칙 검사 (AI 없음) ───────────────────────────────
const LIMITS = { eyebrow: 16, title: 12, desc: 20 };
export const CREAM = '#F8F3EA'; // 배너 가운데 글 바탕색
const BANNED = [/가격/, /할인/, /최저가/, /세일/, /특가/, /%/, /\d[\d,]*\s*원(?!단)/,
  // 행사·판촉 말 (2026-12-12 사용자 요청: 배너 글과 사진 모두에서 뺀다)
  /모음전/, /기획전/, /이벤트/, /한정/, /증정/, /무료/, /\d\s*\+\s*\d/, /사은품/, /쿠폰/, /적립/, /타임\s*딜/, /원\s*플러스\s*원/];
const ENGLISH_BANNED = /sale|discount|cheap|price|deal|\boff\b|\bevent\b|limited|\bfree\b|giveaway|coupon|\bbogo\b|promo/i;
// 사진 주문서(영어)에 들어가면 그림 AI 가 판촉 간판·가격표·'SALE' 글씨를 그리는 말 (2026-12-12 사용자 요청)
const IMAGE_SALES = /\bsales?\s+(?:signs?|banners?|posters?|tags?)\b|\b(?:on\s+)?sale\b|\bdiscounts?\b|\bprice(?:\s+tags?|s)?\b|\bpromo(?:tion(?:al)?)?\b|\blimited[-\s]+(?:edition|time|offer|stock)s?\b|\bfree\s+(?:gifts?|shipping|samples?)\b|\bgiveaways?\b|\bcoupons?\b|\bbogo\b|\b1\s*\+\s*1\b|\bbuy\s+one\s+get\s+one\b|\bspecial\s+offers?\b|\bclearance\b|\bbargains?\b|\bdeals?\b|\bevent\s+(?:banner|sign|poster)s?\b|%|모음전|기획전|이벤트|한정|증정|무료|세일|할인|특가|사은품|쿠폰/gi;
const NO_EVIDENCE = /인기|유행|요즘|트렌드|뜨는|대세|hot|trend|popular/i;
export const FONTS = ['serif', 'sans']; // serif: 명조(차분·감성), sans: 굵은 고딕(밝고 경쾌)
const MEMORIAL_BANNED = /구매|주문|쇼핑|선물|원단|만들/;
const BASE_MATERIALS = ['면', '순면', '오가닉 면']; // 계절과 상관없이 쓰는 기본 면
const len = (s) => [...String(s ?? '')].length;

/** 글에 들어간 금지어(가격·할인 등) */
export function bannedWords(text) {
  return BANNED.map((re) => String(text).match(re)?.[0]).filter(Boolean);
}

/** 사진 주문서에 든 판촉 말 */
export function imageSalesWords(text) {
  return [...new Set((String(text ?? '').match(IMAGE_SALES) ?? []).map((w) => w.trim()))];
}

/** 사진 주문서에서 판촉 말을 지운다 (AI 가 고쳐 쓰지 못한 경우의 마지막 안전장치). 그림 AI 에게 보내기 전에 부른다 */
export function cleanImagePrompt(text) {
  return String(text ?? '')
    .replace(IMAGE_SALES, ' ')
    .replace(/\s+([,.])/g, '$1')
    .replace(/(,\s*){2,}/g, ', ')
    .replace(/^[\s,]+|[\s,]+$/g, '')
    .replace(/\s{2,}/g, ' ');
}

/** WCAG 대비. 1(같은 색) ~ 21(흰색과 검정) */
export function contrastRatio(hexA, hexB) {
  const lum = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [hi, lo] = [lum(hexA), lum(hexB)].sort((a, b) => b - a);
  return (hi + 0.05) / (lo + 0.05);
}

/** 상자 색 위에 얹을 글자색: 검정에 가까운 색이 되면 그것, 아니면 흰색 */
export function pickTextColor(boxColor) {
  const dark = '#1A1A1A';
  const light = '#FFFFFF';
  if (contrastRatio(boxColor, dark) >= 4.5) return dark;
  return contrastRatio(boxColor, light) >= contrastRatio(boxColor, dark) ? light : dark;
}

/** 이 칸에서 쓸 수 있는 소재 */
export function allowedMaterials(theme, season) {
  return [...new Set([...season.materials, ...season.babyMaterials, ...(theme.fabrics ?? [])])];
}

/**
 * 이번 회차 ①행사·③DIY 칸의 주인공 원단 (이름에 들어간 소재, DIY 는 첫 소재).
 * ⑥칸 검색 단어가 이것과 같으면 두 칸이 같은 원단을 말하게 된다 (2026-12-11 점검: ③ 누빔 방석 + ⑥ 누빔).
 */
export function busyWords(themes) {
  const words = [];
  for (const slot of ['holiday', 'diy']) {
    const t = themes[slot];
    if (!t || t.memorial) continue;
    const name = `${t.theme ?? ''} ${t.scene ?? ''}`;
    words.push(...(t.fabrics ?? []).filter((f) => name.includes(f)));
    if (slot === 'diy' && t.fabrics?.[0]) words.push(t.fabrics[0]);
  }
  return [...new Set(words)];
}

/** 칸끼리 제목이 같으면 뒤 칸에 문제로 적는다 (AI 가 다시 쓰거나, 규칙표 문구로) */
export function sameTitleErrors(banners) {
  const seen = new Map();
  const errors = {};
  for (const b of banners) {
    const key = String(b.title ?? '').replace(/\s/g, '');
    if (!key) continue;
    if (seen.has(key)) (errors[b.slot] ??= []).push(`${b.slot}: 제목 '${b.title}'이 ${seen.get(key)} 칸과 같아요. 칸마다 다르게 써 주세요`);
    else seen.set(key, b.slot);
  }
  return errors;
}

/** 배너 한 장 검사. errors 가 비어 있으면 통과. */
export function checkDraft(draft, { theme, season }) {
  const errors = [];
  const label = theme.label;
  const desc = Array.isArray(draft.desc) ? draft.desc : [];
  if (!draft.eyebrow || len(draft.eyebrow) > LIMITS.eyebrow) errors.push(`${label}: 작은 문구는 1~${LIMITS.eyebrow}자로 (지금 ${len(draft.eyebrow)}자)`);
  if (!draft.title || len(draft.title) > LIMITS.title) errors.push(`${label}: 제목은 1~${LIMITS.title}자로 (지금 ${len(draft.title)}자: ${draft.title})`);
  if (desc.length !== 2 || !desc[0] || (!desc[1] && !theme.memorial)) errors.push(`${label}: 설명은 2줄로`);
  desc.forEach((line, i) => { if (len(line) > LIMITS.desc) errors.push(`${label}: 설명 ${i + 1}줄은 ${LIMITS.desc}자 이하로 (지금 ${len(line)}자)`); });

  const text = [draft.eyebrow, draft.title, ...desc].join(' ');
  for (const w of bannedWords(text)) errors.push(`${label}: 문구에 '${w}'를 쓸 수 없어요 (가격·할인 금지)`);
  if (theme.memorial) {
    const w = text.match(MEMORIAL_BANNED)?.[0];
    if (w) errors.push(`${label}: 기리는 날에는 판매 말('${w}')을 쓰지 않아요`);
  }

  // 계절로 고른 ⑥칸 단어에 '손님이 많이 찾는' 이라고 쓰면 거짓말
  if (theme.fromSeason) {
    const w = text.match(/검색|자주 찾|많이 찾|인기|손님들이/)?.[0];
    if (w) errors.push(`${label}: 이번엔 손님 검색 자료가 아니라 계절로 고른 원단이라 '${w}'라고 쓸 수 없어요`);
  }

  // 새 원단이 없는 주에 '새로·방금·신상·입고' 라고 쓰면 거짓말
  if (theme.stale) {
    const w = text.match(/새로|방금|신상|입고|새 원단/)?.[0];
    if (w) errors.push(`${label}: 이번엔 새 원단이 없어서 '${w}'라고 쓸 수 없어요 (최근에 들어온 원단이에요)`);
  }

  const en = text.match(ENGLISH_BANNED)?.[0];
  if (en) errors.push(`${label}: 문구에 '${en}'를 쓸 수 없어요 (가격·할인 금지)`);
  const salesInPhoto = imageSalesWords([draft.imagePrompt, ...(Array.isArray(draft.designPrompts) ? draft.designPrompts : [])].join(' '));
  if (salesInPhoto.length) errors.push(`${label}: 사진 주문서에 판촉 말(${salesInPhoto.join(', ')})을 쓸 수 없어요. 원단과 만든 물건만 그리게 고쳐 주세요`);
  if (!FONTS.includes(draft.titleFont)) errors.push(`${label}: 제목 글씨체는 ${FONTS.join(' 또는 ')}`);
  if (theme.memorial && draft.titleFont !== 'serif') errors.push(`${label}: 기리는 날 제목은 명조(serif)로`);
  if (!/^#[0-9A-Fa-f]{6}$/.test(draft.pointColor ?? '')) {
    errors.push(`${label}: 포인트 색은 #RRGGBB 모양으로`);
  } else if (contrastRatio(draft.pointColor, CREAM) < 4.5) {
    errors.push(`${label}: 포인트 색 ${draft.pointColor} 이 너무 밝아요 (크림색 바탕에서 제목이 잘 안 보여요)`);
  }

  if (!theme.memorial) {
    const materials = draft.fabricQuery?.materials ?? [];
    if (!materials.length) errors.push(`${label}: 원단 조건에 소재가 없어요`);
    const allowed = allowedMaterials(theme, season);
    for (const m of materials) {
      if (!BASE_MATERIALS.includes(m) && !allowed.some((a) => same(a, m))) errors.push(`${label}: '${m}'는 이번 계절(${season.name}) 소재표에 없어요`);
    }
  }
  return { errors };
}

// ── AI 에게 받는 모양 ───────────────────────────────
const strs = { type: 'array', items: { type: 'string' } };
const QUERY_SCHEMA = {
  type: 'object',
  properties: { materials: strs, thickness: { type: 'string' }, colors: strs, patterns: strs, uses: strs, avoid: strs },
  required: ['materials', 'thickness', 'colors', 'patterns', 'uses', 'avoid'],
  additionalProperties: false,
};
const DRAFT_SCHEMA = {
  type: 'object',
  properties: {
    slot: { type: 'string', enum: SLOTS.map((s) => s.slot) },
    theme: { type: 'string' },
    eyebrow: { type: 'string' },
    title: { type: 'string' },
    titleFont: { type: 'string', enum: FONTS },
    desc: strs,
    pointColor: { type: 'string' },
    imagePrompt: { type: 'string' },
    designPrompts: strs,
    fabricQuery: QUERY_SCHEMA,
  },
  required: ['slot', 'theme', 'eyebrow', 'title', 'titleFont', 'desc', 'pointColor', 'imagePrompt', 'designPrompts', 'fabricQuery'],
  additionalProperties: false,
};
const PLAN_SCHEMA = { type: 'object', properties: { banners: { type: 'array', items: DRAFT_SCHEMA } }, required: ['banners'], additionalProperties: false };

const PLAN_SYSTEM = `너는 대구 서문시장 원단 가게들을 잇는 온라인 서비스 '큰장이음'의 메인 배너 기획자다.
매주 ${SLOTS.length}칸의 배너를 만든다. 손님은 원단을 사서 직접 만드는 사람(아기 엄마, 소잉·DIY 취미층)이다.
칸마다 성격이 다르다: ① 행사·기념일(크리스마스·설날·추석·할로윈·졸업·입학 등), ② 계절 원단, ③ DIY 추천(이번 주 만들기 거리 하나를 콕 집어), ④ 아기 엄마, ⑤ 패션 트렌드, ⑥ 손님이 많이 찾는 원단, ⑦ 새로 들어온 원단. 칸끼리 제목·소품이 겹치지 않게 그 칸 성격이 바로 보이게 쓴다.

배너 모양: 가로로 아주 넓은 배너(16:5) 한 장이 사진이다. 사진 위 오른쪽에 반투명 크림색 막을 깔고 글을 얹는다: eyebrow(작은 감성 한 줄) → title(아주 큰 제목, pointColor 색) → desc(설명 2줄) → 작은 '원단 더보기' 버튼.
예시: eyebrow "내 손으로 채우는 연말 무드", title "설레는 크리스마스", desc ["트리 장식, 테이블 데코, 연말 소품까지", "한 번에 준비하는 크리스마스 패브릭"]

지킬 것:
- eyebrow ${LIMITS.eyebrow}자, title ${LIMITS.title}자, desc 2줄 각 ${LIMITS.desc}자 이하. 띄어쓰기도 센다. title 은 짧고 힘 있게.
- titleFont 는 'sans'(아주 굵은 고딕, 기본) 또는 'serif'(명조, 차분한 날). 대부분 'sans' 로 쓴다.
- pointColor 는 제목에 쓰는 진한 색 #RRGGBB. 크림색 바탕(${CREAM})에서 또렷하게 보일 만큼 진하게(예: 크리스마스 레드 #9B1C2E, 숲 초록 #2F4A3A, 네이비 #24324A, 밤색 #6B4A33). 사진 속 원단 색과 맞춘다.
- 가격, 할인, 최저가, 세일, 특가, %, 금액, SALE, OFF 를 쓰지 않는다.
- 모음전, 기획전, 이벤트, 한정, 증정, 무료, 1+1, 사은품, 쿠폰 같은 판촉 말도 쓰지 않는다. imagePrompt 와 designPrompts 에도 sale·discount·price tag·promotion·limited·free gift·coupon·1+1·event banner 같은 판촉 말이나 간판·가격표를 넣지 않는다.
- 원단 이름과 fabricQuery.materials 는 칸마다 준 '쓸 수 있는 소재'에서만 고른다.
- memorial(기리는 날) 칸은 판매·구매·원단·만들기 말 없이 기리는 문구만 쓴다. titleFont 는 'serif', desc 2번째 줄은 빈 문자열이어도 되고, fabricQuery 는 모두 빈 값이다.
- early(미리 준비) 칸은 "미리 준비해요" 느낌으로 쓴다.
- imagePrompt 는 영어 한 문단으로, 이 배너 사진에 그릴 것을 쉼표로 이어 자세히 적는다. 코드는 장면을 덧붙이지 않고 이 글만 그림 AI 에게 보낸다. 앞쪽에는 그 원단으로 손수 만든 완성품(예: 퀼팅 원단으로 만든 트리, 패브릭 선물 포장)과 그 칸 주제와 원단 조건에 맞는 원단(접힌 원단, 원단 두루마리, 색과 무늬까지)을 주인공으로, 이어서 실패·가위·줄자 같은 바느질 도구, 계절 소품을 적어 6~9가지로 하고, 마지막에 장소·빛·구도를 그 칸에 맞게 네가 정해 적는다. 단, 사진 오른쪽 45%에는 글이 올라가므로 주인공(완성품·원단)은 왼쪽 절반에 두고, 오른쪽은 흐린 배경이나 빈 바닥처럼 단순하게 비워 두라고 구도에 영어로 꼭 적는다(예: "main items arranged on the left half, the right side softly blurred and uncluttered"). 원단·소품 부분 예: "folded red and green tartan plaid fabric, cream quilted fabric christmas tree ornaments, red thread spools, small scissors, dried orange slices, pine branches, warm fairy lights". 실제 가게는 넣지 않는다. 칸마다 장면과 소품이 겹치지 않게.
- designPrompts 는 웹사이트 배너 디자인 틀에 들어갈 사진들이다. 칸마다 준 '웹사이트사진자리'의 수만큼, 그 순서대로 영어 한 문단씩 쓴다. 자리 크기(세로로 긴·정사각형·가로로 긴)에 어울리게 장면·빛·구도를 네가 정하고, 그 칸의 원단과 만든 물건이 잘 보이게. 큰 사진(imagePrompt)과도, 서로끼리도 다른 장면으로.
- '지난 회차 사진'이 주어지면, imagePrompt 와 designPrompts 의 장소·빛·구도·소품 배치를 같은 칸의 지난 사진과 겹치지 않게 새로 정한다. 그 안에서 그 칸 주제에 가장 잘 어울리는 장면을 고른다.
- 말투는 친근한 해요체.`;

/** 6칸 정보를 AI 에게 보낼 글로 */
function describeSlots(slotThemes, season, trends) {
  // 칸 성격 설명 (AI 가 칸마다 다르게 쓰도록)
  const ROLE = {
    holiday: '다가오는 행사·기념일에 맞춘 원단과 소품',
    season: '이번 계절 색·두께·소재에 맞는 원단',
    diy: 'theme 의 만들기 하나를 콕 집어 "이번 주 이거 만들어 봐요" 느낌으로. 사진도 그 완성품과 재료 위주',
    baby: '아기 엄마를 위한 부드럽고 안전한 원단과 아기 용품',
    trend: '이번 시즌 패션 색·무늬·소재',
    search: '손님들이 요즘 검색창에 많이 찾는 단어(theme)의 원단',
    new: '가게에 새로 들어온 원단 소개. 새 원단 이름 목록(scene)을 참고',
  };
  // 새 원단이 없어 예전 원단으로 채운 주: '새로·방금·신상' 이라고 쓰면 거짓말
  if (slotThemes.search?.fromSeason) ROLE.search = '이맘때 많이 쓰는 원단(theme) 소개. 손님 검색 자료가 아니라 계절로 고른 것이니 "검색·자주 찾는·많이 찾는·인기" 같은 말은 쓰지 않는다';
  if (slotThemes.new?.stale) ROLE.new = '최근에 가게에 들어온 원단 소개. 이번 달 새 원단은 없으니 "새로·방금·신상·입고" 같은 말은 쓰지 않는다. 원단 이름 목록(scene)을 참고';
  return SLOTS.map(({ slot, label }) => {
    const t = slotThemes[slot];
    const info = {
      slot, label, 칸성격: ROLE[slot], theme: t.theme, memorial: !!t.memorial, early: !!t.early,
      ...(t.daysLeft !== undefined ? { daysLeft: t.daysLeft } : {}),
      ...(t.scene ? { scene: t.scene } : {}),
      ...(t.memorial ? {} : { 쓸수있는소재: allowedMaterials(t, season), 두께: t.thickness ?? season.thickness }),
      웹사이트사진자리: (PHOTO_SETS[slot] ?? []).map(shapeOf),
    };
    if (slot === 'trend') {
      info.트렌드 = { colors: trends.colors, materials: trends.materials, patterns: trends.patterns, note: '트렌드 소재나 이번 계절 소재 중 어울리는 조합 하나를 골라 theme 에 적는다' };
      if (trends.fallback) info.트렌드.note = '이번 주는 트렌드 검색을 못 해 계절 기본값이다. "요즘 뜨는", "유행" 같은 말은 쓰지 말고 계절 추천으로 쓴다';
    }
    return JSON.stringify(info);
  }).join('\n');
}

// ── AI 가 안 될 때 규칙으로 쓰는 문구 (2026-12-11 사용자 요청: 실패해도 지난 배너에 머물지 않게) ──
const EN = {
  기모: 'brushed fleece fabric', 플리스: 'polar fleece fabric', 누빔: 'quilted cotton fabric', 뽀글이: 'cream sherpa boucle fabric',
  울: 'wool fabric', '체크 기모': 'red and green brushed plaid flannel', 펠트: 'felt sheets', 플란넬: 'soft flannel fabric',
  극세사: 'minky microfiber fabric', 면: 'cotton fabric', '면 20수': 'cotton fabric', 린넨: 'natural linen fabric', 거즈: 'double gauze fabric',
  '얇은 니트': 'light knit fabric', 니트: 'knit fabric', '오가닉 면': 'organic cotton fabric', 코듀로이: 'corduroy fabric', 데님: 'denim fabric',
  새틴: 'satin fabric', 시폰: 'chiffon fabric', 벨벳: 'velvet fabric', 레이스: 'lace fabric', 방수: 'waterproof fabric', 캔버스: 'canvas fabric',
};
const EVENT_EN = {
  christmas: 'handmade fabric christmas ornaments, small pine branches, red ribbon', seollal: 'korean new year fabric pouches, bojagi wrapping cloth, small knots',
  chuseok: 'bojagi wrapped gift boxes, autumn persimmons', halloween: 'felt pumpkin and ghost ornaments, autumn leaves',
  'childrens-day': 'handmade fabric toys, small fabric flowers', graduation: 'fabric wrapped flower bouquet, ribbon', 'school-start': 'handmade fabric pencil case and school bag',
};
const enFabrics = (list) => (list ?? []).slice(0, 3).map((k) => EN[k] ?? 'folded fabric').join(', ');
const THICK = { 얇음: '가벼운', '얇음~중간': '산뜻한', 중간: '적당한 두께의', '중간~두꺼움': '포근한', 두꺼움: '도톰한' };
const BABY_ADJ = { 봄: '산뜻한', 여름: '시원한', 장마: '보송한', 가을: '부드러운', 겨울: '포근한' };
/** 이름들을 ', ' 로 잇되 n 자를 넘기 전까지만 (낱말을 자르지 않게) */
const fitJoin = (list, n) => list.map((x) => String(x).trim()).filter(Boolean).reduce((acc, x) => { const next = acc ? `${acc}, ${x}` : x; return [...next].length <= n ? next : acc; }, '');
const cut = (str, n) => { const a = [...String(str)]; return a.length > n ? a.slice(0, n).join('') : String(str); };

/** AI 없이 규칙표만으로 배너 한 장 (검사를 통과하도록 짧게) */
export function ruleBanner(slot, theme, season, { searchWord } = {}) {
  const f = (theme.fabrics ?? []).filter(Boolean);
  const two = f.slice(0, 2).join('·') || season.materials.slice(0, 2).join('·');
  const query = {
    materials: (f.length ? f : season.materials).slice(0, 3),
    thickness: theme.thickness ?? season.thickness ?? '',
    colors: theme.colors ?? season.colors ?? [], patterns: [], uses: [], avoid: [],
  };
  const short = String(theme.theme ?? '').split('·')[0];
  const base = { slot, theme: theme.theme ?? '', titleFont: 'sans', fabricQuery: query };
  const props = 'thread spools, small scissors, measuring tape';
  if (slot === 'holiday' && theme.memorial) {
    return { ...base, eyebrow: '함께 기억하는 날', title: cut(theme.theme, 12), titleFont: 'serif', desc: ['그날의 마음을', '오늘 다시 새겨요'], pointColor: '#3A3A3A',
      imagePrompt: `a single white magnolia flower in a small vase, plain cream linen cloth, soft calm light, minimal, ${TEXT_ROOM}.`,
      fabricQuery: { materials: [], thickness: '', colors: [], patterns: [], uses: [], avoid: [] } };
  }
  const T = {
    holiday: { eyebrow: theme.early ? cut(`미리 준비하는 ${short}`, 16) : cut(`다가오는 ${short}`, 16), title: cut(`${short} 준비`, 12),
      desc: [cut(`${two} 원단으로`, 20), cut(`${short} 소품을 만들어요`, 20)], pointColor: '#9B1C2E',
      imagePrompt: `${enFabrics(f)}, ${EVENT_EN[theme.eventId] ?? EVENT_EN[theme.id] ?? 'festive handmade fabric decorations'}, ${props}.` },
    season: { eyebrow: cut(`${season.name}에 딱 좋은`, 16), title: cut(`${season.name} 원단 모음`, 12),
      desc: [cut(f.slice(0, 3).join('·') || two, 20), cut(`${THICK[query.thickness] ?? '좋은'} 원단으로 준비해요`, 20)], pointColor: '#6B4A33',
      imagePrompt: `stacked folded ${enFabrics(f)}, a fabric roll, ${props}, seasonal ${season.name === '겨울' ? 'pinecones' : 'dried flowers'}.` },
    diy: { eyebrow: '이번엔 이거 만들어 봐요', title: cut(short, 12), desc: [cut(`${two} 원단으로`, 20), '집에서 쉽게 만들어요'], pointColor: '#2F4A3A',
      imagePrompt: `a finished handmade ${theme.projectId ?? 'fabric item'} made of ${enFabrics(f)}, its fabric pieces and pattern paper, ${props}.` },
    baby: { eyebrow: '우리 아기 살에 닿는', title: cut(`${BABY_ADJ[season.name] ?? '부드러운'} 아기 원단`, 12),
      desc: [cut(`${two} 원단으로`, 20), '안심하고 만드는 아기 용품'], pointColor: '#3E5C76',
      imagePrompt: `soft ${enFabrics(f)} in pastel colors, a handmade baby blanket, small fabric bunny toy, wooden rattle, ${props}.` },
    trend: { eyebrow: '이번 시즌 눈여겨볼', title: cut(`${season.name} 감성 컬러`, 12),
      desc: [cut(`${(query.colors ?? []).slice(0, 2).join('·') || '차분한'} 색 원단으로`, 20), '멋스럽게 완성해요'], pointColor: '#24324A',
      imagePrompt: `folded fashion fabrics in ${(query.colors ?? []).length ? 'seasonal colors' : 'calm colors'}, ${enFabrics(f.length ? f : season.materials)}, a handmade fabric tote bag, ${props}.` },
    search: { eyebrow: theme.fromSeason ? '이맘때 많이 쓰는' : '손님들이 자주 찾는', title: cut(`${searchWord ?? short} 원단`, 12),
      desc: [cut(`${searchWord ?? short} 원단을`, 20), '여러 가게에서 한눈에'], pointColor: '#7A3E2E',
      imagePrompt: `stacked ${enFabrics([searchWord])}, a fabric swatch book, ${props}.` },
    new: { eyebrow: theme.stale ? '최근에 들어왔어요' : '새로 들어왔어요', title: theme.stale ? '요즘 들인 원단' : '이번에 온 원단', desc: [fitJoin(Array.isArray(theme.scene) ? theme.scene : String(theme.scene ?? '').split(','), 20) || cut(two, 20), theme.stale ? '가게에서 직접 만나요' : '새 원단을 먼저 만나요'], pointColor: '#5A3D6B',
      imagePrompt: `brand new folded ${enFabrics(f)}, fabric rolls with paper tags without text, ${props}.` },
  }[slot];
  return { ...base, ...T, imagePrompt: `${T.imagePrompt.replace(/\.\s*$/, '')}, ${TEXT_ROOM}.` };
}

/** 글 자리: 사진 오른쪽 45%에 글이 올라간다(render.mjs .banner.wide .copy). 규칙표 문구 사진에도 같은 구도를 적는다 */
export const TEXT_ROOM = 'main items arranged on the left half, the right side softly blurred and uncluttered for text';

/** 사진 주문서에 글 자리(왼쪽에 주인공, 오른쪽은 비움)를 적었는지 */
export function mentionsTextRoom(imagePrompt) {
  const t = String(imagePrompt ?? '').toLowerCase();
  return /\bleft\b/.test(t) && /\bright\b/.test(t);
}

/** 모든 칸을 규칙으로 */
export function ruleBanners(slotThemes, season, opts = {}) {
  return SLOTS.map(({ slot }) => ruleBanner(slot, slotThemes[slot], season, opts));
}

/**
 * 6칸 배너 초안. 규칙 검사에 걸린 칸이 있으면 문제를 알려 주고 한 번 다시 쓰게 해서,
 * 걸린 칸만 다시 쓴 것으로 바꾼다. 그래도 걸리면 errors 를 남긴다(6단계에서 기본 배너로 바꿈).
 */
export async function planBanners({ ai, week, themes, trends, searchWord, searchFrom = 'search', rules, fabrics = [], previous = null }) {
  const season = seasonFor(week, rules.season);
  const label = Object.fromEntries(SLOTS.map((s) => [s.slot, s.label]));
  const slotThemes = {
    holiday: themes.holiday, season: themes.season, diy: themes.diy, baby: themes.baby,
    // 찾은 트렌드 소재(벨벳·레더 등)도 쓸 수 있게 (2026-12-11 점검: 계절표에 없으면 막혀서 트렌드를 못 씀). 못 찾은 주는 계절표만
    trend: { slot: 'trend', label: label.trend, theme: '이번 주 트렌드', fabrics: trends?.fallback ? [] : [...(trends?.materials ?? [])], thickness: season.thickness, memorial: false, showMore: true },
    // 검색 자료가 없거나 오래돼 계절 소재로 고른 회차: '손님이 많이 찾는'이라고 하지 않는다
    search: { slot: 'search', label: searchFrom === 'season' ? '이맘때 많이 쓰는 원단' : label.search, theme: searchWord, fabrics: [searchWord], thickness: season.thickness, memorial: false, showMore: true, fromSeason: searchFrom === 'season' },
    new: themes.new ?? pickNewTheme(week, fabrics, season),
  };
  const prompt = `${week} 주 (${season.name}) 배너 ${SLOTS.length}칸을 만들어 주세요. 칸마다 하나씩, 아래 순서로.\n\n${describeSlots(slotThemes, season, trends)}${describePrevious(previous)}`;
  const structure = (d) => {
    const got = d.banners.map((b) => b.slot);
    return SLOTS.every((s) => got.filter((x) => x === s.slot).length === 1) && got.length === SLOTS.length ? [] : [`${SLOTS.length}칸(${SLOTS.map((s) => s.slot).join(', ')})을 하나씩 써 주세요. 지금: ${got.join(', ')}`];
  };
  const check = (banners) => { const dup = sameTitleErrors(banners); return Object.fromEntries(banners.map((b) => {
    const { errors } = checkDraft(b, { theme: slotThemes[b.slot], season });
    errors.push(...(dup[b.slot] ?? []));
    if (!b.ruleCopy) errors.push(...previousSceneErrors(b, previous)); // 규칙표 문구는 장면이 정해져 있어 바꿀 수 없음
    if (!mentionsTextRoom(b.imagePrompt)) errors.push(`${b.slot}: imagePrompt 구도에 '주인공은 왼쪽 절반, 오른쪽은 글 자리라 단순하게'를 영어로 적어 주세요`);
    if (b.slot === 'trend' && trends.fallback) { // 검색을 못 한 주에는 근거 없는 '인기·유행' 말을 막는다
      const w = [b.eyebrow, b.title, ...(b.desc ?? [])].join(' ').match(NO_EVIDENCE)?.[0];
      if (w) errors.push(`${label.trend}: 이번 주는 트렌드 검색을 못 해서 '${w}' 같은 말을 쓸 수 없어요`);
    }
    return [b.slot, { ...b, errors }];
  })); };

  let first;
  try {
    first = check((await askJson({ ai, system: PLAN_SYSTEM, prompt, schema: PLAN_SCHEMA, validate: structure })).banners);
  } catch (err) {
    // AI 가 안 되는 날(무료 양 끝 등): 규칙표 문구로 새 배너를 만든다. 지난 배너에 머물지 않는다.
    console.log(`   ⚠ AI 로 배너 글을 못 써서 규칙표 문구로 만들어요 (${String(err.message ?? err).split('\n')[0]})`);
    first = check(ruleBanners(slotThemes, season, { searchWord }).map((b) => ({ ...b, ruleCopy: true })));
  }
  let chosen = first;
  const problems = Object.values(first).flatMap((b) => b.errors);
  if (problems.length && !Object.values(first).some((b) => b.ruleCopy)) {
    let retry;
    try { retry = await askJson({
      ai, system: PLAN_SYSTEM, schema: PLAN_SCHEMA, validate: structure,
      prompt: `${prompt}\n\n[지난 답의 문제]\n${problems.join('\n')}\n문제가 있는 칸을 고쳐 ${SLOTS.length}칸 모두 다시 써 주세요.`,
    }); } catch { retry = null; }
    const second = retry ? check(retry.banners) : {};
    chosen = Object.fromEntries(SLOTS.map(({ slot }) => [slot, first[slot].errors.length ? (second[slot] ?? first[slot]) : first[slot]]));
  }
  // 처음 답과 다시 쓴 답을 섞으면 칸끼리 제목이 다시 겹칠 수 있어 한 번 더 본다 (2026-12-11 점검)
  const mixedDup = sameTitleErrors(SLOTS.map(({ slot }) => chosen[slot]).filter(Boolean));
  for (const [slot, errs] of Object.entries(mixedDup)) chosen[slot] = { ...chosen[slot], errors: [...(chosen[slot].errors ?? []), ...errs] };
  // 그래도 규칙에 걸린 칸은 규칙표 문구로 바꾼다
  for (const { slot } of SLOTS) {
    if (chosen[slot]?.errors?.length) chosen[slot] = check([{ ...ruleBanner(slot, slotThemes[slot], season, { searchWord }), ruleCopy: true }])[slot];
  }
  return SLOTS.map(({ slot }) => ({
    ...chosen[slot],
    // 마지막 안전장치: 사진 주문서에 판촉 말이 남아 있으면 지우고 그린다
    imagePrompt: cleanImagePrompt(chosen[slot].imagePrompt),
    ...(Array.isArray(chosen[slot].designPrompts) ? { designPrompts: chosen[slot].designPrompts.map(cleanImagePrompt) } : {}),
    label: slotThemes[slot].label ?? label[slot],
    ...(slot === 'new' ? { newIds: slotThemes.new.fabricIds } : {}),
    memorial: !!slotThemes[slot].memorial,
    showMore: slotThemes[slot].showMore !== false,
  }));
}

// ── 명령줄: 트렌드 → 배너 6장 → '더보기' 원단, out/<주>/plan.json 에 저장 ──
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const week = periodStart(process.argv[2] ?? todayKst());
  // ⑥칸: 지난 4주 검색이 가장 많이 는 단어 (search_rank.mjs). 명령줄로 주면 그 단어(검색 자료로 봄)
  const given = process.argv[3];
  let { word: searchWord, from: searchFrom } = given ? { word: given, from: 'search' } : searchWordInfo(week);
  try {
    loadEnv();
    const ai = makeAi({ log: (m) => console.log(`   ⚠ ${m}`) });
    const rules = loadRules();
    const season = seasonFor(week, rules.season);
    const themes = pickCalendarThemes(week, loadHolidays(week).items, rules);
    const avoid = busyWords(themes);
    if (!given && clashes(searchWord, avoid)) { // ⑥칸 단어가 ①·③칸 주인공 원단과 같으면 다른 단어로 (손으로 준 단어는 그대로)
      const other = searchWordInfo(week, { avoid });
      if (other.word !== searchWord) { console.log(`⑥칸 단어 '${searchWord}'는 다른 칸과 겹쳐서 '${other.word}'로 바꿔요`); ({ word: searchWord, from: searchFrom } = other); }
    }
    if (searchFrom === 'season') console.log(`⑥칸: 손님 검색 자료가 없거나 오래돼서 계절 소재 '${searchWord}'로 정해요 (칸 이름: 이맘때 많이 쓰는 원단)`);
    console.log(`${week} 주 · ${ai.name} ${ai.model}\n1/3 트렌드 찾는 중...`);
    const trends = await summarizeTrends({ ai, week, season, log: (m) => console.log(`   ⚠ ${m}`) });
    if (trends.fallback) console.log(`   ⚠ 검색 못 함 → 계절 기본값 사용 (${trends.searchError})`);
    else console.log(`   ${{ news: '뉴스 기사 제목(AI)', 'news-words': '뉴스 기사 제목(단어표)' }[trends.via] ?? 'AI 웹 검색'}으로 찾음 · 색 ${trends.colors.join('·')} / 소재 ${trends.materials.join('·')} / 무늬 ${trends.patterns.join('·')}`);
    console.log(`2/3 배너 ${SLOTS.length}장 쓰는 중...`);
    const { items: fabrics } = readJson('data/fabrics.json');
    const previous = previousScenes(week); // 저번 회차 사진과 다른 장면을 고르게 (2026-12-11 사용자 요청)
    if (previous) console.log(`   지난 회차(${previous.week}) 사진과 다른 장면으로 써요${previous.legacy ? ' (지난 회차는 고정 장면)' : ''}`);
    const drafts = await planBanners({ ai, week, themes, trends, searchWord, searchFrom, rules, fabrics, previous });
    console.log(`3/3 '더보기' 관련 원단 모으는 중...`);
    const round = Math.floor(daysBetween(CYCLE_ANCHOR, week) / CYCLE_DAYS);
    for (const d of drafts) {
      if (!d.showMore || d.errors.length) { d.related = null; d.relatedIds = []; continue; }
      // 점수로 고르지 않고, 소재나 용도가 맞는 원단을 전부 (⑦ 칸은 새로 들어온 원단 전부)
      d.related = relatedQuery(d);
      d.relatedIds = relatedFabrics(fabrics, d.related, { round, newIds: d.newIds ?? [] }).map((f) => f.id);
      d.needsHelper = d.relatedIds.length < 3;
    }
    const dir = path.join(ROOT, 'out', week);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'plan.json'), `${JSON.stringify({ week, ai: `${ai.name} ${ai.model}`, searchWord, searchFrom, trends, freeScene: true, previousWeek: previous?.week ?? null, banners: drafts }, null, 2)}\n`);

    const marks = ['①', '②', '③', '④', '⑤', '⑥', '⑦'];
    console.log('');
    drafts.forEach((d, i) => {
      console.log(`${marks[i]} ${d.label} · ${d.theme}${d.errors.length ? '  ⚠ 검사 걸림' : ''}`);
      console.log(`   [${d.eyebrow}] ${d.title} (${d.titleFont === 'serif' ? '명조' : '고딕'}, ${d.pointColor})\n   ${d.desc.filter(Boolean).join(' / ')}`);
      if (d.relatedIds?.length) console.log(`   더보기 관련 원단 ${d.relatedIds.length}개`);
      d.errors.forEach((e) => console.log(`   ⚠ ${e}`));
    });
    console.log(`\n저장: out/${week}/plan.json · 트렌드 출처 ${trends.sources.length}개 · 실제로 쓴 모델 ${ai.model}`);
  } catch (err) {
    console.error(explainError(err));
    process.exitCode = 1;
  }
}
