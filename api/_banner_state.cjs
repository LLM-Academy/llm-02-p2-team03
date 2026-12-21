// 배너 승인 상태 판단 (2026-12-14 사용자 결정: 깃허브 승인 없애고 관리자 페이지에서 승인·거절)
// 깃허브 실행 '배너 만들기'(banner-weekly.yml)가 미리보기와 올릴 묶음(banner-site-<회차>)을 남기고 끝나면,
// 관리자 페이지가 '배너 올리기'(banner-publish.yml)를 승인/거절로 깨운다. 그 실행 이름이 '배너 승인 <실행번호>' / '배너 거절 <실행번호>'.
// 이 파일은 깃허브 실행(.github/scripts/banner-issues.cjs)과 관리자 서버 함수(api/admin/*) 둘 다 쓴다. 바깥 연결 없이 판단만 한다.

const CYCLE_ANCHOR = '2026-12-14'; // 자동 이미지 생성 에이전트/scripts/lib.mjs 와 같아야 함 (테스트가 확인)
const CYCLE_DAYS = 3;
const WAIT_HOURS = 48; // 2일 넘게 승인·거절이 없으면 지난 것으로 보고 새로 만든다 (12/11 사용자 결정)
const ARTIFACT_PREFIX = 'banner-site';

/** 한국 시간 날짜 'YYYY-MM-DD' */
const kstDay = (now = new Date()) => new Date(new Date(now).getTime() + 9 * 3600_000).toISOString().slice(0, 10);
const dayMs = (d) => Date.parse(`${d}T00:00:00Z`);
const addDays = (d, n) => new Date(dayMs(d) + n * 86400_000).toISOString().slice(0, 10);
/** 그 날짜가 든 회차의 첫날 */
function periodStart(day) {
  const n = Math.round((dayMs(day) - dayMs(CYCLE_ANCHOR)) / 86400_000);
  return addDays(CYCLE_ANCHOR, Math.floor(n / CYCLE_DAYS) * CYCLE_DAYS);
}
const nextPeriod = (day) => addDays(periodStart(day), CYCLE_DAYS);

/** 올릴 묶음 이름 → 회차. 예전 이름 'banner-site'(회차 없음)는 실행한 날의 회차 */
function artifactWeek(name, runCreatedAt) {
  if (name === ARTIFACT_PREFIX) return periodStart(kstDay(runCreatedAt));
  const m = /^banner-site-(\d{4}-\d{2}-\d{2})$/.exec(name || '');
  return m ? m[1] : null;
}

/** '배너 올리기' 실행 이름에서 결정 읽기 */
function parseDecision(run) {
  const m = /^배너 (승인|거절) (\d+)/.exec(run.display_title || run.name || '');
  if (!m) return null;
  return { action: m[1] === '승인' ? 'approve' : 'reject', runId: Number(m[2]), at: run.created_at, status: run.status, conclusion: run.conclusion, id: run.id, url: run.html_url };
}

/** 몇 칸만 다시 만드는 '배너 만들기' 실행 이름에서 원본 위치와 칸 읽기 ('배너 다시 만들기 preview:season,diy', 2026-12-17). 아니면 null */
function parseRedoTitle(title) {
  const m = /^배너 다시 만들기 (preview|live):([a-z,]+)$/.exec(title || '');
  return m ? { from: m[1], slots: m[2].split(',').filter(Boolean) } : null;
}

/**
 * 몇 칸만 다시 만들 때 나머지 칸을 어디서 가져올지 (2026-12-17).
 * 승인을 기다리는 배너 → 이번 회차 사이트 → 이번 회차 미리보기(취소했거나 다시 만들기가 실패한 뒤). 없으면 null = 7칸 모두 새로.
 * 전에는 기다리는 배너가 없으면 늘 사이트에서 가져와, 사이트가 지난 회차면 안 고른 칸까지 새로 만들었다
 */
function redoSource({ period, waiting, live, preview }) {
  if (waiting) return 'preview';
  if (live?.week === period) return 'live';
  return preview?.week === period ? 'preview' : null;
}

/** 결정이 '살아 있는지': 끝나지 않았거나 성공. 실패한 승인은 결정 안 한 것으로 (다시 누를 수 있게) */
const liveDecision = (d) => d && (d.status !== 'completed' || d.conclusion === 'success');

/**
 * 만든 배너들의 상태.
 * made: [{ runId, week, createdAt, url, number }]  (배너 만들기 성공 + 올릴 묶음이 남아 있는 실행)
 * publishRuns: '배너 올리기' 실행 목록 (깃허브 API 그대로)
 * liveWeek: 지금 웹에 올라가 있는 회차
 * 돌려줌 (replaced = 더 나중 배너를 이미 승인함): 각 made 에 state: 'live'(웹에 올라감) | 'waiting'(승인 기다림) | 'expired'(2일 지남) | 'rejected' | 'approved'(올리는 중·올림) | 'old'(지난 회차)
 */
