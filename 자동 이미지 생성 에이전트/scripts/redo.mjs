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
    ...(d.photoFabric ? { photoFabric: { id: d.photoFabric.id, name: d.photoFabric.name, store: d.photoFabric.store, ...(d.photoFabric.match ? { match: d.photoFabric.match } : {}) }, fabricShown: d.photoFabric.shown ?? [], ...(d.photoFabric.ad ? { adStore: d.photoFabric.ad } : {}) } : {}), // 사진 속 실제 원단
    memorial: Boolean(d.memorial),
    imageCredits: d.credits ?? {},
    imageSource: d.aiLabel?.text === 'AI 생성' ? 'cloudflare' : 'pixabay',
    showMore: Boolean(d.related),
    related: d.related ?? null,
    relatedIds: d.relatedIds ?? [],
    ...(d.basis ? { basis: d.basis } : {}), // '고른 이유'도 그대로 (2026-12-17: 다시 맞추다가 행사·DIY 칸 이유가 지워짐)
    errors: [],
    kept: true, // 안 고른 칸: 다시 그리지도 검수하지도 않는다
    review: { status: 'kept' },
  };
}

/**
 * 부탁 글 종류 (2026-12-14 사용자 요청: '가방끈을 초록색으로' 했더니 가방이 사라짐 → 비슷한 문제를 막기)
 *  - 'new'   : 부탁 글이 없거나 새 장면·새로 만들어 달라는 부탁 → 제목·장면 모두 새로
 *  - 'color' : 배너 색만 바꿔 달라는 부탁 → 원단·제목·글 그대로, 배너 색과 사진 배경 색만
 *  - 'edit'  : 그 밖의 부탁(사진 속 일부를 고쳐 달라는 것) → 지난 사진 장면(주인공 물건·원단·장소·구도)은 그대로, 부탁한 곳만
 */
export function noteMode(note) {
  const n = String(note ?? '').trim();
  if (!n || wantsNew(n)) return 'new';
  if (colorOnly(n) && /배너|바탕|포인트|전체|톤|^\s*(색|색깔|색상|컬러)/.test(n)) return 'color';
  return 'edit';
}
/** 장면을 통째로 새로 해 달라는 부탁 */
export const wantsNew = (note) => /새로|다른 장면|다른 사진|다른 구도|완전히|전혀 다른|싹 다|통째로|처음부터/.test(String(note ?? ''));
/** 글(제목·소개)이나 원단을 바꿔 달라는 부탁: 이때는 글도 새로 쓴다 */
export const wantsWords = (note) => /제목|문구|글씨|글을|글 |글도|내용|소개|원단|소재|주제/.test(String(note ?? '').replace(/색깔|색상|색감/g, ''));

/**
 * 몇 칸만 다시 만들 때 ⑥칸 단어를 이번 회차 것 그대로 둘지. 그대로 둘 것이면 그 근거(basis), 새로 고르면 null.
 * 보통은 그대로(그새 검색 순위가 바뀌어도). 계절로 골랐던 ⑥칸을 새로 만드는데 이제 손님 검색 자료가 있으면 검색으로 다시 고른다 (2026-12-17 사용자)
 */
export function keptSearch(basis, slots, searchFrom) {
  if (!basis?.word) return null;
  const fresh = basis.via === 'season' && searchFrom === 'search' && 'search' in (slots ?? {}) && noteMode(slots.search) === 'new';
  return fresh ? null : basis;
}

// ── 사진 속 실제 원단 (2026-12-15): 다시 만들 때 원단을 지킬지, 바꿀지 ──
const NOTE_COLORS = [[/초록|녹색|그린/, '그린'], [/빨간|빨강|레드/, '레드'], [/파란|파랑|블루/, '블루'], [/하늘색/, '하늘색'], [/남색|네이비/, '네이비'], [/노란|노랑|옐로/, '노랑'], [/분홍|핑크/, '핑크'],
  [/보라|퍼플/, '퍼플'], [/검은|검정|블랙/, '블랙'], [/흰|하얀|화이트/, '화이트'], [/회색|그레이/, '그레이'], [/갈색|밤색|브라운/, '브라운'], [/베이지/, '베이지'], [/아이보리|크림/, '아이보리'], [/와인|버건디/, '와인'], [/주황|오렌지/, '오렌지'], [/연두/, '연두'], [/민트|청록/, '청록']];
