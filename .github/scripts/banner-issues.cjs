// 배너 자동 실행의 알림과 '거절한 회차 다시 만들지 않기' (2026-12-12)
// banner-weekly.yml 의 actions/github-script 단계에서 부른다:
//   const h = require(`${process.env.GITHUB_WORKSPACE}/.github/scripts/banner-issues.cjs`);
//   await h.rejectedToday({ github, context, core })
// - 실패하면: '배너 만들기 실패 · <날짜>' 이슈를 열고(이미 있으면 댓글), 팀원 모두 GitHub 알림을 받는다.
// - 승인 대기면: '배너 승인 대기 · <회차> 회차' 이슈를 연다. 웹에 올리면(또는 회차가 지나 안 올리면) 닫는다.
// - 오늘(한국 시간) 사람이 거절한 실행이 있으면: 예약 실행은 오늘 다시 만들지 않는다. 다음 날 새벽 실행이 새로 만든다.
//   (거절할 때마다 2시간 뒤 다시 만들어 제미나이·Cloudflare 사용량을 또 쓰던 것을 막음)

const WORKFLOW = 'banner-weekly.yml';
const PUBLISH_JOB = '올리기 (사람 승인 뒤)';
const FAIL_TITLE = (day) => `배너 만들기 실패 · ${day}`;
const WAIT_TITLE = (week) => `배너 승인 대기 · ${week} 회차`;
const WAIT_PREFIX = '배너 승인 대기 · ';

/** 한국 시간 날짜 'YYYY-MM-DD' */
const kstDay = (now = new Date()) => new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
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
    body: `배너 자동 실행이 실패했어요. 웹 배너는 지난 회차 그대로예요.\n\n- 실행 기록: ${url}\n- 예약 실행이 2시간 뒤 다시 시도해요(밤 11시까지). 계속 실패하면 실행 기록의 빨간 단계를 확인해 주세요.\n- 열쇠 문제면 Actions 의 '열쇠 확인'을 돌려 보세요.`,
    comment: `또 실패했어요: ${url}`,
  });
  core?.notice?.(`실패 알림 이슈 #${r.number}`);
  return r;
}

/** 미리보기를 올리고 승인을 기다릴 때 */
async function notifyWaiting({ github, context, core, week, previewUrl }) {
  const r = await openOrComment({
    github, context, title: WAIT_TITLE(week),
    body: `새 배너(${week} 회차)가 승인을 기다려요. 승인해야 웹 배너가 바뀌어요.\n\n- 미리보기: ${previewUrl}\n- 승인: ${runUrl(context)} → Review deployments → banner-approval → Approve and deploy\n- 마음에 안 들면 Reject. 그날은 다시 만들지 않고, 다음 날 새벽에 새로 만들어요.\n- 2일 안에 승인하지 않으면 자동으로 취소돼요.`,
    comment: `다시 만들어 승인을 기다려요: ${runUrl(context)}`,
  });
  core?.notice?.(`승인 대기 이슈 #${r.number}`);
  return r;
}

/** 승인 단계가 끝났을 때(올림 / 회차가 지나 안 올림) 승인 대기 이슈를 닫는다 */
async function closeWaiting({ github, context, week, published }) {
  const issues = await openIssues(github, context, WAIT_TITLE(week));
  return closeWith({ github, context, issues, body: published ? `웹에 올렸어요: ${runUrl(context)}` : `승인이 늦어 회차가 지나서 올리지 않았어요: ${runUrl(context)}` });
}

/**
 * 오늘(한국 시간) 사람이 거절한(또는 취소된) 승인 단계가 있었는지.
 * '올리기' 단계가 성공도 건너뜀도 아닌 채 끝난 실행 = 미리보기는 만들었는데 웹에 안 올림.
 * 있으면 그 실행을 돌려주고, 열려 있는 승인 대기 이슈를 닫는다.
 */
async function rejectedToday({ github, context, core, now = new Date() }) {
  const { owner, repo } = context.repo;
  const { data } = await github.rest.actions.listWorkflowRuns({ owner, repo, workflow_id: WORKFLOW, status: 'completed', created: `>=${kstMidnightIso(now)}`, per_page: 30 });
  for (const run of data.workflow_runs ?? []) {
    if (run.id === context.runId) continue;
    const { data: jobs } = await github.rest.actions.listJobsForWorkflowRun({ owner, repo, run_id: run.id });
    const pub = (jobs.jobs ?? []).find((j) => j.name === PUBLISH_JOB);
    if (pub && pub.conclusion && !['success', 'skipped'].includes(pub.conclusion)) {
      const closed = await closeWith({ github, context, issues: await openIssues(github, context, WAIT_PREFIX, false), body: `오늘 거절(또는 취소)돼서 다시 만들지 않아요. 다음 날 새벽 자동 실행이 새로 만들어요. (${runUrl(context, run.id)})` });
      core?.notice?.(`오늘 거절된 실행 #${run.run_number} 이 있어 다시 만들지 않아요${closed ? ` (승인 대기 이슈 ${closed}개 닫음)` : ''}. 손으로 돌리면(Run workflow) 바로 만들 수 있어요.`);
      return run;
    }
  }
  return null;
}

module.exports = { kstDay, kstMidnightIso, notifyFailure, notifyWaiting, closeWaiting, rejectedToday, FAIL_TITLE, WAIT_TITLE };
