/* 큰장이음 — 손님 작품 칸 (2026-12-15 사용자 요청)
 *   "diy하시는 분들이 자기가 만든 작품을 소개할수있는 칸", "원단도 보러가고 자랑하고 소통하는것도 좋아 2가지 다".
 *   지금은 예시 작품(data/works.json: AI 사진, 가상 인물의 하트·댓글). 손님이 실제로 올리기·하트·댓글 저장은 다음 단계.
 *   광고 중인 가게(관리자 화면 '광고 가게')의 원단이 들어간 작품에만 디자이너 권이 댓글을 단다 → 광고가 끝나면 자동으로 안 보임.
 *   main.js 가 넘겨 주는 window.KJSite(원단 찾기·원단 상세 창·오늘 광고)를 쓴다.
 */
(function () {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const won = (n) => Number(n || 0).toLocaleString('ko-KR');
  const md = (d) => `${Number(String(d).slice(5, 7))}월 ${Number(String(d).slice(8, 10))}일`;
  const shortStore = (name) => String(name || '').replace(/\s*\(가상\)\s*$/, '');

  const grid = $('#works-grid');
  const dlg = $('#work-dialog');
  const inner = $('#wd-inner');
  const moreBtn = $('#works-more');
  const site = window.KJSite;
  /** 보여 줄 작품이 없으면 칸과 위쪽 메뉴의 '손님 작품'을 함께 감춘다 (눌러도 갈 곳이 없으므로) */
  const hideWorks = () => { $('#works').hidden = true; const nav = $('#nav-works'); if (nav) nav.hidden = true; };
  if (!grid || !dlg || !site) return;

  const PAGE = window.KJMenu && window.KJMenu.now.page === 'works' ? 100 : 4; // 손님 작품 페이지에서는 모두
  const AD_TITLE = '돈을 받고 보여 드리는 가게예요. 디자이너 권은 광고 가게 원단이 들어간 작품에만 댓글을 달아요';
  const SOON = '작품 올리기·하트·댓글 남기기는 다음 단계에서 열어요. 지금 보이는 작품·하트·댓글은 예시예요.';
  let works = [];
  let limit = PAGE;

  const adStores = () => new Map(site.ads().map((a) => [a.storeId, a.storeName]));
  /** 작품의 원단: 광고 중인 가게 원단을 앞에 */
  function fabricsOf(w) {
    const ads = adStores();
    const list = (w.fabrics || []).map((id) => {
      const f = site.fabric(id);
      if (!f) return null;
      const st = site.store(f.storeId) || {};
      return { id, f, storeId: f.storeId, store: st.name || '', ad: ads.has(f.storeId) };
    }).filter(Boolean);
    return [...list.filter((x) => x.ad), ...list.filter((x) => !x.ad)];
  }
  /** 디자이너 권 댓글: 광고 중인 가게마다 하나 (그 가게 원단이 작품에 쓰였을 때만) */
  function kwonOf(w) {
    const ads = adStores();
    const seen = new Set();
    const out = [];
    for (const x of fabricsOf(w)) {
      if (!x.ad || seen.has(x.storeId) || !(w.kwon && w.kwon[x.storeId])) continue;
      seen.add(x.storeId);
      out.push({ storeId: x.storeId, store: ads.get(x.storeId) || x.store, text: w.kwon[x.storeId] });
    }
    return out;
  }
  const heart = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z"/></svg>';
  const bubbleIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H9l-5 4V5Z"/></svg>';

  function cardHTML(w) {
    const fabs = fabricsOf(w);
    const kw = kwonOf(w);
    const chips = fabs.slice(0, 2).map((x) => `<li><button type="button" class="work-chip${x.ad ? ' is-ad' : ''}" data-work-fabric="${esc(x.id)}" title="${esc(x.f.name)} 보러 가기">
        <span class="work-chip-name">${esc(x.f.name)}</span><span class="work-chip-store">${esc(shortStore(x.store))}</span>${x.ad ? `<span class="ad-tag" title="${AD_TITLE}">광고</span>` : ''}</button></li>`).join('');
    return `<li>
      <article class="work-card" id="work-card-${esc(w.id)}">
        <button type="button" class="work-photo" data-work="${esc(w.id)}" aria-label="${esc(w.title)} 작품 자세히 보기">
          <img src="${esc(w.photo)}" alt="${esc(w.alt)}" loading="lazy" width="480" height="480">
          <span class="work-flags"><span class="works-sample">예시</span><span class="work-ai">AI 사진</span></span>
        </button>
        <div class="work-body">
          <h3 class="work-title"><button type="button" data-work="${esc(w.id)}">${esc(w.title)}</button></h3>
          <p class="work-meta"><span>${esc(w.author)}</span><span class="work-count" aria-label="하트 ${w.likes}개">${heart}${won(w.likes)}</span><span class="work-count" aria-label="댓글 ${w.comments.length + kw.length}개">${bubbleIcon}${w.comments.length + kw.length}</span></p>
          <ul class="work-chips" aria-label="쓴 원단">${chips}${fabs.length > 2 ? `<li class="work-chip-more">외 ${fabs.length - 2}개</li>` : ''}</ul>
          ${kw.length ? `<p class="work-kwon-hint"><img src="images/kwon/kwon-face.webp" alt="" width="22" height="22">디자이너 권이 댓글을 달았어요 <span class="ad-tag" title="${AD_TITLE}">광고</span></p>` : ''}
        </div>
      </article>
    </li>`;
  }

  function render() {
    grid.innerHTML = works.slice(0, limit).map(cardHTML).join('');
    moreBtn.hidden = works.length <= PAGE;
    moreBtn.textContent = limit < works.length ? `작품 더 보기 (${works.length - limit}개)` : '처음 4개만 보기';
  }

  function dialogHTML(w) {
    const fabs = fabricsOf(w);
    const kw = kwonOf(w);
    const fabItems = fabs.map((x) => `<li><button type="button" class="wd-fabric${x.ad ? ' is-ad' : ''}" data-work-fabric="${esc(x.id)}">
        ${x.f.image ? `<img src="${esc(x.f.image)}" alt="" width="56" height="56" loading="lazy">` : '<span class="wd-swatch"></span>'}
        <span class="wd-fabric-text"><b>${esc(x.f.name)}</b><small>${esc(x.store)} · 1마 ${won(x.f.price)}원</small></span>
        ${x.ad ? `<span class="ad-tag" title="${AD_TITLE}">광고</span>` : ''}<span class="wd-go" aria-hidden="true">보기 →</span></button></li>`).join('');
    const kwonHTML = kw.map((k) => `<li class="wd-comment is-kwon">
        <img class="wd-avatar" src="images/kwon/kwon-face.webp" alt="" width="40" height="40">
        <div><p class="wd-who"><b>디자이너 권</b><span class="wd-role">큰장이음 캐릭터</span><span class="ad-tag" title="${AD_TITLE}">광고 · ${esc(k.store)}</span></p><p class="wd-text">${esc(k.text)}</p></div></li>`).join('');
    const people = w.comments.map((c) => `<li class="wd-comment">
        <span class="wd-avatar is-person" aria-hidden="true">${esc(String(c.author).slice(0, 1))}</span>
        <div><p class="wd-who"><b>${esc(c.author)}</b><span class="wd-date">${md(c.date)}</span></p><p class="wd-text">${esc(c.body)}</p></div></li>`).join('');
    return `
      <button class="fd-close" type="button" data-wd-close aria-label="닫기"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
      <figure class="wd-media"><img src="${esc(w.photo)}" alt="${esc(w.alt)}" width="720" height="720"><figcaption>예시 작품 · AI로 만든 사진이에요</figcaption></figure>
      <div class="wd-body">
        <p class="wd-kicker"><span class="works-sample">예시</span> 손님 작품</p>
        <h2 class="wd-title" id="wd-title">${esc(w.title)}</h2>
        <p class="wd-meta">${esc(w.author)} · ${md(w.date)}</p>
        <p class="wd-desc">${esc(w.body)}</p>
        <h3 class="wd-h">쓴 원단 <small>누르면 원단을 자세히 볼 수 있어요</small></h3>
        <ul class="wd-fabrics">${fabItems}</ul>
        <div class="wd-actions">
          <button type="button" class="wd-like" data-work-soon aria-label="하트 ${w.likes}개, 하트 누르기">${heart}<span>하트 ${won(w.likes)}</span></button>
          <span class="wd-ccount">${bubbleIcon}댓글 ${w.comments.length + kw.length}</span>
        </div>
        <ul class="wd-comments">${kwonHTML}${people}</ul>
        <button type="button" class="wd-write" data-work-soon>댓글 남기기…</button>
      </div>`;
  }

  function openWork(id) {
    const w = works.find((x) => x.id === id);
    if (!w) return;
    inner.innerHTML = dialogHTML(w);
    if (!dlg.open) dlg.showModal();
    $('.fd-close', inner).focus();
    if (location.hash !== `#work-${id}`) history.replaceState(null, '', `#work-${id}`);
  }
  dlg.addEventListener('close', () => { if (/^#work-/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search); });

  document.addEventListener('click', (e) => {
    const open = e.target.closest('[data-work]');
    if (open) { openWork(open.dataset.work); return; }
    const fab = e.target.closest('[data-work-fabric]');
    if (fab) { if (dlg.open) dlg.close(); site.openFabric(fab.dataset.workFabric); return; }
    if (e.target.closest('[data-work-soon], [data-work-upload]')) { site.toast(SOON); return; }
    if (e.target === dlg || e.target.closest('[data-wd-close]')) dlg.close();
  });
  moreBtn.addEventListener('click', () => {
    limit = limit < works.length ? works.length : PAGE;
    render();
    if (limit === PAGE) $('#works').scrollIntoView({ block: 'start' });
  });
  const fromHash = () => { const m = /^#work-([\w-]+)$/.exec(location.hash); if (m) openWork(m[1]); };
  window.addEventListener('hashchange', fromHash);

  site.ready
    .then(() => fetch('data/works.json', { cache: 'no-cache' }))
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      works = (d && Array.isArray(d.works) ? d.works : []).slice().sort((a, b) => (a.date < b.date ? 1 : -1)); // 최신순
      if (!works.length) { hideWorks(); return; }
      render();
      fromHash();
    })
    .catch(hideWorks);
})();
