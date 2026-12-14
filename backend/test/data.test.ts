import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadProducts, loadRules } from '../src/data.ts';

test('상품 3개와 규칙을 읽는다', () => {
  const products = loadProducts();
  assert.deepEqual(products.map(p => p.id), ['P001', 'P002', 'P003']);
  assert.equal(loadRules().clothes['아기 원피스'].table['90']['110'], 110);
});
