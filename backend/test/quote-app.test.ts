import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createQuoteApp, newQuoteId } from '../src/routes/quote.ts';
import { memoryRepo } from '../src/repo/memory.ts';
import { fakeAuth } from '../src/auth/auth.ts';
import { lazyLlm, realDeps } from '../src/entry/deps.ts';
import { HttpError, type App } from '../src/http/app.ts';
import type { LlmClient } from '../src/agent/run.ts';
import type { ProductRow } from '../src/types.ts';
import { newSession } from '../src/agent/session.ts';
import type { QuoteRequest } from '../src/quote/transitions.ts';
import { products, rules } from './helpers.ts';
import { contractQuote } from './repo.contract.ts';
import { testDeps } from './deps.ts';

// 가짜 클라이언트 (옛 server.test.ts와 같다): "만들고 싶어요"에는 원단 찾기 도구를, "[고객 확인 완료]"에는 견적 도구를 부르고, 그 밖에는 글로 답한다
const client: LlmClient = { beta: { messages: { create: async (params: any) => {
  const last = params.messages.at(-1);
  if (typeof last.content === 'string' && last.content.includes('만들고 싶어요')) {
    return { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'find_fabrics', input: { use: '아기 옷', item: '아기 원피스', materials: ['면'] } }] };
  }
  if (typeof last.content === 'string' && last.content.startsWith('[고객 확인 완료]')) {
    const productIds = last.content.split('고른 원단: ')[1].split(', ');
    return { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't2', name: 'quote', input: { productIds } }] };
  }
  if (typeof last.content === 'string' && last.content.includes('고장')) throw new Error('boom');
  return { stop_reason: 'end_turn', content: [{ type: 'text', text: '네' }] };
} } } };

const users = [
  { id: 'c1', role: 'customer' as const, name: '손님1' },
  { id: 'c2', role: 'customer' as const, name: '손님2' },
  { id: 'm1', role: 'merchant' as const, storeId: 'S01', name: '사장1' },
  { id: 'm2', role: 'merchant' as const, storeId: 'S02', name: '사장2' },
];
const rows = (o: Partial<Record<string, Partial<ProductRow>>> = {}): ProductRow[] => products.map(p => ({
  ...p, inStock: true, status: 'visible', thumbPath: `${p.storeId}/${p.id}.jpg`, isDemo: true, createdAt: '2026-01-01T00:00:00.000Z', ...o[p.id],
}));
const NOW = new Date('2026-12-15T01:00:00Z');

function setup(o: { products?: ProductRow[]; llm?: LlmClient; now?: () => Date } = {}) {
  const repo = memoryRepo({ products: o.products ?? rows() });
  const deps = testDeps({ repo, auth: fakeAuth(users), llm: o.llm ?? client, rules, now: o.now ?? (() => NOW) });
  const app = createQuoteApp(deps);
  return { repo, app, deps, call: (method: string, path: string, token: string | undefined, body?: unknown) => call(app, method, path, body, token) };
}
const call = async (app: App, method: string, path: string, body: unknown, token: string | undefined) =>
  app({ method, path, body: body ?? (method === 'POST' ? {} : undefined), token }) as Promise<{ status: number; json: any }>;
const sid = () => crypto.randomUUID();
const dress90 = { type: 'clothes', item: '아기 원피스', size: 90, count: 1 };

/** 일부러 낸 오류의 로그를 숨긴다 */
async function quiet<T>(fn: () => Promise<T>): Promise<T> {
  const orig = console.error;
  console.error = () => {};
  try { return await fn(); } finally { console.error = orig; }
}

type Call = ReturnType<typeof setup>['call'];
/** 선택 → 확인 → 견적 요청. 요청 JSON을 돌려준다 */
async function request(c: Call, token = 'c1', productId = 'P001'): Promise<QuoteRequest & { sessionId: string }> {
  const sessionId = sid();
  await c('POST', '/select', token, { sessionId, productIds: [productId] });
  await c('POST', '/confirm', token, { sessionId, inputs: dress90 });
  const q = await c('POST', '/quotes', token, { sessionId, productId });
  assert.equal(q.status, 200, JSON.stringify(q.json));
  return q.json;
}

// ---------- 견적 흐름 (옛 경우) ----------

test('health는 토큰 없이 열려 있다', async () => {
  assert.deepEqual((await setup().call('GET', '/health', undefined)).json, { ok: true, app: 'quote' });
});

test('토큰이 없거나 틀리면 401', async () => {
  const { call } = setup();
  for (const [m, p] of [['POST', '/chat'], ['GET', '/quotes'], ['GET', '/sessions'], ['GET', '/quotes/Q1'], ['POST', '/quotes/Q1/merchant']]) {
    assert.equal((await call(m, p, undefined, { sessionId: sid(), text: 'x' })).status, 401, p);
    assert.equal((await call(m, p, 'nobody', { sessionId: sid(), text: 'x' })).status, 401, p);
  }
});

