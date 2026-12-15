import { z } from 'zod';
import type { Inputs, Product, Rules } from '../types.ts';
import { calcRequirement } from '../calc/requirement.ts';
import { calcQuote, CM_PER_MA, type Quote } from '../calc/quote.ts';
import { buildQuoteView, type QuoteView } from '../calc/view.ts';
import { USES, MATERIALS, MAX_RECOMMEND, sameMaterials, type FabricConditions, type FabricMatch, type ProductStore } from '../catalog/products.ts';
import type { Session } from './session.ts';

export type Card =
  | { type: 'recommend'; conditions: FabricConditions; notice?: string;
      items: { productId: string; name: string; matched: string[]; differs: string[]; note?: string }[] }
  | { type: 'confirm'; inputs: Inputs }
  | { type: 'form'; inputs: Record<string, unknown>; missing: string[] }
  | { type: 'unsupported'; message: string; supported: string[] }
  | { type: 'quote'; view: QuoteView; steps: Record<string, string[]>; source: string; skipped?: SkippedFabric[] };

/** 고른 원단 가운데 계산할 수 없어서 견적에서 뺀 것. message는 이유 */
export interface SkippedFabric { productId: string; name: string; message: string }
export type SearchWord = { word: string; kind: 'material' | 'use' };
export interface ToolContext { session: Session; products: ProductStore; rules: Rules; cards: Card[]; searches: SearchWord[] }
export interface ToolResult { content: string; isError?: boolean }
export interface ToolDef {
  name: 'find_fabrics' | 'check_inputs' | 'quote';
  description: string;
  input_schema: object;
  run(input: unknown, ctx: ToolContext): ToolResult;
}

export const REQUIRED_FIELDS: Record<'clothes' | 'flat' | 'curtain' | 'direct', string[]> = {
  clothes: ['size', 'count'],
  flat: ['widthCm', 'heightCm', 'count'],
  curtain: ['windowWidthCm', 'windowHeightCm', 'pleat'],
  direct: ['amount', 'unit'],
};

export const NO_RULE_TEXT = '이 제품은 필요한 양 계산이 아직 안 돼요';

/**
 * 빠진 값을 되물을 때 함께 알려 줄 설명과 예시. 모델이 예시를 지어내지 않도록 도구가 준다.
 * 옷 사이즈는 계산 규칙 표에 실제로 있는 값만 알려 준다.
 */
export function fieldHints(type: keyof typeof REQUIRED_FIELDS, item: string, rules: Rules, missing: string[]): Record<string, string> {
  const sizes = type === 'clothes' ? Object.keys(rules.clothes[item]?.table ?? {}).map(Number).sort((a, b) => a - b) : [];
  const all: Record<string, string> = {
    size: sizes.length > 0 ? `입을 사람의 키에 맞는 사이즈. 계산할 수 있는 사이즈: ${sizes.join(', ')}` : '입을 사람의 키에 맞는 사이즈. 예: 90',
    count: '몇 개(벌) 만들지. 예: 1',
    widthCm: '완성했을 때 가로 길이(cm). 예: 20',
    heightCm: '완성했을 때 세로 길이(cm). 예: 15',
    windowWidthCm: '창문 가로 길이(cm). 예: 200',
    windowHeightCm: '창문 세로 길이(cm). 예: 220',
    pleat: '주름을 얼마나 잡을지. 보통 또는 풍성',
    amount: '필요한 양(숫자). 예: 2',
    unit: '양의 단위. 마 또는 cm (1마 = 90cm)',
  };
  return Object.fromEntries(missing.filter(f => f in all).map(f => [f, all[f]]));
}
export const NO_FABRIC_TEXT = '맞는 원단이 아직 등록되어 있지 않아요';

const won = (n: number) => `${n.toLocaleString('ko-KR')}원`;
const ok = (value: unknown): ToolResult => ({ content: JSON.stringify(value) });
const err = (message: string): ToolResult => ({ content: message, isError: true });
const badInput = (e: z.ZodError): ToolResult =>
  err('입력이 올바르지 않아요: ' + e.issues.map(i => `${i.path.join('.') || '입력'} ${i.message}`).join('; '));

export const supportedItems = (rules: Rules): string[] =>
  [...Object.keys(rules.clothes), ...Object.keys(rules.flat), ...Object.keys(rules.curtain)];

// ---------- 원단 찾기 (기획 8.5, 9장) ----------

