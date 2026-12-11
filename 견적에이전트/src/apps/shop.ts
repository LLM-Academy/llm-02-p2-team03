import { z } from 'zod';
import { route, needMerchant, parse, HttpError, type App, type Deps } from '../http/app.ts';
import type { Order, OrderItem, Payment, User } from '../types.ts';
import { cancelUnpaid, markPaid, markReady, markSoldOut, type QuoteRequest, type Status } from '../quote/transitions.ts';

const bodies = {
  confirm: z.object({
    paymentKey: z.string().min(1).max(200),
    orderId: z.string().regex(/^[A-Za-z0-9_-]{6,64}$/),   // 토스의 orderId 규칙
    amount: z.number().int().positive(),                    // 원 단위 정수. 비교에만 쓴다
  }),
};

const ORDER_NOT_FOUND = '주문을 찾지 못했어요';
const ITEM_NOT_FOUND = '주문 줄을 찾지 못했어요';
const ALREADY = '이미 처리된 요청이에요';
const ALREADY_PAID = '이미 결제된 주문이에요';
const NOT_PENDING = '이미 결제됐거나 취소된 주문이에요';
const AMOUNT_MISMATCH = '결제 금액이 주문과 달라요';
const NOT_PREPARING = '준비 중인 주문 줄이 아니에요';
const ORDER_CANCELLED = '주문이 이미 취소됐어요';
const CANCELLED_REFUNDED = '주문이 이미 취소됐어요. 결제는 취소했어요';
const PAID_BUT_STUCK = '결제는 됐지만 주문을 마치지 못했어요. 가게에 문의해 주세요';
const SOLDOUT_STUCK = '환불은 됐지만 마무리하지 못했어요. 다시 확인해 주세요';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 상인에게 보이는 주문: 그 가게 줄만. 손님 번호와 주문 총액(다른 가게 금액이 섞인다)은 뺀다 */
export type MerchantOrder = Pick<Order, 'id' | 'source' | 'quoteRequestId' | 'status' | 'createdAt'> & { items: OrderItem[] };
function forMerchant(o: Order, storeId: string): MerchantOrder {
  return {
    id: o.id, source: o.source, ...(o.quoteRequestId ? { quoteRequestId: o.quoteRequestId } : {}),
    status: o.status, createdAt: o.createdAt, items: o.items.filter(i => i.storeId === storeId),
  };
}

