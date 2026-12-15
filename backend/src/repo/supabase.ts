import type { SupabaseClient } from '@supabase/supabase-js';
import type { Order, OrderItem, Payment, PrepStatus, ProductRow, StoreInfo } from '../types.ts';
import type { QuoteRequest, Status } from '../quote/transitions.ts';
import type { Session } from '../agent/session.ts';
import { DuplicateQuoteForSession, PendingCartOrderExists, SessionConflict, StoreInfoNotReady, type Repo } from './repo.ts';

type DbRow = Record<string, unknown>;

/** 코드 이름 → DB 칸 이름. 이름 바꾸기는 이 표와 toRow/fromRow에서만 한다. */
const COLUMNS: Record<keyof ProductRow, string> = {
  id: 'id', storeId: 'store_id', name: 'name',
  widthCm: 'width_cm', sellUnitMa: 'sell_unit_ma', minMa: 'min_ma', pricePerMa: 'price_per_ma',
  material: 'material', thickness: 'thickness', color: 'color', uses: 'uses',
  pattern: 'pattern', touch: 'touch', sheer: 'sheer', stretch: 'stretch', blend: 'blend',
  fireproof: 'fireproof', wash: 'wash', yarn: 'yarn', intro: 'intro', tags: 'tags',
  sources: 'sources', inStock: 'in_stock', status: 'status', thumbPath: 'thumb_path', videoPath: 'video_path',
  isDemo: 'is_demo', createdAt: 'created_at',
};
const KEYS = Object.keys(COLUMNS) as (keyof ProductRow)[];

/** 코드의 ProductRow(일부여도 됨) → DB 줄. undefined인 칸은 넣지 않는다. */
export function toRow(p: Partial<ProductRow>): DbRow {
  const out: DbRow = {};
  for (const k of KEYS) if (p[k] !== undefined) out[COLUMNS[k]] = p[k];
  return out;
}

/** DB 줄 → ProductRow. 비어 있는(null) 칸은 빼서 undefined가 되게 한다. */
export function fromRow(r: DbRow): ProductRow {
  const out: Record<string, unknown> = {};
  for (const k of KEYS) {
    const v = r[COLUMNS[k]];
    if (v !== null && v !== undefined) out[k] = v;
  }
  if (out.uses === undefined) out.uses = [];
  return out as unknown as ProductRow;
}

// ───────── 가게 정보 ─────────

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** DB 줄 → StoreInfo. info 칸이 없거나 비어 있으면 빈 값으로 채운다 */
export function storeFromRow(r: DbRow): StoreInfo {
  const i = (r.info && typeof r.info === 'object' && !Array.isArray(r.info) ? r.info : {}) as DbRow;
  return {
    name: str(r.name), intro: str(r.intro), zone: str(i.zone), floor: str(i.floor), ho: str(i.ho),
    open: str(i.open), close: str(i.close), days: strs(i.days), closedEtc: str(i.closedEtc), tel: str(i.tel),
    items: strs(i.items), ways: strs(i.ways),
  };
}

/** StoreInfo → DB 줄. 이름·소개는 제 칸으로, 나머지는 info 한 덩어리로 */
export function storeToRow(s: StoreInfo): DbRow {
  const { name, intro, ...info } = s;
  return { name, intro, info };
}

// ───────── 견적 요청 ─────────

/** 비어 있는(null) 칸은 빼서 undefined가 되게 한다 */
const orUndef = <T>(v: T | null | undefined): T | undefined => (v === null ? undefined : v);
/** DB가 돌려주는 시각('...+00:00')을 코드가 쓰는 ISO('...Z')로 맞춘다 */
const iso = (v: unknown): string => new Date(v as string).toISOString();

