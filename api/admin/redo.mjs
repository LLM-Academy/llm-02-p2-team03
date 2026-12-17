// 관리자 페이지의 [고른 칸 다시 만들기] (2026-12-14 사용자 요청)
//   - 거절할 때 7칸 전부가 아니라 고른 칸만, 칸마다 '어떻게 바뀌면 좋을지' 글을 같이 보낸다
//   - 승인을 기다리는 배너가 있으면 그 배너는 거절로 닫고(사이트는 그대로), 바로 다시 만들기를 깨운다
//   - 다시 만든 배너도 미리보기에만 올라가고, 관리자가 여기서 [승인]해야 사이트가 바뀐다 (자동 승인은 기본 꺼짐, 2026-12-14)
//   - 나머지 칸을 가져올 이번 회차 배너가 없으면 7칸 모두 새로 만들어야 해서, 화면이 묻고 all: true 로 다시 보낸다 (2026-12-17)
// body: { slots: [{ slot, note }], runId?, all? }
import { requireAdmin } from '../_admin_auth.mjs';
import { gh, REPO } from '../_github.mjs';
import { bannerStatus } from './status.mjs';
import state from '../_banner_state.cjs';

export const config = { maxDuration: 30 };
export const SLOTS = ['holiday', 'season', 'diy', 'baby', 'trend', 'search', 'new'];

/** 받은 값을 다듬는다. 틀리면 { error } */
export function cleanRedo(body) {
  const list = Array.isArray(body?.slots) ? body.slots : [];
  const slots = {};
  for (const x of list) {
    if (!SLOTS.includes(x?.slot)) return { error: `없는 칸이에요: ${String(x?.slot).slice(0, 20)}` };
    slots[x.slot] = String(x.note ?? '').replace(/[\r\n\t]+/g, ' ').replace(/[<>`]/g, '').trim().slice(0, 200);
  }
  if (!Object.keys(slots).length) return { error: '다시 만들 칸을 하나 이상 골라 주세요' };
  return { slots };
}

/**
 * 나머지 칸을 어디서 가져오고(from), 어느 배너를 거절로 닫고(reject), 실행 이름에 무엇을 남길지(label).
 * s = 배너 상태(bannerStatus). 못 하면 { error, message }
 */
export function planRedo(s, body, slots) {
  if (s.waiting && body.runId && Number(body.runId) !== s.waiting.runId) return { error: 'state', message: '그새 새 배너가 바뀌었어요. 새로 고침하고 다시 골라 주세요' };
  const from = state.redoSource(s);
  if (!from && body.all !== true) return { error: 'all', message: '이번 회차 배너가 없어서 고른 칸만 만들 수 없어요. 7칸 모두 새로 만들어야 해요. 새로 고침하고 다시 눌러 주세요' };
  return { from: from ?? 'live', reject: s.waiting ? s.waiting.runId : null, label: from ? `${from}:${Object.keys(slots).join(',')}` : '' };
}

export default async function handler(req, res) {
  const who = await requireAdmin(req, res);
  if (!who) return;
  if (req.method !== 'POST') { res.status(405).json({ error: 'method' }); return; }
  const body = typeof req.body === 'string' ? (() => { try { return JSON.parse(req.body); } catch { return {}; } })() : (req.body || {});
  const c = cleanRedo(body);
  if (c.error) { res.status(400).json({ error: 'bad', message: c.error }); return; }
  try {
    const s = await bannerStatus();
    if (s.making) { res.status(409).json({ error: 'busy', message: '이미 배너를 만드는 중이에요. 다 되면 다시 해 주세요' }); return; }
    const p = planRedo(s, body, c.slots);
    if (p.error) { res.status(409).json(p); return; }
    // 만들기를 먼저 깨운다. 거절부터 하면, 만들기를 못 깨웠을 때 기다리던 배너까지 잃었다 (2026-12-15 점검)
    await gh(`/repos/${REPO}/actions/workflows/banner-weekly.yml/dispatches`, {
      method: 'POST',
      body: JSON.stringify({ ref: 'main', inputs: { redo: JSON.stringify({ from: p.from, slots: c.slots }), ...(p.label ? { redo_label: p.label } : {}) } }),
    });
    if (p.reject) {
      await gh(`/repos/${REPO}/actions/workflows/banner-publish.yml/dispatches`, {
        method: 'POST',
        body: JSON.stringify({ ref: 'main', inputs: { run_id: String(p.reject), action: 'reject', by: `${who.who} (다시 만들기)` } }),
      });
    }
    const n = Object.keys(c.slots).length;
    res.status(200).json({ ok: true, message: `${p.label ? `${n}칸을 다시 만들기 시작했어요. 나머지 칸은 그대로예요. 보통 1~3분 뒤` : '7칸을 모두 새로 만들기 시작했어요. 20~30분 뒤'} 이 화면 비교표 오른쪽에 새 배너가 저절로 떠요. 확인하고 [승인]을 눌러야 사이트가 바뀌어요 (승인 뒤 1~2분)` });
  } catch (err) {
    res.status(err.status || 500).json({ error: 'github', message: err.message });
  }
}
