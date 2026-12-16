import type { Order, Payment, PrepStatus, ProductRow, StoreInfo } from '../types.ts';
import type { QuoteRequest, Status } from '../quote/transitions.ts';
import type { Session } from '../agent/session.ts';

/** 견적을 요청한 대화(quoteRequestId가 있는 줄)를 다른 quoteRequestId(없음 포함)로 덮으려 했다 */
export class SessionConflict extends Error {
  constructor(sessionId: string) {
    super('견적을 요청한 대화는 바꿀 수 없어요: ' + sessionId);
    this.name = 'SessionConflict';
  }
}

/** 이 대화로 낸 견적 요청이 이미 있다 (대화 하나에 견적 요청 하나) */
export class DuplicateQuoteForSession extends Error {
  constructor(sessionId: string) {
    super('이 대화로 낸 견적 요청이 이미 있어요: ' + sessionId);
    this.name = 'DuplicateQuoteForSession';
  }
}

/** 이 손님에게 결제 대기 장바구니 주문이 이미 있다 (손님마다 하나, db/005의 orders_one_pending_cart) */
export class PendingCartOrderExists extends Error {
  constructor(userId: string) {
    super('결제 대기 장바구니 주문이 이미 있어요: ' + userId);
    this.name = 'PendingCartOrderExists';
  }
}

/** stores 표에 info 칸이 아직 없다 (db/011을 실행하기 전) */
export class StoreInfoNotReady extends Error {
  constructor() {
    super('stores 표에 info 칸이 없어요. db/011_store_info.sql을 실행해 주세요');
    this.name = 'StoreInfoNotReady';
  }
}

export interface Repo {
  /** 가게 정보. 없는 가게면 undefined. info 칸이 아직 없으면(db/011 전) 이름·소개만 채워서 준다 */
  getStore(id: string): Promise<StoreInfo | undefined>;
  /** 가게 정보를 통째로 바꾼다. 없는 가게면 undefined. info 칸이 아직 없으면 StoreInfoNotReady */
  saveStore(id: string, info: StoreInfo): Promise<StoreInfo | undefined>;
  listProducts(o?: { storeId?: string; includeHidden?: boolean }): Promise<ProductRow[]>;
  getProduct(id: string): Promise<ProductRow | undefined>;
  /** id는 'P' + 3자리 다음 번호 */
  insertProduct(p: Omit<ProductRow, 'id' | 'createdAt'>): Promise<ProductRow>;
  /** 가게가 다르면 undefined */
  updateProduct(id: string, storeId: string, patch: Partial<ProductRow>): Promise<ProductRow | undefined>;
  /** 썸네일 올리기용 서명 주소. path는 '<가게>/<이름>.<확장자>' */
  thumbUploadUrl(path: string): Promise<{ uploadUrl: string; token: string }>;
  /** 상품 영상(videos 통) 올리기 주소. 통은 db/009가 만든다. */
  videoUploadUrl(path: string): Promise<{ uploadUrl: string; token: string }>;
  /**
   * 같은 id가 이미 있으면 거절한다(DuplicateQuoteForSession이 아닌 오류).
   * 같은 sessionId의 견적 요청이 이미 있으면 DuplicateQuoteForSession으로 거절한다.
   */
  insertQuote(q: QuoteRequest): Promise<void>;
  getQuote(id: string): Promise<QuoteRequest | undefined>;
  /** 최근 것(requestedAt)이 위. 필터가 없으면 전부 */
  listQuotes(f: { userId?: string; storeId?: string }): Promise<QuoteRequest[]>;
  /** 지금 상태가 expect일 때만 next로 바꾼다. 바꿨으면 true */
  updateQuote(id: string, expect: Status, next: QuoteRequest): Promise<boolean>;
  /** 주인 확인은 앱이 한다 */
  getSession(id: string): Promise<Session | undefined>;
  /**
   * 넣거나 덮어쓴다. 이미 있는 id의 주인(userId)은 바뀌지 않는다(다른 회원이면 일반 오류로 거절).
   * 저장된 줄에 quoteRequestId가 있는데 들어온 세션의 quoteRequestId가 다르면(없음 포함) SessionConflict로 거절하고
   * 아무것도 바꾸지 않는다. 같은 quoteRequestId로 다시 저장하는 것은 된다.
   */
  saveSession(s: Session): Promise<void>;
  /** 최근 것(updatedAt)이 위. title이 ''인 것은 뺀다 */
  listSessions(userId: string): Promise<{ id: string; title: string; updatedAt: string; quoteRequestId?: string }[]>;
  /** 검색 조건 단어만 남긴다. 문장 원문과 회원 번호는 남기지 않는다 */
  logSearch(rows: { word: string; kind: 'material' | 'use' }[], at: Date): Promise<void>;

