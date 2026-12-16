// 상품 등록 에이전트(api/analyze.mjs)의 '말로 등록' 문제. 사진 없이 사장님 말만 보낸다.
// 정답이 하나로 정해지는 칸만 채점한다. 이름·소개·태그처럼 여러 답이 맞을 수 있는 칸과 사진으로 추정하는 칸은 보지 않는다.
type Want = unknown | ((v: any) => boolean);
export interface ListingCase {
  id: number;
  mode: 'product' | 'shop';
  said: string;
  want: Record<string, Want>;   // 이 값이어야 하는 칸
  blank: string[];              // 말하지 않았으니 비어 있어야 하는 칸 (지어내면 틀림)
}

const compact = (v: unknown) => String(v ?? '').replace(/\s+/g, '');
const includes = (...words: string[]) => Object.assign((v: unknown) => words.every(w => compact(v).includes(w)), { label: words.join(', ') });
const list = (...items: string[]) => Object.assign((v: unknown) => Array.isArray(v) && JSON.stringify([...v].sort()) === JSON.stringify([...items].sort()), { label: items.join(', ') });

// zone은 '4지구'만 와도 맞다. 화면(seller/index.html의 shopClean)이 '4지구 (베네시움)'으로 바꿔 준다
export const LISTING_CASES: ListingCase[] = [
  { id: 1, mode: 'product', said: '이십수 면이고요, 폭은 백오십, 마당 만 오천 원이에요. 한 마씩 팔아요.',
    want: { material: includes('면'), yarn: includes('20수'), widthCm: 150, pricePerMa: 15000, sellUnitMa: 1 }, blank: ['blend', 'fireproof', 'wash'] },
  { id: 2, mode: 'product', said: '린넨 원단이고 폭은 백사십이요. 물빨래 하셔도 돼요.',
    want: { material: includes('린넨'), widthCm: 140, wash: '물세탁' }, blank: ['pricePerMa', 'sellUnitMa', 'blend', 'fireproof', 'yarn'] },
  { id: 3, mode: 'product', said: '면 육십에 폴리 사십 섞인 거예요. 반 마씩도 끊어 드려요. 마당 팔천오백 원.',
    want: { blend: includes('면60', '폴리', '40'), sellUnitMa: 0.5, pricePerMa: 8500 }, blank: ['widthCm', 'yarn', 'wash', 'fireproof'] },
  { id: 4, mode: 'product', said: '암막 커튼지인데 방염 처리돼 있어요. 폭은 이백팔십, 마당 이만 이천 원이에요.',
    want: { fireproof: true, widthCm: 280, pricePerMa: 22000 }, blank: ['blend', 'yarn', 'wash'] },   // '마당 얼마'를 1마 단위로 읽을 수도 있어 sellUnitMa는 채점하지 않는다
  { id: 5, mode: 'product', said: '이거 레이온인데요, 꼭 드라이 맡기셔야 돼요. 방염은 안 돼 있어요. 롤로만 팔아요.',
    want: { material: includes('레이온'), wash: '드라이', fireproof: false, sellUnitMa: 'roll' }, blank: ['widthCm', 'pricePerMa', 'yarn'] },
  { id: 6, mode: 'product', said: '이거 예쁜 원단이에요. 요즘 아주 잘 나가요.',
    want: {}, blank: ['widthCm', 'pricePerMa', 'sellUnitMa', 'blend', 'fireproof', 'wash', 'yarn'] },
  { id: 7, mode: 'product', said: '삼십수 면인데 폭이 백십, 아니 백오십이에요. 한 마에 만 이천 원 받아요.',
    want: { material: includes('면'), yarn: includes('30수'), widthCm: 150, pricePerMa: 12000 }, blank: ['blend', 'fireproof', 'wash'] },
  { id: 8, mode: 'shop', said: '포근원단이고요, 이지구 일층 이십삼호예요. 아침 아홉 시부터 저녁 여섯 시까지 하고 일요일은 쉬어요. 전화는 공오삼에 일이삼에 사오육칠이요.',
    want: { name: includes('포근원단'), zone: '2지구', floor: '1', ho: '23', open: '09:00', close: '18:00', days: list('일'), tel: '053-123-4567' }, blank: ['ways'] },
  { id: 9, mode: 'shop', said: '저희 달빛커튼은 커튼 전문이에요. 댁에 가서 재 드리고 택배도 보내 드려요.',
    want: { name: includes('달빛커튼'), items: list('커튼'), ways: list('택배 발송', '방문 실측 (커튼)') }, blank: ['zone', 'floor', 'ho', 'open', 'close', 'days', 'tel'] },
  { id: 10, mode: 'shop', said: '사지구에서 침구랑 커튼 해요. 열 시에 열고 일곱 시에 닫아요. 매달 첫째 셋째 일요일은 쉽니다.',
    want: { zone: includes('4지구'), items: list('침구', '커튼'), open: '10:00', close: '19:00', closedEtc: includes('일요일') }, blank: ['name', 'floor', 'ho', 'days', 'tel'] },
];

const isBlank = (v: unknown) => v === null || v === undefined || v === '' || v === '모름' || (Array.isArray(v) && v.length === 0);
const show = (v: unknown) => isBlank(v) ? '빈칸' : JSON.stringify(v);

/** 맞으면 null, 틀리면 틀린 칸을 모두 적는다. answer는 AI가 준 JSON */
export function checkListing(c: ListingCase, answer: any): string | null {
  const v = (c.mode === 'product' ? answer?.v : answer) ?? {};
  const wrong: string[] = [];
  for (const [k, want] of Object.entries(c.want)) {
    // 숫자와 글자("150"과 150)는 같은 값으로 본다
    const ok = typeof want === 'function' ? want(v[k]) : compact(v[k]) === compact(want) && !isBlank(v[k]);
    if (!ok) wrong.push(`${k}: ${typeof want === 'function' ? (want as any).label : JSON.stringify(want)} → ${show(v[k])}`);
  }
  for (const k of c.blank) if (!isBlank(v[k])) wrong.push(`${k}: 말하지 않았는데 ${show(v[k])}`);
  return wrong.length ? wrong.join(' / ') : null;
}
