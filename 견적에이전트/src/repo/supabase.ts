import type { SupabaseClient } from '@supabase/supabase-js';
import type { ProductRow } from '../types.ts';
import type { Repo } from './repo.ts';

type DbRow = Record<string, unknown>;

/** 코드 이름 → DB 칸 이름. 이름 바꾸기는 이 표와 toRow/fromRow에서만 한다. */
const COLUMNS: Record<keyof ProductRow, string> = {
  id: 'id', storeId: 'store_id', name: 'name',
  widthCm: 'width_cm', sellUnitMa: 'sell_unit_ma', minMa: 'min_ma', pricePerMa: 'price_per_ma',
  material: 'material', thickness: 'thickness', color: 'color', uses: 'uses',
  pattern: 'pattern', touch: 'touch', sheer: 'sheer', stretch: 'stretch', blend: 'blend',
  fireproof: 'fireproof', wash: 'wash', yarn: 'yarn', intro: 'intro', tags: 'tags',
  sources: 'sources', inStock: 'in_stock', status: 'status', thumbPath: 'thumb_path',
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

// Task 10: 견적 표가 생기면 진짜 쿼리로 바꾼다
const quotesLater = (): never => { throw new Error('견적·세션 저장은 Task 10에서 붙여요'); };

const UNIQUE_VIOLATION = '23505';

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

  return {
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
    async insertQuote() { return quotesLater(); },      // Task 10
    async getQuote() { return quotesLater(); },         // Task 10
    async listQuotes() { return quotesLater(); },       // Task 10
    async updateQuote() { return quotesLater(); },      // Task 10
    async getSession() { return quotesLater(); },       // Task 10
    async saveSession() { return quotesLater(); },      // Task 10
    async listSessions() { return quotesLater(); },     // Task 10
    async logSearch() { return quotesLater(); },        // Task 10
  };
}
