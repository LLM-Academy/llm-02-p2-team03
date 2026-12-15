import { test } from 'node:test';
import assert from 'node:assert/strict';
import { qtyProblem, lineAmount, normalizeQty, orderFromCart } from '../src/shop/rules.ts';
import { contractRow } from './repo.contract.ts';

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

// ───────── 금액·수량 맞추기, 장바구니 주문 (Task 16) ─────────

test('lineAmount: 수량 × 단가를 원 단위로 반올림한다 (부동소수점 꼬리는 버린다)', () => {
  assert.equal(lineAmount(2, 5000), 10000);
  assert.equal(lineAmount(0.5, 7001), 3501);
  assert.equal(lineAmount(1.005, 1000), 1005, '1.005 × 1000 = 1004.9999…가 1004가 되지 않는다');
  assert.equal(lineAmount(0.1 + 0.2, 1000), 300);
  assert.equal(lineAmount(1.5, 3333), 5000);
  assert.ok(Number.isInteger(lineAmount(0.7, 1234)));
});

test('normalizeQty: 판매 단위 격자에 맞춰 저장할 값을 만든다', () => {
  assert.equal(normalizeQty(p(0.1, 0.1), 0.1 + 0.2), 0.3);
  assert.equal(normalizeQty(p(0.5, 0.5), 1.5000000000001), 1.5);
  assert.equal(normalizeQty(p(1, 1), 3), 3);
  assert.equal(normalizeQty(p(0.25, 0.25), 0.75), 0.75);
});

test('orderFromCart: 줄마다 지금 상품의 가게·이름·단가, 금액은 lineAmount, 결제 전, 장바구니 주문', () => {
  const a = contractRow('P001', 'S01', { name: '리넨', pricePerMa: 7001 });
  const b = contractRow('P003', 'S02', { name: '면', pricePerMa: 1500 });
  const now = new Date('2026-12-15T01:00:00Z');
  const o = orderFromCart({
    user: { id: 'c1', role: 'customer', name: '손님' },
    lines: [{ product: a, qtyMa: 0.5 }, { product: b, qtyMa: 3 }],
    ids: { order: 'OAAAAAAAAAAAA', items: ['IAAAAAAAAAAA1', 'IAAAAAAAAAAA2'] },
    now,
  });
  assert.deepEqual(o, {
    id: 'OAAAAAAAAAAAA', userId: 'c1', source: 'cart', totalAmount: 3501 + 4500, status: 'pending_payment', createdAt: now.toISOString(),
    items: [
      { id: 'IAAAAAAAAAAA1', orderId: 'OAAAAAAAAAAAA', productId: 'P001', storeId: 'S01', productName: '리넨', qtyMa: 0.5, pricePerMa: 7001, amount: 3501, prepStatus: 'pending' },
      { id: 'IAAAAAAAAAAA2', orderId: 'OAAAAAAAAAAAA', productId: 'P003', storeId: 'S02', productName: '면', qtyMa: 3, pricePerMa: 1500, amount: 4500, prepStatus: 'pending' },
    ],
  });
  const base = { user: { id: 'c1', role: 'customer' as const, name: '손님' }, now };
  assert.throws(() => orderFromCart({ ...base, lines: [], ids: { order: 'OAAAAAAAAAAAA', items: [] } }));
  assert.throws(() => orderFromCart({ ...base, lines: [{ product: a, qtyMa: 1 }], ids: { order: 'OAAAAAAAAAAAA', items: [] } }));
  assert.throws(() => orderFromCart({ ...base, lines: [{ product: { ...a, pricePerMa: 0 }, qtyMa: 1 }], ids: { order: 'OAAAAAAAAAAAA', items: ['IAAAAAAAAAAA1'] } }));
});

test('금액 계산은 src/calc에 있다: rules의 lineAmount는 calc의 것을 그대로 내보낸다', async () => {
  const calc = await import('../src/calc/amount.ts');
  assert.equal(calc.lineAmount, lineAmount);
});

test('orderFromCart: 고른 색이 있으면 주문 줄의 원단 이름에 붙고, 없으면 이름 그대로다', () => {
  const line = (id: string, name: string) => ({ id, storeId: 'S01', name, pricePerMa: 1000 } as any);
  const o = orderFromCart({
    user: { id: 'c1' } as any, now: new Date('2026-12-15T00:00:00Z'), ids: { order: 'O1', items: ['I1', 'I2'] },
    lines: [{ product: line('A', '면 거즈'), qtyMa: 2, color: '딥그린/화이트' }, { product: line('B', '린넨'), qtyMa: 1 }],
  });
  assert.deepEqual(o.items.map(i => i.productName), ['면 거즈 (색: 딥그린/화이트)', '린넨']);
});