const ROLLED_BACK_MIN = 2; // 올리기 실행은 1분 안에 끝남 (12/14 #5: 36초). 끝났는데도 웹이 다른 회차면 되돌린 것
function classify({ made = [], publishRuns = [], liveWeek = null, now = new Date() }) {
  const decisions = new Map();
  for (const r of publishRuns) {
    const d = parseDecision(r);
    if (!d) continue;
    const prev = decisions.get(d.runId);
    if (!prev || Date.parse(d.at) > Date.parse(prev.at)) decisions.set(d.runId, d);
  }
  const period = periodStart(kstDay(now));
  return made
    .slice()
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .map((m) => {
      const d = decisions.get(m.runId);
      const live = liveDecision(d) ? d : null;
      let state;
      if (live && live.action === 'reject') state = 'rejected';
      else if (live && live.action === 'approve' && liveWeek === m.week) state = 'live';
      // 승인해서 올렸는데 지금 웹이 다른 회차면(관리자가 되돌림, 2026-12-14 밤): 다시 승인을 기다린다. 올리기 실행이 안 끝났거나 누른 지 2분 안이면 아직 올리는 중으로 본다
      else if (live && live.action === 'approve' && !(d.status === 'completed' && liveWeek && now - Date.parse(d.at) > ROLLED_BACK_MIN * 60_000)) state = 'approved';
      else if (m.week !== period) state = 'old';
      else if (now - Date.parse(m.createdAt) > WAIT_HOURS * 3600_000) state = 'expired';
      else state = 'waiting';
      return { ...m, state, decision: d || null };
    })
    // 같은 회차에서 더 나중에 만든 배너를 이미 승인했으면, 그 앞 배너는 끝난 것이다.
    // 안 그러면 '2일 넘게 결정하지 않은 배너 [그래도 승인]'으로 떠서, 누르면 새 배너를 옛것이 덮는다 (2026-12-15 점검)
    .map((m, i, all) => (['waiting', 'expired'].includes(m.state) && all.slice(0, i).some((n) => n.week === m.week && ['live', 'approved'].includes(n.state)) ? { ...m, state: 'replaced' } : m));
}

/**
 * 자동 실행(예약·Cloudflare 깨우기)이 새로 만들지 말아야 하는지.
 * - 이 회차 배너가 승인을 기다리는 중이면: 만들지 않음 (관리자가 볼 때까지)
 * - 오늘 거절했으면: 만들지 않음 (다음 날 새벽에 새로 만듦, 12/12 사용자 결정)
 * - 승인해서 올리는 중이면: 만들지 않음
 * 돌려줌: null(만들어도 됨) 또는 { reason, item }
 */
function skipReason({ made, publishRuns, liveWeek, now = new Date() }) {
  const period = periodStart(kstDay(now));
  if (liveWeek === period) return { reason: 'live', item: null };
  const items = classify({ made, publishRuns, liveWeek, now }).filter((m) => m.week === period);
  const busy = items.find((m) => m.state === 'waiting' || m.state === 'approved');
  if (busy) return { reason: busy.state, item: busy };
  const rejectedToday = items.find((m) => m.state === 'rejected' && kstDay(m.decision.at) === kstDay(now));
  if (rejectedToday) return { reason: 'rejected', item: rejectedToday };
  return null;
}

/**
 * 깃허브에서 만든 배너(made)와 결정(publishRuns)을 모은다.
 * get(path) → 깃허브 API JSON. (깃허브 실행: github.request, 관리자 함수: fetch)
 */
async function gather(get, { repo, now = new Date(), days = 4, excludeRunId = null } = {}) {
  const since = new Date(now.getTime() - days * 86400_000).toISOString().slice(0, 10);
  const q = `per_page=30&created=${encodeURIComponent(`>=${since}`)}`;
  // 세 가지 목록은 서로 상관이 없어 한꺼번에 읽는다 (관리자 화면이 늦게 뜨던 것, 2026-12-15)
  const [weekly, artifacts, published] = await Promise.all([
    get(`/repos/${repo}/actions/workflows/banner-weekly.yml/runs?${q}`),
    get(`/repos/${repo}/actions/artifacts?per_page=100`),
    Promise.resolve(get(`/repos/${repo}/actions/workflows/banner-publish.yml/runs?${q}`)).catch(() => null), // 아직 '배너 올리기' 실행이 없으면
  ]);
  const runs = new Map((weekly.workflow_runs || []).map((r) => [r.id, r]));
  const made = [];
  // 성공한 실행 + 예전 방식(깃허브 승인)의 실행도 올릴 묶음이 있으면 포함:
  //   승인을 기다리던 것(waiting), 깃허브 승인을 없애며 취소한 것(cancelled, 2026-12-14 #11). 만들다 취소된 것은 묶음이 없어 빠진다
  // 묶음 목록에서 거꾸로 실행을 찾는다: 예약이 30분마다 돌면 '최근 실행 30개'가 하루도 안 돼서 기다리는 배너를 놓쳤다 (2026-12-15 점검)
  const arts = artifacts.artifacts || [];
  const seen = new Set();
  for (const art of arts) {
    const id = art.workflow_run && art.workflow_run.id;
    if (!id || art.expired || seen.has(id) || id === excludeRunId || !artifactWeek(art.name, art.created_at) || String(art.created_at).slice(0, 10) < since) continue;
    seen.add(id);
    const run = runs.get(id) || await get(`/repos/${repo}/actions/runs/${id}`);
    if (run.conclusion === 'success' || run.conclusion === 'cancelled' || run.status === 'waiting') made.push({ runId: run.id, number: run.run_number, week: artifactWeek(art.name, run.created_at), createdAt: run.created_at, url: run.html_url });
  }
  const publishRuns = published?.workflow_runs || [];
  return { made, publishRuns };
}

module.exports = { gather, CYCLE_ANCHOR, CYCLE_DAYS, WAIT_HOURS, ARTIFACT_PREFIX, kstDay, addDays, periodStart, nextPeriod, artifactWeek, parseDecision, parseRedoTitle, redoSource, classify, skipReason };
