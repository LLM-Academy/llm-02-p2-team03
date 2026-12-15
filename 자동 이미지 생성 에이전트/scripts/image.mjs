// 5단계: 배너 양쪽 사진 넣기. 배너 한 장에 '왼쪽' '오른쪽' 정사각형 사진 두 장을 양쪽 끝에 붙인다.
// 사진 가져오는 곳(.env 의 IMAGE_PROVIDER, 비우면 Cloudflare → Pixabay 순서. 2026-12-11 사용자 결정):
//   Cloudflare 가 실패한 칸은 자동으로 Pixabay 후보를 제미나이가 보고 고른다.
//   pixabay    — Pixabay 무료 사진 검색(2026-12-11 사용자 선택). 무료, 출처 없이도 되지만 API 규칙상 출처를 보여 준다.
//                1분에 100번. 사진은 반드시 내려받아 우리 쪽에 저장해서 쓴다(바로 링크 금지). 상표·로고가 보이는 사진은 쓰지 않는다.
//   pexels     — Pexels 무료 사진 검색. 2026-12-11 기준 새 열쇠 발급이 멈춰 있음. 열쇠가 있으면 쓸 수 있게 남겨 둠.
//   cloudflare — Cloudflare Workers AI 로 새로 그리기(flux-1-schnell, 정사각형). 무료 등급 하루 10,000 뉴런.
// 실행: '자동 이미지 생성 에이전트' 폴더에서 `npm run images -- 2026-12-21` (plan.json 대로 사진을 넣고 저장. 그 뒤 npm run render)
//   가져오는 곳 고르기: `npm run images -- 2026-12-21 --source cloudflare` (또는 pixabay). 다시 받기: --force
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, loadEnv, periodStart, todayKst } from './lib.mjs';
import { makeAi, askJson, explainError } from './ai.mjs';
import { fabricRef, withFabricRef } from './photo_fabric.mjs';

// 2026-12-11: 사용자 예시처럼 '넓은 사진 한 장 + 사진 위 글'로 바꾸며 flux-2-klein-4b 로 (넓은 크기 가능, 한 장 약 100 뉴런).
// flux-1-schnell 은 정사각형만 그려서 왼쪽·오른쪽 두 장 방식일 때만 쓴다.
export const CF_DEFAULT_MODEL = '@cf/black-forest-labs/flux-2-klein-4b';
export const CF_SQUARE_MODEL = '@cf/black-forest-labs/flux-1-schnell';
export const WIDE_SIZE = { width: 1600, height: 512 };

/**
 * 넓은 배너 사진 주문서: AI(제미나이)가 칸마다 쓴 사진 묘사를 그대로 보낸다.
 * 2026-12-11 사용자: 코드가 붙이던 고정 장면은 정한 적 없는 조건이라 지웠다. 장면은 제미나이가 칸마다 가장 잘 어울리게,
 * 저번 회차 사진과 다르게 정한다(scenes.mjs). 여기(image.mjs)서는 아무것도 덧붙이지 않는다.
 * (2026-12-13: 사진 분위기 문장(CATALOG_LOOK)은 plan.mjs 가 주문서에 빠졌을 때만 붙인다)
 */
// 그림 AI(flux) 주문서는 2048자까지 → 넘으면 그림 대신 오류가 나서 남는 자리로 넘어간다. 1900자에서 쉼표 단위로 자른다 (2026-12-13)
export const fitPrompt = (p, max = 1900) => { const t = String(p).trim(); if (t.length <= max) return t; const cut = t.slice(0, max); return cut.slice(0, Math.max(cut.lastIndexOf(','), max - 200)).trim() + '.'; };
// 글 자리 문장(text_room.mjs)의 'uncluttered for text' 같은 말과 'website banner' 를 그대로 보내면 그림 AI 가 가짜 영문 글씨·흰 띠를 그린다.
// 2026-12-15 같은 장면 4개 비교: 그대로 보내면 4장 중 2장에 글씨·1장에 띠, 이 말을 빼면 0장. 주문서(plan.json)와 검수에는 원래 문장을 남긴다
const emptyRoom = (s) => s.replace(/\buncluttered for [^,.;]*\b(?:text|headline|title|copy|card|band)s?\b/gi, 'empty');
export function widePrompt(subject, { ref = null } = {}) {
  const p = `Wide photograph. ${emptyRoom(String(subject).trim())}`;
  return fitPrompt(ref ? withFabricRef(p) : p); // 실제 원단 사진을 같이 보낼 때만 그 사진이 무엇인지 적는다
}

