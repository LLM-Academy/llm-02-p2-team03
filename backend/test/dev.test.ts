import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { server, resolveStatic } from '../src/dev.ts';
import { memoryRedis } from '../src/dev-works.ts';
// @ts-ignore 타입 선언이 없는 .mjs
import { handleWorks } from '../../api/_works.mjs';

let base = '';
before(async () => {
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => { server.close(); });

test('웹사이트 폴더 밖으로 나가는 경로는 거절한다', () => {
  assert.equal(resolveStatic('/../backend/package.json'), null);
  assert.equal(resolveStatic('/../../README.md'), null);
  assert.notEqual(resolveStatic('/'), null);
});

test('하트·댓글(/api/hit?view=works)이 로컬에서도 열리고, 방문자는 세지 않는다', async () => {
  const r = await fetch(base + '/api/hit?view=works');
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { works: {}, posts: [] });
  assert.equal((await fetch(base + '/api/hit?view=works', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'like', work: 'w01', on: true }) })).status, 401);
  assert.equal((await fetch(base + '/api/hit', { method: 'POST', body: '{}' })).status, 204);
});

test('로컬 하트·댓글 저장소: 로그인한 사람이 남긴 것이 다시 읽힌다', async () => {
  const redis = memoryRedis();
  const call = (body?: any) => handleWorks({ method: body ? 'POST' : 'GET', body, headers: {} }, { redis, user: async () => ({ id: 'u', name: '손님', admin: false }) } as any) as Promise<any>;
  assert.deepEqual((await call({ action: 'like', work: 'w01', on: true })).body, { likes: 1, liked: true });
  for (let i = 0; i < 5; i++) assert.equal((await call({ action: 'comment', work: 'w01', body: String(i) })).status, 201);
  assert.equal((await call({ action: 'comment', work: 'w01', body: '또' })).status, 429);
  const w = (await call()).body.works.w01;
  assert.deepEqual([w.likes, w.liked, w.comments.length], [1, true, 5]);
});

test('정적 파일과 /api/*/health를 한 서버에서 낸다', async () => {
  assert.equal((await fetch(base + '/')).status, 200);
  assert.equal((await fetch(base + '/nope.html')).status, 404);
  assert.equal((await fetch(base + '/..%2f..%2fREADME.md')).status, 404);
  for (const n of ['quote', 'products', 'shop']) {
    assert.deepEqual(await (await fetch(`${base}/api/${n}/health`)).json(), { ok: true, app: n });
  }
});
