/*
 * 시연용 가상 데이터. 실제 서문시장 가게·원단·가격이 아니다.
 * 사진은 images/ 폴더 (출처는 README.md).
 */

/** 원단 종류 칩. count 는 전체 카탈로그에 있다고 가정한 시연용 숫자 */
const CATEGORIES = [
  { id: 'all', label: '전체 원단', count: 12430 },
  { id: 'cotton', label: '면·기모·광목', count: 3210 },
  { id: 'linen', label: '린넨·마·인견', count: 1880 },
  { id: 'apparel', label: '의류·다이마루', count: 2640 },
  { id: 'bedding', label: '커튼·침구·누빔', count: 3120 },
  { id: 'notions', label: '레이스·부자재', count: 1580 },
];

/**
 * 원단 목록
 * thickness: 얇음 | 보통 | 두꺼움
 * widthCm: 원단 폭 (부자재는 null)
 * badge: popular(주간인기) | new(신상) | restock(재입고) | premium(프리미엄) | null
 * event: 이번 주 기획전 상품이면 true
 */
const FABRICS = [
  {
    id: 'f01', category: 'cotton', name: '레드 버팔로 체크 기모 20수',
    shop: '서문 2지구 · 한빛원단', spec: '폭 110cm · 면 100% · 양면 기모',
    price: 5400, unit: '1마', orders: 243, addedAt: '2026-11-20',
    thickness: '보통', widthCm: 110, badge: 'popular', event: true,
    image: 'images/fabric-check-red.jpg', alt: '빨강과 검정 큰 체크무늬 기모 원단',
  },
  {
    id: 'f02', category: 'bedding', name: '크림 다이아 누빔 3온스',
    shop: '서문 4지구 · 소담누빔', spec: '폭 150cm · 면 60% 폴리 40% · 3온스 솜',
    price: 11400, unit: '1마', orders: 206, addedAt: '2026-12-02',
    thickness: '두꺼움', widthCm: 150, badge: 'premium', event: true,
    image: 'images/fabric-quilt-cream.jpg', alt: '마름모 모양으로 박음질한 크림색 누빔 원단',
  },
  {
    id: 'f04', category: 'cotton', name: '인디고 워싱 데님 10온스',
    shop: '서문 5지구 · 청춘데님', spec: '폭 145cm · 면 100% · 스톤워싱',
    price: 9300, unit: '1마', orders: 188, addedAt: '2026-12-08',
    thickness: '두꺼움', widthCm: 145, badge: 'new', event: false,
    image: 'images/fabric-denim.jpg', alt: '돌돌 말아 쌓아 둔 여러 톤의 파란 데님 원단',
  },
  {
    id: 'f03', category: 'cotton', name: '버터크림 바이오워싱 광목 20수',
    shop: '서문 2지구 · 대성광목', spec: '폭 150cm · 면 100% · 바이오워싱',
    price: 7800, unit: '1마', orders: 172, addedAt: '2026-10-28',
    thickness: '보통', widthCm: 150, badge: 'restock', event: false,
    image: 'images/fabric-linen-natural.jpg', alt: '부드럽게 접힌 버터크림색 광목 원단',
  },
  {
    id: 'f09', category: 'notions', name: '빈티지 리본·레이스 테이프 6종',
    shop: '서문 2지구 · 꽃실부자재', spec: '폭 1~2.5cm · 종류별 3야드 · 면·폴리',
    price: 6500, unit: '1세트', orders: 165, addedAt: '2026-11-25',
    thickness: '얇음', widthCm: null, badge: 'popular', event: false,
    image: 'images/fabric-ribbon-set.jpg', alt: '나무 상자에 나란히 꽂힌 체크·레이스·벨벳 리본 롤',
  },
  {
    id: 'f05', category: 'bedding', name: '그레이 극세사 밍키 양면',
    shop: '서문 4지구 · 포근상회', spec: '폭 150cm · 폴리 100% · 양면 극세사',
    price: 6900, unit: '1마', orders: 134, addedAt: '2026-11-30',
    thickness: '두꺼움', widthCm: 150, badge: null, event: true,
    image: 'images/fabric-minky-gray.jpg', alt: '털이 보송한 회색 극세사 원단',
  },
  {
    id: 'f07', category: 'linen', name: '아이보리 인견 40수',
    shop: '서문 1지구 · 비단길', spec: '폭 110cm · 레이온 100% · 찰랑한 촉감',
    price: 4900, unit: '1마', orders: 121, addedAt: '2026-09-14',
    thickness: '얇음', widthCm: 110, badge: null, event: false,
    image: 'images/fabric-satin-ivory.jpg', alt: '윤기 있게 흘러내리는 아이보리색 인견 원단',
  },
  {
    id: 'f06', category: 'apparel', name: '모카 꽈배기 니트 원단',
    shop: '서문 2지구 · 실과바늘', spec: '폭 160cm · 아크릴 70% 울 30%',
    price: 12800, unit: '1마', orders: 97, addedAt: '2026-12-05',
    thickness: '두꺼움', widthCm: 160, badge: 'new', event: false,
    image: 'images/fabric-knit-mocha.jpg', alt: '굵게 짠 모카색 꽈배기 니트 원단',
  },
  {
    id: 'f08', category: 'apparel', name: '헤링본 울혼방 코트지 8색',
    shop: '서문 5지구 · 모직나라', spec: '폭 150cm · 울 50% 폴리 50%',
    price: 15800, unit: '1마', orders: 76, addedAt: '2026-11-12',
    thickness: '두꺼움', widthCm: 150, badge: 'premium', event: false,
    image: 'images/fabric-herringbone.jpg', alt: '네이비부터 브라운까지 여덟 가지 색의 헤링본 코트 원단 견본',
  },
];

