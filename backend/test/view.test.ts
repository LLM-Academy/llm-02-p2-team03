import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildQuoteView } from '../src/calc/view.ts';
import { calcRequirement } from '../src/calc/requirement.ts';
import { calcQuote } from '../src/calc/quote.ts';
import { P, rules } from './helpers.ts';

const item = (id: string) => {
  const product = P(id);
  const req = calcRequirement({ type: 'clothes', item: '아기 원피스', size: 90, count: 1 }, product.widthCm, rules);
  if (!req.ok) throw new Error(req.message);
  return { product, quote: calcQuote(req.needCm, product) };
};

test('5번: 가게가 섞이면 원단별 금액을 내보내지 않고 범위만', () => {
  const v = buildQuoteView([item('P001'), item('P002')]);
  assert.equal(v.mode, 'mixed');
  assert.deepEqual(v.amountRange, { min: 10000, max: 14000 });
  assert.ok(v.rows.every(r => r.amount === undefined));
  assert.deepEqual(v.rows.map(r => [r.productId, r.buyMa, r.belowMin]), [['P001', 2, false], ['P002', 2, true]]);
  assert.ok(!JSON.stringify(v).includes('"amount"'));
});
test('18번: 같은 가게면 원단마다 금액', () => {
  const v = buildQuoteView([item('P002'), item('P003')]);
  assert.equal(v.mode, 'same_store');
  assert.deepEqual(v.rows.map(r => r.amount), [14000, 27000]);
  assert.equal(v.amountRange, undefined);
});
test('1개면 single이고 금액이 있다', () => {
  const v = buildQuoteView([item('P001')]);
  assert.equal(v.mode, 'single');
  assert.equal(v.rows[0].amount, 10000);
});
test('고른 순서를 바꾸지 않는다', () => {
  assert.deepEqual(buildQuoteView([item('P003'), item('P002')]).rows.map(r => r.productId), ['P003', 'P002']);
});
test('빈 목록은 던진다', () => assert.throws(() => buildQuoteView([]), RangeError));
