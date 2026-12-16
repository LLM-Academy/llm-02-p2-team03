import type { z } from 'zod';
import type { Auth } from '../auth/auth.ts';
import type { Rules, User } from '../types.ts';
import { DuplicateQuoteForSession, SessionConflict, type Repo } from '../repo/repo.ts';
import type { LlmClient } from '../agent/run.ts';
import { QuoteError } from '../quote/transitions.ts';
import type { Toss } from '../shop/toss.ts';

export interface Req { method: string; path: string; body: unknown; token?: string }
export interface Res { status: number; json: unknown }
export type App = (req: Req) => Promise<Res>;

export class HttpError extends Error {
  status: number;
  /** 오류 응답에 error와 함께 실어 보낼 칸(예: 장바구니 주문의 problems). error는 덮지 못한다 */
  extra?: Record<string, unknown>;
  constructor(status: number, message: string, extra?: Record<string, unknown>) {
    super(message);
    this.status = status;
    if (extra) this.extra = extra;
  }
}

export type Handler = (c: { req: Req; user: User; params: Record<string, string> }) => Promise<unknown> | unknown;

export const READ_ONLY = '견적을 요청한 대화는 이어 쓸 수 없어요';

const quoteStatus = { not_found: 404, bad_state: 409, invalid: 400 } as const;

function compile(key: string): { method: string; names: string[]; re: RegExp } {
  const space = key.indexOf(' ');
  const method = key.slice(0, space);
  const names: string[] = [];
  const source = key.slice(space + 1).split('/').map(seg => {
    if (seg.startsWith(':')) { names.push(seg.slice(1)); return '([^/]+)'; }
    return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }).join('/');
  return { method, names, re: new RegExp(`^${source}$`) };
}

/**
 * 'POST /quotes/:id/merchant' 같은 키로 경로를 찾는다. 토큰을 확인해 user를 넣어 준다.
 * opts.public에 든 키는 토큰 없이 부를 수 있고, 그 핸들러는 user를 쓰지 않는다(undefined).
 */
export function route(auth: Auth, routes: Record<string, Handler>, opts: { public?: string[] } = {}): App {
  const publicKeys = new Set(opts.public ?? []);
  const table = Object.entries(routes).map(([key, handler]) => ({ key, handler, ...compile(key) }));

  return async req => {
    try {
      const found = table.find(r => r.method === req.method && r.re.test(req.path));
      if (!found) throw new HttpError(404, '없는 주소예요');
      const m = req.path.match(found.re)!;
      const params: Record<string, string> = {};
      found.names.forEach((n, i) => {
        try { params[n] = decodeURIComponent(m[i + 1]); }
        catch { throw new HttpError(400, '주소 형식이 올바르지 않아요'); }
      });

      let user: User | null = null;
      if (!publicKeys.has(found.key)) {
        user = await auth.verify(req.token);
        if (!user) throw new HttpError(401, '로그인이 필요해요');
        // 관리자 계정은 관리자 화면(/admin/, api/admin/*)만 쓴다. 손님·상인용 경로는 모두 막는다.
        if (user.role === 'admin') throw new HttpError(403, '관리자 계정은 관리자 화면만 쓸 수 있어요');
      }
      const result = await found.handler({ req, user: user as User, params });
      return { status: 200, json: result };
    } catch (e) {
      if (e instanceof HttpError) return { status: e.status, json: { ...e.extra, error: e.message } };
      if (e instanceof QuoteError) return { status: quoteStatus[e.code], json: { error: e.message } };
      // 저장 계층이 막은 동시 쓰기: 견적을 요청한 대화를 다시 열거나 두 번째 견적을 내려 했다
      if (e instanceof SessionConflict || e instanceof DuplicateQuoteForSession) return { status: 409, json: { error: READ_ONLY } };
      console.error('[app]', e);
      return { status: 500, json: { error: '서버에서 문제가 생겼어요' } };
    }
  };
}

/** 장바구니·찜·주문·견적 요청은 손님만 쓴다. 상인 계정이면 403 */
export function needCustomer(user: User): void {
  if (user.role !== 'customer') throw new HttpError(403, '손님 계정으로 이용해 주세요');
}

export function needMerchant(user: User): asserts user is User & { storeId: string } {
  if (user.role !== 'merchant' || !user.storeId) throw new HttpError(403, '상인만 쓸 수 있어요');
}

export function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  // 칸에 우리말 안내를 적어 뒀으면 그 글을 보여 준다. 없으면 칸 이름(화면이 잘못 보낸 경우라 고칠 때 쓴다)
  const said = r.success ? [] : [...new Set(r.error.issues.map(i => i.message).filter(m => /[가-힣]/.test(m)))];
  if (said.length > 0) throw new HttpError(400, said.join(' '));
  if (!r.success) throw new HttpError(400, '요청 내용을 다시 확인해 주세요: ' + r.error.issues.map(i => i.path.join('.')).join(', '));
  return r.data;
}

/** 앱이 쓰는 바깥 재료를 한 묶음으로 넘긴다. 시험은 test/deps.ts의 testDeps로 만든다. */
export interface Deps {
  repo: Repo;
  auth: Auth;
  llm: LlmClient;
  rules: Rules;
  toss: Toss;
  now: () => Date;
}
