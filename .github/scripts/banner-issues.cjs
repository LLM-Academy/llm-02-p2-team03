// 배너 자동 실행의 알림과 '다시 만들지 않기' 판단 (2026-12-12, 12-14 관리자 페이지 승인으로 바꿈)
// banner-weekly.yml · banner-publish.yml 의 actions/github-script 단계에서 부른다:
//   const h = require(`${process.env.GITHUB_WORKSPACE}/.github/scripts/banner-issues.cjs`);
//   await h.skipCheck({ github, context, core, liveWeek })
// - 실패하면: '배너 만들기 실패 · <날짜>' 이슈를 열고(이미 있으면 댓글), 팀원 모두 GitHub 알림을 받는다.
// - 승인 대기면: '배너 승인 대기 · <회차> 회차' 이슈를 연다. 관리자 페이지에서 승인(올림)·거절하면 닫는다.
// - 자동 실행은: 이 회차가 승인을 기다리는 중이거나, 오늘 거절했으면 새로 만들지 않는다 (판단은 api/_banner_state.cjs).

const state = require('../../api/_banner_state.cjs');
const ADMIN_URL = 'https://axaa-three.vercel.app/admin/';
const FAIL_TITLE = (day) => `배너 만들기 실패 · ${day}`;
const WAIT_TITLE = (week) => `배너 승인 대기 · ${week} 회차`;
const WAIT_PREFIX = '배너 승인 대기 · ';

/** 한국 시간 날짜 'YYYY-MM-DD' */
const kstDay = state.kstDay;
/** 한국 시간 그날 0시 (UTC ISO) */
const kstMidnightIso = (now = new Date()) => new Date(Date.parse(`${kstDay(now)}T00:00:00Z`) - 9 * 3600_000).toISOString();
const runUrl = (context, id = context.runId) => `${context.serverUrl}/${context.repo.owner}/${context.repo.repo}/actions/runs/${id}`;

async function openIssues(github, context, prefixOrTitle, exact = true) {
  const { owner, repo } = context.repo;
  const list = await github.paginate(github.rest.issues.listForRepo, { owner, repo, state: 'open', per_page: 100 });
  return list.filter((i) => !i.pull_request && (exact ? i.title === prefixOrTitle : i.title.startsWith(prefixOrTitle)));
}

/** 같은 제목의 열린 이슈가 있으면 댓글, 없으면 새로 연다 */
async function openOrComment({ github, context, title, body, comment }) {
  const { owner, repo } = context.repo;
  const [found] = await openIssues(github, context, title);
  if (found) {
    await github.rest.issues.createComment({ owner, repo, issue_number: found.number, body: comment ?? body });
    return { number: found.number, created: false };
  }
  const { data } = await github.rest.issues.create({ owner, repo, title, body });
  return { number: data.number, created: true };
}

async function closeWith({ github, context, issues, body }) {
  const { owner, repo } = context.repo;
  for (const i of issues) {
    await github.rest.issues.createComment({ owner, repo, issue_number: i.number, body });
    await github.rest.issues.update({ owner, repo, issue_number: i.number, state: 'closed' });
  }
  return issues.length;
}

/** 배너 만들기가 실패했을 때 */
async function notifyFailure({ github, context, core, now = new Date() }) {
  const day = kstDay(now);
  const url = runUrl(context);
  const r = await openOrComment({
    github, context, title: FAIL_TITLE(day),
    body: `배너 자동 실행이 실패했어요. 웹 배너는 지난 회차 그대로예요.\n\n- 실행 기록: ${url}\n- 예약 실행이 30분 뒤 다시 시도해요(밤 11시 반까지). 관리자 페이지의 [지금 새로 만들기]로도 돼요. 계속 실패하면 실행 기록의 빨간 단계를 확인해 주세요.\n- 열쇠 문제면 Actions 의 '열쇠 확인'을 돌려 보세요.`,
    comment: `또 실패했어요: ${url}`,
  });
  core?.notice?.(`실패 알림 이슈 #${r.number}`);
  return r;
}

/** 미리보기를 올리고 승인을 기다릴 때 */
async function notifyWaiting({ github, context, core, week, previewUrl }) {
  const r = await openOrComment({
    github, context, title: WAIT_TITLE(week),
    body: `새 배너(${week} 회차)가 승인을 기다려요. 승인해야 웹 배너가 바뀌어요.\n\n- 미리보기: ${previewUrl}\n- 승인·거절: 관리자 페이지 ${ADMIN_URL}\n- 거절하면 그날은 다시 만들지 않고, 다음 날 새벽에 새로 만들어요.\n- 2일 안에 결정하지 않으면 다음 자동 실행이 새로 만들어요.`,
    comment: `다시 만들어 승인을 기다려요: ${runUrl(context)}`,
  });
  core?.notice?.(`승인 대기 이슈 #${r.number}`);
  return r;
}

