// 관리자 서버 함수용 깃허브 연결. 열쇠는 Vercel 환경변수 BANNER_ADMIN_TOKEN 에만 둔다
// (이 저장소만, Actions: Read and write 인 Fine-grained 열쇠. 화면 코드·채팅에 적지 않기)
export const REPO = process.env.BANNER_REPO || 'LLM-Academy/llm-02-p2-team03';

export function hasToken() { return Boolean((process.env.BANNER_ADMIN_TOKEN || '').trim()); }

export async function gh(path, init = {}, fetchFn = fetch) {
  const token = (process.env.BANNER_ADMIN_TOKEN || '').trim();
  if (!token) throw Object.assign(new Error('깃허브 열쇠(BANNER_ADMIN_TOKEN)가 아직 설정되지 않았어요'), { status: 503 });
  const res = await fetchFn(`https://api.github.com${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'keunjang-admin',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  if (res.status === 204) return null;
  const text = await res.text();
  if (!res.ok) {
    const why = res.status === 401 ? '깃허브 열쇠가 틀렸거나 만료됐어요' : res.status === 403 || res.status === 404 ? '깃허브 열쇠에 이 저장소 Actions 권한이 없어요' : '깃허브가 거절했어요';
    throw Object.assign(new Error(`${why} (${res.status})`), { status: res.status === 404 ? 404 : 502, detail: text.slice(0, 200) });
  }
  return text ? JSON.parse(text) : null;
}
