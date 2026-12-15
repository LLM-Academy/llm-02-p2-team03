import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assignStores, colorKo, convert, parseCsv, pickStores, pricePerMaOf, takeTurns, thicknessOf, toProduct, washKo, type Raw } from '../db/fabrics.ts';
import { productSchema } from '../src/data.ts';

const raw = (over: Raw = {}): Raw => ({
  원단코드: 'QL-000001', 원단종류: 'Woven > Twill Weave > Twill', 섬유구성: 'Polyester 95%, Spandex 5%',
  '중량(gsm)': '124', '폭(inch)': '58', '두께(mm)': '0.19', 신축성: 'stretchable', 패턴: 'Stripes',
  '가공/후가공': 'Mechanical > Brushed (front)', 기능: '', 해시태그: '', 추천용도: 'Dresses, Shirts',
  '세탁 및 취급': 'Machine wash cold / Gentle / Turn inside out before washing, Do not wring', 원사브랜드: '',
  '최저가(KRW/yd)': '6875', '샘플가(KRW/yd)': '12100', '샘플 최소주문(yd)': '1', '벌크 최소주문(yd)': '50', '컬러 수': '3',
  ...over,
});

test('따옴표 안의 쉼표와 줄바꿈을 한 칸으로 읽는다', () => {
  assert.deepEqual(parseCsv('﻿a,b\r\n1,"x, y\nz"\r\n'), [{ a: '1', b: 'x, y\nz' }]);
});

test('원단 한 줄을 서버 규칙에 맞는 상품으로 바꾼다', () => {
  const p = toProduct(raw(), 'Navy/White');
  assert.equal(p.name, '네이비·화이트 줄무늬 폴리에스터 스판 트윌');
  assert.equal(p.widthCm, 147);
  assert.equal(p.pricePerMa, 11900);
  assert.equal(p.minMa, 1);
  assert.equal(p.material, '폴리에스터');
  assert.equal(p.thickness, '얇음');
  assert.equal(p.color, '네이비·화이트');
  assert.deepEqual(p.uses, ['옷']);
  assert.equal(p.sources, undefined);
  assert.equal(p.stretch, '조금');
  assert.equal(p.blend, '폴리에스터 95%, 스판 5%');
  assert.equal(p.wash, '찬물 세탁기 · 약하게 · 뒤집어 세탁 · 비틀어 짜지 않기');
  assert.deepEqual(p.tags, ['기모']);
  assert.equal(p.intro, '색상 3가지 · 중량 124g/㎡ · 두께 0.19mm');
  assert.equal(p.isDemo, true);
  assert.equal(productSchema.safeParse({ ...p, storeId: 'S01' }).success, true);
});

test('샘플가가 없으면 최저가와 벌크 최소주문을 쓴다', () => {
  const p = toProduct(raw({ '샘플가(KRW/yd)': '', '샘플 최소주문(yd)': '' }), 'Beige');
  assert.equal(p.pricePerMa, pricePerMaOf(6875));
  assert.equal(p.minMa, 50);
});

test('용도: 원본에 적힌 것은 그대로, 나머지는 원단 성격으로 추정하고 추정 표시를 남긴다', () => {
  const p = (over: Raw) => toProduct(raw({ '가공/후가공': '', ...over }), 'Black');
  // 원본에 적힌 것만 있는 줄은 추정 표시가 없다
  assert.deepEqual(p({ 해시태그: 'Kids' }).uses, ['아기 옷', '옷']);
  assert.equal(p({ 해시태그: 'Kids' }).sources, undefined);
  assert.deepEqual(p({ 추천용도: '', 원단종류: 'Animal Alternatives > Vegan Leather' }).uses, ['소품', '가방']);
  assert.deepEqual(p({ 원단종류: 'Woven > Plain > Chiffon', 섬유구성: 'Polyester 100%', '중량(gsm)': '70' }).uses, ['옷', '커튼']);
  assert.deepEqual(p({ 원단종류: 'Woven > Double Weave', 섬유구성: 'Polyester 100%', '중량(gsm)': '300' }).uses, ['옷', '커튼']);
  assert.deepEqual(p({ 원단종류: 'Woven > Plain > Plain Weave', 섬유구성: 'Cotton 100%', '중량(gsm)': '120' }).uses, ['아기 옷', '옷', '소품', '침구']);
  assert.deepEqual(p({ 원단종류: 'Woven > Plain > Plain Weave', 섬유구성: 'Linen 100%', '중량(gsm)': '180' }).uses, ['옷', '소품', '커튼', '침구']);
  assert.deepEqual(p({ 원단종류: 'Woven > Twill Weave > Denim', 섬유구성: 'Cotton 100%', '중량(gsm)': '400' }).uses, ['옷', '소품', '가방']);
  assert.deepEqual(p({ 원단종류: 'Woven > Plain > Chiffon', 섬유구성: 'Polyester 100%' }).sources, { uses: '추정' });
  // 어디에도 안 맞고 추천용도도 없으면 옷
  assert.deepEqual(p({ 추천용도: '', 원단종류: 'Knit > Mesh', 섬유구성: 'Nylon 100%' }).uses, ['옷']);
});

