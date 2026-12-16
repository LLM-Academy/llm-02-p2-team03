// /api/ads — 광고 가게 (2026-12-15). 규칙은 _ads.mjs, 여기는 Supabase store_ads 표와 로그인 확인만.
//   GET /api/ads                누구나: 오늘 광고 중인 가게 (첫 화면이 열 때마다 읽음 → 관리자가 넣으면 바로 보임)
//   GET /api/ads?view=admin     관리자: 모든 광고 + 가게 목록
//   GET /api/ads?view=merchant  상인: 끝나기 7일 안 알림
//   /api/ads?view=store-photos  가게 사진 (규칙은 _store_photos.mjs): GET 누구나 / POST {action: slot·reset} 상인
//   POST /api/ads {action}      관리자 add·approve(신청 승인)·end·extend·request-done / 상인 apply(광고 신청)·pay-confirm(광고비 결제 확인)·ask-extend·dismiss
// 표는 backend/db/008_store_ads.sql (팀원이 SQL Editor 에서 적용). 적용 전에는 첫 화면은 광고 없이, 관리자 화면은 안내.
// 필요한 환경 변수(Vercel): SUPABASE_URL, SUPABASE_SECRET_KEY (관리자 확인 _admin_auth.mjs 와 같음), TOSS_SECRET_KEY (광고비 결제, 시험 열쇠만).
// 무료 요금제 함수 수(12개) 때문에 광고는 이 함수 하나로 모두 처리한다.
import { handleAds } from './_ads.mjs';
import { tossPay } from './_ads_pay.mjs';
import { handleStorePhotos } from './_store_photos.mjs';

export const config = { maxDuration: 15 };

const settings = (env) => ({ url: (env.SUPABASE_URL || '').trim().replace(/\/+$/, ''), key: (env.SUPABASE_SECRET_KEY || '').trim() });
const noConfig = () => Object.assign(new Error('no config'), { userMessage: '서버 설정(SUPABASE_URL, SUPABASE_SECRET_KEY)이 아직 없어요' });

/** store_ads 표 (비밀 열쇠로만 읽고 쓴다: 표는 anon·authenticated 권한이 없음) */
export function supabaseStore({ env = process.env, fetch: fetchFn = fetch } = {}) {
  const { url, key } = settings(env);
  const call = async (path, init = {}) => {
    if (!url || !key) throw noConfig();
    const r = await fetchFn(`${url}/rest/v1/${path}`, {
      ...init,
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    });
    const data = await r.json().catch(() => null);
    if (!r.ok) {
      if (r.status === 404 || (data && (data.code === 'PGRST205' || data.code === '42P01' || data.code === '42703' || data.code === 'PGRST204'))) throw Object.assign(new Error('store_ads 표 없음'), { code: 'no-table' });
      throw new Error(`데이터베이스 ${r.status}`);
    }
    return data;
  };
  return {
    list: () => call('store_ads?select=*&order=id.asc&limit=1000'),
    insert: async (row) => (await call('store_ads', { method: 'POST', body: JSON.stringify(row) }))[0],
    update: async (id, patch) => (await call(`store_ads?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) }))[0],
    // 광고 신청: backend/db/010_ad_requests.sql (기다리는 것 + 결제한 것. 승인해서 끝난 신청도 있어야 상인에게 승인 소식을 알려 준다)
    requests: () => call('store_ad_requests?select=id,store_id,store_name,phone,created_at,done_at,order_id,amount,paid_at&or=(done_at.is.null,paid_at.not.is.null)&order=id.desc&limit=1000'),
    insertRequest: async (row) => (await call('store_ad_requests', { method: 'POST', body: JSON.stringify(row) }))[0],
    updateRequest: async (id, patch) => (await call(`store_ad_requests?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) }))[0],
    stores: () => call('stores?select=id,name&order=id.asc'),
  };
}

/** 사진: 저장소 thumbs 통의 stores/ 폴더(가게 사진) 또는 works/ 폴더(손님 작품, api/hit.mjs) (비밀 열쇠로만 자리를 내주고 지운다) */
export function supabasePhotos({ env = process.env, fetch: fetchFn = fetch, folder = 'stores' } = {}) {
  const { url, key } = settings(env);
  const call = async (method, path, body) => {
    if (!url || !key) throw noConfig();
    const r = await fetchFn(`${url}/storage/v1/object/${path}`, { method, headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`저장소 ${r.status}`);
    return r.json();
  };
  return {
    /** 이름이 꼭 같은 사진 하나 → { name, type, size } | null */
    find: async (name) => {
      const f = (await call('POST', 'list/thumbs', { prefix: folder, search: name, limit: 10 })).find((x) => x.name === name);
      return f ? { name, type: f.metadata && f.metadata.mimetype, size: f.metadata && f.metadata.size } : null;
    },
    list: async () => (await call('POST', 'list/thumbs', { prefix: folder, limit: 1000, sortBy: { column: 'created_at', order: 'desc' } }))
      .map((f) => ({ name: f.name, type: f.metadata && f.metadata.mimetype, size: f.metadata && f.metadata.size })),
    sign: async (name) => {
      const d = await call('POST', `upload/sign/thumbs/${folder}/${name}`, {});
      return { path: `${folder}/${name}`, token: new URL(d.url, 'http://x').searchParams.get('token') };
    },
    remove: (names) => call('DELETE', 'thumbs', { prefixes: names.map((n) => `${folder}/${n}`) }),
    url: (name) => `${url}/storage/v1/object/public/thumbs/${folder}/${name}`,
  };
}

/** 로그인 토큰 → { role, storeId } (토큰은 Supabase 에 확인, 역할은 비밀 열쇠로 profiles 에서. 브라우저가 보낸 역할은 믿지 않음) */
export async function supabaseWho(input, { env = process.env, fetch: fetchFn = fetch } = {}) {
  const m = /^Bearer\s+(\S+)$/i.exec(String((input.headers || {}).authorization || '').trim());
  if (!m) return null;
  const { url, key } = settings(env);
  if (!url || !key) throw noConfig();
  const u = await fetchFn(`${url}/auth/v1/user`, { headers: { apikey: key, Authorization: `Bearer ${m[1]}` } });
  if (u.status >= 500 || u.status === 429) throw new Error(`로그인 확인 ${u.status}`); // 잠깐 멈춤 → 503. 401 로 답하면 관리자 화면이 로그아웃한다 (_admin_auth.mjs 와 같게)
  if (!u.ok) return null;
  const user = await u.json().catch(() => null);
  if (!user || typeof user.id !== 'string' || !user.id) return null;
  const p = await fetchFn(`${url}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=role,store_id`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
  if (!p.ok) throw new Error('profiles');
  const rows = await p.json().catch(() => []);
  const row = Array.isArray(rows) ? rows[0] : null;
  return row ? { role: row.role, storeId: row.store_id || null } : { role: 'customer', storeId: null };
}

export default async function handler(req, res) {
  const input = { method: req.method, url: req.url, body: req.body, headers: req.headers };
  const who = (i) => supabaseWho(i);
  const photos = new URL(req.url || '/', 'http://x').searchParams.get('view') === 'store-photos';
  const out = photos ? await handleStorePhotos(input, { photos: supabasePhotos(), who }) : await handleAds(input, { store: supabaseStore(), who, toss: tossPay() });
  res.setHeader('Cache-Control', 'no-store'); // 넣고 끝낸 것이 바로 보이게
  res.status(out.status).json(out.body);
}
