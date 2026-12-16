import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DuplicateQuoteForSession, PendingCartOrderExists, SessionConflict, type Repo } from '../src/repo/repo.ts';
import type { Order, OrderItem, Payment, ProductRow } from '../src/types.ts';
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

/** 장바구니 주문 하나. items의 orderId는 id로 맞춘다. totalAmount는 줄 금액의 합 */
export const contractOrder = (id: string, items: Partial<OrderItem>[], o: Partial<Order> = {}): Order => {
  const full = items.map((it, i): OrderItem => ({
    id: `I${id.slice(1)}${i}`, orderId: id, productId: 'P001', storeId: 'S01', productName: '20수 면 평직',
    qtyMa: 2, pricePerMa: 5000, amount: 10000, prepStatus: 'pending', ...it,
  }));
  return {
    id, userId: 'U1', source: 'cart', totalAmount: full.reduce((s, it) => s + it.amount, 0),
    status: 'pending_payment', createdAt: '2026-12-15T01:00:00.000Z', items: full, ...o,
  };
};

export const contractPayment = (orderId: string, o: Partial<Payment> = {}): Payment => ({
  orderId, paymentKey: 'pk_' + orderId, amount: 10000, refundedAmount: 0, status: 'done',
  method: '카드', approvedAt: '2026-12-15T01:05:00.000Z', raw: { status: 'DONE', n: [1, 2] }, ...o,
});

const contractSession = (id: string, o: Partial<Session> = {}): Session => ({
  ...newSession(id, 'U1', new Date('2026-12-11T00:00:00Z')), ...o,
});

/**
 * 견적·세션 계약 테스트가 쓰는 id. 메모리 판은 기본값을 그대로 쓰고,
 * 실제 DB(uuid·외래 키 칸)는 repo.db.ts가 진짜 id로 바꿔서 넘긴다.
 */
export interface ContractIds {
  u1: string; u2: string; u9: string;           // 회원 둘과, 견적이 없는 회원
  storeA: string; storeB: string;               // 견적 가게 둘 (listQuotes의 S01·S02)
  product: string;                              // 견적이 가리키는 상품
  session: string;                              // 견적이 가리키는 대화 (saveSession 시험에도 쓴다)
  sessions: { a: string; b: string; c: string; d: string };
  missingSession: string;                       // 없는 대화 id
}
export const defaultIds: ContractIds = {
  u1: 'U1', u2: 'U2', u9: 'U9', storeA: 'S01', storeB: 'S02', product: 'P001', session: 'sess1',
  sessions: { a: 'a', b: 'b', c: 'c', d: 'd' }, missingSession: 'nope',
};