test('대화 → 선택 → 확인 → 견적 요청이 끝까지 돈다 (옛: 확인 → 견적 요청 → 수락 → 준비 완료)', async () => {
  const { call, repo } = setup();
  const sessionId = sid();
  const chat = await call('POST', '/chat', 'c1', { sessionId, text: '아기 원피스 만들고 싶어요' });
  assert.equal(chat.status, 200);
  assert.equal(chat.json.cards[0].type, 'recommend');
  assert.equal('searches' in chat.json, false);
  assert.equal((await call('POST', '/select', 'c1', { sessionId, productIds: ['P001'] })).json.ok, true);
  const confirmed = await call('POST', '/confirm', 'c1', { sessionId, inputs: dress90 });
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.json.cards[0].view.rows[0].amount, 10000);
  const q = await call('POST', '/quotes', 'c1', { sessionId, productId: 'P001' });
  assert.equal(q.status, 200);
  assert.deepEqual([q.json.buyMa, q.json.amount, q.json.status, q.json.customerName], [2, 10000, 'requested', '손님1']);
  assert.deepEqual([q.json.userId, q.json.storeId, q.json.sessionId], ['c1', 'S01', sessionId]);
  assert.match(q.json.id, /^Q[A-HJ-NP-Z2-9]{6}$/);
  assert.equal((await call('GET', '/quotes/' + q.json.id, 'c1')).json.requestedAt, '2026-12-15T01:00:00.000Z');
  assert.equal((await repo.getSession(sessionId))?.quoteRequestId, q.json.id);
  const acc = await call('POST', `/quotes/${q.json.id}/merchant`, 'm1', { kind: 'accept', readyIn: '내일' });
  assert.equal(acc.json.status, 'awaiting_payment');
  // 결제 대기가 되면 주문이 생긴다 (Task 12)
  assert.equal((await repo.getOrder(acc.json.orderId))?.totalAmount, 10000);
  // 준비 완료는 Task 12로 옮겼다
  assert.equal((await call('POST', `/quotes/${q.json.id}/ready`, 'm1', {})).status, 404);
});

test('확인 전에는 견적 요청을 만들 수 없다', async () => {
  const { call } = setup();
  assert.equal((await call('POST', '/quotes', 'c1', { sessionId: sid(), productId: 'P001' })).status, 409);
  const sessionId = sid();
  await call('POST', '/select', 'c1', { sessionId, productIds: ['P001'] });
  assert.equal((await call('POST', '/quotes', 'c1', { sessionId, productId: 'P001' })).status, 409);
});

test('고르지 않은 원단으로는 견적 요청을 만들 수 없다', async () => {
  const { call } = setup();
  const sessionId = sid();
  await call('POST', '/select', 'c1', { sessionId, productIds: ['P001'] });
  await call('POST', '/confirm', 'c1', { sessionId, inputs: dress90 });
  assert.equal((await call('POST', '/quotes', 'c1', { sessionId, productId: 'P003' })).status, 400);
});

test('가게가 섞였을 때 원단을 누르면 그 원단 금액만', async () => {
  const { call } = setup();
  const sessionId = sid();
  await call('POST', '/select', 'c1', { sessionId, productIds: ['P001', 'P002'] });
  const c = await call('POST', '/confirm', 'c1', { sessionId, inputs: dress90 });
  assert.equal(c.json.cards[0].view.mode, 'mixed');
  assert.ok(!JSON.stringify(c.json).includes('"amount"'));
  const d = await call('POST', '/quote-detail', 'c1', { sessionId, productId: 'P002' });
  assert.equal(d.json.view.mode, 'single');
  assert.equal(d.json.view.rows[0].amount, 14000);
});

test('잘못된 요청은 4xx로 답한다', async () => {
  const { call } = setup();
  const s = sid();
  assert.equal((await call('POST', '/select', 'c1', { sessionId: s, productIds: ['P999'] })).status, 400);
  assert.equal((await call('POST', '/confirm', 'c1', { sessionId: s, inputs: { type: 'flat', item: '파우치', widthCm: -1, heightCm: 5, count: 1 } })).status, 400);
  assert.equal((await call('POST', '/confirm', 'c1', { sessionId: s, inputs: dress90 })).status, 400);   // 고른 원단이 없다
  assert.equal((await call('POST', '/chat', 'c1', { sessionId: s })).status, 400);
  assert.equal((await call('POST', '/chat', 'c1', { sessionId: s, text: 'x'.repeat(2001) })).status, 400);
  assert.equal((await call('POST', '/quotes/none/merchant', 'm1', { kind: 'accept', readyIn: '오늘' })).status, 404);
  assert.equal((await call('GET', '/quotes/none', 'c1')).status, 404);
  assert.equal((await call('GET', '/nope', 'c1')).status, 404);
  assert.equal((await call('GET', '/quotes', 'c1')).status, 200);
});

test('sessionId가 UUID가 아니면 400', async () => {
  const { call } = setup();
  for (const [p, body] of [
    ['/chat', { sessionId: 'a', text: '안녕' }], ['/select', { sessionId: 'a', productIds: ['P001'] }],
    ['/confirm', { sessionId: 'a' }], ['/back', { sessionId: 'a', productId: 'P001', reason: 'below_min' }],
    ['/quote-detail', { sessionId: 'a', productId: 'P001' }], ['/quotes', { sessionId: 'a', productId: 'P001' }],
  ] as const) assert.equal((await call('POST', p, 'c1', body)).status, 400, p);
  assert.equal((await call('GET', '/sessions/abc', 'c1')).status, 400);
});

// ---------- 돌아가기·선택 ----------

test('30번: 추천으로 돌아가면 치수를 유지하고 안 된 이유를 붙인다', async () => {
  const { call } = setup();
  const sessionId = sid();
  const chat = await call('POST', '/chat', 'c1', { sessionId, text: '아기 원피스 만들고 싶어요' });
  assert.equal(chat.json.cards[0].type, 'recommend');
  await call('POST', '/select', 'c1', { sessionId, productIds: ['P002'] });
  await call('POST', '/confirm', 'c1', { sessionId, inputs: { type: 'flat', item: '파우치', widthCm: 20, heightCm: 15, count: 1 } });
  const back = await call('POST', '/back', 'c1', { sessionId, productId: 'P002', reason: 'below_min' });
  const items = back.json.cards[0].items;
  assert.deepEqual(items.map((i: any) => [i.productId, i.note]), [['P001', undefined], ['P002', '최소 2마부터']]);
  assert.equal(back.json.hasConfirmedInputs, true);
  await call('POST', '/select', 'c1', { sessionId, productIds: ['P001'] });
  assert.equal((await call('POST', '/quotes', 'c1', { sessionId, productId: 'P001' })).json.buyMa, 1);
  assert.equal((await call('POST', '/back', 'c1', { sessionId: sid(), productId: 'P001', reason: 'below_min' })).status, 409);
});

