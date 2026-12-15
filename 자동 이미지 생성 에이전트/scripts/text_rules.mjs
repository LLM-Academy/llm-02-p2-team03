// 배너 글 규칙 (글 길이·금지어). 다른 꾸러미 없이 읽히게 따로 둔다 (2026-12-14):
// 자동 검사(auto_check.mjs)는 꾸러미를 설치하지 않는 '배너 올리기'(banner-publish.yml)에서도 돌기 때문.
export const LIMITS = { eyebrow: 16, title: 12, desc: 20 };
export const BANNED = [/가격/, /할인/, /최저가/, /세일/, /특가/, /%/, /\d[\d,]*\s*원(?!단)/,
  // 행사·판촉 말 (2026-12-12 사용자 요청: 배너 글과 사진 모두에서 뺀다)
  /모음전/, /기획전/, /이벤트/, /한정/, /증정/, /무료/, /\d\s*\+\s*\d/, /사은품/, /쿠폰/, /적립/, /타임\s*딜/, /원\s*플러스\s*원/];
export const ENGLISH_BANNED = /sale|discount|cheap|price|deal|\boff\b|\bevent\b|limited|\bfree\b|giveaway|coupon|\bbogo\b|promo/i;

/** 글에 들어간 금지어(가격·할인 등) */
export function bannedWords(text) {
  return BANNED.map((re) => String(text).match(re)?.[0]).filter(Boolean);
}

// AI 가 자주 틀리는 말 (2026-12-15: '도통한 방석', 'DIY' 를 '다이'로). 다이아몬드·다이마루·다이닝 같은 맞는 말은 건드리지 않는다
const TYPOS = [[/도통(?=[한하해함히])/g, '도톰'], [/(^|\s)다이(?=[와로를는가]|\s|$)/g, '$1DIY']];
/** 배너 글의 오타를 바로잡는다 */
export const fixTypos = (text) => TYPOS.reduce((s, [re, to]) => s.replace(re, to), String(text ?? ''));
