import { z } from 'zod';
import type { Inputs, Product } from '../types.ts';
import type { Quote } from '../calc/quote.ts';

export type Status = 'requested' | 'countered' | 'preparing' | 'ready' | 'rejected' | 'cancelled';
export type MerchantResponse =
  | { kind: 'accept'; readyIn: string }
  | { kind: 'counter'; buyMa?: number; pricePerMa?: number; reason: string; memo?: string; readyIn: string }
  | { kind: 'reject'; reason: '품절' | '소량 판매 안 함' | '기타' };

export interface QuoteRequest {
  id: string; productId: string; productName: string; customerName: string;
  itemText: string; inputs: Inputs;
  needMa: number; buyMa: number; pricePerMa: number; amount: number; belowMin: boolean;
  direct: boolean;                                // 고객이 직접 입력한 양 (상인 요약 카드에 표시)
  status: Status; requestedAt: string;            // ISO 시각
  merchant?: MerchantResponse;
  final?: { buyMa: number; pricePerMa: number; amount: number; readyIn: string };
}

export class QuoteError extends Error {
  code: 'not_found' | 'bad_state' | 'invalid';
  constructor(code: QuoteError['code'], message: string) {
    super(message);
    this.name = 'QuoteError';
    this.code = code;
  }
}

export const STATUS_LABEL: Record<Status, string> = {
  requested: '요청', countered: '상인 확인 (다시 제안)', preparing: '준비 중',
  ready: '준비 완료', rejected: '불가', cancelled: '취소',
};

const shortText = z.string().trim().min(1).max(100);
const responseSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('accept'), readyIn: shortText }),
  z.object({
    kind: z.literal('counter'),
    buyMa: z.number().positive().max(1000).refine(v => Number.isInteger(v * 2), '0.5마 단위여야 해요').optional(),
    pricePerMa: z.number().int().positive().max(10_000_000).optional(),
    reason: shortText, memo: z.string().max(200).optional(), readyIn: shortText,
  }),
  z.object({ kind: z.literal('reject'), reason: z.enum(['품절', '소량 판매 안 함', '기타']) }),
]);

// 재제안에서 빠진 값은 원래 값으로 본다
const countered = (r: QuoteRequest) => {
  const m = r.merchant?.kind === 'counter' ? r.merchant : undefined;
  return { buyMa: m?.buyMa ?? r.buyMa, pricePerMa: m?.pricePerMa ?? r.pricePerMa };
};

export function counterDiff(r: QuoteRequest): { deltaMa: number; deltaAmount: number; newAmount: number } {
  const c = countered(r);
  const newAmount = c.buyMa * c.pricePerMa;
  return { deltaMa: c.buyMa - r.buyMa, deltaAmount: newAmount - r.amount, newAmount };
}

export type QuoteStore = ReturnType<typeof createQuoteStore>;

export function createQuoteStore(now: () => Date = () => new Date()) {
  const requests: QuoteRequest[] = [];

  const mustGet = (id: string): QuoteRequest => {
    const r = requests.find(x => x.id === id);
    if (!r) throw new QuoteError('not_found', '없는 견적 요청이에요');
    return r;
  };
  const mustBe = (r: QuoteRequest, ...allowed: Status[]) => {
    if (!allowed.includes(r.status)) throw new QuoteError('bad_state', `지금 상태(${STATUS_LABEL[r.status]})에서는 할 수 없어요`);
  };

  return {
    create(a: { product: Product; itemText: string; inputs: Inputs; quote: Quote }): QuoteRequest {
      const n = requests.length + 1;
      const r: QuoteRequest = {
        id: `Q${n}`, productId: a.product.id, productName: a.product.name, customerName: `손님${n}`,
        itemText: a.itemText, inputs: a.inputs,
        needMa: a.quote.needMa, buyMa: a.quote.buyMa, pricePerMa: a.product.pricePerMa,
        amount: a.quote.amount, belowMin: a.quote.belowMin, direct: a.quote.direct,
        status: 'requested', requestedAt: now().toISOString(),
      };
      requests.push(r);
      return r;
    },

    merchantRespond(id: string, response: MerchantResponse): QuoteRequest {
      const r = mustGet(id);
      mustBe(r, 'requested');
      const parsed = responseSchema.safeParse(response);
      if (!parsed.success) throw new QuoteError('invalid', '응답 내용을 다시 확인해 주세요');
      const m = parsed.data;
      if (m.kind === 'counter') {
        const changed = (m.buyMa !== undefined && m.buyMa !== r.buyMa) || (m.pricePerMa !== undefined && m.pricePerMa !== r.pricePerMa);
        if (!changed) throw new QuoteError('invalid', '수량이나 단가 중 하나는 바꿔야 해요');
        r.status = 'countered';
      } else if (m.kind === 'accept') {
        r.status = 'preparing';
        r.final = { buyMa: r.buyMa, pricePerMa: r.pricePerMa, amount: r.amount, readyIn: m.readyIn };
      } else {
        r.status = 'rejected';
      }
      r.merchant = m;
      return r;
    },

    customerDecide(id: string, decision: 'accept' | 'cancel'): QuoteRequest {
      const r = mustGet(id);
      if (decision === 'cancel') {
        mustBe(r, 'requested', 'countered');
        r.status = 'cancelled';
        return r;
      }
      if (decision !== 'accept') throw new QuoteError('invalid', '수락 또는 취소만 할 수 있어요');
      mustBe(r, 'countered');
      const c = countered(r);
      const readyIn = r.merchant?.kind === 'counter' ? r.merchant.readyIn : '';
      r.status = 'preparing';
      r.final = { ...c, amount: c.buyMa * c.pricePerMa, readyIn };
      return r;
    },

    markReady(id: string): QuoteRequest {
      const r = mustGet(id);
      mustBe(r, 'preparing');
      r.status = 'ready';
      return r;
    },

    get: (id: string): QuoteRequest | undefined => requests.find(x => x.id === id),
    list: (): QuoteRequest[] => [...requests],
  };
}
