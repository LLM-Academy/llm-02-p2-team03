import type { SupabaseClient } from '@supabase/supabase-js';
import type { User } from '../types.ts';

export interface Auth { verify(token?: string): Promise<User | null> }

/** 테스트용: 토큰이 회원 id와 같으면 그 회원을 돌려준다. */
export function fakeAuth(users: User[]): Auth {
  return {
    async verify(token) {
      if (!token) return null;
      return users.find(u => u.id === token) ?? null;
    },
  };
}

/**
 * Supabase 로그인 토큰을 확인하고 profiles에서 역할·가게·이름을 읽는다.
 * 토큰을 확인하지 못하거나 profiles 줄이 없으면 null(→ 401).
 */
export function supabaseAuth(sb: SupabaseClient): Auth {
  return {
    async verify(token) {
      if (!token) return null;
      const { data, error } = await sb.auth.getUser(token);
      if (error || !data?.user) return null;
      const { data: p, error: pe } = await sb.from('profiles').select('role, store_id, name').eq('id', data.user.id).maybeSingle();
      if (pe) throw new Error(`회원 정보 읽기 실패: ${pe.message}`);
      if (!p) return null;
      const row = p as { role: User['role']; store_id: string | null; name: string };
      const user: User = { id: data.user.id, role: row.role, name: row.name };
      if (row.store_id) user.storeId = row.store_id;
      return user;
    },
  };
}
