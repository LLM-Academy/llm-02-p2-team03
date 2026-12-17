// 웹에 올릴 묶음(site/) 만들기와, 지난번에 올린 정보 가져오기.
// GitHub Actions 가 매주 돌 때 쓴다(내 컴퓨터가 꺼져 있어도 됨, 2026-12-11 사용자 결정).
//   - pullSite: 올려 둔 사이트의 current.json·history.json 을 out/ 으로 받아 온다
//     (이미 만든 주는 건너뛰고, 지난 2주 ⑥칸 단어를 피하기 위해)
//   - buildSite: 이번 주 배너 페이지·사진·배너 내용(JSON)을 site/ 에 모은다. compare.html(참고 배너)은 올리지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, readJson, monthDay, inMonthDayRange } from './lib.mjs';
import { loadRules, loadHolidays, seasonFor, pickEventTheme, pickDiyTheme, NEW_DAYS, INTRO_LABEL } from './calendar.mjs';
import { aiLabel } from './render.mjs';
import { recentSearchWords, clashes, outOfSeason } from './search_rank.mjs';
import { scenesOf } from './scenes.mjs';
import { siteFabrics } from './site_fabrics.mjs';
import { checkSite } from './auto_check.mjs';

export const HISTORY_KEEP = 12;

/**
 * 올려 둔 사이트에서 current.json·history.json 을 받아 out/ 에 둔다. 처음이라 없으면(404) 그냥 넘어간다.
 * 그 밖에 못 받으면(인터넷 오류·서버 오류·깨진 글) 멈춘다: 그대로 가면 기록이 지워진 채 올라가고,
 * 이미 만든 회차를 다시 만들어 또 승인을 받게 된다 (2026-12-11 점검).
 */
export async function pullSite({ siteUrl, outDir = path.join(ROOT, 'out'), fetchFn = fetch, log = console.log }) {
  fs.mkdirSync(outDir, { recursive: true });
  const base = siteUrl.replace(/\/+$/, '');
  for (const name of ['current.json', 'history.json']) {
    let res;
    try {
      res = await fetchFn(`${base}/${name}?t=${Date.now()}`);
    } catch (err) {
      throw new Error(`${name} 을 받지 못했어요 (${err.message}). 기록이 지워지지 않게 이번 실행은 멈춰요`);
    }
    if (res.status === 404) { log(`  ${name}: 아직 없어요 (처음)`); continue; }
    if (!res.ok) throw new Error(`${name} 을 받지 못했어요 (${res.status}). 기록이 지워지지 않게 이번 실행은 멈춰요`);
    let data;
    try { data = await res.json(); } catch (err) { throw new Error(`${name} 이 깨져 있어요 (${err.message}). 이번 실행은 멈춰요`); }
    fs.writeFileSync(path.join(outDir, name), `${JSON.stringify(data, null, 2)}\n`);
    log(`  ${name}: 받음`);
    if (name === 'current.json') await pullPrevious({ base, data, outDir, fetchFn, log });
  }
}

/** 받은 파일이 있는 사진 경로 목록 (current.json 한 칸) */
const picsOf = (b) => [b.image, b.images?.left, b.images?.right, ...Object.values(b.photos || {})].filter(Boolean);

/**
 * 지금 사이트에 걸린 배너(바뀌기 전)를 out/previous/ 에 글·사진 그대로 받아 둔다.
 * 새 묶음에 previous/ 로 같이 올려서, 관리자 페이지가 '바뀌기 전 → 지금'을 실제 화면으로 비교한다 (2026-12-14 사용자 요청).
 * 사진을 못 받아도 배너 만들기는 계속한다 (비교만 빠짐).
 */
