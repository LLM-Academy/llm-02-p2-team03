import { loadProducts, loadRules } from '../src/data.ts';
import type { Product } from '../src/types.ts';

export const products = loadProducts();
export const rules = loadRules();
export const P = (id: string): Product => {
  const p = products.find(x => x.id === id);
  if (!p) throw new Error('no product ' + id);
  return p;
};
