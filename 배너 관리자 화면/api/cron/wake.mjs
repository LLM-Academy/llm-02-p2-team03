// 예약 깨우기 (2026-12-14): 깃허브 예약은 붐비면 빠진다(12/14 새벽 05:17·07:17 실행이 안 돎).
// Vercel 예약(vercel.json crons, 매일 한국 시간 아침)이 '배너 만들기'를 auto=true 로 한 번 더 깨운다.
// auto=true 는 예약 실행과 똑같이 본다: 이미 올렸거나·승인 대기·만드는 중이면 바로 끝나서 두 번 만들지 않는다.
// 열쇠는 관리자 페이지와 같은 BANNER_ADMIN_TOKEN (Vercel 환경변수). 깃허브 비밀 칸에 따로 넣을 것 없음.
import { gh, REPO } from '../_github.mjs';

export const config = { maxDuration: 30 };

/** Vercel 예약만 부를 수 있게: CRON_SECRET 이 있으면 그것으로, 없으면 Vercel 예약의 이름표로 */
export function fromCron(req) {
  const secret = (process.env.CRON_SECRET || '').trim();
  if (secret) return req.headers.authorization === `Bearer ${secret}`;
  return /^vercel-cron\//.test(String(req.headers['user-agent'] || ''));
}

export default async function handler(req, res) {
  if (!fromCron(req)) { res.status(401).json({ error: 'cron', message: 'Vercel 예약만 부를 수 있어요' }); return; }
  try {
    await gh(`/repos/${REPO}/actions/workflows/banner-weekly.yml/dispatches`, {
      method: 'POST',
      body: JSON.stringify({ ref: 'main', inputs: { auto: 'true' } }),
    });
    res.status(200).json({ ok: true, message: '배너 만들기를 깨웠어요 (만들 것이 없으면 바로 끝나요)' });
  } catch (err) {
    res.status(err.status || 500).json({ error: 'github', message: err.message });
  }
}
