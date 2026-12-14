// 관리자 페이지 흐름 그림에서 빨간 칸(멈춤)이 뜨면 [해결하기] (2026-12-14 사용자 요청)
// 멈춘 배너 만들기 실행을 깃허브에서 '실패한 것 다시 돌리기' 한다. 열쇠(BANNER_ADMIN_TOKEN, Actions 쓰기)로.
//   - 대부분은 잠깐 막힌 것(인터넷, 제미나이·Cloudflare 무료 양, 올리기 서버)이라 다시 돌리면 풀린다
//   - 다시 돌려도 같은 곳에서 멈추면 이유(fixHint)를 보고 기다리거나 배너 담당에게 알린다
// body: { runId }
import { requireAdmin } from '../_admin_auth.mjs';
import { gh, REPO } from '../_github.mjs';

export const config = { maxDuration: 30 };

/** 멈춘 단계 이름으로 쉬운 이유와 해결 방법을 고른다 (관리자 화면에도 같은 표가 있음) */
export function fixHint(stepName = '') {
  const n = String(stepName);
  if (n.startsWith('배너 만들기')) return { why: '배너 글이나 사진을 만들다 멈췄어요. 대부분 제미나이·사진 AI 무료 양이 잠깐 모자라거나 인터넷이 끊긴 거예요', how: '다시 돌려요. 무료 양이 바닥났으면 오전 9시(사진)·오후 4~5시(제미나이)에 다시 채워져요' };
  if (n.startsWith('미리보기') || n.startsWith('자동으로 웹에 올리기')) return { why: '배너는 다 만들었는데 사이트 서버(Cloudflare)에 올리다 멈췄어요', how: '다시 돌려요. 보통 바로 풀려요' };
  if (n.startsWith('준비') || n.startsWith('새로 만들어도') || n.startsWith('Set up') || n.startsWith('Run actions')) return { why: '시작 준비(프로그램 받기)에서 멈췄어요. 깃허브 쪽이 잠깐 느린 거예요', how: '다시 돌려요' };
  return { why: `'${n || '알 수 없는 단계'}' 에서 멈췄어요`, how: '다시 돌려요. 또 멈추면 배너 담당에게 실행 번호를 알려 주세요' };
}

export default async function handler(req, res) {
  const who = requireAdmin(req, res);
  if (!who) return;
  if (req.method !== 'POST') { res.status(405).json({ error: 'method' }); return; }
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = null; } }
  const runId = Number(body?.runId);
  if (!Number.isSafeInteger(runId) || runId <= 0) { res.status(400).json({ error: 'bad', message: '실행 번호가 이상해요' }); return; }
  try {
    const run = await gh(`/repos/${REPO}/actions/runs/${runId}`);
    // 배너 만들기 실행만, 멈춘(실패) 것만 다시 돌린다
    if (!/banner-weekly\.yml$/.test(run.path || '')) { res.status(400).json({ error: 'bad', message: '배너 만들기 실행이 아니에요' }); return; }
    if (run.status !== 'completed') { res.status(409).json({ error: 'busy', message: '아직 돌고 있어요. 끝나면 다시 봐 주세요' }); return; }
    if (run.conclusion !== 'failure') { res.status(409).json({ error: 'ok', message: '멈춘 실행이 아니에요 (이미 해결됐을 수 있어요)' }); return; }
    await gh(`/repos/${REPO}/actions/runs/${runId}/rerun-failed-jobs`, { method: 'POST', body: '{}' });
    res.status(200).json({ ok: true, message: `실행 #${run.run_number} 을 다시 돌리기 시작했어요. 20~30분 뒤 흐름 그림이 초록으로 바뀌면 해결된 거예요` });
  } catch (err) {
    res.status(err.status || 500).json({ error: 'github', message: err.message });
  }
}
