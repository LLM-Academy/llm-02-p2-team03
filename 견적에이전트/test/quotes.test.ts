import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createQuoteStore, counterDiff, STATUS_LABEL } from '../src/store/quotes.ts';
import { calcQuote } from '../src/calc/quote.ts';
import type { Inputs } from '../src/types.ts';
import { P } from './helpers.ts';

const inputs: Inputs = { type: 'clothes', item: '아기 원피스', size: 90, count: 1 };
const args = { product: P('P001'), itemText: '아기 원피스', inputs, quote: calcQuote(110, P('P001')) };
const s = createQuoteStore();
const mk = () => s.create(args);

test('만든 요청에는 계산 값이 그대로 담긴다', () => {
  const r = mk();
  assert.deepEqual([r.status, r.buyMa, r.amount, r.pricePerMa, r.productName, r.direct], ['requested', 2, 10000, 5000, '20수 면 평직', false]);
  assert.equal(s.get(r.id)?.id, r.id);
});
test('수락하면 준비 중이 되고 예상일이 남는다', () => {
  const r = s.merchantRespond(mk().id, { kind: 'accept', readyIn: '내일' });
  assert.equal(r.status, 'preparing');
  assert.deepEqual(r.final, { buyMa: 2, pricePerMa: 5000, amount: 10000, readyIn: '내일' });
  assert.equal(s.markReady(r.id).status, 'ready');
});
test('17번: 3마로 다시 제안 → 고객 수락', () => {
  const r = s.merchantRespond(mk().id, { kind: 'counter', buyMa: 3, reason: '이 제품은 원단이 더 들어요', readyIn: '오늘' });
  assert.equal(r.status, 'countered');
  assert.deepEqual(counterDiff(r), { deltaMa: 1, deltaAmount: 5000, newAmount: 15000 });
  assert.equal(s.customerDecide(r.id, 'accept').final?.amount, 15000);
});
test('단가만 다시 제안', () => {
  const r = s.merchantRespond(mk().id, { kind: 'counter', pricePerMa: 6000, reason: '기타', readyIn: '오늘' });
  assert.deepEqual(counterDiff(r), { deltaMa: 0, deltaAmount: 2000, newAmount: 12000 });
});
test('불가와 취소', () => {
  assert.equal(s.merchantRespond(mk().id, { kind: 'reject', reason: '품절' }).status, 'rejected');
  assert.equal(s.customerDecide(mk().id, 'cancel').status, 'cancelled');
});
test('두 번 응답하거나 순서가 틀리면 거절', () => {
  const a = mk(); s.merchantRespond(a.id, { kind: 'accept', readyIn: '오늘' });
  assert.throws(() => s.merchantRespond(a.id, { kind: 'reject', reason: '품절' }), { code: 'bad_state' });
  const b = mk(); s.merchantRespond(b.id, { kind: 'counter', buyMa: 3, reason: 'x', readyIn: '오늘' });
  assert.throws(() => s.merchantRespond(b.id, { kind: 'counter', buyMa: 4, reason: 'x', readyIn: '오늘' }), { code: 'bad_state' });
  assert.throws(() => s.markReady(mk().id), { code: 'bad_state' });
  assert.throws(() => s.customerDecide(mk().id, 'accept'), { code: 'bad_state' });
  assert.throws(() => s.get('none') ?? s.markReady('none'), { code: 'not_found' });
});
test('잘못된 재제안은 거절', () => {
  for (const bad of [{ buyMa: 0 }, { buyMa: -1 }, { buyMa: 2.3 }, { pricePerMa: 0 }, {}, { buyMa: 2 }]) {
    assert.throws(() => s.merchantRespond(mk().id, { kind: 'counter', reason: 'x', readyIn: '오늘', ...bad }), { code: 'invalid' });
  }
});
test('모양이 틀린 응답은 거절', () => {
  assert.throws(() => s.merchantRespond(mk().id, { kind: 'reject', reason: '그냥' } as never), { code: 'invalid' });
  assert.throws(() => s.merchantRespond(mk().id, { kind: 'accept' } as never), { code: 'invalid' });
  assert.throws(() => s.merchantRespond(mk().id, null as never), { code: 'invalid' });
});
test('가상 이름과 요청 시각', () => {
  const st = createQuoteStore(() => new Date('2026-12-15T01:00:00Z'));
  const r = st.create(args);
  assert.equal(r.customerName, '손님1');
  assert.equal(st.create(args).customerName, '손님2');
  assert.equal(r.requestedAt, '2026-12-15T01:00:00.000Z');
  assert.equal(STATUS_LABEL.preparing, '준비 중');
});
