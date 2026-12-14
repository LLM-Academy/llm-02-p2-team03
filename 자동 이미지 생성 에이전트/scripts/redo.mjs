// 고른 칸만 다시 만들기 (2026-12-14 사용자 요청: 거절할 때 전부 말고 골라서, 칸마다 '어떻게 바뀌면 좋을지' 글을 적어 바로 다시 만들기)
// 관리자 페이지 → api/admin/redo.mjs → banner-weekly.yml(redo 입력) → 여기.
//   redo.json = { from: 'live' | 'preview', slots: { season: '더 밝은 색으로', baby: '' , ... } }
//   - 고른 칸: 관리자 글을 AI 에게 같이 주고 새로 쓰고 새로 그린다
//   - 안 고른 칸: 원래 배너(사이트 또는 미리보기)를 글·사진 그대로 가져온다 (다시 검수하지 않음)
import fs from 'node:fs';
import path from 'node:path';

export const REDO_SLOTS = ['holiday', 'season', 'diy', 'baby', 'trend', 'search', 'new'];
export const NOTE_MAX = 200;

/** 관리자가 보낸 다시 만들기 요청을 읽고 다듬는다. 이상하면 오류 */
export function parseRedo(raw) {
  const r = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!r || typeof r !== 'object') throw new Error('다시 만들기 요청이 비었어요');
  const from = r.from === 'preview' ? 'preview' : 'live';
  const slots = {};
  for (const [slot, note] of Object.entries(r.slots || {})) {
    if (!REDO_SLOTS.includes(slot)) throw new Error(`없는 칸이에요: ${slot}`);
    // 줄바꿈·꺾쇠는 지우고 200자까지만 (AI 에게 주는 부탁 글)
    slots[slot] = String(note ?? '').replace(/[\r\n\t]+/g, ' ').replace(/[<>`]/g, '').trim().slice(0, NOTE_MAX);
  }
  if (!Object.keys(slots).length) throw new Error('다시 만들 칸을 하나 이상 골라 주세요');
  return { from, slots };
}

/** 원래 배너를 가져올 주소: live = 사이트, preview = 미리보기 (주소는 SITE_URL 에서만 만든다) */
export function sourceUrl(from, siteUrl) {
  const base = String(siteUrl || '').replace(/\/+$/, '');
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(base)) throw new Error('SITE_URL 이 없어요');
  return from === 'preview' ? base.replace('https://', 'https://preview.') : base;
}

/** 웹사이트용 배너 자료(current.json 한 칸)를 다시 만들기용 배너(plan.json 한 칸)로 되돌린다 */
export function keptBanner(d, week) {
  const strip = (p) => (p ? String(p).replace(new RegExp(`^${week}/`), '') : p);
  return {
    slot: d.slot, label: d.label, eyebrow: d.eyebrow, title: d.title, titleFont: d.titleFont,
    desc: d.desc ?? [], pointColor: d.pointColor, textSide: d.textSide ?? 'right', look: d.look ?? '',
    en: d.en ?? null,
    ...(d.image ? { image: strip(d.image) } : {}),
    ...(d.images ? { images: { left: strip(d.images.left), right: strip(d.images.right) } } : {}),
    ...(d.photos ? { photos: Object.fromEntries(Object.entries(d.photos).map(([k, v]) => [k, strip(v)])) } : {}),
    memorial: Boolean(d.memorial),
    imageCredits: d.credits ?? {},
    imageSource: d.aiLabel?.text === 'AI 생성' ? 'cloudflare' : 'pixabay',
    showMore: Boolean(d.related),
    related: d.related ?? null,
    relatedIds: d.relatedIds ?? [],
    errors: [],
    kept: true, // 안 고른 칸: 다시 그리지도 검수하지도 않는다
    review: { status: 'kept' },
  };
}

/** AI 에게 줄 관리자 부탁 글 (planBanners 의 프롬프트 끝에 붙는다) */
export function describeNotes(slots, old = []) {
  const entries = Object.entries(slots || {});
  if (!entries.length) return '';
  const before = Object.fromEntries(old.map((b) => [b.slot, b]));
  const lines = entries.map(([slot, note]) => `- ${slot}: 지난 배너 제목 '${before[slot]?.title ?? '?'}' 는 관리자가 바꿔 달라고 했어요. 제목·장면을 확실히 다르게.${note ? ` 관리자 부탁: "${note}"` : ''}`);
  const keep = old.filter((b) => !(b.slot in slots)).map((b) => `'${b.title}'`);
  return `\n\n[관리자 다시 만들기 부탁 — 아래 칸은 꼭 이 부탁대로 고쳐 주세요. 가격·할인·판촉 말 금지 규칙은 그대로]\n${lines.join('\n')}${keep.length ? `\n바꾸지 않는 칸 제목(겹치지 않게): ${keep.join(', ')}` : ''}`;
}

/** 원래 배너를 받아 온다: current.json + 안 고른 칸의 사진을 out/<week>/ 에. 회차가 다르면 null (전부 새로) */
export async function fetchSource({ url, week, slots, outDir, fetchFn = fetch, log = () => {} }) {
  const res = await fetchFn(`${url}/current.json?t=${Date.now()}`);
  if (!res.ok) throw new Error(`원래 배너를 받지 못했어요 (${res.status})`);
  const cur = await res.json();
  if (cur.week !== week) { log(`원래 배너가 ${cur.week} 회차라 이번 회차(${week})는 7칸 모두 새로 만들어요`); return null; }
  const dir = path.join(outDir, week);
  const kept = [];
  for (const d of cur.banners || []) {
    if (d.slot in slots) continue;
    const b = keptBanner(d, week);
    const rels = [b.image, b.images?.left, b.images?.right, ...Object.values(b.photos || {})].filter(Boolean);
    for (const rel of rels) {
      const file = path.join(dir, rel);
      if (!file.startsWith(dir + path.sep)) throw new Error(`사진 위치가 이상해요: ${rel}`);
      const r = await fetchFn(`${url}/${week}/${rel}`);
      if (!r.ok) throw new Error(`${b.slot} 사진을 받지 못했어요 (${r.status}): ${rel}`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
    }
    kept.push(b);
  }
  log(`그대로 두는 칸 ${kept.length}개 · 다시 만드는 칸: ${Object.keys(slots).join(', ')}`);
  return { week: cur.week, all: cur.banners || [], kept };
}

/** 새로 쓴 7칸 중 안 고른 칸을 원래 배너로 바꾼다 */
export function mergeKept(drafts, kept) {
  const by = Object.fromEntries((kept || []).map((b) => [b.slot, b]));
  return drafts.map((d) => by[d.slot] ?? d);
}

/** 환경 변수 BANNER_REDO(파일 위치)가 있으면 읽는다 */
export function loadRedo(env = process.env) {
  const file = env.BANNER_REDO;
  if (!file || !fs.existsSync(file)) return null;
  return parseRedo(fs.readFileSync(file, 'utf8'));
}
