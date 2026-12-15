import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createShopApp } from '../src/routes/shop.ts';
import { createQuoteApp } from '../src/routes/quote.ts';
import { memoryRepo } from '../src/repo/memory.ts';
import { fakeAuth } from '../src/auth/auth.ts';
import type { App } from '../src/http/app.ts';
import type { Repo } from '../src/repo/repo.ts';
import type { Order } from '../src/types.ts';
import { orderFromQuote, newOrderId, newItemId } from '../src/shop/rules.ts';
import type { QuoteRequest } from '../src/quote/transitions.ts';
import { contractOrder, contractQuote, contractRow } from './repo.contract.ts';
import { fakeToss, testDeps } from './deps.ts';
import { notReady } from '../src/entry/deps.ts';

const users = [
  { id: 'c1', role: 'customer' as const, name: '손님1' },
  { id: 'c2', role: 'customer' as const, name: '손님2' },
  { id: 'm1', role: 'merchant' as const, storeId: 'S01', name: '사장1' },
  { id: 'm2', role: 'merchant' as const, storeId: 'S02', name: '사장2' },
];
const NOW = new Date('2026-12-15T01:00:00Z');
const ORDER_ID = /^O[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{12}$/;
const ITEM_ID = /^I[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{12}$/;

type Res = { status: number; json: any };
/** repo를 감싸 바꾸고 싶으면 wrap을 준다(동시 요청·실패 흉내) */
function setup(wrap: (r: Repo) => Repo = r => r) {
  const base = memoryRepo({ products: [contractRow('P001', 'S01'), contractRow('P002', 'S01'), contractRow('P003', 'S02')] });
  const repo = wrap(base);
  const toss = fakeToss();
  const deps = testDeps({ repo, auth: fakeAuth(users), toss, now: () => NOW });
  const shop = createShopApp(deps);
  const quote = createQuoteApp(deps);
  const call = (app: App) => (method: string, path: string, token: string | undefined, body?: unknown) =>
    app({ method, path, token, body: body ?? (method === 'POST' ? {} : undefined) }) as Promise<Res>;
  return { repo: base, toss, deps, shop: call(shop), quote: call(quote) };
}
type World = ReturnType<typeof setup>;

/** 일부러 낸 오류의 로그를 모은다(화면에 찍지 않는다) */
async function quiet<T>(fn: () => Promise<T>): Promise<{ result: T; logs: string[] }> {
  const orig = console.error;
  const logs: string[] = [];
  console.error = (...a: unknown[]) => { logs.push(a.map(x => (x instanceof Error ? x.message : String(x))).join(' ')); };
  try { return { result: await fn(), logs }; } finally { console.error = orig; }
}

let seq = 0;
/** 견적 요청을 넣고 상인이 수락한다. 결제 대기 주문이 생긴다 */
async function acceptedQuote(w: World, o: Partial<QuoteRequest> = {}): Promise<{ q: QuoteRequest; order: Order }> {
  const id = 'Q' + String(++seq).padStart(6, 'A');
  await w.repo.insertQuote(contractQuote(id, { userId: 'c1', storeId: 'S01', productId: 'P001', sessionId: 'sess-' + id, ...o }));
  const r = await w.quote('POST', `/quotes/${id}/merchant`, 'm1', { kind: 'accept', readyIn: '내일' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const q = (await w.repo.getQuote(id))!;
  return { q, order: (await w.repo.getOrder(q.orderId!))! };
}
const confirmBody = (order: Order, o: Record<string, unknown> = {}) => ({ paymentKey: 'pk_' + order.id, orderId: order.id, amount: order.totalAmount, ...o });
/** 수락 → 결제까지 */
async function paidQuote(w: World): Promise<{ q: QuoteRequest; order: Order }> {
  const { q, order } = await acceptedQuote(w);
  const r = await w.shop('POST', '/payments/confirm', 'c1', confirmBody(order));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return { q, order: (await w.repo.getOrder(order.id))! };
}
/** 가게 S01 줄과 S02 줄이 섞인 결제된 장바구니 주문을 바로 넣는다 */
async function paidCartOrder(w: World, id = 'OCART00000001'): Promise<Order> {
  const o = contractOrder(id, [
    { productId: 'P001', storeId: 'S01', amount: 10000, prepStatus: 'preparing' },
    { productId: 'P003', storeId: 'S02', productName: 'b 원단', qtyMa: 2, pricePerMa: 1500, amount: 3000, prepStatus: 'preparing' },
  ], { userId: 'c1', status: 'paid' });
  await w.repo.insertOrder(o);
  await w.repo.insertPayment({ orderId: id, paymentKey: 'pk_' + id, amount: o.totalAmount, refundedAmount: 0, status: 'done', method: '카드', approvedAt: '2026-12-15T01:05:00.000Z', raw: {} });
  return o;
}

// ───────── 견적에서 주문 만들기 ─────────

test('상인이 수락하면 결제 대기 주문이 생기고 금액은 final과 같다', async () => {
  const w = setup();
  const { q, order } = await acceptedQuote(w);
  assert.equal(q.status, 'awaiting_payment');
  assert.match(order.id, ORDER_ID);
  assert.deepEqual(
    [order.userId, order.source, order.quoteRequestId, order.status, order.createdAt, order.totalAmount],
    ['c1', 'quote', q.id, 'pending_payment', NOW.toISOString(), q.final!.amount],
  );
  assert.equal(order.items.length, 1);
  const it = order.items[0];
  assert.match(it.id, ITEM_ID);
  assert.deepEqual(
    [it.orderId, it.productId, it.storeId, it.productName, it.qtyMa, it.pricePerMa, it.amount, it.prepStatus, it.readyIn],
    [order.id, 'P001', 'S01', q.productName, q.final!.buyMa, q.final!.pricePerMa, q.final!.amount, 'pending', '내일'],
  );
});

test('손님이 재제안을 수락하면 재제안 금액으로 결제 대기 주문이 생긴다', async () => {
  const w = setup();
  await w.repo.insertQuote(contractQuote('QCOUNT1', { userId: 'c1', storeId: 'S01', sessionId: 'sc' }));
  await w.quote('POST', '/quotes/QCOUNT1/merchant', 'm1', { kind: 'counter', buyMa: 3, reason: '더 들어요', readyIn: '모레' });
  const r = await w.quote('POST', '/quotes/QCOUNT1/customer', 'c1', { decision: 'accept' });
  assert.equal(r.status, 200);
  assert.match(r.json.orderId, ORDER_ID);
  const order = (await w.repo.getOrder(r.json.orderId))!;
  assert.deepEqual([order.totalAmount, order.items[0].qtyMa, order.items[0].amount, order.items[0].readyIn], [15000, 3, 15000, '모레']);
});

test('홀수 단가 × 반 마(1.5마 × 3,333원): 상인 수락이 200이고 주문 금액은 견적 금액(정수 5,000원)과 같다', async () => {
  const w = setup();
  // amount 4999.5는 고치기 전 계산이 저장했을 값이다. 수락은 lineAmount로 다시 계산한다
  const { q, order } = await acceptedQuote(w, { buyMa: 1.5, pricePerMa: 3333, amount: 4999.5 });
  assert.deepEqual([q.final!.amount, order.totalAmount, order.items[0].amount], [5000, 5000, 5000]);
});

test('홀수 단가 × 반 마: 재제안(1.5마, 3,333원)을 손님이 수락하면 200이고 주문 금액은 견적 최종 금액과 같다', async () => {
  const w = setup();
  await w.repo.insertQuote(contractQuote('QODD001', { userId: 'c1', storeId: 'S01', sessionId: 'so' }));
  const c = await w.quote('POST', '/quotes/QODD001/merchant', 'm1', { kind: 'counter', buyMa: 1.5, pricePerMa: 3333, reason: '기타', readyIn: '오늘' });
  assert.equal(c.status, 200, JSON.stringify(c.json));
  assert.equal(c.json.counterAmount, 5000, '상인 화면에 보일 재제안 금액도 같은 정수');
  // 이 시험에는 LLM이 없어 설명은 코드 문장으로 돌아간다(로그 한 줄은 모아 버린다). 그 문장과 diff의 금액도 같은 정수
  const { result: ex } = await quiet(() => w.quote('GET', '/quotes/QODD001/explain', 'c1'));
  assert.equal(ex.json.diff.newAmount, 5000);
  assert.ok(ex.json.text.includes('5,000원'), ex.json.text);
  const r = await w.quote('POST', '/quotes/QODD001/customer', 'c1', { decision: 'accept' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const q = (await w.repo.getQuote('QODD001'))!;
  const order = (await w.repo.getOrder(r.json.orderId))!;
  assert.deepEqual([q.final!.amount, order.totalAmount], [5000, 5000]);
  assert.equal((await w.quote('GET', '/quotes', 'm1')).json.find((x: any) => x.id === 'QODD001').counterAmount, undefined, '재제안 상태가 아니면 없다');
});

test('수락하는 사이 견적이 바뀌면 409이고 방금 만든 주문은 cancelled가 된다', async () => {
  const w = setup();
  const q = contractQuote('QRACE01', { userId: 'c1', storeId: 'S01', sessionId: 'sr' });
  await w.repo.insertQuote(q);
  await w.repo.updateQuote(q.id, 'requested', { ...q, status: 'cancelled' });
  const racing: Repo = { ...w.repo, getQuote: async () => structuredClone(q) };
  const app = createQuoteApp({ ...w.deps, repo: racing });
  const r = await app({ method: 'POST', path: `/quotes/${q.id}/merchant`, token: 'm1', body: { kind: 'accept', readyIn: '오늘' } }) as Res;
  assert.deepEqual([r.status, r.json.error], [409, '이미 처리된 요청이에요']);
  const orders = await w.repo.listOrders({ userId: 'c1' });
  assert.equal(orders.length, 1);
  assert.equal(orders[0].status, 'cancelled');
  assert.equal((await w.repo.getQuote(q.id))?.status, 'cancelled');
});

test('orderFromQuote: final 금액이 양의 정수가 아니면 던진다', () => {
  const q = contractQuote('QX', { status: 'awaiting_payment', final: { buyMa: 2, pricePerMa: 5000, amount: 10000, readyIn: '' } });
  const o = orderFromQuote(q, { order: 'OAAAAAAAAAAAA', item: 'IAAAAAAAAAAAA' }, NOW);
  assert.equal(o.items[0].readyIn, undefined, '빈 준비 예상일은 넣지 않는다');
  for (const amount of [0, -1, 10000.5, NaN]) {
    assert.throws(() => orderFromQuote({ ...q, final: { ...q.final!, amount } }, { order: 'OAAAAAAAAAAAA', item: 'IAAAAAAAAAAAA' }, NOW));
  }
  assert.throws(() => orderFromQuote({ ...q, final: undefined }, { order: 'OAAAAAAAAAAAA', item: 'IAAAAAAAAAAAA' }, NOW));
  for (let i = 0; i < 100; i++) { assert.match(newOrderId(), ORDER_ID); assert.match(newItemId(), ITEM_ID); }
});

// ───────── 결제 승인 ─────────

test('결제 승인: 주문이 paid, 줄이 preparing, 견적이 preparing이 된다', async () => {
  const w = setup();
  const { q, order } = await acceptedQuote(w);
  const r = await w.shop('POST', '/payments/confirm', 'c1', confirmBody(order));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.ok, true);
  assert.equal(r.json.order.status, 'paid');
  assert.deepEqual(w.toss.calls.confirm, [{ paymentKey: 'pk_' + order.id, orderId: order.id, amount: 10000, idempotencyKey: `confirm-${order.id}-pk_${order.id}` }]);
  const after = (await w.repo.getOrder(order.id))!;
  assert.equal(after.status, 'paid');
  assert.deepEqual(after.items.map(i => i.prepStatus), ['preparing']);
  assert.equal((await w.repo.getQuote(q.id))?.status, 'preparing');
  const p = (await w.repo.getPayment(order.id))!;
  assert.deepEqual([p.paymentKey, p.amount, p.refundedAmount, p.status, p.method, p.approvedAt], ['pk_' + order.id, 10000, 0, 'done', '카드', '2026-12-15T10:05:00+09:00']);
  assert.deepEqual(p.raw, { paymentKey: 'pk_' + order.id, status: 'DONE' });
});

test('금액이 다르면 400이고 토스를 부르지 않는다', async () => {
  const w = setup();
  const { order } = await acceptedQuote(w);
  const r = await w.shop('POST', '/payments/confirm', 'c1', confirmBody(order, { amount: 9000 }));
  assert.deepEqual([r.status, r.json.error], [400, '결제 금액이 주문과 달라요']);
  assert.equal(w.toss.calls.confirm.length, 0);
  assert.equal((await w.repo.getOrder(order.id))?.status, 'pending_payment');
});

test('금액이 소수·음수·0·글자이거나 orderId 모양이 틀리면 400이고 토스를 부르지 않는다', async () => {
  const w = setup();
  const { order } = await acceptedQuote(w);
  for (const amount of [10000.5, -10000, 0, '10000']) {
    assert.equal((await w.shop('POST', '/payments/confirm', 'c1', confirmBody(order, { amount }))).status, 400, String(amount));
  }
  for (const orderId of ['O1', 'O한글주문번호입니다', 'O'.repeat(65)]) {
    assert.equal((await w.shop('POST', '/payments/confirm', 'c1', confirmBody(order, { orderId }))).status, 400, orderId);
  }
  assert.equal((await w.shop('POST', '/payments/confirm', 'c1', confirmBody(order, { paymentKey: '' }))).status, 400);
  assert.equal(w.toss.calls.confirm.length, 0);
});

test('같은 paymentKey로 두 번 승인하면 두 번째도 200이고 토스는 한 번만 부른다', async () => {
  const w = setup();
  const { order } = await acceptedQuote(w);
  assert.equal((await w.shop('POST', '/payments/confirm', 'c1', confirmBody(order))).status, 200);
  const again = await w.shop('POST', '/payments/confirm', 'c1', confirmBody(order));
  assert.equal(again.status, 200);
  assert.deepEqual([again.json.ok, again.json.order.status], [true, 'paid']);
  assert.equal(w.toss.calls.confirm.length, 1);
});

test('이미 결제된 주문을 다른 paymentKey로 승인하면 409이고 토스를 부르지 않는다', async () => {
  const w = setup();
  const { order } = await paidQuote(w);
  const r = await w.shop('POST', '/payments/confirm', 'c1', confirmBody(order, { paymentKey: 'pk_other' }));
  assert.deepEqual([r.status, r.json.error], [409, '이미 결제된 주문이에요']);
  assert.equal(w.toss.calls.confirm.length, 1);
});

test('토스 승인이 실패하면 402이고 주문은 pending_payment 그대로다', async () => {
  const w = setup();
  const { q, order } = await acceptedQuote(w);
  w.toss.results.confirm.push({ ok: false, code: 'REJECT_CARD_PAYMENT', message: '한도초과 혹은 잔액부족으로 결제에 실패했습니다.' });
  const r = await w.shop('POST', '/payments/confirm', 'c1', confirmBody(order));
  assert.deepEqual([r.status, r.json.error], [402, '한도초과 혹은 잔액부족으로 결제에 실패했습니다.']);
  assert.deepEqual(await w.repo.getOrder(order.id), order);
  assert.equal(await w.repo.getPayment(order.id), undefined);
  assert.equal((await w.repo.getQuote(q.id))?.status, 'awaiting_payment');
});

test('남의 주문이나 없는 주문을 승인하면 404이고 토스를 부르지 않는다', async () => {
  const w = setup();
  const { order } = await acceptedQuote(w);
  const r = await w.shop('POST', '/payments/confirm', 'c2', confirmBody(order));
  assert.deepEqual([r.status, r.json.error], [404, '주문을 찾지 못했어요']);
  assert.equal((await w.shop('POST', '/payments/confirm', 'c1', confirmBody(order, { orderId: 'OZZZZZZZZZZZZ' }))).status, 404);
  assert.equal((await w.shop('POST', '/payments/confirm', 'm1', confirmBody(order))).status, 404);
  assert.equal(w.toss.calls.confirm.length, 0);
});

// 결제 줄 없이 취소된 주문: 앞선 승인이 돈을 받고 저장하지 못했을 수 있다. 같은 키로 승인해 보고, 돈이 움직였으면 전액 취소한다
const NOT_PAID_AT_TOSS = { ok: false as const, code: 'NOT_FOUND_PAYMENT_SESSION', message: '결제 시간이 만료되어 결제 진행 데이터가 존재하지 않습니다.' };

test('결제 줄 없이 취소된 견적 주문을 승인하면: 같은 키로 승인하고, 돈이 움직였으면 결제 줄을 남기고 전액 취소한 뒤 409', async () => {
  const w = setup();
  const { q, order } = await acceptedQuote(w);
  assert.equal((await w.shop('POST', `/orders/${order.id}/cancel`, 'c1')).status, 200);
  const r = await w.shop('POST', '/payments/confirm', 'c1', confirmBody(order));
  assert.deepEqual([r.status, r.json.error], [409, '주문이 이미 취소됐어요. 결제는 취소했어요']);
  assert.deepEqual(w.toss.calls.confirm, [{ paymentKey: 'pk_' + order.id, orderId: order.id, amount: order.totalAmount, idempotencyKey: `confirm-${order.id}-pk_${order.id}` }]);
  assert.deepEqual(w.toss.calls.cancel, [{ paymentKey: 'pk_' + order.id, cancelAmount: order.totalAmount, cancelReason: '주문이 취소됐어요', idempotencyKey: `cancel-${order.id}` }]);
  const p = (await w.repo.getPayment(order.id))!;
  assert.deepEqual([p.paymentKey, p.amount, p.refundedAmount, p.status], ['pk_' + order.id, order.totalAmount, order.totalAmount, 'cancelled']);
  const after = (await w.repo.getOrder(order.id))!;
  assert.deepEqual([after.status, after.items.map(i => i.prepStatus)], ['cancelled', ['pending']]);
  assert.equal((await w.repo.getQuote(q.id))?.status, 'cancelled');
  // 다시 눌러도(결제 줄이 생겼다) 토스를 다시 부르지 않는다
  const again = await w.shop('POST', '/payments/confirm', 'c1', confirmBody(order));
  assert.deepEqual([again.status, again.json.error], [409, '이미 결제됐거나 취소된 주문이에요']);
  assert.deepEqual([w.toss.calls.confirm.length, w.toss.calls.cancel.length], [1, 1]);
});

test('결제 줄 없이 취소된 장바구니 주문(결제하기를 다시 눌러 취소됨)도 같다: 상품을 다시 보지 않고 승인·전액 취소, 주문 내역에 환불 금액', async () => {
  const w = setup();
  const first = await cartOrder(w);
  assert.equal((await w.shop('POST', '/orders', 'c1')).status, 200);
  assert.equal((await w.repo.getOrder(first.id))?.status, 'cancelled');
  await w.repo.updateProduct('P001', 'S01', { status: 'hidden' });   // 다시 보기를 했다면 409(problems)였을 것
  const r = await w.shop('POST', '/payments/confirm', 'c1', confirmBody(first));
  assert.deepEqual([r.status, r.json.error], [409, '주문이 이미 취소됐어요. 결제는 취소했어요']);
  assert.deepEqual(w.toss.calls.confirm.map(c => [c.idempotencyKey, c.amount]), [[`confirm-${first.id}-pk_${first.id}`, first.totalAmount]]);
  assert.deepEqual(w.toss.calls.cancel.map(c => [c.cancelAmount, c.idempotencyKey]), [[first.totalAmount, `cancel-${first.id}`]]);
  const mine = (await w.shop('GET', '/orders', 'c1')).json.find((o: any) => o.id === first.id);
  assert.deepEqual([mine.status, mine.refundedAmount], ['cancelled', first.totalAmount]);
  assert.deepEqual(await cartIds(w), ['P001', 'P003'], '장바구니는 건드리지 않는다');
});

test('결제 줄 없이 취소된 주문: 토스가 승인하지 않으면 409(지금과 같음)이고 결제 줄이 없다 (견적·장바구니)', async () => {
  for (const kind of ['quote', 'cart'] as const) {
    const w = setup();
    const order = kind === 'quote' ? (await acceptedQuote(w)).order : await cartOrder(w);
    assert.equal((await w.shop('POST', `/orders/${order.id}/cancel`, 'c1')).status, 200);
    w.toss.results.confirm.push(NOT_PAID_AT_TOSS);
    const r = await w.shop('POST', '/payments/confirm', 'c1', confirmBody(order));
    assert.deepEqual([r.status, r.json.error], [409, '이미 결제됐거나 취소된 주문이에요'], kind);
    assert.equal(w.toss.calls.confirm.length, 1);
    assert.equal(w.toss.calls.cancel.length, 0);
    assert.equal(await w.repo.getPayment(order.id), undefined);
  }
});

test('결제 줄 없이 취소된 주문: 승인 결과를 알 수 없으면 402이고 로그를 한 번 남긴다', async () => {
  const w = setup();
  const { order } = await acceptedQuote(w);
  await w.shop('POST', `/orders/${order.id}/cancel`, 'c1');
  w.toss.results.confirm.push({ ok: false, code: 'NETWORK', message: '결제 서버에 연결하지 못했어요' });
  const { result: r, logs } = await quiet(() => w.shop('POST', '/payments/confirm', 'c1', confirmBody(order)));
  assert.deepEqual([r.status, r.json.error], [402, '결제 서버에 연결하지 못했어요']);
  assert.equal(logs.length, 1);
  assert.ok(logs[0].includes('승인 결과를 알 수 없어요') && logs[0].includes(order.id) && logs[0].includes('NETWORK'), logs[0]);
  assert.equal(await w.repo.getPayment(order.id), undefined);
});

test('결제 줄 없이 취소된 주문: 남의 주문이면 404, 금액이 다르면 400이고 토스를 부르지 않는다 (견적·장바구니)', async () => {
  for (const kind of ['quote', 'cart'] as const) {
    const w = setup();
    const order = kind === 'quote' ? (await acceptedQuote(w)).order : await cartOrder(w);
    await w.shop('POST', `/orders/${order.id}/cancel`, 'c1');
    const other = await w.shop('POST', '/payments/confirm', 'c2', confirmBody(order));
    assert.deepEqual([other.status, other.json.error], [404, '주문을 찾지 못했어요'], kind);
    const wrong = await w.shop('POST', '/payments/confirm', 'c1', confirmBody(order, { amount: order.totalAmount + 1 }));
    assert.deepEqual([wrong.status, wrong.json.error], [400, '결제 금액이 주문과 달라요'], kind);
    assert.deepEqual([w.toss.calls.confirm.length, w.toss.calls.cancel.length], [0, 0]);
  }
});

test('결제 줄 없이 취소된 주문: 그 결제 취소가 실패하면 500이고 로그를 남긴다 (결제 줄은 남는다)', async () => {
  const w = setup();
  const { order } = await acceptedQuote(w);
  await w.shop('POST', `/orders/${order.id}/cancel`, 'c1');
  w.toss.results.cancel.push({ ok: false, code: 'NETWORK', message: '결제 서버에 연결하지 못했어요' });
  const { result: r, logs } = await quiet(() => w.shop('POST', '/payments/confirm', 'c1', confirmBody(order)));
  assert.deepEqual([r.status, r.json.error], [500, '결제는 됐지만 주문을 마치지 못했어요. 가게에 문의해 주세요']);
  assert.ok(logs.some(l => l.includes(order.id)));
  const p = (await w.repo.getPayment(order.id))!;
  assert.deepEqual([p.refundedAmount, p.status], [0, 'done']);
});

test('결제 줄 없이 취소된 주문: 승인 뒤 insertPayment가 false(같은 키의 다른 요청이 먼저 넣음)면 취소하지 않고 409 "주문이 이미 취소됐어요"', async () => {
  const w = setup(r => ({ ...r, insertPayment: async p => { await r.insertPayment(p); return false; } }));
  const { order } = await acceptedQuote(w);
  await w.shop('POST', `/orders/${order.id}/cancel`, 'c1');
  const r = await w.shop('POST', '/payments/confirm', 'c1', confirmBody(order));
  assert.deepEqual([r.status, r.json.error], [409, '주문이 이미 취소됐어요']);
  assert.equal(w.toss.calls.cancel.length, 0, '환불은 결제 줄을 넣은 쪽이 한다');
});

test('결제 줄이 있는 취소된 주문(품절로 전액 환불)은 지금처럼 409이고 토스를 부르지 않는다', async () => {
  const w = setup();
  const { order } = await paidQuote(w);
  assert.equal((await w.shop('POST', `/order-items/${order.items[0].id}/soldout`, 'm1')).status, 200);
  assert.equal((await w.repo.getOrder(order.id))?.status, 'cancelled');
  const r = await w.shop('POST', '/payments/confirm', 'c1', confirmBody(order));
  assert.deepEqual([r.status, r.json.error], [409, '이미 결제됐거나 취소된 주문이에요']);
  assert.deepEqual([w.toss.calls.confirm.length, w.toss.calls.cancel.length], [1, 1]);
});

test('견적이 다른 주문을 가리키는 결제 대기 주문은 결제하지 않는다 (409, 토스를 부르지 않는다)', async () => {
  const w = setup();
  const { q, order } = await acceptedQuote(w);
  await w.repo.updateQuote(q.id, 'awaiting_payment', { ...q, orderId: 'OOTHER0000000' });
  const r = await w.shop('POST', '/payments/confirm', 'c1', confirmBody(order));
  assert.equal(r.status, 409);
  assert.equal(w.toss.calls.confirm.length, 0);
});

test('승인 뒤 insertPayment가 false(같은 키로 동시 승인이 이겼다)면 아무것도 취소하지 않고 결제된 것으로 답한다', async () => {
  const w = setup(r => ({
    ...r,
    // 이긴 쪽이 결제 줄만 넣고 아직 주문 상태를 바꾸지 못한 순간
    insertPayment: async p => { await r.insertPayment(p); return false; },
  }));
  const { q, order } = await acceptedQuote(w);
  const res = await w.shop('POST', '/payments/confirm', 'c1', confirmBody(order));
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.order.status, 'paid');
  assert.equal(w.toss.calls.cancel.length, 0);
  assert.deepEqual((await w.repo.getOrder(order.id))?.items.map(i => i.prepStatus), ['preparing']);
  assert.equal((await w.repo.getQuote(q.id))?.status, 'preparing');
});

test('승인 뒤 insertPayment가 false인데 저장된 결제 키가 다르면 409이고 취소하지 않으며 로그를 남긴다', async () => {
  const w = setup(r => ({
    ...r,
    insertPayment: async p => { await r.insertPayment({ ...p, paymentKey: 'pk_winner' }); return false; },
  }));
  const { order } = await acceptedQuote(w);
  const { result: res, logs } = await quiet(() => w.shop('POST', '/payments/confirm', 'c1', confirmBody(order)));
  assert.deepEqual([res.status, res.json.error], [409, '이미 결제된 주문이에요']);
  assert.equal(w.toss.calls.cancel.length, 0);
  assert.ok(logs.some(l => l.includes(order.id)), logs.join('\n'));
});

test('승인 사이에 손님이 주문을 취소했으면 결제를 전액 취소하고 409', async () => {
  const w = setup(r => ({
    ...r,
    updateOrderStatus: async (id, expect, next) => {
      if (expect === 'pending_payment' && next === 'paid') await r.updateOrderStatus(id, 'pending_payment', 'cancelled');
      return r.updateOrderStatus(id, expect, next);
    },
  }));
  const { order } = await acceptedQuote(w);
  const res = await w.shop('POST', '/payments/confirm', 'c1', confirmBody(order));
  assert.deepEqual([res.status, res.json.error], [409, '주문이 이미 취소됐어요. 결제는 취소했어요']);
  assert.deepEqual(w.toss.calls.cancel, [{ paymentKey: 'pk_' + order.id, cancelAmount: 10000, cancelReason: '주문이 취소됐어요', idempotencyKey: `cancel-${order.id}` }]);
  const p = (await w.repo.getPayment(order.id))!;
  assert.deepEqual([p.refundedAmount, p.status], [10000, 'cancelled']);
  assert.equal((await w.repo.getOrder(order.id))?.status, 'cancelled');
});

test('그 결제 취소마저 실패하면 500이고 로그를 남긴다 (결제 줄은 남는다)', async () => {
  const w = setup(r => ({
    ...r,
    updateOrderStatus: async (id, expect, next) => {
      if (expect === 'pending_payment' && next === 'paid') await r.updateOrderStatus(id, 'pending_payment', 'cancelled');
      return r.updateOrderStatus(id, expect, next);
    },
  }));
  const { order } = await acceptedQuote(w);
  w.toss.results.cancel.push({ ok: false, code: 'NETWORK', message: '결제 서버에 연결하지 못했어요' });
  const { result: res, logs } = await quiet(() => w.shop('POST', '/payments/confirm', 'c1', confirmBody(order)));
  assert.deepEqual([res.status, res.json.error], [500, '결제는 됐지만 주문을 마치지 못했어요. 가게에 문의해 주세요']);
  assert.ok(logs.some(l => l.includes(order.id)));
  const p = (await w.repo.getPayment(order.id))!;
  assert.deepEqual([p.refundedAmount, p.status], [0, 'done']);
});

test('승인 뒤 줄 바꾸기가 한 번 실패하면 500, 다시 승인하면 200이고 모두 맞으며 토스는 한 번만 부른다', async () => {
  let failOnce = true;
  const w = setup(r => ({
    ...r,
    updateOrderItems: async (...a) => {
      if (failOnce) { failOnce = false; throw new Error('db down'); }
      return r.updateOrderItems(...a);
    },
  }));
  const { q, order } = await acceptedQuote(w);
  const { result: first } = await quiet(() => w.shop('POST', '/payments/confirm', 'c1', confirmBody(order)));
  assert.equal(first.status, 500);
  assert.equal((await w.repo.getOrder(order.id))?.status, 'paid');
  assert.deepEqual((await w.repo.getOrder(order.id))?.items.map(i => i.prepStatus), ['pending']);
  assert.equal((await w.repo.getQuote(q.id))?.status, 'awaiting_payment');
  const again = await w.shop('POST', '/payments/confirm', 'c1', confirmBody(order));
  assert.equal(again.status, 200);
  assert.deepEqual(again.json.order.items.map((i: any) => i.prepStatus), ['preparing']);
  assert.equal((await w.repo.getQuote(q.id))?.status, 'preparing');
  assert.equal(w.toss.calls.confirm.length, 1);
});

test('승인 결과를 알 수 없으면(NETWORK·BAD_RESPONSE) 402이고 주문 번호와 코드를 로그에 남긴다', async () => {
  for (const code of ['NETWORK', 'BAD_RESPONSE']) {
    const w = setup();
    const { order } = await acceptedQuote(w);
    w.toss.results.confirm.push({ ok: false, code, message: '결제 서버에 연결하지 못했어요' });
    const { result: r, logs } = await quiet(() => w.shop('POST', '/payments/confirm', 'c1', confirmBody(order)));
    assert.equal(r.status, 402);
    assert.equal(logs.length, 1);
    assert.ok(logs[0].includes('승인 결과를 알 수 없어요') && logs[0].includes(order.id) && logs[0].includes(code), logs[0]);
  }
  // 카드 거절처럼 결과가 분명한 실패는 로그를 남기지 않는다
  const w = setup();
  const { order } = await acceptedQuote(w);
  w.toss.results.confirm.push({ ok: false, code: 'REJECT_CARD_PAYMENT', message: '거절' });
  const { logs } = await quiet(() => w.shop('POST', '/payments/confirm', 'c1', confirmBody(order)));
  assert.deepEqual(logs, []);
});

test('승인 뒤 insertPayment가 던지면 500이고 로그에는 paymentKey 끝 6자만 남긴다', async () => {
  const w = setup(r => ({ ...r, insertPayment: async () => { throw new Error('db down'); } }));
  const { order } = await acceptedQuote(w);
  const key = 'pk_secretpart_ABC123';
  const { result: r, logs } = await quiet(() => w.shop('POST', '/payments/confirm', 'c1', confirmBody(order, { paymentKey: key })));
  assert.equal(r.status, 500);
  assert.equal(logs.length, 1, logs.join('\n'));
  assert.ok(logs[0].includes(order.id) && logs[0].includes('ABC123'), logs[0]);
  assert.ok(!logs[0].includes('secretpart'), logs[0]);
  assert.equal((await w.repo.getOrder(order.id))?.status, 'pending_payment');
});

test('paymentKey는 영문·숫자·-·_ 1~200자만 받는다 (400, 토스를 부르지 않는다)', async () => {
  const w = setup();
  const { order } = await acceptedQuote(w);
  for (const paymentKey of ['..', 'pk/../x', 'pk\nx', 'pk x', 'a'.repeat(201)]) {
    assert.equal((await w.shop('POST', '/payments/confirm', 'c1', confirmBody(order, { paymentKey }))).status, 400, JSON.stringify(paymentKey));
  }
  assert.equal(w.toss.calls.confirm.length, 0);
});

// ───────── 결제 전 취소 ─────────

test('결제 전 취소하면 주문과 견적이 cancelled가 된다', async () => {
  const w = setup();
  const { q, order } = await acceptedQuote(w);
  assert.equal((await w.shop('POST', `/orders/${order.id}/cancel`, 'c2')).status, 404);
  assert.equal((await w.shop('POST', `/orders/${order.id}/cancel`, 'm1')).status, 404);
  assert.equal((await w.shop('POST', '/orders/OZZZZZZZZZZZZ/cancel', 'c1')).status, 404);
  const r = await w.shop('POST', `/orders/${order.id}/cancel`, 'c1');
  assert.equal(r.status, 200);
  assert.equal(r.json.order.status, 'cancelled');
  assert.equal((await w.repo.getOrder(order.id))?.status, 'cancelled');
  assert.equal((await w.repo.getQuote(q.id))?.status, 'cancelled');
  const twice = await w.shop('POST', `/orders/${order.id}/cancel`, 'c1');
  assert.deepEqual([twice.status, twice.json.error], [409, '이미 결제됐거나 취소된 주문이에요']);
});

test('결제된 주문은 결제 전 취소가 안 된다 (409)', async () => {
  const w = setup();
  const { q, order } = await paidQuote(w);
  const r = await w.shop('POST', `/orders/${order.id}/cancel`, 'c1');
  assert.deepEqual([r.status, r.json.error], [409, '이미 결제됐거나 취소된 주문이에요']);
  assert.equal((await w.repo.getOrder(order.id))?.status, 'paid');
  assert.equal((await w.repo.getQuote(q.id))?.status, 'preparing');
});

test('결제 줄이 이미 있는 결제 대기 주문은 취소하지 않는다 (승인이 진행 중)', async () => {
  const w = setup();
  const { order } = await acceptedQuote(w);
  await w.repo.insertPayment({ orderId: order.id, paymentKey: 'pk', amount: order.totalAmount, refundedAmount: 0, status: 'done', method: '카드', approvedAt: '', raw: {} });
  assert.equal((await w.shop('POST', `/orders/${order.id}/cancel`, 'c1')).status, 409);
  assert.equal((await w.repo.getOrder(order.id))?.status, 'pending_payment');
});

// ───────── 준비 완료 ─────────

test('준비 완료: 줄이 ready, 견적이 ready', async () => {
  const w = setup();
  const { q, order } = await paidQuote(w);
  const itemId = order.items[0].id;
  assert.equal((await w.shop('POST', `/order-items/${itemId}/ready`, 'c1')).status, 403);
  assert.equal((await w.shop('POST', `/order-items/${itemId}/ready`, 'm2')).status, 404);
  assert.equal((await w.shop('POST', '/order-items/IZZZZZZZZZZZZ/ready', 'm1')).status, 404);
  const r = await w.shop('POST', `/order-items/${itemId}/ready`, 'm1');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.order.items.map((i: any) => i.prepStatus), ['ready']);
  assert.equal('userId' in r.json.order, false);
  assert.deepEqual((await w.repo.getOrder(order.id))?.items.map(i => i.prepStatus), ['ready']);
  assert.equal((await w.repo.getQuote(q.id))?.status, 'ready');
  assert.equal((await w.shop('POST', `/order-items/${itemId}/ready`, 'm1')).status, 409);
});

test('결제 전 줄은 준비 완료로 바꿀 수 없다 (409)', async () => {
  const w = setup();
  const { order } = await acceptedQuote(w);
  assert.equal((await w.shop('POST', `/order-items/${order.items[0].id}/ready`, 'm1')).status, 409);
  assert.deepEqual((await w.repo.getOrder(order.id))?.items.map(i => i.prepStatus), ['pending']);
});

// ───────── 품절 취소 ─────────

test('품절 취소: 토스 취소 금액은 줄 금액, 줄 cancelled, 환불 금액 기록, 상품 품절, 주문 cancelled, 견적 불가(품절)', async () => {
  const w = setup();
  const { q, order } = await paidQuote(w);
  const it = order.items[0];
  const r = await w.shop('POST', `/order-items/${it.id}/soldout`, 'm1');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(w.toss.calls.cancel, [{ paymentKey: 'pk_' + order.id, cancelAmount: it.amount, cancelReason: '품절', idempotencyKey: `soldout-${it.id}` }]);
  const after = (await w.repo.getOrder(order.id))!;
  assert.deepEqual(after.items.map(i => i.prepStatus), ['cancelled']);
  assert.equal(after.status, 'cancelled');
  const p = (await w.repo.getPayment(order.id))!;
  assert.deepEqual([p.refundedAmount, p.status], [it.amount, 'cancelled']);
  assert.equal((await w.repo.getProduct('P001'))?.inStock, false);
  const q2 = (await w.repo.getQuote(q.id))!;
  assert.deepEqual([q2.status, q2.merchant], ['rejected', { kind: 'reject', reason: '품절' }]);
  assert.equal((await w.shop('POST', `/order-items/${it.id}/soldout`, 'm1')).status, 409);
  assert.equal(w.toss.calls.cancel.length, 1);
});

test('품절 취소: 여러 가게 주문의 한 줄만 취소하면 주문은 paid, 결제는 부분 취소', async () => {
  const w = setup();
  const o = await paidCartOrder(w);
  const r = await w.shop('POST', `/order-items/${o.items[1].id}/soldout`, 'm2');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.order.items.map((i: any) => i.id), [o.items[1].id], '상인은 자기 가게 줄만 본다');
  assert.equal(w.toss.calls.cancel[0].cancelAmount, 3000);
  const after = (await w.repo.getOrder(o.id))!;
  assert.deepEqual([after.status, after.items.map(i => i.prepStatus)], ['paid', ['preparing', 'cancelled']]);
  const p = (await w.repo.getPayment(o.id))!;
  assert.deepEqual([p.refundedAmount, p.status], [3000, 'partial_cancelled']);
  assert.equal((await w.repo.getProduct('P003'))?.inStock, false);
  assert.equal((await w.repo.getProduct('P001'))?.inStock, true);
});

test('토스 취소가 실패하면 502이고 줄은 preparing 그대로, 상품은 재고 있음 그대로다', async () => {
  const w = setup();
  const { q, order } = await paidQuote(w);
  w.toss.results.cancel.push({ ok: false, code: 'NOT_CANCELABLE_PAYMENT', message: '취소 할 수 없는 결제 입니다.' });
  const r = await w.shop('POST', `/order-items/${order.items[0].id}/soldout`, 'm1');
  assert.deepEqual([r.status, r.json.error], [502, '취소 할 수 없는 결제 입니다.']);
  assert.deepEqual(await w.repo.getOrder(order.id), order);
  assert.equal((await w.repo.getProduct('P001'))?.inStock, true);
  assert.deepEqual([(await w.repo.getPayment(order.id))?.refundedAmount], [0]);
  assert.equal((await w.repo.getQuote(q.id))?.status, 'preparing');
});

test('품절 환불 결과를 알 수 없으면(NETWORK·BAD_RESPONSE) 502, 줄은 preparing으로 되돌리고 로그를 한 번 남긴다', async () => {
  for (const code of ['NETWORK', 'BAD_RESPONSE']) {
    const w = setup();
    const { order } = await paidQuote(w);
    const item = order.items[0];
    w.toss.results.cancel.push({ ok: false, code, message: '결제 서버에 연결하지 못했어요' });
    const { result: r, logs } = await quiet(() => w.shop('POST', `/order-items/${item.id}/soldout`, 'm1'));
    assert.deepEqual([r.status, r.json.error], [502, '결제 서버에 연결하지 못했어요']);
    assert.equal(logs.length, 1, logs.join('\n'));
    assert.ok(logs[0].includes('품절 환불 결과를 알 수 없어요') && logs[0].includes(item.id) && logs[0].includes(code), logs[0]);
    assert.deepEqual((await w.repo.getOrder(order.id))?.items.map(i => i.prepStatus), ['preparing']);
  }
  // 결과가 분명한 실패는 로그를 남기지 않는다
  const w = setup();
  const { order } = await paidQuote(w);
  w.toss.results.cancel.push({ ok: false, code: 'NOT_CANCELABLE_PAYMENT', message: '취소 할 수 없는 결제 입니다.' });
  const { logs } = await quiet(() => w.shop('POST', `/order-items/${order.items[0].id}/soldout`, 'm1'));
  assert.deepEqual(logs, []);
});

test('다른 가게 상인이 품절 취소를 누르면 404, 손님이면 403', async () => {
  const w = setup();
  const { order } = await paidQuote(w);
  const r = await w.shop('POST', `/order-items/${order.items[0].id}/soldout`, 'm2');
  assert.deepEqual([r.status, r.json.error], [404, '주문 줄을 찾지 못했어요']);
  assert.equal((await w.shop('POST', `/order-items/${order.items[0].id}/soldout`, 'c1')).status, 403);
  assert.equal(w.toss.calls.cancel.length, 0);
  assert.deepEqual(await w.repo.getOrder(order.id), order);
});

test('결제 전 줄은 품절 취소할 수 없다 (409, 토스를 부르지 않는다)', async () => {
  const w = setup();
  const { order } = await acceptedQuote(w);
  assert.equal((await w.shop('POST', `/order-items/${order.items[0].id}/soldout`, 'm1')).status, 409);
  assert.equal(w.toss.calls.cancel.length, 0);
});

test('품절 취소가 동시에 두 번이면 토스는 한 번만 부르고 환불도 한 번만 기록한다', async () => {
  const w = setup();
  const o = await paidCartOrder(w);
  const path = `/order-items/${o.items[0].id}/soldout`;
  const rs = await Promise.all([w.shop('POST', path, 'm1'), w.shop('POST', path, 'm1')]);
  assert.deepEqual(rs.map(r => r.status).sort(), [200, 409]);
  assert.equal(rs.find(r => r.status === 409)?.json.error, '이미 처리된 요청이에요');
  assert.equal(w.toss.calls.cancel.length, 1);
  assert.equal((await w.repo.getPayment(o.id))?.refundedAmount, 10000);
});

test('품절 취소의 토스 취소가 도는 사이 준비 완료를 누르면 준비 완료가 409이고 환불은 한 번 기록된다', async () => {
  const w = setup();
  const { q, order } = await paidQuote(w);
  const it = order.items[0];
  const cancel = w.toss.cancel;
  let ready: Res | undefined;
  w.toss.cancel = async a => {
    ready = await w.shop('POST', `/order-items/${it.id}/ready`, 'm1');   // 토스 응답을 기다리는 사이
    return cancel(a);
  };
  const r = await w.shop('POST', `/order-items/${it.id}/soldout`, 'm1');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual([ready?.status, ready?.json.error], [409, '이미 처리된 요청이에요']);
  assert.equal(w.toss.calls.cancel.length, 1);
  assert.deepEqual((await w.repo.getOrder(order.id))?.items.map(i => i.prepStatus), ['cancelled']);
  assert.equal((await w.repo.getPayment(order.id))?.refundedAmount, it.amount);
  assert.equal((await w.repo.getQuote(q.id))?.status, 'rejected');
});

test('준비 완료가 먼저면 품절 취소는 409이고 토스를 부르지 않는다', async () => {
  const w = setup();
  const { q, order } = await paidQuote(w);
  const it = order.items[0];
  assert.equal((await w.shop('POST', `/order-items/${it.id}/ready`, 'm1')).status, 200);
  const r = await w.shop('POST', `/order-items/${it.id}/soldout`, 'm1');
  assert.deepEqual([r.status, r.json.error], [409, '이미 처리된 요청이에요']);
  assert.equal(w.toss.calls.cancel.length, 0);
  assert.deepEqual((await w.repo.getOrder(order.id))?.items.map(i => i.prepStatus), ['ready']);
  assert.equal((await w.repo.getPayment(order.id))?.refundedAmount, 0);
  assert.equal((await w.repo.getQuote(q.id))?.status, 'ready');
  assert.equal((await w.repo.getProduct('P001'))?.inStock, true);
});

test('토스 취소가 실패하고 줄 되돌리기마저 실패하면 500이고 로그를 한 번 남긴다', async () => {
  const w = setup(r => ({
    ...r,
    updateOrderItem: async (id, expect, next) => (expect === 'cancelled' ? false : r.updateOrderItem(id, expect, next)),
  }));
  const o = await paidCartOrder(w);
  w.toss.results.cancel.push({ ok: false, code: 'NOT_CANCELABLE_PAYMENT', message: '취소 할 수 없는 결제 입니다.' });
  const { result: r, logs } = await quiet(() => w.shop('POST', `/order-items/${o.items[0].id}/soldout`, 'm1'));
  assert.deepEqual([r.status, r.json.error], [500, '품절 취소를 마치지 못했어요. 가게 기록을 확인해 주세요']);
  assert.equal(logs.length, 1, logs.join('\n'));
  assert.ok(logs[0].includes(o.items[0].id) && logs[0].includes(o.id) && logs[0].includes('10000') && logs[0].includes('환불은 안 됐어요'), logs[0]);
  assert.equal((await w.repo.getPayment(o.id))?.refundedAmount, 0);
});

test('품절 환불 결과를 알 수 없고 줄 되돌리기마저 실패하면 500, 로그는 두 줄(결과를 모름, 되돌리지 못함)이고 "환불은 안 됐어요"라고 하지 않는다', async () => {
  const w = setup(r => ({
    ...r,
    updateOrderItem: async (id, expect, next) => (expect === 'cancelled' ? false : r.updateOrderItem(id, expect, next)),
  }));
  const o = await paidCartOrder(w);
  w.toss.results.cancel.push({ ok: false, code: 'NETWORK', message: '결제 서버에 연결하지 못했어요' });
  const { result: r, logs } = await quiet(() => w.shop('POST', `/order-items/${o.items[0].id}/soldout`, 'm1'));
  assert.deepEqual([r.status, r.json.error], [500, '품절 취소를 마치지 못했어요. 가게 기록을 확인해 주세요']);
  assert.equal(logs.length, 2, logs.join('\n'));
  assert.ok(logs[0].includes('품절 환불 결과를 알 수 없어요') && logs[0].includes('NETWORK'), logs[0]);
  assert.ok(logs[1].includes('환불 결과는 몰라요') && !logs[1].includes('환불은 안 됐어요'), logs[1]);
});

test('결제 줄이 없는 준비 중 줄은 품절 취소를 되돌리고 500', async () => {
  const w = setup();
  const o = contractOrder('ONOPAY0000001', [{ productId: 'P001', storeId: 'S01', prepStatus: 'preparing' }], { userId: 'c1', status: 'paid' });
  await w.repo.insertOrder(o);
  const { result: r, logs } = await quiet(() => w.shop('POST', `/order-items/${o.items[0].id}/soldout`, 'm1'));
  assert.equal(r.status, 500);
  assert.equal(logs.length, 1);
  assert.equal(w.toss.calls.cancel.length, 0);
  assert.deepEqual((await w.repo.getOrder(o.id))?.items.map(i => i.prepStatus), ['preparing']);
});

test('품절 취소 뒤 단계가 실패하면 500(다시 누르라고 하지 않는다)이고 주문·줄·금액을 로그에 남긴다', async () => {
  const w = setup(r => ({ ...r, updateProduct: async () => { throw new Error('db down'); } }));
  const o = await paidCartOrder(w);
  const { result: r, logs } = await quiet(() => w.shop('POST', `/order-items/${o.items[0].id}/soldout`, 'm1'));
  assert.deepEqual([r.status, r.json.error], [500, '환불은 됐지만 기록을 마치지 못했어요. 가게 기록을 확인해 주세요']);
  assert.equal(logs.length, 1);
  assert.ok(['db down', o.id, o.items[0].id, '10000'].every(x => logs[0].includes(x)), logs[0]);
  assert.deepEqual((await w.repo.getOrder(o.id))?.items.map(i => i.prepStatus), ['cancelled', 'preparing']);
  assert.equal((await w.repo.getPayment(o.id))?.refundedAmount, 10000);
  assert.equal((await w.repo.getProduct('P001'))?.inStock, true);
});

test('토스 설정이 없으면 품절 취소는 503이고 줄은 preparing 그대로다 (토스를 부르지 않는다)', async () => {
  const w = setup();
  const o = await paidCartOrder(w);
  const app = createShopApp({ ...w.deps, toss: notReady() });
  const r = await app({ method: 'POST', path: `/order-items/${o.items[0].id}/soldout`, token: 'm1', body: {} }) as Res;
  assert.equal(r.status, 503);
  assert.deepEqual((await w.repo.getOrder(o.id))?.items.map(i => i.prepStatus), ['preparing', 'preparing']);
  assert.equal(w.toss.calls.cancel.length, 0);
  assert.equal((await w.repo.getPayment(o.id))?.refundedAmount, 0);
});

test('품절 취소에서 getPayment가 던지면 줄은 preparing 그대로다', async () => {
  let fail = false;
  const w = setup(r => ({ ...r, getPayment: async id => { if (fail) throw new Error('db down'); return r.getPayment(id); } }));
  const o = await paidCartOrder(w);
  fail = true;
  const { result: r } = await quiet(() => w.shop('POST', `/order-items/${o.items[0].id}/soldout`, 'm1'));
  assert.equal(r.status, 500);
  assert.deepEqual((await w.repo.getOrder(o.id))?.items.map(i => i.prepStatus), ['preparing', 'preparing']);
  assert.equal(w.toss.calls.cancel.length, 0);
});

test('toss.cancel이 던지면(ok:false가 아니라) 줄을 preparing으로 되돌리고 그 오류를 그대로 답한다', async () => {
  const w = setup();
  const o = await paidCartOrder(w);
  w.toss.cancel = async () => { throw new Error('boom'); };
  const { result: r, logs } = await quiet(() => w.shop('POST', `/order-items/${o.items[0].id}/soldout`, 'm1'));
  assert.equal(r.status, 500);
  assert.ok(logs.some(l => l.includes('boom')));
  assert.deepEqual((await w.repo.getOrder(o.id))?.items.map(i => i.prepStatus), ['preparing', 'preparing']);
  assert.equal((await w.repo.getPayment(o.id))?.refundedAmount, 0);
});

test('한 줄의 토스 취소가 도는 사이 다른 줄 품절이 끝나고 첫 줄이 실패하면 주문은 paid 그대로다', async () => {
  const w = setup();
  const o = await paidCartOrder(w);
  const cancel = w.toss.cancel;
  let other: Res | undefined;
  w.toss.cancel = async a => {
    if (a.idempotencyKey === `soldout-${o.items[0].id}`) {
      other = await w.shop('POST', `/order-items/${o.items[1].id}/soldout`, 'm2');
      return { ok: false, code: 'NOT_CANCELABLE_PAYMENT', message: '취소 할 수 없는 결제 입니다.' };
    }
    return cancel(a);
  };
  const r = await w.shop('POST', `/order-items/${o.items[0].id}/soldout`, 'm1');
  assert.equal(r.status, 502);
  assert.equal(other?.status, 200, JSON.stringify(other?.json));
  const after = (await w.repo.getOrder(o.id))!;
  assert.deepEqual([after.status, after.items.map(i => i.prepStatus)], ['paid', ['preparing', 'cancelled']]);
  assert.equal((await w.repo.getPayment(o.id))?.refundedAmount, o.items[1].amount);
});

test('두 줄을 차례로 모두 품절 취소하면 주문은 cancelled, 결제는 전액 환불', async () => {
  const w = setup();
  const o = await paidCartOrder(w);
  assert.equal((await w.shop('POST', `/order-items/${o.items[0].id}/soldout`, 'm1')).status, 200);
  assert.equal((await w.repo.getOrder(o.id))?.status, 'paid');
  assert.equal((await w.shop('POST', `/order-items/${o.items[1].id}/soldout`, 'm2')).status, 200);
  assert.equal((await w.repo.getOrder(o.id))?.status, 'cancelled');
  const p = (await w.repo.getPayment(o.id))!;
  assert.deepEqual([p.refundedAmount, p.status], [o.totalAmount, 'cancelled']);
});

// ───────── 주문 목록 ─────────

test('GET /orders: 손님은 자기 주문 전부(최근 것이 위), 상인은 결제된 자기 가게 줄만 (손님 번호·다른 가게 줄 없음)', async () => {
  const w = setup();
  const pending = (await acceptedQuote(w)).order;                       // 결제 대기 (S01)
  const cart = await paidCartOrder(w);                                  // 결제됨 (S01 + S02)
  await w.repo.insertOrder(contractOrder('OLATE00000001', [{ productId: 'P003', storeId: 'S02', amount: 3000 }], { userId: 'c1', createdAt: '2026-12-16T00:00:00.000Z' }));
  // 남의 결제 대기 주문: 손님 c1에게도, 상인에게도 보이지 않는다
  await w.repo.insertOrder(contractOrder('OOTHER0000001', [{ productId: 'P001', storeId: 'S01' }], { userId: 'c2', createdAt: '2026-12-14T00:00:00.000Z' }));
  // 결제 뒤 모두 품절로 취소된 주문은 상인 목록에 남는다
  const gone = contractOrder('OGONE00000001', [{ productId: 'P001', storeId: 'S01', prepStatus: 'cancelled' }], { userId: 'c2', status: 'cancelled', createdAt: '2026-12-13T00:00:00.000Z' });
  await w.repo.insertOrder(gone);
  // 결제 전에 취소된 주문은 상인에게 보이지 않는다
  await w.repo.insertOrder(contractOrder('OUNPAID000001', [{ productId: 'P001', storeId: 'S01' }], { userId: 'c2', status: 'cancelled', createdAt: '2026-12-12T00:00:00.000Z' }));

  const mine = await w.shop('GET', '/orders', 'c1');
  assert.equal(mine.status, 200);
  assert.equal(mine.json.length, 3);
  // 최근 것이 위: OLATE(12-16) 다음은 12-15의 둘
  assert.equal(mine.json[0].id, 'OLATE00000001');
  assert.deepEqual(new Set(mine.json.slice(1).map((o: Order) => o.id)), new Set([cart.id, pending.id]));
  assert.ok(mine.json.every((o: Order) => o.userId === 'c1'));

  const s1 = await w.shop('GET', '/orders', 'm1');
  assert.equal(s1.status, 200);
  assert.deepEqual(s1.json.map((o: any) => o.id), [cart.id, gone.id]);
  assert.deepEqual(s1.json[0].items.map((i: any) => i.storeId), ['S01']);
  for (const o of s1.json) {
    assert.equal('userId' in o, false);
    assert.equal('totalAmount' in o, false);
  }
  const s2 = await w.shop('GET', '/orders', 'm2');
  assert.deepEqual(s2.json.map((o: any) => o.id), [cart.id]);
  assert.deepEqual(s2.json[0].items.map((i: any) => i.storeId), ['S02']);
});

test('토큰이 없으면 401, health는 열려 있다', async () => {
  const w = setup();
  assert.equal((await w.shop('GET', '/health', undefined)).status, 200);
  for (const [m, p] of [['GET', '/orders'], ['POST', '/payments/confirm'], ['POST', '/orders/O1/cancel'], ['POST', '/order-items/I1/ready'], ['POST', '/order-items/I1/soldout']]) {
    assert.equal((await w.shop(m, p, undefined)).status, 401, p);
  }
});

// ───────── 장바구니 주문 (Task 16) ─────────

const CART_CHECK = '장바구니를 다시 확인해 주세요';
const PAY_IN_PROGRESS = '결제가 진행 중이에요. 잠시 뒤 다시 확인해 주세요';

/** 손님 c1의 장바구니에 담는다 (서버 경로로) */
async function fillCart(w: World, lines: [string, number][], user = 'c1'): Promise<void> {
  for (const [id, qtyMa] of lines) {
    const r = await w.shop('PUT', `/cart/${id}`, user, { qtyMa });
    assert.equal(r.status, 200, JSON.stringify(r.json));
  }
}
/** 두 가게(S01 P001 2마 × 1000, S02 P003 3마 × 1500)의 장바구니로 결제 대기 주문을 만든다 */
async function cartOrder(w: World): Promise<Order> {
  await w.repo.updateProduct('P003', 'S02', { pricePerMa: 1500 });
  await fillCart(w, [['P001', 2], ['P003', 3]]);
  const r = await w.shop('POST', '/orders', 'c1');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json;
}
async function paidCart(w: World): Promise<Order> {
  const o = await cartOrder(w);
  const r = await w.shop('POST', '/payments/confirm', 'c1', confirmBody(o));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return (await w.repo.getOrder(o.id))!;
}
const cartIds = async (w: World, user = 'c1') => (await w.repo.listCart(user)).map(r => r.productId);

test('장바구니로 주문을 만들면 줄마다 가게와 지금 단가가 들어간다 (두 가게 상품)', async () => {
  const w = setup();
  const o = await cartOrder(w);
  assert.match(o.id, ORDER_ID);
  assert.deepEqual(
    [o.userId, o.source, 'quoteRequestId' in o, o.status, o.createdAt, o.totalAmount],
    ['c1', 'cart', false, 'pending_payment', NOW.toISOString(), 2000 + 4500],
  );
  assert.deepEqual(o.items.map(i => [i.orderId, i.productId, i.storeId, i.productName, i.qtyMa, i.pricePerMa, i.amount, i.prepStatus]), [
    [o.id, 'P001', 'S01', 'P001', 2, 1000, 2000, 'pending'],
    [o.id, 'P003', 'S02', 'P003', 3, 1500, 4500, 'pending'],
  ], '줄은 장바구니 순서 그대로');
  for (const it of o.items) { assert.match(it.id, ITEM_ID); assert.equal('readyIn' in it, false); }
  assert.deepEqual(await w.repo.getOrder(o.id), o);
  assert.deepEqual(await cartIds(w), ['P001', 'P003'], '주문을 만들어도(결제 전) 장바구니는 그대로다');
  assert.equal(w.toss.calls.confirm.length, 0);
});

test('담은 뒤 단가가 바뀌면 주문 금액은 바뀐 단가다', async () => {
  const w = setup();
  await fillCart(w, [['P001', 2]]);
  await w.repo.updateProduct('P001', 'S01', { pricePerMa: 1250 });
  const r = await w.shop('POST', '/orders', 'c1');
  assert.equal(r.status, 200);
  assert.deepEqual([r.json.items[0].pricePerMa, r.json.items[0].amount, r.json.totalAmount], [1250, 2500, 2500]);
  // 0.5마 × 홀수 단가는 장바구니 화면과 같은 반올림(lineAmount)
  const w2 = setup();
  await w2.repo.updateProduct('P002', 'S01', { sellUnitMa: 0.5, minMa: 0.5, pricePerMa: 7001 });
  await fillCart(w2, [['P002', 0.5]]);
  const view = await w2.shop('GET', '/cart', 'c1');
  const r2 = await w2.shop('POST', '/orders', 'c1');
  assert.deepEqual([view.json.total, r2.json.totalAmount, r2.json.items[0].amount], [3501, 3501, 3501]);
});

test('숨긴 상품이 있으면 409이고 problems에 그 상품이 있고 주문이 생기지 않는다', async () => {
  const w = setup();
  await fillCart(w, [['P001', 2], ['P002', 1], ['P003', 1]]);
  await w.repo.updateProduct('P002', 'S01', { status: 'hidden' });
  await w.repo.updateProduct('P003', 'S02', { inStock: false });
  const r = await w.shop('POST', '/orders', 'c1');
  assert.equal(r.status, 409);
  assert.deepEqual(r.json, { error: CART_CHECK, problems: [{ productId: 'P002', problem: '지금은 살 수 없어요' }, { productId: 'P003', problem: '품절이에요' }] });
  assert.deepEqual(await w.repo.listOrders({ userId: 'c1' }), []);
  // 수량 문제도 같은 답이다 (상인이 최소 수량을 올렸다)
  const w2 = setup();
  await fillCart(w2, [['P001', 2]]);
  await w2.repo.updateProduct('P001', 'S01', { minMa: 3 });
  const r2 = await w2.shop('POST', '/orders', 'c1');
  assert.deepEqual([r2.status, r2.json.problems], [409, [{ productId: 'P001', problem: '최소 3마부터 살 수 있어요' }]]);
  assert.deepEqual(await w2.repo.listOrders({ userId: 'c1' }), []);
});

test('빈 장바구니면 400, 상인은 403, 토큰이 없으면 401', async () => {
  const w = setup();
  const r = await w.shop('POST', '/orders', 'c1');
  assert.deepEqual([r.status, r.json.error], [400, '장바구니가 비어 있어요']);
  const m = await w.shop('POST', '/orders', 'm1');
  assert.deepEqual([m.status, m.json.error], [403, '손님 계정으로 이용해 주세요']);
  assert.equal((await w.shop('POST', '/orders', undefined)).status, 401);
  assert.deepEqual(await w.repo.listOrders({}), []);
});

test('주문은 요청 본문을 보지 않고 서버의 장바구니로만 만든다', async () => {
  const w = setup();
  await fillCart(w, [['P001', 2]]);
  const r = await w.shop('POST', '/orders', 'c1', { items: [{ productId: 'P002', qtyMa: 100 }], totalAmount: 1, userId: 'c2' });
  assert.equal(r.status, 200);
  assert.deepEqual([r.json.userId, r.json.totalAmount, r.json.items.map((i: any) => i.productId)], ['c1', 2000, ['P001']]);
});

test('결제할 수 있는 금액은 100원 이상 5천만 원 이하다 (아니면 400이고 주문이 생기지 않는다)', async () => {
  const cases: [number, number, number][] = [[40, 2, 400], [50, 2, 200], [50_000_000, 1, 200], [50_000_001, 1, 400]];
  for (const [price, qty, status] of cases) {
    const w = setup();
    await w.repo.updateProduct('P001', 'S01', { pricePerMa: price });
    await fillCart(w, [['P001', qty]]);
    const r = await w.shop('POST', '/orders', 'c1');
    assert.equal(r.status, status, `${price} × ${qty}`);
    if (status === 400) {
      assert.equal(r.json.error, '결제할 수 없는 금액이에요');
      assert.deepEqual(await w.repo.listOrders({}), []);
    }
  }
  // 0원 줄이 섞여도 안 된다 (DB가 줄 금액 0을 받지 않는다)
  const w = setup();
  await w.repo.updateProduct('P002', 'S01', { pricePerMa: 0 });
  await fillCart(w, [['P001', 2], ['P002', 1]]);
  const r = await w.shop('POST', '/orders', 'c1');
  assert.deepEqual([r.status, r.json.error], [400, '결제할 수 없는 금액이에요']);
});

test('결제 승인 뒤 장바구니가 비고 모든 줄이 preparing이다', async () => {
  const w = setup();
  const o = await cartOrder(w);
  await fillCart(w, [['P001', 1]], 'c2');
  const r = await w.shop('POST', '/payments/confirm', 'c1', confirmBody(o));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual([r.json.order.status, r.json.order.source], ['paid', 'cart']);
  assert.deepEqual(w.toss.calls.confirm.map(c => [c.orderId, c.amount]), [[o.id, 6500]]);
  const after = (await w.repo.getOrder(o.id))!;
  assert.deepEqual([after.status, after.items.map(i => i.prepStatus)], ['paid', ['preparing', 'preparing']]);
  assert.deepEqual(await cartIds(w), []);
  assert.deepEqual(await cartIds(w, 'c2'), ['P001'], '다른 손님 장바구니는 그대로');
  assert.deepEqual((await w.shop('GET', '/cart', 'c1')).json, { items: [], total: 0 });
});

test('결제가 실패하면 장바구니가 그대로다', async () => {
  const w = setup();
  const o = await cartOrder(w);
  w.toss.results.confirm.push({ ok: false, code: 'REJECT_CARD_PAYMENT', message: '거절' });
  const r = await w.shop('POST', '/payments/confirm', 'c1', confirmBody(o));
  assert.equal(r.status, 402);
  assert.equal((await w.repo.getOrder(o.id))?.status, 'pending_payment');
  assert.deepEqual(await cartIds(w), ['P001', 'P003']);
  // 금액이 달라 거절돼도 그대로
  assert.equal((await w.shop('POST', '/payments/confirm', 'c1', confirmBody(o, { amount: 1 }))).status, 400);
  assert.deepEqual(await cartIds(w), ['P001', 'P003']);
});

test('상인은 GET /orders에서 자기 가게 줄만 본다 (두 가게 주문)', async () => {
  const w = setup();
  // 결제 전에는 두 상인 모두 보지 못한다
  const o = await cartOrder(w);
  assert.deepEqual((await w.shop('GET', '/orders', 'm1')).json, []);
  assert.deepEqual((await w.shop('GET', '/orders', 'm2')).json, []);
  await w.shop('POST', '/payments/confirm', 'c1', confirmBody(o));
  for (const [m, store, product] of [['m1', 'S01', 'P001'], ['m2', 'S02', 'P003']]) {
    const r = await w.shop('GET', '/orders', m);
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.map((x: any) => [x.id, x.source, x.status]), [[o.id, 'cart', 'paid']]);
    assert.deepEqual(r.json[0].items.map((i: any) => [i.storeId, i.productId, i.prepStatus]), [[store, product, 'preparing']]);
    assert.equal('totalAmount' in r.json[0], false);
    assert.equal('userId' in r.json[0], false);
    assert.equal('quoteRequestId' in r.json[0], false);
  }
  // 손님은 주문 전체를 본다
  const mine = await w.shop('GET', '/orders', 'c1');
  assert.deepEqual(mine.json[0].items.map((i: any) => i.storeId), ['S01', 'S02']);
  assert.equal(mine.json[0].totalAmount, 6500);
});

test('두 가게 주문에서 한 줄만 품절 취소하면 그 줄 금액만 환불되고 주문은 paid 그대로다', async () => {
  const w = setup();
  const o = await paidCart(w);
  const s2 = o.items[1];
  const r = await w.shop('POST', `/order-items/${s2.id}/soldout`, 'm2');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(w.toss.calls.cancel, [{ paymentKey: 'pk_' + o.id, cancelAmount: 4500, cancelReason: '품절', idempotencyKey: `soldout-${s2.id}` }]);
  assert.deepEqual(r.json.order.items.map((i: any) => i.id), [s2.id]);
  const after = (await w.repo.getOrder(o.id))!;
  assert.deepEqual([after.status, after.items.map(i => i.prepStatus)], ['paid', ['preparing', 'cancelled']]);
  const p = (await w.repo.getPayment(o.id))!;
  assert.deepEqual([p.refundedAmount, p.status], [4500, 'partial_cancelled']);
  assert.deepEqual([(await w.repo.getProduct('P003'))?.inStock, (await w.repo.getProduct('P001'))?.inStock], [false, true]);
  // s01 상인 화면의 줄은 그대로
  const m1 = await w.shop('GET', '/orders', 'm1');
  assert.deepEqual(m1.json[0].items.map((i: any) => i.prepStatus), ['preparing']);
  // 남은 줄도 품절이면 전액 환불되고 주문이 cancelled
  assert.equal((await w.shop('POST', `/order-items/${o.items[0].id}/soldout`, 'm1')).status, 200);
  assert.equal((await w.repo.getOrder(o.id))?.status, 'cancelled');
  assert.deepEqual([(await w.repo.getPayment(o.id))?.refundedAmount], [6500]);
});

test('장바구니 주문의 준비 완료: 견적이 없어도 그 줄만 ready', async () => {
  const w = setup();
  const o = await paidCart(w);
  assert.equal((await w.shop('POST', `/order-items/${o.items[0].id}/ready`, 'm2')).status, 404, '다른 가게 줄');
  const r = await w.shop('POST', `/order-items/${o.items[0].id}/ready`, 'm1');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual((await w.repo.getOrder(o.id))?.items.map(i => i.prepStatus), ['ready', 'preparing']);
  assert.deepEqual(await w.repo.listQuotes({}), []);
});

test('결제 전 장바구니 주문은 손님이 취소할 수 있다 (견적 없음)', async () => {
  const w = setup();
  const o = await cartOrder(w);
  const r = await w.shop('POST', `/orders/${o.id}/cancel`, 'c1');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.order.status, 'cancelled');
  assert.deepEqual(await cartIds(w), ['P001', 'P003'], '장바구니는 그대로');
  // 그 결제창으로 결제하지 않았으면 토스가 승인하지 않는다 → 409, 결제 줄 없음
  w.toss.results.confirm.push(NOT_PAID_AT_TOSS);
  const again = await w.shop('POST', '/payments/confirm', 'c1', confirmBody(o));
  assert.equal(again.status, 409);
  assert.equal(await w.repo.getPayment(o.id), undefined);
});

