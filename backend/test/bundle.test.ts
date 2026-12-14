import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { nodeHandler } from '../src/http/node.ts';
import { route, HttpError } from '../src/http/app.ts';
import { createQuoteApp } from '../src/routes/quote.ts';
import { createProductsApp } from '../src/routes/products.ts';
import { createShopApp } from '../src/routes/shop.ts';
import { notReady, realDeps } from '../src/entry/deps.ts';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

const pkg = fileURLToPath(new URL('..', import.meta.url));
const names = ['quote', 'products', 'shop'];
const lf = (s: string) => s.replace(/\r\n/g, '\n');

test('묶음이 최신이다', async () => {
  const out = await mkdtemp(join(tmpdir(), 'bundle-'));
  try {
    // package.json의 build:api와 같은 옵션
    await build({
      entryPoints: names.map(n => `src/entry/${n}.ts`),
      bundle: true, platform: 'node', format: 'esm', target: 'node22',
      outdir: out, outExtension: { '.js': '.mjs' }, absWorkingDir: pkg, logLevel: 'silent',
    });
    for (const n of names) {
      const fresh = lf(await readFile(join(out, `${n}.mjs`), 'utf8'));
      const committed = lf(await readFile(new URL(`../../api/${n}.mjs`, import.meta.url), 'utf8'));
      assert.equal(fresh === committed, true, `api/${n}.mjs가 낡았어요. npm run build:api를 돌려 주세요`);
    }
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});

test('묶음의 기본 내보내기는 (req, res) 함수다', async () => {
  for (const n of names) {
    const m = await import(`../../api/${n}.mjs`);
    assert.equal(typeof m.default, 'function');
    assert.deepEqual(m.config, { maxDuration: 60 });
  }
});

test('주소 규칙: 쿼리 path로 경로를 찾는다', async () => {
  const deps = realDeps({});
  const apps = { quote: createQuoteApp(deps), products: createProductsApp(deps), shop: createShopApp(deps) };
  for (const [name, app] of Object.entries(apps)) {
    const server = createServer(nodeHandler(app, `/api/${name}`));
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      for (const url of [`/api/${name}?path=health`, `/api/${name}/health`]) {
        const res = await fetch(base + url);
        assert.equal(res.status, 200);
        assert.deepEqual(await res.json(), { ok: true, app: name });
      }
    } finally { server.close(); }
  }
});

test('환경 변수가 없어도 realDeps는 던지지 않고, 자리 표시를 쓰면 503이다', async () => {
  const deps = realDeps({});
  assert.equal(typeof deps.rules.clothes, 'object');
  assert.equal(deps.now() instanceof Date, true);
  assert.throws(() => deps.repo.listProducts, (e: unknown) => e instanceof HttpError && e.status === 503);
  const app = route(deps.auth, { 'GET /x': () => 'ok' });
  const r = await app({ method: 'GET', path: '/x', body: undefined, token: 't' });
  assert.deepEqual(r, { status: 503, json: { error: '서버 설정이 아직 끝나지 않았어요' } });
  assert.equal(notReady<{ a: number }>() instanceof Object, true);
});
