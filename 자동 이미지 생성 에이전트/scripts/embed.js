/*
 * 큰장이음 주간 배너 붙이기 (웹사이트용, 2026-12-11 사용자 요청: "웹사이트 만들면 바로 되도록")
 * 웹사이트 아무 곳에 아래 두 줄만 넣으면, 매주 새로 만든 배너가 저절로 보인다.
 *
 *   <div id="keunjang-banner"></div>
 *   <script src="https://keunjang-banner.pages.dev/embed.js" defer></script>
 *
 * 고를 수 있는 것 (div 에 붙이는 속성):
 *   data-more-url="/fabrics?materials={materials}&uses={uses}&new={new}&slot={slot}"
 *       '원단 더보기'를 누르면 갈 주소. 웹사이트의 원단 목록 페이지가 이 조건으로 '지금' 원단을 찾아서 전부 보여 준다.
 *       {materials} 소재들(쉼표), {uses} 용도들(쉼표): 둘 중 하나라도 맞으면 관련 원단
 *       {new} 새로 들어온 원단 칸이면 1, {slot} 칸 이름, {ids} 배너를 만든 순간의 관련 원단 번호(참고용)
 *       품절: 목록 페이지가 열릴 때 재고를 보므로, 상인이 품절을 누르면 그 순간부터 빠진다.
 *       비우면 배너 사이트의 미리보기 페이지로 간다.
 *   data-interval="6000"                           몇 ms 마다 다음 배너로 넘길지 (0 이면 자동 넘김 없음)
 */
