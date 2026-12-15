// 실제 원단 데이터(research 가지 '원단 실제데이터', SWATCHON 공개 카탈로그 500개)를 products 표 모양으로 바꾼다.
// 여기는 바꾸는 규칙만 있다(파일·DB를 건드리지 않는다). 실행은 db/import-fabrics.ts.
//
// 바꾸는 방법 (작성자 판단, 팀 검토 필요):
//   - 가게: 2026-12-15 사용자 결정으로 이미 있는 가게 5곳(S01~S05)에 100개씩 나눈다. 가게 소개에 어울리는 원단부터 채운다.
//   - 번호(id): 원단코드(QL-000000)를 그대로 쓴다. 다시 돌려도 같은 줄을 덮어쓴다.
//   - 폭: 인치 → cm. 값: 1야드(91.44cm) 값을 1마(90cm) 값으로 바꾸고 100원 단위로 맞춘다.
//     샘플가(1야드부터 살 수 있는 값)를 쓰고, 샘플가가 없는 원단만 최저가와 벌크 최소주문을 쓴다.
//   - 두께: 중량(gsm) 130 미만 얇음, 250 이하 보통, 그보다 무거우면 두꺼움 (배너 에이전트와 같은 기준).
//   - 소재: 가장 많이 든 섬유의 한국어 이름. 색: 첫 번째 색 하나만(표가 상품 하나에 색 하나라서). 색 수는 소개 글에 적는다.
//   - 용도: 원본 추천용도는 모두 옷 종류라 '옷'으로 모으고, 커튼·침구·가방·소품·아기 옷은 원단 성격으로 추정해 붙인다.
//     추정으로 붙인 상품은 sources.uses를 '추정'으로 남긴다 (usesOf 참고).
//   - 가격·재고는 수집일(2026-12-11) 기준이고 실제 가게 상품이 아니므로 isDemo는 true.
import type { ProductRow } from '../src/types.ts';

export type Raw = Record<string, string>;
export type Fabric = Omit<ProductRow, 'createdAt'>;

export const STORE_IDS = ['S01', 'S02', 'S03', 'S04', 'S05'] as const;
export const PER_STORE = 100;

