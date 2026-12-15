// 웹사이트 배너 디자인용 사진 세트 그리기 (2026-12-11 사용자 결정: 사진도 회차마다 새로).
// 웹사이트(큰장이음) 배너는 칸마다 사진 여러 장을 톱니 테두리·둥근 틀·번호표 같은 원단 가게 소재로 배치한다.
// 이 단계는 그 자리 크기로, 제미나이가 칸마다 쓴 사진 묘사(designPrompts, 없으면 큰 사진 묘사 imagePrompt)를 그린다.
// 2026-12-11 사용자: 사진을 만드는 조건은 코드가 정하지 않고 제미나이가 생각해서 정한다 → 코드는 자리 크기만 알려 준다.
//   저장: out/<회차>/images/design/<칸>-<a|b|c>.jpg, plan.json 의 banner.photos = { a, b, c }
//   한 장이 안 돼도 회차는 멈추지 않는다. 그 자리는 웹사이트가 넣어 둔 기본 사진을 쓴다.
// 실행: `npm run design-photos -- 2026-12-21` (다시 그리기: --force)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, loadEnv, periodStart, todayKst } from './lib.mjs';
import { makeCloudflare, withRetry, explainImageError, ImageError, isDailyLimit, fitPrompt, attachFabricRef, markFabric, canReuse } from './image.mjs';
import { fabricRef, withFabricRef } from './photo_fabric.mjs';

/** 칸마다 웹사이트 배치에 맞춘 사진 자리 크기 (장면은 정하지 않는다: 제미나이가 designPrompts 로 쓴다) */
export const PHOTO_SETS = {
  holiday: [{ key: 'a', width: 896, height: 1024 }, { key: 'b', width: 896, height: 896 }],
  season: [{ key: 'a', width: 768, height: 1024 }, { key: 'b', width: 896, height: 800 }, { key: 'c', width: 896, height: 800 }],
  diy: [{ key: 'a', width: 896, height: 1024 }, { key: 'b', width: 1024, height: 768 }],
  baby: [{ key: 'a', width: 896, height: 1024 }, { key: 'b', width: 896, height: 896 }],
  trend: [{ key: 'a', width: 832, height: 1024 }, { key: 'b', width: 896, height: 896 }],
  search: [{ key: 'a', width: 896, height: 896 }, { key: 'b', width: 896, height: 896 }, { key: 'c', width: 896, height: 896 }],
  new: [{ key: 'a', width: 1024, height: 1024 }],
};

/** 자리 모양을 제미나이에게 알려 줄 말 (예: '896x1024 세로로 긴') */
export const shapeOf = ({ width, height }) => `${width}x${height} ${width === height ? '정사각형' : width > height ? '가로로 긴' : '세로로 긴'}`;

/** 칸 하나의 사진 주문서들: 제미나이가 쓴 자리별 묘사, 빠진 자리는 큰 사진 묘사. ref: 실제 원단 사진을 같이 보낼 때 */
export function designPrompts(banner, { ref = null } = {}) {
  const set = PHOTO_SETS[banner.slot];
  const own = Array.isArray(banner.designPrompts) ? banner.designPrompts : [];
  if (!set) return [];
  return set.map((p, i) => ({ ...p, text: String(own[i] ?? '').trim() || String(banner.imagePrompt ?? '').trim() }))
    .filter((p) => p.text)
    .map(({ text, ...p }) => { const t = `Photograph for a fabric shop website banner. ${text}`; return { ...p, prompt: fitPrompt(ref ? withFabricRef(t) : t) }; });
}

/** 이번 회차 배너마다 사진 세트를 그려 dir/images/design 에 저장하고 banner.photos 를 채운다 */
export async function drawDesignPhotos({ draw, banners, dir, force = false, log = () => {} }) {
  fs.mkdirSync(path.join(dir, 'images', 'design'), { recursive: true });
  let made = 0; let failed = 0;
  for (const b of banners) {
    const ref = fabricRef(b.photoFabric?.id); // 큰 사진과 같은 실제 원단 (2026-12-15)
    const shots = designPrompts(b, { ref });
    if (!shots.length) continue;
    b.photos = {};
    for (const s of shots) {
      const rel = `images/design/${b.slot}-${s.key}.jpg`;
      const file = path.join(dir, rel);
      if (!force && fs.existsSync(file) && canReuse(b, `photo-${s.key}`, ref)) { b.photos[s.key] = rel; continue; }
      try {
        log(`${b.label ?? b.slot} 디자인 사진 ${s.key} 그리는 중...`);
        fs.writeFileSync(file, await draw({ prompt: s.prompt, width: s.width, height: s.height, ref }));
        b.photos[s.key] = rel;
        markFabric(b, `photo-${s.key}`, Boolean(ref));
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

// 하루 무료 양(10,000 뉴런)을 다 쓴 것: 다시 해도 소용없으니 바로 멈춘다 (image.mjs 에 있는 규칙을 같이 쓴다)
export { isDailyLimit };

/** Cloudflare 로 원하는 크기 한 장 (flux-2 는 multipart) */
export function makeDesignDrawer({ account, token, model, fetchFn = fetch, log = () => {} }) {
  const cf = makeCloudflare({ account, token, model, fetchFn });
  if (!cf.wide) throw new Error('디자인 사진은 크기를 고를 수 있는 모델(flux-2)로만 그려요. CF_IMAGE_MODEL 을 비워 주세요.');
  const scrub = (s) => String(s).split(token).join('***');
  return async ({ prompt, width, height, ref = null }) => withRetry(async () => {
    const form = new FormData();
    form.append('prompt', prompt);
    form.append('width', String(width));
    form.append('height', String(height));
    attachFabricRef(form, ref);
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
