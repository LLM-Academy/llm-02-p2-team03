/**
 * 배너 영어 제목 (2026-12-13)
 * 천가게 배너처럼 큰 영어 세리프 제목 + 작은 한글 제목으로 보이게 한다.
 * AI 가 쓰지 않고 정해 둔 표에서만 고른다 → 판매 말(Sale·Event·Free·Limited 등)이 들어갈 일이 없다.
 * 웹사이트는 에이전트가 보낸 en 을 그대로 보여 준다. en 이 없는 예전 배너(12/11 회차 등)만 웹사이트/js/banner-agent.js 의
 * EN_TITLE 기본 표로 채운다(칸마다 한 문구). 칸 이름이나 기본 문구를 바꾸면 그쪽도 함께 본다.
 */
export const EN_EVENT = {
  christmas: { kicker: 'Handmade Holiday', title: 'Merry Christmas' },
  seollal: { kicker: 'Lunar New Year', title: 'Happy New Year' },
  chuseok: { kicker: 'Autumn Gathering', title: 'Harvest Moon' },
  halloween: { kicker: 'October Night', title: 'Happy Halloween' },
  'childrens-day': { kicker: 'Family in May', title: 'Little Joys' }, // 어린이날·어버이날
  graduation: { kicker: 'A New Chapter', title: 'Congratulations' },
  'school-start': { kicker: 'New Semester', title: 'Back to School' },
  // 2026-12-13: 표에 없어서 모두 'Celebrate Handmade' 로 나오던 행사
  picnic: { kicker: 'Spring Outing', title: 'Picnic Days' },
  'summer-break': { kicker: 'School Is Out', title: 'Long Summer Days' },
  'school-show': { kicker: 'Little Performers', title: 'On Stage' },
  'spring-home': { kicker: 'Spring at Home', title: 'Fresh Home' },
  'family-month': { kicker: 'Family Month', title: 'With Love, Handmade' },
  jangma: { kicker: 'Rainy Season', title: 'Rainy Day Ready' },
  'summer-vacation': { kicker: 'Summer Getaway', title: 'Pack for Summer' },
  'autumn-camping': { kicker: 'Autumn Outdoors', title: 'Campfire Days' },
};
export const EN_SEASON = {
  봄: { kicker: 'Spring Fabric', title: 'Spring Bloom' },
  여름: { kicker: 'Summer Fabric', title: 'Summer Breeze' },
  가을: { kicker: 'Autumn Fabric', title: 'Autumn Layers' },
  겨울: { kicker: 'Winter Fabric', title: 'Winter Warmth' },
};
export const EN_SLOT = {
  holiday: { kicker: 'Seasonal Days', title: 'Celebrate Handmade' },
  diy: { kicker: 'Weekend Project', title: 'Make Something Cozy' },
  baby: { kicker: 'Gentle on Skin', title: 'Soft for Little Ones' },
  trend: { kicker: 'Trend Report', title: 'Color of the Season' },
  search: { kicker: 'Seomun Market', title: 'Most Loved Fabrics' },
  new: { kicker: 'Fresh from the Shop', title: 'Just Arrived' },
};
/** 같은 문구만 계속 나오지 않게 회차마다 돌려 쓰는 문구 (첫째는 EN_SLOT·EN_SEASON 과 같음) */
export const EN_VARIANTS = {
  diy: [EN_SLOT.diy, { kicker: 'Handmade Days', title: 'Sew Your Own' }, { kicker: 'Slow Making', title: 'Made by Hand' }],
  baby: [EN_SLOT.baby, { kicker: 'Little Comforts', title: 'Tiny & Tender' }, { kicker: 'For the Nursery', title: 'Sweet Little Days' }],
  trend: [EN_SLOT.trend, { kicker: 'Runway to Table', title: 'Now in Season' }, { kicker: 'Trend Report', title: 'The New Palette' }],
  search: [EN_SLOT.search, { kicker: 'Seomun Market', title: 'Everyone’s Favorite' }, { kicker: 'Customer Picks', title: 'Loved by Makers' }],
  new: [EN_SLOT.new, { kicker: 'New in Store', title: 'Fresh Fabrics' }, { kicker: 'Fresh from the Shop', title: 'Newly Landed' }],
  겨울: [EN_SEASON.겨울, { kicker: 'Winter Fabric', title: 'Warm Layers' }, { kicker: 'Cold Days', title: 'Cozy Winter' }],
  봄: [EN_SEASON.봄, { kicker: 'Spring Fabric', title: 'Light & Bloom' }],
  여름: [EN_SEASON.여름, { kicker: 'Summer Fabric', title: 'Cool Cotton Days' }],
  가을: [EN_SEASON.가을, { kicker: 'Autumn Fabric', title: 'Golden Hours' }],
};
const turn = (list, round) => list[((Number(round) || 0) % list.length + list.length) % list.length];

/** 칸·행사·계절에 맞는 영어 제목 { kicker, title }. 추모일 배너는 영어 제목을 달지 않는다(null) */
export function englishTitle(slot, theme = {}, season = {}, round = 0) {
  if (theme.memorial) return null;
  if (slot === 'holiday') return EN_EVENT[theme.eventId] ?? EN_EVENT[theme.id] ?? EN_SLOT.holiday; // 행사 이름은 돌리지 않음
  if (slot === 'season') return turn(EN_VARIANTS[season.name] ?? [EN_SEASON.겨울], round);
  // 한글 문구와 같은 뜻으로: 4주 안 새 원단이 없어 예전 것을 보여 주는 회차, 검색 자료 없이 계절로 고른 ⑥칸 (2026-12-13)
  if (slot === 'new' && theme.intro) return { kicker: 'From Our Shops', title: 'Fabric Picks' };
  if (slot === 'new' && theme.stale) return { kicker: 'Recently in Store', title: 'Recent Arrivals' };
  if (slot === 'search' && theme.fromSeason) return { kicker: 'Seasonal Staples', title: 'Made for the Season' };
  return EN_VARIANTS[slot] ? turn(EN_VARIANTS[slot], round) : (EN_SLOT[slot] ?? null);
}