test('결제하기를 다시 누르면 앞의 결제 대기 장바구니 주문을 취소하고 새로 만든다 (견적 주문은 건드리지 않는다)', async () => {
  const w = setup();
  const quoteOrder = (await acceptedQuote(w)).order;
  const first = await cartOrder(w);
  await fillCart(w, [['P002', 1]]);
  const r = await w.shop('POST', '/orders', 'c1');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.notEqual(r.json.id, first.id);
  assert.deepEqual(r.json.items.map((i: any) => i.productId), ['P001', 'P003', 'P002']);
  const old = (await w.repo.getOrder(first.id))!;
  assert.equal(old.status, 'cancelled');
  assert.deepEqual(old.items.map(i => i.prepStatus), ['pending', 'pending'], '결제 전 줄은 pending 그대로라 상인에게 보이지 않는다');
  assert.equal((await w.repo.getOrder(quoteOrder.id))?.status, 'pending_payment');
  const pending = (await w.repo.listOrders({ userId: 'c1' })).filter(o => o.source === 'cart' && o.status === 'pending_payment');
  assert.deepEqual(pending.map(o => o.id), [r.json.id]);
  // 앞 주문의 결제창으로 돌아와도 결제가 안 됐으면(토스가 승인하지 않음) 409이고 결제 줄이 없다
  w.toss.results.confirm.push(NOT_PAID_AT_TOSS);
  const late = await w.shop('POST', '/payments/confirm', 'c1', confirmBody(first));
  assert.deepEqual([late.status, late.json.error], [409, '이미 결제됐거나 취소된 주문이에요']);
  assert.equal(await w.repo.getPayment(first.id), undefined);
  assert.equal(w.toss.calls.cancel.length, 0);
  // 상인에게는 취소된 결제 전 주문이 보이지 않는다
  assert.deepEqual((await w.shop('GET', '/orders', 'm2')).json, []);
});

