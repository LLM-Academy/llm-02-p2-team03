import type { Product } from '../types.ts';
import type { Quote } from './quote.ts';

export interface QuoteRow {
  productId: string; name: string;
  needMa: number; buyMa: number; belowMin: boolean; leftoverMa: number;
  minMa: number; direct: boolean;
  amount?: number;                       // mixed 모드에서는 없음
}
export interface QuoteView {
  mode: 'single' | 'same_store' | 'mixed';
  rows: QuoteRow[];                      // 입력 순서 그대로
  amountRange?: { min: number; max: number };   // mixed 모드에서만
}

// 한 화면에는 한 가게의 금액만 보인다 (기획 7.5). 가게가 섞이면 원단별 금액을 싣지 않는다.
export function buildQuoteView(items: { product: Product; quote: Quote }[]): QuoteView {
  if (items.length === 0) throw new RangeError('원단이 하나 이상 있어야 해요');
  const stores = new Set(items.map(i => i.product.storeId));
  const mode: QuoteView['mode'] = items.length === 1 ? 'single' : stores.size === 1 ? 'same_store' : 'mixed';

  const rows = items.map(({ product, quote }): QuoteRow => {
    const row: QuoteRow = {
      productId: product.id, name: product.name,
      needMa: quote.needMa, buyMa: quote.buyMa, belowMin: quote.belowMin, leftoverMa: quote.leftoverMa,
      minMa: product.minMa, direct: quote.direct,
    };
    if (mode !== 'mixed') row.amount = quote.amount;
    return row;
  });

  if (mode !== 'mixed') return { mode, rows };
  const amounts = items.map(i => i.quote.amount);
  return { mode, rows, amountRange: { min: Math.min(...amounts), max: Math.max(...amounts) } };
}