const conditionsSchema = z.object({
  item: z.string().trim().min(1).max(40).optional(),
  use: z.enum(USES as [string, ...string[]]).optional(),
  materials: z.array(z.string().min(1).max(20)).max(5).optional(),
  thickness: z.array(z.enum(['얇음', '보통', '두꺼움'])).max(3).optional(),
  colors: z.array(z.string().min(1).max(20)).max(5).optional(),
});

/** 찾고, 세션에 조건을 저장하고, 결과가 있으면 추천 카드를 넣는다. LLM 없이 서버도 부른다 (기획 7.6). */
export function recommend(ctx: ToolContext, cond: FabricConditions, notice?: string): FabricMatch[] {
  const found = ctx.products.find(cond);
  ctx.session.conditions = cond;
  if (found.length > 0) {
    ctx.cards.push({
      type: 'recommend', conditions: cond, ...(notice ? { notice } : {}),
      items: found.map(m => {
        const note = ctx.session.excluded[m.product.id];
        return { productId: m.product.id, name: m.product.name, matched: m.matched, differs: m.differs, ...(note ? { note } : {}) };
      }),
    });
  }
  return found;
}

const findFabrics: ToolDef = {
  name: 'find_fabrics',
  description:
    '등록된 원단 가운데 조건에 맞는 것을 최대 3개 찾는다. 고객이 만들 제품을 말했을 때(크기를 묻기 전에 먼저), 조건을 바꿔 말했을 때, 원단 이름으로 찾을 때 부른다. ' +
    'item에는 고객이 말한 만들 제품 이름을 넣는다. 결과에 notice가 있으면 그 문장을 고객에게 그대로 전한다. ' +
    'use는 정해진 용도 목록의 값만 쓴다. 고객이 원단 이름으로 직접 찾으면 use 없이 materials만 넣는다. colors는 고객이 색을 직접 말했을 때만 넣는다. ' +
    '결과에는 금액이 없다. 추천 단계에서는 금액을 말하지 않는다. 결과가 비면 용도가 다른 원단을 대신 권하지 않는다.',
  input_schema: {
    type: 'object',
    properties: {
      item: { type: 'string', description: '고객이 말한 만들 제품. 예: 아기 원피스, 앞치마' },
      use: { type: 'string', enum: USES, description: '만들 제품의 용도' },
      materials: { type: 'array', items: { type: 'string' }, description: '어울리는 소재. 예: ["면"]' },
      thickness: { type: 'array', items: { type: 'string', enum: ['얇음', '보통', '두꺼움'] } },
      colors: { type: 'array', items: { type: 'string' }, description: '고객이 말한 색. 고객이 색을 말했으면("하늘색으로") 빠뜨리지 말고 넣는다. 말하지 않았으면 넣지 않는다' },
    },
    additionalProperties: false,
  },
  run(input, ctx) {
    const parsed = conditionsSchema.safeParse(input);
    if (!parsed.success) return badInput(parsed.error);
    const { item, ...cond } = parsed.data;
    // 계산 규칙이 없는 제품은 추천 카드에서 미리 알린다 (기획 9.4)
    const notice = item && !supportedItems(ctx.rules).includes(item)
      ? `${NO_RULE_TEXT}. 원단을 고른 뒤 필요한 양을 마나 cm로 알려 주시면 견적을 낼 수 있어요.` : undefined;
    if (item) ctx.session.itemText = item;
    // 검색 기록은 등록된 용도·소재 단어만 남긴다(모델이 고객 문장 조각을 넣어도 기록하지 않는다). 같은 턴의 같은 단어는 한 번만
    const known = [...MATERIALS, ...ctx.products.registeredMaterials()];
    const words: SearchWord[] = [
      ...(cond.use ? [{ word: cond.use, kind: 'use' as const }] : []),
      ...sameMaterials(cond.materials ?? []).filter(m => known.includes(m)).map(word => ({ word, kind: 'material' as const })),
    ];
    for (const w of words) {
      const word = w.word.trim();
      if (word && !ctx.searches.some(s => s.word === word && s.kind === w.kind)) ctx.searches.push({ word, kind: w.kind });
    }
    const found = recommend(ctx, cond as FabricConditions, notice);
    if (found.length === 0) return ok({ items: [], message: NO_FABRIC_TEXT, registeredUses: ctx.products.registeredUses() });
    return ok({ items: found.map(m => ({ productId: m.product.id, name: m.product.name, matched: m.matched, differs: m.differs })), ...(notice ? { notice } : {}) });
  },
};

// ---------- 입력 확인 (기획 5장, 6.5) ----------

