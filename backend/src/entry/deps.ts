import { HttpError, type Deps } from '../http/app.ts';
import type { LlmClient } from '../agent/run.ts';
import { createLlmClient } from '../agent/client.ts';
import { createClient } from '@supabase/supabase-js';
import { loadRules } from '../data.ts';
import { supabaseRepo } from '../repo/supabase.ts';
import { supabaseAuth } from '../auth/auth.ts';
import { createToss, type Toss } from '../shop/toss.ts';

/**
 * 아직 연결되지 않은 재료의 자리 표시. 만들 때는 아무 일도 없고, 멤버에 손대는 순간 503을 던진다.
 * Task 4에서 repo·auth를 진짜(supabaseRepo/supabaseAuth)로 바꿀 때 이 자리만 갈아 끼운다.
 */
export function notReady<T extends object>(): T {
  return new Proxy({} as T, {
    get(_t, prop) {
      // await/JSON 등이 then·toJSON 같은 칸을 살짝 볼 수 있으니 문자열이 아닌 칸은 조용히 넘긴다
      if (typeof prop === 'symbol' || prop === 'then') return undefined;
      throw new HttpError(503, '서버 설정이 아직 끝나지 않았어요');
    },
  });
}

export type LazyLlm = LlmClient & { ready(): Promise<void> };

/**
 * LLM 클라이언트를 처음 쓸 때 만든다. 열쇠가 없어도 health나 대화가 아닌 경로는 돈다.
 * 만들지 못하면 ready()와 create()가 503을 던진다. 실패는 기억하지 않아 다음 요청에서 다시 해 본다.
 */
export function lazyLlm(make: () => Promise<LlmClient>): LazyLlm {
  let made: Promise<LlmClient> | undefined;
  const get = (): Promise<LlmClient> => {
    made ??= make().catch((e: unknown) => {
      made = undefined;
      console.error('[llm] 클라이언트를 만들지 못했어요:', e instanceof Error ? e.message : e);
      throw new HttpError(503, '서버 설정이 아직 끝나지 않았어요');
    });
    return made;
  };
  return {
    async ready() { await get(); },
    beta: { messages: { create: async params => (await get()).beta.messages.create(params) } },
  };
}

/** 토스 비밀 열쇠가 없거나 테스트 열쇠(test_)가 아니면 자리 표시(쓰면 503). 열쇠 값은 로그에 남기지 않는다 */
function realToss(secretKey: string | undefined): Toss {
  if (!secretKey) return notReady();
  try {
    return createToss({ secretKey });
  } catch (e) {
    console.error('[toss] 결제 클라이언트를 만들지 못했어요:', e instanceof Error ? e.message : e);
    return notReady();
  }
}

export function realDeps(env: NodeJS.ProcessEnv = process.env): Deps & { llm: LazyLlm } {
  // SUPABASE_URL과 SUPABASE_SECRET_KEY가 둘 다 있으면 같은 클라이언트로 repo·auth를 만든다. 없으면 자리 표시.
  const url = env.SUPABASE_URL;
  const key = env.SUPABASE_SECRET_KEY;
  const sb = url && key
    ? createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
    : undefined;
  return {
    repo: sb ? supabaseRepo(sb) : notReady(),
    auth: sb ? supabaseAuth(sb) : notReady(),
    llm: lazyLlm(() => createLlmClient(env)),
    rules: loadRules(),
    toss: realToss(env.TOSS_SECRET_KEY),
    now: () => new Date(),
  };
}
