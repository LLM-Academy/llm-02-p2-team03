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