test('불가 뒤에 새 대화에서 돌아가면 불가 사유가 붙는다 (견적을 요청한 대화는 돌아가기도 409)', async () => {
  const { call } = setup();
  const q = await request(call);
  await call('POST', `/quotes/${q.id}/merchant`, 'm1', { kind: 'reject', reason: '품절' });
  const back = (body: object, token = 'c1') => call('POST', '/back', token, { productId: 'P001', reason: 'rejected', quoteId: q.id, ...body });
  assert.equal((await back({ sessionId: q.sessionId })).status, 409);
  const fresh = sid();
  await call('POST', '/chat', 'c1', { sessionId: fresh, text: '아기 원피스 만들고 싶어요' });
  const r = await back({ sessionId: fresh });
  assert.equal(r.status, 200);
  assert.equal(r.json.cards[0].items[0].note, '품절');
  // 남의 견적 요청 번호로는 사유를 붙일 수 없다
  const other = sid();
  await call('POST', '/chat', 'c2', { sessionId: other, text: '아기 원피스 만들고 싶어요' });
  assert.equal((await back({ sessionId: other }, 'c2')).status, 400);
});

test('손님이 본 양·금액과 지금 계산이 다르면 요청을 받지 않는다(예전 견적 카드)', async () => {
  const { call, repo } = setup();
  const sessionId = sid();
  await call('POST', '/select', 'c1', { sessionId, productIds: ['P001'] });
  const card = (await call('POST', '/confirm', 'c1', { sessionId, inputs: dress90 })).json.cards.find((c: any) => c.type === 'quote');
  const { buyMa, amount } = card.view.rows[0];
  await call('POST', '/confirm', 'c1', { sessionId, inputs: { ...dress90, count: 5 } });
  const old = await call('POST', '/quotes', 'c1', { sessionId, productId: 'P001', buyMa, amount });
  assert.deepEqual([old.status, old.json.error], [409, '그 사이 사야 하는 양이나 금액이 바뀌었어요. 새 견적을 확인해 주세요']);
  assert.equal((await repo.listQuotes({ userId: 'c1' })).length, 0);
  const now = (await call('POST', '/quote-detail', 'c1', { sessionId, productId: 'P001' })).json.view.rows[0];
  assert.equal((await call('POST', '/quotes', 'c1', { sessionId, productId: 'P001', buyMa: now.buyMa, amount: now.amount })).status, 200);
});

test('다시 제안을 받은 손님에게 새 금액을 숫자로 준다', async () => {
  const { call } = setup();
  const q = await request(call);
  await call('POST', `/quotes/${q.id}/merchant`, 'm1', { kind: 'counter', buyMa: q.buyMa + 1, reason: '더 들어요', readyIn: '오늘' });
  assert.equal((await call('GET', `/quotes/${q.id}`, 'c1')).json.counterAmount, (q.buyMa + 1) * q.pricePerMa);
});

test('원단은 3개까지만 고를 수 있다', async () => {
  const { call } = setup();
  const sessionId = sid();
  assert.equal((await call('POST', '/select', 'c1', { sessionId, productIds: [] })).status, 400);
  assert.equal((await call('POST', '/select', 'c1', { sessionId, productIds: ['P001', 'P002', 'P003', 'P001'] })).status, 400);
});

test('사진 없는 원단은 추천에 나오지 않고 고를 수도 없다 (2026-12-16 사용자 요청)', async () => {
  const { call } = setup({ products: rows({ P001: { thumbPath: undefined } }) });
  const r = await call('POST', '/chat', 'c1', { sessionId: sid(), text: '아기 원피스 만들고 싶어요' });
  const ids = r.json.cards.find((c: any) => c.type === 'recommend').items.map((i: any) => i.productId);
  assert.ok(ids.length > 0 && !ids.includes('P001'), ids.join());
  assert.equal((await call('POST', '/select', 'c1', { sessionId: sid(), productIds: ['P001'] })).status, 400);
});

test("시험 삼아 등록한 P022('빨간색 떡볶이')는 고를 수 없다 (2026-12-16 사용자 요청)", async () => {
  const { call } = setup({ products: [...rows(), { ...rows()[0], id: 'P022', name: '빨간색 떡볶이' }] });
  assert.equal((await call('POST', '/select', 'c1', { sessionId: sid(), productIds: ['P022'] })).status, 400);
  assert.equal((await call('POST', '/select', 'c1', { sessionId: sid(), productIds: ['P001'] })).status, 200);
});

test('품절(inStock false)인 상품은 추천에 나오지 않고 고를 수도 없다', async () => {
  const { call } = setup({ products: rows({ P002: { inStock: false } }) });
  const sessionId = sid();
  const chat = await call('POST', '/chat', 'c1', { sessionId, text: '아기 원피스 만들고 싶어요' });
  assert.deepEqual(chat.json.cards[0].items.map((i: any) => i.productId), ['P001']);
  assert.equal((await call('POST', '/select', 'c1', { sessionId, productIds: ['P002'] })).status, 400);
});

test('상품 목록은 요청마다 다시 읽는다', async () => {
  const { call, repo } = setup();
  const sessionId = sid();
  await call('POST', '/select', 'c1', { sessionId, productIds: ['P001'] });
  await call('POST', '/confirm', 'c1', { sessionId, inputs: dress90 });
  await repo.updateProduct('P001', 'S01', { inStock: false });
  assert.equal((await call('POST', '/quotes', 'c1', { sessionId, productId: 'P001' })).status, 400);
});

// ---------- 세션 ----------

