// 원단 영상 장면 4장 + 사장님 설명 → Gemini → 상품 정보 칸 (JSON)
// 버셀 서버 함수. API 키는 환경변수 GEMINI_API_KEY 에만 두고 화면 코드에는 넣지 않아요.
// 지시문은 서버에서 만들어요 (화면이 아무 글이나 보내 키를 마음대로 쓰지 못하게).

import { requireMerchant } from './_merchant_auth.mjs';

export const config = { maxDuration: 30 };

const MODELS = [process.env.GEMINI_MODEL || 'gemini-3.6-flash', 'gemini-3.5-flash-lite'];
// 첫 모델이 답 없이 멈추면 다음 모델로 넘어간다. 전에는 제한이 없어 30초를 다 쓰고 504 로 끝났다 (2026-12-16 가게 정보 말로 채우기)
const FIRST_MS = { shop: 9_000, images: 14_000 };
const TOTAL_MS = 27_000; // 함수 제한(30초) 안에서 우리 말로 답하려고 남겨 두는 시간
const MAX_IMAGES = 4;
const MAX_IMAGE_B64 = 1_500_000; // 장면 한 장당 약 1.1MB까지

function buildPrompt(said, imageCount) {
  return `너는 대구 서문시장 원단 가게의 상품 등록 도우미야.${imageCount ? ` 함께 보낸 사진 ${imageCount}장은 상인이 찍은 원단 영상에서 순서대로 뽑은 장면이야 (1 전체, 2 가까이, 3 손으로 만지기, 4 빛에 비추기).` : ' 사진은 없어.'}
상인이 한 말: """${said || '(설명 없음)'}"""
규칙 (말하지 않은 숫자는 절대 지어내지 마):
A. 상인이 말한 것만 채우고 말에 없으면 null: widthCm(숫자, cm), sellUnitMa(1 또는 0.5 또는 "roll"), pricePerMa(숫자, 1마당 원), blend(혼용률 문장, 예 "면 60% 폴리 40%"), fireproof(true/false), wash("물세탁"/"드라이"/"모름"), yarn(예 "20수"). 말로 한 숫자는 바꿔 적어 (이십수→20수, 백오십→150, 마당 만 오천 원→15000).
   material(원단 종류: 면/린넨/폴리에스터/레이온/울/혼방 또는 다른 이름)은 말에 있으면 그대로 쓰고 materialFromSpeech를 true로, 없으면 사진으로 추정한 후보를 쓰고 false로.
B. 사진으로 보이는 대로, 보기 중에서만: pattern(무지/체크/스트라이프/도트/플라워/기타), thickness(얇음/보통/두꺼움), sheer(거의 없음/조금/많이), stretch(없음/조금/잘 늘어남), touch(부드러움/빳빳함/광택 있음), color(대표색, 보조색이 있으면 "아이보리 (보조색: 베이지)"). 판단할 수 없으면 null.
C. 제안: uses(아기 옷/옷/소품/가방/커튼/침구 중 1~3개 배열), name("색 + 번수 + 원단 종류", 번수를 모르면 빼기), intro(25자 이내 한 줄 소개, 사실만), tags(계절·용도 2~4개 배열).
D. 대표 사진: 장면마다 사람 손(손가락·장갑 포함)이 보이는지 hands 배열(true/false)로 알려 줘. thumbFrame은 손이 안 보이고 원단이 가장 잘 보이는 장면 번호(0부터). 모든 장면에 손이 보이면, 원단이 가장 넓게 보이는 장면을 고르고 thumbCrop에 손이 빠지는 원단만 있는 사각형을 [x, y, 너비, 높이] (각 0~1 비율)로 줘. 손이 없는 장면을 골랐으면 thumbCrop은 null.
사진이 원단이 아니면 notFabric을 true로.
JSON 하나만 답해: {"notFabric":false,"materialFromSpeech":false,"hands":[],"thumbFrame":0,"thumbCrop":null,"v":{"material":null,"widthCm":null,"sellUnitMa":null,"pricePerMa":null,"blend":null,"fireproof":null,"wash":null,"yarn":null,"color":null,"pattern":null,"thickness":null,"sheer":null,"stretch":null,"touch":null,"uses":[],"name":"","intro":"","tags":[]}}`;
}

