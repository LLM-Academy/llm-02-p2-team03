import type { ProductRow } from '../types.ts';
import type { QuoteRequest } from '../quote/transitions.ts';
import type { Session } from '../agent/session.ts';
import { DuplicateQuoteForSession, SessionConflict, type Repo } from './repo.ts';

export function memoryRepo(seed: { products?: ProductRow[] } = {}, now: () => Date = () => new Date()): Repo & { searchLog(): { word: string; kind: 'material' | 'use'; at: string }[] } {
  const products = new Map<string, ProductRow>((seed.products ?? []).map(p => [p.id, structuredClone(p)]));

  const quotes = new Map<string, QuoteRequest>();
  const sessions = new Map<string, Session>();
  const searches: { word: string; kind: 'material' | 'use'; at: string }[] = [];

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
    async insertQuote(q) {
      if (quotes.has(q.id)) throw new Error('이미 있는 견적 요청이에요: ' + q.id);
      for (const other of quotes.values()) if (other.sessionId === q.sessionId) throw new DuplicateQuoteForSession(q.sessionId);
      quotes.set(q.id, structuredClone(q));
    },
    async getQuote(id) {
      const q = quotes.get(id);
      return q && structuredClone(q);
    },
    async listQuotes(f) {
      return [...quotes.values()]
        .filter(q => (!f.userId || q.userId === f.userId) && (!f.storeId || q.storeId === f.storeId))
        .sort((a, b) => (a.requestedAt === b.requestedAt ? 0 : a.requestedAt < b.requestedAt ? 1 : -1) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
        .map(q => structuredClone(q));
    },
    async updateQuote(id, expect, next) {
      if (next.id !== id) throw new Error('next.id가 id와 달라요');
      const cur = quotes.get(id);
      if (!cur || cur.status !== expect) return false;
      quotes.set(id, structuredClone(next));
      return true;
    },
    async getSession(id) {
      const s = sessions.get(id);
      return s && structuredClone(s);
    },
    async saveSession(s) {
      const cur = sessions.get(s.id);
      if (cur && cur.userId !== s.userId) throw new Error('다른 회원의 세션은 덮어쓸 수 없어요: ' + s.id);
      if (cur?.quoteRequestId && cur.quoteRequestId !== s.quoteRequestId) throw new SessionConflict(s.id);
      sessions.set(s.id, structuredClone(s));
    },
    async listSessions(userId) {
      return [...sessions.values()]
        .filter(s => s.userId === userId && s.title !== '')
        .sort((a, b) => (a.updatedAt === b.updatedAt ? 0 : a.updatedAt < b.updatedAt ? 1 : -1) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
        .map(s => ({ id: s.id, title: s.title, updatedAt: s.updatedAt, ...(s.quoteRequestId ? { quoteRequestId: s.quoteRequestId } : {}) }));
    },
    async logSearch(rows, at) {
      for (const r of rows) searches.push({ word: r.word, kind: r.kind, at: at.toISOString() });
    },
    searchLog() { return structuredClone(searches); },
  };
}
