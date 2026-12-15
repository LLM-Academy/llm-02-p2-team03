import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calcQuote, allowanceOf, type Quote } from '../src/calc/quote.ts';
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

// ── 여유분 = 재단 여유 5% + 세탁 수축(원단별) ──
const fabric = (o: Record<string, unknown>) => ({ ...P('P001'), sellUnitMa: 0.5, minMa: 0.5, ...o }) as any;

test('allowanceOf: 세탁 수축은 원단에 따라 다르다 (합성섬유 0, 면·린넨·울 5, 레이온 10)', () => {
  const pct = (o: Record<string, unknown>) => { const a = allowanceOf(fabric(o)); return [a.cutPct, a.shrinkPct]; };
  assert.deepEqual(pct({ material: '면' }), [5, 5]);
  assert.deepEqual(pct({ material: '린넨' }), [5, 5]);
  assert.deepEqual(pct({ material: '라미' }), [5, 5]);
  assert.deepEqual(pct({ material: '울' }), [5, 5]);
  assert.deepEqual(pct({ material: '레이온' }), [5, 10]);
  assert.deepEqual(pct({ material: '리오셀' }), [5, 10]);
  assert.deepEqual(pct({ material: '폴리에스터' }), [5, 0]);
  assert.deepEqual(pct({ material: '나일론' }), [5, 0]);
  assert.deepEqual(pct({ material: 'PVC' }), [5, 0]);
  assert.deepEqual(pct({ material: '처음 보는 소재' }), [5, 5], '모르는 소재는 면처럼 잡는다');
});

test('allowanceOf: 물세탁하지 않는 원단은 세탁 수축을 더하지 않는다', () => {
  const shrink = (wash: string | undefined, material = '면') => allowanceOf(fabric({ material, wash })).shrinkPct;
  assert.equal(shrink('드라이클리닝만'), 0);
  assert.equal(shrink('물세탁 금지 · 얼룩만 닦기'), 0);
  assert.equal(shrink('드라이'), 0, '등록 화면의 선택지');
  assert.equal(shrink('드라이클리닝만', '레이온'), 0);
  assert.equal(shrink('찬물 세탁기 · 약하게 · 다림질 금지 · 드라이클리닝 금지'), 5, '"드라이클리닝 금지"는 물세탁하는 원단');
  assert.equal(shrink('손세탁만 · 단독 세탁'), 5);
  assert.equal(shrink('물세탁'), 5);
  assert.equal(shrink(undefined), 5, '세탁 표시가 없으면 물세탁하는 것으로 본다');
});

test('calcQuote: 여유분을 원단별로 더하고 계산 과정에 나눠 적는다', () => {
  const cotton = calcQuote(90, fabric({ material: '면' }));
  assert.equal(cotton.needMa, 1.1);          // 90 × 1.10 = 99cm
  assert.equal(cotton.buyMa, 1.5);
  assert.equal(cotton.steps[0], '여유분 10% 포함 99cm (재단 여유 5% + 세탁 수축 5%: 면)');
  const poly = calcQuote(90, fabric({ material: '폴리에스터' }));
  assert.equal(poly.needMa, 1.05);           // 90 × 1.05 = 94.5cm
  assert.equal(poly.buyMa, 1.5);
  assert.equal(poly.steps[0], '여유분 5% 포함 94.5cm (재단 여유 5%, 세탁 수축 없음: 폴리에스터)');
  const rayon = calcQuote(90, fabric({ material: '레이온' }));
  assert.equal(rayon.needMa, 1.15);          // 90 × 1.15 = 103.5cm
  assert.equal(rayon.steps[0], '여유분 15% 포함 103.5cm (재단 여유 5% + 세탁 수축 10%: 레이온)');
  const dry = calcQuote(90, fabric({ material: '면', wash: '드라이클리닝만' }));
  assert.equal(dry.needMa, 1.05);
  assert.equal(dry.steps[0], '여유분 5% 포함 94.5cm (재단 여유 5%, 세탁 수축 없음: 물세탁하지 않는 원단)');
  // 여유분에 따라 사야 하는 양이 달라지는 경계: 86cm → 면 94.6cm(1.5마), 폴리 90.3cm(1.5마) / 85cm → 면 93.5(1.5마), 폴리 89.25(1마)
  assert.equal(calcQuote(85, fabric({ material: '면' })).buyMa, 1.5);
  assert.equal(calcQuote(85, fabric({ material: '폴리에스터' })).buyMa, 1);
  assert.equal(calcQuote(90, fabric({ material: '레이온' }), { direct: true }).needMa, 1, '직접 입력은 아무것도 더하지 않는다');
});