const ZONES = ['1지구', '2지구', '4지구 (베네시움)', '5지구', '동산상가', '아진상가', '건해산물상가', '기타'];
const DAYS = ['월', '화', '수', '목', '금', '토', '일'];
const ITEMS = ['일반원단', '커튼', '침구', '한복', '부자재'];
const WAYS = ['1마부터 소량 판매', '택배 발송', '방문 실측 (커튼)', '재단 서비스'];
// 가게 정보: 사장님 말 → 가게 정보 칸 (지시문은 서버에서만 만들어요)
function buildShopPrompt(said) {
  return `서문시장 원단 가게 사장님이 가게 정보를 말로 설명했어요. 말한 내용만 근거로 아래 JSON을 채워 주세요. 말하지 않은 칸은 빈 값("" 또는 [])으로 두고, 전화번호·층·호수·시간은 절대 지어내지 마세요.
사장님이 한 말: """${said || '(설명 없음)'}"""
JSON 형식: {"name":"가게 이름","zone":"${ZONES.join(' | ')} 중 하나, 없으면 빈 값","floor":"층 (숫자만)","ho":"호수 (숫자나 영문, '호' 글자 빼고)","open":"여는 시간 HH:MM (24시간)","close":"닫는 시간 HH:MM (24시간)","days":["고정 휴무 요일: ${DAYS.join(', ')} 중"],"closedEtc":"요일 말고 그 밖의 휴무 (예: 매달 1·3째 일요일, 명절 당일, 연중무휴)","tel":"전화번호 (하이픈 포함)","items":["주력 품목: ${ITEMS.join(', ')} 중 해당하는 것"],"ways":["판매 방식: ${WAYS.join(', ')} 중 해당하는 것"],"intro":"말한 내용으로 손님에게 보일 60자 이내 한 줄 소개. 근거가 없으면 빈 값"}
한글로 말한 숫자는 아라비아 숫자로 바꿔 주세요 (예: 이지구→2지구, 저녁 여섯 시→18:00, 공오삼→053). JSON만 답하세요.`;
}

function parseJSON(text) {
  try { return JSON.parse(text); } catch { /* 앞뒤에 글이 붙은 경우 */ }
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('AI 답에서 JSON을 찾지 못했어요');
  return JSON.parse(text.slice(a, b + 1));
}

export default async function handler(req, res) {
  const started = Date.now();
  const key = process.env.GEMINI_API_KEY;
  if (req.method === 'GET') { res.status(200).json({ ok: true, hasKey: !!key, model: MODELS[0] }); return; }
  if (req.method !== 'POST') { res.status(405).json({ error: 'method', message: 'POST만 받아요' }); return; }
  if (!key) { res.status(503).json({ error: 'no_key', message: 'GEMINI_API_KEY가 설정되지 않았어요' }); return; }
  if (!(await requireMerchant(req, res))) return; // 로그인 없이 AI 를 마음대로 부르지 못하게 (2026-12-15 점검)

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = null; } }
  const said = typeof body?.said === 'string' ? body.said.slice(0, 1000) : '';
  const images = Array.isArray(body?.images) ? body.images.slice(0, MAX_IMAGES) : [];
  if (!images.every(b => typeof b === 'string' && b.length < MAX_IMAGE_B64 && /^[A-Za-z0-9+/=]+$/.test(b))) {
    res.status(400).json({ error: 'bad_image', message: '장면 사진 형식이 맞지 않아요' }); return;
  }

  const shopMode = body?.mode === 'shop';
  if (shopMode && !said.trim()) { res.status(400).json({ error: 'no_said', message: '말한 내용이 없어요' }); return; }
  const parts = shopMode ? [{ text: buildShopPrompt(said) }] : [{ text: buildPrompt(said, images.length) }, ...images.map(data => ({ inline_data: { mime_type: 'image/jpeg', data } }))];
  let last = '';
  // 가게 정보는 글만 정리하면 돼서 빠른 모델부터 부른다 (2026-12-16 사용자: 첫 모델을 9초씩 헛되이 기다렸다)
  // 사진 분석도 같다 (2026-12-17 점검): 세 번 모두 첫 모델이 답을 못 해 빠른 모델이 답했고, 그중 두 번은 14초를 헛되이 기다렸다
  const models = [...MODELS].reverse();
  for (const [i, model] of models.entries()) {
    const left = TOTAL_MS - (Date.now() - started);
    const ms = i < models.length - 1 ? Math.min(FIRST_MS[shopMode ? 'shop' : 'images'], left) : left;
    if (ms <= 0) break;
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        signal: AbortSignal.timeout(ms), // 답을 다 읽을 때까지 포함
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: { responseMimeType: 'application/json', temperature: 0.2 } }),
      });
      const j = await r.json().catch((e) => { if (e.name === 'TimeoutError' || e.name === 'AbortError') throw e; return {}; });
      if (r.status === 429 || r.status >= 500) { last = `${model}: ${r.status} ${j?.error?.message || ''}`; continue; }
      if (!r.ok) { res.status(502).json({ error: 'gemini', message: j?.error?.message || `Gemini 오류 ${r.status}` }); return; }
      const text = (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
      res.status(200).json({ model, data: parseJSON(text) });
      return;
    } catch (e) { last = `${model}: ${e.message}`; }
  }
  res.status(429).json({ error: 'busy', message: 'Gemini가 지금 바쁘거나 오늘 한도를 다 썼어요. 잠시 뒤 다시 해 주세요.', detail: last });
}