test('결제 줄이 있는 결제 대기 장바구니 주문이 있으면 그 결제를 먼저 마치고 409 "이미 결제된 주문이 있어요"', async () => {
  const w = setup();
  const first = await cartOrder(w);
  await fillCart(w, [['P002', 1]]);
  // 승인이 결제 줄만 넣고 멈춘 주문
  await w.repo.insertPayment({ orderId: first.id, paymentKey: 'pk_x', amount: first.totalAmount, refundedAmount: 0, status: 'done', method: '카드', approvedAt: '2026-12-15T01:05:00.000Z', raw: {} });
  const r = await w.shop('POST', '/orders', 'c1');
  assert.deepEqual([r.status, r.json.error], [409, '이미 결제된 주문이 있어요. 주문 내역을 확인해 주세요']);
  const after = (await w.repo.getOrder(first.id))!;
  assert.deepEqual([after.status, after.items.map(i => i.prepStatus)], ['paid', ['preparing', 'preparing']]);
  assert.equal((await w.repo.listOrders({ userId: 'c1' })).length, 1, '새 주문은 없다');
  assert.deepEqual(await cartIds(w), ['P002'], '결제된 상품만 장바구니에서 빠진다');
  assert.equal(w.toss.calls.confirm.length, 0);
});

test('결제 줄이 있는 결제 대기 장바구니 주문을 마치지 못하면 409 "결제가 진행 중이에요"이고 새 주문을 만들지 않는다', async () => {
  let failPaid = false;
  const w = setup(r => ({
    ...r,
    updateOrderStatus: async (id, expect, next) => {
      if (failPaid && next === 'paid') throw new Error('db down');
      return r.updateOrderStatus(id, expect, next);
    },
  }));
  const first = await cartOrder(w);
  await w.repo.insertPayment({ orderId: first.id, paymentKey: 'pk_x', amount: first.totalAmount, refundedAmount: 0, status: 'done', method: '카드', approvedAt: '2026-12-15T01:05:00.000Z', raw: {} });
  failPaid = true;
  const { result: r, logs } = await quiet(() => w.shop('POST', '/orders', 'c1'));
  assert.deepEqual([r.status, r.json.error], [409, PAY_IN_PROGRESS]);
  assert.equal(logs.length, 1, logs.join('\n'));
  assert.ok(logs[0].includes(first.id), logs[0]);
  assert.equal((await w.repo.getOrder(first.id))?.status, 'pending_payment');
  assert.equal((await w.repo.listOrders({ userId: 'c1' })).length, 1);
});

