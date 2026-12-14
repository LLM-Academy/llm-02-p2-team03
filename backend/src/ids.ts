import { randomInt } from 'node:crypto';

/** 헷갈리는 글자(I, O, 0, 1)를 뺀 대문자·숫자 */
export const ID_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** prefix + ID_CHARS에서 고른 length자. 견적(Q)·주문(O)·주문 줄(I) 번호가 같이 쓴다 */
export function randomId(prefix: string, length: number): string {
  let id = prefix;
  for (let i = 0; i < length; i++) id += ID_CHARS[randomInt(ID_CHARS.length)];
  return id;
}
