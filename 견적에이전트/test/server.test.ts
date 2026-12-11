import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/server.ts';
import type { LlmClient } from '../src/agent/run.ts';

// 가짜 클라이언트: "만들고 싶어요"에는 원단 찾기 도구를, "[고객 확인 완료]"에는 견적 도구를 부르고, 그 밖에는 글로 답한다
const client: LlmClient = { beta: { messages: { create: async (params: any) => {
  const last = params.messages.at(-1);
  if (typeof last.content === 'string' && last.content.includes('만들고 싶어요')) {
    return { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'find_fabrics', input: { use: '아기 옷' } }] };
  }
  if (typeof last.content === 'string' && last.content.startsWith('[고객 확인 완료]')) {
    const productIds = last.content.split('고른 원단: ')[1].split(', ');
    return { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't2', name: 'quote', input: { productIds } }] };
  }
  return { stop_reason: 'end_turn', content: [{ type: 'text', text: '네' }] };
} } } };

const server = createApp({ client, now: () => new Date('2026-12-15T01:00:00Z') });
let base = '';
before(async () => {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => { server.close(); });

const rawPost = async (path: string, body: string) => {
  const res = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
  return { status: res.status, json: await res.json().catch(() => null) as any };
};
const post = (path: string, body: unknown) => rawPost(path, JSON.stringify(body));
const get = async (path: string) => {
  const res = await fetch(base + path);
  return { status: res.status, json: await res.json().catch(() => null) as any };
};
const dress90 = { type: 'clothes', item: '아기 원피스', size: 90, count: 1 };
const newRequestId = async () => {
  const sessionId = 'r' + Math.random();
  await post('/api/select', { sessionId, productIds: ['P001'] });
  await post('/api/confirm', { sessionId, inputs: dress90 });
  return (await post('/api/quotes', { sessionId, productId: 'P001' })).json.id as string;
};

test('확인 → 견적 요청 → 수락 → 준비 완료', async () => {
  await post('/api/select', { sessionId: 'a', productIds: ['P001'] });
  const confirmed = await post('/api/confirm', { sessionId: 'a', inputs: dress90 });
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.json.cards[0].view.rows[0].amount, 10000);
  const q = await post('/api/quotes', { sessionId: 'a', productId: 'P001' });
  assert.deepEqual([q.json.buyMa, q.json.amount, q.json.status, q.json.customerName], [2, 10000, 'requested', '손님1']);
  assert.equal((await get('/api/quotes/' + q.json.id)).json.requestedAt, '2026-12-15T01:00:00.000Z');
  const acc = await post(`/api/quotes/${q.json.id}/merchant`, { kind: 'accept', readyIn: '내일' });
  assert.equal(acc.json.status, 'preparing');
  assert.equal((await post(`/api/quotes/${q.json.id}/ready`, {})).json.status, 'ready');
});
test('확인 전에는 견적 요청을 만들 수 없다', async () => {
  assert.equal((await post('/api/quotes', { sessionId: 'new', productId: 'P001' })).status, 409);
});
test('고르지 않은 원단으로는 견적 요청을 만들 수 없다', async () => {
  await post('/api/select', { sessionId: 'a2', productIds: ['P001'] });
  await post('/api/confirm', { sessionId: 'a2', inputs: dress90 });
  assert.equal((await post('/api/quotes', { sessionId: 'a2', productId: 'P003' })).status, 400);
});
test('가게가 섞였을 때 원단을 누르면 그 원단 금액만', async () => {
  await post('/api/select', { sessionId: 'b', productIds: ['P001', 'P002'] });
  const c = await post('/api/confirm', { sessionId: 'b', inputs: dress90 });
  assert.equal(c.json.cards[0].view.mode, 'mixed');
  assert.ok(!JSON.stringify(c.json).includes('"amount"'));
  const d = await post('/api/quote-detail', { sessionId: 'b', productId: 'P002' });
  assert.equal(d.json.view.mode, 'single');
  assert.equal(d.json.view.rows[0].amount, 14000);
});
test('잘못된 요청은 4xx로 답하고 서버는 계속 돈다', async () => {
  assert.equal((await post('/api/select', { sessionId: 'c', productIds: ['P999'] })).status, 400);
  assert.equal((await post('/api/confirm', { sessionId: 'c', inputs: { type: 'flat', item: '파우치', widthCm: -1, heightCm: 5, count: 1 } })).status, 400);
  assert.equal((await post('/api/confirm', { sessionId: 'c', inputs: dress90 })).status, 400);   // 고른 원단이 없다
  assert.equal((await rawPost('/api/chat', '{not json')).status, 400);
  assert.equal((await post('/api/chat', { sessionId: 'c' })).status, 400);
  assert.equal((await rawPost('/api/chat', JSON.stringify({ sessionId: 'c', text: 'x'.repeat(70000) }))).status, 400);
  assert.equal((await post('/api/quotes/none/merchant', { kind: 'accept', readyIn: '오늘' })).status, 404);
  assert.equal((await get('/api/quotes/none')).status, 404);
  assert.equal((await get('/api/nope')).status, 404);
  assert.equal((await get('/api/quotes')).status, 200);
});
test('30번: 추천으로 돌아가면 치수를 유지하고 안 된 이유를 붙인다', async () => {
  const chat = await post('/api/chat', { sessionId: 'd', text: '아기 원피스 만들고 싶어요' });
  assert.equal(chat.json.cards[0].type, 'recommend');
  await post('/api/select', { sessionId: 'd', productIds: ['P002'] });
  await post('/api/confirm', { sessionId: 'd', inputs: { type: 'flat', item: '파우치', widthCm: 20, heightCm: 15, count: 1 } });
  const back = await post('/api/back', { sessionId: 'd', productId: 'P002', reason: 'below_min' });
  const items = back.json.cards[0].items;
  assert.deepEqual(items.map((i: any) => [i.productId, i.note]), [['P001', undefined], ['P002', '최소 2마부터']]);
  assert.equal(back.json.hasConfirmedInputs, true);
  await post('/api/select', { sessionId: 'd', productIds: ['P001'] });
  assert.equal((await post('/api/quotes', { sessionId: 'd', productId: 'P001' })).json.buyMa, 1);
  assert.equal((await post('/api/back', { sessionId: 'fresh', productId: 'P001', reason: 'below_min' })).status, 409);
});
test('불가 뒤에 돌아가면 불가 사유가 붙는다', async () => {
  await post('/api/chat', { sessionId: 'f', text: '아기 원피스 만들고 싶어요' });
  await post('/api/select', { sessionId: 'f', productIds: ['P001'] });
  await post('/api/confirm', { sessionId: 'f', inputs: dress90 });
  const q = await post('/api/quotes', { sessionId: 'f', productId: 'P001' });
  await post(`/api/quotes/${q.json.id}/merchant`, { kind: 'reject', reason: '품절' });
  const back = await post('/api/back', { sessionId: 'f', productId: 'P001', reason: 'rejected', quoteId: q.json.id });
  assert.equal(back.json.cards[0].items[0].note, '품절');
});
test('원단은 3개까지만 고를 수 있다', async () => {
  assert.equal((await post('/api/select', { sessionId: 'e', productIds: [] })).status, 400);
  assert.equal((await post('/api/select', { sessionId: 'e', productIds: ['P001', 'P002', 'P003', 'P001'] })).status, 400);
});
test('두 번 응답하면 409', async () => {
  const id = await newRequestId();
  await post(`/api/quotes/${id}/merchant`, { kind: 'reject', reason: '품절' });
  assert.equal((await post(`/api/quotes/${id}/merchant`, { kind: 'accept', readyIn: '오늘' })).status, 409);
});
test('재제안 → 설명 → 고객 수락', async () => {
  const id = await newRequestId();
  assert.equal((await get(`/api/quotes/${id}/explain`)).status, 409);
  assert.equal((await post(`/api/quotes/${id}/merchant`, { kind: 'counter', buyMa: 0, reason: 'x', readyIn: '오늘' })).status, 400);
  await post(`/api/quotes/${id}/merchant`, { kind: 'counter', buyMa: 3, reason: '이 제품은 원단이 더 들어요', readyIn: '오늘' });
  const ex = await get(`/api/quotes/${id}/explain`);
  assert.deepEqual(ex.json.diff, { deltaMa: 1, deltaAmount: 5000, newAmount: 15000 });
  assert.equal(typeof ex.json.text, 'string');
  assert.equal((await post(`/api/quotes/${id}/customer`, { decision: 'accept' })).json.final.amount, 15000);
});
test('화면 파일을 준다', async () => {
  const html = await (await fetch(base + '/')).text();
  assert.ok(html.includes('시연용 가상 데이터'));
  const merchant = await (await fetch(base + '/merchant')).text();
  assert.ok(merchant.includes('시연용 가상 데이터') && merchant.includes('상인'));
});