test('앞 주문을 취소하는 사이 그 주문이 결제되면(조건부 갱신 false) 409이고 새 주문을 만들지 않는다', async () => {
  const w = setup(r => ({
    ...r,
    updateOrderStatus: async (id, expect, next) => {
      if (expect === 'pending_payment' && next === 'cancelled') { await r.updateOrderStatus(id, 'pending_payment', 'paid'); }
      return r.updateOrderStatus(id, expect, next);
    },
  }));
  const first = await cartOrder(w);
  const r = await w.shop('POST', '/orders', 'c1');
  assert.deepEqual([r.status, r.json.error], [409, PAY_IN_PROGRESS]);
  assert.deepEqual((await w.repo.listOrders({ userId: 'c1' })).map(o => o.id), [first.id]);
});

test('승인 때 다시 본다: 결제 줄이 없고 주문 뒤 상품이 숨겨지거나 품절이면 409(problems), 토스를 부르지 않고 주문은 결제 대기 그대로, 로그 한 번', async () => {
  for (const [patch, problem] of [[{ status: 'hidden' as const }, '지금은 살 수 없어요'], [{ inStock: false }, '품절이에요']] as const) {
    const w = setup();
    const o = await cartOrder(w);
    await w.repo.updateProduct('P003', 'S02', patch);
    const { result: r, logs } = await quiet(() => w.shop('POST', '/payments/confirm', 'c1', confirmBody(o)));
    assert.equal(r.status, 409, JSON.stringify(r.json));
    assert.deepEqual(r.json, { error: CART_CHECK, problems: [{ productId: 'P003', problem }] });
    assert.equal(w.toss.calls.confirm.length, 0);
    assert.equal((await w.repo.getOrder(o.id))?.status, 'pending_payment', '주문을 취소하지 않는다');
    assert.equal(await w.repo.getPayment(o.id), undefined);
    assert.deepEqual(await cartIds(w), ['P001', 'P003']);
    assert.equal(logs.length, 1, logs.join('\n'));
    assert.ok(logs[0].includes('결제 전 확인에서 막힘') && logs[0].includes(o.id), logs[0]);
    // 손님이 장바구니를 고치고 다시 결제하기를 누르면 그 주문을 바꾼다
    await w.shop('DELETE', '/cart/P003', 'c1');
    const again = await w.shop('POST', '/orders', 'c1');
    assert.equal(again.status, 200, JSON.stringify(again.json));
    assert.equal((await w.repo.getOrder(o.id))?.status, 'cancelled');
    assert.deepEqual(again.json.items.map((i: any) => i.productId), ['P001']);
  }
});

