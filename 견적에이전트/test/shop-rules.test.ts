import { test } from 'node:test';
import assert from 'node:assert/strict';
import { qtyProblem } from '../src/shop/rules.ts';

const p = (sellUnitMa: number, minMa: number) => ({ sellUnitMa, minMa });
const RANGE = '수량을 다시 확인해 주세요';

test('qtyProblem: 최소 2마 상품에 1마면 "최소 2마부터 살 수 있어요"', () => {
  assert.equal(qtyProblem(p(1, 2), 1), '최소 2마부터 살 수 있어요');
  assert.equal(qtyProblem(p(1, 2), 2), null);
});
test('qtyProblem: 0.5마 단위 상품에 2.3마면 "0.5마 단위로 살 수 있어요"', () => {
  assert.equal(qtyProblem(p(0.5, 0.5), 2.3), '0.5마 단위로 살 수 있어요');
  assert.equal(qtyProblem(p(0.5, 0.5), 2.5), null);
});
test('qtyProblem: 1마 단위 상품에 2.5마면 문제, 3마면 null', () => {
  assert.equal(qtyProblem(p(1, 1), 2.5), '1마 단위로 살 수 있어요');
  assert.equal(qtyProblem(p(1, 1), 3), null);
});
test('qtyProblem: 수가 아니거나 0 이하, 1000 초과면 "수량을 다시 확인해 주세요" (최소·단위보다 먼저)', () => {
  for (const q of [NaN, Infinity, -Infinity, 0, -1, 1000.5, 1001]) assert.equal(qtyProblem(p(1, 2), q), RANGE, String(q));
  assert.equal(qtyProblem(p(1, 1), 1000), null);
  assert.equal(qtyProblem(p(1, 2), '3' as unknown as number), RANGE);
});
test('qtyProblem: 최소 검사가 단위 검사보다 먼저다', () => {
  assert.equal(qtyProblem(p(0.5, 2), 1.3), '최소 2마부터 살 수 있어요');
});
test('qtyProblem: 0.1+0.2 같은 부동소수점 오차는 문제로 보지 않는다', () => {
  assert.equal(qtyProblem(p(0.1, 0.1), 0.1 + 0.2), null);
  assert.equal(qtyProblem(p(0.1, 0.1), 0.3), null);
  assert.equal(qtyProblem(p(0.5, 0.5), 1.5), null);
  assert.equal(qtyProblem(p(0.5, 0.5), 0.25 + 0.25 + 0.5), null);
  assert.equal(qtyProblem(p(0.1, 0.1), 1.1 * 3), null);   // 3.3000000000000003
});
test('qtyProblem: 아주 조금 어긋난 값(2.5000000001)은 문제다', () => {
  assert.equal(qtyProblem(p(0.5, 0.5), 2.5000000001), '0.5마 단위로 살 수 있어요');
  assert.equal(qtyProblem(p(1, 1), 2.0000000001), '1마 단위로 살 수 있어요');
});
test('qtyProblem: 숫자는 끝의 .0 없이 찍는다', () => {
  assert.equal(qtyProblem(p(1, 3), 1), '최소 3마부터 살 수 있어요');
  assert.equal(qtyProblem(p(0.5, 1.5), 1), '최소 1.5마부터 살 수 있어요');
  assert.equal(qtyProblem(p(2, 2), 3), '2마 단위로 살 수 있어요');
});
