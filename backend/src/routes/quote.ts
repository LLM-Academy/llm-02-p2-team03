import { z } from 'zod';
import { route, needCustomer, needMerchant, parse, HttpError, READ_ONLY, type App, type Deps } from '../http/app.ts';
import { DuplicateQuoteForSession } from '../repo/repo.ts';
import type { Inputs, User } from '../types.ts';
import { buildQuoteView } from '../calc/view.ts';
import { createProductStore, MAX_RECOMMEND, type ProductStore } from '../catalog/products.ts';
import { newSession, type ChatMessage, type Session } from '../agent/session.ts';
import { quoteItems, recommend, supportedItems, type Card, type ToolContext } from '../agent/tools.ts';
import { CONFIRM_MARK, cleanReply, explainCounter, runTurn, type TurnResult } from '../agent/run.ts';
import { counterDiff, customerDecide, merchantRespond, newRequest, type QuoteRequest, type Status } from '../quote/transitions.ts';
import { randomId } from '../ids.ts';
import { newItemId, newOrderId, orderFromQuote } from '../shop/rules.ts';

const sessionId = z.uuid();
const productId = z.string().min(1).max(20);
/** 1부터 max까지의 정수. 벗어나면 손님이 읽을 안내가 나간다. 화면(웹사이트/quote/customer.js LIMIT)도 같은 값으로 먼저 막는다 */
const upTo = (label: string, max: number, unit: string) => {
  const text = `${label} 1부터 ${max.toLocaleString('en-US')}${unit}까지의 정수로 넣어 주세요.`;
  return z.number(text).int(text).min(1, text).max(max, text);
};
const lengthCm = (label: string) => upTo(label, 1000, 'cm');
const count = upTo('개수는', 100, '개');
const item = z.string().trim().min(1).max(40);
const inputsSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('clothes'), item, size: upTo('사이즈는', 1000, ''), count }),
  z.object({ type: z.literal('flat'), item, widthCm: lengthCm('완성 가로는'), heightCm: lengthCm('완성 세로는'), count }),
  z.object({ type: z.literal('curtain'), item, windowWidthCm: lengthCm('창 가로는'), windowHeightCm: lengthCm('창 세로는'), pleat: z.enum(['보통', '풍성']) }),
  z.object({ type: z.literal('direct'), item, needCm: upTo('필요한 양은', 10000, 'cm') }),
]);
const bodies = {
  chat: z.object({ sessionId, text: z.string().trim().min(1).max(2000) }),
  select: z.object({ sessionId, productIds: z.array(productId).min(1).max(MAX_RECOMMEND) }),
  back: z.object({ sessionId, productId, reason: z.enum(['below_min', 'rejected']), quoteId: z.string().max(20).optional() }),
  confirm: z.object({ sessionId, inputs: inputsSchema.optional() }),
  product: z.object({ sessionId, productId }),
  // 손님이 본 카드의 양과 금액. 서버가 지금 계산한 것과 다르면 요청을 받지 않는다 (예전 화면은 안 보낼 수 있다)
  request: z.object({ sessionId, productId, buyMa: z.number().positive().optional(), amount: z.number().int().nonnegative().optional() }),
  decision: z.object({ decision: z.enum(['accept', 'cancel']) }),
};

const SESSION_NOT_FOUND = '대화를 찾지 못했어요';
const QUOTE_NOT_FOUND = '견적 요청을 찾지 못했어요';
const ALREADY = '이미 처리된 요청이에요';
export const QUOTE_CHANGED = '그 사이 사야 하는 양이나 금액이 바뀌었어요. 새 견적을 확인해 주세요';
const TITLE_LENGTH = 20;

const ID_RETRIES = 3;

/** 'Q' + 헷갈리는 글자(I, O, 0, 1)를 뺀 대문자·숫자 6자 */
export const newQuoteId = (): string => randomId('Q', 6);

/**
 * 상인에게는 손님 이름만 보인다. 회원 번호와 대화 번호는 뺀다.
 * 재제안 중이면 그 금액(counterAmount)을 서버가 계산해 준다. 화면이 곱하지 않게 한다(손님이 보는 금액과 같다)
 */