test('견적을 요청한 세션에 chat·select·confirm·back·quotes를 보내면 409', async () => {
  const { call, repo } = setup();
  const q = await request(call);
  const before = await repo.getSession(q.sessionId);
  const msg = '견적을 요청한 대화는 이어 쓸 수 없어요';
  for (const [p, body] of [
    ['/chat', { text: '안녕' }], ['/select', { productIds: ['P001'] }], ['/confirm', {}],
    ['/back', { productId: 'P001', reason: 'below_min' }], ['/quotes', { productId: 'P001' }],
  ] as const) {
    const r = await call('POST', p, 'c1', { sessionId: q.sessionId, ...body });
    assert.deepEqual([r.status, r.json.error], [409, msg], p);
  }
  assert.deepEqual(await repo.getSession(q.sessionId), before);
  assert.equal((await repo.listQuotes({})).length, 1);
  // 읽기는 된다
  assert.equal((await call('POST', '/quote-detail', 'c1', { sessionId: q.sessionId, productId: 'P001' })).status, 200);
});

test('다른 손님의 세션 번호로 chat을 보내면 새 세션이 아니라 404이고 세션은 그대로다', async () => {
  const { call, repo } = setup();
  const sessionId = sid();
  await call('POST', '/chat', 'c1', { sessionId, text: '아기 원피스 만들고 싶어요' });
  const before = await repo.getSession(sessionId);
  for (const [p, body] of [
    ['/chat', { text: '안녕' }], ['/select', { productIds: ['P001'] }], ['/confirm', { inputs: dress90 }],
    ['/back', { productId: 'P001', reason: 'below_min' }], ['/quote-detail', { productId: 'P001' }], ['/quotes', { productId: 'P001' }],
  ] as const) {
    const r = await call('POST', p, 'c2', { sessionId, ...body });
    assert.deepEqual([r.status, r.json.error], [404, '대화를 찾지 못했어요'], p);
  }
  const g = await call('GET', '/sessions/' + sessionId, 'c2');
  assert.deepEqual([g.status, g.json.error], [404, '대화를 찾지 못했어요']);
  assert.deepEqual(await repo.getSession(sessionId), before);
  assert.deepEqual(await repo.listSessions('c2'), []);
});

test('대화가 성공하면 검색 단어가 기록되고, 실패한 대화는 기록도 저장도 하지 않는다', async () => {
  const { call, repo } = setup();
  const sessionId = sid();
  await call('POST', '/chat', 'c1', { sessionId, text: '아기 원피스 만들고 싶어요' });
  assert.deepEqual(repo.searchLog(), [
    { word: '아기 옷', kind: 'use', at: NOW.toISOString() },
    { word: '면', kind: 'material', at: NOW.toISOString() },
  ]);
  const saved = await repo.getSession(sessionId);
  const failed = await quiet(() => call('POST', '/chat', 'c1', { sessionId, text: '고장 났나요' }));
  assert.deepEqual([failed.status, failed.json.text, failed.json.failed], [200, '잠시 후 다시 시도해 주세요', 'api_error']);
  assert.deepEqual(await repo.getSession(sessionId), saved);
  assert.equal(repo.searchLog().length, 2);
  const fresh = sid();
  await quiet(() => call('POST', '/chat', 'c1', { sessionId: fresh, text: '고장 났나요' }));
  assert.equal(await repo.getSession(fresh), undefined);
});

test('제목: itemText 전에는 첫 메시지 앞 20자(코드 포인트), 그 뒤에는 처음 생긴 itemText로 고정', async () => {
  let t = 0;
  const { call, repo } = setup({ now: () => new Date(Date.UTC(2026, 11, 15, 1, 0, t++)) });
  const sessionId = sid();
  const first = '😀'.repeat(19) + '가나다';
  await call('POST', '/chat', 'c1', { sessionId, text: first });
  const s1 = await repo.getSession(sessionId);
  assert.equal(s1?.title, '😀'.repeat(19) + '가');
  await call('POST', '/chat', 'c1', { sessionId, text: '다른 얘기' });
  assert.equal((await repo.getSession(sessionId))?.title, s1?.title);
  assert.ok((await repo.getSession(sessionId))!.updatedAt > s1!.updatedAt);
  await call('POST', '/chat', 'c1', { sessionId, text: '아기 원피스 만들고 싶어요' });
  assert.equal((await repo.getSession(sessionId))?.title, '아기 원피스');
  await call('POST', '/select', 'c1', { sessionId, productIds: ['P003'] });
  await call('POST', '/confirm', 'c1', { sessionId, inputs: { type: 'flat', item: '파우치', widthCm: 20, heightCm: 15, count: 1 } });
  const s = await repo.getSession(sessionId);
  assert.equal(s?.itemText, '파우치');
  assert.equal(s?.title, '아기 원피스');
  // 대화 없이 확인부터 하면 itemText가 제목
  const other = sid();
  await call('POST', '/select', 'c1', { sessionId: other, productIds: ['P001'] });
  assert.equal((await repo.getSession(other))?.title, '');
  await call('POST', '/confirm', 'c1', { sessionId: other, inputs: dress90 });
  assert.equal((await repo.getSession(other))?.title, '아기 원피스');
});

test('GET /sessions는 내 대화만 최근 것부터 준다', async () => {
  let t = 0;
  const { call } = setup({ now: () => new Date(Date.UTC(2026, 11, 15, 1, 0, t++)) });
  const [a, b, c] = [sid(), sid(), sid()];
  await call('POST', '/chat', 'c1', { sessionId: a, text: '첫 대화' });
  await call('POST', '/chat', 'c2', { sessionId: c, text: '남의 대화' });
  await call('POST', '/chat', 'c1', { sessionId: b, text: '둘째 대화' });
  const r = await call('GET', '/sessions', 'c1');
  assert.deepEqual(r.json.map((s: any) => [s.id, s.title]), [[b, '둘째 대화'], [a, '첫 대화']]);
  await call('POST', '/chat', 'c1', { sessionId: a, text: '다시' });
  assert.deepEqual((await call('GET', '/sessions', 'c1')).json.map((s: any) => s.id), [a, b]);
});

