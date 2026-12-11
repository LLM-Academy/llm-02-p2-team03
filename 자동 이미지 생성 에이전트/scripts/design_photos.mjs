// 웹사이트 배너 디자인용 사진 세트 그리기 (2026-12-11 사용자 결정: 사진도 회차마다 새로).
// 웹사이트(큰장이음) 배너는 칸마다 사진 여러 장을 톱니 테두리·둥근 틀·번호표 같은 원단 가게 소재로 배치한다.
// 이 단계는 그 자리에 맞는 크기·구도로, 이번 회차 배너의 사진 주문서(imagePrompt: AI 가 쓴 원단·소품 목록)를 그린다.
//   저장: out/<회차>/images/design/<칸>-<a|b|c>.jpg, plan.json 의 banner.photos = { a, b, c }
//   한 장이 안 돼도 회차는 멈추지 않는다. 그 자리는 웹사이트가 넣어 둔 기본 사진을 쓴다.
// 실행: `npm run design-photos -- 2026-12-21` (다시 그리기: --force)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, loadEnv, periodStart, todayKst } from './lib.mjs';
import { makeCloudflare, withRetry, explainImageError, ImageError } from './image.mjs';

const END = 'Photorealistic lifestyle product photograph for a fabric shop, natural true-to-life fabric colors and textures, high detail. No text, no letters, no numbers, no logos, no people, no hands.';
const TOOL_WORD = /book|roll|spool|scissor|tape|paper|tag|pin\b|pins|needle|chalk/i;
const FABRIC_WORD = /fabric|cotton|linen|quilt|fleece|wool|flannel|felt|gauze|knit|corduroy|oxford|canvas|velvet|satin|silk|plaid|tartan|tweed|denim|minky|boucle|sherpa|blanket|throw|cushion|vest|bag|tote|pouch|apron|scarf|made of|handmade|sewn/i;

/** 사진 주문서를 소품 목록으로 나누고, 원단·만든 물건 쪽을 따로 고른다 */
export function splitSubject(subject) {
  const items = String(subject ?? '').replace(/\.\s*$/, '').split(/,\s*/).map((s) => s.trim()).filter(Boolean);
  const fabrics = items.filter((s) => FABRIC_WORD.test(s) && !TOOL_WORD.test(s));
  return { items, fabrics: fabrics.length ? fabrics : items };
}
// '접힌·쌓인·새' 같은 꾸밈말을 떼어 'X 로 만든' 에 넣을 원단 이름만
export const material = (s) => String(s).replace(/^(a |an |the )?((brand new|stacked|folded|neatly|soft|plain|small|pieces of|piece of) )+/i, '').trim();
const pick = (list, i) => list[i % Math.max(list.length, 1)] ?? 'neatly folded cotton fabric';

