import type { Order, Payment, ProductRow, StoreInfo } from '../types.ts';
import type { QuoteRequest } from '../quote/transitions.ts';
import type { Session } from '../agent/session.ts';
import { DuplicateQuoteForSession, PendingCartOrderExists, SessionConflict, type Repo } from './repo.ts';

const blankStore = (name: string): StoreInfo => ({ name, intro: '', zone: '', floor: '', ho: '', open: '', close: '', days: [], closedEtc: '', tel: '', items: [], ways: [] });

export function memoryRepo(seed: { products?: ProductRow[] } = {}, now: () => Date = () => new Date()): Repo & { searchLog(): { word: string; kind: 'material' | 'use'; at: string }[] } {
  const products = new Map<string, ProductRow>((seed.products ?? []).map(p => [p.id, structuredClone(p)]));

  // 메모리 판에는 가게 표가 따로 없어서, 처음 보는 가게 번호는 빈 가게로 본다
  const stores = new Map<string, StoreInfo>();
  const quotes = new Map<string, QuoteRequest>();
  const sessions = new Map<string, Session>();
  const searches: { word: string; kind: 'material' | 'use'; at: string }[] = [];
  const orders = new Map<string, Order>();
  const payments = new Map<string, Payment>();
  // Map은 넣은 순서를 지킨다. 같은 키를 다시 set하면 자리가 그대로이고, 지웠다 넣으면 맨 뒤로 간다.
  const carts = new Map<string, Map<string, number>>();
  const likes = new Map<string, Set<string>>();
  const orderOfItem = (itemId: string): Order | undefined => [...orders.values()].find(o => o.items.some(i => i.id === itemId));

  const nextId = (): string => {
    let max = 0;
    for (const id of products.keys()) {
      const n = /^P(\d+)$/.exec(id);
      if (n) max = Math.max(max, Number(n[1]));
    }
    return 'P' + String(max + 1).padStart(3, '0');
  };

  return {
    async getStore(id) {
      return structuredClone(stores.get(id) ?? blankStore(id));
    },
    async saveStore(id, info) {
      stores.set(id, structuredClone(info));
      return structuredClone(info);
    },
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
    async videoUploadUrl(path) {
      return { uploadUrl: 'memory://videos/' + path, token: 't' };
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
    async insertOrder(o) {
      if (orders.has(o.id)) throw new Error('이미 있는 주문이에요: ' + o.id);
      for (const it of o.items) {
        if (it.orderId !== o.id) throw new Error('줄의 orderId가 주문과 달라요: ' + it.id);
        if (orderOfItem(it.id) || o.items.filter(x => x.id === it.id).length > 1) throw new Error('이미 있는 주문 줄이에요: ' + it.id);
      }
      // db/005의 부분 유일 인덱스(orders_one_pending_cart)와 같다: 결제 대기 장바구니 주문은 손님마다 하나
      const pendingCart = (x: Order) => x.source === 'cart' && x.status === 'pending_payment';
      if (pendingCart(o) && [...orders.values()].some(x => x.userId === o.userId && pendingCart(x))) throw new PendingCartOrderExists(o.userId);
      orders.set(o.id, structuredClone(o));
    },
    async getOrder(id) {
      const o = orders.get(id);
      return o && structuredClone(o);
    },
    async getOrderByItem(itemId) {
      const o = orderOfItem(itemId);
      return o && structuredClone(o);
    },
    async listOrders(f) {
      return [...orders.values()]
        .filter(o => (!f.userId || o.userId === f.userId) && (!f.storeId || o.items.some(i => i.storeId === f.storeId)))
        .sort((a, b) => (a.createdAt === b.createdAt ? 0 : a.createdAt < b.createdAt ? 1 : -1) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
        .map(o => {
          const c = structuredClone(o);
          if (f.storeId) c.items = c.items.filter(i => i.storeId === f.storeId);
          return c;
        });
    },
    async updateOrderStatus(id, expect, next) {
      const o = orders.get(id);
      if (!o || o.status !== expect) return false;
      o.status = next;
      return true;
    },
    async updateOrderItems(orderId, expect, next) {
      for (const it of orders.get(orderId)?.items ?? []) if (it.prepStatus === expect) it.prepStatus = next;
    },
    async updateOrderItem(itemId, expect, next) {
      const it = orderOfItem(itemId)?.items.find(i => i.id === itemId);
      if (!it || it.prepStatus !== expect) return false;
      it.prepStatus = next;
      return true;
    },
    async insertPayment(p) {
      if (!orders.has(p.orderId)) throw new Error('없는 주문의 결제예요: ' + p.orderId);
      if (payments.has(p.orderId)) return false;
      payments.set(p.orderId, structuredClone(p));
      return true;
    },
    async getPayment(orderId) {
      const p = payments.get(orderId);
      return p && structuredClone(p);
    },
    async addRefund(orderId, amount) {
      const p = payments.get(orderId);
      if (!p) throw new Error('결제가 없어요: ' + orderId);
      if (!Number.isInteger(amount) || amount <= 0) throw new Error('환불 금액은 양의 정수여야 해요');
      if (p.refundedAmount + amount > p.amount) throw new Error('결제 금액보다 많이 환불할 수 없어요: ' + orderId);
      p.refundedAmount += amount;
      p.status = p.refundedAmount >= p.amount ? 'cancelled' : 'partial_cancelled';
    },
    async listCart(userId) {
      return [...(carts.get(userId) ?? [])].map(([productId, qtyMa]) => ({ productId, qtyMa }));
    },
    async setCartItem(userId, productId, qtyMa) {
      const cart = carts.get(userId) ?? new Map<string, number>();
      cart.set(productId, qtyMa);
      carts.set(userId, cart);
    },
    async removeCartItem(userId, productId) {
      carts.get(userId)?.delete(productId);
    },
    async clearCart(userId) {
      carts.delete(userId);
    },
    async listLikes(userId) {
      return [...(likes.get(userId) ?? [])].reverse();
    },
    async setLike(userId, productId, on) {
      const set = likes.get(userId) ?? new Set<string>();
      if (on) set.add(productId); else set.delete(productId);   // add는 이미 있으면 자리를 바꾸지 않는다
      likes.set(userId, set);
    },
    searchLog() { return structuredClone(searches); },
  };
}
