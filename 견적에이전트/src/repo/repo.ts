import type { ProductRow } from '../types.ts';

export interface Repo {
  listProducts(o?: { storeId?: string; includeHidden?: boolean }): Promise<ProductRow[]>;
  getProduct(id: string): Promise<ProductRow | undefined>;
  /** id는 'P' + 3자리 다음 번호 */
  insertProduct(p: Omit<ProductRow, 'id' | 'createdAt'>): Promise<ProductRow>;
  /** 가게가 다르면 undefined */
  updateProduct(id: string, storeId: string, patch: Partial<ProductRow>): Promise<ProductRow | undefined>;
  /** 썸네일 올리기용 서명 주소. path는 '<가게>/<이름>.<확장자>' */
  thumbUploadUrl(path: string): Promise<{ uploadUrl: string; token: string }>;
}