  // ───────── 주문·결제 (Task 12) ─────────
  /**
   * 주문과 줄을 함께 넣는다. 같은 주문 id(또는 줄 id)가 이미 있으면 거절하고 아무것도 넣지 않는다.
   * 결제 대기(pending_payment) 장바구니 주문은 손님마다 하나다: 이미 있으면 PendingCartOrderExists로 거절한다.
   */
  insertOrder(o: Order): Promise<void>;
  getOrder(id: string): Promise<Order | undefined>;
  /** 그 줄이 든 주문 전체(모든 줄 포함) */
  getOrderByItem(itemId: string): Promise<Order | undefined>;
  /**
   * 최근 것(createdAt)이 위. userId면 그 손님의 주문 전부.
   * storeId면 그 가게 줄이 하나라도 있는 주문만, 줄은 그 가게 것만 담아서 준다(totalAmount는 주문 전체 그대로).
   */
  listOrders(f: { userId?: string; storeId?: string }): Promise<Order[]>;
  /** 지금 상태가 expect일 때만 next로 바꾼다. 바꿨으면 true */
  updateOrderStatus(id: string, expect: Order['status'], next: Order['status']): Promise<boolean>;
  /** 그 주문에서 상태가 expect인 줄을 모두 next로 바꾼다(없으면 아무 일도 없다) */
  updateOrderItems(orderId: string, expect: PrepStatus, next: PrepStatus): Promise<void>;
  /** 그 줄이 expect일 때만 next로 바꾼다. 바꿨으면 true */
  updateOrderItem(itemId: string, expect: PrepStatus, next: PrepStatus): Promise<boolean>;
  /** 그 주문의 결제가 이미 있으면 false이고 아무것도 넣지 않는다 */
  insertPayment(p: Payment): Promise<boolean>;
  getPayment(orderId: string): Promise<Payment | undefined>;
  /**
   * refundedAmount에 amount를 더하고 status를 맞춘다(다 돌려줬으면 cancelled, 아니면 partial_cancelled).
   * 결제가 없거나 결제 금액을 넘게 되면 던지고 아무것도 바꾸지 않는다. 한 문장(원자적)으로 한다.
   */
  addRefund(orderId: string, amount: number): Promise<void>;

  // ───────── 장바구니·찜 (Task 14) ─────────
  /** 담은 순서(오래된 것이 먼저). 상품이 지워졌는지는 보지 않는다 */
  listCart(userId: string): Promise<{ productId: string; qtyMa: number }[]>;
  /** (userId, productId)로 넣거나 수량만 바꾼다. 바꿔도 처음 담은 시각(순서)은 그대로다 */
  setCartItem(userId: string, productId: string, qtyMa: number): Promise<void>;
  /** 없으면 아무 일도 없다 */
  removeCartItem(userId: string, productId: string): Promise<void>;
  /** 그 손님 장바구니를 모두 비운다. 비어 있어도 오류가 아니다 */
  clearCart(userId: string): Promise<void>;
  /** 찜한 상품 번호, 최근에 찜한 것이 먼저 */
  listLikes(userId: string): Promise<string[]>;
  /** on이면 찜한다(이미 찜했으면 그대로, 처음 시각 유지). off면 푼다(없어도 오류 아님) */
  setLike(userId: string, productId: string, on: boolean): Promise<void>;
}
