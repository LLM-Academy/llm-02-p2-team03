// 자동 검사: 사람이 승인하지 않아도 되는 배너인지 올리기 직전에 마지막으로 본다 (2026-12-14 사용자 요청: 손으로 안 하고 자동으로, 최대한 걸러지게).
// 통과하면 banner-weekly.yml 이 바로 웹에 올리고, 하나라도 걸리면 올리지 않고 관리자 페이지 승인을 기다린다.
// 만들 때 이미 거친 검사(규칙 검사·AI 사진 검수) 위에 한 번 더:
//   1) 묶음 모양: 7칸이 다 있고, 이번 회차이고, 미리보기 페이지·원단표가 있다
//   2) 글: 길이, 한글 제목, 가격·할인·판촉 말, 연락처·주소, 욕설·성인·정치·도박 같은 말이 없다
//   3) 사진: 적힌 사진 파일이 다 있고 깨지지 않았다(JPEG·PNG·WebP), 너무 작지 않다, 글만 남은 칸이 많지 않다
//   3-1) 실제 원단: 기리는 날 말고는 모든 칸이 웹사이트에 있는 실제 원단이고, 그 원단을 보고 그린 사진만 있다. 광고 칸은 그 가게 원단이고 지난 회차와 다른 배너다 (2026-12-15)
//   4) AI 사진 검수: 검수를 못 한 칸(skipped)·떨어진 사진이 남은 칸·규칙 검사 문제가 남은 칸이 없다 (check.json)
// 실행: node scripts/auto_check.mjs <site 폴더> [회차 YYYY-MM-DD]  → 통과 0, 걸림 1
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fabricRef, loadPhotoFabrics } from './photo_fabric.mjs';
import { bannedWords, LIMITS, ENGLISH_BANNED } from './text_rules.mjs'; // plan.mjs 는 꾸러미가 필요해서 쓰지 않음

export const SLOTS = ['holiday', 'season', 'diy', 'baby', 'trend', 'search', 'new'];
const len = (s) => [...String(s ?? '')].length;
// 손님에게 보이면 안 되는 말 (만들 때 검사에 없는 것)
const UNSAFE_KO = /씨발|시발|ㅅㅂ|병신|개새|좆|존나|섹스|성인용|19금|야한|음란|도박|카지노|토토|대통령|선거|정당|국회의원|탄핵|전쟁|테러|자살|살인|마약|혐오|저주/;
const UNSAFE_EN = /fuck|shit|bitch|sex|porn|nude|casino|gambl|kill|drug|nazi|hate/i;
const CONTACT = /https?:|www\.|\.com\b|\.kr\b|@|0\d{1,2}[-\s.]?\d{3,4}[-\s.]?\d{4}|전화|카톡|카카오톡|문의|계좌/;
const MIN_BYTES = 15_000;
const MIN_PICTURES = 5; // 7칸 중 사진이 있는 칸 (사진이 많이 빠졌으면 무언가 잘못된 것)

function imageOk(file) {
  if (!fs.existsSync(file)) return '파일 없음';
  const buf = fs.readFileSync(file);
  if (buf.length < MIN_BYTES) return `너무 작음 (${buf.length}바이트)`;
  const jpg = buf[0] === 0xff && buf[1] === 0xd8;
  const png = buf.slice(0, 4).toString('hex') === '89504e47';
  const webp = buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP';
  return jpg || png || webp ? null : '그림 파일이 아님';
}