const NOTE_PATTERNS = [[/체크|격자/, '체크'], [/꽃|플라워|플로럴/, '플라워'], [/줄무늬|스트라이프/, '스트라이프'], [/도트|물방울|땡땡이|점무늬/, '도트'], [/헤링본/, '헤링본'], [/무지|민무늬/, '무지']];
/** 원단을 지키라는 말은 뺀 부탁 글: '원단은 그대로 두고', '같은 원단으로', '무늬는 바꾸지 말고' */
const withoutKeep = (note) => String(note ?? '')
  .replace(/(같은|지금|기존|이전|원래|현재|이)\s*(원단|소재|무늬|패턴)\S*(\s*(그대로|유지)\S*)?/g, ' ')
  .replace(/(원단|소재|무늬|패턴)(은|는|을|를|이|가|도)?\s*(그대로|유지|지켜|지키|놔두|바꾸지|건드리지|말고)\S*/g, ' ');
/** 사진 속 원단 자체를 바꿔 달라는 부탁 */
export const wantsFabric = (note) => /원단|소재|무늬|패턴|(체크|격자|스트라이프|도트|헤링본)\s*(으로|로)/.test(withoutKeep(note));

/**
 * 다시 만들 칸의 사진 원단: keep = 지금 원단 그대로(id, 실제 원단 전에 만든 배너면 null → 실제 원단 후보에서 새로 고름, 2026-12-15),
 * want = 부탁에 나온 색·무늬, exclude = 쓰지 않을 원단(그대로 두는 칸의 원단, 바꿔 달라는 지금 원단), now = 칸마다 지금 사진의 원단(광고 칸 정할 때)
 */
export function fabricPlan(slots, all = []) {
  const now = Object.fromEntries(all.map((b) => [b.slot, b.photoFabric?.id ?? null]));
  const out = { now, keep: {}, want: {}, exclude: Object.entries(now).filter(([s, id]) => id && !(s in slots)).map(([, id]) => id) };
  const pick = (table, note) => table.filter(([re]) => re.test(note)).map(([, w]) => w);
  for (const [slot, note] of Object.entries(slots)) {
    if (noteMode(note) !== 'new' && !wantsFabric(note)) { out.keep[slot] = now[slot] ?? null; continue; }
    if (now[slot]) out.exclude.push(now[slot]);
    if (wantsFabric(note)) out.want[slot] = { colors: pick(NOTE_COLORS, withoutKeep(note)), patterns: pick(NOTE_PATTERNS, withoutKeep(note)) };
  }
  out.exclude.push(...Object.values(out.keep).filter(Boolean)); // 지키는 칸의 원단은 같이 다시 만드는 다른 칸이 쓰지 않게
  return out;
}

/** 사진 주문서 한 줄로 (AI 에게 보여 줄 만큼만) */
const shortPrompt = (s, max = 500) => { const t = String(s ?? '').trim(); return t.length > max ? `${t.slice(0, max)}…` : t; };

/**
 * AI 에게 줄 관리자 부탁 글 (planBanners 의 프롬프트 끝에 붙는다)
 * scenes: { slot: { image, design[] } } 다시 만들 배너의 지난 사진 주문서 (fetchSource 가 history.json 에서 읽음)
 */