export function repoContract(name: string, make: () => Promise<ContractWorld & { done?: () => Promise<void> }>, ids: ContractIds = defaultIds): void {
  const quote = (id: string, o: Partial<QuoteRequest> = {}) =>
    contractQuote(id, { userId: ids.u1, storeId: ids.storeA, productId: ids.product, sessionId: ids.session, ...o });
  const session = (id: string, o: Partial<Session> = {}) => contractSession(id, { userId: ids.u1, ...o });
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
    const q = quote('Q1', { merchant: { kind: 'accept', readyIn: '내일' } });
    await w.repo.insertQuote(q);
    assert.deepEqual(await w.repo.getQuote('Q1'), q);
    assert.equal(await w.repo.getQuote('Q404'), undefined);
  });

  withWorld('같은 id로 insertQuote하면 거절된다 (대화별 중복과는 다른 오류)', async w => {
    await w.repo.saveSession(session(ids.sessions.a));
    await w.repo.insertQuote(quote('Q1'));
    await assert.rejects(w.repo.insertQuote(quote('Q1', { buyMa: 5, sessionId: ids.sessions.a })), (e: unknown) => !(e instanceof DuplicateQuoteForSession));
    assert.equal((await w.repo.getQuote('Q1'))?.buyMa, 2);
  });

  withWorld('한 대화에 견적 요청은 하나뿐: 두 번째는 DuplicateQuoteForSession', async w => {
    await w.repo.insertQuote(quote('Q1'));
    await assert.rejects(w.repo.insertQuote(quote('Q2', { buyMa: 5 })), DuplicateQuoteForSession);
    assert.equal(await w.repo.getQuote('Q2'), undefined);
    assert.equal((await w.repo.getQuote('Q1'))?.buyMa, 2);
  });

  withWorld('updateQuote는 상태가 다르면 false이고 값이 그대로다', async w => {
    await w.repo.insertQuote(quote('Q1'));
    const before = await w.repo.getQuote('Q1');
    assert.equal(await w.repo.updateQuote('Q1', 'preparing', quote('Q1', { status: 'ready' })), false);
    assert.deepEqual(await w.repo.getQuote('Q1'), before);
    assert.equal(await w.repo.updateQuote('Q404', 'requested', quote('Q404', { status: 'ready' })), false);
    assert.equal(await w.repo.updateQuote('Q1', 'requested', quote('Q1', { status: 'awaiting_payment' })), true);
    assert.equal((await w.repo.getQuote('Q1'))?.status, 'awaiting_payment');
  });

  withWorld('같은 expect로 동시에 updateQuote하면 하나만 true다', async w => {
    await w.repo.insertQuote(quote('Q1'));
    const rs = await Promise.all([
      w.repo.updateQuote('Q1', 'requested', quote('Q1', { status: 'cancelled' })),
      w.repo.updateQuote('Q1', 'requested', quote('Q1', { status: 'awaiting_payment' })),
    ]);
    assert.equal(rs.filter(Boolean).length, 1);
  });

  withWorld('listQuotes는 userId나 storeId로 거르고 최근 것이 위다', async w => {
    // 견적 요청은 대화마다 하나뿐이라 대화를 따로 만든다
    for (const sid of [ids.sessions.a, ids.sessions.b]) await w.repo.saveSession(session(sid));
    await w.repo.insertQuote(quote('Q1', { userId: ids.u1, storeId: ids.storeA, requestedAt: '2026-12-15T01:00:00.000Z' }));
    await w.repo.insertQuote(quote('Q2', { userId: ids.u2, storeId: ids.storeA, sessionId: ids.sessions.a, requestedAt: '2026-12-15T03:00:00.000Z' }));
    await w.repo.insertQuote(quote('Q3', { userId: ids.u1, storeId: ids.storeB, sessionId: ids.sessions.b, requestedAt: '2026-12-15T02:00:00.000Z' }));
    const listed = async (f: { userId?: string; storeId?: string }) => (await w.repo.listQuotes(f)).map(q => q.id);
    assert.deepEqual(await listed({}), ['Q2', 'Q3', 'Q1']);
    assert.deepEqual(await listed({ userId: ids.u1 }), ['Q3', 'Q1']);
    assert.deepEqual(await listed({ storeId: ids.storeA }), ['Q2', 'Q1']);
    assert.deepEqual(await listed({ userId: ids.u1, storeId: ids.storeA }), ['Q1']);
    assert.deepEqual(await listed({ userId: ids.u9 }), []);
  });

  withWorld('saveSession은 같은 id면 덮어쓰고 userId는 바뀌지 않는다', async w => {
    await w.repo.saveSession(session(ids.session, { title: '처음' }));
    await w.repo.saveSession(session(ids.session, { title: '나중', messages: [{ role: 'user', content: '안녕' }] }));
    const got = await w.repo.getSession(ids.session);
    assert.equal(got?.title, '나중');
    assert.equal(got?.userId, ids.u1);
    assert.deepEqual(got?.messages, [{ role: 'user', content: '안녕' }]);
    await assert.rejects(w.repo.saveSession(session(ids.session, { userId: ids.u2, title: '가로채기' })));
    assert.equal((await w.repo.getSession(ids.session))?.userId, ids.u1);
    assert.equal(await w.repo.getSession(ids.missingSession), undefined);
  });

  withWorld('견적을 요청한 대화를 quoteRequestId 없이(또는 다른 값으로) 저장하면 SessionConflict이고 값이 그대로다', async w => {
    await w.repo.saveSession(session(ids.session, { title: '처음' }));
    const stale = await w.repo.getSession(ids.session);
    await w.repo.saveSession(session(ids.session, { title: '요청함', quoteRequestId: 'Q1' }));
    const before = await w.repo.getSession(ids.session);
    await assert.rejects(w.repo.saveSession({ ...stale!, title: '낡은 사본' }), SessionConflict);
    await assert.rejects(w.repo.saveSession({ ...before!, title: '다른 요청', quoteRequestId: 'Q2' }), SessionConflict);
    assert.deepEqual(await w.repo.getSession(ids.session), before);
    // 같은 quoteRequestId로는 다시 저장할 수 있다
    await w.repo.saveSession({ ...before!, title: '다시' });
    assert.equal((await w.repo.getSession(ids.session))?.title, '다시');
    assert.equal((await w.repo.getSession(ids.session))?.quoteRequestId, 'Q1');
  });

  withWorld('listSessions는 제목이 빈 세션을 빼고 최근 것부터 준다', async w => {
    await w.repo.saveSession(session(ids.sessions.a, { title: '오래된', updatedAt: '2026-12-11T01:00:00.000Z' }));
    await w.repo.saveSession(session(ids.sessions.b, { title: '최근', updatedAt: '2026-12-11T03:00:00.000Z', quoteRequestId: 'Q1' }));
    await w.repo.saveSession(session(ids.sessions.c, { title: '', updatedAt: '2026-12-11T04:00:00.000Z' }));
    await w.repo.saveSession(session(ids.sessions.d, { title: '남의 것', userId: ids.u2, updatedAt: '2026-12-11T05:00:00.000Z' }));
    assert.deepEqual(await w.repo.listSessions(ids.u1), [
      { id: ids.sessions.b, title: '최근', updatedAt: '2026-12-11T03:00:00.000Z', quoteRequestId: 'Q1' },
      { id: ids.sessions.a, title: '오래된', updatedAt: '2026-12-11T01:00:00.000Z' },
    ]);
  });

  // ───────── 주문·결제 (Task 12) ─────────
  // 줄은 기본이 가게 a의 상품. 가게 b 줄은 { productId: w.ids.visible2, storeId: ids.storeB }로 넣는다
  const order = (id: string, items: Partial<OrderItem>[] = [{}], o: Partial<Order> = {}) =>
    contractOrder(id, items.map(it => ({ productId: ids.product, storeId: ids.storeA, ...it })), { userId: ids.u1, ...o });
  const storeBItem = (w: ContractWorld, o: Partial<OrderItem> = {}): Partial<OrderItem> =>
    ({ productId: w.ids.visible2, storeId: ids.storeB, productName: 'b 원단', amount: 3000, pricePerMa: 1500, ...o });

  withWorld('insertOrder 뒤 getOrder는 같은 값(줄 포함)이고, 없는 id는 undefined', async w => {
    const o = order('OCT0000000001', [{ readyIn: '내일' }, storeBItem(w)]);
    await w.repo.insertOrder(o);
    assert.deepEqual(await w.repo.getOrder(o.id), o);
    assert.equal(await w.repo.getOrder('OCT0000000404'), undefined);
    // 돌려받은 값을 바꿔도 저장소는 그대로다
    const got = await w.repo.getOrder(o.id);
    got!.items[0].prepStatus = 'ready';
    got!.status = 'paid';
    assert.deepEqual(await w.repo.getOrder(o.id), o);
  });

  withWorld('같은 id로 insertOrder하면 거절되고 처음 값이 그대로다', async w => {
    const o = order('OCT0000000001');
    await w.repo.insertOrder(o);
    await assert.rejects(w.repo.insertOrder(order('OCT0000000001', [{ id: 'IOTHER0000001', amount: 1 }])));
    assert.deepEqual(await w.repo.getOrder(o.id), o);
  });

  withWorld('getOrderByItem은 그 줄이 든 주문 전체를 돌려준다', async w => {
    const o = order('OCT0000000001', [{}, storeBItem(w)]);
    await w.repo.insertOrder(o);
    assert.deepEqual(await w.repo.getOrderByItem(o.items[1].id), o);
    assert.equal(await w.repo.getOrderByItem('INOPE00000000'), undefined);
  });

  withWorld('결제 대기 장바구니 주문은 손님마다 하나다: 두 번째는 PendingCartOrderExists로 거절하고 아무것도 넣지 않는다', async w => {
    const first = order('OCT0000000001');
    await w.repo.insertOrder(first);
    await assert.rejects(w.repo.insertOrder(order('OCT0000000002', [{ id: 'ICT0000000020' }])), (e: unknown) => e instanceof PendingCartOrderExists);
    assert.equal(await w.repo.getOrder('OCT0000000002'), undefined);
    assert.equal(await w.repo.getOrderByItem('ICT0000000020'), undefined);
    // 견적 주문, 다른 손님, 결제 대기가 아닌 장바구니 주문은 상관없다
    await w.repo.insertOrder(order('OCT0000000003', [{ id: 'ICT0000000030' }], { source: 'quote' }));
    await w.repo.insertOrder(order('OCT0000000004', [{ id: 'ICT0000000040' }], { userId: ids.u2 }));
    await w.repo.insertOrder(order('OCT0000000005', [{ id: 'ICT0000000050' }], { status: 'cancelled' }));
    // 앞 주문을 취소한 뒤에는 새로 넣을 수 있다 (바꾸기 흐름)
    assert.equal(await w.repo.updateOrderStatus(first.id, 'pending_payment', 'cancelled'), true);
    await w.repo.insertOrder(order('OCT0000000006', [{ id: 'ICT0000000060' }]));
    assert.equal((await w.repo.getOrder('OCT0000000006'))?.status, 'pending_payment');
  });

  withWorld('주문 줄은 넣은 순서대로 돌려준다 (줄 번호 순이 아니다): getOrder, getOrderByItem, listOrders', async w => {
    // 줄 번호가 거꾸로인 세 줄 (장바구니 순서 = 넣은 순서)
    const o = order('OCT0000000001', [{ id: 'ICT0000000009' }, storeBItem(w, { id: 'ICT0000000005' }), { id: 'ICT0000000001', amount: 5000 }]);
    await w.repo.insertOrder(o);
    const want = ['ICT0000000009', 'ICT0000000005', 'ICT0000000001'];
    assert.deepEqual((await w.repo.getOrder(o.id))?.items.map(i => i.id), want);
    assert.deepEqual((await w.repo.getOrderByItem('ICT0000000001'))?.items.map(i => i.id), want);
    assert.deepEqual((await w.repo.listOrders({ userId: ids.u1 }))[0].items.map(i => i.id), want);
    assert.deepEqual((await w.repo.listOrders({ storeId: ids.storeA }))[0].items.map(i => i.id), ['ICT0000000009', 'ICT0000000001']);
    assert.deepEqual(await w.repo.getOrder(o.id), o);
  });

  withWorld('listOrders: userId는 최근 것이 위, storeId는 그 가게 줄이 있는 주문만 그 가게 줄만 담아서(총액은 그대로)', async w => {
    const o1 = order('OCT0000000001', [{}], { createdAt: '2026-12-15T01:00:00.000Z' });
    // 결제 대기 장바구니 주문은 손님마다 하나라서 o2는 결제된 주문으로 둔다
    const o2 = order('OCT0000000002', [{}, storeBItem(w)], { createdAt: '2026-12-15T03:00:00.000Z', status: 'paid' });
    const o3 = order('OCT0000000003', [storeBItem(w)], { userId: ids.u2, createdAt: '2026-12-15T02:00:00.000Z' });
    for (const o of [o1, o2, o3]) await w.repo.insertOrder(o);
    assert.deepEqual((await w.repo.listOrders({ userId: ids.u1 })).map(o => o.id), [o2.id, o1.id]);
    assert.deepEqual(await w.repo.listOrders({ userId: ids.u9 }), []);
    const b = await w.repo.listOrders({ storeId: ids.storeB });
    assert.deepEqual(b.map(o => o.id), [o2.id, o3.id]);
    assert.deepEqual(b[0].items.map(i => i.id), [o2.items[1].id]);
    assert.equal(b[0].totalAmount, o2.totalAmount);
    assert.deepEqual(b[1], o3);
    const a = await w.repo.listOrders({ storeId: ids.storeA });
    assert.deepEqual(a.map(o => o.id), [o2.id, o1.id]);
    assert.deepEqual(a[0].items.map(i => i.id), [o2.items[0].id]);
    assert.deepEqual(await w.repo.listOrders({ storeId: w.stores.none }), []);
  });

  withWorld('updateOrderStatus는 상태가 expect일 때만 바꾸고 true', async w => {
    await w.repo.insertOrder(order('OCT0000000001'));
    assert.equal(await w.repo.updateOrderStatus('OCT0000000001', 'paid', 'cancelled'), false);
    assert.equal((await w.repo.getOrder('OCT0000000001'))?.status, 'pending_payment');
    assert.equal(await w.repo.updateOrderStatus('OCT0000000404', 'pending_payment', 'paid'), false);
    assert.equal(await w.repo.updateOrderStatus('OCT0000000001', 'pending_payment', 'paid'), true);
    assert.equal((await w.repo.getOrder('OCT0000000001'))?.status, 'paid');
    const rs = await Promise.all([
      w.repo.updateOrderStatus('OCT0000000001', 'paid', 'cancelled'),
      w.repo.updateOrderStatus('OCT0000000001', 'paid', 'cancelled'),
    ]);
    assert.equal(rs.filter(Boolean).length, 1);
  });

  withWorld('updateOrderItems는 그 주문에서 expect인 줄을 모두 바꾸고 다른 줄·주문은 그대로다', async w => {
    const o = order('OCT0000000001', [{}, storeBItem(w), { id: 'ICT0000000099', prepStatus: 'cancelled' }]);
    const other = order('OCT0000000002', [{}], { status: 'paid' });   // 결제 대기 장바구니 주문은 손님마다 하나
    await w.repo.insertOrder(o);
    await w.repo.insertOrder(other);
    await w.repo.updateOrderItems(o.id, 'pending', 'preparing');
    assert.deepEqual((await w.repo.getOrder(o.id))?.items.map(i => i.prepStatus), ['preparing', 'preparing', 'cancelled']);
    assert.deepEqual((await w.repo.getOrder(other.id))?.items.map(i => i.prepStatus), ['pending']);
    await w.repo.updateOrderItems(o.id, 'pending', 'preparing');   // 바꿀 줄이 없어도 오류가 아니다
    assert.deepEqual((await w.repo.getOrder(o.id))?.items.map(i => i.prepStatus), ['preparing', 'preparing', 'cancelled']);
  });

  withWorld('updateOrderItem은 그 줄이 expect일 때만 바꾸고, 동시에 두 번이면 하나만 true', async w => {
    const o = order('OCT0000000001', [{ prepStatus: 'preparing' }, storeBItem(w, { prepStatus: 'preparing' })]);
    await w.repo.insertOrder(o);
    assert.equal(await w.repo.updateOrderItem(o.items[0].id, 'pending', 'ready'), false);
    assert.equal(await w.repo.updateOrderItem('INOPE00000000', 'preparing', 'ready'), false);
    const rs = await Promise.all([
      w.repo.updateOrderItem(o.items[0].id, 'preparing', 'cancelled'),
      w.repo.updateOrderItem(o.items[0].id, 'preparing', 'cancelled'),
    ]);
    assert.equal(rs.filter(Boolean).length, 1);
    assert.deepEqual((await w.repo.getOrder(o.id))?.items.map(i => i.prepStatus), ['cancelled', 'preparing']);
  });

  withWorld('insertPayment는 같은 주문에 두 번이면 false이고 처음 값이 그대로다', async w => {
    await w.repo.insertOrder(order('OCT0000000001'));
    assert.equal(await w.repo.getPayment('OCT0000000001'), undefined);
    const p = contractPayment('OCT0000000001');
    assert.equal(await w.repo.insertPayment(p), true);
    assert.equal(await w.repo.insertPayment(contractPayment('OCT0000000001', { paymentKey: 'pk_other' })), false);
    assert.deepEqual(await w.repo.getPayment('OCT0000000001'), p);
  });

  withWorld('addRefund는 환불 금액을 더하고 상태를 맞추며, 결제가 없거나 넘치면 던진다', async w => {
    await w.repo.insertOrder(order('OCT0000000001', [{}, storeBItem(w)]));
    await assert.rejects(w.repo.addRefund('OCT0000000001', 1000));
    await w.repo.insertPayment(contractPayment('OCT0000000001', { amount: 13000 }));
    await w.repo.addRefund('OCT0000000001', 3000);
    assert.deepEqual([(await w.repo.getPayment('OCT0000000001'))?.refundedAmount, (await w.repo.getPayment('OCT0000000001'))?.status], [3000, 'partial_cancelled']);
    await assert.rejects(w.repo.addRefund('OCT0000000001', 10001));
    assert.equal((await w.repo.getPayment('OCT0000000001'))?.refundedAmount, 3000);
    await w.repo.addRefund('OCT0000000001', 10000);
    assert.deepEqual([(await w.repo.getPayment('OCT0000000001'))?.refundedAmount, (await w.repo.getPayment('OCT0000000001'))?.status], [13000, 'cancelled']);
  });

  // ───────── 장바구니·찜 (Task 14) ─────────

  withWorld('장바구니: 비어 있으면 [], 담은 순서(오래된 것이 먼저)로 {productId, qtyMa}를 돌려준다', async w => {
    assert.deepEqual(await w.repo.listCart(ids.u1), []);
    await w.repo.setCartItem(ids.u1, w.ids.visible2, 3);
    await w.repo.setCartItem(ids.u1, w.ids.visible1, 2.5);
    assert.deepEqual(await w.repo.listCart(ids.u1), [
      { productId: w.ids.visible2, qtyMa: 3 }, { productId: w.ids.visible1, qtyMa: 2.5 },
    ]);
  });

  withWorld('장바구니: 같은 상품을 다시 담으면 수량만 바뀌고 자리(담은 순서)와 줄 수는 그대로다', async w => {
    await w.repo.setCartItem(ids.u1, w.ids.visible1, 1);
    await w.repo.setCartItem(ids.u1, w.ids.visible2, 2);
    await w.repo.setCartItem(ids.u1, w.ids.visible1, 4.5);
    assert.deepEqual(await w.repo.listCart(ids.u1), [
      { productId: w.ids.visible1, qtyMa: 4.5 }, { productId: w.ids.visible2, qtyMa: 2 },
    ]);
  });

  withWorld('장바구니: 손님마다 따로이고, 빼기·비우기는 그 손님 것만 건드린다', async w => {
    await w.repo.setCartItem(ids.u1, w.ids.visible1, 1);
    await w.repo.setCartItem(ids.u1, w.ids.visible2, 2);
    await w.repo.setCartItem(ids.u2, w.ids.visible1, 7);
    assert.deepEqual(await w.repo.listCart(ids.u2), [{ productId: w.ids.visible1, qtyMa: 7 }]);
    await w.repo.removeCartItem(ids.u1, w.ids.visible1);
    assert.deepEqual(await w.repo.listCart(ids.u1), [{ productId: w.ids.visible2, qtyMa: 2 }]);
    assert.deepEqual(await w.repo.listCart(ids.u2), [{ productId: w.ids.visible1, qtyMa: 7 }]);
    await w.repo.clearCart(ids.u1);
    assert.deepEqual(await w.repo.listCart(ids.u1), []);
    assert.deepEqual(await w.repo.listCart(ids.u2), [{ productId: w.ids.visible1, qtyMa: 7 }]);
  });

  withWorld('장바구니: 맞는 줄이 없을 때 removeCartItem·clearCart는 아무 일도 없다(오류 아님)', async w => {
    await w.repo.removeCartItem(ids.u1, w.ids.visible1);
    await w.repo.clearCart(ids.u1);
    await w.repo.setCartItem(ids.u1, w.ids.visible1, 1);
    await w.repo.removeCartItem(ids.u1, w.ids.visible2);   // 담지 않은 상품
    await w.repo.clearCart(ids.u2);                        // 비어 있는 다른 손님
    assert.deepEqual(await w.repo.listCart(ids.u1), [{ productId: w.ids.visible1, qtyMa: 1 }]);
  });

  withWorld('장바구니: 뺐다가 다시 담으면 맨 뒤로 간다', async w => {
    await w.repo.setCartItem(ids.u1, w.ids.visible1, 1);
    await w.repo.setCartItem(ids.u1, w.ids.visible2, 1);
    await w.repo.removeCartItem(ids.u1, w.ids.visible1);
    await w.repo.setCartItem(ids.u1, w.ids.visible1, 1);
    assert.deepEqual((await w.repo.listCart(ids.u1)).map(r => r.productId), [w.ids.visible2, w.ids.visible1]);
  });

  withWorld('찜: 비어 있으면 [], 최근에 찜한 것이 먼저다', async w => {
    assert.deepEqual(await w.repo.listLikes(ids.u1), []);
    await w.repo.setLike(ids.u1, w.ids.visible1, true);
    await w.repo.setLike(ids.u1, w.ids.visible2, true);
    assert.deepEqual(await w.repo.listLikes(ids.u1), [w.ids.visible2, w.ids.visible1]);
  });

  withWorld('찜: 두 번 눌러도 한 줄이고 처음 시각(자리)이 그대로다', async w => {
    await w.repo.setLike(ids.u1, w.ids.visible1, true);
    await w.repo.setLike(ids.u1, w.ids.visible2, true);
    await w.repo.setLike(ids.u1, w.ids.visible1, true);
    assert.deepEqual(await w.repo.listLikes(ids.u1), [w.ids.visible2, w.ids.visible1]);
  });

  withWorld('찜: 풀기는 그 손님 것만 지우고, 찜하지 않은 것을 풀어도 오류가 아니다. 풀었다 다시 찜하면 맨 앞으로 간다', async w => {
    await w.repo.setLike(ids.u1, w.ids.visible1, true);
    await w.repo.setLike(ids.u1, w.ids.visible2, true);
    await w.repo.setLike(ids.u2, w.ids.visible1, true);
    await w.repo.setLike(ids.u1, w.ids.hidden1, false);   // 찜하지 않은 상품
    await w.repo.setLike(ids.u1, w.ids.visible1, false);
    assert.deepEqual(await w.repo.listLikes(ids.u1), [w.ids.visible2]);
    assert.deepEqual(await w.repo.listLikes(ids.u2), [w.ids.visible1]);
    await w.repo.setLike(ids.u1, w.ids.visible1, false);   // 두 번 풀어도 같다
    await w.repo.setLike(ids.u1, w.ids.visible1, true);
    assert.deepEqual(await w.repo.listLikes(ids.u1), [w.ids.visible1, w.ids.visible2]);
  });

  withWorld('가게 정보: 저장한 값이 그대로 다시 읽히고, 다른 가게는 바뀌지 않는다', async w => {
    const before = await w.repo.getStore(w.stores.b);
    assert.ok(before, '계약 상태의 가게는 읽힌다');
    const info = {
      name: '계약상회', intro: '한 줄 소개', zone: '2지구', floor: '1', ho: '23', open: '09:00', close: '18:00',
      days: ['일'], closedEtc: '명절 당일', tel: '053-000-0000', items: ['커튼'], ways: ['택배 발송'],
    };
    assert.deepEqual(await w.repo.saveStore(w.stores.a, info), info);
    assert.deepEqual(await w.repo.getStore(w.stores.a), info);
    assert.deepEqual(await w.repo.getStore(w.stores.b), before);
  });
}
