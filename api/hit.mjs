// 방문 기록 (웹사이트 첫 화면이 열릴 때 한 번 보냄) → 관리자 페이지의 방문자 수
// 손님 작품의 하트·댓글과 올리기도 여기로 온다(?view=works, 규칙은 _works.mjs): 무료 요금제 함수 수(12개)가 꽉 차서.
// 문의·견본·알림(?view=talk, _talk.mjs)과 회원 탈퇴(?view=leave, _leave.mjs)도 같은 까닭으로 여기로 온다.
// 방문 기록은 개인 정보를 받지 않는다: 브라우저가 만든 아무 뜻 없는 번호(vid)만 받아 '오늘 몇 명' 세는 데만 쓴다.
import { redis, hasRedis } from './_redis.mjs';
import state from './_banner_state.cjs';
import { handleWorks, supabaseUser } from './_works.mjs';
import { handleTalk, supabasePerson, supabaseCall, talkDb, brevoMail } from './_talk.mjs';
import { handleLeave, leaveDb } from './_leave.mjs';
import { handleSearch } from './_searches.mjs';
import { supabasePhotos } from './ads.mjs';

export const config = { maxDuration: 15 };

const KEEP_SECONDS = 120 * 86400; // 120일 지나면 지움
const BOT = /bot|crawl|spider|slurp|preview|headless|lighthouse/i;

const VIEWS = {
  works: (input) => handleWorks(input, { redis, user: supabaseUser, photos: supabasePhotos({ folder: 'works' }) }),
  talk: (input) => handleTalk(input, { redis, who: supabasePerson, db: talkDb(), mail: brevoMail() }),
  search: (input) => handleSearch(input, { redis, who: supabasePerson, call: supabaseCall() }), // 가입한 계정이 검색한 원단 세기 → ⑥번 배너 (2026-12-17)
  leave: (input) => handleLeave(input, { redis, who: supabasePerson, db: leaveDb(), photos: supabasePhotos({ folder: 'works' }), storePhotos: supabasePhotos() }),
};
async function show(run, req, res) {
  res.setHeader('Cache-Control', 'no-store'); // 누른 하트와 쓴 글이 바로 보이게
  try {
    const out = await run({ method: req.method, url: req.url, body: req.body, headers: req.headers });
    res.status(out.status).json(out.body);
  } catch { res.status(503).json({ error: '지금은 저장하지 못해요. 잠시 뒤 다시 해 주세요', message: '지금은 저장하지 못해요. 잠시 뒤 다시 해 주세요' }); }
}

export default async function handler(req, res) {
  const view = new URL(req.url || '/', 'http://x').searchParams.get('view');
  if (Object.hasOwn(VIEWS, view)) return show(VIEWS[view], req, res);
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
