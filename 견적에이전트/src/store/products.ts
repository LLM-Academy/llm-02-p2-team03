import type { Product, Thickness } from '../types.ts';

export interface FabricConditions { use?: string; materials?: string[]; thickness?: Thickness[]; colors?: string[] }
export interface FabricMatch {
  product: Product;
  matched: string[];   // 순서: 용도, 소재, 두께, 색
  differs: string[];   // 같은 순서. 그 상품의 실제 값을 적는다
}

// 임시 목록. ① 상품 등록과 같은 목록으로 맞춰야 한다 (기획 9.2, 13장)
export const USES: string[] = ['아기 옷', '옷', '소품', '가방', '커튼', '침구'];
export const MATERIALS: string[] = ['면', '린넨', '폴리', '울', '가죽'];
export const MAX_RECOMMEND = 3;

export type ProductStore = ReturnType<typeof createProductStore>;

export function createProductStore(products: Product[]) {
  const byId = new Map(products.map(p => [p.id, p]));
  const unique = (values: string[]) => [...new Set(values)];

  function find(cond: FabricConditions): FabricMatch[] {
    const hasMaterials = cond.materials !== undefined && cond.materials.length > 0;
    let candidates: Product[];
    if (cond.use) candidates = products.filter(p => p.uses.includes(cond.use!));
    else if (hasMaterials) candidates = products.filter(p => cond.materials!.includes(p.material));
    else return [];

    const matches = candidates.map(product => {
      const matched: string[] = [];
      const differs: string[] = [];
      if (cond.use) matched.push(`용도: ${cond.use}`);
      const check = (wanted: string[] | undefined, value: string, label: string, particle: string) => {
        if (!wanted || wanted.length === 0) return;
        if (wanted.includes(value)) matched.push(`${label}: ${value}`);
        else differs.push(`${label}${particle} 달라요: ${value}`);
      };
      check(cond.materials, product.material, '소재', '가');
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
    registeredColors: (): string[] => unique(products.map(p => p.color)),
    all: (): Product[] => [...products],
  };
}
