import type { ProductRow } from '../types.ts';
import type { QuoteRequest, Status } from '../quote/transitions.ts';

export interface Repo {
  listProducts(o?: { storeId?: string; includeHidden?: boolean }): Promise<ProductRow[]>;
  getProduct(id: string): Promise<ProductRow | undefined>;
  /** id는 'P' + 3자리 다음 번호 */
  insertProduct(p: Omit<ProductRow, 'id' | 'createdAt'>): Promise<ProductRow>;
  /** 가게가 다르면 undefined */
  updateProduct(id: string, storeId: string, patch: Partial<ProductRow>): Promise<ProductRow | undefined>;
  /** 썸네일 올리기용 서명 주소. path는 '<가게>/<이름>.<확장자>' */
  thumbUploadUrl(path: string): Promise<{ uploadUrl: string; token: string }>;
  /** 같은 id가 이미 있으면 거절한다 */
  insertQuote(q: QuoteRequest): Promise<void>;
  getQuote(id: string): Promise<QuoteRequest | undefined>;
  /** 최근 것(requestedAt)이 위. 필터가 없으면 전부 */
  listQuotes(f: { userId?: string; storeId?: string }): Promise<QuoteRequest[]>;
  /** 지금 상태가 expect일 때만 next로 바꾼다. 바꿨으면 true */
  updateQuote(id: string, expect: Status, next: QuoteRequest): Promise<boolean>;
}
