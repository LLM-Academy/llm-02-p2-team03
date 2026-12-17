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
  flat: Record<string, { seamCm: number; piecesPerItem: number; canTurn?: boolean; source: string }>; // canTurn: 가로가 원단 폭보다 길면 돌려서 재단해도 되는 제품
  curtain: Record<string, { pleat10: { 보통: number; 풍성: number }; topCm: number; bottomCm: number; source: string }>;
}

export interface User { id: string; role: 'customer' | 'merchant' | 'admin'; storeId?: string; name: string }

export interface ProductRow extends Product {
  pattern?: string; touch?: string; sheer?: string; stretch?: string; blend?: string;
  fireproof?: boolean; wash?: string; yarn?: string; intro?: string; tags?: string[];
  sources?: Record<string, string>; inStock: boolean; status: 'visible' | 'hidden';
  thumbPath?: string; videoPath?: string; isDemo: boolean; createdAt: string;
}

/** 가게 정보(상인 센터 '가게 정보' 칸). name·intro는 stores 표의 칸, 나머지는 info 칸(jsonb, db/011). 빈 칸은 ''나 [] */
export interface StoreInfo {
  name: string; intro: string; zone: string; floor: string; ho: string; open: string; close: string;
  days: string[]; closedEtc: string; tel: string; items: string[]; ways: string[];
}

// ───────── 주문·결제 (설계 5.3) ─────────

/** 주문 줄 상태. pending은 결제 전(설계에 없음, 상인 화면에 결제 전 줄이 뜨지 않게 더했다) */
export type PrepStatus = 'pending' | 'preparing' | 'ready' | 'cancelled';
/** 이름·단가·양·금액은 주문 당시 복사값. 금액은 원 단위 정수 */
export interface OrderItem { id: string; orderId: string; productId: string; storeId: string; productName: string; qtyMa: number; pricePerMa: number; amount: number; prepStatus: PrepStatus; readyIn?: string }
export interface Order { id: string; userId: string; source: 'quote' | 'cart'; quoteRequestId?: string; totalAmount: number; status: 'pending_payment' | 'paid' | 'cancelled'; createdAt: string; items: OrderItem[] }
/** 주문 하나에 결제 하나. raw는 토스 응답 원문 */
export interface Payment { orderId: string; paymentKey: string; amount: number; refundedAmount: number; status: 'done' | 'partial_cancelled' | 'cancelled'; method: string; approvedAt: string; raw: unknown }
