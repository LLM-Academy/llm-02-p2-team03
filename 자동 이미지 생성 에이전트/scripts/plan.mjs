// 4단계: AI(제미나이 또는 Claude)가 6칸의 배너 문구·글씨체·포인트 색·사진 주문서·원단 조건을 쓰고, 코드가 규칙을 검사한다.
// 실행: '자동 이미지 생성 에이전트' 폴더에서 `npm run plan -- 2026-12-21` (트렌드 → 배너 7장 → '더보기' 원단까지 한 번에)
import fs from 'node:fs';
import { loadRedo, describeNotes, mergeKept, keepWordsForColor, noteMode, lookOldPhotos, fabricPlan, keptSearch } from './redo.mjs';
import { loadPhotoFabrics, photoCandidates, recentPhotoFabrics, describeFabric, fabricEn, matchOf, themeMatches, themeWords, looseMatches, previousAdSlots, copyMismatch, withRealLook } from './photo_fabric.mjs';
import { loadAds, adStores } from './ad_photo.mjs';
import { siteFabrics } from './site_fabrics.mjs';
import { LIMITS, BANNED, ENGLISH_BANNED, bannedWords, fixTypos } from './text_rules.mjs';
export { LIMITS, ENGLISH_BANNED, bannedWords };
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, readJson, loadEnv, periodStart, todayKst, daysBetween, CYCLE_ANCHOR, CYCLE_DAYS } from './lib.mjs';
import { searchWordInfo, clashes } from './search_rank.mjs';
import { loadSearches } from './search_live.mjs';
import { englishTitle } from './english.mjs';
import { SLOTS, seasonFor, loadRules, loadHolidays, pickCalendarThemes, pickNewTheme } from './calendar.mjs';
import { askJson, makeAi, explainError } from './ai.mjs';
import { same, relatedQuery, relatedFabrics } from './recommend.mjs';
import { summarizeTrends, marketTrend } from './trend.mjs';
import { PHOTO_SETS, shapeOf } from './design_photos.mjs';
import { previousScenes, describePrevious, previousSceneErrors } from './scenes.mjs';
import { TEXT_ROOM, textRoomFor, mentionsTextRoom, withTextRoom, assignLooks } from './text_room.mjs';
export { TEXT_ROOM, textRoomFor, mentionsTextRoom, withTextRoom, assignLooks };

// ── 규칙 검사 (AI 없음) ───────────────────────────────
export const CREAM = '#F8F3EA'; // 배너 가운데 글 바탕색
// 사진 주문서(영어)에 들어가면 그림 AI 가 판촉 간판·가격표·'SALE' 글씨를 그리는 말 (2026-12-12 사용자 요청)
const IMAGE_SALES = /\bsales?\s+(?:signs?|banners?|posters?|tags?)\b|\b(?:on\s+)?sale\b|\bdiscounts?\b|\bprice(?:\s+tags?|s)?\b|\bpromo(?:tion(?:al)?)?\b|\blimited[-\s]+(?:edition|time|offer|stock)s?\b|\bfree\s+(?:gifts?|shipping|samples?)\b|\bgiveaways?\b|\bcoupons?\b|\bbogo\b|\b1\s*\+\s*1\b|\bbuy\s+one\s+get\s+one\b|\bspecial\s+offers?\b|\bclearance\b|\bbargains?\b|\bdeals?\b|\bevent\s+(?:banner|sign|poster)s?\b|%|모음전|기획전|이벤트|한정|증정|무료|세일|할인|특가|사은품|쿠폰/gi;
const NO_EVIDENCE = /인기|유행|요즘|트렌드|뜨는|대세|hot|trend|popular/i;
export const FONTS = ['serif', 'sans']; // serif: 명조(차분·감성), sans: 굵은 고딕(밝고 경쾌)
const RANK = /1위|최다|(?:제일|가장)\s*(?:많이|잘\s*팔|인기)/; // 근거 없이 순위를 말하는 말 ('가장 포근한' 같은 꾸밈말은 괜찮음)
const RANK_SEARCH = /1위|최다|최고|제일|가장|대세/;
const MEMORIAL_BANNED = /구매|주문|쇼핑|선물|원단|만들/;
const BASE_MATERIALS = ['면', '순면', '오가닉 면']; // 계절과 상관없이 쓰는 기본 면
const len = (s) => [...String(s ?? '')].length;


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
  if (theme.only) return [...new Set(theme.fabrics)]; // 광고 가게 원단에 맞춘 칸: 다른 소재를 말하지 않는다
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
    if (slot === 'holiday' && t.fabrics?.length === 1) words.push(t.fabrics[0]); // 행사 칸 원단이 하나뿐이면 그게 주인공 (장마 → 방수천)
  }
  return [...new Set(words)];
}

/** 배너 글의 오타를 바로잡은 배너 (글자 수 검사보다 먼저) */
const fixCopy = (b) => ({ ...b, eyebrow: fixTypos(b.eyebrow), title: fixTypos(b.title), ...(Array.isArray(b.desc) ? { desc: b.desc.map(fixTypos) } : {}) });

/**
 * 글이 사진 원단을 이름으로 부르는데('부드러운 아기 벨루어') '더보기' 소재 조건에는 그 원단이 없으면(극세사·플리스)
 * 그 이름을 맨 앞에 두고, 사진 원단에 없는 소재는 채우기로 옮긴다. 제목·사진·목록이 같은 원단을 말하게 (2026-12-15)
 */
export function followPhoto(b, photo) {
  const q = b.fabricQuery;
  if (!photo || !q) return q;
  const flat = (x) => String(x ?? '').replace(/\s+/g, '');
  const name = String(photo.name).split(/\s+/).at(-1);
  const own = flat(photo.name) + flat(photo.kind);
  const materials = q.materials ?? [];
  if (![b.eyebrow, b.title, ...(b.desc ?? [])].join(' ').includes(name) || materials.some((m) => own.includes(flat(m)))) return q;
  const mine = materials.filter((m) => photo.materials.includes(m));
  return { ...q, materials: [name, ...mine], fill: [...new Set([...materials.filter((m) => !mine.includes(m)), ...(q.fill ?? [])])] };
}

