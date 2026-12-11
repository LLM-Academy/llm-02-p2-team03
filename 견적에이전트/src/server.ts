import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { loadProducts, loadRules } from './data.ts';
import type { Inputs } from './types.ts';
import { buildQuoteView } from './calc/view.ts';
import { createProductStore, MAX_RECOMMEND } from './store/products.ts';
import { createQuoteStore, counterDiff, QuoteError } from './store/quotes.ts';
import { newSession, type Session } from './agent/session.ts';
import { quoteItems, recommend, supportedItems, type Card, type ToolContext } from './agent/tools.ts';
import { explainCounter, runTurn, type LlmClient, type TurnResult } from './agent/run.ts';

const MAX_BODY_BYTES = 64 * 1024;

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const sessionId = z.string().min(1).max(64);
const productId = z.string().min(1).max(20);
const lengthCm = z.number().int().min(1).max(1000);
const count = z.number().int().min(1).max(100);
const item = z.string().trim().min(1).max(40);
const inputsSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('clothes'), item, size: lengthCm, count }),
  z.object({ type: z.literal('flat'), item, widthCm: lengthCm, heightCm: lengthCm, count }),
  z.object({ type: z.literal('curtain'), item, windowWidthCm: lengthCm, windowHeightCm: lengthCm, pleat: z.enum(['보통', '풍성']) }),
  z.object({ type: z.literal('direct'), item, needCm: z.number().int().min(1).max(10000) }),
]);
const bodies = {
  chat: z.object({ sessionId, text: z.string().trim().min(1).max(2000) }),
  select: z.object({ sessionId, productIds: z.array(productId).min(1).max(MAX_RECOMMEND) }),
  back: z.object({ sessionId, productId, reason: z.enum(['below_min', 'rejected']), quoteId: z.string().max(20).optional() }),
  confirm: z.object({ sessionId, inputs: inputsSchema.optional() }),
  product: z.object({ sessionId, productId }),
  decision: z.object({ decision: z.enum(['accept', 'cancel']) }),
};

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) throw new HttpError(400, '요청 내용을 다시 확인해 주세요: ' + r.error.issues.map(i => i.path.join('.')).join(', '));
  return r.data;
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new HttpError(400, '요청이 너무 커요');
    chunks.push(chunk as Buffer);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'JSON 형식이 아니에요');
  }
}

