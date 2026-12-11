import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Repo } from '../src/repo/repo.ts';
import type { ProductRow } from '../src/types.ts';

/**
 * Repo 계약 테스트. 메모리 판(repo.memory.test.ts)과 Supabase 판(repo.db.ts)이 같이 돌린다.
 *
 * make()는 테스트마다 "새" 저장소를 돌려줘야 하고, 그 저장소는 아래 계약 상태여야 한다.
 *   가게 a(보임 1, 숨김 1)와 가게 b(보임 1)의 상품 3개. 가게 none은 상품이 없다.
 *   모든 상품 중 id가 가장 큰 것이 maxId이고, insertProduct는 그 다음 번호를 붙여야 한다.
 * test:db의 make는 이 상태를 스스로 만들고 지워야 한다(test/repo.db.ts 참고).
 * 이 파일은 상품 id가 가장 큰 번호 + 1이 되는지만 본다(번호 값은 make가 알려 준다).
 */
export interface ContractWorld {
  repo: Repo;
  /** 계약 상태의 상품 id (가장 큰 번호 하나를 maxId로 따로 둔다) */
  ids: { visible1: string; hidden1: string; visible2: string };
  maxId: string;
  stores: { a: string; b: string; none: string };
}

export const nextOf = (id: string): string => {
  const n = /^P(\d+)$/.exec(id);
  if (!n) throw new Error('P### 모양이 아니에요: ' + id);
  return 'P' + String(Number(n[1]) + 1).padStart(n[1].length, '0');
};

export const contractRow = (id: string, storeId: string, o: Partial<ProductRow> = {}): ProductRow => ({
  id, storeId, name: id, widthCm: 110, sellUnitMa: 1, minMa: 1, pricePerMa: 1000,
  material: '면', thickness: '보통', color: '흰색', uses: [],
  inStock: true, status: 'visible', isDemo: false, createdAt: '2026-01-01T00:00:00.000Z', ...o,
});

export function repoContract(name: string, make: () => Promise<ContractWorld & { done?: () => Promise<void> }>): void {
  const withWorld = (title: string, fn: (w: ContractWorld) => Promise<void>) =>
    test(`${name}: ${title}`, async () => {
      const w = await make();
      try { await fn(w); } finally { await w.done?.(); }
    });

  withWorld('숨긴 상품은 기본 목록에 없다', async w => {
    const ids = (await w.repo.listProducts()).map(p => p.id);
    assert.ok(ids.includes(w.ids.visible1));
    assert.ok(ids.includes(w.ids.visible2));
    assert.ok(!ids.includes(w.ids.hidden1));
  });

  withWorld('includeHidden과 storeId로 그 가게의 숨긴 상품을 본다', async w => {
    const mine = (await w.repo.listProducts({ storeId: w.stores.a, includeHidden: true })).map(p => p.id).sort();
    assert.deepEqual(mine, [w.ids.visible1, w.ids.hidden1].sort());
    const other = (await w.repo.listProducts({ storeId: w.stores.b, includeHidden: true })).map(p => p.id);
    assert.deepEqual(other, [w.ids.visible2]);
  });

  withWorld('insertProduct는 다음 번호를 붙인다 (예: P018 다음은 P019)', async w => {
    const { id: _i, createdAt: _c, ...draft } = contractRow('x', w.stores.a);
    const p = await w.repo.insertProduct(draft);
    assert.equal(p.id, nextOf(w.maxId));
    assert.equal(p.storeId, w.stores.a);
    assert.ok(p.createdAt);
    assert.deepEqual(await w.repo.getProduct(p.id), p);
  });

  withWorld('updateProduct는 가게가 다르면 undefined이고 값이 바뀌지 않는다', async w => {
    const before = await w.repo.getProduct(w.ids.visible1);
    assert.equal(await w.repo.updateProduct(w.ids.visible1, w.stores.b, { name: '해킹' }), undefined);
    assert.deepEqual(await w.repo.getProduct(w.ids.visible1), before);
    const ok = await w.repo.updateProduct(w.ids.visible1, w.stores.a, { name: '새 이름' });
    assert.equal(ok?.name, '새 이름');
    assert.equal((await w.repo.getProduct(w.ids.visible1))?.name, '새 이름');
  });

  withWorld('thumbUploadUrl은 주소와 토큰을 돌려준다', async w => {
    const r = await w.repo.thumbUploadUrl(`${w.stores.a}/x.png`);
    assert.ok(r.uploadUrl);
    assert.ok(r.token);
  });
}
