/* 큰장이음 메인 화면 동작: 첫 화면 배너(배너 에이전트 연결), 원단 필터·정렬·검색, 찜·장바구니 */
(() => {
  'use strict';

  const CONFIG = window.KEUNJANG_CONFIG || {};
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const won = (n) => n.toLocaleString('ko-KR');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const PAGE = 4; // 시안처럼 처음에는 한 줄(4개)만 보여 준다

  /* ── 알림 ─────────────────────────────── */
  const toastEl = $('#toast');
  let toastTimer;
  function toast(message) {
    toastEl.textContent = message;
    toastEl.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('is-on'), 2400);
  }
  $$('[data-soon]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    toast(`'${a.textContent.replace('→', '').trim()}' 화면은 다음 단계에서 만들어요.`);
  }));

  /* ── 주 메뉴: 붙었을 때 그림자, 모바일 펼치기 ─────────────────────────────── */
  const navbar = $('#navbar');
  const menuBtn = $('#menu-btn');
  const mainNav = $('#main-nav');
  new IntersectionObserver(([entry]) => navbar.classList.toggle('is-stuck', !entry.isIntersecting))
    .observe($('.site-header'));
  menuBtn.addEventListener('click', () => {
    const open = mainNav.classList.toggle('is-open');
    menuBtn.setAttribute('aria-expanded', String(open));
    menuBtn.setAttribute('aria-label', open ? '전체 메뉴 닫기' : '전체 메뉴 열기');
  });
  function closeMenu() {
    mainNav.classList.remove('is-open');
    menuBtn.setAttribute('aria-expanded', 'false');
    menuBtn.setAttribute('aria-label', '전체 메뉴 열기');
  }

  /* ── 원단 자료와 목록 상태 ─────────────────────────────── */
  // 웹사이트 원단(f01…) + 배너 에이전트 원단(F-0001…, 연결되면 더해짐)
  const byId = Object.fromEntries(FABRICS.map((f) => [f.id, { ...f, source: 'site' }]));
  let agentIds = [];
  let dbIds = null;   // DB(Supabase products)에서 읽은 원단 번호. 읽히면 목록은 시연용 원단 대신 이것을 보여 준다 (2026-12-15)
  let account = null; // 로그인한 사람 { role, liked, cart }. DB 원단의 찜·장바구니는 서버에 저장한다
  let reasons = {}; // 지금 보고 있는 배너의 원단별 추천 이유

  const state = {
    category: 'all',
    query: '',
    ids: null,          // 배너 더보기·기획전·작품 재료처럼 정해진 원단만 볼 때
    idsLabel: '',
    byShop: false,      // 배너 '더보기' 목록은 가게별로 묶어 보여 준다 (2026-12-13 밤)
    sort: 'popular',
    thickness: new Set(),
    width: new Set(),
    price: new Set(),
    expanded: false,
  };
  const liked = new Set();
  const cart = new Map();

  const grid = $('#product-grid');
  const moreBtn = $('#more-btn');
  const note = $('#result-note');

  function matches(f) {
    if (state.category !== 'all' && !(f.categories ? f.categories.includes(state.category) : f.category === state.category)) return false;
    if (state.query) {
      const words = state.query.toLowerCase().split(/\s+/).filter(Boolean);
      const hay = `${f.name} ${f.spec} ${f.shop} ${f.alt} ${(f.uses || []).join(' ')} ${f.keywords || ''}`.toLowerCase();
      if (!words.every((w) => hay.includes(w))) return false;
    }
    if (state.thickness.size && !state.thickness.has(f.thickness)) return false;
    if (state.width.size) {
      const ok = (state.width.has('narrow') && f.widthCm !== null && f.widthCm <= 110)
        || (state.width.has('wide') && f.widthCm !== null && f.widthCm >= 140);
      if (!ok) return false;
    }
    if (state.price.size) {
      if (f.price == null) return false;
      const ok = (state.price.has('under7000') && f.price <= 7000)
        || (state.price.has('over10000') && f.price >= 10000);
      if (!ok) return false;
    }
    return true;
  }

  // 가격·주문 수가 없는 원단(배너 에이전트 원단)은 뒤로
  const SORTS = {
    popular: (a, b) => (b.orders ?? -1) - (a.orders ?? -1),
    new: (a, b) => (b.addedAt || '').localeCompare(a.addedAt || ''),
    low: (a, b) => (a.price ?? Infinity) - (b.price ?? Infinity),
    high: (a, b) => (b.price ?? -1) - (a.price ?? -1),
  };

  function currentList() {
    if (state.ids) {
      // 추천 순서를 지키고, 정렬을 바꿨을 때만 다시 줄 세운다
      const list = state.ids.map((id) => byId[id]).filter(Boolean).filter(matches);
      return state.sort === 'popular' ? list : [...list].sort(SORTS[state.sort]);
    }
    // 검색할 때는 배너 에이전트 원단까지 찾는다
    const site = (dbIds || FABRICS.map((f) => f.id)).map((id) => byId[id]);
    const pool = state.query ? [...site, ...agentIds.map((id) => byId[id])] : site;
    return pool.filter(matches).sort(SORTS[state.sort]);
  }

  function mediaHTML(f, size = 720) {
    return f.image
      ? `<img src="${esc(f.image)}" alt="${esc(f.alt)}" loading="lazy" width="${size}" height="${size}">`
      : `<div class="swatch-art" role="img" aria-label="${esc(f.alt)}" style="background:${esc(f.swatch)}"></div>`;
  }

  function cardHTML(f) {
    const badge = f.badge ? BADGES[f.badge] : null;
    const reason = state.ids && reasons[f.id];
    const price = f.price != null
      ? `<span class="product-price">${won(f.price)}원<small>/ ${esc(f.unit)}</small></span>`
      : '<span class="product-price is-ask">가격 문의</span>';
    const side = f.orders != null
      ? `<span class="product-orders">주문 ${won(f.orders)}</span>`
      : `<span class="product-orders">${esc((f.uses || []).slice(0, 2).join('·'))}</span>`;
    const action = f.soldOut
      ? '<button class="quick-add" type="button" disabled>품절</button>'
      : f.price != null
        ? `<button class="quick-add" type="button" data-add="${esc(f.id)}">장바구니 담기</button>`
        : `<button class="quick-add" type="button" data-ask="${esc(f.id)}">상인에게 문의하기</button>`;
    return `
      <li>
        <article class="product-card${f.source === 'agent' ? ' is-agent' : ''}" id="card-${esc(f.id)}" data-id="${esc(f.id)}">
          <div class="product-media">
            ${mediaHTML(f)}
            ${badge ? `<span class="badge ${badge.tone}">${badge.label}</span>` : ''}
            <button class="like-btn" type="button" data-like="${esc(f.id)}" aria-pressed="${liked.has(f.id)}" aria-label="${esc(f.name)} 찜하기">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z"/></svg>
            </button>
            ${action}
          </div>
          <div class="product-body">
            <p class="product-shop">${esc(f.shop)}</p>
            <h3 class="product-name">${esc(f.name)}</h3>
            ${f.spec ? `<p class="product-spec">${esc(f.spec)}</p>` : ''}
            ${reason ? `<p class="product-reason"><span class="product-reason-tag">추천 이유</span>${esc(reason)}</p>` : ''}
            <div class="product-foot">${price}${side}</div>
          </div>
        </article>
      </li>`;
  }

  // 목록 제목: 배너 '더보기'로 거른 목록이면 그 배너 이름으로 바꾼다 (2026-12-13)
  const listTitle = document.getElementById('trending-title');
  const listTitleDefault = listTitle ? listTitle.textContent : '';
  function syncListTitle() {
    if (!listTitle) return;
    const m = state.ids && /^‘(.+)’ 배너/.exec(state.idsLabel || '');
    listTitle.textContent = m ? `‘${m[1]}’ 배너와 어울리는 원단` : listTitleDefault;
  }

  /**
   * 배너 '더보기': 가게별로 묶는다. 가게 순서는 가장 잘 맞는 원단이 먼저 나온 가게부터(에이전트가 회차마다 가게 순서를 돌림),
   * 가게 안에서는 잘 맞는 순서 그대로.
   */
  function shopGroupsHTML(list) {
    const groups = new Map();
    for (const f of list) {
      const k = f.shop || '가게 정보 없음';
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(f);
    }
    return [...groups].map(([shop, fs]) => `
      <li class="shop-group"><h3 class="shop-group-name">${esc(shop)}</h3><span class="shop-group-count">${fs.length}개</span></li>
      ${fs.map(cardHTML).join('')}`).join('');
  }

  function render() {
    syncListTitle();
    const list = currentList();
    const shown = state.expanded ? list : list.slice(0, PAGE);

    grid.innerHTML = list.length
      ? (state.ids && state.byShop && state.sort === 'popular' ? shopGroupsHTML(shown) : shown.map(cardHTML).join(''))
      : `<li class="empty"><strong>조건에 맞는 원단이 아직 없어요</strong>다른 종류를 고르거나 필터를 풀어 보세요.<br><br><button class="btn btn-line btn-sm" type="button" data-reset>전체 원단 보기</button></li>`;

    moreBtn.hidden = list.length <= PAGE;
    moreBtn.textContent = state.expanded ? '접기' : `원단 더 보기 (${list.length - PAGE}개 더)`;

    // 지금 걸린 조건 설명
    const parts = [];
    if (state.idsLabel) parts.push(esc(state.idsLabel));
    if (state.category !== 'all') parts.push(esc(CATEGORIES.find((c) => c.id === state.category).label));
    if (state.query) parts.push(`‘${esc(state.query)}’ 검색`);
    const specCount = state.thickness.size + state.width.size + state.price.size;
    if (specCount) parts.push(`상세 필터 ${specCount}개`);
    note.hidden = parts.length === 0;
    note.innerHTML = parts.length
      ? `<span>${parts.join(' · ')} — <strong>${list.length}개</strong></span><button type="button" data-reset>조건 모두 지우기</button>`
      : '';
  }

  /* ── 종류 칩 ─────────────────────────────── */
  const chipsEl = $('#chips');
  chipsEl.innerHTML = CATEGORIES.map((c) => `
    <button class="chip" type="button" data-cat="${c.id}" aria-pressed="${c.id === 'all'}">
      <span>${c.label}</span><span class="chip-count">${won(c.count)}</span>
    </button>`).join('');

  function setCategory(cat) {
    state.category = cat;
    $$('.chip', chipsEl).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.cat === cat)));
    $$('.main-nav [data-cat]').forEach((a) => {
      const on = a.dataset.cat === cat;
      a.classList.toggle('is-current', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    render();
  }
  function clearIds() { state.ids = null; state.idsLabel = ''; state.byShop = false; reasons = {}; }
  chipsEl.addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    clearIds();
    state.expanded = false;
    setCategory(chip.dataset.cat);
  });

  // 주 메뉴의 원단 종류 링크
  $$('.main-nav [data-cat]').forEach((a) => a.addEventListener('click', () => {
    clearIds();
    state.expanded = false;
    setCategory(a.dataset.cat);
    closeMenu();
  }));
  $$('.main-nav a:not([data-cat])').forEach((a) => a.addEventListener('click', closeMenu));

  /* ── 정렬 ─────────────────────────────── */
  $('#sort').addEventListener('change', (e) => { state.sort = e.target.value; render(); });

  /* ── 상세 스펙 필터 ─────────────────────────────── */
  const specToggle = $('#spec-toggle');
  const specPanel = $('#spec-panel');
  specToggle.addEventListener('click', () => {
    const open = specPanel.hidden;
    specPanel.hidden = !open;
    specToggle.setAttribute('aria-expanded', String(open));
    specToggle.firstChild.textContent = open ? '상세 스펙 필터 닫기 ' : '상세 스펙 필터 열기 ';
  });
  specPanel.addEventListener('change', (e) => {
    const box = e.target;
    if (!box.name || !state[box.name]) return;
    box.checked ? state[box.name].add(box.value) : state[box.name].delete(box.value);
    state.expanded = false;
    render();
  });
  $('#spec-reset').addEventListener('click', () => {
    $$('input', specPanel).forEach((i) => { i.checked = false; });
    state.thickness.clear(); state.width.clear(); state.price.clear();
    render();
  });

  /* ── 검색 ─────────────────────────────── */
  const searchInput = $('#search-input');
  $('#search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    state.query = searchInput.value.trim();
    clearIds();
    state.expanded = true;
    setCategory('all');
    goToFabrics();
  });
  searchInput.addEventListener('search', () => { // 지우기(×) 눌렀을 때
    if (!searchInput.value && state.query) { state.query = ''; render(); }
  });

  function resetAll() {
    state.query = ''; searchInput.value = '';
    clearIds();
    state.thickness.clear(); state.width.clear(); state.price.clear();
    $$('input', specPanel).forEach((i) => { i.checked = false; });
    state.expanded = false;
    setCategory('all');
  }
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-reset]')) resetAll();
  });

  function goToFabrics() {
    $('#fabrics').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
  }
  function flashCard(id) {
    setTimeout(() => {
      const card = $(`#card-${CSS.escape(id)}`);
      if (!card) return;
      card.classList.remove('is-flash'); void card.offsetWidth; card.classList.add('is-flash');
    }, reduceMotion ? 0 : 450);
  }

  /* ── 정해진 원단만 보기: 배너 더보기, 기획전, 작품 재료 ─────────────────────────────── */
  function showOnly(ids, label, why = {}, byShop = false) {
    state.query = ''; searchInput.value = '';
    state.ids = ids; state.idsLabel = label; state.byShop = byShop;
    reasons = why;
    state.expanded = true;
    setCategory('all');
    goToFabrics();
  }
  $('.main-nav .is-event').addEventListener('click', (e) => {
    e.preventDefault();
    closeMenu();
    showOnly(FABRICS.filter((f) => f.event).map((f) => f.id), '오늘행사 · 연말 기획전');
  });
  $$('[data-show-materials]').forEach((btn) => btn.addEventListener('click', () => {
    const title = btn.closest('.maker-card').querySelector('.maker-title').textContent.replace(/\s+/g, ' ').trim();
    showOnly(btn.dataset.showMaterials.split(','), `‘${title}’에 쓴 원단·부자재`);
  }));

  /* ── 첫 화면 배너 ─────────────────────────────── */
  const hero = $('.hero');
  const heroMedia = $('#hero-media');
  const heroSlides = $('#hero-slides');
  const heroSwatches = $('#hero-swatches');
  const heroPrimary = $('#hero-primary');
  const heroSecondary = $('#hero-secondary');
  const heroAi = $('#hero-ai');
  const heroCredit = $('#hero-credit');
  let slides = [];
  let current = 0;
  let autoTimer;

  /** 기본 슬라이드(배너 에이전트가 없을 때) */
  function siteSlides() {
    const swatches = HERO_SWATCHES.map((id) => byId[id]).filter(Boolean);
    return HERO_SLIDES.map((s) => ({
      ...s, source: 'site', theme: 'dark', textSide: 'left', titleFont: 'serif',
      swatchLabel: '이번 주 서문시장 추천 원단 스와치', swatches, more: null, ai: null, credits: [],
    }));
  }

  /* ── 배너 배치: 한 회차의 7장이 모두 다른 배치 (2026-12-13 밤 사용자 결정) ──
   * 칸에 고정하지 않고 회차마다 돌린다. 에이전트(자동 이미지 생성 에이전트/scripts/text_room.mjs)가 정한 look 을 그대로 쓰고,
   * 없으면(예전 배너 묶음) 같은 규칙으로 정한다. 사진의 글 자리도 그 배치에 맞춰 그린다. 하나를 바꾸면 둘 다 바꾼다.
   * 넓은 화면(961px 이상)에서만 사진 위에 글을 얹고, 그보다 좁으면 사진 아래 글(예전 그대로).
   * 사진이 없으면 오래된 기본 사진 대신 칸 색으로 그린 원단 무늬(체크·누빔·줄무늬…) 위에 같은 배치로 쓴다. */
  const LOOK_ORDER = ['center', 'centercard', 'right', 'card', 'magazine', 'left', 'band', 'top', 'leftcard'];
  const LOOK_SLOTS = ['holiday', 'season', 'diy', 'baby', 'trend', 'search', 'new'];
  function lookFor(slot, round) { // text_room.mjs assignLooks 와 같음: 회차마다 두 칸씩 밀기
    const n = LOOK_ORDER.length;
    const shift = (((Math.trunc(round || 0) * 2) % n) + n) % n;
    const i = LOOK_SLOTS.indexOf(slot);
    return i < 0 ? '' : LOOK_ORDER[(i + shift) % n];
  }
  const DARK_LOOKS = new Set(['center', 'right', 'left', 'band', 'top', 'sh-poster', 'sh-split', 'sh-rank']);
  // 꾸밈: 같은 배치라도 느낌을 바꾼다 (웹사이트에서만, 사진과 상관없음). 배치 9 × 꾸밈 4·2·3·4·3 = 2,592가지
  const DECOS = {
    card: ['square', 'round', 'pinked', 'stitched'], // 글 카드 모양: 각진·둥근·핑킹가위 톱니·바느질 선
    tint: ['neutral', 'point'],                      // 사진을 덮는 색: 무채색·배너 색
    title: ['italic', 'underline', 'outline'],       // 영어 제목 첫 단어
    orn: ['none', 'rule', 'stitch', 'tag'],          // 장식: 없음·두 줄 선·바느질 선·원단 꼬리표
    btn: ['pill', 'square', 'link'],                 // 버튼: 둥근·각진·밑줄
  };
  function decoFor(slot, round) { // 회차·칸마다 정해진 값 (무작위 아님: 새로고침해도 같음)
    const i = LOOK_SLOTS.indexOf(slot) + 1;
    const r = Math.trunc(round || 0) + 1000;
    return Object.fromEntries(Object.entries(DECOS).map(([k, list], d) => {
      let h = (Math.imul(r, 73856093) ^ Math.imul(i, 19349663) ^ Math.imul(d + 1, 83492791)) >>> 0;
      h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
      return [k, list[((h ^ (h >>> 13)) >>> 0) % list.length]]; // >>> 0: 음수가 되면 고를 수 없음 (2026-12-14 고침)
    }));
  }
  /* ── 칸마다 다른 모양 (2026-12-14 사용자 결정: "배너가 너무 비슷해, 칸마다 모양 다르게") ──
   * 9가지 배치는 모두 '사진 전체 + 글'이라 비슷해 보여서, 칸마다 성격이 다른 모양을 고정한다 (config.js bannerShapes: false 면 예전 배치).
   * 다른 쇼핑몰 배너를 베끼지 않고 원단 가게 소재(패턴 종이·순위 꼬리표·입고 꼬리표)로 새로 짰다.
   * 넓은 화면(961px~)에서만 모양대로, 그보다 좁으면 사진 한 장 + 아래 글(예전 그대로). */
  const SHAPES = { holiday: 'sh-poster', season: 'sh-split', diy: 'sh-paper', baby: 'sh-window', trend: 'sh-cover', search: 'sh-rank', new: 'sh-tag' };
  const isShape = (look) => String(look || '').startsWith('sh-');
  function shapePicHTML(s, lazy) {
    // 넓은 AI 사진(s.image)에는 예전 배치용 '빈 글 자리'가 그려져 있어서, 글이 사진 밖에 있는 모양은 디자인 사진(a·b·c)을 먼저 쓴다.
    // 글이 사진 위에 얹히는 포스터만 넓은 사진.
    const p = s.photos || {};
    const set = [p.a, p.b, p.c].filter(Boolean);
    const main = (s.look === 'sh-poster' ? s.image : set[0]) || s.image || set[0] || '';
    const b = set.find((u) => u !== main) || s.image || main;
    const c = set.find((u) => u !== main && u !== b) || s.image || main;
    const img = (u, cls = '', pos = '') => u ? `<img${cls ? ` class="${cls}"` : ''} src="${esc(u)}" alt=""${pos ? ` style="object-position:${esc(pos)}"` : ''}${lazy}>` : '';
    const mobile = main ? img(main, 'sh-mobile') : `<div class="sh-mobile is-pattern" data-pattern="${esc(PATTERNS[s.slot] || 'quilt')}" style="--pt:${esc(s.pointColor || '#6b4a33')}"></div>`;
    const fab = (s.swatches || []).map((f) => f.name);
    let stage = '';
    switch (s.look) {
      case 'sh-poster': // 행사: 사진 전체 + 액자 테두리 + 가운데 아래 제목
        stage = `<div class="sh-full">${img(main)}</div><div class="sh-frame"></div>`;
        break;
      case 'sh-split': // 계절: 왼쪽 색 판(큰 계절 글씨) + 오른쪽 사진
        stage = `<div class="sh-word" lang="en">${esc(s.en ? String(s.en.title).split(' ').pop() : '')}</div><div class="sh-photo">${img(main)}</div>`;
        break;
      case 'sh-paper': // DIY: 패턴 종이 위 기울인 사진 두 장 + 테이프 + 가위 선
        stage = `<div class="sh-grid"></div><div class="sh-cut"></div><figure class="sh-polar is-a">${img(main)}</figure><figure class="sh-polar is-b">${img(b, '', '30% 50%')}</figure><i class="sh-tape is-a"></i><i class="sh-tape is-b"></i>`;
        break;
      case 'sh-window': // 아기: 점무늬 바탕 + 둥근 창 사진 + 작은 동그라미 사진
        stage = `<div class="sh-dots"></div><div class="sh-arch">${img(main)}</div><div class="sh-bubble">${img(b, '', '60% 40%')}</div>`;
        break;
      case 'sh-cover': // 트렌드: 잡지 표지 (위 머리띠 + 큰 사진 + 제목이 사진에 걸침)
        stage = `<div class="sh-mast"><b>THE FABRIC ISSUE</b><span>큰장이음 · 서문시장 원단</span></div><div class="sh-photo">${img(main)}</div>`;
        break;
      case 'sh-rank': // 많이 찾는: 1·2·3위 꼬리표
        stage = `<ol class="sh-ranks">${[main, b, c].map((u, i) => `<li class="r${i + 1}"><div class="sh-ph">${img(u, '', ['50% 50%', '20% 50%', '80% 50%'][i])}</div><b>${i + 1}</b><span>${esc(fab[i] || '')}</span></li>`).join('')}</ol>`;
        break;
      case 'sh-tag': // 새 원단: 크라프트 종이 + 액자 사진 + NEW 도장
        stage = `<div class="sh-kraft"></div><div class="sh-box">${img(main)}</div><div class="sh-stamp" lang="en"><span>NEW<br>ARRIVAL</span></div>`;
        break;
      default:
    }
    return `<div class="hero-pic is-shape" data-shape="${esc(s.look)}">${mobile}<div class="sh-stage">${stage}</div></div>`;
  }
  const PATTERNS = { holiday: 'tartan', season: 'quilt', diy: 'stitch', baby: 'dots', trend: 'stripe', search: 'quilt', new: 'blocks' };
  function lookPicHTML(s, lazy) {
    const p = s.photos || {};
    const main = s.image || p.a || '';
    if (s.look === 'centercard' && p.a && p.b && p.c) { // 사진 3장이 있으면 모자이크 + 가운데 카드
      return `<div class="hero-pic is-mosaic">${[p.a, p.b, p.c].map((u) => `<img src="${esc(u)}" alt=""${lazy}>`).join('')}</div>`;
    }
    if (!main) { // 사진이 없는 회차: 칸 색으로 그린 원단 무늬
      return `<div class="hero-pic is-pattern" data-pattern="${esc(PATTERNS[s.slot] || 'quilt')}" style="--pt:${esc(s.pointColor || '#6b4a33')}"></div>`;
    }
    if (s.look === 'magazine') {
      const inset = s.image ? (p.b || p.a) : p.b;
      return `<div class="hero-pic is-magazine"><img class="m-main" src="${esc(main)}" alt=""${lazy}>${inset ? `<img class="m-inset" src="${esc(inset)}" alt=""${lazy}>` : ''}</div>`;
    }
    return `<div class="hero-pic is-look"><img src="${esc(main)}" alt=""${lazy}></div>`;
  }

  function picHTML(s, i) {
    const lazy = i ? ' loading="lazy"' : '';
    if (s.editorial && isShape(s.look)) return shapePicHTML(s, lazy);
    if (s.editorial && s.look) return lookPicHTML(s, lazy);
    if (s.editorial) { // 사진 중심 배너 (2026-12-12): 넓은 AI 사진이 있으면 꽉 채우고, 없으면 색 면 + 사진 한 장
      const src = s.image || s.fallbackImg;
      const pos = s.image ? (s.textSide === 'left' ? '100% 50%' : s.textSide === 'right' ? '0% 50%' : '50% 50%') : '50% 50%';
      return `<div class="hero-pic ${s.image ? 'is-wide' : 'is-panel'}"><img src="${esc(src)}" alt="" style="object-position:${esc(pos)}"${lazy}></div>`;
    }
    if (s.design) { // 잡지형 배너: 사진 콜라주와 장식 (휴대폰에서는 main 사진 한 장)
      return `<div class="hero-pic hero-design" data-layout="${esc(s.design.layout)}" style="--d-bg:${esc(s.design.bg)}">
        <div class="d-layer">${s.design.html(s, fabricDb)}</div>
        <img class="d-main" src="${esc(s.design.mainOf ? s.design.mainOf(s) : s.design.main)}" alt=""${lazy}>
      </div>`;
    }
    if (s.images) {
      return `<div class="hero-pic is-split"><img src="${esc(s.images.left)}" alt=""${lazy}><img src="${esc(s.images.right)}" alt=""${lazy}></div>`;
    }
    const pos = s.pos || (s.textSide === 'left' ? '100% 50%' : s.textSide === 'right' ? '0% 50%' : '50% 50%');
    return `<div class="hero-pic"><img src="${esc(s.image)}" alt="" style="object-position:${esc(pos)}"${lazy}></div>`;
  }

  /** 영어 제목: 첫 단어만 기울임 (예: <em>Merry</em> Christmas) */
  function enTitleHTML(t) {
    const [first, ...rest] = String(t).split(' ');
    return rest.length ? `<em>${esc(first)}</em> ${esc(rest.join(' '))}` : esc(first);
  }
  const enKey = (s) => (s.editorial && s.en ? String(s.en.title).toLowerCase().replace(/[^a-z]+/g, '-') : '');

  function slideHTML(s, i, n) {
    return `
      <article class="hero-slide font-${s.titleFont === 'serif' ? 'serif' : 'sans'}" aria-roledescription="slide"
        aria-label="${i + 1} / ${n}${s.label ? ` · ${esc(s.label)}` : ''}">
        ${s.editorial && s.en ? `<p class="hero-kicker"><span>${esc(s.en.kicker)}</span>${s.eyebrow ? `<span class="ko">${esc(s.eyebrow)}</span>` : ''}</p>
        <p class="hero-en${String(s.en.title).length > 15 ? ' is-long' : ''}" lang="en">${enTitleHTML(s.en.title)}</p>` : `<p class="eyebrow">${esc(s.eyebrow)}</p>`}
        <h2 class="hero-title">${s.titleLines.map(esc).join('<br>')}</h2>
        <p class="hero-desc">${s.descLines.map(esc).join('<br> ')}</p>
      </article>`;
  }

  function swatchButton(f) {
    const inner = f.image ? `<img src="${esc(f.image)}" alt="" width="62" height="62">` : `<span class="swatch-art" style="background:${esc(f.swatch)}"></span>`;
    return `<li><button type="button" data-swatch="${esc(f.id)}" title="${esc(f.name)}" aria-label="${esc(f.name)} 보러 가기">${inner}</button></li>`;
  }

  function showSlide(i, { announce = false } = {}) {
    if (!slides.length) return;
    current = (i + slides.length) % slides.length;
    const s = slides[current];
    $$('.hero-slide', heroSlides).forEach((el, k) => {
      const on = k === current;
      el.classList.toggle('is-active', on);
      el.setAttribute('aria-hidden', String(!on));
    });
    $$('.hero-pic', heroMedia).forEach((el, k) => el.classList.toggle('is-active', k === current));
    heroSlides.setAttribute('aria-live', announce ? 'polite' : 'off');

    hero.classList.toggle('is-editorial', Boolean(s.editorial));
    hero.dataset.en = enKey(s); // 'merry-christmas' 이면 크리스마스 장식
    hero.dataset.mode = s.editorial ? (s.look ? 'look' : s.image ? 'wide' : 'panel') : '';
    hero.dataset.look = s.editorial && s.look ? s.look : '';
    hero.classList.toggle('is-look-dark', Boolean(s.editorial && DARK_LOOKS.has(s.look)));
    for (const k of Object.keys(DECOS)) hero.dataset[k] = s.editorial && s.deco ? s.deco[k] : '';
    hero.dataset.tone = s.editorial ? (s.tone || 'light') : '';
    hero.style.setProperty('--e-solid', s.editorial ? (s.solid || '#efe6d8') : '');
    hero.classList.toggle('is-light', s.theme === 'light' && !s.design && !s.editorial);
    hero.classList.toggle('is-designed', Boolean(s.design));
    hero.dataset.layout = s.design ? s.design.layout : '';
    if (!s.editorial) hero.dataset.tone = s.design ? s.design.tone : '';
    hero.style.setProperty('--d-solid', s.design ? s.design.solid : '');
    hero.classList.toggle('is-memorial', Boolean(s.memorial));
    hero.dataset.side = s.look ? '' : s.textSide;
    hero.style.setProperty('--point', s.pointColor || 'var(--accent)');

    // 추천 원단 견본
    $('.hero-swatches').hidden = !s.swatches.length;
    $('#hero-swatches-label').textContent = s.swatchLabel;
    heroSwatches.innerHTML = s.swatches.map(swatchButton).join('');

    // 버튼: 배너에 추천 원단이 있으면 '원단 더보기', 기리는 날 배너는 버튼 없이
    $('.hero-actions').hidden = Boolean(s.memorial);
    if (s.more) {
      heroPrimary.innerHTML = '원단 더보기 <span aria-hidden="true">→</span>';
      heroPrimary.setAttribute('href', '#fabrics');
    } else {
      heroPrimary.innerHTML = '원단 빠른 검색하기 <span aria-hidden="true">→</span>';
      heroPrimary.setAttribute('href', '#quick-search');
    }

    // AI 생성 표시(지우지 말 것)와 사진 출처
    heroAi.hidden = !s.ai;
    if (s.ai) { heroAi.textContent = s.ai.text; heroAi.title = s.ai.title; }
    heroCredit.hidden = !s.credits.length;
    heroCredit.innerHTML = s.credits.length
      ? `사진: ${s.credits.map((c) => (c.url ? `<a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.name)}</a>` : esc(c.name)) + (c.source ? ` / ${esc(c.source)}` : '')).join(' · ')}`
      : '';

    $('#hero-index').textContent = String(current + 1).padStart(2, '0');
    hero.style.setProperty('--progress', `${((current + 1) / slides.length) * 100}%`);
  }

  function setSlides(list, source) {
    slides = list;
    hero.dataset.source = source;
    heroMedia.innerHTML = list.map(picHTML).join('');
    heroSlides.innerHTML = list.map((s, i) => slideHTML(s, i, list.length)).join('');
    $('#hero-total').textContent = String(list.length).padStart(2, '0');
    hero.classList.remove('is-loading');
    // 관리자 비교 화면(?slot=)이면 그 칸 하나에 멈춰 둔다
    const at = CONFIG.frameSlot ? list.findIndex((s) => s.slot === CONFIG.frameSlot) : 0;
    showSlide(Math.max(0, at));
    startAuto();
  }

  // 마우스가 올라가 있거나 키보드로 배너 안을 보고 있으면 자동으로 넘기지 않는다
  const hold = { hover: false, focus: false };
  function startAuto() {
    stopAuto();
    if (CONFIG.frameSlot || reduceMotion || slides.length < 2 || hold.hover || hold.focus || document.hidden) return;
    autoTimer = setInterval(() => showSlide(current + 1), CONFIG.bannerIntervalMs || 6500);
  }
  function stopAuto() { clearInterval(autoTimer); }

  $('#hero-prev').addEventListener('click', () => { showSlide(current - 1, { announce: true }); startAuto(); });
  $('#hero-next').addEventListener('click', () => { showSlide(current + 1, { announce: true }); startAuto(); });
  hero.addEventListener('mouseenter', () => { hold.hover = true; stopAuto(); });
  hero.addEventListener('mouseleave', () => { hold.hover = false; startAuto(); });
  hero.addEventListener('focusin', () => { hold.focus = true; stopAuto(); });
  hero.addEventListener('focusout', (e) => {
    if (!hero.contains(e.relatedTarget)) { hold.focus = false; startAuto(); }
  });
  hero.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') showSlide(current - 1, { announce: true });
    if (e.key === 'ArrowRight') showSlide(current + 1, { announce: true });
  });
  let touchX = null; // 손가락으로 밀기
  hero.addEventListener('touchstart', (e) => { touchX = e.touches[0].clientX; stopAuto(); }, { passive: true });
  hero.addEventListener('touchend', (e) => {
    if (touchX === null) return;
    const dx = e.changedTouches[0].clientX - touchX;
    if (Math.abs(dx) > 40) showSlide(current + (dx < 0 ? 1 : -1), { announce: true });
    touchX = null;
    startAuto();
  });
  document.addEventListener('visibilitychange', () => (document.hidden ? stopAuto() : startAuto()));

  function moreOf(s) {
    if (!s.more) return null;
    const label = s.more.related ? `‘${s.more.title}’ 배너 관련 원단 · 가게별` : `‘${s.more.title}’ 배너 추천 원단`;
    return [s.more.ids, label, s.more.reasons, true]; // 가게별로 묶기
  }
  /** 더보기를 누른 순간 원단 자료를 새로 읽어서, 상인이 방금 품절로 바꾼 원단은 빼고 보여 준다 */
  async function openMore(s) {
    const more = moreOf(s);
    if (!more) return false;
    showOnly(...more);
    const now = await window.BannerAgent.relatedNow(s.more).catch(() => null);
    if (!now || state.ids !== more[0]) return true; // 못 읽었거나, 그새 다른 목록으로 바꿨으면 그대로
    for (const [id, card] of Object.entries(now.cards)) if (!byId[id] || byId[id].source === 'agent') byId[id] = card;
    s.more.ids = now.ids; s.more.reasons = now.reasons;
    state.ids = now.ids; state.idsLabel = `‘${s.more.title}’ 배너 관련 원단 · 가게별`; reasons = now.reasons;
    render();
    return true;
  }
  heroPrimary.addEventListener('click', (e) => {
    if (!moreOf(slides[current])) return; // 기본: #quick-search 로 이동
    e.preventDefault();
    openMore(slides[current]);
  });
  heroSwatches.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-swatch]');
    if (!btn) return;
    const id = btn.dataset.swatch;
    if (moreOf(slides[current])) {
      openMore(slides[current]);
    } else {
      resetAll();
      state.expanded = true;
      render();
      goToFabrics();
    }
    flashCard(id);
  });

  /* ── 배너 에이전트 연결 ─────────────────────────────── */
  let agentVersion = ''; // 지금 보여 주는 배너가 언제 만든 것인지 (새로 올라오면 바뀐다)

  function useAgent(agent) {
    // 에이전트 원단은 새 자료로 바꿔 넣는다 (웹사이트 원단 f01… 은 그대로)
    for (const [id, card] of Object.entries(agent.cards)) if (!byId[id] || byId[id].source === 'agent') byId[id] = card;
    agentIds = Object.keys(agent.cards);
    const prevSlot = slides[current] && slides[current].slot;
    const designs = window.BANNER_DESIGNS || {};
    // 배너 모양: 'editorial'(사진 중심, 기본) 또는 'collage'(예전 잡지형 콜라주). config.js 의 bannerStyle
    const style = (window.KEUNJANG_CONFIG || {}).bannerStyle || 'editorial';
    for (const s of agent.slides) {
      if (style !== 'collage') {
        const d = designs[s.slot];
        s.design = null;
        s.editorial = true;
        // 넓은 AI 사진(에이전트 image)이 없으면 그 칸의 디자인 사진(에이전트가 그린 것 → 없으면 기본 사진) 한 장
        s.fallbackImg = d ? (d.mainOf ? d.mainOf(s) : d.main) : 'images/hero-swatches.jpg';
        s.solid = d ? d.solid : '#efe6d8';
        s.tone = d ? d.tone : 'light';
        // 칸마다 다른 배치 (config.js bannerLooks: false 면 예전처럼 한 가지). 기리는 날은 조용한 기본 모양
        const cfg = window.KEUNJANG_CONFIG || {};
        s.look = cfg.bannerLooks === false || s.memorial ? '' : (LOOK_ORDER.includes(s.look) ? s.look : lookFor(s.slot, s.round));
        if (s.look && cfg.bannerShapes !== false && SHAPES[s.slot]) s.look = SHAPES[s.slot]; // 칸마다 다른 모양 (2026-12-14)
        s.deco = s.look && !isShape(s.look) ? decoFor(s.slot, s.round) : null;
        if (!s.image) { s.ai = { text: 'AI 생성', title: '이 배너의 사진과 문구는 AI로 만들었어요' }; s.credits = []; }
        continue;
      }
      s.design = designs[s.slot] || null; // 칸마다 잡지형 디자인
      // 잡지형 디자인은 AI 가 그린 디자인 사진·기본 사진만 쓰고 에이전트의 큰 사진(Pixabay 일 수 있음)은 안 쓴다.
      // 그래서 표시는 늘 'AI 생성', 화면에 없는 사진의 작가 표시는 뺀다 (2026-12-11 점검: 'AI 생성 문구'로 잘못 표시됨)
      if (s.design) { s.ai = { text: 'AI 생성', title: '이 배너의 사진과 문구는 AI로 만들었어요' }; s.credits = []; }
    }
    setSlides(agent.slides, 'agent');
    const keep = agent.slides.findIndex((s) => s.slot === prevSlot);
    if (keep > 0) showSlide(keep);
    agentVersion = `${agent.source}|${agent.week}|${agent.updatedAt}`;
    hero.dataset.week = agent.week || '';

    if (!agent.fabricsLoaded) console.info('[큰장이음] 배너는 읽었지만 원단 자료(fabrics.json)가 없어 추천 원단은 이유만 보여 줘요.');
    console.info(`[큰장이음] 배너 에이전트 연결: ${agent.source} · ${agent.week} 회차 · ${agent.updatedAt} 에 만듦 · ${agent.slides.length}장`);
  }

  /* 배너 사진 속 원단 데이터 (data/products.json · stores.json). 지금은 팀 시연용 가상 원단.
     실제 원단 데이터로 바꾸면 배너의 '사진 속 원단'도 그 이름·색·사진(image)으로 바뀐다. */
  const fabricDb = {
    list: [], stores: {},
    product(id) { const p = this.list.find((x) => x.id === id); return p ? { ...p, store: (this.stores[p.storeId] || {}).name || '' } : null; },
    count(ids) { return ids.filter((id) => this.product(id)).length; },
  };
  const getJson = (u) => fetch(u, { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : [])).catch(() => []);
  const fabricDbReady = Promise.all([getJson('data/products.json'), getJson('data/stores.json')]).then(([products, stores]) => {
    fabricDb.list = Array.isArray(products) ? products : (products.items || []);
    for (const st of Array.isArray(stores) ? stores : []) fabricDb.stores[st.id] = st;
  });

  const loadAgent = () => fabricDbReady.then(() => window.BannerAgent.load({
    sources: CONFIG.bannerSources || [CONFIG.bannerBase],
    fabricsUrls: CONFIG.fabricsUrls,
    timeoutMs: CONFIG.bannerTimeoutMs,
  }));

  // 배너가 화면 아래 끝까지 차도록: 배너 위(머리글) 높이를 CSS 에 알려 준다
  const setHeadHeight = () => document.documentElement.style.setProperty('--head-h', `${Math.round(hero.getBoundingClientRect().top + window.scrollY)}px`);
  setHeadHeight();
  window.addEventListener('resize', setHeadHeight);
  // 방문자 수 (관리자 페이지): 아무 뜻 없는 번호만 한 번 보낸다. 개인 정보는 보내지 않음. 내 컴퓨터 미리보기에서는 안 보냄
  if (!/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) {
    try {
      if (CONFIG.frameSlot) throw new Error('관리자 비교 화면은 방문자로 세지 않음');
      let vid = localStorage.getItem('kj-vid');
      if (!vid) { vid = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join(''); localStorage.setItem('kj-vid', vid); }
      fetch('/api/hit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ vid }), keepalive: true }).catch(() => {});
    } catch { /* 저장소를 못 쓰는 브라우저면 넘어감 */ }
  }
  // 배너 사진이 아래 '빠른 검색' 칸 뒤까지 이어지도록: 그 칸 높이를 CSS 에 알려 준다 (2026-12-14 사용자 요청)
  const quick = document.getElementById('quick-search');
  if (quick && 'ResizeObserver' in window) {
    new ResizeObserver(() => document.documentElement.style.setProperty('--qs-h', `${Math.round(quick.offsetHeight)}px`)).observe(quick);
  }

  let heroShown = false;
  const fallbackTimer = setTimeout(() => { // 배너 에이전트가 늦으면 기본 슬라이드부터
    if (!heroShown) { heroShown = true; setSlides(siteSlides(), 'site'); }
  }, 1500);
  loadAgent()
    .then((agent) => {
      clearTimeout(fallbackTimer);
      if (agent) { heroShown = true; useAgent(agent); return; }
      if (!heroShown) { heroShown = true; setSlides(siteSlides(), 'site'); }
    })
    .catch((err) => {
      console.warn('[큰장이음] 배너 에이전트를 읽지 못해 기본 슬라이드를 보여 줘요.', err);
      clearTimeout(fallbackTimer);
      if (!heroShown) { heroShown = true; setSlides(siteSlides(), 'site'); }
    });

  // 페이지를 열어 둔 동안에도 새 배너가 올라오면 바꾼다 (마우스를 올려 둔 동안은 다음 확인 때로 미룸)
  async function checkForNewBanners() {
    if (document.hidden || hold.hover || hold.focus) return;
    const agent = await loadAgent().catch(() => null);
    if (!agent) return;
    const version = `${agent.source}|${agent.week}|${agent.updatedAt}`;
    if (version !== agentVersion) { useAgent(agent); render(); }
  }
  if (CONFIG.bannerRefreshMs > 0) {
    setInterval(checkForNewBanners, CONFIG.bannerRefreshMs);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && agentVersion) checkForNewBanners(); });
  }

  /* ── 찜 · 장바구니 · 문의 ─────────────────────────────── */
  const cartCount = $('#cart-count');
  const cartBtn = $('#cart-btn');
  function updateCart() {
    // 로그인한 손님은 서버 장바구니에 담긴 상품 수, 그 밖에는 이 화면에서 누른 횟수
    const total = account ? Object.keys(account.cart).length : [...cart.values()].reduce((a, b) => a + b, 0);
    cartCount.hidden = total === 0;
    cartCount.textContent = total;
    cartBtn.setAttribute('aria-label', `장바구니, 담은 원단 ${total}개`);
  }
  grid.addEventListener('click', (e) => {
    const like = e.target.closest('[data-like]');
    if (like) {
      const id = like.dataset.like;
      if (byId[id].source === 'db') { likeDb(id, like); return; }
      liked.has(id) ? liked.delete(id) : liked.add(id);
      like.setAttribute('aria-pressed', String(liked.has(id)));
      toast(liked.has(id) ? `${byId[id].name}을(를) 찜했어요.` : '찜을 풀었어요.');
      return;
    }
    const add = e.target.closest('[data-add]');
    if (add) {
      const id = add.dataset.add;
      if (byId[id].source === 'db') { addDb(id, add); return; }
      cart.set(id, (cart.get(id) || 0) + 1);
      updateCart();
      toast(`${byId[id].name} ${byId[id].unit}을(를) 장바구니에 담았어요.`);
      return;
    }
    const ask = e.target.closest('[data-ask]');
    if (ask) {
      const f = byId[ask.dataset.ask];
      toast(`${f.shop}에 ‘${f.name}’ 가격·재고 문의는 주문카드 기능에서 만들어요.`);
    }
  });
  cartBtn.addEventListener('click', () => {
    if (!cart.size) { toast('장바구니가 비어 있어요. 원단 사진 위의 ‘장바구니 담기’를 눌러 보세요.'); return; }
    const lines = [...cart].map(([id, n]) => `${byId[id].name} ×${n}`);
    const sum = [...cart].reduce((s, [id, n]) => s + byId[id].price * n, 0);
    toast(`${lines.join(', ')} · 합계 ${won(sum)}원`);
  });

  moreBtn.addEventListener('click', () => { state.expanded = !state.expanded; render(); });

  /* ── DB 원단: 목록은 Supabase 에서 읽고, 찜·장바구니는 서버에 저장한다 (js/kj-fabrics.js) ─────────────────────────────── */
  const DB = window.KJFabrics;
  const canShop = () => {
    if (!account) { toast('로그인하면 찜하고 장바구니에 담을 수 있어요. 위쪽 ‘로그인’을 눌러 주세요.'); return false; }
    if (account.role !== 'customer') { toast('찜과 장바구니는 손님 계정으로 이용해 주세요.'); return false; }
    return true;
  };
  async function likeDb(id, btn) {
    if (!canShop() || btn.disabled) return;
    const on = !liked.has(id);
    btn.disabled = true;
    try {
      const r = await DB.setLike(window.KJ, id, on);
      liked.clear();
      for (const x of r.productIds || []) liked.add(x);
      toast(on ? `${byId[id].name}을(를) 찜했어요.` : '찜을 풀었어요.');
    } catch (err) {
      toast(err.message || '찜을 저장하지 못했어요.');
    }
    btn.disabled = false;
    btn.setAttribute('aria-pressed', String(liked.has(id)));
  }
  async function addDb(id, btn) {
    if (!canShop() || btn.disabled) return;
    const f = byId[id];
    btn.disabled = true;
    try {
      account.cart = DB.cartMap(await DB.setCart(window.KJ, id, DB.nextQty(f, account.cart[id] || 0)));
      updateCart();
      toast(`${f.name} ${account.cart[id]}마를 장바구니에 담았어요.`);
    } catch (err) {
      toast(err.message || '장바구니에 담지 못했어요.');
    }
    btn.disabled = false;
  }
  function useDbFabrics(cards) {
    for (const c of cards) byId[c.id] = c;
    dbIds = cards.map((c) => c.id);
    // 종류 칩의 숫자를 시연용 숫자에서 실제 개수로 바꾼다
    for (const chip of $$('.chip', chipsEl)) {
      const cat = chip.dataset.cat;
      const n = cat === 'all' ? cards.length : cards.filter((c) => c.categories.includes(cat)).length;
      $('.chip-count', chip).textContent = won(n);
    }
    render();
  }
  if (DB && window.KJ) {
    DB.load(window.KJ)
      .then((cards) => {
        if (!cards) { console.info('[큰장이음] DB 원단을 읽지 못해 시연용 원단을 보여 줘요.'); return; }
        useDbFabrics(cards);
        console.info(`[큰장이음] DB 원단 ${cards.length}개를 읽었어요.`);
      })
      .catch((err) => console.warn('[큰장이음] DB 원단을 읽지 못해 시연용 원단을 보여 줘요.', err));
    DB.account(window.KJ)
      .then((a) => {
        if (!a) return;
        account = a;
        for (const id of a.liked) liked.add(id);
        updateCart();
        render();
      })
      .catch((err) => console.warn('[큰장이음] 찜·장바구니를 읽지 못했어요.', err));
  }

  render();
})();
