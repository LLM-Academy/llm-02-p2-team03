import type { ProductRow } from '../types.ts';
import type { QuoteRequest, Status } from '../quote/transitions.ts';
import type { Session } from '../agent/session.ts';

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
  /** 주인 확인은 앱이 한다 */
  getSession(id: string): Promise<Session | undefined>;
  /** 넣거나 덮어쓴다. 이미 있는 id의 주인(userId)은 바뀌지 않는다 */
  saveSession(s: Session): Promise<void>;
  /** 최근 것(updatedAt)이 위. title이 ''인 것은 뺀다 */
  listSessions(userId: string): Promise<{ id: string; title: string; updatedAt: string; quoteRequestId?: string }[]>;
  /** 검색 조건 단어만 남긴다. 문장 원문과 회원 번호는 남기지 않는다 */
  logSearch(rows: { word: string; kind: 'material' | 'use' }[], at: Date): Promise<void>;
}
