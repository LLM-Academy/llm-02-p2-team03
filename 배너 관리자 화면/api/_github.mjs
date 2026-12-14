// 관리자 서버 함수용 깃허브 연결. 열쇠는 Vercel 환경변수 BANNER_ADMIN_TOKEN 에만 둔다
// (이 저장소만, Actions: Read and write 인 Fine-grained 열쇠. 화면 코드·채팅에 적지 않기)
export const REPO = process.env.BANNER_REPO || 'LLM-Academy/llm-02-p2-team03';

export function hasToken() { return Boolean((process.env.BANNER_ADMIN_TOKEN || '').trim()); }

export async function gh(path, init = {}, fetchFn = fetch) {
  const token = (process.env.BANNER_ADMIN_TOKEN || '').trim();
  // 열쇠가 없어도 읽기(GET)는 공개 저장소라 열쇠 없이 한다: 관리자 페이지가 상태·비교를 보여 줄 수 있게 (2026-12-14). 승인·다시 만들기(쓰기)는 열쇠가 있어야 함
  const read = !init.method || init.method === 'GET';
  if (!token && !read) throw Object.assign(new Error('깃허브 열쇠(BANNER_ADMIN_TOKEN)가 아직 설정되지 않았어요'), { status: 503 });
  const res = await fetchFn(`https://api.github.com${path}`, {
    ...init,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'keunjang-admin',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  if (res.status === 204) return null;
  const text = await res.text();
  if (!res.ok) {
    if (!token) throw Object.assign(new Error(`깃허브를 열쇠 없이 읽지 못했어요 (${res.status}, 한 시간에 60번까지). 깃허브 열쇠(BANNER_ADMIN_TOKEN)를 넣으면 풀려요`), { status: 502 });
    const why = res.status === 401 ? '깃허브 열쇠가 틀렸거나 만료됐어요' : res.status === 403 || res.status === 404 ? '깃허브 열쇠에 이 저장소 Actions 권한이 없어요' : '깃허브가 거절했어요';
    throw Object.assign(new Error(`${why} (${res.status})`), { status: res.status === 404 ? 404 : 502, detail: text.slice(0, 200) });
  }
  return text ? JSON.parse(text) : null;
}
