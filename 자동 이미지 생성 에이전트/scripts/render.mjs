// 배너 그리기: out/<주>/plan.json 을 읽어 6장의 배너와 '더보기' 원단을 한 장의 HTML 로 그린다.
// 느낌(2026-12-10 사용자가 보내 준 예시): 아주 넓은 배너(16:5). 원단·소품 flat lay 사진이 양쪽 가장자리를 채우고,
// 가운데 크림색 빈 곳에 [감성 한 줄] → [아주 큰 제목] → [설명 2줄] → [원단 더보기]를 가운데 정렬로 얹는다.
// 글씨체(모두 무료·상업용 가능, SIL OFL): Pretendard(고딕), Noto Serif KR(명조)
// 실행: '자동 이미지 생성 에이전트' 폴더에서 `npm run render -- 2026-12-21` → out/2026-12-21/banners.html, compare.html
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, periodStart, todayKst } from './lib.mjs';
import { siteFabrics } from './site_fabrics.mjs';

const MARKS = ['①', '②', '③', '④', '⑤', '⑥', '⑦'];
const DEFAULT_POINT = '#6B4A33';
const FONT_LINKS = `<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Serif+KR:wght@500;700;900&family=Cormorant+Garamond:ital,wght@0,500;1,400&family=Lato:wght@700&display=swap">`;

/** 영어 제목: 첫 단어만 기울임 */
const enHtml = (t) => { const [a, ...r] = String(t).split(' '); return r.length ? `<em>${esc(a)}</em> ${esc(r.join(' '))}` : esc(a); };

