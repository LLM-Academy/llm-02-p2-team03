// 실제 Supabase 프로젝트에 계약 테스트를 돌린다: npm run test:db  (.env에 SUPABASE_* 필요, db/001~004 적용과 db:seed 이후)
// npm test에는 들어가지 않는다(파일 이름이 .test.ts가 아니다).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { supabaseRepo } from '../src/repo/supabase.ts';
import { randomUUID } from 'node:crypto';
import { repoContract, contractRow, contractQuote, contractOrder, contractPayment, type ContractIds } from './repo.contract.ts';
import { toRow } from '../src/repo/supabase.ts';

const need = ['SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'SUPABASE_PUBLISHABLE_KEY'] as const;
const missing = need.filter(k => !process.env[k]);
if (missing.length) {
  console.error(`test:db를 돌리려면 .env에 ${missing.join(', ')} 값이 있어야 해요.`);
  process.exit(1);
}
const url = process.env.SUPABASE_URL!;
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, process.env.SUPABASE_SECRET_KEY!, opts);

// 시연 데이터(S01~S05, P001~P018)와 겹치지 않는 번호. 테스트가 만든 줄은 매번 지운다.
const STORES = { a: 'ZT1', b: 'ZT2', none: 'ZT9' };
const IDS = { visible1: 'P9001', hidden1: 'P9002', visible2: 'P9003' };

// 시험용 회원. 처음 쓸 때 만들고(관리자 API), 모두 끝나면 지운다. 지우면 그 회원의 대화·견적도 같이 지워진다(on delete cascade).
const createdUsers: string[] = [];
async function createUser(tag: string): Promise<{ id: string; email: string; password: string }> {
  const email = `t-${randomUUID()}@keunjang.test`;   // 주소에는 한글을 못 써서 이름(tag)은 넣지 않는다
  const password = randomUUID();
  const r = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name: tag } });
  if (r.error) throw new Error(r.error.message);
  createdUsers.push(r.data.user.id);
  return { id: r.data.user.id, email, password };
}
let usersPromise: Promise<{ u1: string; u2: string }> | undefined;
const testUsers = () => (usersPromise ??= (async () => ({ u1: (await createUser('시험손님1')).id, u2: (await createUser('시험손님2')).id }))());

async function cleanup(): Promise<void> {
  const stores = Object.values(STORES);
  // 견적 → 결제 → 주문(줄은 같이 지워짐) → 대화 → 상품 → 가게 순서 (외래 키: 견적이 주문을, 결제가 주문을, 줄이 상품을 가리킨다)
  const qd = await admin.from('quote_requests').delete().in('store_id', stores);
  if (qd.error) throw new Error(qd.error.message);
  const orderIds = new Set<string>();
  const byStore = await admin.from('order_items').select('order_id').in('store_id', stores);
  if (byStore.error) throw new Error(byStore.error.message);
  for (const r of byStore.data ?? []) orderIds.add((r as { order_id: string }).order_id);
  if (createdUsers.length) {
    const byUser = await admin.from('orders').select('id').in('user_id', createdUsers);
    if (byUser.error) throw new Error(byUser.error.message);
    for (const r of byUser.data ?? []) orderIds.add((r as { id: string }).id);
  }
  if (orderIds.size) {
    const pd = await admin.from('payments').delete().in('order_id', [...orderIds]);
    if (pd.error) throw new Error(pd.error.message);
    const od = await admin.from('orders').delete().in('id', [...orderIds]);
    if (od.error) throw new Error(od.error.message);
  }
  const steps = [
    createdUsers.length ? admin.from('chat_sessions').delete().in('user_id', createdUsers) : undefined,
    admin.from('products').delete().in('store_id', stores),
  ];
  for (const step of steps) {
    const r = await step;
    if (r?.error) throw new Error(r.error.message);
  }
  const del2 = await admin.from('stores').delete().in('id', stores);
  if (del2.error) throw new Error(del2.error.message);
}