function forMerchant(q: QuoteRequest): Omit<QuoteRequest, 'userId' | 'sessionId'> & { counterAmount?: number } {
  const { userId: _u, sessionId: _s, ...rest } = q;
  return withCounter(rest, q);
}
/** 재제안 중이면 새 금액을 붙인다. 손님 화면도 이 숫자를 쓴다(AI 설명 글에 숫자가 빠져도 얼마인지 보인다) */
function withCounter<T extends object>(out: T, q: QuoteRequest): T & { counterAmount?: number } {
  return q.status === 'countered' ? { ...out, counterAmount: counterDiff(q).newAmount } : out;
}

/** 화면용 대화 기록: 글만 남기고 도구 블록만 있던 메시지는 뺀다 */
export function messagesForView(messages: ChatMessage[]): { role: ChatMessage['role']; text: string }[] {
  return messages
    .map(m => ({
      role: m.role,
      text: typeof m.content === 'string'
        ? m.content
        : m.content.flatMap(b => (b.type === 'text' ? [b.text] : [])).join('\n').trim(),
    }))
    .map(m => (m.role === 'assistant' ? { ...m, text: cleanReply(m.text) } : m))
    .filter(m => m.text !== '');
}

export function createQuoteApp(deps: Deps): App {
  const { repo, rules } = deps;

  // 상품은 요청마다 새로 읽는다. 품절과 사진 없는 원단(초기 시험용 P001~P018)은 추천·선택·견적에서 모두 빠진다 (사진: 2026-12-16 사용자 요청)
  // P022 '빨간색 떡볶이'는 시험 삼아 등록한 상품이라 뺀다 (2026-12-16 사용자 요청)
  const productStore = async (): Promise<ProductStore> =>
    createProductStore((await repo.listProducts()).filter(p => p.inStock && p.thumbPath && p.id !== 'P022'));


  /** 남의 세션은 없는 것과 같다(404) */
  const loadSession = async (id: string, user: User): Promise<Session | undefined> => {
    const s = await repo.getSession(id);
    if (s && s.userId !== user.id) throw new HttpError(404, SESSION_NOT_FOUND);
    return s;
  };
  /** 없으면 새로 만든다 (chat·select·confirm) */
  const openSession = async (id: string, user: User): Promise<Session> =>
    (await loadSession(id, user)) ?? newSession(id, user.id, deps.now());
  const writable = (s: Session | undefined): void => {
    if (s?.quoteRequestId) throw new HttpError(409, READ_ONLY);
  };

  /**
   * 요청이 성공했을 때만 부른다. hadItemText는 이 요청 전에 itemText가 있었는지다.
   * 제목: itemText가 처음 생기면 그것으로 고정. 그 전에는 첫 손님 메시지의 앞 20자.
   */
  const save = async (s: Session, hadItemText: boolean, firstText?: string): Promise<void> => {
    if (!hadItemText && s.itemText) s.title = s.itemText;
    else if (!s.itemText && s.title === '' && firstText) s.title = [...firstText.trim()].slice(0, TITLE_LENGTH).join('');
    s.updatedAt = deps.now().toISOString();
    await repo.saveSession(s);
  };

  const turn = (session: Session, userText: string, products: ProductStore) =>
    runTurn({ client: deps.llm, session, userText, products, rules });
  const reply = ({ searches: _s, ...rest }: TurnResult) => rest;

  /** 코드로만 견적 카드를 만든다. 계산할 수 없으면 안내 카드를 돌려준다. */
  const quoteCard = (inputs: Inputs, ids: string[], products: ProductStore): Extract<Card, { type: 'quote' | 'unsupported' }> => {
    const r = quoteItems(inputs, ids, products, rules);
    if (!r.ok) {
      if (r.isError) throw new HttpError(400, r.message);
      return { type: 'unsupported', message: r.message, supported: supportedItems(rules) };
    }
    return { type: 'quote', view: buildQuoteView(r.items), steps: r.steps, source: r.source, ...(r.skipped.length ? { skipped: r.skipped } : {}) };
  };

  /** 요청한 손님이나 그 가게 상인만 본다. 아니면 없는 것과 같다(404) */
  const visibleQuote = async (id: string, user: User): Promise<QuoteRequest> => {
    const q = await repo.getQuote(id);
    if (!q) throw new HttpError(404, QUOTE_NOT_FOUND);
    if (q.userId === user.id) return q;
    if (user.role === 'merchant' && user.storeId && user.storeId === q.storeId) return q;
    throw new HttpError(404, QUOTE_NOT_FOUND);
  };
  const view = (q: QuoteRequest, user: User) => (q.userId === user.id ? withCounter(q, q) : forMerchant(q));

  /** 번호가 겹치면 새 번호로 다시 넣는다. 다른 이유의 실패는 그대로 던진다 */
  const insertWithNewId = async (make: (id: string) => QuoteRequest): Promise<QuoteRequest> => {
    for (let attempt = 0; ; attempt++) {
      const q = make(newQuoteId());
      try {
        await repo.insertQuote(q);
        return q;
      } catch (e) {
        if (e instanceof DuplicateQuoteForSession) throw e;                              // 409. 새 번호로도 안 된다
        const existing = await repo.getQuote(q.id).catch(() => undefined);
        if (!existing) throw e;                                                        // 겹친 것이 아니다
        if (existing.sessionId === q.sessionId && existing.userId === q.userId) return q; // 실은 들어갔다
        if (attempt >= ID_RETRIES) throw e;
      }
    }
  };

  /**
   * 견적이 결제 대기(next)가 되는 곳(상인 수락, 손님의 재제안 수락)에서 부른다.
   * 결제 대기 주문을 먼저 넣고, 그 주문 번호를 넣은 견적으로 조건부 갱신한다.
   * 갱신이 false(다른 요청이 먼저 바꿨다)거나 던지면 방금 만든 주문을 취소한다. 결제 승인은 견적이 가리키는 주문만 받으므로
   * 취소마저 실패해 남은 주문도 결제되지 않는다.
   */
  const toAwaitingPayment = async (expect: Status, next: QuoteRequest): Promise<QuoteRequest> => {
    const order = orderFromQuote(next, { order: newOrderId(), item: newItemId() }, deps.now());
    await repo.insertOrder(order);
    const withOrder: QuoteRequest = { ...next, orderId: order.id };
    const drop = () => repo.updateOrderStatus(order.id, 'pending_payment', 'cancelled')
      .catch((e: unknown) => { console.error('[quote] 쓰지 않을 주문을 취소하지 못했어요:', order.id, e instanceof Error ? e.message : e); return false; });
    let updated: boolean;
    try {
      updated = await repo.updateQuote(next.id, expect, withOrder);
    } catch (e) {
      await drop();
      throw e;
    }
    if (!updated) {
      await drop();
      throw new HttpError(409, ALREADY);
    }
    return withOrder;
  };

  return route(deps.auth, {
    'GET /health': () => ({ ok: true, app: 'quote' }),

    'POST /chat': async ({ req, user }) => {
      const b = parse(bodies.chat, req.body);
      const session = await openSession(b.sessionId, user);
      writable(session);
      // 처음 쓸 때 만드는 LLM이면 미리 만들어 본다. 설정이 없으면 503 (확인·설명은 코드로 답할 수 있어 부르지 않는다)
      await deps.llm.ready?.();
      const hadItemText = session.itemText !== undefined;
      const result = await turn(session, b.text, await productStore());
      // 실패한 턴은 저장하지도 기록하지도 않는다. 저장이 막히면(SessionConflict → 409) 기록도 하지 않는다
      if (!result.failed) {
        await save(session, hadItemText, b.text);
        // 검색 기록은 덤이다. 실패해도 대화는 이미 저장됐으니 로그만 남긴다
        if (result.searches.length > 0) {
          await repo.logSearch(result.searches, deps.now())
            .catch((e: unknown) => console.error('[quote] 검색 기록 저장 실패:', e instanceof Error ? e.message : e));
        }
      }
      return reply(result);
    },

    'POST /select': async ({ req, user }) => {
      const b = parse(bodies.select, req.body);
      const session = await openSession(b.sessionId, user);
      writable(session);
      const products = await productStore();
      const missing = b.productIds.filter(id => !products.get(id));
      if (missing.length > 0) throw new HttpError(400, `없는 상품이에요: ${missing.join(', ')}`);
      const hadItemText = session.itemText !== undefined;
      session.selectedProductIds = [...new Set(b.productIds)];
      await save(session, hadItemText);
      return { ok: true, hasConfirmedInputs: session.confirmedInputs !== undefined };
    },

    // 추천으로 돌아가기 (기획 7.6). LLM을 부르지 않는다. 치수는 지우지 않는다.
    'POST /back': async ({ req, user }) => {
      const b = parse(bodies.back, req.body);
      const session = await loadSession(b.sessionId, user);
      writable(session);
      if (!session?.conditions) throw new HttpError(409, '아직 추천받은 원단이 없어요. 만들고 싶은 것을 먼저 말해 주세요.');
      const products = await productStore();
      const product = products.get(b.productId);
      if (!product) throw new HttpError(400, `없는 상품이에요: ${b.productId}`);
      if (b.reason === 'below_min') {
        session.excluded[product.id] = `최소 ${product.minMa}마부터`;
      } else {
        const q = b.quoteId ? await repo.getQuote(b.quoteId) : undefined;
        if (!q || q.userId !== user.id || q.productId !== product.id || q.merchant?.kind !== 'reject') throw new HttpError(400, '불가로 답한 견적 요청이 아니에요');
        session.excluded[product.id] = q.merchant.reason;
      }
      session.selectedProductIds = [];
      const ctx: ToolContext = { session, products, rules, cards: [], searches: [] };
      recommend(ctx, session.conditions);
      await save(session, session.itemText !== undefined);
      return { cards: ctx.cards, hasConfirmedInputs: session.confirmedInputs !== undefined };
    },

    'POST /confirm': async ({ req, user }) => {
      const b = parse(bodies.confirm, req.body);
      const session = await openSession(b.sessionId, user);
      writable(session);
      if (session.selectedProductIds.length === 0) throw new HttpError(400, '원단을 먼저 골라 주세요');
      const inputs = b.inputs ?? session.confirmedInputs;
      if (!inputs) throw new HttpError(400, '크기를 먼저 알려 주세요');
      const hadItemText = session.itemText !== undefined;
      session.confirmedInputs = inputs;
      session.itemText = inputs.item;
      const ids = session.selectedProductIds;
      const products = await productStore();
      const result = await turn(session, `${CONFIRM_MARK} 고른 원단: ${ids.join(', ')}`, products);
      // 숫자는 어차피 코드가 만든다. LLM이 실패했거나 견적 도구를 부르지 않았으면 코드가 카드를 직접 만든다.
      let out: unknown = reply(result);
      if (!result.cards.some(c => c.type === 'quote' || c.type === 'unsupported')) {
        const card = quoteCard(inputs, ids, products);
        out = { text: card.type === 'quote' ? '필요한 양과 예상 금액이에요.' : card.message, cards: [card] };
      }
      await save(session, hadItemText);
      return out;
    },

    'POST /quote-detail': async ({ req, user }) => {
      const b = parse(bodies.product, req.body);
      const session = await loadSession(b.sessionId, user);
      if (!session?.confirmedInputs) throw new HttpError(409, '크기를 확인한 뒤에 볼 수 있어요');
      if (!session.selectedProductIds.includes(b.productId)) throw new HttpError(400, '고른 원단이 아니에요');
      return quoteCard(session.confirmedInputs, [b.productId], await productStore());
    },

    'POST /quotes': async ({ req, user }) => {
      needCustomer(user); // 상인이 요청하면 그 상인의 목록에는 보이지 않고 결제도 할 수 없다
      const b = parse(bodies.request, req.body);
      const session = await loadSession(b.sessionId, user);
      writable(session);
      if (!session?.confirmedInputs) throw new HttpError(409, '크기를 확인한 뒤에 견적을 요청할 수 있어요');
      if (!session.selectedProductIds.includes(b.productId)) throw new HttpError(400, '고른 원단이 아니에요');
      const r = quoteItems(session.confirmedInputs, [b.productId], await productStore(), rules);
      if (!r.ok) throw new HttpError(400, r.message);
      const { product, quote } = r.items[0];
      // 크기를 고친 뒤 예전 카드에서 누르거나, 상인이 값을 바꾼 뒤에 누르면 화면의 숫자와 다르다. 모르는 사이에 다른 양을 요청하지 않게 막는다
      if ((b.buyMa !== undefined && b.buyMa !== quote.buyMa) || (b.amount !== undefined && b.amount !== quote.amount)) throw new HttpError(409, QUOTE_CHANGED);
      const inputs = session.confirmedInputs;
      const now = deps.now();
      // 견적 요청을 먼저 넣고(대화 하나에 하나: 두 번째는 DuplicateQuoteForSession → 409) 세션을 읽기 전용으로 저장한다.
      // 세션 줄은 confirm이 이미 저장했으므로(confirmedInputs가 있다) 견적의 session_id 외래 키가 맞는다.
      // 둘은 한 트랜잭션이 아니다: 세션 저장이 실패하면 500이고 견적은 남는다(대화별 유일 제약 때문에 다시 요청하면 409)
      const q = await insertWithNewId(id => newRequest({
        id, user, sessionId: session.id, product, itemText: session.itemText ?? inputs.item, inputs, quote, now,
      }));
      session.quoteRequestId = q.id;
      await save(session, session.itemText !== undefined);
      return q;
    },

    'GET /quotes': async ({ user }) => {
      if (user.role === 'merchant') {
        needMerchant(user);
        return (await repo.listQuotes({ storeId: user.storeId })).map(forMerchant);
      }
      return repo.listQuotes({ userId: user.id });
    },

    'GET /quotes/:id': async ({ user, params }) => view(await visibleQuote(params.id, user), user),

    'POST /quotes/:id/merchant': async ({ req, user, params }) => {
      needMerchant(user);
      const q = await repo.getQuote(params.id);
      if (!q || q.storeId !== user.storeId) throw new HttpError(404, QUOTE_NOT_FOUND);
      const next = merchantRespond(q, req.body);
      if (next.status === 'awaiting_payment') return forMerchant(await toAwaitingPayment('requested', next));
      if (!(await repo.updateQuote(q.id, 'requested', next))) throw new HttpError(409, ALREADY);
      return forMerchant(next);
    },

    'POST /quotes/:id/customer': async ({ req, user, params }) => {
      const { decision } = parse(bodies.decision, req.body);
      const q = await repo.getQuote(params.id);
      if (!q || q.userId !== user.id) throw new HttpError(404, QUOTE_NOT_FOUND);
      const next = customerDecide(q, decision);
      if (next.status === 'awaiting_payment') return toAwaitingPayment(q.status, next);
      // 취소는 requested에서도 되므로 읽은 상태를 조건으로 쓴다 (수락은 언제나 countered)
      if (!(await repo.updateQuote(q.id, q.status, next))) throw new HttpError(409, ALREADY);
      return next;
    },

    'GET /quotes/:id/explain': async ({ user, params }) => {
      const q = await visibleQuote(params.id, user);
      if (q.status !== 'countered') throw new HttpError(409, '다시 제안을 받은 요청이 아니에요');
      return { text: await explainCounter({ client: deps.llm, request: q }), diff: counterDiff(q) };
    },

    'GET /sessions': async ({ user }) => repo.listSessions(user.id),

    'GET /sessions/:id': async ({ user, params }) => {
      const id = parse(sessionId, params.id);
      const s = await loadSession(id, user);
      if (!s) throw new HttpError(404, SESSION_NOT_FOUND);
      const base = { id: s.id, title: s.title, ...(s.quoteRequestId ? { quoteRequestId: s.quoteRequestId } : {}), messages: messagesForView(s.messages) };
      // 견적을 보낸 대화는 읽기만 하고, 화면이 견적 요청을 따로 읽어 보여 준다
      if (s.quoteRequestId) return base;
      // 대화 기록에는 글만 남아서, 다시 열면 추천·견적 카드가 사라진다. 저장해 둔 조건·고른 원단·크기로 카드를 다시 만든다.
      // (저장하지 않는다. 원단이 그 사이 바뀌었으면 지금 기준으로 보인다)
      const cards: Card[] = [];
      const products = await productStore();
      if (s.conditions) recommend({ session: structuredClone(s), products, rules, cards, searches: [] }, s.conditions);
      const picked = s.selectedProductIds.filter(id => products.get(id));
      if (s.confirmedInputs && picked.length > 0) {
        try { cards.push(quoteCard(s.confirmedInputs, picked, products)); } catch { /* 계산할 수 없으면 추천 카드만 보인다 */ }
      }
      return { ...base, ...(cards.length ? { cards } : {}), ...(picked.length ? { selectedProductIds: picked } : {}) };
    },
  }, { public: ['GET /health'] });
}