/** 첫 화면에 보여 줄 이번 주 추천 스와치 (FABRICS 의 id) */
const HERO_SWATCHES = ['f01', 'f02', 'f04', 'f03'];

/**
 * 첫 화면 기본 슬라이드. 배너 에이전트(js/config.js 의 bannerBase)를 못 읽을 때만 보인다.
 * 배너 에이전트가 연결되면 그 배너 6장으로 바뀐다.
 */
const HERO_SLIDES = [
  {
    eyebrow: '2026 F/W SEOMUN LOOKBOOK',
    titleLines: ['서문시장 장인의 손끝에서', '당신의 작업실까지 잇다'],
    descLines: ['40년 넘게 원단을 다뤄 온 큰장 상인들의 원단을 집에서 고르세요.', '소재·두께·용도로 원하는 원단을 찾고, 상인과 바로 연결돼요.'],
    image: 'images/hero-bolts.jpg', pos: '50% 22%',
  },
  {
    eyebrow: 'WINTER CHECK EDITION',
    titleLines: ['연말 소품은', '체크 기모 한 마로 시작'],
    descLines: ['레드·그린 체크 기모와 플란넬을 2지구 상점들이 한자리에 모았어요.', '트리 장식부터 테이블 매트까지, 12월 한 달 기획전으로 만나요.'],
    image: 'images/hero-holiday.jpg', pos: '50% 45%',
  },
  {
    eyebrow: 'SWATCH SERVICE',
    titleLines: ['사기 전에 먼저', '손으로 만져 보세요'],
    descLines: ['마음에 드는 원단은 손바닥만 한 견본(스와치)으로 먼저 받아 볼 수 있어요.', '색과 두께를 확인하고 1마부터 주문하세요.'],
    image: 'images/hero-swatches.jpg', pos: '50% 50%',
  },
];

const BADGES = {
  popular: { label: '주간인기', tone: 'light' },
  new: { label: '신상', tone: 'accent' },
  restock: { label: '재입고', tone: 'light' },
  premium: { label: '프리미엄', tone: 'navy' },
  soldout: { label: '품절', tone: 'dark' },
  notion: { label: '부자재', tone: 'light' },
};
