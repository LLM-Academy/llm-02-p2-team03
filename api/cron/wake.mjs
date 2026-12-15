// 예약 깨우기 (2026-12-14): 깃허브 예약은 붐비면 빠진다(12/14 새벽 05:17·07:17 실행이 안 돎).
// Vercel 예약(vercel.json crons, 매일 한국 시간 아침)이 '배너 만들기'를 auto=true 로 한 번 더 깨운다.
// auto=true 는 예약 실행과 똑같이 본다: 이미 올렸거나·승인 대기·만드는 중이면 바로 끝나서 두 번 만들지 않는다.
// 열쇠는 관리자 페이지와 같은 BANNER_ADMIN_TOKEN (Vercel 환경변수). 깃허브 비밀 칸에 따로 넣을 것 없음.
import { gh, REPO } from '../_github.mjs';

export const config = { maxDuration: 30 };

/**
 * Vercel 예약만 부를 수 있게: CRON_SECRET 이 있으면 그것으로만.
 * 없으면 Vercel 예약의 이름표로 보는데, 이름표는 누구나 흉내 낼 수 있어서 예약 시각 앞뒤(한국 시간 아침 6~8시)에만 받는다.
 * (무료 요금제 예약은 정한 시각에서 한 시간쯤 늦게 올 수 있다) Vercel 환경 변수에 CRON_SECRET 을 넣으면 Vercel 이 알아서 붙여 보낸다 (2026-12-15 점검)
 */
export function fromCron(req, now = new Date()) {
  const secret = (process.env.CRON_SECRET || '').trim();
  if (secret) return req.headers.authorization === `Bearer ${secret}`;
  return [21, 22].includes(now.getUTCHours()) && /^vercel-cron\//.test(String(req.headers['user-agent'] || ''));
}

export default async function handler(req, res, now = new Date()) {
  if (!fromCron(req, now instanceof Date ? now : new Date())) { res.status(401).json({ error: 'cron', message: 'Vercel 예약만 부를 수 있어요' }); return; }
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