async function seedWorld(): Promise<void> {
  await cleanup();
  const s = await admin.from('stores').insert([STORES.a, STORES.b, STORES.none].map(id => ({ id, name: id + ' (시험)', is_demo: true })));
  if (s.error) throw new Error(s.error.message);
  const p = await admin.from('products').insert([
    toRow(contractRow(IDS.visible1, STORES.a, { isDemo: true })),
    toRow(contractRow(IDS.hidden1, STORES.a, { status: 'hidden', isDemo: true })),
    toRow(contractRow(IDS.visible2, STORES.b, { isDemo: true })),
  ]);
  if (p.error) throw new Error(p.error.message);
}

// 계약 상태: 가게 a(보임 P9001, 숨김 P9002), 가게 b(보임 P9003). maxId는 P9003.
// 견적·대화 계약은 진짜 회원 둘과 uuid 대화 id를 쓴다. 견적이 가리킬 대화 한 줄(제목 없음)은 미리 만들어 둔다.
const { u1, u2 } = await testUsers();
const contractIds: ContractIds = {
  u1, u2, u9: randomUUID(), storeA: STORES.a, storeB: STORES.b, product: IDS.visible1,
  session: randomUUID(), sessions: { a: randomUUID(), b: randomUUID(), c: randomUUID(), d: randomUUID() },
  missingSession: randomUUID(),
};
repoContract('supabase', async () => {
  await seedWorld();
  const sess = await admin.from('chat_sessions').insert({ id: contractIds.session, user_id: u1 });
  if (sess.error) throw new Error(sess.error.message);
  return { repo: supabaseRepo(admin), ids: IDS, maxId: 'P9003', stores: STORES, done: cleanup };
}, contractIds);

after(async () => {
  await cleanup();
  for (const id of createdUsers) await admin.auth.admin.deleteUser(id);
});

// 공개 열쇠: 상품은 읽히고 profiles는 비어 있어야 한다 (RLS)
test('supabase: 공개 열쇠로 시연 상품 18개가 읽히고 profiles는 0줄이다', async () => {
  const anon = createClient(url, process.env.SUPABASE_PUBLISHABLE_KEY!, opts);
  const prods = await anon.from('products').select('id').eq('is_demo', true).like('id', 'P0%');
  assert.equal(prods.error, null);
  assert.equal(prods.data?.length, 18);
  const prof = await anon.from('profiles').select('id');
  assert.equal(prof.error, null);
  assert.equal(prof.data?.length, 0);
  const write = await anon.from('products').update({ name: 'x' }).eq('id', 'P001').select();
  assert.equal(write.data?.length ?? 0, 0); // 쓰기 규칙이 없다
});

// ───────── 견적·대화 표의 읽기 권한 (db/002의 RLS) ─────────
async function signedIn(u: { email: string; password: string }) {
  const c = createClient(url, process.env.SUPABASE_PUBLISHABLE_KEY!, opts);
  const r = await c.auth.signInWithPassword({ email: u.email, password: u.password });
  if (r.error) throw new Error(r.error.message);
  return c;
}

