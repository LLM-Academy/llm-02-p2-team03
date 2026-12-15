// 6단계: 사진 검수 (기획서 '에이전트 작동 흐름' 6번, 2026-12-11 사용자 요청으로 추가).
// AI(제미나이 무료)가 배너 사진을 직접 보고 글씨·계절·실제 가게처럼 보이는지·주문서와 맞는지·이상한 모양을 본다.
// 사람은 나와도 된다 (2026-12-13 사용자 결정). 다만 일그러진 손·얼굴은 '이상한 모양'으로 떨어뜨린다.
//   배너 큰 사진: 한 번 떨어지면 글씨가 끼어들 틈이 없는 원단 장면으로 다시 그려 한 번 더 본다. 두 번 떨어지면 사진 없이 글만(기본 배너).
//   웹사이트 디자인 사진(photos): 떨어지면 그 자리를 비운다(무료 양을 아끼려고 다시 그리지 않음). '원단이 다름'일 때만 같은 원단으로 한 번 다시 그려 본다.
//   AI 가 본 색·무늬를 적게 하고, 실제 원단 자료와 맞는지는 코드가 다시 본다(photo_fabric.mjs seenMismatch). 글도 같이 읽어 이상하면 규칙표 문구로 바꾼다 (2026-12-15)
//   실제 원단 사진을 보고 그린 사진은 그 원단 견본과 같은지도 본다('원단이 다름', 2026-12-15). 다시 그려도 다르면 그 사진을 뺀다
//   (배너 사진과 원단 동그라미가 어긋나지 않게, 2026-12-15 사용자). 남은 사진이 없으면 웹사이트가 그 원단의 실제 사진을 보여 준다.
//   AI 를 못 부르는 날은 검수를 건너뛰고 그 사실을 기록한다(지금까지처럼 올라감). 회차는 멈추지 않는다.
// 결과는 plan.json 의 banner.review 에 남는다(9단계 기록).
// 실행: `npm run review -- 2026-12-21`
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, loadEnv, periodStart, todayKst } from './lib.mjs';
import { makeAi, askJson, explainError } from './ai.mjs';
import { makeImageSource, explainImageError, markFabric } from './image.mjs';
import { fabricRef, loadPhotoFabrics, seenMismatch, SEEN_COLORS, SEEN_PATTERNS } from './photo_fabric.mjs';
import { designPrompts, makeDesignDrawer } from './design_photos.mjs';
import { textRoomFor } from './text_room.mjs';

export const PROBLEMS = ['글씨', '계절', '실제 가게', '주문서와 다름', '이상한 모양', '글 자리 가림', '부탁과 다름', '원단이 다름'];
const NOTE_MAX = 60;

