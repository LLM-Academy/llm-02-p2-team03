import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryRepo } from '../src/repo/memory.ts';
import type { ProductRow } from '../src/types.ts';

const row = (id: string, o: Partial<ProductRow> = {}): ProductRow => ({
  id, storeId: 'S01', name: id, widthCm: 110, sellUnitMa: 1, minMa: 1, pricePerMa: 1000,
  material: '면', thickness: '중간' as any, color: '흰색', uses: [],
  inStock: true, status: 'visible', isDemo: false, createdAt: '2026-01-01T00:00:00.000Z', ...o,
});
const { id: _i, createdAt: _c, ...draft } = row('x');

test('insertProduct는 가장 큰 번호 다음 id와 createdAt을 준다', async () => {
  const repo = memoryRepo({ products: [row('P003'), row('P018')] }, () => new Date('2026-12-11T00:00:00Z'));
  const p = await repo.insertProduct(draft);
  assert.equal(p.id, 'P019');
  assert.equal(p.createdAt, '2026-12-11T00:00:00.000Z');
  assert.deepEqual(await repo.getProduct('P019'), p);
});
test('비어 있으면 P001부터', async () => {
  assert.equal((await memoryRepo().insertProduct(draft)).id, 'P001');
});
test('listProducts는 숨긴 상품을 빼고, includeHidden이면 넣는다', async () => {
  const repo = memoryRepo({ products: [row('P001'), row('P002', { status: 'hidden' })] });
  assert.deepEqual((await repo.listProducts()).map(p => p.id), ['P001']);
  assert.deepEqual((await repo.listProducts({ includeHidden: true })).map(p => p.id), ['P001', 'P002']);
});
test('listProducts는 storeId로 거른다', async () => {
  const repo = memoryRepo({ products: [row('P001'), row('P002', { storeId: 'S02' })] });
  assert.deepEqual((await repo.listProducts({ storeId: 'S02' })).map(p => p.id), ['P002']);
});
test('getProduct는 없으면 undefined', async () => assert.equal(await memoryRepo().getProduct('P001'), undefined));
test('updateProduct는 가게가 같을 때만 고친다', async () => {
  const repo = memoryRepo({ products: [row('P001')] });
  assert.equal(await repo.updateProduct('P001', 'S99', { name: '해킹' }), undefined);
  assert.equal((await repo.getProduct('P001'))?.name, 'P001');
  const u = await repo.updateProduct('P001', 'S01', { name: '새 이름' });
  assert.equal(u?.name, '새 이름');
  assert.equal((await repo.getProduct('P001'))?.name, '새 이름');
  assert.equal(await repo.updateProduct('P404', 'S01', {}), undefined);
});
test('seed를 바깥에서 바꿔도 저장소는 영향이 없다', async () => {
  const seed = [row('P001')];
  const repo = memoryRepo({ products: seed });
  seed[0].name = '바뀜';
  assert.equal((await repo.getProduct('P001'))?.name, 'P001');
});