/**
 * 실제 원단 사진을 그림 AI 에게 같이 보낸다 (flux-2 의 input_image_0, 2026-12-15).
 * Cloudflare 안내: 참고 그림은 input_image_0 ~ 3, 한 변 512px 보다 작게 → data/photo-fabrics/ 조각은 256px
 */
export const attachFabricRef = (form, ref) => { if (ref) form.append('input_image_0', new Blob([ref], { type: 'image/jpeg' }), 'fabric.jpg'); };

/** 이 자리(main, photo-a …)의 사진이 고른 실제 원단(photoFabric)으로 그려졌는지 적는다. 웹사이트는 이게 있을 때만 '사진 속 원단'이라고 쓴다 */
export function markFabric(banner, key, drawn) {
  if (!banner.photoFabric) return;
  const rest = (banner.fabricShown ?? []).filter((k) => k !== key);
  banner.fabricShown = drawn ? [...rest, key] : rest;
}

/**
 * 폴더에 이미 있는 사진을 그대로 써도 되는지. 원단을 정한 칸은 '그 원단으로 그렸다'고 적힌 사진만 다시 쓴다.
 * (같은 회차를 다시 만들면 원단이 바뀌는데, 예전 원단 사진이 남아 동그라미와 어긋날 수 있다. 2026-12-15)
 */
export const canReuse = (banner, key, ref) => !ref || Boolean(banner.kept) || Boolean(banner.fabricShown?.includes(key));

export class ImageError extends Error {
  constructor({ httpStatus, message, provider }) {
    super(message);
    this.name = 'ImageError';
    Object.assign(this, { httpStatus, provider });
  }
}

/** 사진 주문서(쉼표로 적은 소품 목록)에서 왼쪽·오른쪽 검색어를 뽑는다 */
export function sideQueries(subject) {
  const items = String(subject).split(/[,.]/).map((s) => s.trim()).filter(Boolean);
  return { left: items[0] ?? 'fabric', right: items[1] ?? items[0] ?? 'sewing' };
}

// 검색어를 짧게: 모양·상태를 말하는 꾸밈말은 빼고 3단어까지만 (긴 검색어는 엉뚱한 사진이 나옴, 2026-12-11 확인)
const FILLER = /^(folded|neatly|stacked|stack|roll|rolls|pieces|piece|swatches|swatch|fluffy|soft|warm|cozy|elegant|handmade|hand-stitched|vintage|antique|small|large|thick|thin|deep|dark|light|pastel|bright|with|and|of|a|the|in|on)$/i;
/** 소품 하나를 짧은 검색어 후보들로 바꾼다: [짧게, 끝 두 단어] */
export function searchTerms(item) {
  const words = String(item).split(/\s+/).filter((w) => w && !FILLER.test(w));
  const short = words.slice(-3).join(' ');
  const two = words.slice(-2).join(' ');
  return [...new Set([short, two].filter(Boolean))];
}
// 원단·바느질 사진만 쓴다. 사람·음식·자동차 같은 사진은 뺀다
const GOOD_TAGS = /fabric|textile|cloth|sewing|sew|wool|cotton|linen|plaid|tartan|quilt|yarn|thread|knit|felt|ribbon|button|flannel|fleece|velvet|lace|tweed|denim|silk|satin|patchwork|needle|scissors|craft|embroider|weav|woven|material/i;
const BAD_TAGS = /\b(woman|women|man|men|girl|boy|person|people|portrait|model|face|food|fruit|dessert|cake|car|vehicle|tie|necktie|dance|ballet|logo|brand)s?\b/i;
export const isFabricPhoto = (tags) => GOOD_TAGS.test(tags ?? '') && !BAD_TAGS.test(tags ?? '');

/** AI 그리기용(정사각형 모델일 때): 왼쪽·오른쪽 주문서. 장면 조건은 덧붙이지 않는다(widePrompt 와 같은 까닭) */
export function sidePrompts(subject) {
  const prompt = fitPrompt(`Square photograph for a fabric shop website banner. ${String(subject).trim()}`);
  return { left: prompt, right: prompt };
}