/** AI 가 쓴 글을 HTML 에 넣기 전에 꼭 거친다 */
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const safeColor = (c) => (/^#[0-9A-Fa-f]{6}$/.test(c ?? '') ? c : DEFAULT_POINT);

const CSS = `
:root { --ink:#2B2622; --sub:#7A5B33; --cream:#F8F3EA; --line:#EEE8DF; --sans:'Pretendard Variable',Pretendard,-apple-system,'Malgun Gothic',sans-serif; }
* { box-sizing:border-box; }
body { margin:0; background:#fff; color:var(--ink); font-family:var(--sans); }
.top { display:flex; align-items:baseline; gap:16px; padding:18px 4vw; border-bottom:1px solid var(--line); }
.brand { font-family:'Noto Serif KR',serif; font-weight:900; font-size:22px; letter-spacing:-.02em; white-space:nowrap; }
.top p { margin:0; color:#8A8178; font-size:13px; }
h3.part { max-width:1440px; margin:36px auto 14px; padding:0 24px; font-size:15px; }

/* 배너 한 장 */
.bwrap { container-type:inline-size; }
.banner { position:relative; aspect-ratio:16/5; overflow:hidden; background:var(--cream); }
.photo { position:absolute; inset:0; }
.credit { font-size:12px; color:#8a7a66; margin:4px 0 0; } .credit a { color:inherit; }
.photo img { width:100%; height:100%; object-fit:cover; display:block; }
.photo img.pic { position:absolute; top:0; height:100%; width:auto; aspect-ratio:1/1; }
.photo img.pic.l { left:0; -webkit-mask-image:linear-gradient(90deg,#000 70%,transparent); mask-image:linear-gradient(90deg,#000 70%,transparent); }
.photo img.pic.r { right:0; -webkit-mask-image:linear-gradient(270deg,#000 70%,transparent); mask-image:linear-gradient(270deg,#000 70%,transparent); }
.photo.empty .side { position:absolute; top:0; bottom:0; width:27%; display:flex; align-items:center; justify-content:center;
  background-image:repeating-linear-gradient(0deg, color-mix(in srgb, var(--point) 12%, transparent) 0 16px, transparent 16px 32px),
                   repeating-linear-gradient(90deg, color-mix(in srgb, var(--point) 12%, transparent) 0 16px, transparent 16px 32px);
  color:color-mix(in srgb, var(--point) 80%, #000); font-size:max(11px,1cqw); font-weight:600; }
.photo.empty .side span { background:rgba(255,255,255,.8); padding:.5em .9em; border-radius:999px; }
.photo.empty .l { left:0; } .photo.empty .r { right:0; }
.banner::before { content:''; position:absolute; inset:0; z-index:1;
  background:radial-gradient(ellipse 36% 64% at 50% 50%, rgba(248,243,234,.9) 0%, rgba(248,243,234,.62) 58%, rgba(248,243,234,0) 100%); }
.copy { position:absolute; inset:0; z-index:2; display:flex; flex-direction:column; align-items:center; justify-content:center; text-align:center; padding:0 22% 2.4cqw; }
.eyebrow { font:600 1.75cqw/1.3 var(--sans); color:var(--sub); margin:0 0 .3em; letter-spacing:-.01em; }
.en-kicker { font:700 1.2cqw/1.3 'Lato',var(--sans); letter-spacing:.28em; text-transform:uppercase; margin:0 0 .35em; color:var(--sub); }
.en-kicker .ko { margin-left:.9em; font-family:var(--sans); font-weight:600; letter-spacing:0; text-transform:none; opacity:.8; }
.en-title { font:500 6cqw/1 'Cormorant Garamond',serif; margin:0 0 .15em; color:#2b241f; }
.en-title em { font-style:italic; font-weight:400; color:var(--point); }
.en-title + .title { font-size:3cqw; }
.title { font-size:5.2cqw; line-height:1.12; color:var(--point); margin:0; letter-spacing:-.035em; word-break:keep-all; }
.title.sans { font-family:var(--sans); font-weight:800; }
.title.serif { font-family:'Noto Serif KR',serif; font-weight:900; }
.desc { font:500 1.55cqw/1.55 var(--sans); color:var(--ink); margin:.7em 0 1.1em; word-break:keep-all; }
.more { font:700 1.05cqw/1 var(--sans); color:var(--point); border:1.5px solid var(--point); background:rgba(255,255,255,.6);
  padding:.8em 1.6em; border-radius:999px; text-decoration:none; transition:background .15s, color .15s; }
.more:hover { background:var(--point); color:#fff; }
/* 넓은 사진 한 장 + 사진 위 글 */
.banner.wide::before { background:linear-gradient(270deg, rgba(248,243,234,.82) 0%, rgba(248,243,234,.55) 32%, rgba(248,243,234,0) 58%); }
.banner.wide.text-left::before { background:linear-gradient(90deg, rgba(248,243,234,.82) 0%, rgba(248,243,234,.55) 32%, rgba(248,243,234,0) 58%); }
.ai-badge { position:absolute; left:1.2cqw; bottom:1.2cqw; z-index:3; padding:.3em .8em; border-radius:99px; background:rgba(40,32,26,.62); color:#fff; font:600 max(11px,1cqw)/1.2 var(--sans); letter-spacing:.02em; }
.banner.wide .copy { align-items:flex-start; text-align:left; padding:0 7% 1.5cqw 55%; }
.banner.wide.text-left .copy { padding:0 55% 1.5cqw 7%; }
.banner.wide .title { font-size:4.4cqw; }
.banner.wide .en-title + .title { font-size:2.6cqw; } .banner.wide .en-title { font-size:5.2cqw; }
@container (max-width: 640px) {
  .banner { aspect-ratio:auto; }
  .banner.wide .copy, .banner.wide.text-left .copy { padding:6cqw 8cqw 8cqw; }
  .banner::before { display:none; }
  .photo { position:relative; aspect-ratio:16/5; }
  .copy { position:relative; inset:auto; padding:7cqw 8cqw 9cqw; }
  .eyebrow { font-size:3.8cqw; } .title { font-size:9cqw; } .desc { font-size:3.7cqw; } .more { font-size:3.4cqw; }
}

/* 홈페이지처럼 넘겨 보기 */
.hero { position:relative; max-width:1920px; margin:0 auto; }
.track { display:flex; overflow-x:auto; scroll-snap-type:x mandatory; scroll-behavior:smooth; scrollbar-width:none; }
.track::-webkit-scrollbar { display:none; }
.slide { flex:0 0 100%; scroll-snap-align:start; }
.nav { position:absolute; top:50%; transform:translateY(-50%); z-index:5; width:46px; height:46px; border-radius:50%; border:0;
  background:rgba(255,255,255,.92); box-shadow:0 2px 10px rgba(0,0,0,.12); font-size:22px; color:#555; cursor:pointer; }
.nav.prev { left:2%; } .nav.next { right:2%; }
.dots { position:absolute; left:0; right:0; bottom:5%; z-index:5; display:flex; gap:8px; justify-content:center; }
.dots button { width:9px; height:9px; border-radius:50%; border:0; padding:0; background:#2B2622; cursor:pointer; }
.dots button.on { background:#D9D2C7; }
@media (max-width: 720px) { .nav { display:none; } .dots { position:static; padding:12px 0; } }

/* 칸별로 확인 */
.review { max-width:1440px; margin:0 auto 80px; }
.slot { margin:0 0 48px; }
.slot-label { padding:0 24px 10px; font-size:13px; color:#8A8178; font-weight:600; }
.warn { color:#B3261E; margin-left:8px; }
.errors { margin:8px 24px 0; color:#B3261E; font-size:13px; }
.recs { margin:14px 24px 0; border:1px solid var(--line); border-radius:12px; padding:4px 18px; }
.recs summary { cursor:pointer; padding:12px 0; font-weight:600; font-size:14px; }
.recs ul { list-style:none; margin:0 0 14px; padding:0; display:grid; grid-template-columns:repeat(auto-fill,minmax(200px,1fr)); gap:12px; }
.recs li { border:1px solid var(--line); border-radius:10px; padding:14px; }
.recs li b { display:block; font-size:15px; margin-bottom:4px; }
.recs .where { font-size:12px; color:#8A8178; }
.recs .why { font-size:13px; color:#5E554C; margin:8px 0 0; line-height:1.5; }
.helper { font-size:13px; color:#8A8178; margin:0 0 14px; }
.prompt { margin:10px 24px 0; font-size:12px; color:#A39A90; line-height:1.5; }
.design { margin:12px 24px 0; }
.design p { margin:0 0 6px; font-size:13px; font-weight:700; color:#6B6158; }
.design .grid { display:flex; gap:10px; flex-wrap:wrap; align-items:flex-start; }
.design figure { margin:0; width:180px; }
.design img, .design .nophoto { width:180px; height:180px; object-fit:cover; border-radius:8px; display:block; background:#EFE8DD; }
.design .nophoto { display:flex; align-items:center; justify-content:center; font-size:12px; color:#8A8076; }
.design figcaption { font-size:11px; color:#8A8076; margin-top:4px; line-height:1.4; }`;

function photoHtml(b) {
  if (b.images?.left && b.images?.right) {
    return `<div class="photo"><img class="pic l" src="${esc(b.images.left)}" alt=""><img class="pic r" src="${esc(b.images.right)}" alt=""></div>`;
  }
  if (b.image) return `<div class="photo"><img src="${esc(b.image)}" alt=""></div>`;
  if (b.imageSource === 'none') return '<div class="photo"></div>'; // 사진을 끝내 못 구한 칸: 크림 바탕에 글만
  return `<div class="photo empty"><div class="side l"><span>사진 자리</span></div><div class="side r"><span>그림 AI 연결 뒤 채워져요</span></div></div>`;
}

/** 배너 한 장(글·사진·버튼). 넘겨 보기와 칸별 확인에서 같이 쓴다 */
/**
 * AI 생성 표시 (2026-12-11 사용자 요청: 법적으로 문제없게). 인공지능기본법은 생성형 AI 결과물에 AI 로 만들었다는 표시를 요구한다.
 * 문구는 늘 제미나이가 쓰고, 사진은 Cloudflare 면 AI 가 그린 것, Pixabay 면 사람이 찍은 사진.
 */
export function aiLabel(b) {
  const aiImage = !['pixabay', 'pexels', 'none'].includes(b.imageSource);
  return aiImage
    ? { text: 'AI 생성', title: '이 배너의 사진과 문구는 AI로 만들었어요' }
    : { text: 'AI 생성 문구', title: '이 배너의 문구는 AI로 만들었어요 (사진은 사진 사이트 제공)' };
}

export function bannerHtml(b) {
  const desc = (b.desc ?? []).filter(Boolean).map(esc).join('<br>');
  const font = b.titleFont === 'serif' ? 'serif' : 'sans';
  const more = b.showMore && b.relatedIds?.length ? `<a class="more" href="#more-${esc(b.slot)}">원단 더보기 →</a>` : '';
  // 넓은 사진 한 장(wide): 사진 위에 글을 얹는다. 글은 사진의 빈 쪽(textSide, 기본 오른쪽)에 (2026-12-11 사용자 요청)
  const wide = b.image && !b.images ? ` wide text-${b.textSide === 'left' ? 'left' : 'right'}` : '';
  return `<div class="bwrap"><section class="banner${wide}${b.memorial ? ' memorial' : ''}" style="--point:${safeColor(b.pointColor)}">
    ${photoHtml(b)}
    <div class="copy">
      ${b.en && b.en.title ? `<p class="en-kicker">${esc(b.en.kicker)}${b.eyebrow ? `<span class="ko">${esc(b.eyebrow)}</span>` : ''}</p><p class="en-title" lang="en">${enHtml(b.en.title)}</p>` : `<p class="eyebrow">${esc(b.eyebrow)}</p>`}
      <h2 class="title ${font}">${esc(b.title)}</h2>
      ${desc ? `<p class="desc">${desc}</p>` : ''}
      ${more}
    </div>
    <span class="ai-badge" title="${esc(aiLabel(b).title)}">${esc(aiLabel(b).text)}</span>
  </section></div>`;
}

function recsHtml(b, fabricsById) {
  if (!b.showMore || !b.relatedIds?.length) return '';
  const cards = b.relatedIds.map((id) => {
    const f = fabricsById.get(id);
    if (!f) return '';
    const where = [f.source === 'SWATCHON' ? `SWATCHON ${f.store}` : f.store, f.floor, f.widthCm ? `폭 ${f.widthCm}cm` : ''].filter(Boolean).map(esc).join(' · '); // 빈 칸은 빼고 (실제 원단 데이터는 층이 없음)
    return `<li><b>${esc(f.name)}</b><span class="where">${where}</span></li>`;
  }).join('');
  const rq = b.related ?? {};
  const rule = rq.newOnly ? '새로 들어온 원단 전부' : `소재(${(rq.materials ?? []).join('·') || '-'}) 또는 용도(${(rq.uses ?? []).join('·') || '-'})가 맞는 원단 전부`;
  const helper = b.needsHelper ? '<p class="helper">관련 원단이 적어요. 가게 도우미에게 물어보기 버튼을 같이 보여 줘요.</p>' : '';
  return `<details class="recs" id="more-${esc(b.slot)}"><summary>'원단 더보기'를 누르면 나오는 관련 원단 ${b.relatedIds.length}개 · ${esc(rule)} · 품절은 빼고 가게를 돌아가며</summary><ul>${cards}</ul>${helper}</details>`;
}

/** 사진 출처(Pixabay·Pexels API 규칙: 어디서 온 사진인지 보여 준다) */
export function creditHtml(b) {
  const list = ['left', 'right'].map((side) => b.imageCredits?.[side]).filter(Boolean);
  if (!list.length) return '';
  const home = { Pixabay: 'https://pixabay.com', Pexels: 'https://www.pexels.com' };
  const sources = [...new Set(list.map((c) => c.source ?? 'Pexels'))];
  const items = list.map((c) => `<a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.photographer)} / ${esc(c.source ?? 'Pexels')}</a>`).join(' · ');
  const links = sources.map((s) => `<a href="${esc(home[s] ?? '#')}" target="_blank" rel="noopener">${esc(s)}</a>`).join(', ');
  return `<p class="credit">사진: ${items} · 사진 제공 ${links}</p>`;
}

/**
 * 웹사이트 배너 디자인 사진(design_photos 단계). 실제 웹사이트는 이 사진들을 쓰므로 승인하는 사람이 볼 수 있게 보여 준다.
 * 검수에서 떨어져 빠진 자리는 '웹사이트 기본 사진'으로 적는다. (2026-12-11 사용자 요청: 승인 화면에서 웹사이트 사진도 보이게)
 */
export function designPhotosHtml(b) {
  const keys = Object.keys(b.review?.photos ?? {}).filter((k) => k.startsWith('photo-')).map((k) => k.slice(6));
  const all = [...new Set([...Object.keys(b.photos ?? {}), ...keys])].sort();
  if (!all.length) return '';
  const cells = all.map((k) => {
    const rel = b.photos?.[k];
    const v = b.review?.photos?.[`photo-${k}`];
    const note = v ? `${v.ok ? '검수 통과' : `검수 떨어짐(${(v.problems ?? []).join('·')})`}${v.note ? ` · ${v.note}` : ''}` : '검수 안 함';
    return `<figure>${rel ? `<img src="${esc(rel)}" alt="">` : '<div class="nophoto">웹사이트 기본 사진</div>'}<figcaption>${esc(k)} · ${esc(note)}</figcaption></figure>`;
  }).join('');
  return `<div class="design"><p>웹사이트에 들어갈 사진 ${all.length}장</p><div class="grid">${cells}</div></div>`;
}

/** 칸별 확인용: 배너 + 검사 결과 + 더보기 원단 + 사진 주문서 */
export function renderBanner(b, i, fabricsById = new Map()) {
  const errors = b.errors?.length ? `<p class="errors">${b.errors.map(esc).join('<br>')}</p>` : '';
  return `<article class="slot">
  <div class="slot-label">${MARKS[i] ?? ''} ${esc(b.label)} · ${esc(b.theme)}${b.errors?.length ? '<span class="warn">⚠ 검사 걸림</span>' : ''}</div>
  ${bannerHtml(b)}
  ${errors}
  ${recsHtml(b, fabricsById)}
  ${designPhotosHtml(b)}
  <p class="prompt">사진 주문서: ${esc(b.imagePrompt)}${b.imageReason ? `<br>AI 가 고른 이유: ${esc(b.imageReason)}` : ''}</p>
  ${creditHtml(b)}
</article>`;
}

/** 6장 미리보기 한 장: 위는 홈페이지처럼 넘겨 보기, 아래는 칸별 확인 */
export function renderPage(plan, fabrics = []) {
  const byId = new Map(fabrics.map((f) => [f.id, f]));
  const trendNote = plan.trends?.fallback ? ' · 이번 주 ⑤칸은 트렌드 검색 대신 계절 기본값' : '';
  // 원단 출처 (2026-12-12: 실제 원단 데이터로 바꾼 뒤에도 '시연용 가상 데이터'라고 적던 것을 고침)
  const fabricNote = fabrics.some((f) => f.source === 'SWATCHON') ? '원단은 실제 원단 데이터(SWATCHON, 서문시장 재고 아님)' : '원단은 시연용 가상 데이터';
  const slides = plan.banners.map((b) => `<div class="slide">${bannerHtml(b)}</div>`).join('\n');
  const dots = plan.banners.map((_, i) => `<button aria-label="${i + 1}번째 배너"${i === 0 ? ' class="on"' : ''}></button>`).join('');
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>큰장이음 ${esc(plan.week)} 주 배너 미리보기</title>
${FONT_LINKS}
<style>${CSS}</style>
</head>
<body>
<header class="top"><div class="brand">큰장이음</div><p>${esc(plan.week)} 주 메인 배너 ${(plan.banners ?? []).length}장 미리보기 · ${esc(plan.ai)}${esc(trendNote)} · ${esc(fabricNote)}</p></header>
<section class="hero" aria-label="메인 배너">
  <div class="track">
${slides}
  </div>
  <button class="nav prev" aria-label="이전 배너">‹</button>
  <button class="nav next" aria-label="다음 배너">›</button>
  <div class="dots">${dots}</div>
</section>
<h3 class="part">칸별로 확인하기</h3>
<main class="review">
${plan.banners.map((b, i) => renderBanner(b, i, byId)).join('\n')}
</main>
<script>
const track = document.querySelector('.track');
const dots = [...document.querySelectorAll('.dots button')];
const go = (i) => track.scrollTo({ left: track.clientWidth * ((i + dots.length) % dots.length) });
const now = () => Math.round(track.scrollLeft / track.clientWidth);
document.querySelector('.prev').onclick = () => go(now() - 1);
document.querySelector('.next').onclick = () => go(now() + 1);
dots.forEach((d, i) => (d.onclick = () => go(i)));
track.addEventListener('scroll', () => dots.forEach((d, i) => d.classList.toggle('on', i === now())));
let timer = setInterval(() => go(now() + 1), 5000);
document.querySelector('.hero').addEventListener('mouseenter', () => clearInterval(timer));
document.querySelector('.hero').addEventListener('mouseleave', () => (timer = setInterval(() => go(now() + 1), 5000)));
document.querySelectorAll('a.more').forEach((a) => a.addEventListener('click', (e) => {
  const d = document.querySelector(a.getAttribute('href'));
  if (d) { e.preventDefault(); d.open = true; d.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
}));
</script>
</body>
</html>
`;
}

// 사용자가 '이런 느낌으로'라고 고른 참고 배너(2026-12-10). 우리 컴퓨터에서 비교해 보는 용도로만 쓰고, 서비스에는 넣지 않는다.
// out/reference 폴더에 넣어 둔 그림(사용자가 보내 준 예시)은 맨 위에 나온다.
const REFERENCES = [
  ['삼식이원단', 'https://www.3amsic.com/web/upload/appfiles/AIFBrluHGdhkEsW6ewuLoA/88594fbab700014d56987dfd90e5864e.webp'],
  ['삼식이원단', 'https://www.3amsic.com/web/upload/appfiles/AIFBrluHGdhkEsW6ewuLoA/1fe45ff98b28022b5bdfb1c125055f55.webp'],
  ['천가게', 'https://1000gage.diskn.com/img/22_renewal/pc_main/261123_main.jpg'],
];

/** 왼쪽은 참고 배너, 오른쪽은 우리 배너(banners.html)를 나란히 */
export function renderCompare(week, ownRefs = []) {
  const refs = [...ownRefs.map((f) => ['보내 준 예시', `../reference/${f}`]), ...REFERENCES];
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><title>참고 배너와 나란히 · ${esc(week)}</title>
${FONT_LINKS}
<style>
body { margin:0; font-family:'Pretendard Variable',Pretendard,sans-serif; background:#fff; }
.cols { display:grid; grid-template-columns:1fr 1fr; height:100vh; }
.col { overflow:auto; border-right:1px solid #EEE8DF; }
h3 { position:sticky; top:0; margin:0; padding:14px 20px; background:#FAF6EF; font-size:14px; z-index:3; border-bottom:1px solid #EEE8DF; }
figure { margin:28px 0 44px; } figure img { width:100%; display:block; } figcaption { padding:8px 20px 0; font-size:12px; color:#8A8178; }
.frame { position:relative; overflow:hidden; height:calc(100vh - 47px); }
iframe { width:1440px; border:0; display:block; transform-origin:0 0; } /* 컴퓨터 화면 폭으로 그려서 칸에 맞게 줄인다 */
</style></head>
<body><div class="cols">
<div class="col"><h3>참고 배너</h3>
${refs.map(([name, src]) => `<figure><img src="${esc(src)}" alt="" referrerpolicy="no-referrer"><figcaption>${esc(name)}</figcaption></figure>`).join('\n')}
</div>
<div class="col" id="ours"><h3>우리 배너 (${esc(week)} 주, 컴퓨터 화면 크기를 줄여서 보여 줌)</h3><div class="frame"><iframe src="banners.html" title="우리 배너"></iframe></div></div>
</div>
<script>
const fit = () => {
  const col = document.getElementById('ours'), f = col.querySelector('iframe'), s = col.clientWidth / 1440;
  f.style.transform = 'scale(' + s + ')';
  f.style.height = (col.querySelector('.frame').clientHeight / s) + 'px';
};
addEventListener('resize', fit); fit();
</script>
</body></html>
`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const week = periodStart(process.argv[2] ?? todayKst());
  const planFile = path.join(ROOT, 'out', week, 'plan.json');
  if (!fs.existsSync(planFile)) {
    console.error(`out/${week}/plan.json 이 없어요. 먼저 npm run plan -- ${week} 를 해 주세요.`);
    process.exit(1);
  }
  const plan = JSON.parse(fs.readFileSync(planFile, 'utf8'));
  fs.writeFileSync(path.join(ROOT, 'out', week, 'banners.html'), renderPage(plan, siteFabrics().items));
  const refDir = path.join(ROOT, 'out', 'reference');
  const ownRefs = fs.existsSync(refDir) ? fs.readdirSync(refDir).filter((f) => /\.(webp|png|jpe?g)$/i.test(f)) : [];
  fs.writeFileSync(path.join(ROOT, 'out', week, 'compare.html'), renderCompare(week, ownRefs));
  console.log(`저장: out/${week}/banners.html, out/${week}/compare.html(참고 배너와 나란히)`);
}
