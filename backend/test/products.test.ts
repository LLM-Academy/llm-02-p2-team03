import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProductStore, type FabricConditions } from '../src/catalog/products.ts';
import { P, products } from './helpers.ts';

const store = createProductStore(products);
const ids = (c: FabricConditions) => store.find(c).map(m => m.product.id);

test('용도는 반드시 맞아야 한다', () => {
  assert.deepEqual(ids({ use: '아기 옷' }), ['P001', 'P002']);
  assert.deepEqual(ids({ use: '커튼' }), ['P003']);
  assert.deepEqual(ids({ use: '침구' }), []);
  assert.deepEqual(ids({ use: '커튼', materials: ['면'] }), ['P003']);
});
test('나머지 조건이 많이 맞는 순서, 다른 점 표시', () => {
  const r = store.find({ use: '아기 옷', thickness: ['얇음'] });
  assert.deepEqual(r.map(m => m.product.id), ['P002', 'P001']);
  assert.deepEqual(r[0].matched, ['용도: 아기 옷', '두께: 얇음']);
  assert.deepEqual(r[1].differs, ['두께가 달라요: 보통']);
});
test('22번: 색 조건', () => {
  const r = store.find({ use: '아기 옷', colors: ['하늘색'] });
  assert.deepEqual(r.map(m => m.product.id), ['P002', 'P001']);
  assert.deepEqual(r[1].differs, ['색이 달라요: 아이보리']);
});
test('26번: 원단 이름으로 찾으면 용도를 따지지 않는다', () => {
  assert.deepEqual(ids({ materials: ['린넨'] }), ['P003']);
  assert.deepEqual(store.find({ materials: ['린넨'] })[0].matched, ['소재: 린넨']);
  assert.deepEqual(ids({ materials: ['가죽'] }), []);
});
test("소재는 다르게 불러도 찾는다: '폴리' = 폴리에스터, '리넨' = 린넨, 인조가죽은 이름으로", () => {
  const s = createProductStore([
    { ...P('P001'), id: 'A', material: '폴리에스터', name: '블랙 폴리에스터 새틴' }, { ...P('P001'), id: 'B', material: '린넨' },
    { ...P('P001'), id: 'C', material: '레이온', name: '블랙 줄무늬 레이온 인조가죽' },
  ]);
  const found = (m: string) => s.find({ materials: [m] }).map(x => x.product.id);
  assert.deepEqual([found('폴리'), found('폴리에스터'), found('리넨'), found('레이온'), found('가죽')], [['A'], ['A'], ['B'], ['C'], ['C']]);
  assert.deepEqual(s.find({ use: '아기 옷', materials: ['폴리'] })[0].matched, ['용도: 아기 옷', '소재: 폴리에스터']);
});
test('등록된 소재는 상품이 많은 순서', () => assert.deepEqual(store.registeredMaterials(), ['면', '린넨']));
test('조건이 없으면 아무것도 추천하지 않는다', () => assert.deepEqual(ids({}), []));
test('최대 3개', () => {
  const many = createProductStore([1, 2, 3, 4, 5].map(n => ({ ...P('P001'), id: 'X' + n })));
  assert.equal(many.find({ use: '옷' }).length, 3);
});
test('등록된 용도와 없는 상품 ID', () => {
  assert.deepEqual(store.registeredUses(), ['아기 옷', '옷', '소품', '커튼']);
  assert.equal(store.get('P999'), undefined);
  assert.equal(store.get('P001')?.name, '20수 면 평직');
});
test('동점이면 고객이 직접 말한 색이 맞는 원단이 위', () => {
  // P001은 색이 다르고 P002는 두께가 달라 다른 점이 하나씩이다
  assert.deepEqual(ids({ use: '아기 옷', thickness: ['보통'], colors: ['하늘색'] }), ['P002', 'P001']);
  assert.deepEqual(ids({ use: '아기 옷', thickness: ['보통'] }), ['P001', 'P002']);
});
