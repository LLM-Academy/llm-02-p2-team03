// 고칠 배너 추천 (2026-12-17 사용자: 관리자 화면에서 고쳐야 할 배너를 추천). api/admin/status.mjs 가 ?view=advice 로 부른다 (함수 수 12개가 꽉 차서).
//   승인을 기다리는 새 배너를 칸마다 실제 원단 사진과 나란히 보고, 손님 화면에 정말 보이는 사진만 본다.
//   AI 는 본 것(색·무늬·물건이 얼마나 다른지 0~2)만 적고, 추천할지는 화면(js/kj-admin-kwon.js judge)이 사진 색을 직접 재 보고 정한다. 추천일 뿐이고 고르기·승인은 사람이 한다.
// 한 번 본 배너는 저장소에 적어 두고 다시 묻지 않는다(칸의 글·사진이 바뀌면 새로 본다). AI 가 답하지 못한 칸은 적지 않는다 → 다음에 다시 본다.
import { createHash } from 'node:crypto';

const MODELS = ['gemini-3.5-flash-lite', 'gemini-3.6-flash'];
const KEEP = 10 * 86400;
const ASK_MS = 10_000;

/** 손님 화면(main.js)에 보이는 사진: 행사 칸은 넓은 사진, 나머지는 디자인 사진 a·b·c 중 앞 두 장 */
export function shownPhotos(b) {
  const set = ['a', 'b', 'c'].map((k) => b.photos?.[k]).filter(Boolean);
  return (b.slot === 'holiday' ? [b.image, ...set] : [...set, b.image]).filter(Boolean).slice(0, b.slot === 'holiday' || set.length < 2 ? 1 : 2);
}
/** 칸의 글·사진이 같으면 같은 열쇠. tags = 사진 내용 표시(ETag) */
export const adviceKey = (b, tags) => `advice:1:${createHash('sha1').update(JSON.stringify([b.slot, b.title, b.desc, b.photoFabric?.id, tags])).digest('hex').slice(0, 20)}`;

const level = (d) => ({ type: 'INTEGER', description: d });
const SCHEMA = {
  type: 'OBJECT',
  properties: {
    fabricLook: { type: 'STRING', description: '첫 사진(실제 원단)의 색과 밝기, 무늬와 간격, 결. 명사로 끝나게 30자 이내' },
    photoLook: { type: 'STRING', description: '첫 배너 사진 속 물건의 원단 색과 밝기, 무늬와 간격, 결. 명사로 끝나게 30자 이내' },
    box: { type: 'ARRAY', items: { type: 'INTEGER' }, description: '첫 배너 사진(두 번째 사진)에서 원단만 보이는 네모 하나 [ymin, xmin, ymax, xmax], 0~1000. 배경·손·소품이 들어가지 않게 물건 안쪽으로 작게' },
    textThing: { type: 'STRING', description: '배너 글이 만들자고 하는 물건(담요·쿠션·아우터처럼). 없으면 빈 글' },
    bigThing: { type: 'STRING', description: '첫 배너 사진에 크게 보이는 물건' },
    smallThing: { type: 'STRING', description: '둘째 배너 사진의 물건. 둘째 사진이 없으면 빈 글' },
    color: level('원단 색 차이: 0 같음, 1 색 기운이나 밝기가 조금 다름, 2 손님이 다른 색으로 봄'),
    pattern: level('무늬·결 차이: 0 같음, 1 조금 다름, 2 손님이 다른 원단으로 봄'),
    thing: level('textThing 이 사진에 있나: 0 bigThing 과 같은 종류이거나 textThing 이 빈 글이거나 bigThing 이 물건이 아니라 원단 자체, 1 bigThing 은 다른 물건이고 smallThing 에만 있음, 2 둘 다 다른 물건'),
    odd: level('사진의 이상한 모양·글씨: 0 없음, 1 조금, 2 눈에 띔'),
  },
  required: ['fabricLook', 'photoLook', 'box', 'textThing', 'bigThing', 'smallThing', 'color', 'pattern', 'thing', 'odd'],
};
const SYSTEM = `너는 원단 가게 배너를 승인하기 전에 보는 꼼꼼한 검수자다. 첫 사진은 실제로 파는 원단을 가까이 찍은 것이고, 그다음은 그 원단으로 만들었다며 손님에게 보여 줄 배너 사진이다.
손님이 배너를 보고 원단을 샀을 때 "사진과 다르네"라고 느낄지를 본다. 먼저 두 원단의 색(노란 기·분홍 기·회색 기와 밝기)과 무늬(굵기·간격)를 따로 적고, 그다음 비교한다.
원단 이름이 아니라 첫 사진에 보이는 모습이 기준이다.
가까이 찍어 무늬가 크게 보이는 것, 햇빛 때문에 조금 밝거나 따뜻해 보이는 것, 견본에 붙은 번호표·자는 차이로 세지 않는다. 사람이 안 보이는 것도 문제가 아니다.`;