/** 따옴표·줄바꿈이 든 칸까지 읽는 작은 CSV 읽기 (외부 패키지 없음) */
export function parseCsv(text: string): Raw[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows;
  if (!head) return [];
  return body.filter(r => r.length > 1).map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

const list = (v: string | undefined, sep = ','): string[] => (v ?? '').split(sep).map(x => x.trim()).filter(Boolean);
const leaf = (v: string): string => (v.split('>').pop() ?? '').trim();

// ───────── 한국어로 옮기는 표 ─────────

const FIBER: Record<string, string> = {
  Polyester: '폴리에스터', 'Recycled Polyester': '재생 폴리에스터', Cotton: '면', 'Organic Cotton': '유기농 면',
  Spandex: '스판', Nylon: '나일론', 'Recycled Nylon': '재생 나일론', 'Viscose Rayon': '레이온', Linen: '린넨',
  Silk: '실크', Wool: '울', Lyocell: '리오셀', Acrylic: '아크릴', Metallic: '메탈사', Modal: '모달', Ramie: '라미',
  'Thermoplastic Polyurethane': 'TPU', 'Polyvinyl Chloride': 'PVC', 'Eethylene-vinyl Acetate': 'EVA',
  Polyethylene: '폴리에틸렌', Cashmere: '캐시미어', Triacetate: '트리아세테이트', Bamboo: '대나무', Acetate: '아세테이트',
  'Supima Cotton': '수피마 면', 'Pima Cotton': '피마 면', 'Recycled Cotton': '재생 면', Cupro: '큐프라', Hemp: '삼베',
  Angora: '앙고라', Alpaca: '알파카', 'Suri Alpaca': '알파카', Mohair: '모헤어', Camel: '캐멀 헤어', Raccoon: '라쿤', Jute: '황마',
};
/** 소재 칸에는 큰 갈래 이름을 쓴다 (재생 폴리에스터 → 폴리에스터) */
const MATERIAL_GROUP: Record<string, string> = {
  'Recycled Polyester': '폴리에스터', 'Organic Cotton': '면', 'Recycled Nylon': '나일론', Cashmere: '울',
  'Supima Cotton': '면', 'Pima Cotton': '면', 'Recycled Cotton': '면',
  Angora: '울', Alpaca: '울', 'Suri Alpaca': '울', Mohair: '울', Camel: '울',
};

const TYPE: Record<string, string> = {
  'Plain Weave': '평직', Twill: '트윌', Jacquard: '자카드', 'Single Jersey': '싱글 저지', Lace: '레이스', Dobby: '도비',
  Rib: '립', 'Vegan Leather': '인조가죽', Crepe: '크레이프', 'Jacquard Knit': '자카드 니트', 'Embellished Tulle': '장식 튤',
  Denim: '데님', 'Double Knit': '더블 니트', Organza: '오간자', Satin: '새틴', Ripstop: '립스탑', Flannel: '플란넬',
  Gauze: '거즈', Corduroy: '코듀로이', 'French Terry': '쭈리', Chiffon: '쉬폰', Tweed: '트위드', 'Low Gauge Knit': '로우 게이지 니트',
  Poplin: '포플린', Mesh: '메쉬', Voile: '보일', 'Vegan Suede': '인조 스웨이드', 'Clip Jacquard': '컷 자카드', Sherpa: '뽀글이',
  Crochet: '크로셰', Seersucker: '시어서커', Georgette: '조젯', Charmeuse: '샤무즈 새틴', Oxford: '옥스포드', PVC: 'PVC',
  Eyelet: '아일렛', Pointelle: '포인텔', 'Polar Fleece': '폴라 플리스', Challis: '샬리', 'Loop Terry': '테리', 'Double Weave': '이중직',
  Melton: '멜톤', Taffeta: '타프타', 'Flatback Rib': '플랫백 립', Ponte: '폰테', 'Crepe Knit': '크레이프 니트', Ottoman: '오토만',
  Canvas: '캔버스', Tyvek: '타이벡', 'ITY Jersey': 'ITY 저지', 'Crepe Satin': '크레이프 새틴', Chambray: '샴브레이', Waffle: '와플',
  Interlining: '심지', Fleece: '플리스', Memory: '메모리', Velvet: '벨벳', Velveteen: '벨베틴',
  'Vegan Fur': '인조 퍼', Pique: '피케', Tricot: '트리코트', Scuba: '스쿠바', Velour: '벨루어', 'Quilted Knit': '누빔 니트',
  Rattan: '라탄', Gabardine: '개버딘',
};

const PATTERN: Record<string, string> = {
  Solid: '무지', Stripes: '줄무늬', Floral: '꽃무늬', 'Other Checks': '체크', Plaid: '체크', 'Gingham Check': '깅엄 체크',
  'Glen Check': '글렌 체크', Houndstooth: '하운드투스', Herringbone: '헤링본', Dots: '도트', Geometric: '기하학 무늬',
  'Animal Pattern': '동물 무늬', Diamond: '다이아몬드 무늬', Abstract: '추상 무늬', Conversational: '그림 무늬',
  Miscellaneous: '기타 무늬', Ethnical: '에스닉 무늬', Chevron: '쉐브론', Wave: '물결 무늬', Paisley: '페이즐리',
  Damask: '다마스크', Ombre: '옴브레', Camouflage: '카모플라주', 'Tie Dyed Pattern': '타이다이', Splattered: '물감 무늬',
  Cable: '케이블', Leaf: '잎 무늬', Tropical: '열대 무늬', Argyle: '아가일',
};

const COLOR: Record<string, string> = {
  Beige: '베이지', Brown: '브라운', 'Deep Green': '딥그린', Gray: '그레이', Navy: '네이비', Blue: '블루', 'Pale Blue': '하늘색',
  Ivory: '아이보리', Yellow: '노랑', Black: '블랙', 'Pale Green': '연두', Green: '그린', White: '화이트', Charcoal: '차콜',
  'Pale Pink': '연핑크', Red: '레드', Camel: '카멜', Pink: '핑크', 'Dusty Pink': '더스티 핑크', Turquoise: '청록',
  Lavender: '라벤더', Purple: '퍼플', 'Pale Orange': '살구', Orange: '오렌지', Wine: '와인', Brick: '브릭', Magenta: '마젠타',
  Cyan: '시안', Gold: '골드', Silver: '실버', Transparent: '투명',
};

const WASH: Record<string, string> = {
  'Do not bleach': '표백제 금지', 'Machine wash cold': '찬물 세탁기', Gentle: '약하게',
  'Iron on low heat on reverse side if needed': '필요하면 뒤집어 약한 열로 다림질', 'Wash separately': '단독 세탁',
  'Tumble dry normal low heat': '건조기 약한 열', 'Wash with similar colors': '비슷한 색끼리 세탁', 'Do not iron': '다림질 금지',
  'Hand wash only': '손세탁만', 'Non-chlorine bleach when needed, for whites only': '흰색만 산소계 표백제',
  'Line dry': '줄에 널어 건조', 'Flat dry': '뉘어서 건조', 'Turn inside out before washing': '뒤집어 세탁',
  'Do not wring': '비틀어 짜지 않기', 'Do not rub': '문지르지 않기', 'Do not tumble dry': '건조기 금지',
  'Dry clean only': '드라이클리닝만', 'Do not wash': '물세탁 금지', 'Spot clean only': '얼룩만 닦기',
  'Do not dry clean': '드라이클리닝 금지',
};

/** 가공·기능·해시태그 → 태그. 표에 없는 말은 버린다 */
const TAG: Record<string, string> = {
  Enzyme: '바이오 워싱', 'Brushed (front)': '기모', 'Brushed (back)': '기모', 'Brushed (doubled-sided)': '양면 기모',
  'PU Coated (front)': 'PU 코팅', 'PU Coated (back)': 'PU 코팅', Washer: '워싱', Embroidery: '자수', Foil: '포일',
  Sequin: '스팽글', Milled: '밀링', Pleated: '플리츠', Embossed: '엠보', 'Water Repellent': '발수', Bonded: '본딩',
  Cire: '씨레', Perforated: '타공', Crushed: '구김 가공', Burnout: '번아웃', Laminated: '라미네이팅', Glitter: '글리터',
  Flocking: '플로킹', 'Quick Dry': '속건', 'Anti-Static': '정전기 방지', 'Water Repellent (Life)': '생활 발수',
  'UV Protection': '자외선 차단', Windproof: '방풍', 'Cool Touch': '냉감', 'Water Resistant': '생활 방수',
  '4 Way Stretch': '사방 스판', Openwork: '비침 무늬', Kids: '키즈', Glossy: '광택', Vintage: '빈티지', Reversible: '양면',
  Christmas: '크리스마스', 'Double Gauze': '이중거즈', Hanbok: '한복', Muslin: '모슬린',
  Quilted: '누빔', Mercerized: '실켓', Wicking: '흡습속건', Waxed: '왁스 코팅', 'Sand Wash': '샌드 워싱', Reflective: '반사',
  Breathable: '통기성', 'Anti-Microbial': '항균', 'Thermal Resistance': '보온', 'Stain Resistant': '오염 방지', Downproof: '다운프루프',
  Minky: '밍키', Outdoor: '아웃도어',
};

const BAG_TYPES = ['Vegan Leather', 'Vegan Suede', 'PVC', 'Tyvek', 'Canvas'];
const WASH_MAX = 100; // 상인 화면이 받는 글자 수(routes/products.ts)와 같게

// ───────── 칸 하나씩 바꾸기 ─────────

/** "Polyester 95%, Spandex 5%" → [['Polyester', 95], ['Spandex', 5]] (많이 든 순서) */
export function fibersOf(text: string): [string, number][] {
  const out = new Map<string, number>();
  for (const part of list(text)) {
    const m = part.match(/^(.*?)\s+(\d+(?:\.\d+)?)%$/);
    if (m) out.set(m[1]!.trim(), (out.get(m[1]!.trim()) ?? 0) + Number(m[2]));
  }
  return [...out].sort((a, b) => b[1] - a[1]);
}

const fiberKo = (name: string): string => FIBER[name] ?? name;

export function colorKo(name: string): string {
  return list(name, '/').map(c => COLOR[c] ?? c).join('·');
}

export function thicknessOf(gsm: number): ProductRow['thickness'] {
  return gsm < 130 ? '얇음' : gsm <= 250 ? '보통' : '두꺼움';
}

/** 1야드 값(원) → 1마(90cm) 값, 100원 단위 */
export function pricePerMaOf(krwPerYard: number): number {
  return Math.max(100, Math.round((krwPerYard * 90) / 91.44 / 100) * 100);
}

export function washKo(text: string): string | undefined {
  const out: string[] = [];
  for (const phrase of list(text, '/')) {
    const parts = WASH[phrase] ? [phrase] : list(phrase);
    for (const p of parts) {
      const ko = WASH[p];
      if (ko && !out.includes(ko)) out.push(ko);
    }
  }
  let s = '';
  for (const ko of out) {
    const next = s ? `${s} · ${ko}` : ko;
    if (next.length > WASH_MAX) break;
    s = next;
  }
  return s || undefined;
}

const USE_ORDER = ['아기 옷', '옷', '소품', '가방', '커튼', '침구'];

/**
 * 용도. 원본에 적힌 것(추천용도 → 옷, 해시태그 Kids → 아기 옷, Curtain → 커튼)에 더해,
 * 원단 성격(소재·종류·무게)으로 어울리는 용도를 추정해 붙인다 (2026-12-15 사용자 결정).
 * 원본 추천용도는 전부 옷 종류라, 추정하지 않으면 커튼·침구·가방 견적에서 추천할 원단이 없다.
 * guessed가 true면 추정으로 붙인 용도가 있다는 뜻이고, 상품의 sources.uses에 '추정'으로 남긴다.
 */
export function usesOf(r: Raw, fibers: [string, number][], gsm: number): { uses: string[]; guessed: boolean } {
  const type = leaf(r['원단종류'] ?? '');
  const tags = list(r['해시태그']);
  const is = (names: string[]) => names.includes(type);
  const cotton = pct(fibers, COTTONS) >= 0.9;
  const linen = pct(fibers, LINENS) >= 0.5;
  const poly = pct(fibers, ['Polyester', 'Recycled Polyester']) >= 0.8;

  const stated = new Set<string>();
  if (list(r['추천용도']).length) stated.add('옷');
  if (tags.includes('Kids')) stated.add('아기 옷');
  if (tags.includes('Curtain')) stated.add('커튼');

  const guess = new Set<string>();
  // 아기 옷: 두껍지 않은 면, 살에 닿아도 부드러운 종류
  if ((cotton && gsm <= 200 && is(['Gauze', 'Single Jersey', 'Poplin', 'Plain Weave', 'Pique', 'Seersucker', 'Rib', 'Double Knit', 'French Terry', 'Waffle']))
    || tags.some(t => ['Double Gauze', 'Muslin', 'Minky'].includes(t))) guess.add('아기 옷');
  // 침구: 면·린넨 평직류, 플란넬, 담요로 쓰는 플리스·뽀글이, 누빔
  if ((cotton && gsm <= 250 && is(['Plain Weave', 'Poplin', 'Gauze', 'Seersucker', 'Twill', 'Satin', 'Flannel', 'Chambray', 'Dobby', 'Waffle']))
    || (linen && is(['Plain Weave', 'Twill', 'Dobby', 'Gauze', 'Chambray']))
    || is(['Fleece', 'Polar Fleece', 'Sherpa', 'Quilted Knit']) || (r['가공/후가공'] ?? '').includes('Quilted') || tags.includes('Minky')) guess.add('침구');
  // 커튼: 비치는 폴리에스터(속커튼)·레이스·자카드, 두꺼운 폴리에스터(암막 대용), 린넨 평직류
  if ((poly && (is(['Chiffon', 'Organza', 'Voile', 'Georgette', 'Lace', 'Jacquard', 'Clip Jacquard']) || (gsm > 250 && is(['Double Weave', 'Plain Weave', 'Dobby']))))
    || (linen && is(['Plain Weave', 'Voile', 'Gauze', 'Dobby', 'Jacquard', 'Chambray']))
    || (cotton && is(['Voile', 'Eyelet']))) guess.add('커튼');
  // 가방: 인조가죽·PVC·캔버스, 두꺼운 옥스포드·데님·트윌
  if (is(BAG_TYPES) || (gsm > 250 && is(['Oxford', 'Denim', 'Twill', 'Ottoman', 'Gabardine', 'Ripstop']))) guess.add('가방');
  // 소품: 가방감, 면·린넨 평직류, 코듀로이·누빔
  if (guess.has('가방') || is(['Interlining', 'Corduroy', 'Velveteen', 'Quilted Knit'])
    || (cotton && is(['Plain Weave', 'Poplin', 'Dobby', 'Seersucker', 'Oxford', 'Chambray', 'Twill', 'Eyelet', 'Gauze']))
    || (linen && is(['Plain Weave', 'Oxford', 'Twill', 'Dobby', 'Chambray']))) guess.add('소품');
  if (!stated.size && !guess.size) guess.add('옷');

  return {
    uses: USE_ORDER.filter(u => stated.has(u) || guess.has(u)),
    guessed: [...guess].some(u => !stated.has(u)),
  };
}

function stretchOf(r: Raw, fibers: [string, number][]): string | undefined {
  if (list(r['기능']).includes('4 Way Stretch')) return '많이';
  if (r['신축성'] === 'stretchable') return '조금';
  if (r['신축성'] === 'non_stretchable') return '없음';
  return fibers.some(([f]) => f === 'Spandex') ? '조금' : undefined;
}

function nameOf(r: Raw, fibers: [string, number][], pattern: string, color: string): string {
  const [main] = fibers;
  const rest = fibers.slice(1).filter(([f]) => f !== 'Spandex');
  const type = leaf(r['원단종류'] ?? '');
  const fiber = main ? fiberKo(MATERIAL_GROUP[main[0]] ?? main[0]) : '';
  const typeKo = TYPE[type] ?? type;
  // 같은 가게에 같은 이름이 여러 개 생기지 않게 색을 앞에 붙인다
  const parts = [
    color === '기타' ? '' : color,
    pattern === '무지' || pattern === '기타 무늬' ? '' : pattern,
    fiber,
    rest.length ? '혼방' : '',
    fibers.some(([f]) => f === 'Spandex') ? '스판' : '',
    typeKo === fiber ? '' : typeKo,
  ];
  return parts.filter(Boolean).join(' ');
}

/** 원단 한 줄 → 상품 한 줄 (가게는 아직 정하지 않는다). firstColor는 원단_컬러.csv의 첫 실제 색 이름 */
export function toProduct(r: Raw, firstColor: string | undefined): Omit<Fabric, 'storeId' | 'thumbPath'> {
  const id = r['원단코드'] ?? '';
  const fibers = fibersOf(r['섬유구성'] ?? '');
  const main = fibers[0]?.[0] ?? '';
  const pattern = PATTERN[r['패턴'] ?? ''] ?? r['패턴'] ?? '';
  const gsm = Number(r['중량(gsm)']);
  const sample = Number(r['샘플가(KRW/yd)']);
  const hasSample = sample > 0;
  const colorCount = Number(r['컬러 수']) || 0;
  const tags = [...new Set([...list(r['가공/후가공']).map(leaf), ...list(r['기능']), ...list(r['해시태그'])]
    .map(t => TAG[t]).filter((t): t is string => !!t))].slice(0, 10);
  const mm = r['두께(mm)'];
  const intro = [colorCount > 1 ? `색상 ${colorCount}가지` : '', `중량 ${gsm}g/㎡`, mm ? `두께 ${mm}mm` : '']
    .filter(Boolean).join(' · ');
  const wash = washKo(r['세탁 및 취급'] ?? '');
  const stretch = stretchOf(r, fibers);
  const yarn = (r['원사브랜드'] ?? '').trim();
  const color = colorKo(firstColor || '') || '기타';
  const uses = usesOf(r, fibers, gsm);
  return {
    id,
    name: nameOf(r, fibers, pattern, color),
    widthCm: Math.round(Number(r['폭(inch)']) * 2.54),
    sellUnitMa: 1,
    minMa: Number(hasSample ? r['샘플 최소주문(yd)'] : r['벌크 최소주문(yd)']) || 1,
    pricePerMa: pricePerMaOf(hasSample ? sample : Number(r['최저가(KRW/yd)'])),
    material: fiberKo(MATERIAL_GROUP[main] ?? main),
    thickness: thicknessOf(gsm),
    color,
    uses: uses.uses,
    pattern,
    ...(stretch ? { stretch } : {}),
    blend: fibers.map(([f, n]) => `${fiberKo(f)} ${n}%`).join(', '),
    ...(wash ? { wash } : {}),
    ...(yarn ? { yarn } : {}),
    intro,
    ...(tags.length ? { tags } : {}),
    ...(uses.guessed ? { sources: { uses: '추정' } } : {}),
    inStock: true,
    status: 'visible',
    isDemo: true,
  };
}

// ───────── 가게 5곳에 100개씩 나누기 ─────────

const pct = (fibers: [string, number][], names: string[]): number =>
  fibers.reduce((n, [f, v]) => (names.includes(f) ? n + v : n), 0) / 100;

/** 가게 소개에 얼마나 어울리는지 점수 (클수록 어울림) */
export function storeScores(r: Raw): Record<(typeof STORE_IDS)[number], number> {
  const fibers = fibersOf(r['섬유구성'] ?? '');
  const [top = '', , kind = ''] = (r['원단종류'] ?? '').split('>').map(x => x.trim());
  const type = leaf(r['원단종류'] ?? '');
  const gsm = Number(r['중량(gsm)']);
  const finish = r['가공/후가공'] ?? '';
  const cotton = pct(fibers, ['Cotton', 'Organic Cotton']);
  const is = (names: string[]) => (names.includes(type) || names.includes(kind) ? 1 : 0);
  const laceKnit = (r['원단종류'] ?? '').includes('Lace Knit');
  return {
    // 한올상회: 아기 옷·생활 소품용 면
    S01: cotton * 4 + is(['Plain Weave', 'Poplin', 'Gauze', 'Single Jersey']) + (list(r['해시태그']).includes('Kids') ? 3 : 0),
    // 모시결: 린넨·커튼지
    S02: pct(fibers, ['Linen', 'Ramie']) * 8 + pct(fibers, ['Viscose Rayon', 'Lyocell', 'Modal', 'Bamboo']) * 3 + cotton * 2
      + is(['Seersucker', 'Chambray', 'Challis', 'Voile']) * 2,
    // 새벽직물: 가방·파우치용 두꺼운 원단
    S03: (gsm > 250 ? 3 : gsm >= 180 ? 1.5 : 0) + (top === 'Animal Alternatives' || top === 'Non-Woven' ? 5 : 0)
      + is(['Denim', 'Canvas', 'Oxford', 'Twill', 'Ripstop', 'Corduroy', 'Ottoman']) * 3 + pct(fibers, ['Nylon', 'Recycled Nylon']) * 1.5,
    // 달빛커튼원단: 암막·쉬폰 커튼지 (폴리에스터)
    S04: pct(fibers, ['Polyester', 'Recycled Polyester']) * 2.5 + (laceKnit ? 4 : 0)
      + is(['Chiffon', 'Organza', 'Voile', 'Georgette', 'Satin', 'Charmeuse', 'Crepe Satin', 'Jacquard', 'Clip Jacquard', 'Taffeta', 'Crepe']) * 3,
    // 포근원단: 니트·기모·겨울 원단
    S05: (top === 'Knit' && !laceKnit ? 4 : 0) + pct(fibers, ['Wool', 'Cashmere', 'Acrylic']) * 5 + (finish.includes('Brushed') ? 3 : 0)
      + is(['Flannel', 'Tweed', 'Melton', 'Velvet', 'Velveteen', 'Corduroy']) * 3,
  };
}

/** 어울리는 짝부터 채우되 가게마다 perStore개를 넘기지 않는다. 같은 입력이면 늘 같은 결과 */
export function assignStores(rows: Raw[], perStore = PER_STORE): Map<string, string> {
  const pairs = rows.flatMap(r => {
    const s = storeScores(r);
    return STORE_IDS.map(store => ({ id: r['원단코드'] ?? '', store, score: s[store] }));
  });
  pairs.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id) || a.store.localeCompare(b.store));
  const out = new Map<string, string>();
  const count = new Map<string, number>();
  for (const p of pairs) {
    if (out.has(p.id) || (count.get(p.store) ?? 0) >= perStore) continue;
    out.set(p.id, p.store);
    count.set(p.store, (count.get(p.store) ?? 0) + 1);
  }
  return out;
}

