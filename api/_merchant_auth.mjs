// 상인 확인: 무료 한도가 있는 AI 함수(api/analyze, api/transcribe)가 AI 를 부르기 전에 부른다 (2026-12-15)
// 로그인 토큰을 Supabase 에 확인하고, 역할은 비밀 열쇠로 읽는다 (ads.mjs 의 supabaseWho 와 같은 방법).
import { supabaseWho } from './ads.mjs';

/** 상인(또는 관리자)이 아니면 답을 보내고 null. deps 는 시험용: { env, fetch } */
export async function requireMerchant(req, res, deps) {
  const no = (status, message) => { res.status(status).json({ error: 'auth', message }); return null; };
  let who;
  try { who = await supabaseWho({ headers: req.headers }, deps); } catch { return no(503, '로그인을 확인하지 못했어요. 잠시 뒤 다시 해 주세요'); } // 확인하지 못하면 통과시키지 않는다
  if (!who) return no(401, '상인 계정으로 로그인하면 쓸 수 있어요');
  if (!['merchant', 'admin'].includes(who.role)) return no(403, '상인 계정만 쓸 수 있어요');
  return who;
}