const LEVELS = ['color', 'pattern', 'thing', 'odd'];
const line = (v, max) => String(v ?? '').replace(/[<>`\r\n\t]+/g, ' ').trim().slice(0, max);
/** AI 답을 다듬는다. 값이 빠졌으면 null */
export function clean(d) {
  if (!d || LEVELS.some((k) => d[k] === null || d[k] === '' || !Number.isFinite(Number(d[k])))) return null;
  const out = Object.fromEntries(LEVELS.map((k) => [k, Math.max(0, Math.min(2, Math.round(Number(d[k]))))]));
  for (const [k, max] of [['fabricLook', 45], ['photoLook', 45], ['textThing', 20], ['bigThing', 20]]) out[k] = line(d[k], max);
  const b = Array.isArray(d.box) ? d.box.map(Number) : [];
  out.box = b.length === 4 && b.every((v) => v >= 0 && v <= 1000) && b[2] - b[0] >= 50 && b[3] - b[1] >= 50 ? b : null;
  return out;
}

export function makeAdvisor({ env = process.env, fetch: fetchFn = fetch, redis = null, site, preview }) {
  const photo = async (url) => {
    const r = await fetchFn(url, { signal: AbortSignal.timeout(6000) });
    const type = (r.headers.get('content-type') || '').split(';')[0];
    if (!r.ok || !/^image\/(jpeg|png|webp)$/.test(type)) throw new Error('photo');
    const data = Buffer.from(await r.arrayBuffer());
    return { type, data: data.toString('base64'), tag: createHash('sha1').update(data).digest('hex').slice(0, 12) };
  };
  async function ask(b, pics) {
    const parts = pics.map((p) => ({ inline_data: { mime_type: p.type, data: p.data } }));
    parts.push({ text: `배너 글: ${b.title} — ${(b.desc || []).join(' ')}\n배너 사진은 ${pics.length - 1}장이고, 첫 배너 사진이 화면에 가장 크게 보여요.` });
    for (const model of MODELS) {
      try {
        const r = await fetchFn(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST', signal: AbortSignal.timeout(ASK_MS),
          headers: { 'content-type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY.trim() },
          body: JSON.stringify({ systemInstruction: { parts: [{ text: SYSTEM }] }, contents: [{ role: 'user', parts }], generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA, temperature: 0, seed: 7 } }),
        });
        if (!r.ok) continue;
        const j = await r.json();
        const d = clean(JSON.parse((j.candidates?.[0]?.content?.parts || []).map((x) => x.text || '').join('')));
        if (d) return d;
      } catch { /* 다음 모델 */ }
    }
    return null;
  }
  async function one(b) {
    const none = { slot: b.slot, seen: null };
    try {
      const rels = shownPhotos(b), show = { slot: b.slot, name: b.photoFabric?.name || '', fabric: `/images/fabrics/${b.photoFabric?.id}.jpg`, photo: `${preview}/${String(rels[0] || '').replace(/^\/+/, '')}` };
      if (!rels.length || !/^[A-Za-z0-9_-]{1,40}$/.test(b.photoFabric?.id || '')) return none;
      const pics = await Promise.all([`${site}/images/fabrics/${b.photoFabric.id}.jpg`, ...rels.map((x) => `${preview}/${String(x).replace(/^\/+/, '')}`)].map(photo));
      const key = adviceKey(b, pics.map((p) => p.tag));
      const saved = redis ? (await redis([['GET', key]]).catch(() => [null]))[0] : null;
      if (saved) return { ...show, seen: JSON.parse(saved) };
      const seen = await ask(b, pics);
      if (!seen) return none;
      if (redis) await redis([['SET', key, JSON.stringify(seen), 'EX', KEEP]]).catch(() => {});
      return { ...show, seen };
    } catch { return none; }
  }
  /** current = 새 배너 묶음(current.json), slots = 볼 칸(없으면 모두) → [{ slot, name, fabric, photo, seen: AI 가 본 것 | null }] */
  return async (current, slots = null) => {
    if (!(env.GEMINI_API_KEY || '').trim()) throw Object.assign(new Error('AI 열쇠가 없어요'), { status: 503 });
    return Promise.all((current.banners || []).filter((b) => !slots || slots.includes(b.slot)).map(one));
  };
}