/** QuoteRequest → DB 줄. 빈 칸은 null로 보낸다(updateQuote가 줄 전체를 덮어쓰므로 비워져야 한다). */
export function quoteToRow(q: QuoteRequest): DbRow {
  return {
    id: q.id, user_id: q.userId, store_id: q.storeId, product_id: q.productId, session_id: q.sessionId,
    customer_name: q.customerName, product_name: q.productName, item_text: q.itemText, inputs: q.inputs,
    need_ma: q.needMa, buy_ma: q.buyMa, price_per_ma: q.pricePerMa, amount: q.amount,
    below_min: q.belowMin, direct: q.direct, status: q.status,
    merchant_response: q.merchant ?? null, final: q.final ?? null, order_id: q.orderId ?? null,
    requested_at: q.requestedAt,
  };
}

export function quoteFromRow(r: DbRow): QuoteRequest {
  const q: QuoteRequest = {
    id: r.id as string, productId: r.product_id as string, productName: r.product_name as string,
    customerName: r.customer_name as string, userId: r.user_id as string, storeId: r.store_id as string,
    sessionId: r.session_id as string, itemText: r.item_text as string, inputs: r.inputs as QuoteRequest['inputs'],
    needMa: Number(r.need_ma), buyMa: Number(r.buy_ma), pricePerMa: Number(r.price_per_ma), amount: Number(r.amount),
    belowMin: r.below_min as boolean, direct: r.direct as boolean,
    status: r.status as Status, requestedAt: iso(r.requested_at),
  };
  const orderId = orUndef(r.order_id as string | null);
  const merchant = orUndef(r.merchant_response as QuoteRequest['merchant'] | null);
  const final = orUndef(r.final as QuoteRequest['final'] | null);
  if (orderId !== undefined) q.orderId = orderId;
  if (merchant !== undefined) q.merchant = merchant;
  if (final !== undefined) q.final = final;
  return q;
}

// ───────── 대화 세션 ─────────

type SessionState = Pick<Session, 'selectedProductIds' | 'askedOnce' | 'excluded'>
  & Partial<Pick<Session, 'itemText' | 'conditions' | 'pendingInputs' | 'confirmedInputs'>>;

/** 찾고 정렬하는 칸(id, user_id, title, quote_request_id, updated_at)은 따로, 나머지는 state JSON에 둔다 */
export function sessionToRow(s: Session): DbRow {
  const state: SessionState = { selectedProductIds: s.selectedProductIds, askedOnce: s.askedOnce, excluded: s.excluded };
  if (s.itemText !== undefined) state.itemText = s.itemText;
  if (s.conditions !== undefined) state.conditions = s.conditions;
  if (s.pendingInputs !== undefined) state.pendingInputs = s.pendingInputs;
  if (s.confirmedInputs !== undefined) state.confirmedInputs = s.confirmedInputs;
  return {
    id: s.id, user_id: s.userId, title: s.title, quote_request_id: s.quoteRequestId ?? null,
    updated_at: s.updatedAt, state, messages: s.messages,
  };
}

export function sessionFromRow(r: DbRow): Session {
  const st = (r.state ?? {}) as Partial<SessionState>;
  const s: Session = {
    id: r.id as string, userId: r.user_id as string, title: r.title as string, updatedAt: iso(r.updated_at),
    selectedProductIds: st.selectedProductIds ?? [], askedOnce: st.askedOnce ?? false, excluded: st.excluded ?? {},
    messages: (r.messages ?? []) as Session['messages'],
  };
  const quoteRequestId = orUndef(r.quote_request_id as string | null);
  if (quoteRequestId !== undefined) s.quoteRequestId = quoteRequestId;
  for (const k of ['itemText', 'conditions', 'pendingInputs', 'confirmedInputs'] as const) {
    const v = orUndef(st[k] as unknown);
    if (v !== undefined) (s as unknown as Record<string, unknown>)[k] = v;
  }
  return s;
}

// ───────── 주문·결제 ─────────

/**
 * Order → { orders 줄, order_items 줄들 }. 빈 칸(quoteRequestId, readyIn)은 null로 보낸다.
 * 줄 순서(장바구니 순서)는 배열 자리로 line_no(0부터)에 저장한다(db/005_cart_orders.sql). 코드의 OrderItem에는 칸이 없다.
 */