test('GET /sessions/:id의 messages에는 도구 블록이 없다', async () => {
  const { call } = setup();
  const q = await request(call);
  const sessionId = sid();
  await call('POST', '/chat', 'c1', { sessionId, text: '아기 원피스 만들고 싶어요' });
  const r = await call('GET', '/sessions/' + sessionId, 'c1');
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.json).sort(), ['cards', 'id', 'messages', 'title']);
  assert.equal(r.json.title, '아기 원피스');
  // 도구 호출과 결과만 있던 메시지는 빠지고, 글만 남는다
  assert.deepEqual(r.json.messages, [{ role: 'user', text: '아기 원피스 만들고 싶어요' }, { role: 'assistant', text: '네' }]);
  const done = await call('GET', '/sessions/' + q.sessionId, 'c1');
  assert.equal(done.json.quoteRequestId, q.id);
  assert.ok(done.json.messages.every((m: any) => Object.keys(m).sort().join() === 'role,text' && m.text !== ''));
  assert.equal((await call('GET', '/sessions/' + sid(), 'c1')).status, 404);
});

// ---------- 견적 요청 읽기·권한 ----------

test('다른 손님의 견적을 보면 404, 남의 가게 상인도 404', async () => {
  const { call } = setup();
  const q = await request(call);
  for (const token of ['c2', 'm2']) {
    for (const path of [`/quotes/${q.id}`, `/quotes/${q.id}/explain`]) {
      const r = await call('GET', path, token);
      assert.deepEqual([r.status, r.json.error], [404, '견적 요청을 찾지 못했어요'], token + path);
    }
  }
  assert.equal((await call('GET', `/quotes/${q.id}`, 'm1')).status, 200);
  assert.equal((await call('GET', '/quotes/QNONE00', 'c1')).json.error, '견적 요청을 찾지 못했어요');
});

test('GET /quotes: 손님은 자기 것, 상인은 자기 가게 것만', async () => {
  const { call } = setup();
  const a = await request(call, 'c1', 'P001');
  const b = await request(call, 'c2', 'P001');
  const c = await request(call, 'c1', 'P002');
  const ids = async (token: string) => ((await call('GET', '/quotes', token)).json as any[]).map(q => q.id).sort();
  assert.deepEqual(await ids('c1'), [a.id, c.id].sort());
  assert.deepEqual(await ids('c2'), [b.id]);
  assert.deepEqual(await ids('m1'), [a.id, b.id].sort());
  assert.deepEqual(await ids('m2'), [c.id]);
});

test('상인에게는 손님 이름만 보이고 회원 번호·세션 번호는 보이지 않는다', async () => {
  const { call } = setup();
  const q = await request(call);
  const seen = [
    ...(await call('GET', '/quotes', 'm1')).json,
    (await call('GET', `/quotes/${q.id}`, 'm1')).json,
    (await call('POST', `/quotes/${q.id}/merchant`, 'm1', { kind: 'counter', buyMa: 3, reason: '더 들어요', readyIn: '오늘' })).json,
  ];
  for (const j of seen) {
    assert.equal(j.customerName, '손님1');
    assert.equal('userId' in j, false);
    assert.equal('sessionId' in j, false);
    assert.ok(!JSON.stringify(j).includes('c1'));
  }
});

// ---------- 상인 응답 ----------

test('손님이 상인 경로를 부르면 403', async () => {
  const { call, repo } = setup();
  const q = await request(call);
  assert.equal((await call('POST', `/quotes/${q.id}/merchant`, 'c1', { kind: 'accept', readyIn: '오늘' })).status, 403);
  assert.equal((await repo.getQuote(q.id))?.status, 'requested');
});

test('다른 가게 상인이 응답하면 404이고 상태가 requested 그대로다', async () => {
  const { call, repo } = setup();
  const q = await request(call);
  const before = await repo.getQuote(q.id);
  const r = await call('POST', `/quotes/${q.id}/merchant`, 'm2', { kind: 'accept', readyIn: '오늘' });
  assert.deepEqual([r.status, r.json.error], [404, '견적 요청을 찾지 못했어요']);
  assert.deepEqual(await repo.getQuote(q.id), before);
});

test('상인이 두 번 응답하면 두 번째는 409이고 상태가 바뀌지 않는다', async () => {
  const { call, repo } = setup();
  const q = await request(call);
  assert.equal((await call('POST', `/quotes/${q.id}/merchant`, 'm1', { kind: 'reject', reason: '품절' })).status, 200);
  const after = await repo.getQuote(q.id);
  assert.equal((await call('POST', `/quotes/${q.id}/merchant`, 'm1', { kind: 'accept', readyIn: '오늘' })).status, 409);
  assert.deepEqual(await repo.getQuote(q.id), after);
});

