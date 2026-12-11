export type Thickness = '얇음' | '보통' | '두꺼움';

export interface Product {
  id: string; storeId: string; name: string;
  widthCm: number; sellUnitMa: number; minMa: number; pricePerMa: number;
  material: string; thickness: Thickness; color: string; uses: string[];
}

export type Inputs =
  | { type: 'clothes'; item: string; size: number; count: number }
  | { type: 'flat'; item: string; widthCm: number; heightCm: number; count: number }
  | { type: 'curtain'; item: string; windowWidthCm: number; windowHeightCm: number; pleat: '보통' | '풍성' }
  | { type: 'direct'; item: string; needCm: number }; // 고객이 필요한 양을 직접 입력 (기획 6.5)

export interface Rules {
  clothes: Record<string, { table: Record<string, Record<string, number>>; source: string }>; // 품목 → 사이즈 → 폭 → cm
  flat: Record<string, { seamCm: number; piecesPerItem: number; source: string }>;
  curtain: Record<string, { pleat10: { 보통: number; 풍성: number }; topCm: number; bottomCm: number; source: string }>;
}

export interface User { id: string; role: 'customer' | 'merchant'; storeId?: string; name: string }

export interface ProductRow extends Product {
  pattern?: string; touch?: string; sheer?: string; stretch?: string; blend?: string;
  fireproof?: boolean; wash?: string; yarn?: string; intro?: string; tags?: string[];
  sources?: Record<string, string>; inStock: boolean; status: 'visible' | 'hidden';
  thumbPath?: string; isDemo: boolean; createdAt: string;
}