test('승인 때 다시 보기는 결제 줄이 이미 있으면 건너뛴다: 상품이 그 사이 품절이어도 같은 키로 토스를 부르고 마친다', async () => {
  const w = setup();
  const o = await cartOrder(w);
  // 앞선 승인이 결제 줄만 넣고 멈췄다
  await w.repo.insertPayment({ orderId: o.id, paymentKey: 'pk_' + o.id, amount: o.totalAmount, refundedAmount: 0, status: 'done', method: '카드', approvedAt: '2026-12-15T01:05:00.000Z', raw: {} });
  await w.repo.updateProduct('P003', 'S02', { inStock: false });
  const r = await w.shop('POST', '/payments/confirm', 'c1', confirmBody(o));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(w.toss.calls.confirm.map(c => c.idempotencyKey), [`confirm-${o.id}-pk_${o.id}`]);
  const after = (await w.repo.getOrder(o.id))!;
  assert.deepEqual([after.status, after.items.map(i => i.prepStatus)], ['paid', ['preparing', 'preparing']]);
});

test('주문 뒤 단가가 바뀌어도 승인은 주문에 저장된 금액으로 한다', async () => {
  const w = setup();
  const o = await cartOrder(w);
  await w.repo.updateProduct('P001', 'S01', { pricePerMa: 9999 });
  const r = await w.shop('POST', '/payments/confirm', 'c1', confirmBody(o));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(w.toss.calls.confirm[0].amount, 6500);
  assert.equal((await w.repo.getPayment(o.id))?.amount, 6500);
  assert.equal(r.json.order.items[0].pricePerMa, 1000);
});

