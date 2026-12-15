// 사장님 목소리 → Deepgram 음성 인식(Nova-3, 한국어) → 글
// 버셀 서버 함수. 키는 환경변수 DEEPGRAM_API_KEY 에만 두고 화면 코드에는 넣지 않아요.
// 참고: Deepgram 공식 speech-to-text 스킬 (github.com/deepgram/skills, skills/speech-to-text)
//  - 녹음 파일은 Nova 모델의 /v1/listen REST로 보내요 (Flux는 영어 대화용 WebSocket 전용이라 맞지 않아요).
//  - 인증은 "Authorization: Token <키>" (Bearer 아님).
//  - WebM/Ogg 같은 컨테이너는 encoding·sample_rate를 붙이지 않아요.
//  - model을 꼭 적어요 (안 적으면 base 모델로 떨어져요).

import { requireMerchant } from './_merchant_auth.mjs';

export const config = { maxDuration: 30 };

const MAX_B64 = 3_000_000; // 녹음 약 2.2MB까지 (1분 안팎)
const MIME_OK = /^audio\/(webm|ogg|mp4|mpeg|wav|x-wav|aac|x-m4a)(;.*)?$/;
// 원단 가게에서 자주 나오는 말: 인식이 잘 되게 힌트로 줘요 (keyterm, Nova-3 전용)
const KEYTERMS = ['원단', '혼용률', '린넨', '폴리에스터', '레이온', '암막', '방염', '마당', '반마', '이십수', '삼십수', '광목', '거즈', '시폰', '스판'];

async function listen(key, audio, mime, { model, keyterms }) {
  const q = new URLSearchParams({ model, language: 'ko', smart_format: 'true' });
  if (keyterms) for (const k of KEYTERMS) q.append('keyterm', k);
  const r = await fetch(`https://api.deepgram.com/v1/listen?${q}`, {
    method: 'POST',
    headers: { Authorization: `Token ${key}`, 'Content-Type': mime.split(';')[0] },
    body: audio,
  });
  const j = await r.json().catch(() => ({}));
  return { r, j };
}

export default async function handler(req, res) {
  const key = process.env.DEEPGRAM_API_KEY;
  if (req.method === 'GET') { res.status(200).json({ ok: true, hasKey: !!key, model: 'nova-3' }); return; }
  if (req.method !== 'POST') { res.status(405).json({ error: 'method', message: 'POST만 받아요' }); return; }
  if (!key) { res.status(503).json({ error: 'no_key', message: 'DEEPGRAM_API_KEY가 설정되지 않았어요' }); return; }
  if (!(await requireMerchant(req, res))) return; // 로그인 없이 AI 를 마음대로 부르지 못하게 (2026-12-15 점검)

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = null; } }
  const b64 = body?.audio, mime = String(body?.mime || 'audio/webm');
  if (typeof b64 !== 'string' || !b64 || b64.length > MAX_B64 || !/^[A-Za-z0-9+/=]+$/.test(b64)) {
    res.status(400).json({ error: 'bad_audio', message: '녹음이 비었거나 너무 길어요 (1분 안팎으로 말해 주세요)' }); return;
  }
  if (!MIME_OK.test(mime)) { res.status(400).json({ error: 'bad_mime', message: '지원하지 않는 녹음 형식이에요' }); return; }
  const audio = Buffer.from(b64, 'base64');

  // 1) Nova-3 + 원단 용어 힌트 → 2) 힌트 없이 → 3) Nova-2 (Nova-3에 없는 경우 대비)
  const tries = [{ model: 'nova-3', keyterms: true }, { model: 'nova-3', keyterms: false }, { model: 'nova-2', keyterms: false }];
  let last = '';
  for (const t of tries) {
    try {
      const { r, j } = await listen(key, audio, mime, t);
      if (r.status === 401) { res.status(502).json({ error: 'auth', message: 'Deepgram 키가 맞지 않아요' }); return; }
      if (!r.ok) { last = `${t.model}: ${r.status} ${j.err_msg || j.message || ''}`; if (r.status === 400 || r.status === 403) continue; res.status(502).json({ error: 'deepgram', message: `Deepgram 오류 ${r.status}`, detail: last }); return; }
      const alt = j?.results?.channels?.[0]?.alternatives?.[0] || {};
      res.status(200).json({ model: t.model, text: (alt.transcript || '').trim(), confidence: alt.confidence ?? null, seconds: j?.metadata?.duration ?? null });
      return;
    } catch (e) { last = `${t.model}: ${e.message}`; }
  }
  res.status(502).json({ error: 'deepgram', message: '음성을 글로 바꾸지 못했어요', detail: last });
}