/** ⑦ 칸 글에 든 사진 원단의 이름 조각 중 새로 들어온 원단(theme)에는 없는 말 */
export function notArrived(text, photo, theme) {
  if (!photo || photo.isNew) return [];
  const came = `${theme.scene ?? ''} ${(theme.fabrics ?? []).join(' ')}`;
  return String(photo.name).split(/\s+/).filter((w) => [...w].length > 1 && w !== '무늬' && String(text).includes(w) && !came.includes(w));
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

  // 순위를 말하면 거짓말이 될 수 있다 (2026-12-15: 검색 3위 단어에 '제일 많이 찾는'). ⑥칸 단어는 지난 회차에 쓴 단어를 건너뛰어 1위가 아닐 때가 많다
  const rank = text.match(theme.slot === 'search' ? RANK_SEARCH : RANK)?.[0];
  if (rank) errors.push(`${label}: '${rank}'처럼 순위를 말하는 말은 쓸 수 없어요${theme.slot === 'search' ? " ('자주 찾는'처럼 써 주세요)" : ''}`);

  // 광고 가게 원단에 맞춘 칸에 그 가게에 없는 계절 소재를 쓰면 사진·글·원단이 어긋난다 (2026-12-15)
  if (theme.only) {
    const w = [...season.materials, ...season.babyMaterials].find((m) => [...m].length > 1 && text.includes(m) && !theme.fabrics.some((x) => x.includes(m) || m.includes(x)));
    if (w) errors.push(`${label}: 이 칸의 사진 원단은 ${theme.fabrics.join('·')}이라 '${w}'라고 쓸 수 없어요`);
  }

  // 입고 날짜를 모르는 실제 원단을 '새로·최근에 들어온'이라고 쓰면 거짓말 (2026-12-15)
  if (theme.intro) {
    const w = text.match(/새로|방금|신상|입고|새 원단|들어온|들어왔|최근/)?.[0];
    if (w) errors.push(`${label}: 언제 들어온 원단인지 자료가 없어서 '${w}'라고 쓸 수 없어요 (소개하는 원단이에요)`);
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
    photoFabric: { type: 'string' }, // 사진 속 물건을 만들 실제 원단의 id (후보가 없으면 빈 글자)
    fabricQuery: QUERY_SCHEMA,
  },
  required: ['slot', 'theme', 'eyebrow', 'title', 'titleFont', 'desc', 'pointColor', 'imagePrompt', 'designPrompts', 'photoFabric', 'fabricQuery'],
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
- 맞춤법을 지킨다. 특히 '도톰한'을 '도통한'으로, 'DIY'를 '다이'로 쓰지 않는다. 사전에 없는 말이나 지어낸 상품 이름도 쓰지 않는다.
- 가격, 할인, 최저가, 세일, 특가, %, 금액, SALE, OFF 를 쓰지 않는다.
- 모음전, 기획전, 이벤트, 한정, 증정, 무료, 1+1, 사은품, 쿠폰 같은 판촉 말도 쓰지 않는다. imagePrompt 와 designPrompts 에도 sale·discount·price tag·promotion·limited·free gift·coupon·1+1·event banner 같은 판촉 말이나 간판·가격표를 넣지 않는다.
- 원단 이름과 fabricQuery.materials 는 칸마다 준 '쓸 수 있는 소재'에서만 고른다.
- memorial(기리는 날) 칸은 판매·구매·원단·만들기 말 없이 기리는 문구만 쓴다. titleFont 는 'serif', desc 2번째 줄은 빈 문자열이어도 되고, fabricQuery 는 모두 빈 값이다.
- early(미리 준비) 칸은 "미리 준비해요" 느낌으로 쓴다.
- imagePrompt 는 영어 한 문단으로, 이 배너 사진에 그릴 것을 쉼표로 이어 자세히 적는다. 코드는 이 글을 그대로 그림 AI 에게 보낸다(아래 '사진 분위기' 문장이 빠졌을 때만 코드가 그 문장을 덧붙인다). 맨 앞 항목에는 주인공 원단 이름만 색과 무늬까지 적고(그림을 못 그린 날은 맨 앞 두 항목으로 사진을 찾기 때문), 쉼표 다음에 그 원단이 실제로 쓰인 모습(예: 식탁보, 퀼팅 원단으로 만든 트리 장식, 패브릭 선물 포장)을 적고, 이어서 어울리는 소품을 2~4개만 적고, 마지막에 장소·빛·구도를 그 칸에 맞게 네가 정해 적는다. 단, 웹사이트 배너는 7장이 모두 다른 배치라 칸마다 글이 올라가는 자리가 다르다(가운데·왼쪽·오른쪽·위·아래·모서리 카드 등, 회차마다 바뀜). 칸마다 준 '사진글자리' 영어 문장을 구도에 그대로 꼭 적고, 주인공(완성품·원단)은 그 글 자리를 피해서 둔다. 원단·소품 부분 예: "red and green tartan plaid fabric, draped as a tablecloth on a wooden table, cream quilted fabric christmas tree ornaments, a few pine branches, a small brass bell". 실제 가게는 넣지 않는다. 칸마다 장면과 소품이 겹치지 않게.
- 사진에 사람이 나와도 된다(예: 원단을 재단하거나 바느질하는 손, 완성한 담요를 덮은 모습). 다만 원단의 무늬와 만든 물건이 주인공이 되게 하고, 얼굴은 크게 넣지 않는다.
- 사진 분위기(2026-12-14부터, 잘 꾸민 원단 쇼핑몰 배너 참고): 원단의 무늬와 결이 사진의 주인공이다. 원단을 그냥 쌓아 두기보다 식탁보·침구·쿠션·가방·소품처럼 실제로 쓰인 모습으로 집 안 장면(식탁, 침대, 창가, 나무 테이블)에 연출하고, 무늬가 크게 또렷이 보이게 가까이 찍는다. 빛은 부드러운 창가 자연광과 은은한 그림자, 색은 차분하고 따뜻하게, 소품은 위에 적은 대로 2~4개만 두어 깔끔하게. 고급 원단 쇼핑몰 카탈로그·리빙 잡지 같은 느낌을 영어로 적는다 (예: "styled like a premium fabric shop catalog photo, the fabric print and texture as the hero, soft natural window light, warm muted tones, clean uncluttered styling"). imagePrompt 와 designPrompts 모두 이렇게.
- designPrompts 는 웹사이트 배너 디자인 틀에 들어갈 사진들이다. 칸마다 준 '웹사이트사진자리'의 수만큼, 그 순서대로 영어 한 문단씩 쓴다. 자리 크기(세로로 긴·정사각형·가로로 긴)에 어울리게 장면·빛·구도를 네가 정하고, 그 칸의 원단과 만든 물건이 잘 보이게. 큰 사진(imagePrompt)과도, 서로끼리도 다른 장면으로.
- '지난 회차 사진'이 주어지면, imagePrompt 와 designPrompts 의 장소·빛·구도·소품 배치를 같은 칸의 지난 사진과 겹치지 않게 새로 정한다. 그 안에서 그 칸 주제에 가장 잘 어울리는 장면을 고른다.
- 사진 속 원단은 실제로 파는 원단이다(2026-12-15부터). 칸에 '사진원단후보'가 있으면 그중 이 배너의 주제·분위기에 가장 잘 어울리는 하나를 골라 photoFabric 에 그 id(QL-숫자)를 적는다. 칸끼리 서로 다른 원단으로. 비슷하게 어울리는 원단이 여럿이면 일곱 칸에 여러 가게의 원단이 고루 나오게 고른다.
  imagePrompt 와 designPrompts 의 주인공 물건은 모두 이 원단으로 만든 완성품(가방·옷·쿠션·소품 등, 그 원단의 두께·쓰임으로 실제 만들 만한 것)으로 쓰고, 맨 앞에 이 원단의 색·무늬·소재를 후보에 적힌 그대로 영어로 적는다. 다른 무늬나 색의 원단을 주인공으로 쓰지 않는다. 코드가 그림 AI 에게 이 원단의 실제 사진을 같이 보여 준다. pointColor 도 이 원단 색과 어울리게.
  글(eyebrow·title·desc)에 쓰는 소재·색·무늬는 고른 원단과 같아야 한다. 혼방 원단을 '순면·100%'라고 쓰지 않고, 누빔이 아닌 원단을 '누빔'이라고 쓰지 않는다.
  '사진원단후보'가 없는 칸은 photoFabric 을 빈 글자로 둔다.
- 말투는 친근한 해요체.`;

/** 6칸 정보를 AI 에게 보낼 글로 */
function describeSlots(slotThemes, season, trends, looks = {}, candidates = {}) {
  // 칸 성격 설명 (AI 가 칸마다 다르게 쓰도록)
  const ROLE = {
    holiday: '다가오는 행사·기념일에 맞춘 원단과 소품',
    season: '이번 계절 색·두께·소재에 맞는 원단',
    diy: 'theme 의 만들기 하나를 콕 집어 "이번 주 이거 만들어 봐요" 느낌으로. 사진도 그 완성품과 재료 위주',
    baby: '아기 엄마를 위한 부드럽고 안전한 원단과 아기 용품',
    trend: '이번 시즌 패션 색·무늬·소재',
    search: '손님들이 요즘 검색창에 많이 찾는 단어(theme)의 원단. 검색 1위가 아닐 수 있으니 "제일·가장·1위·최고·대세" 같은 말은 쓰지 않고 "자주 찾는" 정도로 쓴다',
    new: '가게에 새로 들어온 원단 소개. 새 원단 이름 목록(scene)을 참고',
  };
  // 새 원단이 없어 예전 원단으로 채운 주: '새로·방금·신상' 이라고 쓰면 거짓말
  if (slotThemes.search?.fromSeason) ROLE.search = '이맘때 많이 쓰는 원단(theme) 소개. 손님 검색 자료가 아니라 계절로 고른 것이니 "검색·자주 찾는·많이 찾는·인기" 같은 말은 쓰지 않는다';
  if (slotThemes.new?.stale) ROLE.new = '최근에 가게에 들어온 원단 소개. 이번 달 새 원단은 없으니 "새로·방금·신상·입고" 같은 말은 쓰지 않는다. 원단 이름 목록(scene)을 참고';
  if (slotThemes.new?.intro) ROLE.new = '이번 회차에 소개하는 실제 원단. 사진원단후보에서 고른 그 원단의 소재·색·무늬를 있는 그대로 소개한다. 언제 들어온 원단인지 모르니 "새로·방금·신상·입고·최근·들어온" 같은 말은 쓰지 않는다';
  // 사진 원단은 웹사이트 원단에서 소재만 맞춰 고른 것이라 '새로 들어온 원단'이 아니다 (2026-12-15: 와인 체크 옥스포드를 신상이라고 쓰던 것)
  else if (candidates.new?.length) ROLE.new += `. 사진원단후보는 사진 속 물건을 만들 원단일 뿐 ${slotThemes.new?.stale ? '최근에' : '새로'} 들어온 원단이 아니다. eyebrow·title·desc 에는 그 원단의 이름·색·무늬를 쓰지 않고 scene 의 원단으로만 쓴다`;
  return SLOTS.map(({ slot, label }) => {
    const t = slotThemes[slot];
    const info = {
      slot, label, 칸성격: ROLE[slot], theme: t.theme, memorial: !!t.memorial, early: !!t.early,
      ...(t.daysLeft !== undefined ? { daysLeft: t.daysLeft } : {}),
      ...(t.scene ? { scene: t.scene } : {}),
      ...(t.memorial ? {} : { 쓸수있는소재: allowedMaterials(t, season), 두께: t.thickness ?? season.thickness }),
      웹사이트사진자리: (PHOTO_SETS[slot] ?? []).map(shapeOf),
      사진글자리: textRoomFor(looks[slot], { memorial: !!t.memorial }), // 회차마다 칸의 배치가 바뀌고 글 자리도 다름 (text_room.mjs)
    };
    // ① 행사 색: 문구·사진을 이 색 위주로 (2026-12-14 사용자: "크리스마스에 색깔도 참고")
    if (slot === 'holiday' && !t.memorial && t.colors?.length) info.행사색 = { colors: t.colors, note: '이 행사에 어울리는 원단 색이다. 사진의 원단·소품과 문구를 이 색 위주로 하고, 다른 색을 주인공으로 쓰지 않는다' };
    if (candidates[slot]?.length) info.사진원단후보 = candidates[slot].map(describeFabric); // 실제로 파는 원단 (photo_fabric.mjs)
    if (t.only) info.글소재 = `이 칸의 사진 원단은 ${t.fabrics.join('·')} 소재다. 작은 문구·제목·설명·fabricQuery 의 소재는 이것만 쓴다`;
    if (slot === 'trend') {
      info.트렌드 = { colors: trends.colors, materials: trends.materials, patterns: trends.patterns, note: '트렌드 소재나 이번 계절 소재 중 어울리는 조합 하나를 골라 theme 에 적는다' };
      if (trends.via === 'market') info.트렌드.note = '이번 주는 최근 서문시장에 새로 들어온 원단에서 많이 보인 색·소재·무늬다. "요즘 시장에 많이 들어온" 느낌으로 쓰고 "유행·인기"는 과장하지 않는다';
      if (trends.via === 'runway') info.트렌드.note = '이번 주는 서울패션위크 컬렉션에서 본 색·소재·무늬다. "런웨이에서 본" 느낌으로 쓰고, 근거 없는 "인기·대유행" 같은 말은 쓰지 않는다';
      if (trends.fallback) info.트렌드.note = '이번 주는 트렌드 검색을 못 해 계절 기본값이다. "요즘 뜨는", "유행" 같은 말은 쓰지 말고 계절 추천으로 쓴다';
    }
    return JSON.stringify(info);
  }).join('\n');
}

// ── AI 가 안 될 때 규칙으로 쓰는 문구 (2026-12-11 사용자 요청: 실패해도 지난 배너에 머물지 않게) ──
/** 트렌드 칸 소재: 색이나 무늬가 있으면 계절 칸 소재와 겹치는 것은 뺀다 (다 빠지면 그대로) */
export function trendMaterials(materials = [], seasonMaterials = [], colors = [], theme = {}) {
  const hasColorOrPattern = [...(colors ?? []), ...(theme.colors ?? []), ...(theme.patterns ?? [])].length > 0;
  if (!hasColorOrPattern) return materials ?? [];
  const rest = (materials ?? []).filter((m) => !(seasonMaterials ?? []).includes(m));
  return rest;
}

/** 아기 피부에 거친 원단. 한 글자('울')는 원단 이름이 아니라 소재로만 비교한다(recommend.mjs avoided, '겨울' 이름이 걸리지 않게) */
export const BABY_AVOID = ['방수천', '캔버스', '데님', '레더', '인조가죽', '펠트', '트위드', '메쉬', '나일론', '노방', '양단', '울'];

const EN = {
  기모: 'brushed fleece fabric', 플리스: 'polar fleece fabric', 누빔: 'quilted cotton fabric', 뽀글이: 'cream sherpa boucle fabric',
  울: 'wool fabric', '체크 기모': 'red and green brushed plaid flannel', 펠트: 'felt sheets', 플란넬: 'soft flannel fabric',
  극세사: 'minky microfiber fabric', 면: 'cotton fabric', '면 20수': 'cotton fabric', 린넨: 'natural linen fabric', 거즈: 'double gauze fabric',
  '얇은 니트': 'light knit fabric', 니트: 'knit fabric', '오가닉 면': 'organic cotton fabric', 코듀로이: 'corduroy fabric', 데님: 'denim fabric',
  새틴: 'satin fabric', 시폰: 'chiffon fabric', 벨벳: 'velvet fabric', 레이스: 'lace fabric', 방수: 'waterproof fabric', 캔버스: 'canvas fabric',
  // 2026-12-13: 원단표에 있는데 빠져서 'folded fabric' 이 반복되던 소재
  방수천: 'waterproof fabric', '울 혼방': 'wool blend fabric', 순면: 'pure cotton fabric', '면 10수': 'thick cotton fabric', '면 40수': 'fine cotton fabric',
  '면 체크': 'cotton check fabric', 체크: 'check fabric', 이중거즈: 'double gauze fabric', 옥스포드: 'oxford cotton fabric', 시어서커: 'seersucker fabric',
  레이온: 'rayon fabric', 나일론: 'nylon fabric', 리본: 'ribbon', 노방: 'sheer organza fabric', 양단: 'silk brocade fabric', '한복 원단': 'hanbok silk fabric',
  '보자기용 면': 'cotton wrapping cloth', '캐릭터 면': 'printed cotton fabric', '커튼 원단': 'curtain fabric',
};
const EVENT_EN = {
  christmas: 'handmade fabric christmas ornaments, small pine branches, red ribbon', seollal: 'korean new year fabric pouches, bojagi wrapping cloth, small knots',
  chuseok: 'bojagi wrapped gift boxes, autumn persimmons', halloween: 'felt pumpkin and ghost ornaments, autumn leaves',
  'childrens-day': 'handmade fabric toys, small fabric flowers', graduation: 'fabric wrapped flower bouquet, ribbon', 'school-start': 'handmade fabric pencil case and school bag',
};
// 같은 영어 이름은 한 번만 (2026-12-13: 'folded fabric, folded fabric' 반복 고침)
const enFabrics = (list) => [...new Set((list ?? []).slice(0, 3).map((k) => EN[String(k).replace(/\s*\([^)]*\)\s*$/, '')] ?? 'folded fabric'))].join(', ');
/** 원단 이름 끝의 색 괄호를 뗀다: '얇은 니트 (파스텔)' → '얇은 니트' */
const plainName = (n) => String(n).replace(/\s*\([^)]*\)\s*$/, '').trim();
const THICK = { 얇음: '가벼운', '얇음~중간': '산뜻한', 중간: '적당한 두께의', '중간~두꺼움': '포근한', 두꺼움: '도톰한' };
const BABY_ADJ = { 봄: '산뜻한', 여름: '시원한', 장마: '보송한', 가을: '부드러운', 겨울: '포근한' };
// 트렌드 사진: 문구와 같은 색·무늬를 영어로 (2026-12-13 밤: 문구는 '레드·네이비'인데 사진은 '계절 색'이던 것)
const COLOR_EN = { 레드: 'red', 네이비: 'navy', 브라운: 'brown', 블랙: 'black', 그린: 'green', 크림: 'cream', 아이보리: 'ivory', 베이지: 'beige', 버건디: 'burgundy',
  머스타드: 'mustard', 민트: 'mint', 핑크: 'pink', 블루: 'blue', 화이트: 'white', 차콜: 'charcoal', 그레이: 'gray', 파스텔: 'pastel', 라벤더: 'lavender', 카키: 'khaki',
  옐로우: 'yellow', 오렌지: 'orange', 퍼플: 'purple', 스카이블루: 'sky blue', 와인: 'wine', 카멜: 'camel', 올리브: 'olive', 코랄: 'coral' };
const PATTERN_EN = { 체크: 'check', 스트라이프: 'striped', 플라워: 'floral', 잔꽃: 'small floral', 도트: 'polka dot', 하운드투스: 'houndstooth', 타탄: 'tartan', 페이즐리: 'paisley', 레오파드: 'leopard print' };
/** 트렌드 사진 첫 줄: 문구(trendLine)와 같은 색 2개·무늬 1개 → 'red and navy floral fashion fabrics' */
export function trendLook(colors = [], patterns = []) {
  const c = (colors ?? []).slice(0, 2).map((x) => COLOR_EN[x]).filter(Boolean);
  const p = PATTERN_EN[(patterns ?? [])[0]];
  if (!c.length && !p) return 'folded fashion fabrics in calm colors';
  return `folded ${[c.join(' and '), p].filter(Boolean).join(' ')} fashion fabrics`;
}
/** 트렌드 사진 소재: 색·무늬가 있으면 계절 칸 소재(누빔·기모 등)는 빼서 계절 배너 사진과 겹치지 않게 (다 빠지면 그대로) */
export function trendPhotoFabrics(f = [], season = {}, query = {}) {
  const list = f.length ? f : (season.materials ?? []);
  if (!(query.colors ?? []).length && !(query.patterns ?? []).length) return list;
  const seasonSlot = (season.materials ?? []).slice(0, 3); // 계절 칸이 쓰는 소재 (더보기 trendMaterials 와 같은 기준)
  const rest = list.slice(0, 3).filter((m) => !seasonSlot.includes(m));
  return rest.length ? rest : list;
}
/** 이름들을 ', ' 로 잇되 n 자를 넘기 전까지만 (낱말을 자르지 않게) */
const fitJoin = (list, n) => list.map((x) => String(x).trim()).filter(Boolean).reduce((acc, x) => { const next = acc ? `${acc}, ${x}` : x; return [...next].length <= n ? next : acc; }, '');
const cut = (str, n) => { const a = [...String(str)]; return a.length > n ? a.slice(0, n).join('') : String(str); };

const short0 = (f, season) => f[0] ?? season.materials[0];
/** AI 없이 규칙표만으로 배너 한 장 (검사를 통과하도록 짧게) */
export function ruleBanner(slot, theme, season, { searchWord, look, photoFabric = null } = {}) {
  const f = (theme.fabrics ?? []).filter(Boolean);
  const two = f.slice(0, 2).join('·') || season.materials.slice(0, 2).join('·');
  const query = {
    materials: (f.length ? f : season.materials).slice(0, 3),
    thickness: theme.thickness ?? season.thickness ?? '',
    colors: theme.colors ?? season.colors ?? [], patterns: theme.patterns ?? [], uses: [], avoid: [],
  };
  const short = String(theme.theme ?? '').split('·')[0];
  // 사진 속 원단: 고른 실제 원단의 영어 이름, 없으면 칸 소재 이름
  const photoEn = (names) => (photoFabric ? fabricEn(photoFabric) : enFabrics(names));
  const base = { slot, theme: theme.theme ?? '', titleFont: 'sans', fabricQuery: query };
  // 칸마다 다른 소품 (2026-12-13: '실패·가위·줄자'가 모든 칸에 반복되던 것)
  const props = { holiday: 'a small brass bell', season: 'a ceramic mug of tea', diy: 'pins in a pincushion and a measuring tape', baby: 'a tiny knitted sock', trend: 'a pair of tailoring scissors', search: 'a wooden thread spool', new: 'a linen tape measure' }[slot] ?? 'a wooden thread spool';
  if (slot === 'holiday' && theme.memorial) {
    return { ...base, eyebrow: '함께 기억하는 날', title: cut(theme.theme, 12), titleFont: 'serif', desc: ['그날의 마음을', '오늘 다시 새겨요'], pointColor: '#3A3A3A',
      imagePrompt: `a single white magnolia flower in a small vase, plain cream linen cloth, soft calm light, minimal, ${TEXT_ROOM}.`,
      fabricQuery: { materials: [], thickness: '', colors: [], patterns: [], uses: [], avoid: [] } };
  }
  const T = {
    holiday: { eyebrow: theme.early ? cut(`미리 준비하는 ${short}`, 16) : cut(`다가오는 ${short}`, 16), title: cut(/준비$/.test(short) ? short : `${short} 준비`, 12), // '입학 준비 준비' 막기 (2026-12-13 밤)
      desc: [cut(`${two} 원단으로`, 20), cut(`${short} 소품을 만들어요`, 20)], pointColor: '#9B1C2E',
      imagePrompt: `${photoEn(f)}, ${EVENT_EN[theme.eventId] ?? EVENT_EN[theme.id] ?? 'festive handmade fabric decorations'}, ${props}.` },
    season: { eyebrow: cut(`${season.name}에 딱 좋은`, 16), title: cut(`${season.name} 원단 모음`, 12),
      desc: [cut(f.slice(0, 3).join('·') || two, 20), cut(`${THICK[query.thickness] ?? '좋은'} 원단으로 준비해요`, 20)], pointColor: '#6B4A33',
      imagePrompt: `${photoEn(f)}, a ${season.name === '겨울' ? 'cozy' : 'light'} fabric throw and cushion covers on a wooden bench, a folded fabric stack beside, seasonal ${season.name === '겨울' ? 'pinecones' : 'dried flowers'}.` },
    diy: { eyebrow: '이번엔 이거 만들어 봐요', title: cut(short, 12), desc: [cut(`${two} 원단으로`, 20), '집에서 쉽게 만들어요'], pointColor: '#2F4A3A',
      imagePrompt: `a finished handmade ${theme.projectId ?? 'fabric item'} made of ${photoEn(f)}, its fabric pieces and pattern paper, ${props}.` },
    baby: { eyebrow: '우리 아기 살에 닿는', title: cut(`${BABY_ADJ[season.name] ?? '부드러운'} 아기 원단`, 12),
      desc: [cut(`${two} 원단으로`, 20), '안심하고 만드는 아기 용품'], pointColor: '#3E5C76',
      imagePrompt: `${photoFabric ? photoEn(f) : `soft ${enFabrics(f)} in pastel colors`}, a handmade baby blanket, small fabric bunny toy, wooden rattle, ${props}.` },
    trend: { eyebrow: theme.via === 'runway' ? '서울패션위크에서 본' : theme.via === 'market' ? '요즘 시장에 많이 들어온' : '이번 시즌 눈여겨볼', title: cut(`${season.name} 감성 컬러`, 12),
      // 색과 무늬를 함께 적는다 ('더보기' 앞쪽이 무늬 원단일 때도 문구와 맞게, 2026-12-13)
      desc: [trendLine(query.colors ?? [], query.patterns ?? []), '멋스럽게 완성해요'], pointColor: '#24324A',
      imagePrompt: `${photoFabric ? photoEn(f) : `${trendLook(query.colors, query.patterns)}, ${enFabrics(trendPhotoFabrics(f, season, query))}`}, a handmade fabric tote bag, ${props}.` },
    search: { eyebrow: theme.fromSeason ? '이맘때 많이 쓰는' : '손님들이 자주 찾는', title: cut(`${searchWord ?? short} 원단`, 12),
      desc: [cut(`${searchWord ?? short} 원단을`, 20), '여러 가게에서 한눈에'], pointColor: '#7A3E2E',
      imagePrompt: `${photoEn([searchWord])}, a handmade fabric cushion, a folded fabric stack on a sunny wooden table, a fabric swatch book.` },
    new: theme.intro ? { eyebrow: '이번에 소개해요', title: cut(`${short0(f, season)} 원단 소개`, 12), desc: [cut(`${two} 원단을`, 20), '가까이에서 살펴보세요'], pointColor: '#5A3D6B',
      imagePrompt: `${photoEn(f)} draped as a table runner, a handmade cushion of the same fabric, a fabric roll beside.` } : { eyebrow: theme.stale ? '최근에 들어왔어요' : '새로 들어왔어요', title: theme.stale ? '요즘 들인 원단' : '이번에 온 원단', desc: [fitJoin([...new Set((Array.isArray(theme.scene) ? theme.scene : String(theme.scene ?? '').split(',')).map(plainName))], 20) || cut(two, 20), theme.stale ? '가게에서 직접 만나요' : '새 원단을 먼저 만나요'], pointColor: '#5A3D6B',
      imagePrompt: `${photoFabric ? '' : 'brand new '}${photoEn(f)} laid out as fabric swatches and a draped table runner, fabric rolls with paper tags without text.` },
  }[slot];
  return { ...base, ...T, ...(photoFabric ? { photoFabric: photoFabric.id } : {}), imagePrompt: `${T.imagePrompt.replace(/\.\s*$/, '')}, ${CATALOG_LOOK}, ${textRoomFor(look)}.` };
}

/** 사진 분위기 (2026-12-14부터): 원단 무늬가 주인공인 카탈로그 연출. 규칙표 문구 사진에 붙인다 (AI 문구는 지시문으로 같은 분위기를 쓰게 함) */
export const withCatalogLook = (prompt) => (!prompt || /catalog|as the hero/i.test(prompt) ? prompt : `${String(prompt).replace(/\.\s*$/, '')}, ${CATALOG_LOOK}.`);
export const CATALOG_LOOK = 'styled like a premium fabric shop catalog photo, the fabric print and texture as the hero, soft natural window light, warm muted tones, clean uncluttered styling';


/** 모든 칸을 규칙으로 */
export function ruleBanners(slotThemes, season, opts = {}) {
  return SLOTS.map(({ slot }) => ruleBanner(slot, slotThemes[slot], season, { ...opts, look: opts.looks?.[slot], photoFabric: opts.photoPicks?.[slot] ?? null }));
}

/**
 * 6칸 배너 초안. 규칙 검사에 걸린 칸이 있으면 문제를 알려 주고 한 번 다시 쓰게 해서,
 * 걸린 칸만 다시 쓴 것으로 바꾼다. 그래도 걸리면 errors 를 남긴다(6단계에서 기본 배너로 바꿈).
 */
/**
 * 트렌드 단어 중 시장에 원단이 있는 것만 (2026-12-13 확인: 런웨이의 퍼플·벨벳·레오파드는 원단이 0개라
 * 배너엔 '퍼플'인데 '더보기'엔 다른 원단이 나왔음). 찾은 순서는 지키고, 하나도 없으면 서문시장 입고 트렌드(계절 기본값 아님).
 */
export function trendsInStock(trends, fabrics = [], week = '') {
  if (!trends || trends.fallback || !fabrics.length) return trends;
  const live = fabrics.filter((f) => !f.soldOut && !f.hidden);
  const mk = marketTrend(week, fabrics) ?? { colors: [], materials: [], patterns: [] };
  const pick = (words, field, seasonList) => {
    const ok = [...new Set(words ?? [])].filter((w) => live.some((f) => (f[field] ?? []).some((v) => same(w, v))));
    return ok.length ? ok : (seasonList ?? []); // seasonList 자리에 시장 입고 트렌드를 넣는다 (계절 기본값 아님)
  };
  return {
    ...trends,
    colors: pick(trends.colors, 'colors', mk.colors),
    materials: pick(trends.materials, 'materials', mk.materials),
    patterns: pick(trends.patterns, 'patterns', mk.patterns).filter((p) => !['무지', '솔리드', '민무늬'].includes(String(p).replace(/\s+/g, ''))),
    found: { colors: trends.colors, materials: trends.materials, patterns: trends.patterns }, // 찾은 그대로 (기록용)
  };
}

/** ⑤ 트렌드 칸 주제. 근거가 하나도 없을 때도 계절 기본값보다 시장 입고를 먼저 (2026-12-13 사용자 결정) */
function trendTheme(trends, week, fabrics, season, label) {
  const base = { slot: 'trend', label, theme: '이번 주 트렌드', thickness: season.thickness, memorial: false, showMore: true };
  if (trends && !trends.fallback) return { ...base, via: trends.via ?? null, fabrics: [...(trends.materials ?? [])], colors: [...(trends.colors ?? [])], patterns: [...(trends.patterns ?? [])] };
  const mk = marketTrend(week, fabrics);
  if (mk) return { ...base, via: 'market', fabrics: mk.materials, colors: mk.colors, patterns: mk.patterns };
  return { ...base, via: null, fabrics: [], colors: season.colors, patterns: season.patterns ?? [] }; // 원단 자료도 없을 때만
}

/** 트렌드 문구 한 줄: 20자 안에서 색 2개+무늬 → 색 1개+무늬 → 색 2개 → 색 1개 순으로 맞춘다 (말이 중간에 잘리지 않게) */
export function trendLine(colors = [], patterns = [], max = 20) {
  const c2 = colors.slice(0, 2).join('·'); const c1 = colors[0]; const p = patterns[0];
  const tries = [c2 && p && `${c2} 색·${p} 무늬 원단으로`, c1 && p && `${c1} 색·${p} 무늬 원단으로`, c2 && `${c2} 색 원단으로`, c1 && `${c1} 색 원단으로`, p && `${p} 무늬 원단으로`, '차분한 색 원단으로'];
  return tries.find((t) => t && t.length <= max) ?? '차분한 색 원단으로';
}

/** 몇 번째 회차인지 (2026-12-14 = 0) */
const roundOf = (w) => Math.floor(daysBetween(CYCLE_ANCHOR, w) / CYCLE_DAYS);

export async function planBanners({ ai, week, themes, trends, searchWord, searchFrom = 'search', rules, fabrics = [], previous = null, notes = '', keepScene = [], photoFabrics = [], recentFabrics = [], redoFabric = null, ads = [], previousAds = {} }) {
  const season = seasonFor(week, rules.season);
  trends = trendsInStock(trends, fabrics, week); // 시장에 있는 트렌드만
  const label = Object.fromEntries(SLOTS.map((s) => [s.slot, s.label]));
  const slotThemes = {
    holiday: themes.holiday, season: themes.season, diy: themes.diy, baby: themes.baby,
    // 찾은 트렌드 소재도 쓸 수 있게 (2026-12-11 점검: 계절표에 없으면 막혀서 트렌드를 못 씀). 근거가 하나도 없는 주는 서문시장 입고 → 원단 자료도 없을 때만 계절표 (trendTheme)
    trend: trendTheme(trends, week, fabrics, season, label.trend),
    // 검색 자료가 없거나 오래돼 계절 소재로 고른 회차: '손님이 많이 찾는'이라고 하지 않는다
    search: { slot: 'search', label: searchFrom === 'season' ? '이맘때 많이 쓰는 원단' : label.search, theme: searchWord, fabrics: [searchWord], thickness: season.thickness, memorial: false, showMore: true, fromSeason: searchFrom === 'season' },
    new: themes.new ?? pickNewTheme(week, fabrics, season),
  };
  // 검색·뉴스·서울패션위크가 다 없던 주라도 시장 입고로 채웠으면 근거가 있는 트렌드로 본다 (문구 검사·AI 지시가 '계절 기본값'이라 하지 않게)
  if (trends?.fallback && slotThemes.trend.via === 'market') {
    trends = { ...trends, fallback: false, via: 'market', colors: slotThemes.trend.colors, materials: slotThemes.trend.fabrics, patterns: slotThemes.trend.patterns };
  }
  // 이번 회차의 칸별 배치: 7장이 모두 다르고 회차마다 바뀐다 (text_room.mjs, 2026-12-13 밤)
  const looks = assignLooks(roundOf(week));
  // 사진 속 실제 원단 후보 (2026-12-15 사용자: "가상 원단 말고 실제 원단으로"). 다시 만들기에서 원단을 지키는 칸은 그 원단 하나만
  const photoById = new Map(photoFabrics.map((f) => [f.id, f]));
  const photoRule = (slot) => ({ theme: slotThemes[slot], season, week, recent: recentFabrics, slot, exclude: redoFabric?.exclude ?? [], want: redoFabric?.want?.[slot] ?? null, avoid: slot === 'baby' ? BABY_AVOID : [] });
  // 광고 칸은 광고 가게의 원단으로 그린다 (2026-12-15 사용자). 칸은 웹사이트와 같은 규칙으로 정한다 (ad_photo.mjs)
  const fits = {}; // '칸 가게' → { level, only }: 그 가게 원단이 이 배너 조건에 어떻게 맞는지
  const fitOf = (slot, storeId) => (fits[`${slot} ${storeId}`] ??= (() => {
    const direct = themeMatches(photoFabrics, { ...photoRule(slot), storeId });
    if (direct.some((f) => !recentFabrics.includes(f.id))) return { level: 2 };
    const only = looseMatches(photoFabrics, { ...photoRule(slot), storeId });
    if (direct.length && !only?.fabrics.some((f) => !recentFabrics.includes(f.id))) return { level: 2 }; // 칸 소재 원단이 하나뿐이라 늘 같은 원단만 나오면 계절·색이 맞는 다른 원단으로
    return only ? { level: 1, only } : { level: 0 };
  })());
  const adStore = adStores(ads, { fit: (slot, storeId) => fitOf(slot, storeId).level, previous: previousAds,
    now: Object.fromEntries(Object.entries(redoFabric?.now ?? {}).map(([slot, id]) => [slot, photoById.get(id)?.storeId])) });
  const keeps = (slot) => Boolean(redoFabric?.keep[slot]);
  const adPool = {};
  for (const [slot, storeId] of Object.entries(adStore)) { // 칸 소재가 없는 가게: 그 가게의 맞는 원단 소재로 글·'더보기'·사진을 모두 맞춘다
    const { only } = fitOf(slot, storeId);
    if (!only || keeps(slot)) continue;
    adPool[slot] = only.fabrics;
    // 주제 이름에 든 다른 소재는 뺀다: '누빔 방석·쿠션 커버'인데 그 가게 원단이 면이면 '방석·쿠션 커버'
    const theme = String(slotThemes[slot].theme ?? '').split(/\s+/).filter((w) => !(slotThemes[slot].fabrics ?? []).some((m) => [...m].length > 1 && w === m && !only.words.includes(m))).join(' ');
    slotThemes[slot] = { ...slotThemes[slot], theme, fabrics: only.words, only: true };
  }
  const adCandidates = Object.fromEntries(Object.entries(adStore).filter(([slot]) => !keeps(slot)).map(([slot, storeId]) => [slot, photoCandidates(adPool[slot] ?? photoFabrics, { ...photoRule(slot), storeId })]));
  const reserved = Object.values(adCandidates).filter((c) => c.length === 1).map((c) => c[0].id); // 광고 가게에 맞는 원단이 하나뿐이면 다른 칸이 먼저 쓰지 않게
  const candidates = Object.fromEntries(SLOTS.map(({ slot }) => {
    if (keeps(slot)) return [slot, [photoById.get(redoFabric.keep[slot])].filter(Boolean)];
    if (adCandidates[slot]?.length) return [slot, adCandidates[slot]];
    const rule = photoRule(slot);
    return [slot, photoCandidates(photoFabrics, { ...rule, exclude: [...rule.exclude, ...reserved] })];
  }));
  /** 코드가 고를 때: 칸마다 후보 맨 앞부터, 다른 칸이 안 쓴 원단 */
  // DIY 이름에 든 소재(누빔 방석)는 사진 원단도 그 소재로. 그런 원단이 없으면 이름에서 그 말을 뺀다 (2026-12-15: 울 트윌 쿠션을 '누빔 쿠션'이라고 했다)
  const named = (slotThemes.diy.fabrics ?? []).filter((m) => ` ${slotThemes.diy.theme} `.includes(` ${m} `)).sort((a, b) => b.length - a.length)[0];
  if (named && !keeps('diy') && candidates.diy.length) {
    const same = candidates.diy.filter((f) => matchOf(f, [named]));
    if (same.length) candidates.diy = same;
    else slotThemes.diy = { ...slotThemes.diy, theme: ` ${slotThemes.diy.theme} `.replace(` ${named} `, ' ').trim(), fabrics: slotThemes.diy.fabrics.filter((m) => m !== named) };
  }
  const materialWords = [...new Set(photoFabrics.flatMap((f) => f.materials))];
  const pickFree = (slot, used) => candidates[slot].find((f) => !used.has(f.id)) ?? candidates[slot][0] ?? null;
  const photoPicks = {};
  for (const { slot } of SLOTS) photoPicks[slot] = pickFree(slot, new Set(Object.values(photoPicks).filter(Boolean).map((f) => f.id)));
  const prompt = `${week} 주 (${season.name}) 배너 ${SLOTS.length}칸을 만들어 주세요. 칸마다 하나씩, 아래 순서로.\n\n${describeSlots(slotThemes, season, trends, looks, candidates)}${describePrevious(previous)}${notes}`; // notes: 관리자 다시 만들기 부탁 (redo.mjs)
  const structure = (d) => {
    const got = d.banners.map((b) => b.slot);
    return SLOTS.every((s) => got.filter((x) => x === s.slot).length === 1) && got.length === SLOTS.length ? [] : [`${SLOTS.length}칸(${SLOTS.map((s) => s.slot).join(', ')})을 하나씩 써 주세요. 지금: ${got.join(', ')}`];
  };
  const check = (answers) => { const banners = answers.map(fixCopy); const dup = sameTitleErrors(banners); return Object.fromEntries(banners.map((b) => {
    const { errors } = checkDraft(b, { theme: slotThemes[b.slot], season });
    errors.push(...(dup[b.slot] ?? []));
    // 규칙표 문구는 장면이 정해져 있어 바꿀 수 없음. 관리자가 장면을 지키며 고쳐 달라고 한 칸도 빼기 (redo.mjs noteMode)
    if (!b.ruleCopy && !keepScene.includes(b.slot)) errors.push(...previousSceneErrors(b, previous));
    if (!mentionsTextRoom(b.imagePrompt)) errors.push(`${b.slot}: imagePrompt 구도에 그 칸의 '사진글자리' 영어 문장을 그대로 적어 주세요`);
    if (b.slot === 'new' && !b.ruleCopy && !slotThemes.new.intro) { // 사진 원단을 새로 들어온 원단처럼 소개하지 않게
      const w = notArrived([b.eyebrow, b.title, ...(b.desc ?? [])].join(' '), candidates.new.find((f) => f.id === b.photoFabric), slotThemes.new);
      if (w.length) errors.push(`${slotThemes.new.label}: '${w.join('·')}'는 사진에 쓰는 원단의 이름이고 새로 들어온 원단이 아니에요. 작은 문구·제목·설명은 새로 들어온 원단(${slotThemes.new.scene})으로 써 주세요`);
    }
    if (b.slot === 'trend' && trends.fallback) { // 검색을 못 한 주에는 근거 없는 '인기·유행' 말을 막는다
      const w = [b.eyebrow, b.title, ...(b.desc ?? [])].join(' ').match(NO_EVIDENCE)?.[0];
      if (w) errors.push(`${label.trend}: 이번 주는 트렌드 검색을 못 해서 '${w}' 같은 말을 쓸 수 없어요`);
    }
    const picked = candidates[b.slot].find((f) => f.id === b.photoFabric);
    if (picked && !b.ruleCopy && !slotThemes[b.slot].memorial && !(b.slot === 'new' && !slotThemes.new.intro)) // 글과 사진 속 실제 원단이 어긋나지 않게
      errors.push(...copyMismatch([b.eyebrow, b.title, ...(b.desc ?? [])].join(' '), picked, materialWords, b.slot === 'search' ? [searchWord] : []).map((e) => `${b.slot}: ${e}. 고른 원단의 소재·색·무늬대로 써 주세요`));
    // 사진 원단은 따로 센다: 잘못 골라도 문구까지 규칙표로 바꾸지 않게
    const ids = candidates[b.slot].map((f) => f.id);
    const fabricErrors = b.ruleCopy || !ids.length ? [] : !ids.includes(b.photoFabric) ? [`${b.slot}: photoFabric '${b.photoFabric ?? ''}'는 그 칸의 사진원단후보에 없어요. 후보 중 하나를 고르고 사진 주문서도 그 원단으로 써 주세요`]
      : banners.some((o) => o !== b && o.photoFabric === b.photoFabric && SLOTS.findIndex((s) => s.slot === o.slot) < SLOTS.findIndex((s) => s.slot === b.slot) && candidates[b.slot].length > 1) ? [`${b.slot}: 사진 원단 ${b.photoFabric} 가 다른 칸과 같아요. 사진원단후보에서 다른 원단을 골라 주세요`] : [];
    return [b.slot, { ...b, errors, fabricErrors }];
  })); };

  let first;
  try {
    first = check((await askJson({ ai, system: PLAN_SYSTEM, prompt, schema: PLAN_SCHEMA, validate: structure })).banners);
  } catch (err) {
    // AI 가 안 되는 날(무료 양 끝 등): 규칙표 문구로 새 배너를 만든다. 지난 배너에 머물지 않는다.
    console.log(`   ⚠ AI 로 배너 글을 못 써서 규칙표 문구로 만들어요 (${String(err.message ?? err).split('\n')[0]})`);
    first = check(ruleBanners(slotThemes, season, { searchWord, looks, photoPicks }).map((b) => ({ ...b, ruleCopy: true })));
  }
  let chosen = first;
  const problems = Object.values(first).flatMap((b) => [...b.errors, ...b.fabricErrors]);
  if (problems.length && !Object.values(first).some((b) => b.ruleCopy)) {
    let retry;
    try { retry = await askJson({
      ai, system: PLAN_SYSTEM, schema: PLAN_SCHEMA, validate: structure,
      prompt: `${prompt}\n\n[지난 답의 문제]\n${problems.join('\n')}\n문제가 있는 칸을 고쳐 ${SLOTS.length}칸 모두 다시 써 주세요.`,
    }); } catch { retry = null; }
    const second = retry ? check(retry.banners) : {};
    // 칸마다 처음 답·다시 쓴 답 중 하나: 규칙에 걸린 글 < 없는 원단 < 칸끼리 같은 원단을 피하고, 나머지는 처음 답을 그대로 쓴다
    const options = SLOTS.map(({ slot }) => [first[slot], second[slot]].filter(Boolean));
    let least = Infinity;
    for (let m = 0; m < 2 ** SLOTS.length; m++) {
      const set = options.map((o, i) => o[(m >> i) & 1]);
      if (set.some((b) => !b)) continue;
      const ids = set.filter((b) => candidates[b.slot].some((f) => f.id === b.photoFabric)).map((b) => b.photoFabric);
      const wrong = set.filter((b) => candidates[b.slot].length).length - ids.length;
      const changed = set.filter((b, i) => b !== options[i][0]).length;
      const cost = set.filter((b) => b.errors.length).length * 1000 + wrong * 100 + (ids.length - new Set(ids).size) * 10 + changed;
      if (cost < least) { least = cost; chosen = Object.fromEntries(set.map((b) => [b.slot, b])); }
    }
  }
  // 처음 답과 다시 쓴 답을 섞으면 칸끼리 제목이 다시 겹칠 수 있어 한 번 더 본다 (2026-12-11 점검)
  const mixedDup = sameTitleErrors(SLOTS.map(({ slot }) => chosen[slot]).filter(Boolean));
  for (const [slot, errs] of Object.entries(mixedDup)) chosen[slot] = { ...chosen[slot], errors: [...(chosen[slot].errors ?? []), ...errs] };
  // 그래도 규칙에 걸린 칸은 규칙표 문구로 바꾼다
  for (const { slot } of SLOTS) {
    if (chosen[slot]?.errors?.length) chosen[slot] = check([{ ...ruleBanner(slot, slotThemes[slot], season, { searchWord, look: looks[slot], photoFabric: pickFree(slot, new Set(SLOTS.filter((s) => s.slot !== slot).map((s) => chosen[s.slot]?.photoFabric).filter((x) => typeof x === 'string'))) }), ruleCopy: true }])[slot];
  }
  // 사진 속 원단: 후보에 있는 것만. 원단을 지키는 칸은 그 원단.
  // AI 가 끝내 없는 원단을 고른 칸은 코드가 후보에서 고르고 사진 주문서도 그 원단으로 바꾼다 (2026-12-15 사용자 "무조건 실제 데이터": 글로만 그린 가상 원단을 쓰지 않는다)
  for (const { slot } of SLOTS) {
    const { photoFabric: want, fabricErrors, ...b } = chosen[slot];
    let f = keeps(slot) ? candidates[slot][0] : candidates[slot].find((x) => x.id === want);
    if (!f && candidates[slot].length) {
      f = pickFree(slot, new Set(SLOTS.filter((s) => s.slot !== slot).map((s) => chosen[s.slot]?.photoFabric?.id ?? chosen[s.slot]?.photoFabric)));
      b.imagePrompt = ruleBanner(slot, slotThemes[slot], season, { searchWord, look: looks[slot], photoFabric: f }).imagePrompt;
      delete b.designPrompts;
    }
    // AI 검수가 글에서 문제를 찾으면 바꿔 쓸 규칙표 문구 (review.mjs)
    const safe = ruleBanner(slot, slotThemes[slot], season, { searchWord, look: looks[slot], photoFabric: f });
    if (!slotThemes[slot].memorial && !b.ruleCopy) b.safeCopy = { eyebrow: safe.eyebrow, title: safe.title, desc: safe.desc };
    chosen[slot] = { ...b, ...(f ? { photoFabric: { id: f.id, name: f.name, store: f.store } } : {}) };
  }
  const finished = SLOTS.map(({ slot }) => ({
    ...chosen[slot],
    // 마지막 안전장치: 사진 주문서에 판촉 말이 남아 있으면 지우고 그린다
    // 원단 무늬가 주인공인 카탈로그 연출이 빠졌으면 붙인다 (기리는 날 배너는 빼고)
    // 그 칸 배치의 글 자리 문장을 꼭 넣는다 (AI 가 빠뜨리거나 다른 문장을 써도 웹사이트 배치와 맞게, 2026-12-13 밤)
    imagePrompt: slotThemes[slot].memorial ? withRealLook(cleanImagePrompt(chosen[slot].imagePrompt), chosen[slot].photoFabric?.id) : withTextRoom(withCatalogLook(withRealLook(cleanImagePrompt(chosen[slot].imagePrompt), chosen[slot].photoFabric?.id)), looks[slot]),
    // 웹사이트 배치 (기리는 날은 조용한 기본 모양)
    look: slotThemes[slot].memorial ? '' : looks[slot],
    ...(Array.isArray(chosen[slot].designPrompts) ? { designPrompts: chosen[slot].designPrompts.map((x) => (slotThemes[slot].memorial ? withRealLook(cleanImagePrompt(x), chosen[slot].photoFabric?.id) : withCatalogLook(withRealLook(cleanImagePrompt(x), chosen[slot].photoFabric?.id)))) } : {}),
    label: slotThemes[slot].label ?? label[slot],
    ...(slot === 'new' ? { newIds: slotThemes.new.fabricIds } : {}),
    // ④ 아기 칸: 아기 피부에 닿기 거친 원단은 '더보기'에서 뺀다 (2026-12-13)
    // ①③④ 칸도 맞는 원단이 4개보다 적으면 이번 계절 소재로 채운다 (트렌드 칸은 채우지 않음)
    ...(['holiday', 'diy', 'baby'].includes(slot) && chosen[slot].fabricQuery && !slotThemes[slot].memorial ? { fabricQuery: { ...chosen[slot].fabricQuery, fill: slot === 'baby' ? [...new Set([...(season.babyMaterials ?? []), ...season.materials])].filter((m) => !BABY_AVOID.some((a) => same(a, m))) : season.materials, // 아기 칸은 거친 원단을 채우기에서도 뺀다
      ...(slot === 'baby' ? { avoid: [...new Set([...(chosen[slot].fabricQuery.avoid ?? []), ...BABY_AVOID])] } : {}),
      ...(slot === 'holiday' ? { colors: slotThemes.holiday.colors ?? [] } : {}) } } : {}), // ① 행사 색은 행사표 그대로 (AI 가 정하지 않음, 없으면 색 조건 없음)
    // ⑥ 많이 찾는 원단: 그 단어 원단이 4개보다 적으면 이번 계절 소재로 채운다 (2026-12-13: 2개뿐이던 문제)
    ...(slot === 'search' && chosen[slot].fabricQuery ? { fabricQuery: { ...chosen[slot].fabricQuery, fill: season.materials.filter((m) => !clashes(m, [searchWord])) } } : {}),
    // ⑤ 트렌드: AI 가 고른 색·무늬에 뉴스에서 찾은 색·무늬를 꼭 더한다 ('더보기'가 색·무늬로도 찾게)
    ...(slot === 'trend' && chosen[slot].fabricQuery ? { fabricQuery: { ...chosen[slot].fabricQuery,
      colors: [...new Set([...(chosen[slot].fabricQuery.colors ?? []), ...(slotThemes.trend.colors ?? [])])],
      patterns: [...new Set([...(chosen[slot].fabricQuery.patterns ?? []), ...(slotThemes.trend.patterns ?? [])])],
      // 계절 칸과 같은 소재만으로 찾으면 '더보기'가 계절 칸과 거의 같아진다 → 색·무늬가 있으면 계절 칸 소재는 뺀다 (2026-12-13)
      materials: trendMaterials(chosen[slot].fabricQuery.materials, chosen.season?.fabricQuery?.materials, chosen[slot].fabricQuery.colors, slotThemes.trend) } } : {}),
    // 큰 영어 제목 (정해 둔 표에서만 고름, english.mjs)
    en: englishTitle(slot, slotThemes[slot], season, roundOf(week)),
    memorial: !!slotThemes[slot].memorial,
    showMore: slotThemes[slot].showMore !== false,
  }));
  return finished.map((b) => {
    if (!b.photoFabric) return b;
    const photo = photoById.get(b.photoFabric.id);
    const fabricQuery = b.fabricQuery && followPhoto(b, photo);
    if (!fabricQuery || !adStore[b.slot] || photo.storeId !== adStore[b.slot]) return fabricQuery ? { ...b, fabricQuery } : b;
    const { query, match } = withPhotoMaterial(fabricQuery, photo, themeWords(slotThemes[b.slot], season));
    return { ...b, adStore: photo.storeId, fabricQuery: query, photoFabric: { ...b.photoFabric, ...(match ? { match } : {}) } };
  });
}

/**
 * 광고 칸: 사진 원단의 소재를 '더보기' 조건에도 넣는다 → 광고 원단이 그 배너 조건에 맞는 원단으로 나온다.
 * match: 맞은 소재 말. 웹사이트가 원단을 견주는 법과 조금 달라서(울 20% 원단도 여기서는 '울 혼방') 웹사이트에 알려 준다
 */
export function withPhotoMaterial(q, photo, words) {
  const materials = q.materials ?? [];
  const own = [photo.name, photo.kind].join(' ').replace(/\s+/g, '');
  const had = matchOf(photo, materials) ?? materials.find((m) => own.includes(String(m).replace(/\s+/g, '')));
  if (had) return { query: q, match: had };
  const add = matchOf(photo, words);
  return add ? { query: { ...q, materials: [...materials, add] }, match: add } : { query: q };
}

// ── 명령줄: 트렌드 → 배너 7장 → '더보기' 원단, out/<회차>/plan.json 에 저장 ──
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const week = periodStart(process.argv[2] ?? todayKst());
  // ⑥칸: 최근 검색량이 가장 많은 단어 (search_rank.mjs). 명령줄로 주면 그 단어(검색 자료로 봄)
  const given = process.argv[3];
  const searches = given ? null : await loadSearches({ log: (m) => console.log(`   ⚠ ${m}`) }); // 손님이 실제로 검색한 수 (2026-12-17)
  let { word: searchWord, from: searchFrom } = given ? { word: given, from: 'search' } : searchWordInfo(week, { data: searches ?? undefined });
  try {
    loadEnv();
    const ai = makeAi({ log: (m) => console.log(`   ⚠ ${m}`) });
    const rules = loadRules();
    const season = seasonFor(week, rules.season);
    const themes = pickCalendarThemes(week, loadHolidays(week).items, rules);
    const avoid = busyWords(themes);
    if (!given && clashes(searchWord, avoid)) { // ⑥칸 단어가 ①·③칸 주인공 원단과 같으면 다른 단어로 (손으로 준 단어는 그대로)
      const other = searchWordInfo(week, { data: searches ?? undefined, avoid });
      if (other.word !== searchWord) { console.log(`⑥칸 단어 '${searchWord}'는 다른 칸과 겹쳐서 '${other.word}'로 바꿔요`); ({ word: searchWord, from: searchFrom } = other); }
    }
    if (searchFrom === 'search') console.log(`⑥칸: 손님이 많이 검색한 '${searchWord}'로 정해요`);
    if (searchFrom === 'season') console.log(`⑥칸: 손님 검색 자료가 없거나 오래돼서 계절 소재 '${searchWord}'로 정해요 (칸 이름: 이맘때 많이 쓰는 원단)`);
    console.log(`${week} 주 · ${ai.name} ${ai.model}\n1/3 트렌드 찾는 중...`);
    const trends = await summarizeTrends({ ai, week, season, fabrics: siteFabrics().items, log: (m) => console.log(`   ⚠ ${m}`) });
    if (trends.fallback) console.log(`   ⚠ 검색 못 함 → 계절 기본값 사용 (${trends.searchError})`);
    else console.log(`   ${{ news: '뉴스 기사 제목(AI)', 'news-words': '뉴스 기사 제목(단어표)', runway: '서울패션위크 컬렉션(data/runway.json)', market: '서문시장 입고 원단' }[trends.via] ?? 'AI 웹 검색'}으로 찾음 · 색 ${trends.colors.join('·')} / 소재 ${trends.materials.join('·')} / 무늬 ${trends.patterns.join('·')} (배너에는 이 중 시장에 원단이 있는 단어만 씀)`);
    console.log(`2/3 배너 ${SLOTS.length}장 쓰는 중...`);
    const { items: fabrics } = siteFabrics(); // 웹사이트의 실제 원단만
    const previous = previousScenes(week); // 저번 회차 사진과 다른 장면을 고르게 (2026-12-11 사용자 요청)
    if (previous) console.log(`   지난 회차(${previous.week}) 사진과 다른 장면으로 써요${previous.legacy ? ' (지난 회차는 고정 장면)' : ''}`);
    // 관리자가 고른 칸만 다시 만들기 (redo.mjs, 2026-12-14): 고른 칸은 부탁 글을 주고 새로, 나머지는 원래 배너 그대로
    const redo = loadRedo();
    let source = null;
    if (redo) {
      const { sourceUrl, fetchSource } = await import('./redo.mjs');
      const srcUrl = sourceUrl(redo.from, process.env.SITE_URL);
      source = await fetchSource({ url: srcUrl, week, slots: redo.slots, outDir: path.join(ROOT, 'out'), log: (m) => console.log(`   ${m}`) });
      // 고칠 칸은 고치기 전 사진을 AI 가 직접 보고 장면을 읽는다 (2026-12-14: 가방이 사라진 문제)
      if (source) source.scenes = await lookOldPhotos({ ai, askJson, url: srcUrl, all: source.all, slots: redo.slots, scenes: source.scenes, log: (m) => console.log(`   ${m}`) });
    }
    // 사진 속 실제 원단 (웹사이트 원단 500개 중 깨끗한 사진 조각이 있는 것)
    const photoFabrics = loadPhotoFabrics();
    if (!photoFabrics.length) throw new Error('실제 원단 사진 조각(data/photo-fabrics/)을 못 읽어서 멈춰요. 가상 원단으로는 만들지 않아요.');
    console.log(`   배너 사진은 사이트의 실제 원단 ${photoFabrics.length}개 중에서 골라 만들어요`);
    // 몇 칸만 다시 만들 때: 그새 검색 순위가 바뀌어도 ⑥칸 단어와 고른 이유는 이번 회차 것 그대로
    const madeSearch = keptSearch(source?.all?.find((b) => b.slot === 'search')?.basis, redo?.slots, searchFrom);
    if (madeSearch?.word) { searchWord = madeSearch.word; searchFrom = madeSearch.via === 'search' ? 'search' : 'season'; }
    const redoFabric = source ? fabricPlan(redo.slots, source.all) : null;
    // 오늘 광고 중인 가게 (관리자 화면에서 넣은 것): 그 칸 사진은 그 가게 원단으로
    const ads = await loadAds({ round: roundOf(week), log: (m) => console.log(`   ⚠ ${m}`) });
    let drafts = await planBanners({ ai, week, themes, trends, searchWord, searchFrom, rules, fabrics, photoFabrics, recentFabrics: recentPhotoFabrics(week), redoFabric, ads, previousAds: previousAdSlots(week), previous, notes: redo ? describeNotes(redo.slots, source?.all ?? [], source?.scenes ?? {}) : '', keepScene: redo ? Object.keys(redo.slots).filter((s) => noteMode(redo.slots[s]) !== 'new') : [] });
    if (source) drafts = keepWordsForColor(mergeKept(drafts, source.kept), redo.slots, source.all, week); // 색만 바꿔 달라는 칸은 원단·제목 그대로
    // 사진 검수가 '고치기 전 사진과 비교해 부탁한 곳만 바뀌었는지' 보게
    if (source) for (const d of drafts) if (source.scenes?.[d.slot]?.hero && d.redoNote) d.redoBefore = source.scenes[d.slot].hero;
    console.log(`3/3 '더보기' 관련 원단 모으는 중...`);
    const round = Math.floor(daysBetween(CYCLE_ANCHOR, week) / CYCLE_DAYS);
    for (const d of drafts) {
      if (d.kept || d.keptWords) continue; // 원래 배너 그대로 둔 칸 · 색만 바꾼 칸('더보기'도 그대로)
      if (!d.showMore || d.errors.length) { d.related = null; d.relatedIds = []; continue; }
      // 점수로 고르지 않고, 소재나 용도가 맞는 원단을 전부 (⑦ 칸은 새로 들어온 원단 전부)
      d.related = relatedQuery(d);
      d.relatedIds = relatedFabrics(fabrics, d.related, { round, newIds: d.newIds ?? [] }).map((f) => f.id);
      d.needsHelper = d.relatedIds.length < 3;
    }
    const dir = path.join(ROOT, 'out', week);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'plan.json'), `${JSON.stringify({ week, ai: `${ai.name} ${ai.model}`, searchWord, searchFrom, ...(madeSearch?.word ? { searchBasis: madeSearch } : searchFrom === 'search' && searches ? { searches } : {}), trends, freeScene: true, previousWeek: previous?.week ?? null, ...(redo ? { redo } : {}), banners: drafts }, null, 2)}\n`);

    const marks = ['①', '②', '③', '④', '⑤', '⑥', '⑦'];
    console.log('');
    drafts.forEach((d, i) => {
      console.log(`${marks[i]} ${d.label} · ${d.theme}${d.errors.length ? '  ⚠ 검사 걸림' : ''}`);
      console.log(`   [${d.eyebrow}] ${d.title} (${d.titleFont === 'serif' ? '명조' : '고딕'}, ${d.pointColor})\n   ${d.desc.filter(Boolean).join(' / ')}`);
      if (d.photoFabric) console.log(`   사진 속 원단: ${d.photoFabric.name} (${d.photoFabric.id}, ${d.photoFabric.store}${d.adStore ? ' · 광고 가게' : ''})`);
      if (d.relatedIds?.length) console.log(`   더보기 관련 원단 ${d.relatedIds.length}개`);
      d.errors.forEach((e) => console.log(`   ⚠ ${e}`));
    });
    console.log(`\n저장: out/${week}/plan.json · 트렌드 출처 ${trends.sources.length}개 · 실제로 쓴 모델 ${ai.model}`);
  } catch (err) {
    console.error(explainError(err));
    process.exitCode = 1;
  }
}