test('결제 뒤에는 주문한 상품만 장바구니에서 빠진다: 주문 뒤에 담은 상품은 남는다', async () => {
  const w = setup();
  const o = await cartOrder(w);
  await fillCart(w, [['P002', 1]]);
  assert.equal((await w.shop('POST', '/payments/confirm', 'c1', confirmBody(o))).status, 200);
  assert.deepEqual(await cartIds(w), ['P002']);
});

test('이미 마친 주문을 같은 키로 다시 승인해도(결제 완료 화면 새로고침) 다시 담은 장바구니는 그대로다', async () => {
  const w = setup();
  const o = await paidCart(w);
  await fillCart(w, [['P001', 3], ['P002', 1]]);
  const again = await w.shop('POST', '/payments/confirm', 'c1', confirmBody(o));
  assert.equal(again.status, 200);
  assert.deepEqual(await cartIds(w), ['P001', 'P002']);
  assert.equal(w.toss.calls.confirm.length, 1);
});

test('결제 뒤 장바구니에서 빼기가 실패해도 승인은 200이고 로그를 한 번 남긴다', async () => {
  const w = setup(r => ({ ...r, removeCartItem: async () => { throw new Error('db down'); } }));
  const o = await cartOrder(w);
  const { result: r, logs } = await quiet(() => w.shop('POST', '/payments/confirm', 'c1', confirmBody(o)));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.order.status, 'paid');
  assert.equal(logs.length, 1, logs.join('\n'));
  assert.ok(logs[0].includes(o.id) && logs[0].includes('db down'), logs[0]);
  assert.deepEqual(await cartIds(w), ['P001', 'P003']);
});