const lengthCm = z.number().int().min(1).max(1000);
const checkSchema = z.object({
  type: z.enum(['clothes', 'flat', 'curtain', 'direct']),
  item: z.string().trim().min(1).max(40),
  size: lengthCm.optional(),
  count: z.number().int().min(1).max(100).optional(),
  widthCm: lengthCm.optional(),
  heightCm: lengthCm.optional(),
  windowWidthCm: lengthCm.optional(),
  windowHeightCm: lengthCm.optional(),
  pleat: z.enum(['보통', '풍성']).optional(),
  amount: z.number().positive().max(10000).optional(),
  unit: z.enum(['마', 'cm']).optional(),
});

const checkInputs: ToolDef = {
  name: 'check_inputs',
  description:
    '고객이 말한 만들 제품과 크기를 넘겨 빠진 값이 있는지 확인한다. 길이는 cm 숫자로 바꿔 넘긴다("30센치" → 30, "0.2미터" → 20). ' +
    '뼘, 손바닥처럼 길이가 정해지지 않은 단위는 넘기지 말고 고객에게 cm로 다시 묻는다. 고객이 말하지 않은 값은 지어내지 말고 비워 둔다. ' +
    'type: 옷은 clothes(size, count), 평면 소품은 flat(widthCm, heightCm, count), 커튼은 curtain(windowWidthCm, windowHeightCm, pleat), ' +
    '계산 규칙이 없는 제품에서 고객이 필요한 양을 직접 말하면 direct(amount, unit). ' +
    '결과 status: ask면 빠진 값을 한 번에 묻고, 결과의 hints에 있는 설명과 예시를 함께 알려 준다. form이면 화면의 폼을 채워 달라고만 말한다. complete면 확인 카드를 봐 달라고만 말한다. no_rule이면 필요한 양을 마나 cm로 알려 달라고 한다. ' +
    '이 도구는 계산하지 않는다.',
  input_schema: {
    type: 'object',
    properties: {
      type: { type: 'string', enum: ['clothes', 'flat', 'curtain', 'direct'] },
      item: { type: 'string', description: '만들 제품 이름. 계산할 수 있는 제품은 목록의 이름을 글자 그대로 쓴다: 아기 원피스, 파우치, 창문 커튼 (고객이 "커튼"이라고만 해도 "창문 커튼")' },
      size: { type: 'integer', description: '옷 사이즈(키). 예: 90' },
      count: { type: 'integer', description: '개수 또는 벌 수' },
      widthCm: { type: 'integer', description: '완성 가로(cm)' },
      heightCm: { type: 'integer', description: '완성 세로(cm)' },
      windowWidthCm: { type: 'integer', description: '창 가로(cm)' },
      windowHeightCm: { type: 'integer', description: '창 세로(cm)' },
      pleat: { type: 'string', enum: ['보통', '풍성'], description: '주름 정도' },
      amount: { type: 'number', description: 'direct일 때 고객이 말한 필요한 양' },
      unit: { type: 'string', enum: ['마', 'cm'], description: 'direct일 때 amount의 단위' },
    },
    required: ['type', 'item'],
    additionalProperties: false,
  },
  run(input, ctx) {
    const parsed = checkSchema.safeParse(input);
    if (!parsed.success) return badInput(parsed.error);
    const { type, item, ...given } = parsed.data;
    const { session } = ctx;

    if (type !== 'direct' && !(item in ctx.rules[type])) {
      ctx.cards.push({ type: 'unsupported', message: NO_RULE_TEXT, supported: supportedItems(ctx.rules) });
      return ok({ status: 'no_rule', message: NO_RULE_TEXT });
    }

    // 같은 제품을 이어서 말하면 앞에서 받은 값을 기억한다. 제품이 바뀌면 새로 시작한다.
    const same = session.pendingInputs?.type === type && session.pendingInputs?.item === item;
    if (!same) session.askedOnce = false;
    const fields = REQUIRED_FIELDS[type];
    const values: Record<string, unknown> = {};
    for (const f of fields) {
      const v = (given as Record<string, unknown>)[f] ?? (same ? session.pendingInputs?.[f] : undefined);
      if (v !== undefined) values[f] = v;
    }
    session.itemText = item;
    const missing = fields.filter(f => values[f] === undefined);

    if (missing.length > 0) {
      session.pendingInputs = { type, item, ...values };
      if (!session.askedOnce) {
        session.askedOnce = true;
        return ok({ status: 'ask', missing, hints: fieldHints(type, item, ctx.rules, missing) });
      }
      ctx.cards.push({ type: 'form', inputs: { type, item, ...values }, missing });
      return ok({ status: 'form', missing });
    }

    let inputs: Inputs;
    if (type === 'direct') {
      const needCm = Math.ceil((values.amount as number) * (values.unit === '마' ? CM_PER_MA : 1));
      if (needCm > 10000) return err('필요한 양이 너무 커요. 다시 확인해 주세요.');
      inputs = { type, item, needCm };
      session.pendingInputs = { ...inputs, amount: values.amount, unit: values.unit };
    } else {
      inputs = { type, item, ...values } as Inputs;
      session.pendingInputs = { ...inputs };
    }
    ctx.cards.push({ type: 'confirm', inputs });
    return ok({ status: 'complete' });
  },
};