// ───────── 전체 원본(2만 3천여 개)에서 가게 성격에 맞는 원단만 100개씩 고르기 ─────────
// 2026-12-15 사용자 결정: 500개는 그대로 두되, 무작위가 아니라 가게 5곳의 성격에 맞춰 종류별 개수를 맞춘다.

const typeIn = (r: Raw, names: string[]): boolean => names.includes(leaf(r['원단종류'] ?? ''));
const topOf = (r: Raw): string => (r['원단종류'] ?? '').split('>')[0]!.trim();
const COTTONS = ['Cotton', 'Organic Cotton', 'Supima Cotton', 'Pima Cotton', 'Recycled Cotton'];
const LINENS = ['Linen', 'Ramie', 'Hemp'];
const WOOLS = ['Wool', 'Cashmere', 'Acrylic', 'Angora', 'Alpaca', 'Suri Alpaca', 'Mohair', 'Camel'];

/** 가게마다 '이 가게에 어울리는 원단인가'. 위에서부터 보고 먼저 맞는 가게로 간다 */
const THEMES: { store: (typeof STORE_IDS)[number]; fits: (r: Raw, f: [string, number][], gsm: number) => boolean }[] = [
  // 모시결: 린넨 (린넨·라미·삼베가 절반 이상)
  { store: 'S02', fits: (_r, f) => pct(f, LINENS) >= 0.5 },
  // 새벽직물: 가방·파우치용 두꺼운 원단 (인조가죽·PVC·타이벡, 두꺼운 캔버스·옥스포드·데님·트윌)
  { store: 'S03', fits: (r, _f, gsm) => typeIn(r, ['Vegan Leather', 'Vegan Suede', 'PVC', 'Tyvek'])
      || (gsm > 250 && typeIn(r, ['Canvas', 'Oxford', 'Denim', 'Twill', 'Ottoman', 'Gabardine', 'Ripstop'])) },
  // 포근원단: 니트·기모·겨울 원단
  { store: 'S05', fits: (r, f) => ((pct(f, WOOLS) >= 0.3 || (r['가공/후가공'] ?? '').includes('Brushed'))
        && typeIn(r, ['Plain Weave', 'Twill', 'Dobby', 'Oxford', 'Herringbone', 'Single Jersey', 'Jacquard', 'Double Weave']))
      || typeIn(r, ['Flannel', 'Tweed', 'Melton', 'Velvet', 'Velveteen', 'Velour', 'Corduroy', 'Sherpa', 'Fleece', 'Polar Fleece', 'Vegan Fur',
        'Rib', 'Double Knit', 'French Terry', 'Low Gauge Knit', 'Jacquard Knit', 'Waffle', 'Ponte', 'Quilted Knit', 'Loop Terry', 'Flatback Rib']) },
  // 달빛커튼원단: 폴리에스터 커튼지 (비치는 얇은 원단·레이스·자카드, 암막 대신 쓸 두꺼운 평직·이중직)
  { store: 'S04', fits: (r, f, gsm) => pct(f, ['Polyester', 'Recycled Polyester']) >= 0.8
      && (typeIn(r, ['Chiffon', 'Organza', 'Voile', 'Georgette', 'Lace', 'Jacquard', 'Clip Jacquard'])
        || (gsm > 250 && typeIn(r, ['Double Weave', 'Plain Weave', 'Dobby']))) },
  // 한올상회: 아기 옷·생활 소품용 면 (면 90% 이상, 두껍지 않은 것)
  { store: 'S01', fits: (r, f, gsm) => pct(f, COTTONS) >= 0.9 && gsm <= 250
      && typeIn(r, ['Plain Weave', 'Poplin', 'Gauze', 'Single Jersey', 'Dobby', 'Seersucker', 'Oxford', 'Chambray', 'Voile', 'Twill', 'Eyelet', 'Pique']) },
];