const REVIEW_SYSTEM = `너는 원단 쇼핑몰 배너 사진을 올리기 전에 보는 검수자다. 사진마다 아래를 본다.
- 글씨: 글자·숫자·로고·간판·상표가 보이면 안 된다(원단 무늬처럼 읽히지 않는 모양은 괜찮다).
- 사람: 사람·손이 나와도 괜찮다(바느질하는 손, 원단을 고르는 모습 등). 다만 원단·만든 물건이 주인공이어야 하고, 손가락 수가 이상하거나 얼굴이 일그러진 것은 '이상한 모양'으로 떨어뜨린다.
- 계절: 배너 주제의 계절과 어긋나는 소품(예: 한겨울 배너에 수박·바다)이 없어야 한다.
- 실제 가게: 실제 가게 간판, 시장 풍경, 특정 브랜드처럼 보이면 안 된다.
- 주문서와 다름: 사진 주문서의 주인공(원단·만든 물건)이 사진에 보여야 한다.
- 이상한 모양: 녹아내린 물건, 손가락 같은 덩어리, 깨진 그림처럼 AI 그림 티가 크게 나면 안 된다.
- 글 자리 가림(key 가 main 인 넓은 사진만): 사진 주문서에 'uncluttered' 로 적힌 자리(배너마다 가운데·왼쪽·오른쪽·위·아래·모서리 등)에 웹사이트 글이 올라간다. 주인공 원단·완성품이 대부분 그 자리에 있어 글에 가려지면 떨어뜨린다. 그 자리에 흐린 배경이나 작은 소품만 있으면 괜찮다.
- 부탁과 다름(관리자 부탁이 주어진 사진만): 관리자가 다시 만들어 달라며 적은 부탁대로 되었는지 본다. 부탁에 나온 물건이 사진에 없거나(예: '가방끈을 초록색으로'인데 가방이 없고 끈만 있음) 부탁과 반대로 되었으면 떨어뜨린다.
- 원단이 다름(원단 견본이 같이 주어진 사진만): 맨 뒤의 견본은 실제로 파는 원단을 가까이 찍은 사진이다. 손님이 보고 '이 원단으로 만든 것'이라고 믿을 만한지 본다. 주인공 물건의 원단 색 계열이나 무늬 종류가 견본과 다르면(예: 견본은 빨간 체크인데 사진은 초록 민무늬) 떨어뜨린다. 빛 때문에 조금 밝거나 어두운 것, 무늬 크기가 조금 다른 것은 통과다.
- seen(원단 견본이 같이 주어졌을 때): 판정과 따로, 주인공 물건의 원단에서 실제로 보이는 색을 많이 보이는 순으로 1~2개(colors), 무늬를 하나(pattern) 적는다. 견본이 아니라 그 사진에서 보이는 대로 적는다. 배경·소품 색은 적지 않는다.
- copy(배너 글): 작은 문구·제목·설명에 맞춤법 오류, 뜻이 통하지 않거나 사전에 없는 말, 어색해서 손님이 이상하게 느낄 말, 근거 없는 과장이 있으면 ok: false. 사진 속 원단(견본 이름)과 반대되는 색·무늬를 사진 속 물건처럼 말해도 ok: false. 취향 차이는 통과다.
조금 아쉬운 정도는 통과(ok: true)다. 손님이 보면 이상하다고 느낄 것만 떨어뜨린다.
note 는 해요체 한 줄(60자 이하)로 떨어뜨린 까닭이나 통과 이유를 쓴다.`;

/** 검수할 사진들: 배너 큰 사진(main: image 또는 left·right) + 디자인 사진(photos.a…) */
export function photosOf(b) {
  const list = [];
  if (b.image) list.push({ key: 'main', rel: b.image });
  if (b.images) { list.push({ key: 'left', rel: b.images.left }); list.push({ key: 'right', rel: b.images.right }); }
  for (const [k, rel] of Object.entries(b.photos ?? {})) list.push({ key: `photo-${k}`, rel });
  return list;
}