async function readJsonResponse(res) {
  const raw = await res.text();
  try { return { raw, data: JSON.parse(raw) }; } catch { return { raw, data: {} }; }
}

/** Pixabay 무료 사진 검색. 열쇠가 주소(key=)에 들어가므로 주소는 절대 기록하지 않고, 오류 글에서도 지운다 */
export function makePixabay({ key, fetchFn = fetch } = {}) {
  if (!key) throw new Error('.env 에 PIXABAY_API_KEY 를 넣어 주세요.');
  const used = new Set();
  const scrub = (t) => String(t).split(key).join('***');
  return {
    name: 'pixabay',
    model: 'Pixabay 무료 사진',
    async get({ subject, side, seed = 0 }) {
      const item = sideQueries(subject)[side];
      const fallback = side === 'left' ? 'fabric texture' : 'sewing craft';
      let photos = [];
      let query = '';
      for (const q of [...searchTerms(item), fallback]) {
        query = q.slice(0, 100);
        const url = `https://pixabay.com/api/?${new URLSearchParams({ key, q: query, image_type: 'photo', safesearch: 'true', per_page: '30', lang: 'en' })}`;
        let res;
        try { res = await fetchFn(url); } catch (err) { throw new Error(scrub(err.message)); }
        const { raw, data } = await readJsonResponse(res);
        if (!res.ok) throw new ImageError({ httpStatus: res.status, message: scrub(raw.slice(0, 200)), provider: 'pixabay' });
        photos = (data.hits ?? []).filter((p) => !used.has(p.id) && isFabricPhoto(p.tags));
        if (photos.length) break;
      }
      if (!photos.length) throw new ImageError({ httpStatus: 404, message: `'${item}' 원단 사진을 찾지 못했어요`, provider: 'pixabay' });
      const photo = photos[seed % Math.min(photos.length, 5)];
      used.add(photo.id);
      const img = await fetchFn(photo.largeImageURL ?? photo.webformatURL);
      if (!img.ok) throw new ImageError({ httpStatus: img.status, message: '사진을 내려받지 못했어요', provider: 'pixabay' });
      return {
        buffer: Buffer.from(await img.arrayBuffer()),
        credit: { source: 'Pixabay', photographer: photo.user, photographerUrl: `https://pixabay.com/users/${photo.user}-${photo.user_id}/`, url: photo.pageURL, alt: photo.tags ?? '', query },
      };
    },
  };
}

/**
 * Pixabay 후보 사진 모으기: 사진 주문서의 소품마다 짧게 검색해서, 원단·바느질 사진만 최대 limit 장.
 * 돌려주는 것: [{ id, tags, previewURL, imageURL, credit }]
 */
export function makePixabayCandidates({ key, fetchFn = fetch } = {}) {
  if (!key) throw new Error('.env 에 PIXABAY_API_KEY 를 넣어 주세요.');
  const scrub = (t) => String(t).split(key).join('***');
  return async function candidates({ subject, limit = 12, exclude = new Set() }) {
    const items = String(subject).split(/[,.]/).map((x) => x.trim()).filter(Boolean);
    const terms = [...new Set(items.slice(0, 5).map((it) => searchTerms(it)[0]).filter(Boolean)), 'fabric texture', 'sewing craft'];
    const found = new Map();
    for (const q of terms) {
      if (found.size >= limit) break;
      const url = `https://pixabay.com/api/?${new URLSearchParams({ key, q: q.slice(0, 100), image_type: 'photo', safesearch: 'true', per_page: '20', lang: 'en' })}`;
      let res;
      try { res = await fetchFn(url); } catch (err) { throw new Error(scrub(err.message)); }
      const { raw, data } = await readJsonResponse(res);
      if (!res.ok) throw new ImageError({ httpStatus: res.status, message: scrub(raw.slice(0, 200)), provider: 'pixabay' });
      for (const p of (data.hits ?? []).filter((h) => isFabricPhoto(h.tags) && !exclude.has(h.id)).slice(0, 3)) {
        if (found.size < limit && !found.has(p.id)) {
          found.set(p.id, {
            id: p.id, tags: p.tags, query: q, previewURL: p.webformatURL ?? p.previewURL, imageURL: p.largeImageURL ?? p.webformatURL,
            credit: { source: 'Pixabay', photographer: p.user, photographerUrl: `https://pixabay.com/users/${p.user}-${p.user_id}/`, url: p.pageURL, alt: p.tags ?? '', query: q },
          });
        }
      }
    }
    return [...found.values()];
  };
}

