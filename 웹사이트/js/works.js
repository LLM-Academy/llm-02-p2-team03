/* 큰장이음 — 손님 작품 칸 (2026-12-15 사용자 요청)
 *   "diy하시는 분들이 자기가 만든 작품을 소개할수있는 칸", "원단도 보러가고 자랑하고 소통하는것도 좋아 2가지 다".
 *   작품은 예시(data/works.json: AI 사진, 가상 인물의 하트·댓글). 하트·댓글은 로그인한 손님이 실제로 남길 수 있다
 *   (2026-12-16 사용자, 저장은 /api/hit?view=works, 규칙은 api/_works.mjs). 예시 하트 수에 실제 하트를 더해 보여 준다.
 *   손님이 올린 작품(2026-12-17, 관리자가 확인한 것만)도 같은 주소에서 함께 온다. 올리는 창은 js/work-post.js.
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
  const API = '/api/hit?view=works';
  const MAX = 300; // 댓글 글자 수 (api/_works.mjs 의 MAX_BODY 와 같게)
  let talk = {}; // 손님들이 실제로 남긴 것: 작품 번호 → { likes, liked, comments }
  let me = null; // 로그인한 사람
  let openId = '';
  let busy = false;
  let works = [];
  let samples = []; // 예시 작품 (data/works.json)
  let minePosts = []; // 내가 올린 작품 (확인 중인 것도)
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

  const talkOf = (w) => talk[w.id] || { likes: 0, liked: false, comments: [] };
  const likesOf = (w) => Number(w.likes || 0) + talkOf(w).likes;
  const kstDay = (at) => new Date(Date.parse(at) + 9 * 3600000).toISOString().slice(0, 10);

  /** 작품 창의 하트·댓글 칸 */
  function talkHTML(w) {
    const kw = kwonOf(w);
    const t = talkOf(w);
    const kwonHTML = kw.map((k) => `<li class="wd-comment is-kwon">
        <img class="wd-avatar" src="images/kwon/kwon-face.webp" alt="" width="40" height="40">
        <div><p class="wd-who"><b>디자이너 권</b><span class="wd-role">큰장이음 캐릭터</span><span class="ad-tag" title="${AD_TITLE}">광고 · ${esc(k.store)}</span></p><p class="wd-text">${esc(k.text)}</p></div></li>`).join('');
    const person = (c, tag) => `<li class="wd-comment">
        <span class="wd-avatar is-person" aria-hidden="true">${esc(String(c.author).slice(0, 1))}</span>
        <div><p class="wd-who"><b>${esc(c.author)}</b><span class="wd-date">${md(c.date || kstDay(c.at))}</span>${tag}</p><p class="wd-text">${esc(c.body)}</p></div></li>`;
    const people = w.comments.map((c) => person(c, '')).join('')
      + t.comments.map((c) => person(c, c.mine ? `<button type="button" class="wd-del" data-work-uncomment="${esc(c.id)}">지우기</button>` : '')).join('');
    return `<div class="wd-actions">
          <button type="button" class="wd-like${t.liked ? ' is-on' : ''}" data-work-like aria-pressed="${t.liked}" aria-label="하트 ${likesOf(w)}개, ${t.liked ? '누른 하트 빼기' : '하트 누르기'}">${heart}<span>하트 ${won(likesOf(w))}</span></button>
          <span class="wd-ccount">${bubbleIcon}댓글 ${w.comments.length + kw.length + t.comments.length}</span>
        </div>
        <ul class="wd-comments">${kwonHTML}${people}</ul>
        ${me ? `<form class="wd-form" id="wd-form">
          <label class="sr-only" for="wd-input">댓글</label>
          <textarea id="wd-input" rows="2" maxlength="${MAX}" placeholder="${esc(me.name || '손님')} 이름으로 댓글을 남겨요"></textarea>
          <button type="submit" class="btn btn-accent btn-sm">남기기</button>
        </form>` : '<button type="button" class="wd-write" data-work-login>로그인하고 댓글 남기기</button>'}
      `;
  }
  /** 하트·댓글 칸만 다시 그린다 (쓰던 글은 그대로) */
  function drawTalk(keepText = true) {
    const w = works.find((x) => x.id === openId), box = $('#wd-talk', inner);
    if (w && box && dlg.open) {
      const input = $('#wd-input', box), text = keepText && input ? input.value : '', typing = input && document.activeElement === input, liking = document.activeElement && document.activeElement.matches('[data-work-like]');
      box.innerHTML = talkHTML(w);
      const next = $('#wd-input', box);
      if (next) { next.value = text; if (typing) next.focus(); }
      if (liking) $('[data-work-like]', box).focus();
    }
    render();
  }

  /** 로그인 도우미(js/kj-client.js)는 화면이 뜬 뒤에 읽힌다 → 올 때까지 잠깐 기다린다 */
  function kjReady(ms = 8000) {
    return new Promise((done) => {
      const until = Date.now() + ms;
      (function look() { if (window.KJ && window.KJ.user) done(window.KJ); else if (Date.now() > until) done(null); else setTimeout(look, 100); })();
    });
  }
  const loadTalk = async (kj) => {
    const d = kj && me ? await kj.api(API, null, 'GET', { quiet: true }) : await fetch(API, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null));
    if (!d || !d.works) return;
    talk = d.works; minePosts = d.mine || [];
    const before = openId && dlg.open;
    works = [...(d.posts || []).map((p) => ({ ...p, real: true, likes: 0, comments: [], alt: `${p.author}님이 만든 ${p.title}` })), ...samples].sort(newest);
    drawTalk();
    if (!before) fromHash(); // 손님이 올린 작품 주소로 들어왔을 때
  };
  async function startTalk() {
    loadTalk(null).catch(() => {}); // 로그인을 기다리지 않고 먼저 보여 준다
    const kj = await kjReady();
    me = kj && kj.ready ? await kj.user().catch(() => null) : null;
    if (me) { drawTalk(); loadTalk(kj).catch(() => {}); } // 내가 누른 하트·내 댓글 표시
  }
  /** 로그인했으면 도우미를, 아니면 로그인 화면으로 보내고 null (로그인하면 보던 작품으로 돌아온다) */
  async function needLogin() {
    const kj = await kjReady();
    if (!kj || !kj.ready) { site.toast('로그인을 확인하지 못했어요. 화면을 새로고침해 주세요'); return null; }
    if (!me) me = await kj.user().catch(() => null);
    if (me) return kj;
    location.href = '/login/?next=' + encodeURIComponent(location.pathname + location.search + location.hash);
    return null;
  }
  const setTalk = (id, patch) => { talk = { ...talk, [id]: { likes: 0, liked: false, comments: [], ...talk[id], ...patch } }; };
  const newest = (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : Number(Boolean(b.real)) - Number(Boolean(a.real))); // 최신순, 같은 날이면 손님 작품 먼저
  async function act(fn) {
    if (busy) return;
    busy = true;
    try { const kj = await needLogin(); if (kj) await fn(kj); } catch (e) { site.toast(e.message || '저장하지 못했어요. 잠시 뒤 다시 해 주세요'); } finally { busy = false; }
  }
  const toggleLike = (id) => act(async (kj) => {
    const was = talk[id] || { likes: 0, liked: false }, on = !was.liked;
    setTalk(id, { liked: on, likes: Math.max(0, was.likes + (on ? 1 : -1)) }); drawTalk(); // 먼저 보여 주고
    try { setTalk(id, await kj.api(API, { action: 'like', work: id, on })); } catch (e) { setTalk(id, { liked: was.liked, likes: was.likes }); throw e; } finally { drawTalk(); }
  });
  const sendComment = (id, body) => act(async (kj) => {
    const d = await kj.api(API, { action: 'comment', work: id, body });
    setTalk(id, { comments: [...((talk[id] || {}).comments || []), d.comment] });
    drawTalk(false);
    const last = $('.wd-comment:last-child', inner);
    if (last) last.scrollIntoView({ block: 'nearest' });
    site.toast('댓글을 남겼어요');
  });
  const dropComment = (id, cid) => act(async (kj) => {
    await kj.api(API, { action: 'uncomment', work: id, id: cid });
    setTalk(id, { comments: talk[id].comments.filter((c) => c.id !== cid) });
    drawTalk();
    site.toast('댓글을 지웠어요');
  });

  function cardHTML(w) {
    const fabs = fabricsOf(w);
    const kw = kwonOf(w);
    const chips = fabs.slice(0, 2).map((x) => `<li><button type="button" class="work-chip${x.ad ? ' is-ad' : ''}" data-work-fabric="${esc(x.id)}" title="${esc(x.f.name)} 보러 가기">
        <span class="work-chip-name">${esc(x.f.name)}</span><span class="work-chip-store">${esc(shortStore(x.store))}</span>${x.ad ? `<span class="ad-tag" title="${AD_TITLE}">광고</span>` : ''}</button></li>`).join('');
    return `<li>
      <article class="work-card" id="work-card-${esc(w.id)}">
        <button type="button" class="work-photo" data-work="${esc(w.id)}" aria-label="${esc(w.title)} 작품 자세히 보기">
          <img src="${esc(w.photo)}" alt="${esc(w.alt)}" loading="lazy" width="480" height="480">
          ${w.real ? '' : '<span class="work-flags"><span class="works-sample">예시</span><span class="work-ai">AI 사진</span></span>'}
        </button>
        <div class="work-body">
          <h3 class="work-title"><button type="button" data-work="${esc(w.id)}">${esc(w.title)}</button></h3>
          <p class="work-meta"><span>${esc(w.author)}</span><span class="work-count" aria-label="하트 ${likesOf(w)}개">${heart}${won(likesOf(w))}</span><span class="work-count" aria-label="댓글 ${w.comments.length + kw.length + talkOf(w).comments.length}개">${bubbleIcon}${w.comments.length + kw.length + talkOf(w).comments.length}</span></p>
          ${fabs.length ? `<ul class="work-chips" aria-label="쓴 원단">${chips}${fabs.length > 2 ? `<li class="work-chip-more">외 ${fabs.length - 2}개</li>` : ''}</ul>` : ''}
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
    const fabItems = fabs.map((x) => `<li><button type="button" class="wd-fabric${x.ad ? ' is-ad' : ''}" data-work-fabric="${esc(x.id)}">
        ${x.f.image ? `<img src="${esc(x.f.image)}" alt="" width="56" height="56" loading="lazy">` : '<span class="wd-swatch"></span>'}
        <span class="wd-fabric-text"><b>${esc(x.f.name)}</b><small>${esc(x.store)} · 1마 ${won(x.f.price)}원</small></span>
        ${x.ad ? `<span class="ad-tag" title="${AD_TITLE}">광고</span>` : ''}<span class="wd-go" aria-hidden="true">보기 →</span></button></li>`).join('');
    return `
      <button class="fd-close" type="button" data-wd-close aria-label="닫기"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
      <figure class="wd-media${w.real ? ' is-real' : ''}"><img src="${esc(w.photo)}" alt="${esc(w.alt)}" width="720" height="720">${w.real ? '' : '<figcaption>예시 작품 · AI로 만든 사진이에요</figcaption>'}</figure>
      <div class="wd-body">
        <p class="wd-kicker">${w.real ? '' : '<span class="works-sample">예시</span> '}손님 작품</p>
        <h2 class="wd-title" id="wd-title">${esc(w.title)}</h2>
        <p class="wd-meta">${esc(w.author)} · ${md(w.date)}</p>
        ${w.body ? `<p class="wd-desc">${esc(w.body)}</p>` : ''}
        ${fabs.length ? `<h3 class="wd-h">쓴 원단 <small>누르면 원단을 자세히 볼 수 있어요</small></h3>
        <ul class="wd-fabrics">${fabItems}</ul>` : ''}
        <div id="wd-talk">${talkHTML(w)}</div>
      </div>`;
  }

  /** 작품 올리기 창. pick = 미리 고를 원단 번호, edit = 고칠 작품 번호 */
  let catalog = null;
  const write = ({ pick = '', edit = '' } = {}) => act(async (kj) => {
    if (me.role === 'merchant' || me.role === 'admin') { site.toast('작품은 손님 계정으로 올릴 수 있어요'); return; }
    if (!catalog) {
      const d = await fetch('/data/catalog.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
      catalog = (d && d.fabrics || []).filter((f) => site.fabric(f.id));
    }
    let work = null;
    if (edit) {
      await loadTalk(kj);
      work = minePosts.find((p) => p.id === edit);
      if (!work) { site.toast('이미 지워진 작품이에요'); return; }
    }
    window.KJWorkPost.open({ kj, me, fabrics: catalog, work, pick, done: () => loadTalk(kj).catch(() => {}) });
  });
  /** 마이페이지에서 온 주소: /?page=works&make=원단번호 (원단 없이 열려면 make=new) · &edit=작품번호. 한 번 열면 주소에서 뺀다 (새로고침해도 다시 열리지 않게) */
  async function fromLink() {
    const q = new URLSearchParams(location.search), pick = q.get('make') || '', edit = q.get('edit') || '';
    if (!pick && !edit) return;
    await write({ pick, edit });
    if (!me) return; // 로그인하러 가는 중: 돌아왔을 때 이어서 열게 주소를 둔다
    q.delete('make'); q.delete('edit');
    history.replaceState(null, '', `${location.pathname}${q.size ? `?${q}` : ''}${location.hash}`);
  }

  function openWork(id) {
    const w = works.find((x) => x.id === id);
    if (!w) return;
    openId = id;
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
    if (e.target.closest('[data-work-like]')) { toggleLike(openId); return; }
    if (e.target.closest('[data-work-login]')) { act(async () => drawTalk()); return; }
    const del = e.target.closest('[data-work-uncomment]');
    if (del) { if (window.confirm('이 댓글을 지울까요?')) dropComment(openId, del.dataset.workUncomment); return; }
    if (e.target.closest('[data-work-upload]')) { write(); return; }
    if (e.target === dlg || e.target.closest('[data-wd-close]')) dlg.close();
  });
  inner.addEventListener('submit', (e) => {
    if (e.target.id !== 'wd-form') return;
    e.preventDefault();
    const body = $('#wd-input', inner).value.trim();
    if (!body) { $('#wd-input', inner).focus(); return; }
    sendComment(openId, body);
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
      samples = (d && Array.isArray(d.works) ? d.works : []).slice();
      works = samples.slice().sort(newest);
      if (!works.length) { hideWorks(); return; }
      render();
      fromHash();
      startTalk();
      fromLink();
    })
    .catch(hideWorks);
})();