/** 칸마다 웹사이트 배치에 맞춘 사진 자리: 크기와 구도. ({ items, fabrics, all }) => 장면 */
export const PHOTO_SETS = {
  holiday: [
    { key: 'a', width: 896, height: 1024, shot: ({ all }) => `Elegant seasonal still life on a dark walnut wooden table: ${all}. Warm moody light, rich shadows, tall vertical composition.` },
    { key: 'b', width: 896, height: 896, shot: ({ fabrics }) => `Cozy close-up: ${pick(fabrics, 0)} softly draped over a wooden armchair, warm blurred lights in the background, evening glow.` },
  ],
  season: [
    { key: 'a', width: 768, height: 1024, shot: ({ fabrics }) => `Calm minimal interior using ${fabrics.slice(0, 3).join(' and ')} as bedding and throws, soft daylight through sheer curtains, tall vertical composition.` },
    { key: 'b', width: 896, height: 800, shot: ({ fabrics, items }) => `Minimal still life: ${pick(fabrics, 0)} neatly folded on a wooden stool beside ${pick(items, items.length - 1)}, soft daylight.` },
    { key: 'c', width: 896, height: 800, shot: ({ fabrics }) => `Minimal still life: ${pick(fabrics, 1)} folded on a wooden bench, soft sunlight and window shadows, warm quiet interior.` },
  ],
  diy: [
    { key: 'a', width: 896, height: 1024, shot: ({ fabrics }) => `A finished handmade item: ${pick(fabrics, 0)}, placed on a simple wooden chair, centered, minimal interior, soft afternoon light.` },
    { key: 'b', width: 1024, height: 768, shot: ({ fabrics }) => `Top-down flat lay on a green cutting mat: ${pick(fabrics, 1)} with a paper sewing pattern pinned on it, tailor chalk, pins, fabric scissors and a measuring tape.` },
  ],
  baby: [
    { key: 'a', width: 896, height: 1024, shot: ({ fabrics }) => `Airy calm nursery: a white wooden baby crib with ${pick(fabrics, 0)}, gentle morning light, soft pastel tones.` },
    { key: 'b', width: 896, height: 896, shot: ({ fabrics }) => `Top-down on white linen: a tiny handmade baby item made of ${material(pick(fabrics, 1))}, with knitted ivory booties, soft light.` },
  ],
  trend: [
    { key: 'a', width: 832, height: 1024, shot: ({ fabrics }) => `Editorial fashion still life in a minimal beige room: a garment made of ${material(pick(fabrics, 0))} hanging on a wooden hanger on a wall hook, ${pick(fabrics, 1)} folded on a wooden chair below, soft daylight.` },
    { key: 'b', width: 896, height: 896, shot: ({ fabrics }) => `Close-up of folded fabrics layered: ${fabrics.slice(0, 3).join(', ')}, crisp weave texture detail, soft light.` },
  ],
  search: [
    { key: 'a', width: 896, height: 896, shot: ({ fabrics }) => `A handmade item made of ${material(pick(fabrics, 0))} hanging on a wooden hanger against a plain warm white wall, soft light, centered.` },
    { key: 'b', width: 896, height: 896, shot: ({ fabrics }) => `A handmade bag or cushion made of ${material(pick(fabrics, 1))} on a wooden stool, warm white background, soft light, centered.` },
    { key: 'c', width: 896, height: 896, shot: ({ fabrics }) => `A neat stack of folded fabrics on a wooden table: ${fabrics.slice(0, 3).join(', ')}, soft shadows.` },
  ],
  new: [
    { key: 'a', width: 1024, height: 1024, shot: ({ fabrics }) => `Top-down flat lay of nine neatly folded fabric squares in a 3 by 3 grid on a light linen background, all different: ${fabrics.slice(0, 9).join(', ')}, plus other plain cotton and linen fabrics in harmonious colors. Soft even light.` },
  ],
};

/** 칸 하나의 사진 주문서들 (기리는 날 칸은 조용한 꽃 정물만) */
export function designPrompts(banner) {
  const set = PHOTO_SETS[banner.slot];
  if (!set || !banner.imagePrompt) return [];
  if (banner.memorial) {
    return set.map((p) => ({ ...p, prompt: `Quiet calm still life: ${banner.imagePrompt.trim()} Soft natural light, muted tones. ${END}` }));
  }
  const { items, fabrics } = splitSubject(banner.imagePrompt);
  const all = items.join(', ');
  return set.map((p) => ({ ...p, prompt: `${p.shot({ items, fabrics, all })} ${END}` }));
}

/** 이번 회차 배너마다 사진 세트를 그려 dir/images/design 에 저장하고 banner.photos 를 채운다 */
export async function drawDesignPhotos({ draw, banners, dir, force = false, log = () => {} }) {
  fs.mkdirSync(path.join(dir, 'images', 'design'), { recursive: true });
  let made = 0; let failed = 0;
  for (const b of banners) {
    const shots = designPrompts(b);
    if (!shots.length) continue;
    b.photos = {};
    for (const s of shots) {
      const rel = `images/design/${b.slot}-${s.key}.jpg`;
      const file = path.join(dir, rel);
      if (!force && fs.existsSync(file)) { b.photos[s.key] = rel; continue; }
      try {
        log(`${b.label ?? b.slot} 디자인 사진 ${s.key} 그리는 중...`);
        fs.writeFileSync(file, await draw({ prompt: s.prompt, width: s.width, height: s.height }));
        b.photos[s.key] = rel;
        made++;
      } catch (err) {
        failed++;
        if (isDailyLimit(err)) {
          log('  ⚠ Cloudflare 하루 무료 양을 다 썼어요. 남은 사진은 건너뛰고 웹사이트 기본 사진을 써요 (한국 시간 오전 9시에 다시 채워짐).');
          if (!Object.keys(b.photos).length) delete b.photos;
          return { made, failed, limited: true };
        }
        log(`  ⚠ 못 그렸어요. 웹사이트 기본 사진을 써요: ${explainImageError(err).split('\n')[0]}`);
      }
    }
    if (!Object.keys(b.photos).length) delete b.photos;
  }
  return { made, failed };
}

