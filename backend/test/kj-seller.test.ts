import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('../../웹사이트/', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), 'utf8');

function load() {
  const win: any = {};
  vm.runInNewContext(read('js/kj-seller.js'), { window: win });
  return win.KJSeller;
}

test('modeFor: 가게가 있는 상인만 실제 견적 화면, 로그인 전은 로그인 안내, 그 밖은 예시', () => {
  const S = load();
  assert.equal(S.modeFor(null), 'login');
  assert.equal(S.modeFor({ role: 'merchant', storeId: 'S01' }), 'live');
  assert.equal(S.modeFor({ role: 'merchant', storeId: null }), 'other');
  assert.equal(S.modeFor({ role: 'customer' }), 'other');
  assert.equal(S.modeFor({ role: 'admin' }), 'other');
});

test('상인 센터는 로그인 도우미와 kj-seller.js 를 순서대로 불러온다', () => {
  const html = read('seller/index.html');
  const order = ['@supabase/supabase-js@2', '/js/kj-config.js', '/js/kj-client.js', '/js/kj-seller.js'].map(s => html.indexOf(s));
  assert.ok(order.every(i => i > 0), '네 스크립트가 모두 있어야 해요');
  assert.deepEqual([...order].sort((a, b) => a - b), order);
});

test('견적 화면은 embed=1 이면 머리 부분을 감춘다', () => {
  assert.match(read('quote/merchant.js'), /embed=1[\s\S]{0,80}kj-embed/);
  assert.match(read('quote/quote.css'), /\.kj-embed \.q-head \{ display: none; \}/);
  assert.match(read('js/kj-seller.js'), /\/quote\/merchant\.html\?embed=1/);
});