const PICK_PHOTO_SYSTEM = `너는 원단 가게 홈페이지 배너의 사진 담당이다.
배너는 아주 넓고, 가운데는 크림색 바탕에 글이 있고, 왼쪽 끝과 오른쪽 끝에 정사각형 사진이 한 장씩 들어간다.
후보 사진을 하나씩 보고, 배너의 분위기(계절·행사·제목·포인트 색)에 가장 잘 어울리는 사진 두 장을 고른다.
- 왼쪽과 오른쪽은 서로 다른 사진. 둘이 같이 놓였을 때 색감이 어울리게.
- 원단·실·단추·리본·바느질 도구·계절 소품이 보이는 사진. 위에서 내려다본 사진(flat lay)이면 더 좋다.
- 사람 얼굴·몸, 글자·상표·로고, 음식, 자동차, 넥타이·완성된 옷 매장 사진은 고르지 않는다.
- 이유는 해요체 한 줄(40자 이하).`;

/** 사진을 끝내 못 구한 칸: 사진 없이 크림색 바탕 배너로 (지난 배너에 머물지 않게) */
function noPhoto(b, log) {
  delete b.image; delete b.images; b.imageCredits = {}; b.imageSource = 'none'; delete b.imageReason;
  log(`  → ${b.label}: 사진 없이 글만 있는 배너로 만들어요`);
}

/** AI 가 후보 사진을 직접 보고 왼쪽·오른쪽을 고른다. 돌려주는 것: { left, right, reason } (후보 id) */
export async function pickPhotos({ ai, banner, candidates, fetchFn = fetch }) {
  if (candidates.length < 2) throw new Error(`${banner.label}: 고를 사진 후보가 2장보다 적어요`);
  const images = [];
  for (const c of candidates) {
    const r = await fetchFn(c.previewURL);
    if (!r.ok) continue;
    images.push({ id: c.id, mimeType: 'image/jpeg', data: Buffer.from(await r.arrayBuffer()).toString('base64') });
  }
  if (!images.length) throw new Error(`${banner.label}: 후보 사진을 하나도 내려받지 못했어요`);
  const ids = images.map((im) => String(im.id));
  const schema = {
    type: 'object',
    properties: { left: { type: 'string', enum: ids }, right: { type: 'string', enum: ids }, reason: { type: 'string' } },
    required: ['left', 'right', 'reason'],
    additionalProperties: false,
  };
  const list = images.map((im, k) => `${k + 1}번째 사진 = id ${im.id} (태그: ${candidates.find((c) => c.id === im.id).tags})`).join('\n');
  const d = await askJson({
    ai,
    system: PICK_PHOTO_SYSTEM,
    images,
    prompt: `배너: [${banner.eyebrow ?? ''}] ${banner.title} — ${(banner.desc ?? []).join(' ')}\n주제: ${banner.label} · ${banner.theme}\n포인트 색: ${banner.pointColor ?? ''}\n\n사진은 위에 순서대로 ${images.length}장 있어요:\n${list}\n\n왼쪽(left)과 오른쪽(right) 사진 id 를 골라 주세요.`,
    schema,
    validate: (d) => [
      ...(!ids.includes(d.left) || !ids.includes(d.right) ? ['후보에 있는 id 만 골라 주세요'] : []),
      ...([...(d.reason ?? '')].length > 40 ? ['이유가 40자를 넘어요'] : []),
    ],
  });
  // 같은 사진을 두 번 고르면 오른쪽은 다른 후보로 바꾼다 (멈추지 않게)
  // (미리보기를 1장만 받았으면 내려받지 못한 후보 중에서라도 다른 것을, 2026-12-11 점검: 없으면 멈췄음)
  const right = d.right !== d.left ? d.right
    : (ids.find((id) => id !== d.left) ?? candidates.map((c) => String(c.id)).find((id) => id !== d.left) ?? d.left);
  return { left: Number(d.left), right: Number(right), reason: d.reason };
}