/** 배너 한 장의 사진들을 한 번에 보여 주고 사진마다 판정을 받는다 */
export async function reviewPhotos({ ai, banner, photos, dir, readFile = fs.readFileSync }) {
  const images = photos.map((p) => ({ mimeType: 'image/jpeg', data: readFile(path.join(dir, p.rel)).toString('base64') }));
  const keys = photos.map((p) => p.key);
  // 실제 원단을 보고 그린 사진이 있으면 그 원단 견본을 맨 뒤에 같이 보여 준다
  const withFabric = keys.filter((k) => banner.fabricShown?.includes(k));
  const swatch = withFabric.length ? fabricRef(banner.photoFabric?.id) : null;
  if (swatch) images.push({ mimeType: 'image/jpeg', data: swatch.toString('base64') });
  const schema = {
    type: 'object',
    properties: {
      photos: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            key: { type: 'string', enum: keys },
            ok: { type: 'boolean' },
            problems: { type: 'array', items: { type: 'string', enum: PROBLEMS } },
            note: { type: 'string' },
            ...(swatch ? { seen: { type: 'object', properties: { colors: { type: 'array', items: { type: 'string', enum: SEEN_COLORS } }, pattern: { type: 'string', enum: SEEN_PATTERNS } }, required: ['colors', 'pattern'], additionalProperties: false } } : {}),
          },
          required: ['key', 'ok', 'problems', 'note', ...(swatch ? ['seen'] : [])],
          additionalProperties: false,
        },
      },
    copy: { type: 'object', properties: { ok: { type: 'boolean' }, note: { type: 'string' } }, required: ['ok', 'note'], additionalProperties: false },
    },
    required: ['photos', 'copy'],
    additionalProperties: false,
  };
  const d = await askJson({
    ai,
    system: REVIEW_SYSTEM,
    images,
    prompt: `배너: [${banner.eyebrow ?? ''}] ${banner.title ?? ''} — ${(banner.desc ?? []).join(' ')}\n주제: ${banner.label ?? banner.slot} · ${banner.theme ?? ''}\n사진 주문서: ${banner.imagePrompt ?? ''}${banner.redoNote ? `\n관리자 부탁(이번에 다시 만든 이유): ${banner.redoNote}${banner.redoBefore ? `\n고치기 전 사진의 주인공: ${banner.redoBefore} — 부탁한 곳 말고는 이 주인공이 그대로 있어야 해요. 주인공이 없어지거나 다른 물건이 되면 '부탁과 다름'` : ''}` : ''}\n\n사진은 위에 순서대로 ${photos.length}장 있어요. 순서대로 key 는 ${keys.join(', ')} 예요.${swatch ? ` 그 뒤 맨 마지막 한 장은 판정할 사진이 아니라 진짜 원단 견본이에요(${banner.photoFabric.name}). ${withFabric.join(', ')} 사진이 이 원단으로 만든 것처럼 보이는지 봐 주세요.` : ''}\n사진마다 하나씩 판정해 주세요.`,
    schema,
    validate: (x) => [
      ...keys.filter((k) => !x.photos.some((p) => p.key === k)).map((k) => `${k} 판정이 빠졌어요`),
      ...x.photos.filter((p) => [...p.note].length > NOTE_MAX).map((p) => `${p.key} note 가 ${NOTE_MAX}자를 넘어요`),
      ...x.photos.filter((p) => !p.ok && !p.problems.length).map((p) => `${p.key} 를 떨어뜨렸으면 problems 를 하나 이상 골라 주세요`),
    ],
  });
  const real = swatch ? fabricOf(banner.photoFabric.id) : null;
  const out = Object.fromEntries(keys.map((k) => {
    const p = d.photos.find((x) => x.key === k);
    // AI 가 통과시켜도, 적은 색·무늬가 실제 원단과 다르면 코드가 떨어뜨린다
    const wrong = real && withFabric.includes(k) ? seenMismatch(real, p.seen) : '';
    if (wrong) return [k, { ok: false, problems: [...new Set([...(p.ok ? [] : p.problems), '원단이 다름'])], note: wrong }];
    return [k, { ok: Boolean(p.ok), problems: p.ok ? [] : p.problems, note: p.note.trim() }];
  }));
  if (d.copy && d.copy.ok === false) Object.defineProperty(out, 'copy', { value: String(d.copy.note ?? '').trim() || '글이 어색해요', enumerable: false }); // 사진 판정 목록에는 섞지 않는다
  return out;
}
let known = null;
const fabricOf = (id) => (known ??= new Map(loadPhotoFabrics().map((f) => [f.id, f]))).get(id) ?? null;

/** 글에 문제가 있으면 규칙표 문구로 바꾼다. 관리자가 부탁해서 쓴 글이거나 바꿀 문구가 없으면 그대로 두고 사람에게 알린다 */
function fixCopy(b, note, log) {
  const before = `[${b.eyebrow}] ${b.title} — ${(b.desc ?? []).join(' ')}`;
  if (b.safeCopy && !b.redoNote && !b.keptWords) {
    Object.assign(b, b.safeCopy);
    log(`  ✎ 글을 바꿨어요 (${note}): ${before} → ${b.title}`);
    return { fixed: true, note, before };
  }
  log(`  ⚠ 글을 사람이 봐 주세요: ${note}`);
  return { fixed: false, note, before };
}

// 다시 그릴 때: 글씨가 끼어들 틈이 없고 일그러질 손·얼굴이 없는 원단 장면으로 (안전하게 다시 그리는 것이라 사람은 빼고 그림)
// 다시 그릴 때: 그 배너 배치의 글 자리 문장 (text_room.mjs, 2026-12-13 밤: 배너마다 글 자리가 다름)
export const saferSubject = (subject, look) => `${String(subject ?? '').trim().replace(/\.\s*$/, '')}. Only fabrics and the handmade fabric items named above (keep them), absolutely no people, no hands, no faces, no text, no signs. ${look ? `Composition: ${textRoomFor(look)}.` : 'All main items on the left half, the right half empty and softly blurred.'}`;