/** 묶음(site 폴더)을 검사한다. 돌려줌: { ok, problems: [...], notes: [...] } */
export function checkSite(siteDir, { period = null, real = new Map(loadPhotoFabrics().map((f) => [f.id, f])) } = {}) {
  const problems = [];
  const notes = [];
  const read = (name) => { try { return JSON.parse(fs.readFileSync(path.join(siteDir, name), 'utf8')); } catch { return null; } };
  const cur = read('current.json');
  if (!cur || !Array.isArray(cur.banners)) return { ok: false, problems: ['current.json 이 없거나 깨졌어요'], notes };
  if (period && cur.week !== period) problems.push(`회차가 달라요 (만든 회차 ${cur.week}, 지금 회차 ${period})`);
  if (!cur.page || !fs.existsSync(path.join(siteDir, cur.page))) problems.push('미리보기 페이지가 없어요');
  if (!fs.existsSync(path.join(siteDir, 'fabrics.json'))) problems.push('원단표(fabrics.json)가 없어요');
  const slots = cur.banners.map((b) => b.slot);
  for (const s of SLOTS) if (!slots.includes(s)) problems.push(`'${s}' 칸이 없어요`);
  if (slots.length !== SLOTS.length || new Set(slots).size !== slots.length) problems.push(`칸 수가 이상해요 (${slots.length}칸)`);

  let pictures = 0;
  for (const b of cur.banners) {
    const at = `${b.label || b.slot}`;
    const desc = Array.isArray(b.desc) ? b.desc : [];
    // 글
    if (!b.title || !/[가-힣]/.test(b.title)) problems.push(`${at}: 한글 제목이 없어요`);
    if (len(b.title) > LIMITS.title) problems.push(`${at}: 제목이 길어요 (${len(b.title)}자)`);
    if (len(b.eyebrow) > LIMITS.eyebrow) problems.push(`${at}: 작은 문구가 길어요 (${len(b.eyebrow)}자)`);
    if (desc.length > 3) problems.push(`${at}: 설명이 ${desc.length}줄이에요`);
    desc.forEach((line, i) => { if (len(line) > LIMITS.desc) problems.push(`${at}: 설명 ${i + 1}줄이 길어요 (${len(line)}자)`); });
    const ko = [b.eyebrow, b.title, ...desc].join(' ');
    const en = [b.en?.kicker, b.en?.title].filter(Boolean).join(' ');
    for (const w of bannedWords(ko)) problems.push(`${at}: 판촉 말 '${w}'`);
    const enBad = en.match(ENGLISH_BANNED)?.[0]; if (enBad) problems.push(`${at}: 영어 판촉 말 '${enBad}'`);
    const bad = ko.match(UNSAFE_KO)?.[0] || en.match(UNSAFE_EN)?.[0]; if (bad) problems.push(`${at}: 쓰면 안 되는 말 '${bad}'`);
    const contact = `${ko} ${en}`.match(CONTACT)?.[0]; if (contact) problems.push(`${at}: 연락처·주소 같은 글 '${contact}'`);
    if (b.pointColor && !/^#[0-9a-f]{6}$/i.test(b.pointColor)) problems.push(`${at}: 색 값이 이상해요 (${b.pointColor})`);
    if (!b.aiLabel?.text) problems.push(`${at}: 'AI 생성' 표시가 없어요`);
    // 사진
    const rels = [b.image, b.images?.left, b.images?.right, ...Object.values(b.photos || {})].filter(Boolean);
    for (const rel of rels) { const why = imageOk(path.join(siteDir, rel)); if (why) problems.push(`${at}: 사진 ${rel} — ${why}`); }
    if (b.image || b.images) pictures++;
    // 실제 원단 (2026-12-15 사용자: 무조건 실제 데이터)
    if (b.memorial) continue;
    const pf = b.photoFabric;
    const f = pf && real.get(pf.id);
    if (!f || !fabricRef(pf.id)) { problems.push(`${at}: 사진 속 원단이 사이트에 있는 실제 원단이 아니에요 (${pf?.id ?? '원단 없음'})`); continue; }
    if (pf.name !== f.name) problems.push(`${at}: 원단 이름이 달라요 (배너 ${pf.name}, 사이트 ${f.name})`);
    const drawn = [b.image && 'main', ...Object.keys(b.photos || {}).map((k) => `photo-${k}`)].filter(Boolean);
    const stray = drawn.filter((k) => !(pf.shown || []).includes(k));
    if (stray.length || b.images) problems.push(`${at}: 실제 원단을 보고 그리지 않은 사진이 있어요 (${[...stray, b.images && '찾아온 사진'].filter(Boolean).join(', ')})`);
    if (!drawn.length) { pictures++; notes.push(`${at}: AI 사진을 쓰지 않고 ${f.name} 실제 원단 사진을 보여 줘요`); }
    if (pf.ad && f.storeId !== pf.ad) problems.push(`${at}: 광고 가게(${pf.ad})의 원단이 아니에요 (${f.store} ${f.name})`);
  }
  const adSlots = Object.fromEntries(cur.banners.filter((b) => b.photoFabric?.ad).map((b) => [b.photoFabric.ad, b.slot]));
  const past = (read('history.json') || []).filter((h) => h?.week < cur.week).sort((a, b) => (a.week < b.week ? 1 : -1))[0]?.ads ?? {};
  for (const [store, slot] of Object.entries(adSlots)) if (past[store] === slot) problems.push(`${slot}: 광고 가게 ${store} 가 지난 회차와 같은 배너에 있어요`);
  if (pictures < MIN_PICTURES) problems.push(`큰 사진이 있는 칸이 ${pictures}칸뿐이에요 (사진이 많이 빠짐)`);

  // AI 사진 검수 기록
  const check = read('check.json');
  if (!check) notes.push('검수 기록(check.json)이 없는 예전 묶음이에요 (만들 때 사진 검수는 거쳤어요)');
  else {
    for (const c of check.banners || []) {
      if (c.review === 'skipped') problems.push(`${c.slot}: AI 사진 검수를 못 했어요`);
      const failed = Object.entries(c.photos || {}).filter(([, ok]) => !ok).map(([k]) => k);
      const cb = cur.banners.find((b) => b.slot === c.slot);
      // 떨어진 사진은 만들 때 빼거나 다시 그린다. 떨어졌는데 그대로 남아 있으면 걸림
      if (failed.length && cb && failed.some((k) => (k === 'main' && cb.image) || (k.startsWith('photo-') && cb.photos?.[k.slice(6)]))) problems.push(`${c.slot}: 검수에서 떨어진 사진이 남아 있어요 (${failed.join(', ')})`);
      for (const x of c.look || []) problems.push(`${c.slot}: ${x}`);
      if ((c.errors || []).length) problems.push(`${c.slot}: 규칙 검사 문제가 남아 있어요 (${c.errors[0]})`);
    }
  }
  return { ok: problems.length === 0, problems, notes };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [dir = 'site', period = null] = process.argv.slice(2);
  const r = checkSite(dir, { period });
  for (const n of r.notes) console.log(`참고: ${n}`);
  if (r.ok) console.log('자동 검사 통과: 사람이 따로 볼 것이 없어요');
  else { console.log(`자동 검사에서 걸렸어요 (${r.problems.length}개):`); for (const p of r.problems) console.log(`  - ${p}`); }
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## 자동 검사 ${r.ok ? '통과 · 사람이 따로 볼 것 없음' : '아래 것만 보고 승인해 주세요'}\n\n${[...r.problems.map((p) => `- ${p}`), ...r.notes.map((n) => `- 참고: ${n}`)].join('\n')}\n`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `ok=${r.ok}\n`);
  process.exit(r.ok ? 0 : 1);
}