// 하루 무료 양(10,000 뉴런)을 다 쓴 것: 다시 해도 소용없으니 바로 멈춘다 (2026-12-11 확인: 429 + code 4006)
export const isDailyLimit = (err) => /daily free allocation|code 4006/i.test(String(err?.message ?? err));

/** Cloudflare 로 원하는 크기 한 장 (flux-2 는 multipart) */
export function makeDesignDrawer({ account, token, model, fetchFn = fetch, log = () => {} }) {
  const cf = makeCloudflare({ account, token, model, fetchFn });
  if (!cf.wide) throw new Error('디자인 사진은 크기를 고를 수 있는 모델(flux-2)로만 그려요. CF_IMAGE_MODEL 을 비워 주세요.');
  const scrub = (s) => String(s).split(token).join('***');
  return async ({ prompt, width, height }) => withRetry(async () => {
    const form = new FormData();
    form.append('prompt', prompt);
    form.append('width', String(width));
    form.append('height', String(height));
    const res = await fetchFn(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/ai/run/${cf.model}`, {
      method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form,
    });
    const raw = await res.text();
    let data = {};
    try { data = JSON.parse(raw); } catch { /* 아래에서 오류로 */ }
    const b64 = data.result?.image ?? data.image;
    if (!res.ok || !b64) {
      const msg = (data.errors ?? []).map((e) => `${e.message} (code ${e.code})`).join(' / ') || raw.slice(0, 200);
      // 하루 양 끝은 400 으로 바꿔 다시 하지 않게
      throw new ImageError({ httpStatus: isDailyLimit(msg) ? 400 : res.status, message: scrub(msg), provider: 'cloudflare' });
    }
    return Buffer.from(b64, 'base64');
  }, { log });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const week = periodStart(process.argv.slice(2).find((a) => !a.startsWith('--')) ?? todayKst());
  const dir = path.join(ROOT, 'out', week);
  const planFile = path.join(dir, 'plan.json');
  // 사진 세트는 덤이다: 열쇠가 없거나 다 실패해도 회차는 계속 (exit 0)
  try {
    if (!fs.existsSync(planFile)) throw new Error(`out/${week}/plan.json 이 없어요.`);
    loadEnv();
    const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token, CF_IMAGE_MODEL } = process.env;
    if (!account || !token) {
      console.log('Cloudflare 열쇠가 없어 디자인 사진은 건너뛰어요. 웹사이트는 기본 사진을 써요.');
    } else {
      const draw = makeDesignDrawer({ account, token, model: CF_IMAGE_MODEL || undefined, log: (m) => console.log(m) });
      const plan = JSON.parse(fs.readFileSync(planFile, 'utf8'));
      console.log(`${week} 회차 디자인 사진 세트 그리기 (Cloudflare)`);
      const { made, failed } = await drawDesignPhotos({ draw, banners: plan.banners ?? [], dir, force: process.argv.includes('--force'), log: (m) => console.log(`  ${m}`) });
      fs.writeFileSync(planFile, `${JSON.stringify(plan, null, 2)}\n`);
      console.log(`새로 그림 ${made}장${failed ? ` · 못 그림 ${failed}장 (기본 사진으로)` : ''} · 저장: out/${week}/images/design/`);
    }
  } catch (err) {
    console.log(`⚠ 디자인 사진 단계를 건너뛰어요: ${err.message ?? err}`);
  }
}
