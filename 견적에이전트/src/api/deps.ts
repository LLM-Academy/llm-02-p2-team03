import { HttpError, type Deps } from '../http/app.ts';
import { createClient } from '@supabase/supabase-js';
import { loadRules } from '../data.ts';
import { supabaseRepo } from '../repo/supabase.ts';
import { supabaseAuth } from '../auth/auth.ts';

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

export function realDeps(env: NodeJS.ProcessEnv = process.env): Deps {
  // SUPABASE_URL과 SUPABASE_SECRET_KEY가 둘 다 있으면 같은 클라이언트로 repo·auth를 만든다. 없으면 자리 표시.
  const url = env.SUPABASE_URL;
  const key = env.SUPABASE_SECRET_KEY;
  const sb = url && key
    ? createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
    : undefined;
  return {
    repo: sb ? supabaseRepo(sb) : notReady(),
    auth: sb ? supabaseAuth(sb) : notReady(),
    llm: notReady(),
    rules: loadRules(),
    now: () => new Date(),
  };
}
