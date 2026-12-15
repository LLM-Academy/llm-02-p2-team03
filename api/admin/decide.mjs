// 관리자 페이지의 [승인] / [취소](거절) → 깃허브 '배너 올리기'(banner-publish.yml) 실행을 깨운다
import { requireAdmin } from '../_admin_auth.mjs';
import { gh, REPO } from '../_github.mjs';
import { bannerStatus } from './status.mjs';

export const config = { maxDuration: 30 };

/** 화면에 보여 줄 상태 이름 (영어 코드 그대로 보이지 않게) */
const SAY = { approved: '올리는 중', live: '사이트에 올라가 있음', rejected: '취소함', old: '지난 회차', replaced: '더 새 배너를 이미 승인함' };

const SLOTS = ['holiday', 'season', 'diy', 'baby', 'trend', 'search', 'new'];
/** 취소한 칸(지금 배너 그대로 둘 칸, 2026-12-15 사용자: 취소도 골라서). 틀리면 { error } */
export function cleanKeep(list) {
  if (list === undefined || list === null) return { keep: [] };
  if (!Array.isArray(list)) return { error: '취소한 칸을 읽지 못했어요. 새로 고침해 주세요' };
  const keep = [...new Set(list)];
  const odd = keep.find((x) => !SLOTS.includes(x));
  if (odd !== undefined) return { error: `없는 칸이에요: ${String(odd).slice(0, 20)}` };
  if (keep.length === SLOTS.length) return { error: '7칸을 모두 골랐어요. [모두 취소]를 눌러 주세요' };
  return { keep };
}

export default async function handler(req, res) {
  const who = await requireAdmin(req, res);
  if (!who) return;
  if (req.method !== 'POST') { res.status(405).json({ error: 'method' }); return; }
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = null; } }
  const runId = Number(body?.runId);
  const action = body?.action;
  if (!Number.isInteger(runId) || !['approve', 'reject'].includes(action)) {
    res.status(400).json({ error: 'input', message: '실행 번호와 승인/거절이 필요해요' }); return;
  }
  const { keep, error } = cleanKeep(action === 'approve' ? body.keep : undefined);
  if (error) { res.status(400).json({ error: 'input', message: error }); return; }
  try {
    // 지금 승인을 기다리는 그 배너인지 다시 확인 (오래된 화면에서 누르는 것을 막음)
    const s = await bannerStatus();
    const item = s.items.find((m) => m.runId === runId);
    if (!item || !['waiting', 'expired'].includes(item.state)) {
      res.status(409).json({ error: 'state', message: item ? `이미 처리된 배너예요 (${SAY[item.state] || item.state})` : '승인할 배너를 찾지 못했어요. 새로 고침해 주세요' }); return;
    }
    if (action === 'approve' && item.week !== s.period) {
      res.status(409).json({ error: 'late', message: `회차가 지난 배너라 올릴 수 없어요 (${item.week})` }); return;
    }
    await gh(`/repos/${REPO}/actions/workflows/banner-publish.yml/dispatches`, {
      method: 'POST',
      body: JSON.stringify({ ref: 'main', inputs: { run_id: String(runId), action, by: who.who, ...(keep.length ? { keep: keep.join(',') } : {}) } }),
    });
    res.status(200).json({ ok: true, message: action === 'approve' ? `승인했어요. 1~2분 뒤 ${keep.length ? `${7 - keep.length}칸만 바뀌고, 취소한 ${keep.length}칸은 그대로예요` : '웹 배너가 바뀌어요'}` : '새 배너를 취소했어요. 사이트 배너는 그대로예요' });
  } catch (err) {
    res.status(err.status || 500).json({ error: 'github', message: err.message });
  }
}