export function describeNotes(slots, old = [], scenes = {}) {
  const entries = Object.entries(slots || {});
  if (!entries.length) return '';
  const before = Object.fromEntries(old.map((b) => [b.slot, b]));
  const lines = entries.map(([slot, note]) => {
    const b = before[slot];
    const mode = noteMode(note);
    const s = scenes?.[slot];
    if (mode === 'edit') {
      const swap = wantsFabric(note); // 원단 자체를 바꿔 달라는 부탁이면 물건·장소만 지킨다
      const words = b && !wantsWords(note) ? ` 제목·소개 글은 지난 배너 그대로: 제목 '${b.title}', 소개 '${(b.desc ?? []).join(' / ')}'.` : '';
      const scene = s?.image
        ? `${s.hero ? ` 고치기 전 사진의 주인공(AI 가 사진을 직접 보고 읽음): ${s.hero}.` : ''} 지난 큰 사진 주문서: "${shortPrompt(s.image)}"${s.design?.length ? ` / 지난 웹사이트 사진 주문서: ${s.design.map((x) => `"${shortPrompt(x, 300)}"`).join(' / ')}` : ''}. 이 주문서들을 바탕으로, 주인공 물건(예: 가방·쿠션)${swap ? '과 장소·빛·구도는 그대로 두고 원단은 새로 고른 것으로' : '과 원단·장소·빛·구도는 그대로 두고 부탁한 곳만'} 바꿔 imagePrompt 와 designPrompts 를 다시 써요.`
        : ' 지난 사진 주문서를 몰라요. 부탁 글에 나온 물건(예: 가방끈이면 가방)이 사진의 주인공으로 크게 보이게 쓰고, 그 물건에서 부탁한 곳만 바꿔요.';
      return `- ${slot}: 관리자가 사진 일부만 고쳐 달라고 했어요 (관리자 부탁: "${note}").${words}${scene} 주인공 물건을 빼거나 원단만 놓인 장면·다른 물건으로 바꾸면 안 돼요(예: '가방끈을 초록색으로' → 같은 가방에 끈만 초록색, 끈만 따로 그리면 안 됨). ${swap ? "원단은 이 칸의 '사진원단후보' 중 부탁에 맞는 다른 원단으로 바꿔요." : '원단 자체는 시장에서 파는 진짜 상품이라 원단 색은 그대로, 끈·손잡이·소품·배경은 바꿔도 돼요.'} 이 칸은 '지난 회차와 다른 장면' 규칙을 따르지 않아요.`;
    }
    // 색만 바꿔 달라는 부탁: 원단·제목은 그대로, 색만 (2026-12-14 시뮬레이션: '색을 바꿔'에 원단까지 바뀌던 문제)
    if (mode === 'color' && b) return `- ${slot}: 관리자가 색만 바꿔 달라고 했어요 (관리자 부탁: "${note}"). 원단·주제·제목·소개 글은 지난 배너 그대로: theme '${b.theme ?? b.related?.materials?.join('·') ?? b.title}', 제목 '${b.title}', 소개 '${(b.desc ?? []).join(' / ')}'. 사진 속 원단도 같은 원단·같은 색(진짜 상품이라 원단 색은 못 바꿔요). 바꾸는 것: pointColor 는 지난 색 ${b.pointColor ?? '?'} 과 확실히 다른 색 계열로, imagePrompt 는 같은 원단을 두고 배경·소품·빛의 색을 새 pointColor 에 맞춰 새로.${s?.image ? ` 지난 큰 사진 주문서: "${shortPrompt(s.image)}" — 주인공 물건·원단·구도는 그대로 두고 색만.` : ''}`;
    return `- ${slot}: 지난 배너 제목 '${b?.title ?? '?'}' 는 관리자가 바꿔 달라고 했어요. 제목·장면을 확실히 다르게.${note ? ` 관리자 부탁: "${note}"` : ''}`;
  });
  const keep = old.filter((b) => !(b.slot in slots)).map((b) => `'${b.title}'`);
  return `\n\n[관리자 다시 만들기 부탁 — 아래 칸은 꼭 이 부탁대로 고쳐 주세요. 가격·할인·판촉 말 금지 규칙은 그대로]\n${lines.join('\n')}${keep.length ? `\n바꾸지 않는 칸 제목(겹치지 않게): ${keep.join(', ')}` : ''}`;
}

/** 부탁 글이 색만 말하는지 (원단·제목·글·사진 장면 이야기가 같이 있으면 아님) */
export function colorOnly(note) {
  const n = String(note ?? '');
  return /색|컬러|톤|color/i.test(n) && !/원단|소재|제목|문구|글씨|글을|글 |내용|장면|구도|분위기|사진|주제|다른 거|딴 거/.test(n.replace(/색깔|색상|색감/g, ''));
}