function dropMain(b, log) {
  markFabric(b, 'main', false);
  delete b.image; delete b.images; b.imageCredits = {}; b.imageSource = 'none'; delete b.imageReason;
  log(`  → ${b.label ?? b.slot}: 사진이 검수를 두 번 통과하지 못해 사진 없이 글만 있는 기본 배너로 바꿔요`);
}

/** 디자인 사진의 원단만 견본과 다를 때: 같은 원단으로 한 번 다시 그려 통과하면 true */
async function retryPhoto({ ai, b, key, dir, redrawPhoto, readFile, writeFile, review, log }) {
  const ref = fabricRef(b.photoFabric?.id);
  if (!redrawPhoto || !ref) return false;
  try {
    log(`  디자인 사진 ${key.slice(6)}: 원단이 견본과 달라 다시 그려요...`);
    const rel = b.photos[key.slice(6)];
    writeFile(path.join(dir, rel), await redrawPhoto({ banner: b, key: key.slice(6), ref }));
    markFabric(b, key, true);
    const again = await reviewPhotos({ ai, banner: b, photos: [{ key, rel }], dir, readFile });
    review.photos[key] = again[key];
    review.rounds = 2;
    return again[key].ok;
  } catch (err) {
    log(`  ⚠ 다시 그리기·검수를 못 했어요: ${(err.provider ? explainImageError(err) : explainError(err)).split('\n')[0]}`);
    return false;
  }
}

/**
 * 이번 회차 배너 사진을 모두 검수한다. banner.review = { status, checkedAt, rounds, photos:{ key:{ok,problems,note} } }
 * redrawWide({ subject, textSide, ref }) -> Buffer : 큰 사진 다시 그리기(없으면 다시 그리지 않고 바로 글만으로)
 * redrawPhoto({ banner, key, ref }) -> Buffer : 디자인 사진 한 장 다시 그리기(원단이 다를 때만. 없으면 그 자리를 비움)
 */