test('견적 주문의 승인은 장바구니를 건드리지 않는다', async () => {
  const w = setup();
  await fillCart(w, [['P002', 1]]);
  await paidQuote(w);
  assert.deepEqual(await cartIds(w), ['P002']);
});

test('결제 대기 장바구니 주문은 손님마다 하나: 동시에 두 번 주문하면(둘 다 앞 주문이 없다고 읽음) 하나만 생기고 다른 하나는 409', async () => {
  let waiting: (() => void)[] = [];
  const w = setup(r => ({
    ...r,
    listOrders: async f => {
      const out = await r.listOrders(f);
      if (f.userId === 'c1') {
        // 두 요청이 모두 "앞 주문 없음"을 읽을 때까지 기다린다
        await new Promise<void>(res => { waiting.push(res); if (waiting.length === 2) { waiting.forEach(x => x()); waiting = []; } });
      }
      return out;
    },
  }));
  await fillCart(w, [['P001', 2]]);
  const rs = await Promise.all([w.shop('POST', '/orders', 'c1'), w.shop('POST', '/orders', 'c1')]);
  assert.deepEqual(rs.map(r => r.status).sort(), [200, 409]);
  assert.equal(rs.find(r => r.status === 409)?.json.error, PAY_IN_PROGRESS);
  const pending = (await w.repo.listOrders({})).filter(o => o.source === 'cart' && o.status === 'pending_payment');
  assert.equal(pending.length, 1);
});

