import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { server, resolveStatic } from '../src/dev.ts';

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

test('정적 파일과 /api/*/health를 한 서버에서 낸다', async () => {
  assert.equal((await fetch(base + '/')).status, 200);
  assert.equal((await fetch(base + '/nope.html')).status, 404);
  assert.equal((await fetch(base + '/..%2f..%2fREADME.md')).status, 404);
  for (const n of ['quote', 'products', 'shop']) {
    assert.deepEqual(await (await fetch(`${base}/api/${n}/health`)).json(), { ok: true, app: n });
  }
});
