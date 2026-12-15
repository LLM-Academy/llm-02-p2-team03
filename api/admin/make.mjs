// 관리자 페이지의 [지금 새로 만들기] → 깃허브 '배너 만들기'(banner-weekly.yml)를 손으로 돌린 것처럼 깨운다 (2026-12-14)
// 새벽 예약이 빠졌거나, 거절한 뒤 바로 다시 만들고 싶을 때. 깃허브를 열지 않아도 된다.
import { requireAdmin } from '../_admin_auth.mjs';
import { gh, REPO } from '../_github.mjs';
import { bannerStatus } from './status.mjs';

export const config = { maxDuration: 30 };

export default async function handler(req, res) {
  const who = await requireAdmin(req, res);
  if (!who) return;
  if (req.method !== 'POST') { res.status(405).json({ error: 'method' }); return; }
  try {
    const s = await bannerStatus();
    if (s.making) { res.status(409).json({ error: 'busy', message: '이미 배너를 만드는 중이에요. 20~30분 뒤 승인 칸에 떠요' }); return; }
    if (s.waiting) { res.status(409).json({ error: 'waiting', message: '승인을 기다리는 배너가 있어요. 먼저 승인하거나 취소해 주세요' }); return; }
    await gh(`/repos/${REPO}/actions/workflows/banner-weekly.yml/dispatches`, {
      method: 'POST',
      body: JSON.stringify({ ref: 'main', inputs: {} }), // 손으로 돌림: 오늘 회차를 새로 만든다
    });
    res.status(200).json({ ok: true, message: '새로 만들기 시작했어요. 20~30분 뒤 여기 승인 칸에 떠요' });
  } catch (err) {
    res.status(err.status || 500).json({ error: 'github', message: err.message });
  }
}
