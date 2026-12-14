// 관리자 확인 (관리자 서버 함수 api/admin/* 가 맨 먼저 부른다)
// 사이트 로그인(/login/)으로 들어온 계정 가운데 profiles.role 이 'admin' 인 계정만 통과한다.
//   화면(웹사이트/admin/index.html)이 로그인 토큰을 Authorization: Bearer 머리글로 보낸다.
//   토큰은 Supabase 에 물어 확인하고, 역할은 비밀 열쇠로 profiles 에서 읽는다 (브라우저가 보낸 역할은 믿지 않는다).
// 필요한 환경 변수(Vercel): SUPABASE_URL, SUPABASE_SECRET_KEY. 없으면 열어 두지 않고 503 을 준다.
// 관리자 계정은 backend 의 npm run db:seed 가 만든다 (admin@admin.test, 비밀번호는 SEED_ADMIN_PASSWORD).
// 이 함수가 ok 를 주지 않으면 배너 승인·거절, 방문자 수, 실행 상태를 볼 수 없다.

const no = (status, message) => ({ ok: false, status, message });

/** deps 는 시험용: { env, fetch } */
export async function isAdmin(req, deps = {}) {
  const env = deps.env || process.env;
  const fetchFn = deps.fetch || fetch;
  const url = (env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const secret = (env.SUPABASE_SECRET_KEY || '').trim();
  if (!url || !secret) return no(503, '서버 설정이 아직 끝나지 않았어요');

  const header = req.headers?.authorization;
  const m = typeof header === 'string' ? /^Bearer\s+(\S+)$/i.exec(header.trim()) : null;
  if (!m) return no(401, '로그인이 필요해요');

  try {
    const u = await fetchFn(`${url}/auth/v1/user`, { headers: { apikey: secret, Authorization: `Bearer ${m[1]}` } });
    if (!u.ok) return u.status >= 500 ? no(503, '잠시 후 다시 시도해 주세요') : no(401, '로그인이 필요해요');
    const user = await u.json();
    if (!user || typeof user.id !== 'string' || !user.id) return no(401, '로그인이 필요해요');

    const p = await fetchFn(`${url}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=role,name`, {
      headers: { apikey: secret, Authorization: `Bearer ${secret}` },
    });
    if (!p.ok) return no(503, '잠시 후 다시 시도해 주세요');
    const rows = await p.json();
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row || row.role !== 'admin') return no(403, '관리자 계정으로 로그인해 주세요');
    return { ok: true, who: row.name || '관리자' };
  } catch {
    return no(503, '잠시 후 다시 시도해 주세요'); // 확인하지 못하면 통과시키지 않는다
  }
}

/** 관리자가 아니면 답을 보내고 null */
export async function requireAdmin(req, res, deps) {
  const a = await isAdmin(req, deps);
  if (!a.ok) { res.status(a.status).json({ error: 'auth', message: a.message }); return null; }
  return a;
}
