// 방문자 수 저장소: Upstash Redis (Vercel → Storage/Marketplace 에서 무료로 연결하면 환경변수가 자동으로 들어온다)
// 이름이 둘 중 하나로 들어온다: KV_REST_API_URL/KV_REST_API_TOKEN 또는 UPSTASH_REDIS_REST_URL/UPSTASH_REDIS_REST_TOKEN
const url = () => (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '').trim().replace(/\/+$/, '');
const token = () => (process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();

export function hasRedis() { return Boolean(url() && token()); }

/** 명령 여러 개를 한 번에. 예) [['INCR','pv:2026-12-14'], ['PFCOUNT','uv:2026-12-14']] → 결과 배열 */
export async function redis(commands, fetchFn = fetch) {
  if (!hasRedis()) throw Object.assign(new Error('방문자 저장소(Upstash Redis)가 아직 연결되지 않았어요'), { status: 503 });
  const res = await fetchFn(`${url()}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands),
  });
  if (!res.ok) throw Object.assign(new Error(`방문자 저장소가 답하지 않아요 (${res.status})`), { status: 502 });
  const out = await res.json();
  return out.map((r) => (r && 'result' in r ? r.result : null));
}