/** 관리자가 결정했을 때 승인 대기 이슈를 닫는다. result: 'published' | 'late'(회차가 지나 안 올림) | 'rejected' */
async function closeWaiting({ github, context, week, result }) {
  const issues = await openIssues(github, context, WAIT_TITLE(week));
  const body = { published: `웹에 올렸어요: ${runUrl(context)}`, late: `회차가 지나서 올리지 않았어요: ${runUrl(context)}`, rejected: `관리자가 거절했어요. 그날은 다시 만들지 않고 다음 날 새벽에 새로 만들어요: ${runUrl(context)}` }[result] || runUrl(context);
  return closeWith({ github, context, issues, body });
}

/**
 * 자동 실행이 새로 만들지 말아야 하는지 (승인 대기 중 · 승인해서 올리는 중 · 오늘 거절 · 이미 웹에 올림).
 * 돌려줌: null(만들어도 됨) 또는 { reason, item }
 */
async function skipCheck({ github, context, core, liveWeek = null, now = new Date() }) {
  const repo = `${context.repo.owner}/${context.repo.repo}`;
  const get = async (p) => (await github.request(`GET ${p}`)).data;
  const { made, publishRuns } = await state.gather(get, { repo, now, excludeRunId: context.runId });
  const skip = state.skipReason({ made, publishRuns, liveWeek, now });
  // 이 배너를 이미 자동 검사에 보낸 적이 있는지 (걸린 배너를 30분마다 또 보내지 않게)
  if (skip?.item) skip.tried = autoTried(publishRuns, skip.item.runId);
  if (skip) {
    const why = { live: '이 회차 배너는 이미 웹에 올라가 있어요', waiting: '이 회차 배너가 관리자 승인을 기다리는 중이에요', approved: '승인한 배너를 올리는 중이에요', rejected: '오늘 거절해서 다시 만들지 않아요. 다음 날 새벽에 새로 만들어요' }[skip.reason];
    core?.notice?.(`${why}${skip.item ? ` (실행 #${skip.item.number})` : ''}. 바로 다시 만들려면 Run workflow 로 손으로 돌려요.`);
  }
  return skip;
}

/**
 * 이 배너를 자동 검사에 또 보내지 않아도 되는지. 도는 중·통과한 시도가 있거나, 3번 실패했으면 그만 (2026-12-14:
 * 첫 시도가 검사 프로그램 오류로 멈춘 일이 있어서, 한 번 실패로 끝내지 않고 3번까지)
 */
function autoTried(publishRuns, runId) {
  const mine = publishRuns.filter((r) => /^배너 승인 (\d+)/.exec(r.display_title || '')?.[1] === String(runId) && /자동/.test(r.display_title || ''));
  return mine.some((r) => r.status !== 'completed' || r.conclusion === 'success') || mine.filter((r) => r.conclusion === 'failure').length >= 3;
}

/**
 * 승인을 기다리는 배너를 자동 검사에 한 번 보낸다 (2026-12-14 사용자 요청: 손으로 안 하고 최대한 자동으로).
 * banner-publish.yml 을 by=자동 으로 깨우면 자동 검사를 통과한 것만 올린다. 이미 보낸 적이 있으면(걸렸던 것) 다시 보내지 않는다.
 */
async function autoApproveWaiting({ github, context, core, skip, ref = 'main' }) {
  if (!skip || skip.reason !== 'waiting' || !skip.item || skip.tried) return false;
  await github.rest.actions.createWorkflowDispatch({ ...context.repo, workflow_id: 'banner-publish.yml', ref, inputs: { run_id: String(skip.item.runId), action: 'approve', by: '자동' } });
  core?.notice?.(`승인을 기다리던 ${skip.item.week} 회차 배너(실행 #${skip.item.number})를 자동 검사에 보냈어요. 통과하면 웹에 올라가요.`);
  return true;
}

module.exports = { autoTried, autoApproveWaiting, kstDay, kstMidnightIso, notifyFailure, notifyWaiting, closeWaiting, skipCheck, ADMIN_URL, FAIL_TITLE, WAIT_TITLE };
