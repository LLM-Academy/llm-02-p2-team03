import { z } from 'zod';
import { route, needCustomer, needMerchant, parse, HttpError, type App, type Deps } from '../http/app.ts';
import type { Order, OrderItem, Payment, User } from '../types.ts';
import { cartRoutes, cartLines, NOT_BUYABLE, SOLD_OUT } from './shop-cart.ts';
import { newItemId, newOrderId, orderFromCart } from '../shop/rules.ts';
import { PendingCartOrderExists } from '../repo/repo.ts';
import { cancelUnpaid, markPaid, markReady, markSoldOut, type QuoteRequest, type Status } from '../quote/transitions.ts';

const bodies = {
  // 손님이 고른 색 { 상품 번호: 색 이름 }. 장바구니에 없는 번호는 무시한다
  order: z.object({ colors: z.record(z.string(), z.string().regex(/^[가-힣A-Za-z0-9 ·/()-]{1,20}$/)).optional() }),
  confirm: z.object({
    paymentKey: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/),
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
const SAVE_FAILED = '결제는 됐지만 저장하지 못했어요. 결제 완료 화면에서 다시 시도해 주세요';
const SOLDOUT_UNDONE = '품절 취소를 마치지 못했어요. 가게 기록을 확인해 주세요';
const ORDER_CANCELLED = '주문이 이미 취소됐어요';
const CANCELLED_REFUNDED = '주문이 이미 취소됐어요. 결제는 취소했어요';
const PAID_BUT_STUCK = '결제는 됐지만 주문을 마치지 못했어요. 가게에 문의해 주세요';
const SOLDOUT_STUCK = '환불은 됐지만 기록을 마치지 못했어요. 가게 기록을 확인해 주세요';
const CART_EMPTY = '장바구니가 비어 있어요';
const CART_CHECK = '장바구니를 다시 확인해 주세요';
const BAD_TOTAL = '결제할 수 없는 금액이에요';
const PAY_IN_PROGRESS = '결제가 진행 중이에요. 잠시 뒤 다시 확인해 주세요';
const ALREADY_ORDERED = '이미 결제된 주문이 있어요. 주문 내역을 확인해 주세요';
/**
 * 한 번에 결제할 수 있는 금액(원). 아래는 토스 결제의 최소 금액, 위는 이 서비스가 정한 한도다.
 * 최소 금액은 기억에 기댄 값이라 토스 문서로 확인하지 못했다(Task 16 보고서 참고).
 */
const MIN_TOTAL = 100;
const MAX_TOTAL = 50_000_000;
/** 승인했는지 알 수 없는 실패(돈이 움직였을 수 있다) */
const UNCERTAIN = new Set(['NETWORK', 'BAD_RESPONSE']);
/** 로그에는 paymentKey의 끝 6자만 */
const keyTail = (k: string) => '…' + k.slice(-6);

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
    // 아직 결제 전(pending) 줄이 있으면 이 호출이 마무리하는 것이다. 다 끝난 주문을 다시 승인(결제 완료 화면 새로고침)하면 false
    const finishing = order.items.some(i => i.prepStatus === 'pending');
    await repo.updateOrderItems(orderId, 'pending', 'preparing');
    await advanceQuote(order, 'awaiting_payment', markPaid);
    // 장바구니 주문을 마무리할 때만 주문한 상품을 장바구니에서 뺀다(그 뒤에 담은 상품은 남는다).
    // 결제는 끝났으니 빼기가 실패해도 승인은 성공으로 답하고 로그를 한 번 남긴다.
    if (order.source === 'cart' && finishing) {
      const ids = [...new Set(order.items.map(i => i.productId))];
      const failed = (await Promise.allSettled(ids.map(id => repo.removeCartItem(order.userId, id)))).filter(x => x.status === 'rejected');
      if (failed.length) {
        console.error('[shop] 결제는 됐지만 주문한 상품을 장바구니에서 빼지 못했어요:', orderId, errText((failed[0] as PromiseRejectedResult).reason));
      }
    }
    return { ok: true, order: (await repo.getOrder(orderId))! };
  };

  /**
   * 장바구니 주문을 승인하기 직전에 줄의 상품을 다시 본다: 지금도 보이고 재고가 있는지.
   * 단가가 바뀐 것은 막지 않는다(손님은 결제창에서 주문에 저장된 금액을 봤고, 그 금액으로 승인한다).
   */
  const cartOrderProblems = async (o: Order): Promise<{ productId: string; problem: string }[]> => {
    const ids = [...new Set(o.items.map(i => i.productId))];
    const byId = new Map((await repo.listProducts({ includeHidden: true })).map(p => [p.id, p]));   // 한 번만 읽는다
    const out: { productId: string; problem: string }[] = [];
    ids.forEach(productId => {
      const p = byId.get(productId);
      const problem = !p || p.status === 'hidden' ? NOT_BUYABLE : !p.inStock ? SOLD_OUT : null;
      if (problem) out.push({ productId, problem });
    });
    return out;
  };

  return route(deps.auth, {
    'GET /health': () => ({ ok: true, app: 'shop' }),

    ...cartRoutes(deps),

    /**
     * 장바구니 전체로 결제 대기 주문을 만든다. 본문은 보지 않는다(금액·수량·상품은 서버의 장바구니와 상품만 쓴다).
     * 결제 줄이 없는 결제 대기 장바구니 주문이 이미 있으면(결제하기를 다시 눌렀다) 먼저 취소한다.
     */
    'POST /orders': async ({ req, user }) => {
      needCustomer(user);
      const { colors = {} } = parse(bodies.order, req.body ?? {});
      const lines = await cartLines(repo, user.id);
      if (lines.length === 0) throw new HttpError(400, CART_EMPTY);
      const problems = lines.filter(l => l.problem !== null).map(l => ({ productId: l.product.id, problem: l.problem! }));
      if (problems.length) throw new HttpError(409, CART_CHECK, { problems });
      const total = lines.reduce((s, l) => s + l.amount, 0);
      if (total < MIN_TOTAL || total > MAX_TOTAL || lines.some(l => l.amount < 1)) throw new HttpError(400, BAD_TOTAL);
      // 앞서 만든 결제 대기 장바구니 주문(보통 하나): 결제 줄이 있으면 실제로 돈이 움직인 것이니 그 결제를 먼저 마치고 409.
      // 다 마쳤으면 "이미 결제된 주문이 있어요", 못 마쳤으면 "결제가 진행 중이에요". 새 주문은 만들지 않는다
      const earlier = (await repo.listOrders({ userId: user.id })).filter(o => o.source === 'cart' && o.status === 'pending_payment');
      for (const o of earlier) {
        const pay = await repo.getPayment(o.id);
        if (!pay) continue;
        try {
          await settle(o.id, pay, false);
        } catch (e) {
          console.error('[shop] 결제 줄이 있는 결제 대기 주문을 마치지 못했어요:', o.id, errText(e));
        }
        throw new HttpError(409, (await repo.getOrder(o.id))?.status === 'paid' ? ALREADY_ORDERED : PAY_IN_PROGRESS);
      }
      for (const o of earlier) {
        // 줄은 pending 그대로 둔다: 결제 전 줄이라 상인 목록·실시간에 나오지 않는다(결제 전 취소와 같다).
        // 조건부 갱신이 false면 그 사이 승인이 주문을 가져갔다. 새 주문을 만들지 않는다
        if (!(await repo.updateOrderStatus(o.id, 'pending_payment', 'cancelled'))) throw new HttpError(409, PAY_IN_PROGRESS);
      }
      const order = orderFromCart({
        user, lines: lines.map(l => ({ product: l.product, qtyMa: l.qtyMa, color: colors[l.product.id] })),
        ids: { order: newOrderId(), items: lines.map(() => newItemId()) }, now: deps.now(),
      });
      try {
        await repo.insertOrder(order);
      } catch (e) {
        // 같은 손님의 다른 요청(다른 탭)이 그 사이 결제 대기 장바구니 주문을 넣었다. 둘이 생기지 않게 저장소가 막는다
        if (e instanceof PendingCartOrderExists) throw new HttpError(409, PAY_IN_PROGRESS);
        throw e;
      }
      return order;
    },

    'GET /orders': async ({ user }) => {
      if (user.role === 'merchant') {
        needMerchant(user);
        // 결제된 주문만. 결제 뒤에 취소된 주문(품절)은 남긴다. 결제 전 줄(pending)만 있는 주문은 보이지 않는다
        return (await repo.listOrders({ storeId: user.storeId }))
          .filter(o => o.status !== 'pending_payment' && o.items.some(i => i.prepStatus !== 'pending'))
          .map(o => forMerchant(o, user.storeId));
      }
      // 손님에게는 환불한 금액도 준다(주문 내역 화면). 결제가 없으면 0
      const mine = await repo.listOrders({ userId: user.id });
      const pays = await Promise.all(mine.map(o => (o.status === 'pending_payment' ? undefined : repo.getPayment(o.id))));
      return mine.map((o, i) => ({ ...o, refundedAmount: pays[i]?.refundedAmount ?? 0 }));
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
      // ③ 결제 대기가 아님. 다만 결제 줄 없이 취소된 주문은 앞선 승인이 돈을 받고 저장하지 못했을 수 있다(늦은 승인).
      // 같은 키로 승인해 보고, 돈이 움직였으면 결제 줄을 남기고 전액 취소한다(아래 settle → refundCancelledOrder).
      // 토스가 paymentKey·orderId·금액을 함께 묶으니 남의 결제를 이 길로 취소할 수는 없다
      const late = order.status === 'cancelled' && !(await repo.getPayment(order.id));
      if (order.status !== 'pending_payment' && !late) throw new HttpError(409, NOT_PENDING);
      // ④ 금액은 DB 주문 금액만 쓴다. 브라우저 금액은 비교에만
      if (b.amount !== order.totalAmount) throw new HttpError(400, AMOUNT_MISMATCH);
      // 견적 주문은 견적이 이 주문을 가리키고 결제 대기일 때만 (수락이 겹쳐 남은 주문은 결제하지 않는다). 늦은 승인은 건너뛴다
      if (!late && order.source === 'quote' && (await quoteOf(order))?.status !== 'awaiting_payment') throw new HttpError(409, NOT_PENDING);
      // 장바구니 주문은 토스를 부르기 전에 상품을 다시 본다(숨김·품절이면 409, 토스 안 부름).
      // 결제 줄이 이미 있으면(앞선 승인이 돈을 받고 멈춤) 건너뛰고 멱등 승인·settle로 마친다. 늦은 승인도 건너뛴다(환불만 한다).
      // 막혀도 주문은 취소하지 않는다(같은 주문을 승인 중인 다른 요청이 있을 수 있다). 다음 POST /orders가 바꾼다.
      if (!late && order.source === 'cart' && !(await repo.getPayment(order.id))) {
        const problems = await cartOrderProblems(order);
        if (problems.length) {
          // 앞선 시도가 결과를 모른 채(402 NETWORK 등) 돈을 받았을 수 있다: 손으로 확인할 수 있게 남긴다
          console.error('[shop] 결제 전 확인에서 막힘', order.id);
          throw new HttpError(409, CART_CHECK, { problems });
        }
      }
      // ⑤ 토스 승인. 멱등 키에 paymentKey를 넣어, 같은 결제의 재시도는 토스가 처음 결과를 주고 새 결제창의 결제는 새로 승인한다
      const r = await toss.confirm({ paymentKey: b.paymentKey, orderId: order.id, amount: order.totalAmount, idempotencyKey: `confirm-${order.id}-${b.paymentKey}` });
      if (!r.ok) {
        if (UNCERTAIN.has(r.code)) {
          console.error('[shop] 승인 결과를 알 수 없어요', order.id, r.code);
          throw new HttpError(402, r.message);
        }
        // 늦은 승인을 토스가 받지 않았다: 그 결제창에서 돈이 움직이지 않았다. 지금과 같은 409
        if (late) throw new HttpError(409, NOT_PENDING);
        throw new HttpError(402, r.message);
      }
      // ⑥ 여기부터는 돈이 움직였다 (늦은 승인이면 settle이 주문 취소를 보고 전액 취소한다)
      const payment: Payment = {
        orderId: order.id, paymentKey: b.paymentKey, amount: order.totalAmount, refundedAmount: 0, status: 'done',
        method: r.method, approvedAt: r.approvedAt, raw: r.raw,
      };
      let inserted: boolean;
      try {
        inserted = await repo.insertPayment(payment);
      } catch (e) {
        // 같은 paymentKey로 다시 승인하면 토스가 같은 결과를 주고 이어서 저장한다
        console.error('[shop] 승인된 결제를 저장하지 못했어요:', order.id, keyTail(b.paymentKey), errText(e));
        throw new HttpError(500, SAVE_FAILED);
      }
      if (inserted) return settle(order.id, payment, true);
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
      if (!(await repo.updateOrderItem(item.id, 'preparing', 'ready'))) throw new HttpError(409, ALREADY);
      await advanceQuote(order, 'preparing', markReady);
      return { ok: true, order: forMerchant((await repo.getOrder(order.id))!, user.storeId) };
    },

    'POST /order-items/:id/soldout': async ({ user, params }) => {
      needMerchant(user);
      // ① 없거나 남의 가게 줄
      const { order, item } = await merchantItem(params.id, user.storeId);
      const where = `주문 ${order.id} 줄 ${item.id} 금액 ${item.amount}`;
      // 이미 준비 중이 아니면 더 볼 것 없이 409 (겹치는 요청은 아래 차지가 가른다)
      if (item.prepStatus !== 'preparing') throw new HttpError(409, ALREADY);
      // 실패할 수 있는 준비는 줄을 차지하기 전에 한다: 결제 줄 읽기, 토스 설정 확인(없으면 여기서 503)
      const payment = await repo.getPayment(order.id);
      if (!payment) {
        console.error('[shop] 결제 없는 준비 중 줄이에요:', where);
        throw new HttpError(500, SOLDOUT_UNDONE);
      }
      const cancel = toss.cancel;
      // ② 돈을 움직이기 전에 줄을 먼저 차지한다. 준비 완료나 다른 품절 요청과 겹치면 여기서 하나만 이긴다
      if (!(await repo.updateOrderItem(item.id, 'preparing', 'cancelled'))) throw new HttpError(409, ALREADY);
      /** 토스가 환불하기 전에 멈추면 줄을 준비 중으로 되돌린다. 되돌리지 못하면 로그를 남기고 500 */
      const undo = async (why: string, refundUnknown = false): Promise<void> => {
        const reverted = await repo.updateOrderItem(item.id, 'cancelled', 'preparing').catch((e: unknown) => { why += ` / 되돌리기 오류: ${errText(e)}`; return false; });
        if (!reverted) {
          console.error(`[shop] 품절 취소를 되돌리지 못했어요. 줄은 취소, ${refundUnknown ? '환불 결과는 몰라요' : '환불은 안 됐어요'}:`, where, why);
          throw new HttpError(500, SOLDOUT_UNDONE);
        }
      };
      // ③ 그 줄 금액만 부분 취소. 줄마다 멱등 키가 하나라 다시 보내도 토스는 한 번만 환불한다
      let r: Awaited<ReturnType<typeof cancel>>;
      try {
        r = await cancel({ paymentKey: payment.paymentKey, cancelAmount: item.amount, cancelReason: '품절', idempotencyKey: `soldout-${item.id}` });
      } catch (e) {
        await undo(`토스 취소 오류 ${errText(e)}`);
        throw e;   // 되돌렸으면 처음 오류를 그대로 답한다
      }
      if (!r.ok) {
        // 결과를 모르면 환불이 됐을 수 있다. 되돌린 줄을 준비 완료로 넘기기 전에 확인할 수 있게 남긴다(다시 품절을 누르면 같은 키라 한 번만 환불된다)
        if (UNCERTAIN.has(r.code)) console.error('[shop] 품절 환불 결과를 알 수 없어요', where, r.code);
        await undo(`토스 취소 실패 ${r.code}`, UNCERTAIN.has(r.code));
        throw new HttpError(502, r.message);
      }
      // ④ 돈은 돌려줬다. 기록 단계가 실패하면 다시 눌러도 고칠 수 없으니 로그를 남기고 500
      try {
        await repo.addRefund(order.id, item.amount);
        await repo.updateProduct(item.productId, item.storeId, { inStock: false });
        // 주문 취소는 줄 상태가 아니라 돈으로 정한다: 전액 환불됐을 때만. 다른 줄이 차지만 하고 토스를 기다리는 중이면 아직 아니다
        if ((await repo.getPayment(order.id))?.status === 'cancelled' && !(await repo.updateOrderStatus(order.id, 'paid', 'cancelled'))) {
          console.error('[shop] 전액 환불됐는데 주문을 취소로 바꾸지 못했어요:', order.id);
        }
        await advanceQuote(order, 'preparing', markSoldOut);
      } catch (e) {
        console.error('[shop] 품절 환불은 됐지만 기록을 마치지 못했어요:', where, errText(e));
        throw new HttpError(500, SOLDOUT_STUCK);
      }
      return { ok: true, order: forMerchant((await repo.getOrder(order.id))!, user.storeId) };
    },
  }, { public: ['GET /health'] });
}