test('동시에 두 번 응답해도 하나만 바뀐다 (조건부 갱신이 false면 409 이미 처리된 요청이에요)', async () => {
  const { repo, deps } = setup();
  // 읽기와 쓰기 사이에 다른 응답이 끼어든 상황: getQuote는 옛 상태를 주지만 updateQuote는 실패한다
  const q = contractQuote('QAAAAAA', { userId: 'c1', storeId: 'S01' });
  await repo.insertQuote(q);
  await repo.updateQuote(q.id, 'requested', { ...q, status: 'rejected', merchant: { kind: 'reject', reason: '품절' } });
  const racing = { ...repo, getQuote: async (_id: string): Promise<QuoteRequest | undefined> => structuredClone(q) };
  const app = createQuoteApp({ ...deps, repo: racing });
  const r = await app({ method: 'POST', path: `/quotes/${q.id}/merchant`, body: { kind: 'accept', readyIn: '오늘' }, token: 'm1' }) as any;
  assert.deepEqual([r.status, r.json.error], [409, '이미 처리된 요청이에요']);
  assert.equal((await repo.getQuote(q.id))?.status, 'rejected');
  // 수락하며 만든 주문은 취소된다
  assert.deepEqual((await repo.listOrders({ userId: 'c1' })).map(o => o.status), ['cancelled']);
  // 손님 결정도 같다
  const c = contractQuote('QBBBBBB', { userId: 'c1', storeId: 'S01', sessionId: 'sess2', status: 'countered', merchant: { kind: 'counter', buyMa: 3, reason: 'x', readyIn: '오늘' } });
  await repo.insertQuote(c);
  await repo.updateQuote(c.id, 'countered', { ...c, status: 'cancelled' });
  racing.getQuote = async () => structuredClone(c);
  const d = await app({ method: 'POST', path: `/quotes/${c.id}/customer`, body: { decision: 'accept' }, token: 'c1' }) as any;
  assert.deepEqual([d.status, d.json.error], [409, '이미 처리된 요청이에요']);
  assert.equal((await repo.getQuote(c.id))?.status, 'cancelled');
  assert.deepEqual((await repo.listOrders({ userId: 'c1' })).map(o => o.status), ['cancelled', 'cancelled']);
});

test('재제안 → 설명 → 고객 수락', async () => {
  const { call } = setup();
  const q = await request(call);
  assert.equal((await call('GET', `/quotes/${q.id}/explain`, 'c1')).status, 409);
  assert.equal((await call('POST', `/quotes/${q.id}/merchant`, 'm1', { kind: 'counter', buyMa: 0, reason: 'x', readyIn: '오늘' })).status, 400);
  await call('POST', `/quotes/${q.id}/merchant`, 'm1', { kind: 'counter', buyMa: 3, reason: '이 제품은 원단이 더 들어요', readyIn: '오늘' });
  const ex = await call('GET', `/quotes/${q.id}/explain`, 'c1');
  assert.deepEqual(ex.json.diff, { deltaMa: 1, deltaAmount: 5000, newAmount: 15000 });
  assert.equal(typeof ex.json.text, 'string');
  assert.equal((await call('GET', `/quotes/${q.id}/explain`, 'm1')).status, 200);
  // 다른 손님은 결정할 수 없다
  assert.equal((await call('POST', `/quotes/${q.id}/customer`, 'c2', { decision: 'accept' })).status, 404);
  assert.equal((await call('POST', `/quotes/${q.id}/customer`, 'c1', { decision: 'maybe' })).status, 400);
  const acc = await call('POST', `/quotes/${q.id}/customer`, 'c1', { decision: 'accept' });
  assert.deepEqual([acc.json.status, acc.json.final.amount], ['awaiting_payment', 15000]);
  assert.equal((await call('POST', `/quotes/${q.id}/customer`, 'c1', { decision: 'cancel' })).status, 409);
});

test('손님은 요청 상태에서 취소할 수 있다', async () => {
  const { call } = setup();
  const q = await request(call);
  assert.equal((await call('POST', `/quotes/${q.id}/customer`, 'c1', { decision: 'cancel' })).json.status, 'cancelled');
});

// ---------- 견적 번호 ----------

