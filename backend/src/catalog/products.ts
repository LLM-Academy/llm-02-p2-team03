import type { Product, Thickness } from '../types.ts';

export interface FabricConditions { item?: string; use?: string; materials?: string[]; thickness?: Thickness[]; colors?: string[] }
export interface FabricMatch {
  product: Product;
  matched: string[];   // 순서: 용도, 소재, 두께, 색
  differs: string[];   // 같은 순서. 그 상품의 실제 값을 적는다
}

// 임시 목록. ① 상품 등록과 같은 목록으로 맞춰야 한다 (기획 9.2, 13장)
export const USES: string[] = ['아기 옷', '옷', '소품', '가방', '커튼', '침구'];
/** 손님이 찾을 만한 소재 이름. 상품에 적힌 이름(products.material)과 같은 말로 쓴다. 안내 글에는 실제로 등록된 소재(registeredMaterials)를 먼저 쓴다 */
export const MATERIALS: string[] = ['면', '린넨', '폴리에스터', '울', '나일론', '레이온', '리오셀', '라미', '아크릴', '실크', '가죽'];
/** 같은 소재를 부르는 다른 이름 → 상품에 적힌 이름 (2026-12-15 점검: '폴리'로 찾으면 '폴리에스터' 180개가 안 나왔다) */
const SAME_MATERIAL: Record<string, string[]> = {
  '폴리': ['폴리에스터'], '폴리에스테르': ['폴리에스터'], '리넨': ['린넨'], '마': ['린넨', '라미'], '모시': ['라미'], '순면': ['면'], '코튼': ['면'],
  '모': ['울'], '양모': ['울'], '인견': ['레이온'], '비스코스': ['레이온'], '텐셀': ['리오셀'], '비닐': ['PVC', 'TPU', 'EVA'], '인조가죽': ['가죽'], '레더': ['가죽'],
};
export const sameMaterials = (words: string[]): string[] =>
  [...new Set(words.map(w => w.trim()).flatMap(w => SAME_MATERIAL[w] ?? [w]))];
/** 손님이 쓴 글에 이 소재를 직접 말했는지. '면'처럼 한 글자는 "하면" 같은 말과 헷갈리지 않게 낱말로만 본다 */
export function saidMaterial(text: string, material: string): boolean {
  const words = [material, ...Object.keys(SAME_MATERIAL).filter(w => SAME_MATERIAL[w]!.includes(material))];
  return words.some(w => w.length > 1 ? text.includes(w)
    : new RegExp(`(^|[^가-힣])${w}(으로|로|이|은|을|도|만|소재|원단|천|[^가-힣]|$)`).test(text));
}
export const MAX_RECOMMEND = 3;

const cottonLinen = (p: Product): boolean => p.uses.includes('소품') && (p.material === '면' || p.material === '린넨');
/**
 * 용도 칸만으로는 엉뚱한 원단이 나오는 제품의 기준 (2026-12-17 사용자: 담요에 샴브레이·포플린이 나왔다).
 * 견적 창이 먼저 추천할 때(웹사이트/quote/customer.js 의 MAKE)와 같은 기준이다. why는 추천 카드와 AI의 추천 이유에 쓴다.
 */
export const ITEM_FABRICS: Record<string, { use: string; why: string; fits: (p: Product) => boolean }> = {
  '식탁보': { use: '소품', why: '식탁보에 어울리는 보통 두께의 면·린넨', fits: p => cottonLinen(p) && p.thickness === '보통' },
  '손수건': { use: '소품', why: '손수건에 어울리는 얇은 면·린넨', fits: p => cottonLinen(p) && p.thickness === '얇음' },
  '무릎담요': { use: '침구', why: '담요에 어울리는 포근한 원단', fits: p => /플리스|뽀글이|누빔|플란넬|극세사/.test(p.name) },
};

export type ProductStore = ReturnType<typeof createProductStore>;

export function createProductStore(products: Product[]) {
  const byId = new Map(products.map(p => [p.id, p]));
  const unique = (values: string[]) => [...new Set(values)];

  function find(cond: FabricConditions): FabricMatch[] {
    const materials = cond.materials && sameMaterials(cond.materials);
    const hasMaterials = materials !== undefined && materials.length > 0;
    // 인조가죽은 소재 칸에 바탕 섬유(폴리에스터·레이온)가 적혀 있고 이름에만 '가죽'이 있다
    const materialOf = (p: Product): string => (materials?.includes('가죽') && p.name.includes('가죽') ? '가죽' : p.material);
    const kind = cond.item ? ITEM_FABRICS[cond.item] : undefined;
    const fitted = kind ? products.filter(p => kind.fits(p)
      && (!hasMaterials || materials!.includes(materialOf(p)))
      && (!cond.thickness?.length || cond.thickness.includes(p.thickness))) : [];
    let candidates: Product[];
    // 제품 기준에 맞는 원단이 있으면 그 안에서, 없으면(예: 린넨 담요) 손님이 말한 소재·두께를 따라 용도로 찾는다
    if (fitted.length > 0) candidates = fitted;
    else if (cond.use) candidates = products.filter(p => p.uses.includes(cond.use!));
    else if (hasMaterials) candidates = products.filter(p => materials!.includes(materialOf(p)));
    else return [];

    const matches = candidates.map(product => {
      const matched: string[] = [];
      const differs: string[] = [];
      if (fitted.length > 0) matched.push(kind!.why);
      else if (cond.use) matched.push(`용도: ${cond.use}`);
      const check = (wanted: string[] | undefined, value: string, label: string, particle: string) => {
        if (!wanted || wanted.length === 0) return;
        if (wanted.includes(value)) matched.push(`${label}: ${value}`);
        else differs.push(`${label}${particle} 달라요: ${value}`);
      };
      check(materials, materialOf(product), '소재', '가');
      check(cond.thickness, product.thickness, '두께', '가');
      check(cond.colors, product.color, '색', '이');
      return { product, matched, differs };
    });

    // 다른 점이 적은 순서. 동점이면 색이 맞는 원단이 위다: 색은 고객이 직접 말했을 때만 들어오는 조건이라
    // AI가 고른 소재·두께보다 앞선다. 그래도 같으면 상품 파일 순서(안정 정렬).
    const colorMiss = (m: FabricMatch) => (cond.colors?.length && !cond.colors.includes(m.product.color) ? 1 : 0);
    return matches
      .sort((a, b) => a.differs.length - b.differs.length || colorMiss(a) - colorMiss(b))
      .slice(0, MAX_RECOMMEND);
  }

  return {
    get: (id: string): Product | undefined => byId.get(id),
    find,
    registeredUses: (): string[] => unique(products.flatMap(p => p.uses)),
    /** 등록된 소재. 상품이 많은 순서 */
    registeredMaterials: (): string[] => {
      const n = new Map<string, number>();
      for (const p of products) n.set(p.material, (n.get(p.material) ?? 0) + 1);
      return [...n].sort((a, b) => b[1] - a[1]).map(([m]) => m);
    },
    registeredColors: (): string[] => unique(products.map(p => p.color)),
    all: (): Product[] => [...products],
  };
}