test('supabase: quote_requests는 손님 본인과 그 가게 상인에게만 보이고, chat_sessions는 아무에게도 안 보인다', async () => {
  await seedWorld();
  const a = await createUser('시험손님A');
  const b = await createUser('시험손님B');
  const merchant = await createUser('시험상인');
  try {
    const m = await admin.from('profiles').update({ role: 'merchant', store_id: STORES.a }).eq('id', merchant.id);
    assert.equal(m.error, null);
    const sA = randomUUID(), sA2 = randomUUID(), sB = randomUUID();
    const sess = await admin.from('chat_sessions').insert([
      { id: sA, user_id: a.id, title: 'A의 대화' }, { id: sA2, user_id: a.id, title: 'A의 둘째 대화' },
      { id: sB, user_id: b.id, title: 'B의 대화' },
    ]);
    assert.equal(sess.error, null);
    const repo = supabaseRepo(admin);
    const mk = (id: string, userId: string, storeId: string, sessionId: string) =>
      contractQuote(id, { userId, storeId, sessionId, productId: IDS.visible1 });
    await repo.insertQuote(mk('QPERM1', a.id, STORES.a, sA)); // A → 가게 a
    await repo.insertQuote(mk('QPERM2', a.id, STORES.b, sA2)); // A → 가게 b (대화마다 견적 하나)
    await repo.insertQuote(mk('QPERM3', b.id, STORES.b, sB)); // B → 가게 b

    const ids = async (c: SupabaseClient) => {
      const r = await c.from('quote_requests').select('id').in('id', ['QPERM1', 'QPERM2', 'QPERM3']);
      assert.equal(r.error, null);
      return (r.data ?? []).map(x => (x as { id: string }).id).sort();
    };
    const clientA = await signedIn(a);
    assert.deepEqual(await ids(clientA), ['QPERM1', 'QPERM2']);
    assert.deepEqual(await ids(await signedIn(b)), ['QPERM3']);
    assert.deepEqual(await ids(await signedIn(merchant)), ['QPERM1']);               // 가게 a 상인
    // 공개 열쇠만(로그인 안 함): 표 읽기 권한 자체가 없어서 권한 오류(42501)로 막힌다. 0줄로 답해도 통과.
    const anon = await createClient(url, process.env.SUPABASE_PUBLISHABLE_KEY!, opts).from('quote_requests').select('id').in('id', ['QPERM1', 'QPERM2', 'QPERM3']);
    assert.ok(anon.error ? anon.error.code === '42501' : (anon.data ?? []).length === 0);

    // chat_sessions: 누구의 토큰으로도 0줄 (권한 오류로 막혀도 0줄로 본다)
    for (const c of [clientA, await signedIn(merchant), createClient(url, process.env.SUPABASE_PUBLISHABLE_KEY!, opts)]) {
      const r = await c.from('chat_sessions').select('id');
      assert.equal(r.data?.length ?? 0, 0);
    }
    // search_logs도 마찬가지
    const logs = await clientA.from('search_logs').select('id');
    assert.equal(logs.data?.length ?? 0, 0);

    // 쓰기: 손님 토큰으로는 자기 견적도 못 바꾼다
    const w = await clientA.from('quote_requests').update({ status: 'cancelled' }).eq('id', 'QPERM1').select('id');
    assert.equal(w.data?.length ?? 0, 0);
    assert.equal((await repo.getQuote('QPERM1'))?.status, 'requested');
    // status 검사: 7개 밖의 값은 서버 열쇠로도 들어가지 않는다
    const bad = await admin.from('quote_requests').update({ status: 'paid' }).eq('id', 'QPERM1');
    assert.ok(bad.error);
  } finally {
    await admin.auth.admin.deleteUser(merchant.id); // profiles.store_id가 가게를 쥐고 있어 가게보다 먼저 지운다
    await cleanup();
  }
});

// ───────── 주문·결제 표의 읽기 권한 (db/003의 RLS와 revoke) ─────────