export async function reviewBanners({ ai, banners, dir, redrawWide = null, redrawPhoto = null, log = () => {}, now = () => new Date(), readFile, writeFile = fs.writeFileSync }) {
  const tally = { pass: 0, fixed: 0, dropped: 0, skipped: 0 };
  for (const b of banners) {
    if (b.kept) continue; // 다시 만들기에서 그대로 둔 칸 (이미 검수하고 올렸던 사진)
    const photos = photosOf(b);
    if (!photos.length) continue;
    const review = { status: 'pass', checkedAt: now().toISOString(), rounds: 1, photos: {} };
    b.review = review;
    let verdict;
    try {
      log(`${b.label ?? b.slot} 사진 ${photos.length}장 검수 중...`);
      verdict = await reviewPhotos({ ai, banner: b, photos, dir, readFile });
    } catch (err) {
      review.status = 'skipped';
      review.note = `검수를 못 했어요: ${explainError(err).split('\n')[0]}`;
      tally.skipped++;
      log(`  ⚠ ${review.note} (사진은 그대로 써요)`);
      continue;
    }
    review.photos = verdict;
    if (verdict.copy) { review.copy = fixCopy(b, verdict.copy, log); if (!review.copy.fixed) review.look = [`글: ${verdict.copy}`]; }
    // 디자인 사진: 떨어진 자리는 비운다(웹사이트 기본 사진)
    for (const [k, v] of Object.entries(verdict)) {
      if (!k.startsWith('photo-') || v.ok) continue;
      if (v.problems.every((p) => p === '원단이 다름') && await retryPhoto({ ai, b, key: k, dir, redrawPhoto, readFile, writeFile, review, log })) continue;
      delete b.photos[k.slice(6)];
      markFabric(b, k, false);
      log(`  ✗ 디자인 사진 ${k.slice(6)}: ${v.problems.join('·')} — ${v.note} → 웹사이트 기본 사진으로`);
    }
    if (b.photos && !Object.keys(b.photos).length) delete b.photos;
    // 큰 사진: 한 번 떨어지면 다시 그려 한 번 더, 또 떨어지면 글만
    const mainKeys = Object.keys(verdict).filter((k) => !k.startsWith('photo-'));
    const mainBad = mainKeys.filter((k) => !verdict[k].ok);
    if (!mainBad.length) {
      const anyBad = review.rounds > 1 || Object.values(verdict).some((v) => !v.ok); // 다시 그려 통과한 것도 '고쳐서 통과'
      review.status = anyBad ? 'fixed' : 'pass';
      tally[anyBad ? 'fixed' : 'pass']++;
      if (!anyBad) log('  ✓ 통과');
      continue;
    }
    for (const k of mainBad) log(`  ✗ ${k}: ${verdict[k].problems.join('·')} — ${verdict[k].note}`);
    const canRedraw = redrawWide && b.image && b.imageSource === 'cloudflare';
    if (!canRedraw) { dropMain(b, log); review.status = 'dropped'; tally.dropped++; continue; }
    const file = path.join(dir, b.image);
    try {
      log('  원단만 있는 장면으로 다시 그려요...');
      const ref = fabricRef(b.photoFabric?.id); // 처음과 같은 실제 원단
      writeFile(file, await redrawWide({ subject: saferSubject(b.imagePrompt, b.look), textSide: b.textSide ?? 'right', ref }));
      markFabric(b, 'main', Boolean(ref));
      review.rounds = 2;
      const again = await reviewPhotos({ ai, banner: b, photos: [{ key: 'main', rel: b.image }], dir, readFile });
      review.photos.main = again.main;
      if (again.main.ok) { review.status = 'fixed'; tally.fixed++; log('  ✓ 다시 그린 사진 통과'); continue; }
      log(`  ✗ 다시 그린 사진도: ${again.main.problems.join('·')} — ${again.main.note}`);
    } catch (err) {
      log(`  ⚠ 다시 그리기·검수를 못 했어요: ${(err.provider ? explainImageError(err) : explainError(err)).split('\n')[0]}`);
    }
    dropMain(b, log);
    review.status = 'dropped';
    tally.dropped++;
  }
  return tally;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const week = periodStart(process.argv.slice(2).find((a) => !a.startsWith('--')) ?? todayKst());
  const dir = path.join(ROOT, 'out', week);
  const planFile = path.join(dir, 'plan.json');
  // 검수가 안 돼도 회차는 계속 (exit 0). 단, plan.json 이 없으면 앞 단계가 잘못된 것이라 멈춘다.
  if (!fs.existsSync(planFile)) {
    console.error(`out/${week}/plan.json 이 없어요.`);
    process.exitCode = 1;
  } else {
    loadEnv();
    const plan = JSON.parse(fs.readFileSync(planFile, 'utf8'));
    let ai = null;
    try { ai = makeAi({ log: (m) => console.log(`  ⚠ ${m}`) }); } catch (err) { console.log(`⚠ AI 를 못 불러서 사진 검수를 건너뛰어요: ${err.message}`); }
    if (ai) {
      let redrawWide = null;
      let redrawPhoto = null;
      try {
        const imageAi = makeImageSource();
        if (imageAi.name === 'cloudflare' && imageAi.wide) {
          imageAi.retryLog = (m) => console.log(m);
          redrawWide = async (o) => (await imageAi.drawWide(o)).buffer;
        }
      } catch { redrawWide = null; }
      try {
        const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token, CF_IMAGE_MODEL } = process.env;
        if (account && token) {
          const draw = makeDesignDrawer({ account, token, model: CF_IMAGE_MODEL || undefined, log: (m) => console.log(m) });
          redrawPhoto = async ({ banner, key, ref }) => {
            const { prompt, width, height } = designPrompts(banner, { ref }).find((p) => p.key === key);
            return draw({ prompt, width, height, ref });
          };
        }
      } catch { redrawPhoto = null; }
      console.log(`${week} 회차 사진 검수 (${ai.name})`);
      const t = await reviewBanners({ ai, banners: plan.banners ?? [], dir, redrawWide, redrawPhoto, log: (m) => console.log(`  ${m}`) });
      plan.reviewedAt = new Date().toISOString();
      fs.writeFileSync(planFile, `${JSON.stringify(plan, null, 2)}\n`);
      console.log(`검수 끝: 통과 ${t.pass} · 고쳐서 통과 ${t.fixed} · 글만으로 ${t.dropped}${t.skipped ? ` · 못 함 ${t.skipped}` : ''}`);
    }
  }
}
