import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calcQuote, type Quote } from '../src/calc/quote.ts';
import { P } from './helpers.ts';

const q = (needCm: number, id: string) => calcQuote(needCm, P(id));
const pick = ({ needMa, buyMa, belowMin, amount }: Quote) => ({ needMa, buyMa, belowMin, amount });

test('기획 11장 1~4번', () => {
  assert.deepEqual(pick(q(110, 'P001')), { needMa: 1.34, buyMa: 2, belowMin: false, amount: 10000 });
  assert.deepEqual(pick(q(280, 'P001')), { needMa: 3.42, buyMa: 4, belowMin: false, amount: 20000 });
  assert.deepEqual(pick(q(68, 'P001')),  { needMa: 0.83, buyMa: 1, belowMin: false, amount: 5000 });
  assert.deepEqual(pick(q(520, 'P003')), { needMa: 6.36, buyMa: 7, belowMin: false, amount: 63000 });
});
test('기획 11장 13·14·18번: 최소 판매 단위 미달', () => {
  assert.deepEqual(pick(q(17, 'P002')), { needMa: 0.21, buyMa: 2, belowMin: true, amount: 14000 });
  assert.equal(q(17, 'P002').leftoverMa, 1.8);
  assert.deepEqual(pick(q(90, 'P002')), { needMa: 1.1, buyMa: 2, belowMin: true, amount: 14000 });
  assert.equal(q(90, 'P002').leftoverMa, 0.9);
  assert.deepEqual(pick(q(90, 'P003')), { needMa: 1.1, buyMa: 3, belowMin: true, amount: 27000 });
  assert.equal(q(90, 'P003').leftoverMa, 1.9);
});
test('올림 경계: 딱 맞으면 한 단위 더 올리지 않는다', () => {
  assert.equal(q(450, 'P002').buyMa, 5.5);
  assert.equal(q(451, 'P002').buyMa, 6);
});
test('기획 11장 28·29번: 직접 입력한 양은 여유분을 더하지 않는다', () => {
  const a = calcQuote(180, P('P001'), { direct: true });
  assert.deepEqual([a.needMa, a.buyMa, a.amount, a.leftoverMa, a.direct], [2, 2, 10000, 0, true]);
  const b = calcQuote(150, P('P002'), { direct: true });
  assert.deepEqual([b.needMa, b.buyMa, b.belowMin, b.amount, b.leftoverMa], [1.67, 2, false, 14000, 0.3]);
  const s = a.steps.join(' ');
  assert.ok(s.includes('여유분은 포함되지 않았어요') && !s.includes('여유분 10% 포함'));
  assert.equal(q(110, 'P001').direct, false);
});
test('계산 과정에 기준 문구가 들어간다', () => {
  const s = q(110, 'P001').steps.join(' ');
  assert.ok(s.includes('여유분 10% 포함') && s.includes('1마 = 90cm 기준'));
});
test('잘못된 길이는 던진다', () => {
  assert.throws(() => q(0, 'P001'), RangeError);
  assert.throws(() => q(12.5, 'P001'), RangeError);
});
test('홀수 단가 × 반 마: 금액은 원 단위 정수(lineAmount)다', () => {
  const odd = { ...P('P001'), pricePerMa: 3333, sellUnitMa: 0.5, minMa: 0.5 };
  const a = calcQuote(135, odd, { direct: true });          // 1.5마 × 3,333원 = 4,999.5원
  assert.deepEqual([a.buyMa, a.amount], [1.5, 5000]);
  assert.ok(Number.isInteger(calcQuote(100, odd).amount));   // 1.5마(여유분 포함)
});