test('supabase: orders·payments는 주문한 손님에게만, order_items는 그 손님과 그 가게 상인(결제 전 줄은 빼고)에게만 보이고, 브라우저 열쇠로는 쓸 수 없다', async () => {
  await seedWorld();
  const a = await createUser('시험손님A');
  const b = await createUser('시험손님B');
  const mA = await createUser('시험상인A');
  const mB = await createUser('시험상인B');
  try {
    for (const [m, store] of [[mA, STORES.a], [mB, STORES.b]] as const) {
      const r = await admin.from('profiles').update({ role: 'merchant', store_id: store }).eq('id', m.id);
      assert.equal(r.error, null);
    }
    const repo = supabaseRepo(admin);
    const oid = 'OPERM0000001';
    const item = (n: number, storeId: string, productId: string, prepStatus: 'pending' | 'preparing') =>
      ({ id: `IPERM00000${n}`, productId, storeId, prepStatus, amount: 1000 * n });
    await repo.insertOrder(contractOrder(oid, [
      item(1, STORES.a, IDS.visible1, 'preparing'), item(2, STORES.a, IDS.visible1, 'pending'), item(3, STORES.b, IDS.visible2, 'preparing'),
    ], { userId: a.id, status: 'paid' }));
    assert.equal(await repo.insertPayment(contractPayment(oid, { amount: 6000 })), true);

    const count = async (c: SupabaseClient, table: string) => {
      const r = await c.from(table).select('*').limit(50);
      return r.data?.length ?? 0; // 권한 오류로 막혀도 0줄로 본다
    };
    const itemIds = async (c: SupabaseClient) => {
      const r = await c.from('order_items').select('id').eq('order_id', oid);
      return (r.data ?? []).map(x => (x as { id: string }).id).sort();
    };
    const clientA = await signedIn(a);
    // 주문한 손님: 주문 1, 결제 1, 줄 3
    assert.equal(await count(clientA, 'orders'), 1);
    assert.equal(await count(clientA, 'payments'), 1);
    assert.deepEqual(await itemIds(clientA), ['IPERM000001', 'IPERM000002', 'IPERM000003']);
    // 다른 손님: 주문·결제·줄 0줄
    const clientB = await signedIn(b);
    for (const t of ['orders', 'payments', 'order_items']) assert.equal(await count(clientB, t), 0, t);
    // 상인: 주문·결제는 못 보고, 자기 가게의 줄만(결제 전 pending 줄은 빼고) 본다
    const clientMA = await signedIn(mA);
    const clientMB = await signedIn(mB);
    for (const c of [clientMA, clientMB]) for (const t of ['orders', 'payments']) assert.equal(await count(c, t), 0, t);
    assert.deepEqual(await itemIds(clientMA), ['IPERM000001']);
    assert.deepEqual(await itemIds(clientMB), ['IPERM000003']);
    // 다른 가게 상인이 가게 필터로 물어도 0줄 (Realtime 필터와 같은 조건)
    const other = await clientMB.from('order_items').select('id').eq('store_id', STORES.a);
    assert.equal(other.data?.length ?? 0, 0);
    // 공개 열쇠만: 0줄
    const anon = createClient(url, process.env.SUPABASE_PUBLISHABLE_KEY!, opts);
    for (const t of ['orders', 'payments', 'order_items']) assert.equal(await count(anon, t), 0, t);

    // 쓰기: 어느 브라우저 열쇠로도 못 한다 (revoke 때문에 오류가 나고, 값은 그대로다)
    for (const c of [clientA, clientMA, anon]) {
      const upd = await c.from('orders').update({ status: 'cancelled' }).eq('id', oid).select('id');
      assert.ok(upd.error || (upd.data?.length ?? 0) === 0);
      const updItem = await c.from('order_items').update({ prep_status: 'ready' }).eq('id', 'IPERM000001').select('id');
      assert.ok(updItem.error || (updItem.data?.length ?? 0) === 0);
      const ins = await c.from('orders').insert({ id: 'OPERM0000002', user_id: a.id, source: 'cart', total_amount: 1, status: 'paid' });
      assert.ok(ins.error);
      const insPay = await c.from('payments').insert({ order_id: oid, payment_key: 'pk_x', amount: 1, status: 'done', method: '카드', approved_at: new Date().toISOString() });
      assert.ok(insPay.error);
      // 서버 함수도 부를 수 없다 (service_role만)
      assert.ok((await c.rpc('add_refund', { p_order_id: oid, p_amount: 1 })).error);
      assert.ok((await c.rpc('insert_order', { p_order: {}, p_items: [] })).error);
    }
    const after = await repo.getOrder(oid);
    assert.equal(after?.status, 'paid');
    assert.deepEqual(after?.items.map(i => i.prepStatus), ['preparing', 'pending', 'preparing']);
    assert.equal((await repo.getPayment(oid))?.refundedAmount, 0);
    // 한도: 결제 금액(6000)보다 많은 환불은 서버 열쇠로도 안 된다
    await assert.rejects(repo.addRefund(oid, 6001));
  } finally {
    await admin.auth.admin.deleteUser(mA.id); // profiles.store_id가 가게를 쥐고 있어 가게보다 먼저 지운다
    await admin.auth.admin.deleteUser(mB.id);
    await cleanup();
  }
});

