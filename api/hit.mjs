// 방문 기록 (웹사이트 첫 화면이 열릴 때 한 번 보냄) → 관리자 페이지의 방문자 수
// 개인 정보는 받지 않는다: 브라우저가 만든 아무 뜻 없는 번호(vid)만 받아 '오늘 몇 명' 세는 데만 쓴다.
import { redis, hasRedis } from './_redis.mjs';
import state from './_banner_state.cjs';

const KEEP_SECONDS = 120 * 86400; // 120일 지나면 지움
const BOT = /bot|crawl|spider|slurp|preview|headless|lighthouse/i;

export default async function handler(req, res) {
  if (req.method !== 'POST') { res.status(405).json({ error: 'method' }); return; }
  if (!hasRedis()) { res.status(204).end(); return; } // 저장소를 아직 안 붙였으면 조용히 넘어감
  if (BOT.test(req.headers['user-agent'] || '')) { res.status(204).end(); return; }
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = null; } }
  const vid = typeof body?.vid === 'string' && /^[a-z0-9]{8,40}$/i.test(body.vid) ? body.vid : null;
  if (!vid) { res.status(400).json({ error: 'vid' }); return; }
  const day = state.kstDay();
  try {
    await redis([
      ['INCR', `pv:${day}`], ['EXPIRE', `pv:${day}`, KEEP_SECONDS],
      ['PFADD', `uv:${day}`, vid], ['EXPIRE', `uv:${day}`, KEEP_SECONDS],
    ]);
    res.status(204).end();
  } catch {
    res.status(204).end(); // 방문 기록이 안 돼도 손님 화면에는 영향 없게
  }
}