/** 같은 입력이면 늘 같은 순서가 나오게 하는 섞기 값 */
function mix(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** 갈래마다 한 개씩 돌아가며 뽑는 순서로 세운다. 갈래는 keys 순서대로 여러 겹 */
export function takeTurns<T>(items: T[], keys: ((t: T) => string)[]): T[] {
  const [key, ...rest] = keys;
  if (!key) return items;
  const groups = new Map<string, T[]>();
  for (const t of items) {
    const k = key(t);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(t);
  }
  const lanes = [...groups].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])).map(([, g]) => takeTurns(g, rest));
  const out: T[] = [];
  for (let i = 0; out.length < items.length; i++) for (const lane of lanes) if (lane[i] !== undefined) out.push(lane[i]!);
  return out;
}

/**
 * 가게 성격에 맞는 원단을 가게마다 perStore개 고른다.
 * 한 가게 안에서는 원단 종류 → 두께 → 무지/무늬 → 색이 한쪽으로 쏠리지 않게 돌아가며 뽑는다.
 * 샘플가가 없는 원단(벌크로만 팔아 최소 주문이 수십~수백 마)은 뺀다.
 */
export function pickStores(rows: Raw[], firstColor: Map<string, string>, perStore = PER_STORE): Map<string, string> {
  const out = new Map<string, string>();
  const pools = new Map<string, Raw[]>(STORE_IDS.map(s => [s, []]));
  for (const r of rows) {
    const id = r['원단코드'] ?? '';
    if (!(Number(r['샘플가(KRW/yd)']) > 0) || !firstColor.has(id)) continue;
    const fibers = fibersOf(r['섬유구성'] ?? '');
    const gsm = Number(r['중량(gsm)']);
    const theme = THEMES.find(t => t.fits(r, fibers, gsm));
    if (theme) pools.get(theme.store)!.push(r);
  }
  for (const store of STORE_IDS) {
    const pool = pools.get(store)!.sort((a, b) => mix(a['원단코드'] ?? '') - mix(b['원단코드'] ?? ''));
    if (pool.length < perStore) throw new Error(`${store}: 어울리는 원단이 ${pool.length}개뿐이에요 (${perStore}개가 필요해요)`);
    const ordered = takeTurns(pool, [
      r => leaf(r['원단종류'] ?? ''),
      r => thicknessOf(Number(r['중량(gsm)'])),
      r => (r['패턴'] === 'Solid' ? '무지' : '무늬'),
      r => firstColor.get(r['원단코드'] ?? '') ?? '',
    ]);
    // 원본에 커튼으로 표시된 몇 안 되는 원단은 먼저 넣는다
    const first = ordered.filter(r => list(r['해시태그']).includes('Curtain'));
    const chosen = [...first, ...ordered.filter(r => !first.includes(r))].slice(0, perStore);
    for (const r of chosen) out.set(r['원단코드'] ?? '', store);
  }
  return out;
}

/** 원단 목록 + 컬러 목록 → 가게까지 정해진 상품 줄. 목록이 500개보다 많으면 가게 성격에 맞춰 500개를 고른다 */
export function convert(listRows: Raw[], colorRows: Raw[]): Fabric[] {
  const firstColor = new Map<string, string>();
  for (const c of colorRows) {
    const id = c['원단코드'] ?? '';
    if (c['상품유형'] === 'actual_color' && c['컬러명'] && !firstColor.has(id)) firstColor.set(id, c['컬러명']);
  }
  const all = listRows;
  const stores = all.length > STORE_IDS.length * PER_STORE ? pickStores(all, firstColor) : assignStores(all);
  listRows = all.filter(r => stores.has(r['원단코드'] ?? ''));
  return listRows.map(r => {
    const p = toProduct(r, firstColor.get(r['원단코드'] ?? ''));
    const storeId = stores.get(p.id);
    if (!storeId) throw new Error(`${p.id}: 가게를 정하지 못했어요 (원단이 ${STORE_IDS.length * PER_STORE}개보다 많아요)`);
    return { ...p, storeId, thumbPath: `${storeId}/${p.id}.jpg` };
  });
}