export function orderToRows(o: Order): { order: DbRow; items: DbRow[] } {
  return {
    order: {
      id: o.id, user_id: o.userId, source: o.source, quote_request_id: o.quoteRequestId ?? null,
      total_amount: o.totalAmount, status: o.status, created_at: o.createdAt,
    },
    items: o.items.map((it, i) => ({
      id: it.id, order_id: it.orderId, product_id: it.productId, store_id: it.storeId, product_name: it.productName,
      qty_ma: it.qtyMa, price_per_ma: it.pricePerMa, amount: it.amount, prep_status: it.prepStatus, ready_in: it.readyIn ?? null,
      line_no: i,
    })),
  };
}

export function orderItemFromRow(r: DbRow): OrderItem {
  const it: OrderItem = {
    id: r.id as string, orderId: r.order_id as string, productId: r.product_id as string, storeId: r.store_id as string,
    productName: r.product_name as string, qtyMa: Number(r.qty_ma), pricePerMa: Number(r.price_per_ma), amount: Number(r.amount),
    prepStatus: r.prep_status as PrepStatus,
  };
  const readyIn = orUndef(r.ready_in as string | null);
  if (readyIn !== undefined) it.readyIn = readyIn;
  return it;
}

/**
 * orders 줄에 order_items 배열을 붙여 읽은 것(select('*, order_items(*)')) → Order.
 * 줄은 line_no 순(넣은 순서), 같으면 번호(id) 순으로 돌려준다. line_no가 없는 옛 줄은 0으로 본다.
 */
export function orderFromRow(r: DbRow): Order {
  const lineNo = (x: DbRow): number => Number(x.line_no ?? 0);
  const items = [...((r.order_items ?? []) as DbRow[])]
    .sort((a, b) => lineNo(a) - lineNo(b) || (a.id === b.id ? 0 : (a.id as string) < (b.id as string) ? -1 : 1))
    .map(orderItemFromRow);
  const o: Order = {
    id: r.id as string, userId: r.user_id as string, source: r.source as Order['source'],
    totalAmount: Number(r.total_amount), status: r.status as Order['status'], createdAt: iso(r.created_at), items,
  };
  const quoteRequestId = orUndef(r.quote_request_id as string | null);
  if (quoteRequestId !== undefined) o.quoteRequestId = quoteRequestId;
  return o;
}

export function paymentToRow(p: Payment): DbRow {
  return {
    order_id: p.orderId, payment_key: p.paymentKey, amount: p.amount, refunded_amount: p.refundedAmount,
    status: p.status, method: p.method, approved_at: p.approvedAt, raw: p.raw ?? null,
  };
}

export function paymentFromRow(r: DbRow): Payment {
  return {
    orderId: r.order_id as string, paymentKey: r.payment_key as string, amount: Number(r.amount),
    refundedAmount: Number(r.refunded_amount), status: r.status as Payment['status'], method: r.method as string,
    approvedAt: iso(r.approved_at), raw: r.raw ?? null,
  };
}

const UNIQUE_VIOLATION = '23505';
/** db/002_quote.sql에서 이름을 붙인 "대화 하나에 견적 하나" 제약 */
const QUOTE_SESSION_UNIQUE = 'quote_requests_session_id_key';
/** db/003_orders.sql에서 이름을 붙인 "주문 하나에 결제 하나" 제약. 다른 unique(payment_key)와 가르는 데 쓴다 */
const PAYMENT_ORDER_UNIQUE = 'payments_order_id_key';
/** db/005에서 이름을 붙인 "손님마다 결제 대기 장바구니 주문 하나" 부분 유일 인덱스 */
const PENDING_CART_UNIQUE = 'orders_one_pending_cart';
/** PostgREST 필터 글자(쉼표, 점, 괄호 등)가 섞이면 or() 필터가 깨지므로 견적 번호 모양만 받는다 */
const SAFE_QUOTE_ID = /^[A-Za-z0-9_-]+$/;

function fail(what: string, e: { message: string }): never {
  throw new Error(`${what}: ${e.message}`);
}

