import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  newRequest, merchantRespond, customerDecide, markPaid, markReady, markSoldOut, cancelUnpaid,
  counterDiff, STATUS_LABEL, type QuoteRequest,
} from '../src/quote/transitions.ts';
import { calcQuote } from '../src/calc/quote.ts';
import type { Inputs, User } from '../src/types.ts';
import { P } from './helpers.ts';

const inputs: Inputs = { type: 'clothes', item: '아기 원피스', size: 90, count: 1 };
const user: User = { id: 'U1', role: 'customer', name: '김손님' };
const mk = (): QuoteRequest => newRequest({
  id: 'Q1', user, sessionId: 'S1', product: P('P001'), itemText: '아기 원피스', inputs,
  quote: calcQuote(110, P('P001')), now: new Date('2026-12-15T01:00:00Z'),
});
const awaiting = () => merchantRespond(mk(), { kind: 'accept', readyIn: '내일' });
const preparing = () => markPaid(awaiting());

test('만든 요청에는 계산 값과 주인이 담긴다', () => {
  const r = mk();
  assert.deepEqual([r.status, r.buyMa, r.amount, r.pricePerMa, r.productName, r.direct], ['requested', 2, 10000, 5000, '20수 면 평직', false]);
  assert.deepEqual([r.id, r.customerName, r.userId, r.storeId, r.sessionId], ['Q1', '김손님', 'U1', P('P001').storeId, 'S1']);
  assert.equal(r.requestedAt, '2026-12-15T01:00:00.000Z');
  assert.equal(r.orderId, undefined);
});
test('수락하면 결제 대기가 되고 final이 채워진다', () => {
  const r = awaiting();
  assert.equal(r.status, 'awaiting_payment');
  assert.deepEqual(r.final, { buyMa: 2, pricePerMa: 5000, amount: 10000, readyIn: '내일' });
  assert.equal(STATUS_LABEL.awaiting_payment, '결제 대기');
});
test('결제 뒤 준비 중, 준비 완료', () => {
  assert.equal(preparing().status, 'preparing');
  assert.equal(markReady(preparing()).status, 'ready');
});
test('17번: 3마로 다시 제안 → 고객 수락', () => {
  const r = merchantRespond(mk(), { kind: 'counter', buyMa: 3, reason: '이 제품은 원단이 더 들어요', readyIn: '오늘' });
  assert.equal(r.status, 'countered');
  assert.deepEqual(counterDiff(r), { deltaMa: 1, deltaAmount: 5000, newAmount: 15000 });
});
test('다시 제안을 손님이 수락하면 결제 대기가 된다', () => {
  const c = merchantRespond(mk(), { kind: 'counter', buyMa: 3, reason: 'x', readyIn: '오늘' });
  const r = customerDecide(c, 'accept');
  assert.equal(r.status, 'awaiting_payment');
  assert.deepEqual(r.final, { buyMa: 3, pricePerMa: 5000, amount: 15000, readyIn: '오늘' });
});
test('단가만 다시 제안', () => {
  const r = merchantRespond(mk(), { kind: 'counter', pricePerMa: 6000, reason: '기타', readyIn: '오늘' });
  assert.deepEqual(counterDiff(r), { deltaMa: 0, deltaAmount: 2000, newAmount: 12000 });
});
test('불가와 취소', () => {
  assert.equal(merchantRespond(mk(), { kind: 'reject', reason: '품절' }).status, 'rejected');
  assert.equal(customerDecide(mk(), 'cancel').status, 'cancelled');
});
test('결제 전에는 준비 완료로 못 간다', () => {
  assert.throws(() => markReady(awaiting()), { code: 'bad_state', message: /결제 대기/ });
});
test('markPaid는 결제 대기에서만 된다', () => {
  for (const r of [mk(), preparing(), markReady(preparing())]) assert.throws(() => markPaid(r), { code: 'bad_state' });
});
test('markSoldOut은 준비 중에서만 되고 불가(품절)가 된다', () => {
  const r = markSoldOut(preparing());
  assert.equal(r.status, 'rejected');
  assert.deepEqual(r.merchant, { kind: 'reject', reason: '품절' });
  assert.throws(() => markSoldOut(awaiting()), { code: 'bad_state' });
  assert.throws(() => markSoldOut(mk()), { code: 'bad_state' });
});
test('cancelUnpaid는 결제 대기에서만 된다', () => {
  assert.equal(cancelUnpaid(awaiting()).status, 'cancelled');
  assert.throws(() => cancelUnpaid(preparing()), { code: 'bad_state' });
  assert.throws(() => cancelUnpaid(mk()), { code: 'bad_state' });
});
test('두 번 응답하거나 순서가 틀리면 거절', () => {
  assert.throws(() => merchantRespond(awaiting(), { kind: 'reject', reason: '품절' }), { code: 'bad_state' });
  const b = merchantRespond(mk(), { kind: 'counter', buyMa: 3, reason: 'x', readyIn: '오늘' });
  assert.throws(() => merchantRespond(b, { kind: 'counter', buyMa: 4, reason: 'x', readyIn: '오늘' }), { code: 'bad_state' });
  assert.throws(() => markReady(mk()), { code: 'bad_state' });
  assert.throws(() => customerDecide(mk(), 'accept'), { code: 'bad_state' });
  assert.throws(() => customerDecide(awaiting(), 'cancel'), { code: 'bad_state' });
});
test('잘못된 재제안은 거절', () => {
  for (const bad of [{ buyMa: 0 }, { buyMa: -1 }, { buyMa: 2.3 }, { pricePerMa: 0 }, {}, { buyMa: 2 }]) {
    assert.throws(() => merchantRespond(mk(), { kind: 'counter', reason: 'x', readyIn: '오늘', ...bad }), { code: 'invalid' });
  }
});
test('모양이 틀린 응답은 거절', () => {
  assert.throws(() => merchantRespond(mk(), { kind: 'reject', reason: '그냥' }), { code: 'invalid' });
  assert.throws(() => merchantRespond(mk(), { kind: 'accept' }), { code: 'invalid' });
  assert.throws(() => merchantRespond(mk(), null), { code: 'invalid' });
  assert.throws(() => customerDecide(mk(), 'x' as never), { code: 'invalid' });
});
test('전이 함수는 받은 객체를 고치지 않는다', () => {
  const r = mk();
  const snap = structuredClone(r);
  const a = merchantRespond(r, { kind: 'accept', readyIn: '내일' });
  assert.deepEqual(r, snap);
  const snapA = structuredClone(a);
  for (const f of [markPaid, cancelUnpaid]) f(a);
  assert.deepEqual(a, snapA);
  const p = markPaid(a); const snapP = structuredClone(p);
  markReady(p); markSoldOut(p);
  assert.deepEqual(p, snapP);
  customerDecide(r, 'cancel');
  assert.deepEqual(r, snap);
});
test('상태 이름표', () => {
  assert.equal(STATUS_LABEL.preparing, '준비 중');
});
// 홀수 단가 × 반 마(1.5마 × 3,333원 = 4,999.5원): 견적에 저장되고 양쪽에 보이는 금액은 모두 lineAmount 정수다
const oddProduct = { ...P('P001'), pricePerMa: 3333, sellUnitMa: 0.5, minMa: 0.5 };
const oddReq = (): QuoteRequest => newRequest({
  id: 'Q2', user, sessionId: 'S2', product: oddProduct, itemText: '아기 원피스', inputs,
  quote: calcQuote(135, oddProduct, { direct: true }), now: new Date('2026-12-15T01:00:00Z'),
});
test('홀수 단가 × 반 마: 요청 금액과 상인 수락 금액이 정수다', () => {
  const r = oddReq();
  assert.deepEqual([r.buyMa, r.pricePerMa, r.amount], [1.5, 3333, 5000]);
  assert.deepEqual(merchantRespond(r, { kind: 'accept', readyIn: '내일' }).final, { buyMa: 1.5, pricePerMa: 3333, amount: 5000, readyIn: '내일' });
  // 정수가 아닌 금액이 저장된 옛 요청도 수락하면 정수로 다시 계산한다
  assert.equal(merchantRespond({ ...r, amount: 4999.5 }, { kind: 'accept', readyIn: '내일' }).final?.amount, 5000);
});
test('홀수 단가 × 반 마: 재제안 차이와 손님 수락 금액이 정수다', () => {
  const c = merchantRespond(mk(), { kind: 'counter', buyMa: 1.5, pricePerMa: 3333, reason: '기타', readyIn: '오늘' });
  assert.deepEqual(counterDiff(c), { deltaMa: -0.5, deltaAmount: -5000, newAmount: 5000 });
  assert.deepEqual(customerDecide(c, 'accept').final, { buyMa: 1.5, pricePerMa: 3333, amount: 5000, readyIn: '오늘' });
});