/** Pexels 무료 사진 검색. 같은 주에 같은 사진이 두 번 나오지 않게 used 로 거른다 */
export function makePexels({ key, fetchFn = fetch } = {}) {
  if (!key) throw new Error('.env 에 PEXELS_API_KEY 를 넣어 주세요.');
  const used = new Set();
  const scrub = (s) => String(s).split(key).join('***');
  return {
    name: 'pexels',
    model: 'Pexels 무료 사진',
    async get({ subject, side, seed = 0 }) {
      const query = sideQueries(subject)[side];
      const url = `https://api.pexels.com/v1/search?${new URLSearchParams({ query, orientation: 'square', per_page: '15' })}`;
      const res = await fetchFn(url, { headers: { authorization: key } });
      const { raw, data } = await readJsonResponse(res);
      if (!res.ok) throw new ImageError({ httpStatus: res.status, message: scrub(data.error ?? data.code ?? raw.slice(0, 200)), provider: 'pexels' });
      const photos = (data.photos ?? []).filter((p) => !used.has(p.id));
      if (!photos.length) throw new ImageError({ httpStatus: 404, message: `'${query}' 사진을 찾지 못했어요`, provider: 'pexels' });
      const photo = photos[seed % Math.min(photos.length, 5)];
      used.add(photo.id);
      const img = await fetchFn(photo.src.large2x ?? photo.src.large ?? photo.src.original);
      if (!img.ok) throw new ImageError({ httpStatus: img.status, message: '사진을 내려받지 못했어요', provider: 'pexels' });
      return {
        buffer: Buffer.from(await img.arrayBuffer()),
        credit: { source: 'Pexels', photographer: photo.photographer, photographerUrl: photo.photographer_url, url: photo.url, alt: photo.alt ?? '', query },
      };
    },
  };
}

/** Cloudflare 하루 무료 양(10,000 뉴런)을 다 쓴 것: 다시 해도 소용없다 (2026-12-11 확인: 429 + code 4006) */
export const isDailyLimit = (err) => /daily free allocation|code 4006/i.test(String(err?.message ?? err));

/** Cloudflare Workers AI 로 새로 그리기 */
/** 잠깐 막힌 것(429 바쁨, 5xx 서버 오류, 연결 끊김, 그림 없음)은 다시 해 본다. 열쇠·권한·주문서 문제(400·401·403)는 바로 포기 */
export const isRetryable = (err) => !(err instanceof ImageError) || !err.httpStatus || err.httpStatus === 429 || err.httpStatus >= 500 || err.httpStatus === 200;
export async function withRetry(fn, { waits = [5000, 20000, 60000], sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = () => {} } = {}) {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (err) {
      if (i >= waits.length || !isRetryable(err)) throw err;
      log(`  … Cloudflare 가 잠깐 안 돼서 ${Math.round(waits[i] / 1000)}초 뒤 다시 (${i + 2}번째)`);
      await sleep(waits[i]);
    }
  }
}