export async function pullPrevious({ base, data, outDir, fetchFn = fetch, log = () => {} }) {
  const dir = path.join(outDir, 'previous');
  fs.rmSync(dir, { recursive: true, force: true });
  if (!data || !Array.isArray(data.banners) || !data.week) return false;
  try {
    for (const rel of new Set(data.banners.flatMap(picsOf))) {
      const file = path.join(dir, rel);
      if (!file.startsWith(dir + path.sep)) throw new Error(`사진 위치가 이상해요: ${rel}`);
      const r = await fetchFn(`${base}/${rel}`);
      if (!r.ok) throw new Error(`${rel} (${r.status})`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
    }
    fs.writeFileSync(path.join(dir, 'current.json'), `${JSON.stringify(data, null, 2)}\n`);
    log(`  바뀌기 전 배너(${data.week} 회차)도 받아 둠 (관리자 비교용)`);
    return true;
  } catch (err) {
    fs.rmSync(dir, { recursive: true, force: true });
    log(`  ⚠ 바뀌기 전 배너를 받지 못했어요 (${err.message}). 관리자 비교만 빠져요`);
    return false;
  }
}

/**
 * 트렌드 칸의 근거: 이번 회차 트렌드를 어디서 봤는지(서울패션위크·기사·AI 검색·시장 입고), 본 내용, 출처 링크 (2026-12-14)
 * 웹사이트가 트렌드 배너 '원단 더보기' 맨 위에 보여 준다. 사진은 싣지 않는다(서울패션위크 이용약관: 이미지 복제 금지).
 */
export function trendBasis(trends) {
  if (!trends) return null;
  const ok = (w) => typeof w === 'string' && w.trim();
  const words = (k) => [...new Set((trends.found?.[k] ?? trends[k] ?? []).filter(ok))].slice(0, 6);
  return {
    via: trends.fallback ? 'season' : (trends.via ?? 'search'), // season: 검색을 못 해 계절 기본값을 쓴 주
    summary: String(trends.summary ?? ''),
    runway: trends.runway ? String(trends.runway) : null,
    runwaySeen: String(trends.runwaySeen ?? ''),
    market: Boolean(trends.market),
    words: { colors: words('colors'), materials: words('materials'), patterns: words('patterns') },
    sources: (trends.sources ?? []).filter((s) => s && /^https?:\/\//.test(String(s.url ?? ''))).slice(0, 8)
      .map((s) => ({ title: String(s.title ?? '').slice(0, 160), url: String(s.url) })),
  };
}

const KASI_SOURCE = { title: '한국천문연구원 특일 정보 (공공데이터포털)', url: 'https://www.data.go.kr/data/15012690/openapi.do' };
const wordList = (a, n = 8) => [...new Set((a ?? []).filter((w) => typeof w === 'string' && w.trim()))].slice(0, n);

/**
 * 칸마다 '왜 이 원단인가' 근거 (웹사이트 '원단 더보기' 맨 위 근거 칸, 2026-12-14 사용자 요청 "모든 칸에 근거칸").
 * 규칙표(rules/)·자료(data/)·plan.json 에 있는 사실만 싣는다. 배너를 만든 때와 규칙이 달라 맞춰 볼 수 없으면 그 부분은 비운다.
 * ctx: 한 번 읽은 규칙·자료를 칸끼리 같이 쓴다 (시험에서는 직접 넣는다). 못 구하면 null
 */
export function slotBasis(b, plan, week, ctx = {}) {
  if (!b || b.memorial) return null;
  if (b.slot === 'trend') return trendBasis(plan.trends);
  try {
    ctx.rules ??= loadRules();
    const { rules } = ctx;
    const season = seasonFor(week, rules.season);
    const holidayTheme = () => { ctx.holidays ??= loadHolidays(week).items; ctx.holiday ??= pickEventTheme(week, ctx.holidays, rules); return ctx.holiday; };
    if (b.slot === 'holiday') {
      const t = holidayTheme();
      if (t.theme !== b.theme) return { via: 'calendar', event: String(b.theme ?? ''), kind: null, date: null, daysLeft: null, early: false, period: null, words: { materials: [] }, sources: [] };
      const ev = [...(rules.events.seasonEvents ?? []), ...(rules.school.events ?? [])].find((e) => e.id === t.eventId);
      return {
        via: 'calendar', event: t.theme, kind: t.source ?? null, date: t.date ?? null, daysLeft: t.daysLeft ?? null, early: Boolean(t.early),
        period: !t.date && ev?.from ? { from: ev.from, to: ev.to } : null, // 시즌 행사·학교 행사는 기간으로
        words: { materials: wordList(t.fabrics), colors: wordList(t.colors) }, // colors: 행사표의 행사 색 (2026-12-14)
        sources: t.date && ctx.holidays.some((h) => h.date === t.date) ? [KASI_SOURCE] : [],
      };
    }
    if (b.slot === 'season') {
      return { via: 'season-table', season: season.name, months: season.months ?? [], leadDays: rules.season.leadDays ?? null, thickness: season.thickness ?? null,
        words: { materials: wordList(season.materials), colors: wordList(season.colors), patterns: wordList(season.patterns) }, sources: [] };
    }
    if (b.slot === 'baby') {
      return { via: 'season-table', season: season.name, words: { materials: wordList(season.babyMaterials) }, sources: [] };
    }
    if (b.slot === 'diy') {
      const t = holidayTheme();
      const p = pickDiyTheme(week, season, rules.diy, t && !t.memorial ? t.fabrics ?? [] : []);
      const choices = (rules.diy.projects?.[season.name] ?? []).filter((x) => !x.from || inMonthDayRange(monthDay(week), x.from, x.to)).map((x) => x.name);
      if (p.theme !== b.theme) return { via: 'diy-table', project: String(b.theme ?? ''), season: season.name, choices, words: { materials: [] }, sources: [] };
      return { via: 'diy-table', project: p.theme, season: season.name, choices, words: { materials: wordList(p.fabrics) }, sources: [] };
    }
    if (b.slot === 'search') {
      const word = String(plan.searchWord ?? b.theme ?? '');
      if (plan.searchBasis?.word === word) return plan.searchBasis; // 몇 칸만 다시 만든 회차: 이번 회차에 고른 이유 그대로
      if (plan.searchFrom === 'season') return { via: 'season', word, season: season.name, words: { materials: wordList([word]) }, sources: [] };
      ctx.search ??= plan.searches ?? null; // 단어를 고를 때 쓴 실제 검색 수
      ctx.search ??= fs.existsSync(path.join(ROOT, 'data', 'search_counts.json')) ? readJson('data/search_counts.json') : { rows: [] };
      const data = ctx.search;
      const allWeeks = data.weeks ?? [];
      const upto = allWeeks.length ? allWeeks.filter((w) => w <= week).length : Math.max(0, ...(data.rows ?? []).map((r) => r.counts.length));
      const row = (data.rows ?? []).find((r) => r.word === word);
      const ranked = (data.rows ?? []).map((r) => ({ word: r.word, count: r.counts[upto - 1] ?? 0 })).sort((x, y) => y.count - x.count);
      const rank = ranked.findIndex((r) => r.word === word) + 1;
      // 1위가 아니면 위 단어를 왜 건너뛰었는지 (search_rank.mjs 와 같은 규칙: 지난 회차에 쓴 단어·철 지난 단어·다른 칸과 겹친 단어)
      // 2026-12-14: 웹사이트가 2위 '기모'를 "가장 많이 찾은 단어"라고 잘못 말하던 것을 고침
      const recent = ctx.recent ?? recentSearchWords(week);
      const skipped = rank > 1 ? ranked.slice(0, rank - 1).map((r) => ({
        word: r.word,
        why: clashes(r.word, recent) ? 'recent' : outOfSeason(r.word, season, rules.season.seasons ?? []) ? 'season' : 'other',
      })) : [];
      return {
        via: 'search', word, rank: rank || null, skipped,
        weeks: allWeeks.slice(0, upto).slice(-5),
        counts: row ? row.counts.slice(0, upto).slice(-5) : [],
        top: ranked.slice(0, 5),
        demo: /시연|가상/.test(String(data.note ?? '')), // 시연용 숫자면 웹사이트가 그렇다고 밝힌다
        words: { materials: wordList([word]) }, sources: [],
      };
    }
    if (b.slot === 'new') {
      ctx.fabrics ??= siteFabrics();
      const ids = b.newIds ?? [];
      const items = (ctx.fabrics.items ?? []).filter((f) => ids.includes(f.id));
      return {
        via: b.label === INTRO_LABEL ? 'intro' : 'new-arrivals', days: NEW_DAYS, count: items.length,
        stale: /최근 들어온/.test(String(b.label ?? '')), // 4주 안 새 원단이 적어 가장 최근 원단으로 채운 회차 (calendar.mjs pickNewTheme)
        latest: items.map((f) => f.addedAt).filter(Boolean).sort().at(-1) ?? null,
        demo: items.some((f) => f.demo) || /시연/.test(String(ctx.fabrics.note ?? '')),
        words: { materials: wordList(items.flatMap((f) => f.materials ?? [])) }, sources: [],
      };
    }
  } catch {
    return null;
  }
  return null;
}

/** 사진 속 실제 원단과, 그 원단을 보고 그린 사진 자리(shown, 아직 남아 있는 것만). 웹사이트는 shown 인 사진만 보여 주고, 하나도 없으면 그 원단의 실제 사진을 보여 준다 */
const photoFabricOf = (b) => {
  const { id, name, store, match } = b.photoFabric ?? {}; // match: 광고 칸에서 이 원단이 맞은 배너 소재
  const shown = (b.fabricShown ?? []).filter((k) => (k === 'main' ? b.image : b.photos?.[k.slice('photo-'.length)]));
  return id ? { id, name, store, shown, ...(match ? { match } : {}), ...(b.adStore ? { ad: b.adStore } : {}) } : null; // ad: 이 원단의 광고 가게 (웹사이트가 그 배너에 광고를 붙인다)
};

/** 배너 내용만 추린다(웹사이트가 직접 그릴 때 쓰는 자료) */
export function bannerData(plan, week, ctx = {}) {
  return (plan.banners ?? []).map((b) => ({
    slot: b.slot,
    label: b.label,
    eyebrow: b.eyebrow,
    title: b.title,
    titleFont: b.titleFont,
    en: b.en && b.en.title ? { kicker: String(b.en.kicker ?? ''), title: String(b.en.title) } : null,
    desc: b.desc,
    pointColor: b.pointColor,
    textSide: b.textSide ?? 'right',
    look: typeof b.look === 'string' ? b.look : null, // 배너 배치 (text_room.mjs, 회차마다 7장이 모두 다름)
    image: b.image ? `${week}/${b.image}` : null,
    images: b.images ? { left: `${week}/${b.images.left}`, right: `${week}/${b.images.right}` } : null,
    // 웹사이트 배너 디자인용 사진 세트 { a, b, c } (칸마다 장 수가 다름). 없으면 웹사이트 기본 사진
    photos: b.photos ? Object.fromEntries(Object.entries(b.photos).map(([k, v]) => [k, `${week}/${v}`])) : null,
    // 사진 속 실제 원단 (2026-12-15). shown = 이 원단 사진을 보고 그린 사진 자리들
    photoFabric: photoFabricOf(b),
    memorial: Boolean(b.memorial),
    credits: b.imageCredits ?? {},
    aiLabel: aiLabel(b), // 웹사이트에서도 꼭 보여 줄 'AI 생성' 표시
    // '더보기' = 잘 맞는 관련 원단 30개까지. 웹사이트는 related 조건으로 '지금' 재고를 찾아 보여 준다(품절은 바로 빠짐).
    // relatedIds 는 배너를 만든 순간의 목록(시연용 미리보기 참고용).
    related: b.showMore && b.related ? { materials: b.related.materials, uses: b.related.uses, colors: b.related.colors ?? [], patterns: b.related.patterns ?? [], avoid: b.related.avoid ?? [], fill: b.related.fill ?? [], newOnly: Boolean(b.related.newOnly) } : null,
    relatedIds: b.showMore ? (b.relatedIds ?? []) : [],
    // 칸마다 '왜 이 원단인가' 근거 (웹사이트 '원단 더보기' 맨 위 근거 칸). ⑤ 트렌드는 어디서 본 트렌드인지
    basis: b.kept && b.basis ? b.basis : slotBasis(b, plan, week, ctx), // 다시 만들기에서 그대로 둔 칸은 이유도 그대로
  }));
}

/** out/<week>/ 에서 올릴 것만 site/ 로 복사하고 current.json·history.json·index.html 을 쓴다 */
export function buildSite({ week, outDir = path.join(ROOT, 'out'), siteDir = path.join(ROOT, 'site'), now = () => new Date() }) {
  const src = path.join(outDir, week);
  const plan = JSON.parse(fs.readFileSync(path.join(src, 'plan.json'), 'utf8'));
  fs.rmSync(siteDir, { recursive: true, force: true });
  const dst = path.join(siteDir, week);
  fs.mkdirSync(path.join(dst, 'images', 'design'), { recursive: true });
  fs.copyFileSync(path.join(src, 'banners.html'), path.join(dst, 'banners.html'));
  // 페이지가 실제로 쓰는 사진만
  const used = new Set();
  for (const b of plan.banners ?? []) {
    if (b.image) used.add(b.image);
    if (b.images) { used.add(b.images.left); used.add(b.images.right); }
    for (const rel of Object.values(b.photos ?? {})) used.add(rel);
  }
  for (const rel of used) {
    const from = path.join(src, rel);
    if (fs.existsSync(from)) fs.copyFileSync(from, path.join(dst, rel));
  }
  const current = { week, searchWord: plan.searchWord, page: `${week}/banners.html`, updatedAt: now().toISOString(), banners: bannerData(plan, week) };
  fs.writeFileSync(path.join(siteDir, 'current.json'), `${JSON.stringify(current, null, 2)}\n`);
  // 자동 검사(auto_check.mjs)가 읽는 검수 기록: 칸마다 AI 사진 검수 결과와 남은 규칙 검사 문제 (2026-12-14 자동 올리기)
  const check = { week, banners: (plan.banners ?? []).map((b) => ({ slot: b.slot, review: b.review?.status ?? null, photos: Object.fromEntries(Object.entries(b.review?.photos ?? {}).map(([k, v]) => [k, Boolean(v?.ok)])), errors: Array.isArray(b.errors) ? b.errors : [], look: b.review?.look ?? [] })) };
  fs.writeFileSync(path.join(siteDir, 'check.json'), `${JSON.stringify(check, null, 2)}\n`);
  const histFile = path.join(outDir, 'history.json');
  const old = fs.existsSync(histFile) ? JSON.parse(fs.readFileSync(histFile, 'utf8')) : [];
  // 사진 장면(scenes)은 가장 최근 회차에만 남긴다: 다음 회차가 '저번과 다른 장면'을 고를 때 읽는다 (scenes.mjs)
  const history = [
    // photoFabrics: 사진에 쓴 실제 원단. 다음 회차들이 다른 원단을 먼저 고르게 (photo_fabric.mjs)
    { week, searchWord: plan.searchWord, scenes: scenesOf(plan.banners), photoFabrics: (plan.banners ?? []).map((b) => b.photoFabric?.id).filter(Boolean),
      ads: Object.fromEntries((plan.banners ?? []).filter((b) => b.adStore).map((b) => [b.adStore, b.slot])) }, // 다음 회차에 광고 가게를 다른 배너로 옮기려고
    ...old.filter((h) => h.week !== week).map(({ scenes, ...h }) => h),
  ].slice(0, HISTORY_KEEP);
  fs.writeFileSync(path.join(siteDir, 'history.json'), `${JSON.stringify(history, null, 2)}\n`);
  fs.writeFileSync(path.join(siteDir, 'index.html'), `<!doctype html><meta charset="utf-8"><title>큰장이음 이번 주 배너</title><meta http-equiv="refresh" content="0; url=${week}/banners.html"><a href="${week}/banners.html">이번 주 배너 보기</a>\n`);
  // 원단 자료도 같이 올린다: 웹사이트가 승인된 묶음의 원단만 읽게 (2026-12-12: 없어서 GitHub 원본을 바로 읽어 승인을 건너뛰던 것을 고침)
  fs.writeFileSync(path.join(siteDir, 'fabrics.json'), JSON.stringify(siteFabrics()));
  // 실제 원단 사진(줄인 것)도 같이: fabrics.json 의 photo 가 'fabric-photos/<원단코드>.jpg' 를 가리킨다 (2026-12-12)
  const photos = path.join(ROOT, 'data', 'fabric-photos');
  if (fs.existsSync(photos)) fs.cpSync(photos, path.join(siteDir, 'fabric-photos'), { recursive: true });
  // 웹사이트에 두 줄만 넣으면 배너가 뜨게 하는 스크립트 + 붙이는 법 예시 페이지
  fs.copyFileSync(path.join(ROOT, 'scripts', 'embed.js'), path.join(siteDir, 'embed.js'));
  fs.writeFileSync(path.join(siteDir, 'example.html'), `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>큰장이음 배너 붙이기 예시</title>
<body style="margin:0;font-family:system-ui;background:#fff">
<header style="padding:16px 24px;font-weight:800;font-size:20px">큰장이음 (웹사이트 예시)</header>
<div id="keunjang-banner" style="margin:0 24px"></div>
<script src="embed.js" defer></script>
<main style="padding:24px;color:#555;line-height:1.7">위 배너는 웹사이트에 아래 두 줄만 넣으면 뜹니다. 3일마다 새벽에 저절로 바뀝니다.<pre style="background:#f4f1ec;padding:12px;border-radius:8px;overflow:auto">&lt;div id="keunjang-banner"&gt;&lt;/div&gt;
&lt;script src="https://keunjang-banner.pages.dev/embed.js" defer&gt;&lt;/script&gt;</pre></main></body></html>
`);
  // 바뀌기 전 배너 (관리자 페이지 비교용, 웹사이트 ?banner=previous)
  const prev = path.join(outDir, 'previous');
  if (fs.existsSync(path.join(prev, 'current.json'))) {
    fs.cpSync(prev, path.join(siteDir, 'previous'), { recursive: true });
    fs.writeFileSync(path.join(siteDir, 'previous', 'fabrics.json'), JSON.stringify(siteFabrics()));
  }
  // 웹사이트가 다른 주소에서 current.json 을 가져갈 수 있게
  fs.writeFileSync(path.join(siteDir, '_headers'), '/current.json\n  Access-Control-Allow-Origin: *\n  Cache-Control: no-cache\n/previous/*\n  Access-Control-Allow-Origin: *\n  Cache-Control: no-cache\n/embed.js\n  Cache-Control: max-age=300\n/history.json\n  Access-Control-Allow-Origin: *\n  Cache-Control: no-cache\n/fabrics.json\n  Access-Control-Allow-Origin: *\n  Cache-Control: no-cache\n');
  // 자동 검사 결과를 같이 올린다: 관리자 화면이 '꼭 볼 것'만 짧게 보여 준다 (2026-12-15 사용자: 사람이 검수하는 건 최소로)
  const auto = checkSite(siteDir);
  fs.writeFileSync(path.join(siteDir, 'auto.json'), `${JSON.stringify({ week, ...auto }, null, 2)}\n`);
  return { siteDir, files: used.size + 7 };
}