test('손님의 GET /orders에는 환불한 금액(refundedAmount)이 있고 상인 쪽에는 없다', async () => {
  const w = setup();
  const pending = await cartOrder(w);
  const mine0 = await w.shop('GET', '/orders', 'c1');
  assert.equal(mine0.json[0].refundedAmount, 0, '결제 전 주문은 0');
  await w.shop('POST', '/payments/confirm', 'c1', confirmBody(pending));
  const o = (await w.repo.getOrder(pending.id))!;
  await w.shop('POST', `/order-items/${o.items[1].id}/soldout`, 'm2');
  const mine = await w.shop('GET', '/orders', 'c1');
  assert.deepEqual([mine.json[0].id, mine.json[0].refundedAmount, mine.json[0].totalAmount], [o.id, 4500, 6500]);
  const m = await w.shop('GET', '/orders', 'm2');
  assert.equal('refundedAmount' in m.json[0], false);
});

test('승인 때 다시 보기는 상품 목록을 한 번만 읽는다 (줄마다 getProduct를 부르지 않는다)', async () => {
  let lists = 0, gets = 0;
  const w = setup(r => ({
    ...r,
    listProducts: async o => { lists++; return r.listProducts(o); },
    getProduct: async id => { gets++; return r.getProduct(id); },
  }));
  const o = await cartOrder(w);
  lists = 0; gets = 0;
  assert.equal((await w.shop('POST', '/payments/confirm', 'c1', confirmBody(o))).status, 200);
  assert.deepEqual([lists, gets], [1, 0]);
});

test('장바구니 주문: 고른 색을 보내면 주문 줄 이름에 붙고, 이상한 색은 받지 않는다', async () => {
  const w = setup();
  await fillCart(w, [['P001', 2], ['P003', 3]]);
  const bad = await w.shop('POST', '/orders', 'c1', { colors: { P001: '<b>네이비</b>' } });
  assert.equal(bad.status, 400);
  const r = await w.shop('POST', '/orders', 'c1', { colors: { P001: '네이비', P999: '레드' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.items.map((i: any) => i.productName), ['P001 (색: 네이비)', 'P003']);
});