(function () {
  var script = document.currentScript;
  var BASE = script ? new URL('.', script.src).href : 'https://keunjang-banner.pages.dev/';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function color(c) { return /^#[0-9a-fA-F]{3,8}$/.test(c || '') ? c : '#8a2d2d'; }

  var CSS = [
    ':host{display:block;container-type:inline-size;font-family:"Pretendard Variable",Pretendard,system-ui,sans-serif}',
    '.wrap{position:relative;overflow:hidden;border-radius:12px;background:#f8f3ea}',
    '.track{display:flex;transition:transform .5s ease}',
    '.slide{position:relative;flex:0 0 100%;aspect-ratio:16/5;overflow:hidden}',
    '.slide img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}',
    '.slide::before{content:"";position:absolute;inset:0;z-index:1;background:linear-gradient(270deg,rgba(248,243,234,.82) 0%,rgba(248,243,234,.55) 32%,rgba(248,243,234,0) 58%)}',
    '.slide.left::before{background:linear-gradient(90deg,rgba(248,243,234,.82) 0%,rgba(248,243,234,.55) 32%,rgba(248,243,234,0) 58%)}',
    '.copy{position:absolute;inset:0;z-index:2;display:flex;flex-direction:column;justify-content:center;align-items:flex-start;gap:.9cqw;padding:0 7% 1.5cqw 55%;color:#3a2e26}',
    '.slide.left .copy{padding:0 55% 1.5cqw 7%}',
    '.slide.nophoto::before{display:none}.slide.nophoto .copy{align-items:center;text-align:center;padding:0 15% 1.5cqw}',
    '.eyebrow{font-size:1.5cqw;font-weight:600;color:#6b5a4c}',
    '.title{margin:0;font-size:4.4cqw;line-height:1.15;font-weight:800;color:var(--point);word-break:keep-all}',
    '.title.serif{font-family:"Noto Serif KR",serif}',
    '.desc{font-size:1.45cqw;line-height:1.5;white-space:pre-line;word-break:keep-all}',
    '.more{margin-top:.6cqw;padding:.55cqw 1.3cqw;border:1.5px solid var(--point);border-radius:99px;color:var(--point);font-size:1.2cqw;font-weight:700;text-decoration:none;background:rgba(255,255,255,.7)}',
    '.ai{position:absolute;left:1.2cqw;bottom:1.2cqw;z-index:3;padding:.3em .8em;border-radius:99px;background:rgba(40,32,26,.62);color:#fff;font-size:max(11px,1cqw);font-weight:600;line-height:1.2}',
    '.nav{position:absolute;top:50%;z-index:3;transform:translateY(-50%);width:36px;height:36px;border:0;border-radius:50%;background:rgba(255,255,255,.85);font-size:20px;cursor:pointer}',
    '.prev{left:2%}.next{right:2%}',
    '.dots{position:absolute;bottom:10px;left:0;right:0;z-index:3;display:flex;justify-content:center;gap:6px}',
    '.dots button{width:8px;height:8px;padding:0;border:0;border-radius:50%;background:rgba(58,46,38,.3);cursor:pointer}',
    '.dots button[aria-current="true"]{background:#3a2e26;width:20px;border-radius:4px}',
    '@container (max-width:640px){.ai{top:2cqw;left:2cqw;bottom:auto;font-size:11px}.slide{aspect-ratio:auto;display:flex;flex-direction:column}.slide img{position:static;aspect-ratio:16/9;height:auto}.slide::before{display:none}.copy,.slide.left .copy{position:static;padding:5cqw 7cqw 10cqw;gap:2cqw}.eyebrow{font-size:3.6cqw}.title{font-size:7.5cqw}.desc{font-size:3.6cqw}.more{font-size:3.4cqw;padding:1.6cqw 3.6cqw}.nav{top:28%}}'
  ].join('');

  function moreHref(el, b, page) {
    var tpl = el.getAttribute('data-more-url');
    var rq = b.related || {};
    var put = { ids: (b.relatedIds || []).join(','), materials: (rq.materials || []).join(','), uses: (rq.uses || []).join(','), 'new': rq.newOnly ? '1' : '', slot: b.slot };
    if (tpl) return tpl.replace(/\{(ids|materials|uses|new|slot)\}/g, function (_, k) { return encodeURIComponent(put[k]); });
    return BASE + page + '#more-' + b.slot;
  }

  function slideHtml(el, b, page, first) {
    var lazy = first ? '' : ' loading="lazy"';
    var img = b.image ? '<img src="' + esc(BASE + b.image) + '" alt=""' + lazy + '>'
      : b.images ? '<img src="' + esc(BASE + b.images.left) + '" alt=""' + lazy + '>' : '';
    var more = b.related
      ? '<a class="more" href="' + esc(moreHref(el, b, page)) + '">원단 더보기 →</a>' : '';
    return '<section class="slide' + (b.textSide === 'left' ? ' left' : '') + (img ? '' : ' nophoto') + '" style="--point:' + color(b.pointColor) + '" aria-roledescription="slide" aria-label="' + esc(b.label) + '">'
      + img + '<div class="copy"><span class="eyebrow">' + esc(b.eyebrow) + '</span>'
      + '<h2 class="title' + (b.titleFont === 'serif' ? ' serif' : '') + '">' + esc(b.title) + '</h2>'
      + '<span class="desc">' + esc([].concat(b.desc || []).join('\n')) + '</span>' + more + '</div>'
      // AI 생성 표시: 법에 따라 지우지 말 것
      + '<span class="ai" title="' + esc((b.aiLabel || {}).title || 'AI로 만든 배너예요') + '">' + esc((b.aiLabel || {}).text || 'AI 생성') + '</span></section>';
  }

  function mount(el, data) {
    var banners = data.banners || []; // 사진을 못 구한 칸도 글만으로 보여 준다
    if (!banners.length) return;
    var root = el.attachShadow ? el.attachShadow({ mode: 'open' }) : el;
    root.innerHTML = '<style>' + CSS + '</style><div class="wrap" role="region" aria-roledescription="carousel" aria-label="이번 주 배너">'
      + '<div class="track">' + banners.map(function (b, k) { return slideHtml(el, b, data.page, k === 0); }).join('') + '</div>'
      + '<button class="nav prev" aria-label="이전 배너">‹</button><button class="nav next" aria-label="다음 배너">›</button>'
      + '<div class="dots">' + banners.map(function (_, i) { return '<button aria-label="' + (i + 1) + '번째 배너"></button>'; }).join('') + '</div></div>';
    var track = root.querySelector('.track');
    var dots = root.querySelectorAll('.dots button');
    var i = 0;
    function go(n) {
      i = (n + banners.length) % banners.length;
      track.style.transform = 'translateX(' + (-100 * i) + '%)';
      dots.forEach(function (d, k) { d.setAttribute('aria-current', k === i ? 'true' : 'false'); });
    }
    root.querySelector('.prev').onclick = function () { go(i - 1); restart(); };
    root.querySelector('.next').onclick = function () { go(i + 1); restart(); };
    dots.forEach(function (d, k) { d.onclick = function () { go(k); restart(); }; });
    var ms = Number(el.getAttribute('data-interval') || 6000);
    var timer = null;
    function restart() { if (timer) clearInterval(timer); if (ms > 0) timer = setInterval(function () { go(i + 1); }, ms); }
    el.addEventListener('mouseenter', function () { if (timer) clearInterval(timer); });
    el.addEventListener('mouseleave', restart);
    go(0); restart();
  }

  function fonts() {
    if (document.getElementById('keunjang-banner-fonts')) return;
    var a = document.createElement('link');
    a.id = 'keunjang-banner-fonts'; a.rel = 'stylesheet';
    a.href = 'https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css';
    var b = document.createElement('link');
    b.rel = 'stylesheet'; b.href = 'https://fonts.googleapis.com/css2?family=Noto+Serif+KR:wght@700;900&display=swap';
    document.head.appendChild(a); document.head.appendChild(b);
  }

  function start() {
    var els = document.querySelectorAll('#keunjang-banner, [data-keunjang-banner]');
    if (!els.length) return;
    fonts();
    fetch(BASE + 'current.json', { cache: 'no-cache' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) { if (data) els.forEach(function (el) { if (!el.dataset.mounted) { el.dataset.mounted = '1'; mount(el, data); } }); })
      .catch(function () { /* 배너를 못 받아도 웹사이트는 그대로 */ });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