test('견적 번호는 Q + 헷갈리지 않는 대문자·숫자 6자', () => {
  for (let i = 0; i < 200; i++) assert.match(newQuoteId(), /^Q[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
});

test('번호가 겹치면 새 번호로 다시 넣는다', async () => {
  const { repo, deps } = setup();
  let clashes = 0;
  const clashing = {
    ...repo,
    insertQuote: async (q: QuoteRequest) => {
      if (clashes < 2) { clashes++; await repo.insertQuote({ ...q, sessionId: 'someone-else-' + clashes, userId: 'c2' }); }
      return repo.insertQuote(q);
    },
  };
  const app = createQuoteApp({ ...deps, repo: clashing });
  const c: Call = (method, path, token, body) => call(app, method, path, body, token);
  const q = await request(c);
  assert.equal(clashes, 2);
  assert.equal((await repo.getQuote(q.id))?.sessionId, q.sessionId);
  assert.equal((await repo.listQuotes({ userId: 'c1' })).length, 1);
});

test('번호가 네 번(처음 + 다시 3번) 모두 겹치면 500', async () => {
  const { repo, deps } = setup();
  let tries = 0;
  const app = createQuoteApp({ ...deps, repo: { ...repo, insertQuote: async (q: QuoteRequest) => {
    tries++;
    await repo.insertQuote({ ...q, sessionId: 'someone-else-' + tries, userId: 'c2' });
    return repo.insertQuote(q);
  } } });
  const c: Call = (method, path, token, body) => call(app, method, path, body, token);
  const sessionId = sid();
  await c('POST', '/select', 'c1', { sessionId, productIds: ['P001'] });
  await c('POST', '/confirm', 'c1', { sessionId, inputs: dress90 });
  assert.equal((await quiet(() => c('POST', '/quotes', 'c1', { sessionId, productId: 'P001' }))).status, 500);
  assert.equal(tries, 4);
  assert.equal((await repo.getSession(sessionId))?.quoteRequestId, undefined);
});

test('번호가 아닌 이유로 넣기에 실패하면 500이고 세션은 그대로다', async () => {
  const { repo, deps } = setup();
  const app = createQuoteApp({ ...deps, repo: { ...repo, insertQuote: async () => { throw new Error('db down'); } } });
  const sessionId = sid();
  const c: Call = (method, path, token, body) => call(app, method, path, body, token);
  await c('POST', '/select', 'c1', { sessionId, productIds: ['P001'] });
  await c('POST', '/confirm', 'c1', { sessionId, inputs: dress90 });
  assert.equal((await quiet(() => c('POST', '/quotes', 'c1', { sessionId, productId: 'P001' }))).status, 500);
  assert.equal((await repo.getSession(sessionId))?.quoteRequestId, undefined);
});

// ---------- LLM은 처음 쓸 때 만든다 ----------

test('lazyLlm은 처음 부를 때 한 번만 만들고, 만들지 못하면 503', async () => {
  let made = 0;
  const llm = lazyLlm(async () => { made++; return client; });
  assert.equal(made, 0);
  await llm.ready();
  await llm.beta.messages.create({ messages: [{ role: 'user', content: 'x' }] });
  assert.equal(made, 1);
  const broken = lazyLlm(async () => { throw new Error('GEMINI_API_KEY가 없어요'); });
  await quiet(() => assert.rejects(broken.ready(), (e: unknown) => e instanceof HttpError && e.status === 503 && e.message === '서버 설정이 아직 끝나지 않았어요'));
});

test('LLM 열쇠가 없으면 대화만 503이고, health·확인·설명 등은 옛 서버처럼 코드로 답한다', async () => {
  const deps = realDeps({});
  const { deps: mem, call: memCall } = setup();
  const app = createQuoteApp({ ...mem, llm: deps.llm });
  const c: Call = (method, path, token, body) => call(app, method, path, body, token);
  assert.equal((await c('GET', '/health', undefined)).status, 200);
  assert.equal((await c('GET', '/quotes', 'c1')).status, 200);
  const sessionId = sid();
  assert.equal((await c('POST', '/select', 'c1', { sessionId, productIds: ['P001'] })).status, 200);
  const r = await quiet(() => c('POST', '/chat', 'c1', { sessionId, text: '안녕' }));
  assert.deepEqual([r.status, r.json.error], [503, '서버 설정이 아직 끝나지 않았어요']);
  // 확인은 코드가 견적 카드를 만든다
  const conf = await quiet(() => c('POST', '/confirm', 'c1', { sessionId, inputs: dress90 }));
  assert.equal(conf.status, 200);
  assert.equal(conf.json.cards[0].view.rows[0].amount, 10000);
  assert.deepEqual((await mem.repo.getSession(sessionId))?.confirmedInputs, dress90);
  // 설명은 코드가 만든 문장으로 답한다
  const q = await c('POST', '/quotes', 'c1', { sessionId, productId: 'P001' });
  await memCall('POST', `/quotes/${q.json.id}/merchant`, 'm1', { kind: 'counter', buyMa: 3, reason: '더 들어요', readyIn: '오늘' });
  const ex = await quiet(() => c('GET', `/quotes/${q.json.id}/explain`, 'c1'));
  assert.equal(ex.status, 200);
  assert.match(ex.json.text, /3마/);
  // 열쇠가 있으면 만들어진다 (네트워크는 쓰지 않는다)
  await realDeps({ GEMINI_API_KEY: 'k' }).llm.ready();
});

test('검색 기록 저장이 실패해도 대화는 저장되고 200이다 (로그만 남긴다)', async () => {
  const { repo, deps } = setup();
  const app = createQuoteApp({ ...deps, repo: { ...repo, logSearch: async () => { throw new Error('log down'); } } });
  const sessionId = sid();
  const logged: unknown[][] = [];
  const orig = console.error;
  console.error = (...a: unknown[]) => { logged.push(a); };
  let r;
  try {
    r = await call(app, 'POST', '/chat', { sessionId, text: '아기 원피스 만들고 싶어요' }, 'c1');
  } finally { console.error = orig; }
  assert.equal(r.status, 200);
  assert.equal(r.json.cards[0].type, 'recommend');
  assert.equal((await repo.getSession(sessionId))?.title, '아기 원피스');
  assert.equal(logged.length, 1);
});

// ---------- 동시에 들어온 요청 (저장 계층이 막는다) ----------

test('대화가 LLM을 기다리는 동안 같은 대화로 견적을 요청하면, 대화 저장은 409이고 견적 번호가 남는다', async () => {
  let during: (() => Promise<void>) | undefined;
  const slow: LlmClient = { beta: { messages: { create: async params => {
    const hook = during;
    during = undefined;
    if (hook) await hook();
    return client.beta.messages.create(params);
  } } } };
  const { repo, call } = setup({ llm: slow });
  const sessionId = sid();
  await call('POST', '/select', 'c1', { sessionId, productIds: ['P001'] });
  await call('POST', '/confirm', 'c1', { sessionId, inputs: dress90 });
  let quoteId = '';
  during = async () => {
    const q = await call('POST', '/quotes', 'c1', { sessionId, productId: 'P001' });
    assert.equal(q.status, 200);
    quoteId = q.json.id;
  };
  const r = await call('POST', '/chat', 'c1', { sessionId, text: '아기 원피스 만들고 싶어요' });
  assert.deepEqual([r.status, r.json.error], [409, '견적을 요청한 대화는 이어 쓸 수 없어요']);
  assert.ok(quoteId);
  assert.equal((await repo.getSession(sessionId))?.quoteRequestId, quoteId);
  assert.deepEqual(repo.searchLog(), []);
  // 계속 읽기 전용이다
  assert.equal((await call('POST', '/chat', 'c1', { sessionId, text: '안녕' })).status, 409);
});

test('한 대화로 견적 요청 두 개가 동시에 오면 하나만 200, 다른 하나는 409이고 견적은 하나다', async () => {
  const { repo, deps, call: c } = setup();
  const sessionId = sid();
  await c('POST', '/select', 'c1', { sessionId, productIds: ['P001'] });
  await c('POST', '/confirm', 'c1', { sessionId, inputs: dress90 });
  // 두 요청이 모두 세션을 읽은 뒤에야 진행하게 한다 (둘 다 아직 견적 번호가 없는 세션을 본다)
  let waiting = 0;
  let release!: () => void;
  const bothRead = new Promise<void>(r => { release = r; });
  const racing = { ...repo, getSession: async (id: string) => {
    const s = await repo.getSession(id);
    if (++waiting === 2) release();
    await bothRead;
    return s;
  } };
  const app = createQuoteApp({ ...deps, repo: racing });
  const rs = await Promise.all([1, 2].map(() => call(app, 'POST', '/quotes', { sessionId, productId: 'P001' }, 'c1')));
  assert.deepEqual(rs.map(r => r.status).sort(), [200, 409]);
  const loser = rs.find(r => r.status === 409)!;
  assert.equal(loser.json.error, '견적을 요청한 대화는 이어 쓸 수 없어요');
  const quotes = await repo.listQuotes({ userId: 'c1' });
  assert.equal(quotes.length, 1);
  assert.equal((await repo.getSession(sessionId))?.quoteRequestId, quotes[0].id);
});

test('대화별 중복으로 거절되면 새 번호로 다시 넣지 않는다', async () => {
  const { repo, deps } = setup();
  let tries = 0;
  const app = createQuoteApp({ ...deps, repo: { ...repo, insertQuote: async (q: QuoteRequest) => { tries++; return repo.insertQuote(q); } } });
  const c: Call = (method, path, token, body) => call(app, method, path, body, token);
  const sessionId = sid();
  await c('POST', '/select', 'c1', { sessionId, productIds: ['P001'] });
  await c('POST', '/confirm', 'c1', { sessionId, inputs: dress90 });
  // 다른 곳에서 이미 이 대화로 견적을 넣었다 (세션 저장 전)
  await repo.insertQuote(contractQuote('QOTHER1', { userId: 'c1', sessionId }));
  const r = await c('POST', '/quotes', 'c1', { sessionId, productId: 'P001' });
  assert.deepEqual([r.status, r.json.error], [409, '견적을 요청한 대화는 이어 쓸 수 없어요']);
  assert.equal(tries, 1);
});

test('GET /sessions/:id는 한 메시지의 글 블록을 줄바꿈으로 잇는다', async () => {
  const { repo, call } = setup();
  const id = sid();
  await repo.saveSession({ ...newSession(id, 'c1', NOW), title: 't', messages: [
    { role: 'assistant', content: [{ type: 'text', text: '첫 줄' }, { type: 'tool_use', id: 't1', name: 'x', input: {} }, { type: 'text', text: '둘째 줄' }] },
  ] });
  assert.deepEqual((await call('GET', '/sessions/' + id, 'c1')).json.messages, [{ role: 'assistant', text: '첫 줄\n둘째 줄' }]);
});


test('GET /sessions/:id는 추천 카드를 다시 만들어 주고, 고른 원단을 알려 준다 (대화를 다시 열어도 카드가 사라지지 않게)', async () => {
  const { call } = setup();
  const sessionId = sid();
  const chat = await call('POST', '/chat', 'c1', { sessionId, text: '아기 원피스 만들고 싶어요' });
  const shown = chat.json.cards.find((c: any) => c.type === 'recommend');
  assert.ok(shown, '대화 중에 추천 카드가 나왔다');
  let r = await call('GET', '/sessions/' + sessionId, 'c1');
  assert.deepEqual(r.json.cards, [shown], '다시 열어도 같은 추천 카드');
  assert.equal(r.json.selectedProductIds, undefined);
  const id = shown.items[0].productId;
  assert.equal((await call('POST', '/select', 'c1', { sessionId, productIds: [id] })).status, 200);
  r = await call('GET', '/sessions/' + sessionId, 'c1');
  assert.deepEqual(r.json.selectedProductIds, [id]);
  assert.deepEqual(r.json.cards.map((c: any) => c.type), ['recommend']);
});

test('GET /sessions/:id: 추천을 받은 적 없는 대화와 견적을 보낸 대화에는 카드가 없다', async () => {
  const { call } = setup();
  const q = await request(call);
  const done = await call('GET', '/sessions/' + q.sessionId, 'c1');
  assert.equal(done.json.cards, undefined);
  assert.equal(done.json.selectedProductIds, undefined);
});

test('상인 계정은 견적을 요청할 수 없다: 자기 가게든 다른 가게든 403이고 아무것도 저장하지 않는다 (2026-12-16 점검)', async () => {
  const { call } = setup();
  for (const who of ['m1', 'm2']) {
    const sessionId = sid();
    await call('POST', '/select', who, { sessionId, productIds: ['P001'] });
    await call('POST', '/confirm', who, { sessionId, inputs: dress90 });
    const r = await call('POST', '/quotes', who, { sessionId, productId: 'P001' });
    assert.deepEqual([r.status, r.json.error], [403, '손님 계정으로 이용해 주세요']);
  }
  assert.deepEqual((await call('GET', '/quotes', 'm1')).json, []);
});

test('크기가 너무 크면 칸 이름(inputs.needCm) 대신 손님이 읽을 안내를 준다', async () => {
  const { call } = setup();
  const sessionId = sid();
  await call('POST', '/select', 'c1', { sessionId, productIds: ['P001'] });
  for (const [inputs, want] of [
    [{ type: 'direct', item: '앞치마', needCm: 99999 }, '필요한 양은 1부터 10,000cm까지의 정수로 넣어 주세요.'],
    [{ type: 'direct', item: '앞치마', needCm: 1e21 }, '필요한 양은 1부터 10,000cm까지의 정수로 넣어 주세요.'],
    [{ type: 'flat', item: '식탁보', widthCm: 5000, heightCm: 100, count: 1 }, '완성 가로는 1부터 1,000cm까지의 정수로 넣어 주세요.'],
    [{ ...dress90, count: 1000 }, '개수는 1부터 100개까지의 정수로 넣어 주세요.'],
  ] as const) {
    const r = await call('POST', '/confirm', 'c1', { sessionId, inputs });
    assert.deepEqual([r.status, r.json.error], [400, want]);
  }
});