export function createShopApp(deps: Deps): App {
  const { repo, toss } = deps;

  /** 주문한 손님만 본다. 아니면 없는 것과 같다(404) */
  const ownOrder = async (id: string, user: User): Promise<Order> => {
    const o = await repo.getOrder(id);
    if (!o || o.userId !== user.id) throw new HttpError(404, ORDER_NOT_FOUND);
    return o;
  };

  /** 그 가게 상인의 줄만. 아니면 404 */
  const merchantItem = async (itemId: string, storeId: string): Promise<{ order: Order; item: OrderItem }> => {
    const order = await repo.getOrderByItem(itemId);
    const item = order?.items.find(i => i.id === itemId);
    if (!order || !item || item.storeId !== storeId) throw new HttpError(404, ITEM_NOT_FOUND);
    return { order, item };
  };

  /** 견적에서 온 주문이면 그 견적. 견적이 이 주문을 가리키지 않으면 없는 것으로 본다 */
  const quoteOf = async (o: Order): Promise<QuoteRequest | undefined> => {
    if (o.source !== 'quote' || !o.quoteRequestId) return undefined;
    const q = await repo.getQuote(o.quoteRequestId);
    return q?.orderId === o.id ? q : undefined;
  };

  /**
   * 견적 주문이면 견적도 from → step(q)로 조건부로 옮긴다. 이미 옮겨졌으면(from이 아니면) 아무것도 안 한다.
   * 조건부 갱신이 false면(동시에 다른 요청이 바꿨다) 로그만 남긴다. 저장 오류는 그대로 던진다.
   */
  const advanceQuote = async (o: Order, from: Status, step: (q: QuoteRequest) => QuoteRequest): Promise<void> => {
    const q = await quoteOf(o);
    if (!q || q.status !== from) return;
    if (!(await repo.updateQuote(q.id, from, step(q)))) console.error('[shop] 견적 상태를 바꾸지 못했어요(다른 요청이 먼저 바꿈):', q.id, from);
  };

  /**
   * 주문이 결제됐는데 손님이 그 사이 주문을 취소했다. 전액 취소하고 기록한 뒤 409.
   * 같은 멱등 키라 두 번 불려도 토스는 한 번만 취소한다.
   */
  const refundCancelledOrder = async (orderId: string, payment: Payment): Promise<never> => {
    const r = await toss.cancel({ paymentKey: payment.paymentKey, cancelAmount: payment.amount, cancelReason: '주문이 취소됐어요', idempotencyKey: `cancel-${orderId}` });
    if (!r.ok) {
      console.error('[shop] 결제는 됐는데 주문이 취소됐고, 결제 취소도 실패했어요. 손으로 환불해야 해요:', orderId, r.code, r.message);
      throw new HttpError(500, PAID_BUT_STUCK);
    }
    await repo.addRefund(orderId, payment.amount);
    throw new HttpError(409, CANCELLED_REFUNDED);
  };

  /**
   * 결제 줄(payment)이 저장된 뒤의 단계. 몇 번 불려도 같은 결과다(중간에 멈춘 승인을 다시 승인하면 이어서 마친다).
   * 주문 pending_payment → paid → 줄 pending → preparing → 견적 awaiting_payment → preparing.
   * won은 이 요청이 결제 줄을 넣었는지다. 주문이 그 사이 취소됐으면 넣은 쪽만 환불한다.
   */
  const settle = async (orderId: string, payment: Payment, won: boolean): Promise<{ ok: true; order: Order }> => {
    const order = await repo.getOrder(orderId);
    if (!order) throw new Error('결제한 주문이 없어요: ' + orderId);
    let paid = order.status === 'paid';
    if (order.status === 'pending_payment') {
      paid = (await repo.updateOrderStatus(orderId, 'pending_payment', 'paid')) || (await repo.getOrder(orderId))?.status === 'paid';
    }
    if (!paid) {
      if (won) return refundCancelledOrder(orderId, payment);
      throw new HttpError(409, ORDER_CANCELLED);
    }
    await repo.updateOrderItems(orderId, 'pending', 'preparing');
    await advanceQuote(order, 'awaiting_payment', markPaid);
    return { ok: true, order: (await repo.getOrder(orderId))! };
  };

  return route(deps.auth, {
    'GET /health': () => ({ ok: true, app: 'shop' }),

    'GET /orders': async ({ user }) => {
      if (user.role === 'merchant') {
        needMerchant(user);
        // 결제된 주문만. 결제 뒤에 취소된 주문(품절)은 남긴다. 결제 전 줄(pending)만 있는 주문은 보이지 않는다
        return (await repo.listOrders({ storeId: user.storeId }))
          .filter(o => o.status !== 'pending_payment' && o.items.some(i => i.prepStatus !== 'pending'))
          .map(o => forMerchant(o, user.storeId));
      }
      return repo.listOrders({ userId: user.id });
    },

    'POST /orders/:id/cancel': async ({ user, params }) => {
      const order = await ownOrder(params.id, user);
      // 결제 줄이 있으면 승인이 진행 중이거나 멈춘 것이다. 취소하지 않는다(다시 승인하면 마저 끝난다)
      if (order.status !== 'pending_payment' || (await repo.getPayment(order.id))) throw new HttpError(409, NOT_PENDING);
      if (!(await repo.updateOrderStatus(order.id, 'pending_payment', 'cancelled'))) throw new HttpError(409, NOT_PENDING);
      await advanceQuote(order, 'awaiting_payment', cancelUnpaid);
      return { ok: true, order: (await repo.getOrder(order.id))! };
    },

    'POST /payments/confirm': async ({ req, user }) => {
      const b = parse(bodies.confirm, req.body);
      // ① 없거나 남의 주문
      const order = await ownOrder(b.orderId, user);
      // ② 이미 결제됨: 같은 키면 토스를 부르지 않고 성공(멈춘 단계가 있으면 마저 한다), 다른 키면 409
      if (order.status === 'paid') {
        const saved = await repo.getPayment(order.id);
        if (saved?.paymentKey !== b.paymentKey) throw new HttpError(409, ALREADY_PAID);
        return settle(order.id, saved, false);
      }
      // ③ 결제 대기가 아님
      if (order.status !== 'pending_payment') throw new HttpError(409, NOT_PENDING);
      // ④ 금액은 DB 주문 금액만 쓴다. 브라우저 금액은 비교에만
      if (b.amount !== order.totalAmount) throw new HttpError(400, AMOUNT_MISMATCH);
      // 견적 주문은 견적이 이 주문을 가리키고 결제 대기일 때만 (수락이 겹쳐 남은 주문은 결제하지 않는다)
      if (order.source === 'quote' && (await quoteOf(order))?.status !== 'awaiting_payment') throw new HttpError(409, NOT_PENDING);
      // ⑤ 토스 승인. 멱등 키에 paymentKey를 넣어, 같은 결제의 재시도는 토스가 처음 결과를 주고 새 결제창의 결제는 새로 승인한다
      const r = await toss.confirm({ paymentKey: b.paymentKey, orderId: order.id, amount: order.totalAmount, idempotencyKey: `confirm-${order.id}-${b.paymentKey}` });
      if (!r.ok) throw new HttpError(402, r.message);
      // ⑥ 여기부터는 돈이 움직였다
      const payment: Payment = {
        orderId: order.id, paymentKey: b.paymentKey, amount: order.totalAmount, refundedAmount: 0, status: 'done',
        method: r.method, approvedAt: r.approvedAt, raw: r.raw,
      };
      if (await repo.insertPayment(payment)) return settle(order.id, payment, true);
      // 동시에 들어온 승인이 먼저 결제 줄을 넣었다. 아무것도 취소하지 않고 ②처럼 답한다
      const saved = await repo.getPayment(order.id);
      if (saved?.paymentKey !== b.paymentKey) {
        console.error('[shop] 승인된 결제와 저장된 결제의 키가 달라요. 확인이 필요해요:', order.id);
        throw new HttpError(409, ALREADY_PAID);
      }
      return settle(order.id, saved, false);
    },

    'POST /order-items/:id/ready': async ({ user, params }) => {
      needMerchant(user);
      const { order, item } = await merchantItem(params.id, user.storeId);
      if (!(await repo.updateOrderItem(item.id, 'preparing', 'ready'))) throw new HttpError(409, NOT_PREPARING);
      await advanceQuote(order, 'preparing', markReady);
      return { ok: true, order: forMerchant((await repo.getOrder(order.id))!, user.storeId) };
    },

    'POST /order-items/:id/soldout': async ({ user, params }) => {
      needMerchant(user);
      // ① 없거나 남의 가게 줄
      const { order, item } = await merchantItem(params.id, user.storeId);
      // ② 준비 중이 아님
      if (item.prepStatus !== 'preparing') throw new HttpError(409, NOT_PREPARING);
      const payment = await repo.getPayment(order.id);
      if (!payment) throw new Error('결제 없는 준비 중 줄이에요: ' + item.id);
      // ③ 그 줄 금액만 부분 취소. 줄마다 멱등 키가 하나라 두 번 눌러도 토스는 한 번만 환불한다
      const r = await toss.cancel({ paymentKey: payment.paymentKey, cancelAmount: item.amount, cancelReason: '품절', idempotencyKey: `soldout-${item.id}` });
      if (!r.ok) throw new HttpError(502, r.message);
      // ④ 줄을 먼저 취소한다. false면 다른 요청이 이미 했다: 환불을 다시 기록하지 않는다
      if (!(await repo.updateOrderItem(item.id, 'preparing', 'cancelled'))) throw new HttpError(409, ALREADY);
      try {
        await repo.addRefund(order.id, item.amount);
        await repo.updateProduct(item.productId, item.storeId, { inStock: false });
        const after = await repo.getOrder(order.id);
        if (after?.items.every(i => i.prepStatus === 'cancelled') && !(await repo.updateOrderStatus(order.id, 'paid', 'cancelled'))) {
          console.error('[shop] 모든 줄이 취소됐는데 주문을 취소로 바꾸지 못했어요:', order.id);
        }
        await advanceQuote(order, 'preparing', markSoldOut);
      } catch (e) {
        console.error('[shop] 품절 환불은 됐지만 마무리하지 못했어요:', item.id, errText(e));
        throw new HttpError(500, SOLDOUT_STUCK);
      }
      return { ok: true, order: forMerchant((await repo.getOrder(order.id))!, user.storeId) };
    },
  }, { public: ['GET /health'] });
}
