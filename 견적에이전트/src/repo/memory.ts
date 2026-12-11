import type { ProductRow } from '../types.ts';
import type { Repo } from './repo.ts';

export function memoryRepo(seed: { products?: ProductRow[] } = {}, now: () => Date = () => new Date()): Repo {
  const products = new Map<string, ProductRow>((seed.products ?? []).map(p => [p.id, structuredClone(p)]));

  const nextId = (): string => {
    let max = 0;
    for (const id of products.keys()) {
      const n = /^P(\d+)$/.exec(id);
      if (n) max = Math.max(max, Number(n[1]));
    }
    return 'P' + String(max + 1).padStart(3, '0');
  };

  return {
    async listProducts(o = {}) {
      return [...products.values()]
        .filter(p => (o.includeHidden || p.status !== 'hidden') && (!o.storeId || p.storeId === o.storeId))
        .map(p => structuredClone(p));
    },
    async getProduct(id) {
      const p = products.get(id);
      return p && structuredClone(p);
    },
    async insertProduct(p) {
      const row: ProductRow = { ...structuredClone(p), id: nextId(), createdAt: now().toISOString() };
      products.set(row.id, row);
      return structuredClone(row);
    },
    async updateProduct(id, storeId, patch) {
      const cur = products.get(id);
      if (!cur || cur.storeId !== storeId) return undefined;
      const next: ProductRow = { ...cur, ...structuredClone(patch), id: cur.id, storeId: cur.storeId };
      products.set(id, next);
      return structuredClone(next);
    },
    async thumbUploadUrl(path) {
      return { uploadUrl: 'memory://' + path, token: 't' };
    },
  };
}
