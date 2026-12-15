// 배너 배치(look)와 사진 속 '글 자리' (2026-12-13 밤 사용자 결정)
// - 한 회차의 배너 7장은 서로 다른 배치를 쓴다. 칸에 배치를 고정하지 않고 회차마다 돌려서, 같은 칸도 회차마다 모양이 바뀐다.
// - 에이전트가 회차의 배치를 정해 current.json 의 look 으로 보내고, 웹사이트(웹사이트/js/main.js)는 그대로 그린다.
// - 사진 주문서에 그 배치의 글 자리 문장을 그대로 적어, 주인공(원단·완성품)이 글 밑에 깔리지 않게 한다.
// 배치를 더하려면: LOOK_ROOMS 와 LOOK_ORDER 에 넣고, 웹사이트 css/style.css 의 [data-look="…"] 를 만든다.

/** 기본(글이 오른쪽, 기리는 날): 주인공은 왼쪽, 오른쪽은 글 자리 */
export const TEXT_ROOM = 'main items arranged on the left half, the right side softly blurred and uncluttered for text';

export const LOOK_ROOMS = {
  center: 'main items arranged around the edges of the frame, the center softly blurred and uncluttered for a large centered title',
  centercard: 'main items spread to the left and right, the center calm and uncluttered for a text card',
  right: TEXT_ROOM,
  card: 'main items on the left and upper part of the frame, the lower right corner calm and uncluttered for a text card',
  magazine: 'main items centered in the frame with a plain light wall around them, simple and uncluttered',
  left: 'main items arranged on the right half, the left side softly blurred and uncluttered for text',
  band: 'main items in the upper two thirds, the bottom third plain and uncluttered for a text band',
  top: 'main items in the lower half of the frame, the top third plain and uncluttered for a headline',
  leftcard: 'main items on the right and lower part of the frame, the upper left corner calm and uncluttered for a text card',
};
/** 돌려 쓰는 순서 (웹사이트 main.js LOOK_ORDER 와 같아야 한다) */
export const LOOK_ORDER = ['center', 'centercard', 'right', 'card', 'magazine', 'left', 'band', 'top', 'leftcard'];
const SLOT_ORDER = ['holiday', 'season', 'diy', 'baby', 'trend', 'search', 'new'];

/**
 * 회차의 칸별 배치. 9가지 중 7가지를 칸마다 하나씩(겹치지 않게), 회차마다 두 칸씩 밀어서 9회차에 한 바퀴.
 * round: 2026-12-14 = 0 (lib CYCLE_ANCHOR)
 */
export function assignLooks(round = 0) {
  const n = LOOK_ORDER.length;
  const shift = (((Math.trunc(round) * 2) % n) + n) % n;
  return Object.fromEntries(SLOT_ORDER.map((slot, i) => [slot, LOOK_ORDER[(i + shift) % n]]));
}

/** 그 배치의 글 자리 문장 (배치 없음·기리는 날은 기본) */
export const textRoomFor = (look, { memorial = false } = {}) => (memorial || !look ? TEXT_ROOM : LOOK_ROOMS[look] ?? TEXT_ROOM);

/** 사진 주문서에 글 자리를 적었는지 ('uncluttered' 자리 문장, 또는 예전처럼 왼쪽·오른쪽 구도) */
export function mentionsTextRoom(imagePrompt) {
  const t = String(imagePrompt ?? '').toLowerCase();
  return /\buncluttered\b/.test(t) || (/\bleft\b/.test(t) && /\bright\b/.test(t));
}

/** 그 배치의 글 자리 문장이 없으면 끝에 붙인다 (AI 가 빠뜨리거나 다른 문장을 써도 웹사이트 배치와 맞게) */
export function withTextRoom(prompt, look, opts = {}) {
  const room = textRoomFor(look, opts);
  if (!prompt || String(prompt).includes(room)) return prompt;
  return `${String(prompt).replace(/\.\s*$/, '')}, ${room}.`;
}