export function makeCloudflare({ account, token, model = CF_DEFAULT_MODEL, fetchFn = fetch, retry = {} } = {}) {
  if (!account || !token) throw new Error('.env 에 CLOUDFLARE_ACCOUNT_ID 와 CLOUDFLARE_API_TOKEN 을 넣어 주세요.');
  const scrub = (s) => String(s).split(token).join('***');
  return {
    name: 'cloudflare',
    model,
    wide: !model.includes('flux-1-schnell'),
    /** 넓은 사진 한 장 (flux-2 는 multipart 로 보낸다) */
    // 하루 양이 끝나면 이 회차의 남은 칸은 Cloudflare 를 부르지 않고 바로 차선책으로 (2026-12-11 시험 실행: 칸마다 1분 반씩 버림)
    exhausted: false,
    async drawWide({ subject, ref = null }) {
      if (this.exhausted) throw new ImageError({ httpStatus: 429, message: 'Cloudflare 하루 무료 양을 다 썼어요 (daily free allocation)', provider: 'cloudflare' });
      try {
        return await withRetry(() => this.drawWideOnce({ subject, ref }), { log: this.retryLog, ...retry });
      } catch (err) {
        if (isDailyLimit(err)) this.exhausted = true;
        throw err;
      }
    },
    async drawWideOnce({ subject, ref = null }) {
      const form = new FormData();
      form.append('prompt', widePrompt(subject, { ref }));
      form.append('width', String(WIDE_SIZE.width));
      form.append('height', String(WIDE_SIZE.height));
      attachFabricRef(form, ref);
      const res = await fetchFn(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/ai/run/${model}`, {
        method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form,
      });
      const { raw, data } = await readJsonResponse(res);
      const b64 = data.result?.image ?? data.image;
      if (!res.ok || !b64) {
        const msg = (data.errors ?? []).map((e) => `${e.message}${e.code ? ` (code ${e.code})` : ''}`).join(' / ') || raw.slice(0, 200);
        // 하루 양 끝은 400 으로 바꿔 다시 하지 않게 (design_photos.mjs 와 같은 규칙)
        throw new ImageError({ httpStatus: isDailyLimit(msg) ? 400 : res.status, message: scrub(msg), provider: 'cloudflare' });
      }
      return { buffer: Buffer.from(b64, 'base64'), credit: null };
    },
    async get({ subject, side, seed, steps = 8 }) {
      const prompt = sidePrompts(subject)[side];
      const res = await fetchFn(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/ai/run/${model}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ prompt, steps }), // flux-1-schnell 은 seed 를 받지 않음 (2026-12-11 확인)
      });
      const { raw, data } = await readJsonResponse(res);
      const b64 = data.result?.image ?? data.image;
      if (!res.ok || !b64) {
        const msg = (data.errors ?? []).map((e) => e.message).join(' / ') || raw.slice(0, 200);
        throw new ImageError({ httpStatus: res.status, message: scrub(msg), provider: 'cloudflare' });
      }
      return { buffer: Buffer.from(b64, 'base64'), credit: null };
    },
  };
}

/** .env 를 보고 사진 가져오는 곳을 고른다 */
export function makeImageSource({ env = process.env, fetchFn = fetch, retry = {} } = {}) {
  const chosen = (env.IMAGE_PROVIDER ?? '').trim().toLowerCase()
    || (env.CLOUDFLARE_API_TOKEN && env.CLOUDFLARE_ACCOUNT_ID ? 'cloudflare' : env.PIXABAY_API_KEY ? 'pixabay' : env.PEXELS_API_KEY ? 'pexels' : '');
  if (chosen === 'pixabay') return makePixabay({ key: env.PIXABAY_API_KEY, fetchFn });
  if (chosen === 'pexels') return makePexels({ key: env.PEXELS_API_KEY, fetchFn });
  if (chosen === 'cloudflare') return makeCloudflare({ account: env.CLOUDFLARE_ACCOUNT_ID, token: env.CLOUDFLARE_API_TOKEN, model: env.CF_IMAGE_MODEL || undefined, fetchFn, retry });
  if (!chosen) throw new Error('사진 열쇠가 없어요. .env 의 PIXABAY_API_KEY= 뒤에 Pixabay 열쇠를 넣어 주세요.');
  throw new Error(`IMAGE_PROVIDER 는 pixabay, pexels, cloudflare 중 하나 여야 해요 (지금: ${chosen})`);
}

export function explainImageError(err) {
  if (!(err instanceof ImageError)) return err?.message ?? String(err);
  if (isDailyLimit(err)) return `Cloudflare 하루 무료 양을 다 썼어요 (한국 시간 오전 9시에 다시 채워짐).\n${err.message}`;
  const who = err.provider === 'pixabay' ? 'Pixabay 열쇠(PIXABAY_API_KEY)' : err.provider === 'pexels' ? 'Pexels 열쇠(PEXELS_API_KEY)' : 'Cloudflare 열쇠(CLOUDFLARE_API_TOKEN)나 계정 번호(CLOUDFLARE_ACCOUNT_ID)';
  if (err.httpStatus === 401 || err.httpStatus === 403) return `${who}가 맞지 않아요.\n${err.message}`;
  if (err.httpStatus === 429) return `사진 가져오기를 너무 많이 했어요. 잠시 뒤 다시 해 주세요.\n${err.message}`;
  return `사진 오류 (${err.httpStatus}): ${err.message}`;
}

/**
 * 배너마다 왼쪽·오른쪽 사진을 dir/images 에 저장하고 banner.images(와 출처 imageCredits)를 채운다.
 * 이미 있는 사진은 건너뛴다(force 면 다시). 사진 주문서가 없는 칸은 비워 둔다.
 */
export async function drawBanners({ imageAi, banners, dir, force = false, log = () => {}, ai = null, candidates = null, fetchFn = fetch }) {
  if (imageAi.name === 'cloudflare') imageAi.retryLog = log;
  fs.mkdirSync(path.join(dir, 'images'), { recursive: true });
  const usedIds = new Set(banners.flatMap((b) => ['left', 'right'].map((s) => b.imageCredits?.[s]?.id)).filter(Boolean));
  for (const [i, b] of banners.entries()) {
    if (!b.imagePrompt) continue;
    const rels = { left: `images/${b.slot}-left.jpg`, right: `images/${b.slot}-right.jpg` };
    const missing = force || Object.values(rels).some((r) => !fs.existsSync(path.join(dir, r)));
    // 1순위 Cloudflare 넓은 사진 한 장 (글은 사진 위 오른쪽)
    const wideRel = `images/${b.slot}.jpg`;
    let fellBack = false;
    if (imageAi.name === 'cloudflare' && imageAi.wide) {
      const ref = fabricRef(b.photoFabric?.id); // 고른 실제 원단의 사진 (없으면 글로만)
      if (!force && fs.existsSync(path.join(dir, wideRel)) && canReuse(b, 'main', ref)) { b.image = wideRel; delete b.images; continue; }
      try {
        log(`${b.label} 넓은 사진 그리는 중 (Cloudflare)...`);
        const { buffer } = await imageAi.drawWide({ subject: b.imagePrompt.trim(), textSide: b.textSide ?? 'right', ref });
        fs.writeFileSync(path.join(dir, wideRel), buffer);
        markFabric(b, 'main', Boolean(ref));
        b.image = wideRel;
        b.textSide = b.textSide ?? 'right';
        delete b.images;
        b.imageCredits = {};
        b.imageSource = 'cloudflare';
        delete b.imageReason;
        continue;
      } catch (err) {
        markFabric(b, 'main', false);
        if (ref) { // 실제 원단을 정한 칸: 찾아온 사진은 다른 원단이라 넣지 않는다 → 웹사이트가 그 원단의 실제 사진을 보여 준다 (2026-12-15)
          log(`  ⚠ Cloudflare 로 못 그렸어요: ${explainImageError(err).split('\n')[0]}`);
          noPhoto(b, log);
          continue;
        }
        log(`  ⚠ Cloudflare 가 끝내 안 돼서 차선책(Pixabay)으로 바꿔요: ${explainImageError(err).split('\n')[0]}`);
        fellBack = true;
        if (!candidates) { noPhoto(b, log); continue; }
      }
    }
    // (정사각형 모델일 때) Cloudflare 로 왼쪽·오른쪽 두 장. 실패하면 Pixabay 고르기로
    if (imageAi.name === 'cloudflare' && !imageAi.wide && !fellBack && missing) {
      try {
        const drawn = {};
        for (const side of ['left', 'right']) {
          log(`${b.label} ${side === 'left' ? '왼쪽' : '오른쪽'} 사진 그리는 중 (Cloudflare)...`);
          drawn[side] = (await imageAi.get({ subject: b.imagePrompt.trim(), side })).buffer;
        }
        b.images = {};
        b.imageCredits = {};
        for (const side of ['left', 'right']) { fs.writeFileSync(path.join(dir, rels[side]), drawn[side]); b.images[side] = rels[side]; }
        b.imageSource = 'cloudflare';
        delete b.imageReason;
        continue;
      } catch (err) {
        if (!(ai && candidates)) throw err;
        log(`  ⚠ Cloudflare 가 안 돼서 Pixabay 로 바꿔요: ${explainImageError(err).split('\n')[0]}`);
        fellBack = true;
      }
    }
    if (imageAi.name === 'cloudflare' && !imageAi.wide && !missing) { b.images = { ...rels }; continue; }
    // AI 가 직접 보고 고르기 (사진 찾는 곳이 후보를 줄 수 있고, 묻기 도구가 있을 때)
    if (candidates && (missing || fellBack)) {
      let cands;
      try {
        log(`${b.label} 사진 후보 모으는 중...`);
        cands = await candidates({ subject: b.imagePrompt.trim(), exclude: usedIds });
        if (cands.length < 2) throw new Error('후보가 2장보다 적어요');
      } catch (err) {
        log(`  ⚠ Pixabay 도 안 돼요: ${explainImageError(err).split('\n')[0]}`);
        noPhoto(b, log);
        continue;
      }
      let choice;
      try {
        if (!ai) throw new Error('고를 AI 없음');
        log(`${b.label} 후보 ${cands.length}장을 AI 가 보고 고르는 중...`);
        choice = await pickPhotos({ ai, banner: b, candidates: cands, fetchFn });
      } catch (err) { // AI 가 못 고르면 검색 순서대로 (원단 사진만 남긴 후보라 크게 어긋나지 않음)
        log(`  ⚠ AI 가 사진을 못 골라서 검색 순서대로 써요 (${String(err.message ?? err).split('\n')[0]})`);
        choice = { left: cands[0].id, right: cands[1].id, reason: '검색 순서대로 고름' };
      }
      b.images = {};
      delete b.image;
      b.imageCredits = {};
      for (const side of ['left', 'right']) {
        const c = cands.find((x) => x.id === choice[side]);
        if (!c) { log(`  ⚠ 고른 사진(${choice[side]})이 후보에 없어요`); break; }
        const img = await fetchFn(c.imageURL).catch(() => ({ ok: false, status: 0 }));
        if (!img.ok) { log(`  ⚠ 사진을 내려받지 못했어요 (${img.status})`); break; }
        fs.writeFileSync(path.join(dir, rels[side]), Buffer.from(await img.arrayBuffer()));
        b.images[side] = rels[side];
        b.imageCredits[side] = { ...c.credit, id: c.id };
        usedIds.add(c.id);
      }
      if (!b.images.left || !b.images.right) { noPhoto(b, log); continue; }
      b.imageReason = choice.reason;
      b.imageSource = 'pixabay';
      log(`  → ${choice.reason}`);
      continue;
    }
    b.images = {};
    b.imageCredits = { ...(b.imageCredits ?? {}) };
    for (const side of ['left', 'right']) {
      const rel = `images/${b.slot}-${side}.jpg`;
      const file = path.join(dir, rel);
      if (force || !fs.existsSync(file)) {
        log(`${b.label} ${side === 'left' ? '왼쪽' : '오른쪽'} 사진 가져오는 중...`);
        const { buffer, credit } = await imageAi.get({ subject: b.imagePrompt.trim(), side, seed: i * 2 + (side === 'right' ? 1 : 0) });
        fs.writeFileSync(file, buffer);
        b.imageCredits[side] = credit;
      }
      b.images[side] = rel;
    }
  }
  return banners;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const week = periodStart(process.argv[2] ?? todayKst());
  const force = process.argv.includes('--force');
  const dir = path.join(ROOT, 'out', week);
  const planFile = path.join(dir, 'plan.json');
  try {
    if (!fs.existsSync(planFile)) throw new Error(`out/${week}/plan.json 이 없어요. 먼저 npm run plan -- ${week} 를 해 주세요.`);
    loadEnv();
    const src = process.argv.indexOf('--source');
    if (src > 0 && process.argv[src + 1]) process.env.IMAGE_PROVIDER = process.argv[src + 1];
    const imageAi = makeImageSource();
    const plan = JSON.parse(fs.readFileSync(planFile, 'utf8'));
    // Pixabay + 묻기 도구(제미나이)가 있으면 AI 가 후보 사진을 보고 고른다
    let ai = null;
    let candidates = null;
    if ((imageAi.name === 'pixabay' || imageAi.name === 'cloudflare') && process.env.PIXABAY_API_KEY) {
      try { candidates = makePixabayCandidates({ key: process.env.PIXABAY_API_KEY }); } catch { candidates = null; }
      try { ai = makeAi({ log: (m) => console.log(`  ⚠ ${m}`) }); } catch { ai = null; } // AI 가 없어도 후보 순서대로 고른다
    }
    console.log(`${week} 주 사진 넣기 · ${imageAi.name === 'cloudflare' ? `Cloudflare 그리기 (안 되면 Pixabay${ai ? `+${ai.name} 고르기` : ''})` : `${imageAi.model}${ai ? ` · 고르기 ${ai.name} ${ai.model}` : ''}`}`);
    await drawBanners({ imageAi, banners: plan.banners, dir, force, ai, candidates, log: (m) => console.log(`  ${m}`) });
    plan.imageSource = imageAi.name;
    fs.writeFileSync(planFile, `${JSON.stringify(plan, null, 2)}\n`);
    console.log(`저장: out/${week}/images/ · 이제 npm run render -- ${week}`);
  } catch (err) {
    console.error(err instanceof ImageError ? explainImageError(err) : explainError(err));
    process.exitCode = 1;
  }
}
