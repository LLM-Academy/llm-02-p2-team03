// 배너 깨우기 (Cloudflare Worker, 무료 예약)
// 깃허브 예약 실행(schedule)은 붐비면 늦거나 소리 없이 빠진다 (2026-12-14 새벽 5·7시 실행이 아예 안 돎).
// 그래서 Cloudflare 예약(Cron Trigger)이 정해진 시각에 깃허브 '배너 만들기' 실행을 깨운다 (2026-12-14 사용자 결정: B).
// - 깨우기만 한다. 새 회차인지, 이미 올렸는지, 오늘 거절했는지는 깃허브 실행이 스스로 보고 바로 끝낸다.
// - auto=true 로 깨워서 깃허브 쪽은 예약 실행과 똑같이 다룬다 (오늘 거절한 회차는 다시 만들지 않음).
// - 열쇠 GH_TOKEN: 이 저장소의 Actions 만 '읽기·쓰기'로 누를 수 있는 깃허브 열쇠. 코드·채팅에 적지 않는다.
//   깃허브 Secrets 의 BANNER_WAKE_TOKEN 을 banner-wake-deploy.yml 이 이 워커의 비밀값으로 넣는다.

export const DEFAULTS = { REPO: 'LLM-Academy/llm-02-p2-team03', WORKFLOW: 'banner-weekly.yml', REF: 'main' };

/** 깃허브 '배너 만들기' 실행을 깨운다. 실패하면 이유를 담아 throw (Cloudflare 로그에 남음) */
export async function wake(env, fetchFn = fetch) {
  const token = String(env.GH_TOKEN || '').trim();
  if (!token) throw new Error('GH_TOKEN(깃허브 열쇠)이 없어요. 깃허브 Secrets 에 BANNER_WAKE_TOKEN 을 넣고 banner-wake-deploy 를 다시 돌려 주세요.');
  const repo = env.REPO || DEFAULTS.REPO;
  const workflow = env.WORKFLOW || DEFAULTS.WORKFLOW;
  const url = `https://api.github.com/repos/${repo}/actions/workflows/${workflow}/dispatches`;
  const res = await fetchFn(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'keunjang-banner-wake',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ ref: env.REF || DEFAULTS.REF, inputs: { auto: 'true' } }),
  });
  if (res.status === 204) return { ok: true };
  const text = (await res.text().catch(() => '')).slice(0, 300);
  const why = res.status === 401 ? '열쇠가 틀렸거나 만료됐어요'
    : res.status === 403 || res.status === 404 ? '열쇠에 이 저장소 Actions 쓰기 권한이 없어요'
    : res.status === 422 ? '실행 설정(auto 입력)이 아직 main 에 없어요'
    : '깃허브가 거절했어요';
  throw new Error(`배너 깨우기 실패 (${res.status}): ${why}. ${text}`);
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(wake(env).then(() => console.log(`깨움 ${event.cron}`)));
  },
};