export function createApp(deps: { client: LlmClient; now?: () => Date }): Server {
  const products = createProductStore(loadProducts());
  const rules = loadRules();
  const quotes = createQuoteStore(deps.now);
  const sessions = new Map<string, Session>();

  const sessionOf = (id: string): Session => {
    let s = sessions.get(id);
    if (!s) { s = newSession(id); sessions.set(id, s); }
    return s;
  };
  const turn = (session: Session, userText: string) => runTurn({ client: deps.client, session, userText, products, rules });

  /** 코드로만 견적 카드를 만든다. 계산할 수 없으면 안내 카드를 돌려준다. */
  const quoteCard = (inputs: Inputs, ids: string[]): Extract<Card, { type: 'quote' | 'unsupported' }> => {
    const r = quoteItems(inputs, ids, products, rules);
    if (!r.ok) {
      if (r.isError) throw new HttpError(400, r.message);
      return { type: 'unsupported', message: r.message, supported: supportedItems(rules) };
    }
    return { type: 'quote', view: buildQuoteView(r.items), steps: r.steps, source: r.source };
  };

  const routes: Record<string, (body: unknown, id: string) => Promise<unknown> | unknown> = {
    'POST /api/chat': async body => {
      const b = parse(bodies.chat, body);
      return turn(sessionOf(b.sessionId), b.text);
    },

    'POST /api/select': body => {
      const b = parse(bodies.select, body);
      const missing = b.productIds.filter(id => !products.get(id));
      if (missing.length > 0) throw new HttpError(400, `없는 상품이에요: ${missing.join(', ')}`);
      const session = sessionOf(b.sessionId);
      session.selectedProductIds = [...new Set(b.productIds)];
      return { ok: true, hasConfirmedInputs: session.confirmedInputs !== undefined };
    },

    // 추천으로 돌아가기 (기획 7.6). LLM을 부르지 않는다. 치수는 지우지 않는다.
    'POST /api/back': body => {
      const b = parse(bodies.back, body);
      const session = sessions.get(b.sessionId);
      if (!session?.conditions) throw new HttpError(409, '아직 추천받은 원단이 없어요. 만들고 싶은 것을 먼저 말해 주세요.');
      const product = products.get(b.productId);
      if (!product) throw new HttpError(400, `없는 상품이에요: ${b.productId}`);
      if (b.reason === 'below_min') {
        session.excluded[product.id] = `최소 ${product.minMa}마부터`;
      } else {
        const q = b.quoteId ? quotes.get(b.quoteId) : undefined;
        if (!q || q.productId !== product.id || q.merchant?.kind !== 'reject') throw new HttpError(400, '불가로 답한 견적 요청이 아니에요');
        session.excluded[product.id] = q.merchant.reason;
      }
      session.selectedProductIds = [];
      const ctx: ToolContext = { session, products, rules, cards: [] };
      recommend(ctx, session.conditions);
      return { cards: ctx.cards, hasConfirmedInputs: session.confirmedInputs !== undefined };
    },

    'POST /api/confirm': async body => {
      const b = parse(bodies.confirm, body);
      const session = sessionOf(b.sessionId);
      if (session.selectedProductIds.length === 0) throw new HttpError(400, '원단을 먼저 골라 주세요');
      const inputs = b.inputs ?? session.confirmedInputs;
      if (!inputs) throw new HttpError(400, '크기를 먼저 알려 주세요');
      session.confirmedInputs = inputs;
      session.itemText = inputs.item;
      const ids = session.selectedProductIds;
      const result: TurnResult = await turn(session, `[고객 확인 완료] 고른 원단: ${ids.join(', ')}`);
      // 숫자는 어차피 코드가 만든다. LLM이 실패했거나 견적 도구를 부르지 않았으면 코드가 카드를 직접 만든다.
      if (!result.cards.some(c => c.type === 'quote' || c.type === 'unsupported')) {
        const card = quoteCard(inputs, ids);
        return { text: card.type === 'quote' ? '필요한 양과 예상 금액이에요.' : card.message, cards: [card] };
      }
      return result;
    },

    'POST /api/quote-detail': body => {
      const b = parse(bodies.product, body);
      const session = sessions.get(b.sessionId);
      if (!session?.confirmedInputs) throw new HttpError(409, '크기를 확인한 뒤에 볼 수 있어요');
      if (!session.selectedProductIds.includes(b.productId)) throw new HttpError(400, '고른 원단이 아니에요');
      return quoteCard(session.confirmedInputs, [b.productId]);
    },

    'POST /api/quotes': body => {
      const b = parse(bodies.product, body);
      const session = sessions.get(b.sessionId);
      if (!session?.confirmedInputs) throw new HttpError(409, '크기를 확인한 뒤에 견적을 요청할 수 있어요');
      if (!session.selectedProductIds.includes(b.productId)) throw new HttpError(400, '고른 원단이 아니에요');
      const r = quoteItems(session.confirmedInputs, [b.productId], products, rules);
      if (!r.ok) throw new HttpError(400, r.message);
      const { product, quote } = r.items[0];
      return quotes.create({ product, itemText: session.itemText ?? session.confirmedInputs.item, inputs: session.confirmedInputs, quote });
    },

    'GET /api/quotes': () => quotes.list(),
    'GET /api/quotes/:id': (_body, id) => {
      const q = quotes.get(id);
      if (!q) throw new HttpError(404, '없는 견적 요청이에요');
      return q;
    },
    'POST /api/quotes/:id/merchant': (body, id) => quotes.merchantRespond(id, body as never),
    'POST /api/quotes/:id/customer': (body, id) => quotes.customerDecide(id, parse(bodies.decision, body).decision),
    'POST /api/quotes/:id/ready': (_body, id) => quotes.markReady(id),
    'GET /api/quotes/:id/explain': async (_body, id) => {
      const q = quotes.get(id);
      if (!q) throw new HttpError(404, '없는 견적 요청이에요');
      if (q.status !== 'countered') throw new HttpError(409, '다시 제안을 받은 요청이 아니에요');
      return { text: await explainCounter({ client: deps.client, request: q }), diff: counterDiff(q) };
    },
  };

  const pages: Record<string, string> = { '/': 'customer.html', '/merchant': 'merchant.html' };

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    const method = req.method ?? 'GET';

    if (method === 'GET' && pages[path]) {
      const html = await readFile(new URL(`../public/${pages[path]}`, import.meta.url));
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(html);
      return;
    }

    // /api/quotes/Q1/merchant → 'POST /api/quotes/:id/merchant'
    const m = path.match(/^\/api\/quotes\/([^/]+)(\/[a-z]+)?$/);
    const key = m ? `${method} /api/quotes/:id${m[2] ?? ''}` : `${method} ${path}`;
    const route = routes[key];
    if (!route) throw new HttpError(404, '없는 주소예요');
    const body = method === 'POST' ? await readJson(req) : undefined;
    const result = await route(body, m ? decodeURIComponent(m[1]) : '');
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(result));
  }

  return createServer((req, res) => {
    handle(req, res).catch((e: unknown) => {
      let status = 500;
      let message = '서버에서 문제가 생겼어요';
      if (e instanceof HttpError) { status = e.status; message = e.message; }
      else if (e instanceof QuoteError) { status = { not_found: 404, bad_state: 409, invalid: 400 }[e.code]; message = e.message; }
      else console.error('[server]', e);
      if (res.headersSent) { res.end(); return; }
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: message }));
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { createLlmClient } = await import('./agent/client.ts');
  let client: LlmClient;
  try {
    const made = await createLlmClient();
    client = made;
    console.log(`LLM: ${made.provider} (${made.model})`);
  } catch (e) {
    console.error('LLM 자격을 준비하지 못했어요:', e instanceof Error ? e.message : e);
    console.error('Claude는 `ant auth login` 또는 .env의 ANTHROPIC_API_KEY, Gemini는 .env의 LLM_PROVIDER=gemini와 GEMINI_API_KEY가 필요해요.');
    console.error('자격 없이도 화면과 계산은 볼 수 있지만 대화는 실패 문구로 답해요.');
    client = { beta: { messages: { create: async () => { throw e; } } } };
  }
  const port = Number(process.env.PORT) || 4310;
  createApp({ client }).listen(port, '127.0.0.1', () => {
    console.log(`고객 화면: http://localhost:${port}/`);
    console.log(`상인 화면: http://localhost:${port}/merchant`);
  });
}
