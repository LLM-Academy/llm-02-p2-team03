import type { Order } from '../types.ts';
import type { QuoteRequest } from '../quote/transitions.ts';
import { randomId } from '../ids.ts';

/**
 * 주문 번호: 'O' + 12자. 토스의 orderId 규칙(6~64자, 영문·숫자·-·_)에 맞는다.
 * 32글자에서 12자를 뽑아(약 60비트) 겹칠 걱정은 하지 않는다. 겹치면 insertOrder가 거절한다(→ 500).
 */
export const newOrderId = (): string => randomId('O', 12);
/** 주문 줄 번호: 'I' + 12자 */
export const newItemId = (): string => randomId('I', 12);

const positiveInt = (n: number): boolean => Number.isInteger(n) && n > 0;

/**
 * 결제 대기가 된 견적으로 결제 대기 주문을 만든다(줄 1개, 결제 전이라 prepStatus는 pending).
 * 양·단가·금액·준비 예상일은 q.final에서 복사한다. 금액(원)이 양의 정수가 아니면 상태 전이가 잘못된 것이라 던진다.
 */
export function orderFromQuote(q: QuoteRequest, ids: { order: string; item: string }, now: Date): Order {
  const f = q.final;
  if (!f) throw new Error(`최종 값이 없는 견적이에요: ${q.id}`);
  if (!positiveInt(f.amount)) throw new Error(`견적 금액이 양의 정수가 아니에요: ${q.id} ${f.amount}`);
  const items: Order['items'] = [{
    id: ids.item, orderId: ids.order, productId: q.productId, storeId: q.storeId, productName: q.productName,
    qtyMa: f.buyMa, pricePerMa: f.pricePerMa, amount: f.amount, prepStatus: 'pending',
    ...(f.readyIn ? { readyIn: f.readyIn } : {}),
  }];
  return {
    id: ids.order, userId: q.userId, source: 'quote', quoteRequestId: q.id,
    totalAmount: items.reduce((s, it) => s + it.amount, 0),
    status: 'pending_payment', createdAt: now.toISOString(), items,
  };
}