test('두께·색·세탁 글', () => {
  assert.deepEqual([129, 130, 250, 251].map(thicknessOf), ['얇음', '보통', '보통', '두꺼움']);
  assert.equal(colorKo('Pale Blue'), '하늘색');
  assert.equal(washKo('Non-chlorine bleach when needed, for whites only / Do not wring, Do not rub'), '흰색만 산소계 표백제 · 비틀어 짜지 않기 · 문지르지 않기');
  assert.equal(washKo(''), undefined);
});

test('가게마다 정한 수를 넘기지 않고 어울리는 가게부터 채운다', () => {
  const rows = [
    raw({ 원단코드: 'A', 원단종류: 'Woven > Plain > Plain Weave', 섬유구성: 'Cotton 100%', '가공/후가공': '' }),
    raw({ 원단코드: 'B', 원단종류: 'Woven > Plain > Plain Weave', 섬유구성: 'Linen 100%', '가공/후가공': '' }),
    raw({ 원단코드: 'C', 원단종류: 'Knit > Double > Rib', 섬유구성: 'Wool 100%', '가공/후가공': '' }),
    raw({ 원단코드: 'D', 원단종류: 'Woven > Plain > Plain Weave', 섬유구성: 'Cotton 100%', '가공/후가공': '' }),
  ];
  const m = assignStores(rows, 1);
  assert.equal(m.get('A'), 'S01');
  assert.equal(m.get('B'), 'S02');
  assert.equal(m.get('C'), 'S05');
  assert.notEqual(m.get('D'), 'S01');
  assert.equal(new Set(m.values()).size, 4);
});

test('convert는 첫 실제 색과 사진 경로를 붙인다', () => {
  const [p] = convert([raw()], [
    { 원단코드: 'QL-000001', 상품유형: 'dummy_pseudo', 컬러명: '' },
    { 원단코드: 'QL-000001', 상품유형: 'actual_color', 컬러명: 'Ivory' },
    { 원단코드: 'QL-000001', 상품유형: 'actual_color', 컬러명: 'Black' },
  ]);
  assert.equal(p!.color, '아이보리');
  assert.equal(p!.thumbPath, `${p!.storeId}/QL-000001.jpg`);
});

test('takeTurns는 갈래마다 한 개씩 돌아가며 세운다', () => {
  const order = takeTurns(['a1', 'a2', 'a3', 'b1', 'c1'], [x => x[0]!]);
  assert.deepEqual(order, ['a1', 'b1', 'c1', 'a2', 'a3']);
});

test('전체 원본에서는 가게 성격에 맞는 원단만 종류를 고르게 뽑는다', () => {
  const rows: Raw[] = [];
  const add = (n: number, prefix: string, over: Raw) => {
    for (let i = 0; i < n; i++) rows.push(raw({ 원단코드: `${prefix}${i}`, '가공/후가공': '', '중량(gsm)': '150', ...over }));
  };
  add(8, 'P', { 원단종류: 'Woven > Plain > Plain Weave', 섬유구성: 'Cotton 100%' });
  add(2, 'G', { 원단종류: 'Woven > Plain > Gauze', 섬유구성: 'Cotton 100%' });
  add(4, 'L', { 원단종류: 'Woven > Plain > Plain Weave', 섬유구성: 'Linen 100%' });
  add(4, 'V', { 원단종류: 'Animal Alternatives > Vegan Leather', 섬유구성: 'Polyester 100%' });
  add(4, 'C', { 원단종류: 'Woven > Plain > Chiffon', 섬유구성: 'Polyester 100%' });
  add(4, 'R', { 원단종류: 'Knit > Double > Rib', 섬유구성: 'Cotton 95%, Spandex 5%' });
  add(3, 'X', { 원단종류: 'Woven > Plain > Plain Weave', 섬유구성: 'Linen 100%', '샘플가(KRW/yd)': '' }); // 샘플가 없음 → 빠진다
  add(3, 'N', { 원단종류: 'Woven > Plain > Plain Weave', 섬유구성: 'Nylon 100%' });                    // 어느 가게에도 안 맞음
  const colors = new Map(rows.map(r => [r['원단코드']!, 'Beige']));
  const m = pickStores(rows, colors, 4);
  const of = (store: string) => [...m].filter(([, s]) => s === store).map(([id]) => id[0]).sort().join('');
  assert.equal(m.size, 20);
  assert.equal(of('S01'), 'GGPP'); // 평직 8개, 거즈 2개 → 2개씩
  assert.equal(of('S02'), 'LLLL');
  assert.equal(of('S03'), 'VVVV');
  assert.equal(of('S04'), 'CCCC');
  assert.equal(of('S05'), 'RRRR');
  assert.throws(() => pickStores(rows, colors, 5), /S02: 어울리는 원단이 4개뿐/);
});
