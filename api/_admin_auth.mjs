// 관리자 확인 (관리자 서버 함수 api/admin/* 가 맨 먼저 부른다)
// ── 로그인 담당 팀원에게 ──────────────────────────────────────────
// 지금은 '임시 관리자 비밀번호' 하나로 확인한다 (Vercel 환경변수 ADMIN_PASSWORD, 화면이 x-admin-key 머리글로 보냄).
// 로그인(특정 계정만 관리자)을 붙일 때는 이 파일의 isAdmin 만 바꾸면 된다:
//   예) 로그인 쿠키·토큰을 확인해서 관리자 계정이면 { ok: true, who: '계정 이름' } 을 돌려준다.
//   관리자 화면(웹사이트/admin/index.html)의 adminHeaders() 도 같이 바꾼다.
// 이 함수가 ok 를 주지 않으면 배너 승인·거절, 방문자 수, 실행 상태를 볼 수 없다.
// ────────────────────────────────────────────────────────────────
import { timingSafeEqual, createHash } from 'node:crypto';

const digest = (s) => createHash('sha256').update(String(s)).digest();

export function isAdmin(req) {
  const pass = (process.env.ADMIN_PASSWORD || '').trim();
  if (!pass) return { ok: false, status: 503, message: '관리자 비밀번호(ADMIN_PASSWORD)가 아직 설정되지 않았어요' };
  const given = req.headers['x-admin-key'];
  if (typeof given !== 'string' || !given) return { ok: false, status: 401, message: '로그인이 필요해요' };
  if (!timingSafeEqual(digest(given), digest(pass))) return { ok: false, status: 401, message: '비밀번호가 맞지 않아요' };
  return { ok: true, who: '관리자' };
}

/** 관리자가 아니면 답을 보내고 false */
export function requireAdmin(req, res) {
  const a = isAdmin(req);
  if (!a.ok) { res.status(a.status).json({ error: 'auth', message: a.message }); return null; }
  return a;
}
