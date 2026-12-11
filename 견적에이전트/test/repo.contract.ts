import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Repo } from '../src/repo/repo.ts';
import type { ProductRow } from '../src/types.ts';
import type { QuoteRequest } from '../src/quote/transitions.ts';
import { newSession, type Session } from '../src/agent/session.ts';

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

export const contractQuote = (id: string, o: Partial<QuoteRequest> = {}): QuoteRequest => ({
  id, productId: 'P001', productName: '20수 면 평직', customerName: '손님',
  userId: 'U1', storeId: 'S01', sessionId: 'sess1',
  itemText: '아기 원피스', inputs: { type: 'clothes', item: '아기 원피스', size: 90, count: 1 },
  needMa: 1.5, buyMa: 2, pricePerMa: 5000, amount: 10000, belowMin: false, direct: false,
  status: 'requested', requestedAt: '2026-12-15T01:00:00.000Z', ...o,
});

const contractSession = (id: string, o: Partial<Session> = {}): Session => ({
  ...newSession(id, 'U1', new Date('2026-12-11T00:00:00Z')), ...o,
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

  withWorld('insertQuote 뒤 getQuote는 같은 값을 돌려주고, 없는 id는 undefined', async w => {
    const q = contractQuote('Q1', { merchant: { kind: 'accept', readyIn: '내일' } });
    await w.repo.insertQuote(q);
    assert.deepEqual(await w.repo.getQuote('Q1'), q);
    assert.equal(await w.repo.getQuote('Q404'), undefined);
  });

  withWorld('같은 id로 insertQuote하면 거절된다', async w => {
    await w.repo.insertQuote(contractQuote('Q1'));
    await assert.rejects(w.repo.insertQuote(contractQuote('Q1', { buyMa: 5 })));
    assert.equal((await w.repo.getQuote('Q1'))?.buyMa, 2);
  });

  withWorld('updateQuote는 상태가 다르면 false이고 값이 그대로다', async w => {
    await w.repo.insertQuote(contractQuote('Q1'));
    const before = await w.repo.getQuote('Q1');
    assert.equal(await w.repo.updateQuote('Q1', 'preparing', contractQuote('Q1', { status: 'ready' })), false);
    assert.deepEqual(await w.repo.getQuote('Q1'), before);
    assert.equal(await w.repo.updateQuote('Q404', 'requested', contractQuote('Q404', { status: 'ready' })), false);
    assert.equal(await w.repo.updateQuote('Q1', 'requested', contractQuote('Q1', { status: 'awaiting_payment' })), true);
    assert.equal((await w.repo.getQuote('Q1'))?.status, 'awaiting_payment');
  });

  withWorld('같은 expect로 동시에 updateQuote하면 하나만 true다', async w => {
    await w.repo.insertQuote(contractQuote('Q1'));
    const rs = await Promise.all([
      w.repo.updateQuote('Q1', 'requested', contractQuote('Q1', { status: 'cancelled' })),
      w.repo.updateQuote('Q1', 'requested', contractQuote('Q1', { status: 'awaiting_payment' })),
    ]);
    assert.equal(rs.filter(Boolean).length, 1);
  });

  withWorld('listQuotes는 userId나 storeId로 거르고 최근 것이 위다', async w => {
    await w.repo.insertQuote(contractQuote('Q1', { userId: 'U1', storeId: 'S01', requestedAt: '2026-12-15T01:00:00.000Z' }));
    await w.repo.insertQuote(contractQuote('Q2', { userId: 'U2', storeId: 'S01', requestedAt: '2026-12-15T03:00:00.000Z' }));
    await w.repo.insertQuote(contractQuote('Q3', { userId: 'U1', storeId: 'S02', requestedAt: '2026-12-15T02:00:00.000Z' }));
    const ids = async (f: { userId?: string; storeId?: string }) => (await w.repo.listQuotes(f)).map(q => q.id);
    assert.deepEqual(await ids({}), ['Q2', 'Q3', 'Q1']);
    assert.deepEqual(await ids({ userId: 'U1' }), ['Q3', 'Q1']);
    assert.deepEqual(await ids({ storeId: 'S01' }), ['Q2', 'Q1']);
    assert.deepEqual(await ids({ userId: 'U1', storeId: 'S01' }), ['Q1']);
    assert.deepEqual(await ids({ userId: 'U9' }), []);
  });

  withWorld('saveSession은 같은 id면 덮어쓰고 userId는 바뀌지 않는다', async w => {
    await w.repo.saveSession(contractSession('sess1', { title: '처음' }));
    await w.repo.saveSession(contractSession('sess1', { title: '나중', messages: [{ role: 'user', content: '안녕' }] }));
    const got = await w.repo.getSession('sess1');
    assert.equal(got?.title, '나중');
    assert.equal(got?.userId, 'U1');
    assert.deepEqual(got?.messages, [{ role: 'user', content: '안녕' }]);
    await assert.rejects(w.repo.saveSession(contractSession('sess1', { userId: 'U2', title: '가로채기' })));
    assert.equal((await w.repo.getSession('sess1'))?.userId, 'U1');
    assert.equal(await w.repo.getSession('nope'), undefined);
  });

  withWorld('listSessions는 제목이 빈 세션을 빼고 최근 것부터 준다', async w => {
    await w.repo.saveSession(contractSession('a', { title: '오래된', updatedAt: '2026-12-11T01:00:00.000Z' }));
    await w.repo.saveSession(contractSession('b', { title: '최근', updatedAt: '2026-12-11T03:00:00.000Z', quoteRequestId: 'Q1' }));
    await w.repo.saveSession(contractSession('c', { title: '', updatedAt: '2026-12-11T04:00:00.000Z' }));
    await w.repo.saveSession(contractSession('d', { title: '남의 것', userId: 'U2', updatedAt: '2026-12-11T05:00:00.000Z' }));
    assert.deepEqual(await w.repo.listSessions('U1'), [
      { id: 'b', title: '최근', updatedAt: '2026-12-11T03:00:00.000Z', quoteRequestId: 'Q1' },
      { id: 'a', title: '오래된', updatedAt: '2026-12-11T01:00:00.000Z' },
    ]);
  });
}
