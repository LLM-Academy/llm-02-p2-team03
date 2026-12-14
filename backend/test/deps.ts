// 시험에서 Deps를 만드는 한 곳. Deps에 칸이 늘면 여기만 고친다.
import type { Deps } from '../src/http/app.ts';
import type { Toss } from '../src/shop/toss.ts';
import { memoryRepo } from '../src/repo/memory.ts';
import { fakeAuth } from '../src/auth/auth.ts';
import { rules } from './helpers.ts';

/** 그 시험이 쓰지 않는 재료. 손대면 바로 던져서 잘못 쓴 것을 알린다 */
export function unused<T extends object>(name: string): T {
  return new Proxy({} as T, {
    get(_t, prop) {
      if (typeof prop === 'symbol' || prop === 'then') return undefined;
      throw new Error(`이 시험은 ${name}을(를) 쓰지 않아요 (${String(prop)})`);
    },
  });
}

export function testDeps(o: Partial<Deps> = {}): Deps {
  return {
    repo: memoryRepo(),
    auth: fakeAuth([]),
    llm: unused('llm'),
    rules,
    toss: unused('toss'),
    now: () => new Date(),
    ...o,
  };
}

type ConfirmArg = Parameters<Toss['confirm']>[0];
type CancelArg = Parameters<Toss['cancel']>[0];
type ConfirmResult = Awaited<ReturnType<Toss['confirm']>>;
type CancelResult = Awaited<ReturnType<Toss['cancel']>>;

/**
 * 부른 인자를 기록하는 가짜 토스. results에 결과를 넣어 두면 차례로 하나씩 꺼내 쓰고, 비었으면 성공이다.
 */
export function fakeToss(): Toss & {
  calls: { confirm: ConfirmArg[]; cancel: CancelArg[] };
  results: { confirm: ConfirmResult[]; cancel: CancelResult[] };
} {
  const calls = { confirm: [] as ConfirmArg[], cancel: [] as CancelArg[] };
  const results = { confirm: [] as ConfirmResult[], cancel: [] as CancelResult[] };
  return {
    calls,
    results,
    async confirm(a) {
      calls.confirm.push(structuredClone(a));
      return results.confirm.shift() ?? { ok: true, method: '카드', approvedAt: '2026-12-15T10:05:00+09:00', raw: { paymentKey: a.paymentKey, status: 'DONE' } };
    },
    async cancel(a) {
      calls.cancel.push(structuredClone(a));
      return results.cancel.shift() ?? { ok: true, raw: { paymentKey: a.paymentKey, cancelAmount: a.cancelAmount } };
    },
  };
}
