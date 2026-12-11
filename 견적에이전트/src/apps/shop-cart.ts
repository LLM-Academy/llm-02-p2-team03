import { z } from 'zod';
import { parse, HttpError, type Deps, type Handler } from '../http/app.ts';
import type { ProductRow, User } from '../types.ts';
import { qtyProblem } from '../shop/rules.ts';

const CART_LIMIT = 50;
const LIKES_LIMIT = 200;

const NOT_BUYABLE = '지금은 살 수 없어요';
const SOLD_OUT = '품절이에요';
const NOT_FOUND = '상품을 찾지 못했어요';

const qtyBody = z.object({ qtyMa: z.number() });

/** 장바구니·찜은 손님만 쓴다. 상인 계정이면 403 */
function needCustomer(user: User): void {
  if (user.role !== 'customer') throw new HttpError(403, '손님 계정으로 이용해 주세요');
}

/**
 * 손님에게 내려 주는 상품 모양. 보이는 상품은 ProductRow 그대로(공개 읽기와 같은 값)다.
 * 숨긴 상품은 손님이 읽을 수 없는 상품이라, 줄에 이름·단가·사진은 남기되 소개·태그·출처 같은 상세는 뺀다.
 */
function publicProduct(p: ProductRow): ProductRow {
  if (p.status !== 'hidden') return p;
  const { pattern: _a, touch: _b, sheer: _c, stretch: _d, blend: _e, fireproof: _f, wash: _g, yarn: _h, intro: _i, tags: _j, sources: _k, ...rest } = p;
  return rest;
}

/** 장바구니·찜 경로. createShopApp이 자기 경로와 합쳐서 route에 넘긴다 */
export function cartRoutes(deps: Deps): Record<string, Handler> {
  const { repo } = deps;

  /** 모든 상품(숨긴 것 포함)을 한 번에 읽어 번호로 찾게 한다 */
  const productMap = async (): Promise<Map<string, ProductRow>> =>
    new Map((await repo.listProducts({ includeHidden: true })).map(p => [p.id, p]));

  /** GET /cart의 응답. 없어진 상품의 줄은 빼고 저장소에서도 지운다(지우다 실패해도 응답은 간다) */
  const cartView = async (userId: string) => {
    const [rows, byId] = await Promise.all([repo.listCart(userId), productMap()]);
    const items: { product: ProductRow; qtyMa: number; amount: number; problem: string | null }[] = [];
    for (const row of rows) {
      const p = byId.get(row.productId);
      if (!p) {
        await repo.removeCartItem(userId, row.productId).catch((e: unknown) => {
          console.error('[shop] 없어진 상품의 장바구니 줄을 지우지 못했어요:', row.productId, e instanceof Error ? e.message : e);
        });
        continue;
      }
      const problem = p.status === 'hidden' ? NOT_BUYABLE : !p.inStock ? SOLD_OUT : qtyProblem(p, row.qtyMa);
      items.push({ product: publicProduct(p), qtyMa: row.qtyMa, amount: Math.round(row.qtyMa * p.pricePerMa), problem });
    }
    return { items, total: items.reduce((s, i) => s + (i.problem === null ? i.amount : 0), 0) };
  };

  /** GET /likes의 응답. 없어진 상품은 빼고, 숨긴 상품은 남긴다(화면이 흐리게 보여 줄 수 있게) */
  const likesView = async (userId: string) => {
    const [ids, byId] = await Promise.all([repo.listLikes(userId), productMap()]);
    return { productIds: ids.filter(id => byId.has(id)) };
  };

  return {
    'GET /cart': async ({ user }) => {
      needCustomer(user);
      return cartView(user.id);
    },

    'PUT /cart/:productId': async ({ req, user, params }) => {
      needCustomer(user);
      const { qtyMa } = parse(qtyBody, req.body);
      const p = await repo.getProduct(params.productId);
      // 없는 상품과 숨긴 상품은 일부러 같은 답이다
      if (!p || p.status === 'hidden') throw new HttpError(409, NOT_BUYABLE);
      if (!p.inStock) throw new HttpError(409, SOLD_OUT);
      const problem = qtyProblem(p, qtyMa);
      if (problem) throw new HttpError(400, problem);
      const cart = await repo.listCart(user.id);
      if (cart.length >= CART_LIMIT && !cart.some(r => r.productId === p.id)) throw new HttpError(400, `장바구니에는 ${CART_LIMIT}개까지 담을 수 있어요`);
      await repo.setCartItem(user.id, p.id, qtyMa);
      return cartView(user.id);
    },

    'DELETE /cart/:productId': async ({ user, params }) => {
      needCustomer(user);
      await repo.removeCartItem(user.id, params.productId);
      return cartView(user.id);
    },

    'GET /likes': async ({ user }) => {
      needCustomer(user);
      return likesView(user.id);
    },

    'PUT /likes/:productId': async ({ user, params }) => {
      needCustomer(user);
      const p = await repo.getProduct(params.productId);
      if (!p || p.status === 'hidden') throw new HttpError(404, NOT_FOUND);
      const liked = await repo.listLikes(user.id);
      if (!liked.includes(p.id)) {
        if (liked.length >= LIKES_LIMIT) throw new HttpError(400, `찜은 ${LIKES_LIMIT}개까지 할 수 있어요`);
        await repo.setLike(user.id, p.id, true);
      }
      return likesView(user.id);
    },

    // 숨긴 상품이어도, 이미 없어진 상품이어도 풀 수 있다
    'DELETE /likes/:productId': async ({ user, params }) => {
      needCustomer(user);
      await repo.setLike(user.id, params.productId, false);
      return likesView(user.id);
    },
  };
}
