import { z } from 'zod';
import { route, needMerchant, parse, HttpError, type App, type Deps } from '../http/app.ts';
import { productSchema } from '../data.ts';

const text = z.string().max(100);
const SOURCES = ['말', '영상', '추정', '직접 확인'] as const;

/** 상품 칸. 숫자 규칙은 data.ts의 productSchema를 그대로 쓴다. id·storeId는 본문에서 받지 않는다(모르는 칸은 버려진다). */
function fields(storeId: string) {
  const own = storeId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return productSchema.omit({ id: true, storeId: true }).extend({
    pattern: text.optional(), touch: text.optional(), sheer: text.optional(), stretch: text.optional(),
    blend: text.optional(), wash: text.optional(), yarn: text.optional(), intro: text.optional(),
    fireproof: z.boolean().optional(),
    tags: z.array(text).max(10).optional(),
    sources: z.record(z.string(), z.enum(SOURCES)).optional(),
    thumbPath: z.string().regex(new RegExp(`^${own}/[A-Za-z0-9-]+\\.(jpg|png|webp)$`)).optional(),
    // 영상은 브라우저가 줄여서(30초·저화질) videos 통에 올린 것만 받는다. 내 가게 폴더의 것만.
    videoPath: z.string().regex(new RegExp(`^${own}/[A-Za-z0-9-]+\\.(mp4|webm)$`)).optional(),
    inStock: z.boolean().optional(),
  });
}

const NOT_FOUND = '상품을 찾지 못했어요';

export function createProductsApp(deps: Deps): App {
  const { repo } = deps;
  return route(deps.auth, {
    'GET /health': () => ({ ok: true, app: 'products' }),

    'POST /': async c => {
      needMerchant(c.user);
      const body = parse(fields(c.user.storeId), c.req.body);
      return repo.insertProduct({ ...body, inStock: body.inStock ?? true, storeId: c.user.storeId, status: 'visible', isDemo: false });
    },

    'GET /mine': async c => {
      needMerchant(c.user);
      return repo.listProducts({ storeId: c.user.storeId, includeHidden: true });
    },

    'POST /thumb-url': async c => {
      needMerchant(c.user);
      const { ext } = parse(z.object({ ext: z.enum(['jpg', 'png', 'webp']) }), c.req.body);
      const path = `${c.user.storeId}/${crypto.randomUUID()}.${ext}`;
      return { path, ...(await repo.thumbUploadUrl(path)) };
    },

    'POST /video-url': async c => {
      needMerchant(c.user);
      const { ext } = parse(z.object({ ext: z.enum(['mp4', 'webm']) }), c.req.body);
      const path = `${c.user.storeId}/${crypto.randomUUID()}.${ext}`;
      return { path, ...(await repo.videoUploadUrl(path)) };
    },

    'PATCH /:id': async c => {
      needMerchant(c.user);
      const patch = parse(fields(c.user.storeId).partial(), c.req.body);
      if (Object.keys(patch).length === 0) throw new HttpError(400, '고칠 내용이 없어요');
      const row = await repo.updateProduct(c.params.id, c.user.storeId, patch);
      if (!row) throw new HttpError(404, NOT_FOUND);
      return row;
    },

    'POST /:id/hide': async c => {
      needMerchant(c.user);
      const { hidden } = parse(z.object({ hidden: z.boolean() }), c.req.body);
      const row = await repo.updateProduct(c.params.id, c.user.storeId, { status: hidden ? 'hidden' : 'visible' });
      if (!row) throw new HttpError(404, NOT_FOUND);
      return row;
    },
  }, { public: ['GET /health'] });
}
