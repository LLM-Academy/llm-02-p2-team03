import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { nodeHandler } from '../src/http/node.ts';
import { route, type App, type Req } from '../src/http/app.ts';
import { fakeAuth } from '../src/auth/auth.ts';

let last: Req | undefined;
const app: App = async req => { last = req; return { status: 200, json: { path: req.path, body: req.body, token: req.token } }; };
const server = createServer(nodeHandler(app, '/api/quote'));
const preParsed = createServer((req, res) => { (req as any).body = { a: 1 }; return nodeHandler(app, '/api/quote')(req, res); });
let base = '', base2 = '';
before(async () => {
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  await new Promise<void>(r => preParsed.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  base2 = `http://127.0.0.1:${(preParsed.address() as AddressInfo).port}`;
});
after(() => { server.close(); preParsed.close(); });

const call = async (url: string, init?: RequestInit) => {
  const res = await fetch(url, init);
  return { status: res.status, type: res.headers.get('content-type'), json: await res.json() as any };
};

test('접두사를 떼고 경로를 넘긴다', async () => {
  const r = await call(base + '/api/quote/quotes/Q1');
  assert.equal(r.json.path, '/quotes/Q1');
  assert.equal(r.type, 'application/json; charset=utf-8');
});
test('접두사만 있으면 /', async () => assert.equal((await call(base + '/api/quote')).json.path, '/'));
test('?path= 쿼리를 경로로 쓴다', async () => {
  assert.equal((await call(base + '/api/quote?path=quotes/Q1')).json.path, '/quotes/Q1');
  assert.equal((await call(base + '/api/quote?path=')).json.path, '/');
});
test('Authorization Bearer에서 토큰을 꺼낸다', async () => {
  assert.equal((await call(base + '/x', { headers: { authorization: 'Bearer abc' } })).json.token, 'abc');
  assert.equal((await call(base + '/x')).json.token, undefined);
});
test('JSON 본문을 읽는다', async () => {
  const r = await call(base + '/api/quote/a', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"n":1}' });
  assert.deepEqual(r.json.body, { n: 1 });
  assert.equal(last?.method, 'POST');
});
test('본문이 비어 있으면 {}', async () => {
  const r = await call(base + '/api/quote/a', { method: 'POST' });
  assert.deepEqual(r.json.body, {});
});
test('64KB가 넘으면 400', async () => {
  const r = await call(base + '/a', { method: 'POST', body: JSON.stringify({ t: 'x'.repeat(70 * 1024) }) });
  assert.equal(r.status, 400);
  assert.deepEqual(r.json, { error: '요청이 너무 커요' });
});
test('JSON이 아니면 400', async () => {
  const r = await call(base + '/a', { method: 'POST', body: '{nope' });
  assert.equal(r.status, 400);
  assert.deepEqual(r.json, { error: 'JSON 형식이 아니에요' });
});
test('이미 파싱된 req.body는 그대로 쓴다', async () => {
  const r = await call(base2 + '/a', { method: 'POST', body: '{"ignored":true}' });
  assert.deepEqual(r.json.body, { a: 1 });
});

test('?path=의 값은 끝까지 한 번만 풀린다', async () => {
  const routed = route(fakeAuth([{ id: 'u1', role: 'customer', name: '손님' }]), { 'GET /items/:id': c => ({ id: c.params.id }) });
  const s = createServer(nodeHandler(routed, '/api/shop'));
  await new Promise<void>(r => s.listen(0, '127.0.0.1', r));
  try {
    const b = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
    const h = { authorization: 'Bearer u1' };
    assert.equal((await call(b + '/api/shop?path=items/100%25', { headers: h })).json.id, '100%');
    assert.equal((await call(b + '/api/shop/items/100%25', { headers: h })).json.id, '100%');
    assert.equal((await call(b + '/api/shop/items/%zz', { headers: h })).status, 400);
  } finally {
    s.close();
  }
});