// ---------- 견적 (기획 8.1~8.3, 7.5) ----------

export type QuoteItems =
  | { ok: true; items: { product: Product; quote: Quote }[]; steps: Record<string, string[]>; source: string; skipped: SkippedFabric[] }
  | { ok: false; message: string; isError: boolean };

/**
 * 상품 조회 → 필요량 계산 → 견적 계산. 도구와 서버가 함께 쓴다.
 * 여러 원단 가운데 폭이 맞지 않는 것이 있으면 그 원단만 빼고(skipped) 나머지는 보여 준다. 하나도 안 되면 ok: false.
 */
export function quoteItems(inputs: Inputs, productIds: string[], products: ProductStore, rules: Rules): QuoteItems {
  const items: { product: Product; quote: Quote }[] = [];
  const steps: Record<string, string[]> = {};
  const sources: string[] = [];
  const skipped: SkippedFabric[] = [];
  for (const id of productIds) {
    const product = products.get(id);
    if (!product) return { ok: false, message: `없는 상품이에요: ${id}`, isError: true };
    const req = calcRequirement(inputs, product.widthCm, rules);
    if (!req.ok) { skipped.push({ productId: id, name: product.name, message: req.message }); continue; }
    const quote = calcQuote(req.needCm, product, { direct: inputs.type === 'direct' });
    items.push({ product, quote });
    steps[id] = [...req.steps, ...quote.steps];
    if (!sources.includes(req.source)) sources.push(req.source);
  }
  if (items.length === 0) return { ok: false, message: skipped[0]?.message ?? '아직 계산할 수 없어요.', isError: false };
  return { ok: true, items, steps, source: sources.join(' / '), skipped };
}

const quoteSchema = z.object({ productIds: z.array(z.string().min(1).max(20)).min(1).max(MAX_RECOMMEND) });

const quote: ToolDef = {
  name: 'quote',
  description:
    '고객이 고른 원단마다 필요한 양, 사야 하는 양, 예상 금액을 계산한다. "[고객 확인 완료]"로 시작하는 메시지를 받은 뒤에만 부른다. ' +
    '치수는 넘기지 않는다. 고객이 확인한 값이 자동으로 쓰인다. productIds에는 그 메시지에 적힌 상품 ID만 넣는다. ' +
    '결과의 숫자만 말하고 직접 계산하지 않는다. skipped가 있으면 그 원단은 계산할 수 없어서 뺐다고 알린다. mode가 mixed면 원단별 금액이 없으니 범위만 말한다.',
  input_schema: {
    type: 'object',
    properties: { productIds: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: MAX_RECOMMEND } },
    required: ['productIds'],
    additionalProperties: false,
  },
  run(input, ctx) {
    const parsed = quoteSchema.safeParse(input);
    if (!parsed.success) return badInput(parsed.error);
    const confirmed = ctx.session.confirmedInputs;
    if (!confirmed) return err('고객이 입력을 확인하기 전이에요. 확인 카드에서 고객이 확인한 뒤에 다시 불러 주세요.');
    const r = quoteItems(confirmed, parsed.data.productIds, ctx.products, ctx.rules);
    if (!r.ok) {
      if (r.isError) return err(r.message);
      ctx.cards.push({ type: 'unsupported', message: r.message, supported: supportedItems(ctx.rules) });
      return { content: r.message };
    }
    const view = buildQuoteView(r.items);
    const skipped = r.skipped.length ? { skipped: r.skipped } : {};
    ctx.cards.push({ type: 'quote', view, steps: r.steps, source: r.source, ...skipped });
    // LLM이 금액을 고쳐 쓰지 않도록 화면에 쓰는 글자 그대로도 함께 준다
    return ok({
      ...view, ...skipped,
      rows: view.rows.map(row => (row.amount === undefined ? row : { ...row, amountText: won(row.amount) })),
      ...(view.amountRange ? { amountRangeText: `${won(view.amountRange.min)} ~ ${won(view.amountRange.max)}` } : {}),
    });
  },
};

export const TOOLS: ToolDef[] = [findFabrics, checkInputs, quote];