// ───────── 장바구니·찜 표의 읽기 권한 (db/004의 RLS와 revoke) ─────────

test('supabase: cart_items·likes는 본인 줄만 보이고(남의 것·공개 열쇠는 0줄), 브라우저 열쇠로는 쓸 수 없다', async () => {
  await seedWorld();
  const a = await createUser('시험손님A');
  const b = await createUser('시험손님B');
  try {
    const repo = supabaseRepo(admin);
    await repo.setCartItem(a.id, IDS.visible1, 2.5);
    await repo.setCartItem(a.id, IDS.visible2, 1);
    await repo.setLike(a.id, IDS.visible1, true);
    await repo.setCartItem(b.id, IDS.visible1, 4);
    await repo.setLike(b.id, IDS.visible2, true);

    const rows = async (c: SupabaseClient, table: 'cart_items' | 'likes') => {
      const r = await c.from(table).select('user_id,product_id').in('product_id', [IDS.visible1, IDS.visible2]);
      return (r.data ?? []).map(x => `${(x as { user_id: string }).user_id}/${(x as { product_id: string }).product_id}`).sort(); // 권한 오류로 막혀도 0줄로 본다
    };
    const clientA = await signedIn(a);
    const clientB = await signedIn(b);
    assert.deepEqual(await rows(clientA, 'cart_items'), [`${a.id}/${IDS.visible1}`, `${a.id}/${IDS.visible2}`].sort());
    assert.deepEqual(await rows(clientA, 'likes'), [`${a.id}/${IDS.visible1}`]);
    assert.deepEqual(await rows(clientB, 'cart_items'), [`${b.id}/${IDS.visible1}`]);
    assert.deepEqual(await rows(clientB, 'likes'), [`${b.id}/${IDS.visible2}`]);
    // 남의 줄을 user_id로 콕 집어 물어도 0줄
    const peek = await clientA.from('cart_items').select('product_id').eq('user_id', b.id);
    assert.equal(peek.data?.length ?? 0, 0);
    // 공개 열쇠만: 0줄
    const anon = createClient(url, process.env.SUPABASE_PUBLISHABLE_KEY!, opts);
    assert.deepEqual(await rows(anon, 'cart_items'), []);
    assert.deepEqual(await rows(anon, 'likes'), []);

    // 쓰기: 어느 브라우저 열쇠로도 못 한다 (revoke 때문에 오류가 나고, 값은 그대로다)
    for (const c of [clientA, anon]) {
      assert.ok((await c.from('cart_items').insert({ user_id: a.id, product_id: IDS.hidden1, qty_ma: 1 })).error);
      assert.ok((await c.from('likes').insert({ user_id: a.id, product_id: IDS.hidden1 })).error);
      const upd = await c.from('cart_items').update({ qty_ma: 99 }).eq('user_id', a.id).select('product_id');
      assert.ok(upd.error || (upd.data?.length ?? 0) === 0);
      const del = await c.from('likes').delete().eq('user_id', a.id).select('product_id');
      assert.ok(del.error || (del.data?.length ?? 0) === 0);
    }
    assert.deepEqual(await repo.listCart(a.id), [{ productId: IDS.visible1, qtyMa: 2.5 }, { productId: IDS.visible2, qtyMa: 1 }]);
    assert.deepEqual(await repo.listLikes(a.id), [IDS.visible1]);
    // 범위 검사: 0이나 1000 초과 수량은 서버 열쇠로도 들어가지 않는다
    assert.ok((await admin.from('cart_items').update({ qty_ma: 0 }).eq('user_id', a.id)).error);
    assert.ok((await admin.from('cart_items').update({ qty_ma: 1001 }).eq('user_id', a.id)).error);
  } finally {
    await cleanup();
  }
});