const SPARE_COLORS = ['#5A1E2D', '#24324A', '#2F4A3A', '#6B4A33', '#4A3A5C', '#9B1C2E'];
const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(String(h).slice(i, i + 2), 16));
const colorGap = (a, b) => { const x = hexRgb(a), y = hexRgb(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };

/** '더보기' 조건을 지난 배너 그대로 두면, 사진 원단이 어느 조건에 맞았는지(match)도 지난 그대로 */
const samePhoto = (k, d) => (k.photoFabric && k.photoFabric.id === d.photoFabric?.id ? { photoFabric: k.photoFabric } : {});

/**
 * 색만 바꿔 달라고 한 칸(color)·사진 일부만 고쳐 달라고 한 칸(edit, 글 이야기 없음): 새로 쓴 배너에서 색·사진 주문서만 쓰고, 원단·제목·글·'더보기'는 지난 배너 그대로 둔다.
 * 고른 칸에는 redoNote(관리자 부탁)를 남겨 사진 검수가 부탁대로 됐는지 본다.
 * 새 색이 지난 색과 거의 같으면 다른 진한 색으로 바꾼다.
 */
export function keepWordsForColor(drafts, slots, all = [], week = '') {
  const before = Object.fromEntries(all.map((b) => [b.slot, b]));
  return drafts.map((d) => {
    const old = before[d.slot];
    const note = (slots || {})[d.slot];
    if (!(d.slot in (slots || {})) || !old || d.kept) return d;
    const mode = noteMode(note);
    // 사진 일부를 고치는 부탁(edit)이고 글·원단 이야기가 없으면 글은 그대로, 색은 AI 가 정한 대로 (2026-12-14)
    if (mode === 'edit' && !wantsWords(note)) { const k = keptBanner(old, week); return { ...d, eyebrow: k.eyebrow, title: k.title, titleFont: k.titleFont, desc: k.desc, en: k.en ?? d.en, related: k.related, relatedIds: k.relatedIds, showMore: k.showMore, ...samePhoto(k, d), keptWords: true, redoNote: note }; }
    if (mode !== 'color') return note ? { ...d, redoNote: note } : d; // 새로 만들기·글까지 바꾸는 부탁: 새로 쓴 그대로
    const k = keptBanner(old, week);
    const oldColor = /^#[0-9A-Fa-f]{6}$/.test(old.pointColor ?? '') ? old.pointColor : null;
    let pointColor = d.pointColor;
    if (oldColor && (!/^#[0-9A-Fa-f]{6}$/.test(pointColor ?? '') || colorGap(pointColor, oldColor) < 60)) pointColor = SPARE_COLORS.find((c) => colorGap(c, oldColor) >= 60);
    return { ...d, eyebrow: k.eyebrow, title: k.title, titleFont: k.titleFont, desc: k.desc, en: k.en ?? d.en, related: k.related, relatedIds: k.relatedIds, showMore: k.showMore, pointColor, ...samePhoto(k, d), keptWords: true, redoNote: note };
  });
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
  // 다시 만들 칸의 지난 사진 주문서: 장면을 지키며 부탁한 곳만 고치게 (2026-12-14: 가방이 사라진 문제)
  let scenes = {};
  try {
    const h = await fetchFn(`${url}/history.json?t=${Date.now()}`);
    if (h.ok) scenes = ((await h.json()) || []).find((x) => x?.week === week)?.scenes ?? {};
  } catch { /* 없으면 부탁 글만으로 */ }
  if (Object.keys(slots).some((s) => scenes[s])) log('다시 만들 칸의 지난 사진 주문서를 받았어요 (장면은 지키고 부탁한 곳만 고쳐요)');
  return { week: cur.week, all: cur.banners || [], kept, scenes };
}

/**
 * 고칠 칸의 '고치기 전 사진'을 AI 가 직접 보고 장면을 읽는다 (2026-12-14: 글로 적힌 주문서만 주니 가방이 사라진 장면이 이어졌음).
 * 관리자가 보고 부탁한 건 사진이라, 주문서 글보다 사진이 정답이다. 읽은 장면은 scenes[slot] 을 덮어쓴다.
 * AI 를 못 부르거나 사진이 없으면 그 칸은 원래 scenes 그대로.
 */
export async function lookOldPhotos({ ai, askJson, url, all = [], slots = {}, scenes = {}, fetchFn = fetch, log = () => {} }) {
  const out = { ...scenes };
  for (const [slot, note] of Object.entries(slots)) {
    if (noteMode(note) === 'new') continue;
    const b = all.find((x) => x.slot === slot);
    const rels = [b?.image ?? b?.images?.left, b?.photos?.a].filter(Boolean);
    if (!rels.length) continue;
    try {
      const images = [];
      for (const rel of rels) {
        const r = await fetchFn(`${url}/${String(rel).replace(/^\/+/, '')}`);
        if (!r.ok) throw new Error(`사진을 받지 못했어요 (${r.status})`);
        images.push({ mimeType: 'image/jpeg', data: Buffer.from(await r.arrayBuffer()).toString('base64') });
      }
      const d = await askJson({
        ai, images,
        system: '너는 사진을 보고 그림 AI 에게 줄 영어 주문서를 쓰는 사람이다. 보이는 것만 정확히 적는다.',
        prompt: `원단 쇼핑몰 배너 사진 ${images.length}장(첫 장: 큰 사진${images.length > 1 ? ', 둘째 장: 웹사이트 사진' : ''})이에요. 사진마다 영어 한 문단으로, 주인공 물건(완성품이면 무엇인지: tote bag, cushion 등)과 그 모양·색·부분(끈·손잡이 등), 원단 이름과 색·결, 소품, 장소, 빛, 구도를 그대로 적어 주세요. hero 는 주인공을 한국어로 짧게(예: '머스타드 코듀로이 토트백, 버건디 손잡이').`,
        schema: { type: 'object', properties: { hero: { type: 'string' }, photos: { type: 'array', items: { type: 'string' } } }, required: ['hero', 'photos'], additionalProperties: false },
        validate: (x) => (x.photos.length === images.length && x.photos.every((p) => p.trim().length > 20) ? [] : [`사진 ${images.length}장 모두 영어 문단을 써 주세요`]),
      });
      out[slot] = { image: d.photos[0].trim(), design: d.photos.slice(1).map((p) => p.trim()), hero: d.hero.trim(), seen: true };
      log(`${slot}: 고치기 전 사진을 AI 가 보고 장면을 읽었어요 — ${out[slot].hero}`);
    } catch (err) {
      log(`⚠ ${slot}: 고치기 전 사진을 읽지 못해 글로 적힌 주문서로 고쳐요 (${String(err.message ?? err).split('\n')[0]})`);
    }
  }
  return out;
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
