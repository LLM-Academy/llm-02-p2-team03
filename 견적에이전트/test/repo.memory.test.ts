import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryRepo } from '../src/repo/memory.ts';
import { repoContract, contractRow } from './repo.contract.ts';

// 계약 상태: 가게 CT1(P001 보임, P002 숨김), CT2(P003 보임)
repoContract('memory', async () => ({
  repo: memoryRepo({
    products: [
      contractRow('P001', 'S01'),
      contractRow('P002', 'S01', { status: 'hidden' }),
      contractRow('P003', 'S02'),
    ],
  }),
  ids: { visible1: 'P001', hidden1: 'P002', visible2: 'P003' },
  maxId: 'P003',
  stores: { a: 'S01', b: 'S02', none: 'S09' },
}));

// 아래는 메모리 판만의 시험
test('insertProduct는 createdAt을 now()로 정하고, 비어 있으면 P001부터', async () => {
  const { id: _i, createdAt: _c, ...draft } = contractRow('x', 'S01');
  const repo = memoryRepo({}, () => new Date('2026-12-11T00:00:00Z'));
  const p = await repo.insertProduct(draft);
  assert.equal(p.id, 'P001');
  assert.equal(p.createdAt, '2026-12-11T00:00:00.000Z');
});
test('listProducts는 없는 가게면 빈 목록, getProduct는 없으면 undefined', async () => {
  const repo = memoryRepo({ products: [contractRow('P001', 'S01')] });
  assert.deepEqual(await repo.listProducts({ storeId: 'S99' }), []);
  assert.equal(await repo.getProduct('P404'), undefined);
  assert.equal(await repo.updateProduct('P404', 'S01', {}), undefined);
});
test('seed를 바깥에서 바꿔도 저장소는 영향이 없다', async () => {
  const seed = [contractRow('P001', 'S01')];
  const repo = memoryRepo({ products: seed });
  seed[0].name = '바뀜';
  assert.equal((await repo.getProduct('P001'))?.name, 'P001');
});
test('logSearch는 단어와 종류와 시각만 남기고, 빈 목록은 아무것도 안 한다', async () => {
  const repo = memoryRepo();
  await repo.logSearch([], new Date('2026-12-11T00:00:00Z'));
  assert.deepEqual(repo.searchLog(), []);
  await repo.logSearch([{ word: '면', kind: 'material' }, { word: '아기 옷', kind: 'use' }], new Date('2026-12-11T00:00:00Z'));
  assert.deepEqual(repo.searchLog(), [
    { word: '면', kind: 'material', at: '2026-12-11T00:00:00.000Z' },
    { word: '아기 옷', kind: 'use', at: '2026-12-11T00:00:00.000Z' },
  ]);
});
