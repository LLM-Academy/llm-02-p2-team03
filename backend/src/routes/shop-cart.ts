import { z } from 'zod';
import { parse, HttpError, type Deps, type Handler } from '../http/app.ts';
import type { ProductRow, User } from '../types.ts';
import type { Repo } from '../repo/repo.ts';
import { lineAmount, normalizeQty, qtyProblem } from '../shop/rules.ts';

const CART_LIMIT = 50;
const LIKES_LIMIT = 200;

export const NOT_BUYABLE = '지금은 살 수 없어요';
export const SOLD_OUT = '품절이에요';
const NOT_FOUND = '상품을 찾지 못했어요';
/** 상품 번호 모양. 아니면 없는 상품과 같은 답을 하고 저장소를 부르지 않는다 */
const PRODUCT_ID = /^[A-Za-z0-9_-]{1,64}$/;

const qtyBody = z.object({ qtyMa: z.number() });

/** 장바구니·찜·장바구니 주문은 손님만 쓴다. 상인 계정이면 403 */
export function needCustomer(user: User): void {
  if (user.role !== 'customer') throw new HttpError(403, '손님 계정으로 이용해 주세요');
}

/** 숨긴 상품 줄에 남기는 칸(허용 목록). 줄을 보여 주고 수량을 다루는 데 필요한 것만 */
const HIDDEN_KEYS = ['id', 'storeId', 'name', 'sellUnitMa', 'minMa', 'pricePerMa', 'thumbPath', 'inStock', 'status'] as const;
type HiddenProduct = Pick<ProductRow, typeof HIDDEN_KEYS[number]>;

/**
 * 손님에게 내려 주는 상품 모양. 보이는 상품은 ProductRow 그대로(공개 읽기와 같은 값)다.
 * 숨긴 상품은 손님이 읽을 수 없는 상품이라 HIDDEN_KEYS의 칸만 남긴다(새 칸이 생겨도 새지 않게 허용 목록으로).
 */
function publicProduct(p: ProductRow): ProductRow | HiddenProduct {
  if (p.status !== 'hidden') return p;
  const out: Record<string, unknown> = {};
  for (const k of HIDDEN_KEYS) if (p[k] !== undefined) out[k] = p[k];
  return out as HiddenProduct;
}

/** 장바구니 한 줄: 지금 상품(전체 칸), 담은 양, 줄 금액, 문제(없으면 null) */
export interface CartLine { product: ProductRow; qtyMa: number; amount: number; problem: string | null }

/** 결제할 수 없는 줄인지. 숨김 > 품절 > 수량 순서로 본다. 문제가 없으면 null */
export const lineProblem = (p: ProductRow, qtyMa: number): string | null =>
  p.status === 'hidden' ? NOT_BUYABLE : !p.inStock ? SOLD_OUT : qtyProblem(p, qtyMa);

/**
 * 그 손님의 장바구니 줄(담은 순서). 없어진 상품의 줄은 빼고 저장소에서도 지운다(지우다 실패해도 로그만).
 * GET /cart와 POST /orders가 같은 판단을 쓰도록 여기 하나만 둔다.
 */
export async function cartLines(repo: Repo, userId: string): Promise<CartLine[]> {
  const [rows, all] = await Promise.all([repo.listCart(userId), repo.listProducts({ includeHidden: true })]);
  const byId = new Map(all.map(p => [p.id, p]));
  const out: CartLine[] = [];
  for (const row of rows) {
    const p = byId.get(row.productId);
    if (!p) {
      await repo.removeCartItem(userId, row.productId).catch((e: unknown) => {
        console.error('[shop] 없어진 상품의 장바구니 줄을 지우지 못했어요:', row.productId, e instanceof Error ? e.message : e);
      });
      continue;
    }
    out.push({ product: p, qtyMa: row.qtyMa, amount: lineAmount(row.qtyMa, p.pricePerMa), problem: lineProblem(p, row.qtyMa) });
  }
  return out;
}

/** 장바구니·찜 경로. createShopApp이 자기 경로와 합쳐서 route에 넘긴다 */
export function cartRoutes(deps: Deps): Record<string, Handler> {
  const { repo } = deps;

  /** GET /cart의 응답. total은 문제 없는 줄만 더한다 */
  const cartView = async (userId: string) => {
    const items = (await cartLines(repo, userId)).map(l => ({ ...l, product: publicProduct(l.product) }));
    return { items, total: items.reduce((s, i) => s + (i.problem === null ? i.amount : 0), 0) };
  };

  /** GET /likes의 응답. 없어진 상품은 빼고, 숨긴 상품은 남긴다(화면이 흐리게 보여 줄 수 있게) */
  const likesView = async (userId: string) => {
    const [ids, all] = await Promise.all([repo.listLikes(userId), repo.listProducts({ includeHidden: true })]);
    const known = new Set(all.map(p => p.id));
    return { productIds: ids.filter(id => known.has(id)) };
  };

  return {
    'GET /cart': async ({ user }) => {
      needCustomer(user);
      return cartView(user.id);
    },

    'PUT /cart/:productId': async ({ req, user, params }) => {
      needCustomer(user);
      const { qtyMa } = parse(qtyBody, req.body);
      // 없는 상품·숨긴 상품·모양이 틀린 번호는 일부러 같은 답이다
      const p = PRODUCT_ID.test(params.productId) ? await repo.getProduct(params.productId) : undefined;
      if (!p || p.status === 'hidden') throw new HttpError(409, NOT_BUYABLE);
      if (!p.inStock) throw new HttpError(409, SOLD_OUT);
      const problem = qtyProblem(p, qtyMa);
      if (problem) throw new HttpError(400, problem);
      const cart = await repo.listCart(user.id);
      if (cart.length >= CART_LIMIT && !cart.some(r => r.productId === p.id)) throw new HttpError(400, `장바구니에는 ${CART_LIMIT}개까지 담을 수 있어요`);
      await repo.setCartItem(user.id, p.id, normalizeQty(p, qtyMa));
      return cartView(user.id);
    },

    'DELETE /cart/:productId': async ({ user, params }) => {
      needCustomer(user);
      if (PRODUCT_ID.test(params.productId)) await repo.removeCartItem(user.id, params.productId);
      return cartView(user.id);
    },

    'GET /likes': async ({ user }) => {
      needCustomer(user);
      return likesView(user.id);
    },

    'PUT /likes/:productId': async ({ user, params }) => {
      needCustomer(user);
      const p = PRODUCT_ID.test(params.productId) ? await repo.getProduct(params.productId) : undefined;
      if (!p || p.status === 'hidden') throw new HttpError(404, NOT_FOUND);
      const liked = await repo.listLikes(user.id);
      if (!liked.includes(p.id)) {
        if (liked.length >= LIKES_LIMIT) throw new HttpError(400, `찜은 ${LIKES_LIMIT}개까지 할 수 있어요`);
        await repo.setLike(user.id, p.id, true);
      }
      return likesView(user.id);
    },

    // 숨긴 상품이어도, 이미 없어진 상품이어도 풀 수 있다. 모양이 틀린 번호는 아무것도 하지 않는다
    'DELETE /likes/:productId': async ({ user, params }) => {
      needCustomer(user);
      if (PRODUCT_ID.test(params.productId)) await repo.setLike(user.id, params.productId, false);
      return likesView(user.id);
    },
  };
}