export function supabaseRepo(sb: SupabaseClient): Repo {
  /** 가장 큰 P### 번호 다음 id. 번호 자릿수가 달라도 숫자로 비교한다. */
  const nextId = async (): Promise<string> => {
    const { data, error } = await sb.from('products').select('id');
    if (error) fail('상품 번호 읽기 실패', error);
    let max = 0;
    for (const r of (data ?? []) as { id: string }[]) {
      const n = /^P(\d+)$/.exec(r.id);
      if (n) max = Math.max(max, Number(n[1]));
    }
    return 'P' + String(max + 1).padStart(3, '0');
  };

  const getOrder = async (id: string): Promise<Order | undefined> => {
    const { data, error } = await sb.from('orders').select('*, order_items(*)').eq('id', id)
      .order('line_no', { referencedTable: 'order_items' }).order('id', { referencedTable: 'order_items' }).maybeSingle();
    if (error) fail('주문 읽기 실패', error);
    return data ? orderFromRow(data as DbRow) : undefined;
  };

  return {
    async getStore(id) {
      const { data, error } = await sb.from('stores').select('*').eq('id', id).maybeSingle();
      if (error) fail('가게 정보 읽기 실패', error);
      return data ? storeFromRow(data as DbRow) : undefined;
    },
    async saveStore(id, info) {
      const { data, error } = await sb.from('stores').update(storeToRow(info)).eq('id', id).select('*').maybeSingle();
      // PGRST204: 그런 칸이 없다, 42703: Postgres의 같은 뜻
      if (error && (error.code === 'PGRST204' || error.code === '42703')) throw new StoreInfoNotReady();
      if (error) fail('가게 정보 저장 실패', error);
      return data ? storeFromRow(data as DbRow) : undefined;
    },
    async listProducts(o = {}) {
      let q = sb.from('products').select('*');
      if (!o.includeHidden) q = q.eq('status', 'visible');
      if (o.storeId) q = q.eq('store_id', o.storeId);
      const { data, error } = await q.order('id');
      if (error) fail('상품 목록 읽기 실패', error);
      return ((data ?? []) as DbRow[]).map(fromRow);
    },
    async getProduct(id) {
      const { data, error } = await sb.from('products').select('*').eq('id', id).maybeSingle();
      if (error) fail('상품 읽기 실패', error);
      return data ? fromRow(data as DbRow) : undefined;
    },
    async insertProduct(p) {
      let last: { code?: string; message: string } | undefined;
      for (let i = 0; i < 3; i++) {
        const row: DbRow = { ...toRow(p), id: await nextId() };
        delete row.created_at;
        const { data, error } = await sb.from('products').insert(row).select('*').single();
        if (!error) return fromRow(data as DbRow);
        if (error.code !== UNIQUE_VIOLATION) fail('상품 등록 실패', error);
        last = error; // 동시에 같은 번호를 잡았다. 다시 읽어서 다음 번호로
      }
      return fail('상품 등록 실패(번호 충돌이 계속돼요)', last!);
    },
    async updateProduct(id, storeId, patch) {
      const row = toRow(patch);
      delete row.id; delete row.store_id; delete row.created_at;
      if (Object.keys(row).length === 0) {
        const { data, error } = await sb.from('products').select('*').eq('id', id).eq('store_id', storeId).maybeSingle();
        if (error) fail('상품 읽기 실패', error);
        return data ? fromRow(data as DbRow) : undefined;
      }
      const { data, error } = await sb.from('products').update(row).eq('id', id).eq('store_id', storeId).select('*').maybeSingle();
      if (error) fail('상품 수정 실패', error);
      return data ? fromRow(data as DbRow) : undefined;
    },
    async thumbUploadUrl(path) {
      const { data, error } = await sb.storage.from('thumbs').createSignedUploadUrl(path);
      if (error) fail('썸네일 올리기 주소 만들기 실패', error);
      return { uploadUrl: data!.signedUrl, token: data!.token };
    },
    async videoUploadUrl(path) {
      const { data, error } = await sb.storage.from('videos').createSignedUploadUrl(path);
      if (error) fail('영상 올리기 주소 만들기 실패', error);
      return { uploadUrl: data!.signedUrl, token: data!.token };
    },
    async insertQuote(q) {
      // 같은 id가 이미 있으면(23505) 그대로 던진다. 앱이 새 id로 다시 시도한다.
      // 같은 대화의 견적이 이미 있으면(대화별 유일 제약) DuplicateQuoteForSession. 앱은 다시 시도하지 않는다.
      const { error } = await sb.from('quote_requests').insert(quoteToRow(q));
      if (!error) return;
      if (error.code === UNIQUE_VIOLATION) {
        const e = error as { message: string; details?: string };
        const text = `${e.message} ${e.details ?? ''}`;
        if (text.includes(QUOTE_SESSION_UNIQUE)) throw new DuplicateQuoteForSession(q.sessionId);
        if (!text.includes('quote_requests_pkey')) {
          // 제약 이름을 알 수 없으면 이 대화로 낸 다른 견적이 있는지 한 번 읽어 본다
          const { data, error: re } = await sb.from('quote_requests').select('id').eq('session_id', q.sessionId).neq('id', q.id);
          if (re) fail('견적 요청 읽기 실패', re);
          if ((data ?? []).length > 0) throw new DuplicateQuoteForSession(q.sessionId);
        }
      }
      fail('견적 요청 저장 실패', error);
    },
    async getQuote(id) {
      const { data, error } = await sb.from('quote_requests').select('*').eq('id', id).maybeSingle();
      if (error) fail('견적 요청 읽기 실패', error);
      return data ? quoteFromRow(data as DbRow) : undefined;
    },
    async listQuotes(f) {
      let q = sb.from('quote_requests').select('*');
      if (f.userId !== undefined) q = q.eq('user_id', f.userId);
      if (f.storeId !== undefined) q = q.eq('store_id', f.storeId);
      const { data, error } = await q.order('requested_at', { ascending: false }).order('id', { ascending: false });
      if (error) fail('견적 요청 목록 읽기 실패', error);
      return ((data ?? []) as DbRow[]).map(quoteFromRow);
    },
    async updateQuote(id, expect, next) {
      if (next.id !== id) throw new Error('next.id가 id와 달라요');
      const { data, error } = await sb.from('quote_requests').update(quoteToRow(next)).eq('id', id).eq('status', expect).select('id');
      if (error) fail('견적 요청 수정 실패', error);
      return (data ?? []).length === 1;
    },
    async getSession(id) {
      const { data, error } = await sb.from('chat_sessions').select('*').eq('id', id).maybeSingle();
      if (error) fail('대화 읽기 실패', error);
      return data ? sessionFromRow(data as DbRow) : undefined;
    },
    async saveSession(s) {
      if (s.quoteRequestId !== undefined && !SAFE_QUOTE_ID.test(s.quoteRequestId)) throw new Error('견적 번호 모양이 아니에요: ' + s.quoteRequestId);
      const { id: _id, user_id: _user, ...fields } = sessionToRow(s);
      // 내 줄만 고친다(주인은 바뀌지 않는다). blind upsert는 쓰지 않는다.
      // 견적을 요청한 줄(quote_request_id가 있는 줄)은 같은 번호일 때만 고친다. 낡은 사본이 번호를 지우지 못하게.
      const update = async (): Promise<boolean> => {
        let q = sb.from('chat_sessions').update(fields).eq('id', s.id).eq('user_id', s.userId);
        q = s.quoteRequestId !== undefined
          ? q.or(`quote_request_id.is.null,quote_request_id.eq.${s.quoteRequestId}`)
          : q.is('quote_request_id', null);
        const { data, error } = await q.select('id');
        if (error) fail('대화 저장 실패', error);
        return (data ?? []).length > 0;
      };
      if (await update()) return;
      const { error } = await sb.from('chat_sessions').insert(sessionToRow(s));
      if (!error) return;
      if (error.code !== UNIQUE_VIOLATION) fail('대화 저장 실패', error);
      // 같은 회원이 동시에 처음 저장해 겹쳤을 수 있다. 한 번 더 고쳐 본다.
      if (await update()) return;
      // 그래도 안 되면 줄을 한 번 읽어 까닭을 가린다: 다른 회원의 id이거나, 견적 번호가 이미 다르게 들어 있다.
      const { data, error: re } = await sb.from('chat_sessions').select('user_id,quote_request_id').eq('id', s.id).maybeSingle();
      if (re) fail('대화 읽기 실패', re);
      const row = data as { user_id: string; quote_request_id: string | null } | null;
      if (row && row.user_id === s.userId) throw new SessionConflict(s.id);
      throw new Error('다른 회원의 대화는 덮어쓸 수 없어요: ' + s.id);
    },
    async listSessions(userId) {
      const { data, error } = await sb.from('chat_sessions').select('id,title,updated_at,quote_request_id')
        .eq('user_id', userId).neq('title', '')
        .order('updated_at', { ascending: false }).order('id', { ascending: false });
      if (error) fail('대화 목록 읽기 실패', error);
      return ((data ?? []) as DbRow[]).map(r => ({
        id: r.id as string, title: r.title as string, updatedAt: iso(r.updated_at),
        ...(r.quote_request_id ? { quoteRequestId: r.quote_request_id as string } : {}),
      }));
    },
    async logSearch(rows, at) {
      if (rows.length === 0) return;
      const when = at.toISOString();
      const { error } = await sb.from('search_logs').insert(rows.map(r => ({ word: r.word, kind: r.kind, searched_at: when })));
      if (error) fail('검색 기록 저장 실패', error);
    },

    // ───────── 주문·결제 (db/003_orders.sql) ─────────
    async insertOrder(o) {
      // 주문과 줄을 함수 하나(한 거래)로 넣는다. 줄이 실패하면 주문도 들어가지 않는다.
      const { order, items } = orderToRows(o);
      const { error } = await sb.rpc('insert_order', { p_order: order, p_items: items });
      if (!error) return;
      if (error.code === UNIQUE_VIOLATION) {
        const e = error as { message: string; details?: string };
        if (`${e.message} ${e.details ?? ''}`.includes(PENDING_CART_UNIQUE)) throw new PendingCartOrderExists(o.userId);
      }
      fail('주문 저장 실패', error);
    },
    getOrder,
    async getOrderByItem(itemId) {
      const { data, error } = await sb.from('order_items').select('order_id').eq('id', itemId).maybeSingle();
      if (error) fail('주문 줄 읽기 실패', error);
      if (!data) return undefined;
      return getOrder((data as { order_id: string }).order_id);
    },
    async listOrders(f) {
      // storeId면 줄을 안쪽 결합(!inner)으로 걸러서, 그 가게 줄이 있는 주문만 오고 줄도 그 가게 것만 담긴다.
      let q = sb.from('orders').select(f.storeId !== undefined ? '*, order_items!inner(*)' : '*, order_items(*)');
      if (f.userId !== undefined) q = q.eq('user_id', f.userId);
      if (f.storeId !== undefined) q = q.eq('order_items.store_id', f.storeId);
      const { data, error } = await q.order('created_at', { ascending: false }).order('id', { ascending: false })
        .order('line_no', { referencedTable: 'order_items' }).order('id', { referencedTable: 'order_items' });
      if (error) fail('주문 목록 읽기 실패', error);
      return ((data ?? []) as DbRow[]).map(r => {
        const o = orderFromRow(r);
        if (f.storeId !== undefined) o.items = o.items.filter(i => i.storeId === f.storeId); // 받은 값도 한 번 더 거른다
        return o;
      });
    },
    async updateOrderStatus(id, expect, next) {
      const { data, error } = await sb.from('orders').update({ status: next }).eq('id', id).eq('status', expect).select('id');
      if (error) fail('주문 상태 수정 실패', error);
      return (data ?? []).length === 1;
    },
    async updateOrderItems(orderId, expect, next) {
      const { error } = await sb.from('order_items').update({ prep_status: next }).eq('order_id', orderId).eq('prep_status', expect);
      if (error) fail('주문 줄 상태 수정 실패', error);
    },
    async updateOrderItem(itemId, expect, next) {
      const { data, error } = await sb.from('order_items').update({ prep_status: next }).eq('id', itemId).eq('prep_status', expect).select('id');
      if (error) fail('주문 줄 상태 수정 실패', error);
      return (data ?? []).length === 1;
    },
    async insertPayment(p) {
      const { error } = await sb.from('payments').insert(paymentToRow(p));
      if (!error) return true;
      if (error.code === UNIQUE_VIOLATION) {
        const e = error as { message: string; details?: string };
        // 같은 주문의 두 번째 결제만 false. 다른 주문에 이미 있는 payment_key 같은 것은 오류로 던진다.
        if (`${e.message} ${e.details ?? ''}`.includes(PAYMENT_ORDER_UNIQUE)) return false;
      }
      return fail('결제 저장 실패', error);
    },
    async getPayment(orderId) {
      const { data, error } = await sb.from('payments').select('*').eq('order_id', orderId).maybeSingle();
      if (error) fail('결제 읽기 실패', error);
      return data ? paymentFromRow(data as DbRow) : undefined;
    },
    async addRefund(orderId, amount) {
      if (!Number.isInteger(amount) || amount <= 0) throw new Error('환불 금액은 양의 정수여야 해요');
      // 한도 검사와 더하기는 SQL 함수 한 문장에서 한다(읽고 쓰는 틈이 없다)
      const { error } = await sb.rpc('add_refund', { p_order_id: orderId, p_amount: amount });
      if (error) fail('환불 기록 실패', error);
    },

    // ───────── 장바구니·찜 (db/004_cart.sql) ─────────
    async listCart(userId) {
      // 담은 시각이 같으면 상품 번호로 가른다(순서가 매번 같게)
      const { data, error } = await sb.from('cart_items').select('product_id,qty_ma').eq('user_id', userId)
        .order('added_at', { ascending: true }).order('product_id', { ascending: true });
      if (error) fail('장바구니 읽기 실패', error);
      return ((data ?? []) as DbRow[]).map(r => ({ productId: r.product_id as string, qtyMa: Number(r.qty_ma) }));
    },
    async setCartItem(userId, productId, qtyMa) {
      // 보내는 칸이 user_id, product_id, qty_ma뿐이라 새 줄은 added_at이 기본값(now())이고,
      // 이미 있는 줄은 qty_ma만 바뀐다(added_at을 보내지 않으므로 덮어쓰지 않는다)
      const { error } = await sb.from('cart_items')
        .upsert({ user_id: userId, product_id: productId, qty_ma: qtyMa }, { onConflict: 'user_id,product_id' });
      if (error) fail('장바구니 저장 실패', error);
    },
    async removeCartItem(userId, productId) {
      const { error } = await sb.from('cart_items').delete().eq('user_id', userId).eq('product_id', productId);
      if (error) fail('장바구니 빼기 실패', error);
    },
    async clearCart(userId) {
      const { error } = await sb.from('cart_items').delete().eq('user_id', userId);
      if (error) fail('장바구니 비우기 실패', error);
    },
    async listLikes(userId) {
      const { data, error } = await sb.from('likes').select('product_id').eq('user_id', userId)
        .order('created_at', { ascending: false }).order('product_id', { ascending: false });
      if (error) fail('찜 읽기 실패', error);
      return ((data ?? []) as DbRow[]).map(r => r.product_id as string);
    },
    async setLike(userId, productId, on) {
      if (on) {
        // 이미 있으면 아무것도 하지 않는다(on conflict do nothing): created_at이 그대로다
        const { error } = await sb.from('likes')
          .upsert({ user_id: userId, product_id: productId }, { onConflict: 'user_id,product_id', ignoreDuplicates: true });
        if (error) fail('찜 저장 실패', error);
      } else {
        const { error } = await sb.from('likes').delete().eq('user_id', userId).eq('product_id', productId);
        if (error) fail('찜 풀기 실패', error);
      }
    },
  };
}
