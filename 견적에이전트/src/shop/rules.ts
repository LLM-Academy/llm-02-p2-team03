import type { Order, Product } from '../types.ts';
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

/** 숫자를 끝의 .0 없이 찍는다(2, 0.5). 부동소수점 꼬리는 6자리에서 자른다 */
const show = (n: number): string => String(Math.round(n * 1e6) / 1e6);

/** 소수 자릿수를 센다(0~6). 판매 단위가 0.5면 1, 0.25면 2 */
function decimals(n: number): number {
  for (let d = 0; d <= 6; d++) if (Math.abs(n * 10 ** d - Math.round(n * 10 ** d)) < 1e-9) return d;
  return 6;
}

/**
 * 장바구니 수량이 맞는지. 문제가 없으면 null, 있으면 손님에게 보일 글자.
 * 검사 순서: 수가 아니거나 0 이하·1000 초과 → 최소 수량 → 판매 단위의 배수.
 * 배수는 소수를 정수로 옮겨(0.5 단위면 ×10) 정수끼리 나눠 본다. 0.1+0.2 같은 오차는 받아 주고,
 * 2.5000000001처럼 실제로 어긋난 값은 문제로 본다.
 */
export function qtyProblem(p: Pick<Product, 'sellUnitMa' | 'minMa'>, qtyMa: number): string | null {
  if (typeof qtyMa !== 'number' || !Number.isFinite(qtyMa) || qtyMa <= 0 || qtyMa > 1000) return '수량을 다시 확인해 주세요';
  if (qtyMa < p.minMa - 1e-12) return `최소 ${show(p.minMa)}마부터 살 수 있어요`;
  if (p.sellUnitMa > 0) {
    const scale = 10 ** decimals(p.sellUnitMa);
    const q = Math.round(qtyMa * scale);
    const unit = Math.round(p.sellUnitMa * scale);
    if (Math.abs(qtyMa - q / scale) > 1e-12 || q % unit !== 0) return `${show(p.sellUnitMa)}마 단위로 살 수 있어요`;
  }
  return null;
}
