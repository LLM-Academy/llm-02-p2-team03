/* 큰장이음 메인 화면 동작: 첫 화면 배너(배너 에이전트 연결), 원단 필터·정렬·검색, 찜·장바구니 */
(() => {
  'use strict';

  const CONFIG = window.KEUNJANG_CONFIG || {};
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const won = (n) => n.toLocaleString('ko-KR');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const NOW = window.KJMenu.now; // 지금 페이지 (종류·가게·검색·상점·작품), 첫 화면이면 page 가 빈 글자
  const PAGE = NOW.page ? 24 : 4; // 시안처럼 처음에는 한 줄(4개)만 보여 준다
  const STEP = 24; // '원단 더 보기'를 누를 때마다 더 보여 줄 개수

  /* ── 알림 ─────────────────────────────── */
  // 원단·작품 창(showModal)은 화면 맨 위 층이라 보통 요소는 그 뒤에 가린다. 알림도 맨 위 층(popover)에 올려 창 앞에 보이게 (2026-12-15 점검)
  const toastEl = $('#toast');
  const canRaise = typeof toastEl.showPopover === 'function';
  if (canRaise) toastEl.setAttribute('popover', 'manual');
  let toastTimer;
  function toast(message) {
    toastEl.textContent = message;
    if (canRaise) {
      if (toastEl.matches(':popover-open')) toastEl.hidePopover(); // 나중에 열린 창보다 앞으로 오게 다시 올린다
      toastEl.showPopover();
    }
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
  let reasons = {}; // 지금 보고 있는 배너의 원단별 추천 이유

  const state = {
    category: 'all',
    query: '',
    ids: null,          // 배너 더보기·기획전처럼 정해진 원단만 볼 때
    idsLabel: '',
    byShop: false,      // 배너 '더보기' 목록은 가게별로 묶어 보여 준다 (2026-12-13 밤)
    basis: null,        // 트렌드 배너 '더보기'일 때 트렌드 근거 (2026-12-14)
    sort: 'popular',
    thickness: new Set(),
    width: new Set(),
    price: new Set(),
    stretch: new Set(),
    fiber: new Set(),   // 소재 (원단 자료의 fibers)
    pattern: new Set(), // 무늬 묶음 (patternGroups)
    use: new Set(),     // 용도 묶음 (useGroups)
    type: '',           // 종류 안의 작은 종류 (펼침 메뉴, kj-menu.js TYPES)
    open: false,        // 첫 화면에서 원단 목록을 한 번이라도 열었는지
    store: '',          // 가게 하나만 볼 때 그 가게 id
    limit: PAGE,        // 지금 몇 개까지 보여 주는지
    adIds: new Set(),   // 배너 광고 가게의 원단 (더보기 맨 앞, '광고' 표시, 2026-12-15)
    adStore: '',
  };
  const SPEC_KEYS = ['thickness', 'width', 'price', 'stretch', 'fiber', 'pattern', 'use'];

  /* ── 광고 가게 (2026-12-15 사용자 결정) ─────────────────────────────
     관리자 화면에서 넣은 '오늘 광고 중인 가게'를 서버(/api/ads)에서 열 때마다 읽는다 → 넣으면 바로, 끝나면 바로 빠짐.
     어느 배너에 보일지는 js/kj-ads.js (3일마다 다른 배너, 맞는 원단이 없으면 다른 배너, 그래도 없으면 가게 칸 맨 앞) */
  let adsNow = { ads: [] };
  let adsFront = []; // 배너에 맞는 원단이 없어 '가게 둘러보기' 맨 앞에 둘 광고 가게
  const adsReady = window.KJAds ? window.KJAds.load() : Promise.resolve({ ads: [] });
  const AD_TITLE = '돈을 받고 보여 드리는 가게예요. 견적 도우미 추천에는 광고가 들어가지 않아요';
  const shortStore = (name) => String(name || '').replace(/\s*\(가상\)\s*$/, '');
  const liked = new Set();
  const cart = new Map(); // 원단 목록을 못 읽었을 때의 예전 시연 원단만 (브라우저 안)

  /* ── 원단 500개 (data/catalog.json, 2026-12-15 부터 데이터베이스 기준) ─────────
     데이터베이스(products 표)에 있는 원단·가게를 그대로 써서, 첫 화면 담기·찜이 같은 번호로 서버에 저장된다.
     이름·가격·폭·최소 주문은 데이터베이스 값, 색·무늬·용도와 사진은 SWATCHON 공개 자료. 만드는 법은 tools/build-catalog.py --db */
  let catalog = { categories: CATEGORIES, stores: [], facets: {}, palette: {} };
  let catalogState = 'loading'; // loading | ready | failed (failed 면 예전 시연 원단 9개)
  let catalogIds = [];
  let CATS = CATEGORIES;
  const storeById = {};
  const hexOf = (name) => (catalog.palette || {})[name] || '#d9d4cc';
  function catalogCard(f) {
    const st = storeById[f.storeId] || {};
    return {
      ...f, source: 'catalog', unit: '1마', badge: f.isNew ? 'new' : null, colorCount: f.colors.length,
      shop: `${st.name || ''} · ${(st.place || '').replace('서문시장 ', '')}`,
      spec: `폭 ${f.widthCm}cm · ${f.blend}`,
    };
  }
  const catalogReady = fetch('data/catalog.json', { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : null)).catch(() => null);
  // 근거(basis) 없이 올라간 회차 배너에 다시 맞춰 둔 근거 (에이전트 scripts/backfill_basis.mjs, 2026-12-14 사용자 "근거 채워넣어")
  let basisFill = null;
  let agentMeta = null; // 지금 보여 주는 에이전트 배너의 회차·만든 시각 (같은 배너에만 basisFill 을 쓴다)
  const basisFillReady = fetch('data/banner-basis.json', { cache: 'no-cache' })
    .then((r) => (r.ok ? r.json() : null)).catch(() => null);

  const grid = $('#product-grid');
  const moreBtn = $('#more-btn');
  let lastCount = 0; // 지금 조건에 맞는 원단 수 (더 보기 단추가 씀)
  const note = $('#result-note');
  const basisBox = $('#more-basis');
  const whyBox = $('#banner-why'); // 배너 바로 아래 '이렇게 골랐어요' 칸

  // 손님이 적은 말을 원단을 찾을 수 있는 말로 (잘못 적은 말 고치기·다 맞는 원단이 없을 때, kj-search.js understand)
  let heard = { of: '', size: 0, query: '', fixed: [], dropped: [] };
  function heardAs() {
    if (heard.of !== state.query || heard.size !== catalogIds.length) {
      heard = { of: state.query, size: catalogIds.length, ...window.KJSearch.understand(state.query, catalogIds.map((id) => byId[id]).filter(Boolean)) };
    }
    return heard;
  }
  function matches(f) {
    if (state.category !== 'all' && !window.KJMenu.matches(f, state.category, state.type)) return false;
    if (state.store && f.storeId !== state.store) return false;
    if (state.query && !window.KJSearch.matches(f, heardAs().query)) return false; // '검정·흰색' 같은 평소 말도 (kj-search.js)
    if (state.thickness.size && !state.thickness.has(f.thickness)) return false;
    if (state.width.size) {
      const ok = (state.width.has('narrow') && f.widthCm != null && f.widthCm < 140)
        || (state.width.has('wide') && f.widthCm != null && f.widthCm >= 140);
      if (!ok) return false;
    }
    if (state.price.size && ![...state.price].some((k) => window.KJSearch.priceIn(f.price, k))) return false;
    if (state.stretch.size === 1 && !!f.stretch !== state.stretch.has('yes')) return false;
    const any = (set, vals) => !set.size || (vals || []).some((v) => set.has(v));
    if (!any(state.fiber, f.fibers) || !any(state.pattern, f.patternGroups) || !any(state.use, f.useGroups)) return false;
    return true;
  }

  // 가격이 없는 원단(배너 에이전트 원단)은 뒤로. 추천순 = 가게를 번갈아 가며 (원단 자료의 rank)
  const byRank = (a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9);
  const SORTS = {
    popular: (a, b) => Number(Boolean(a.soldOut)) - Number(Boolean(b.soldOut)) || byRank(a, b) || (b.orders ?? -1) - (a.orders ?? -1), // 품절은 맨 뒤로
    new: (a, b) => (b.isNew === true) - (a.isNew === true) || (b.addedAt || '').localeCompare(a.addedAt || '') || byRank(a, b),
    low: (a, b) => (a.price ?? Infinity) - (b.price ?? Infinity),
    high: (a, b) => (b.price ?? -1) - (a.price ?? -1),
    colors: (a, b) => (b.colorCount ?? 0) - (a.colorCount ?? 0) || byRank(a, b),
    light: (a, b) => (a.gsm ?? Infinity) - (b.gsm ?? Infinity),
    heavy: (a, b) => (b.gsm ?? -1) - (a.gsm ?? -1),
  };

  function currentList() {
    if (state.ids) {
      // 추천 순서를 지키고, 정렬을 바꿨을 때만 다시 줄 세운다
      const list = state.ids.map((id) => byId[id]).filter(Boolean).filter(matches);
      if (state.sort === 'popular') return list;
      const ad = list.filter((f) => state.adIds.has(f.id)); // 정렬을 바꿔도 광고 원단은 맨 앞에 남고 나머지만 다시 줄 세움
      return [...ad, ...list.filter((f) => !state.adIds.has(f.id)).sort(SORTS[state.sort])];
    }
    // 원단 실제데이터 500개. 못 읽었을 때만 예전 시연 원단(검색은 배너 에이전트의 시연 원단까지)
    const base = catalogState === 'ready' ? catalogIds : catalogState === 'failed' ? FABRICS.map((f) => f.id) : [];
    const pool = (state.query && catalogState !== 'ready' ? [...base, ...agentIds] : base).map((id) => byId[id]).filter(Boolean);
    const found = pool.filter(matches).sort(SORTS[state.sort]);
    return state.query && state.sort === 'popular' ? window.KJSearch.nameFirst(found, heardAs().query) : found; // 추천순일 때만: 가격순 등은 고른 순서 그대로
  }

  function mediaHTML(f, size = 720) {
    return f.image
      ? `<img src="${esc(f.image)}" alt="${esc(f.alt)}" loading="lazy" width="${size}" height="${size}">`
      : `<div class="swatch-art" role="img" aria-label="${esc(f.alt)}" style="background:${esc(f.tone || f.swatch)}"></div>`;
  }

  // 같은 색 이름은 하나로 모아 [이름, 개수]. 자료의 색 이름이 같으면 화면 색도 똑같아서, 같은 점이 여러 번 나와 잘못된 것처럼 보였다 (2026-12-15)
  function colorGroups(f) {
    const m = new Map();
    for (const c of f.colors || []) m.set(c, (m.get(c) || 0) + 1);
    return [...m];
  }
  // 카드의 색 점: 앞쪽 색 6개(같은 색은 한 번) + 나머지 개수
  function colorDotsHTML(f) {
    if (!f.colors || !f.colors.length) return '';
    const uniq = [...new Set(f.colors.map(hexOf))];
    const dots = uniq.slice(0, 6).map((hx) => `<span class="dot" style="background:${esc(hx)}"></span>`).join('');
    return `<p class="product-colors" aria-label="색 ${f.colors.length}가지">${dots}<span class="dot-more">${f.colors.length}색</span></p>`;
  }

  // 배너 맨 앞 원단(동그라미 1번)이 사진과 어떤 사이인지 (2026-12-15)
  const PHOTO_KINDS = {
    drawn: { tag: '사진 속 원단', title: 'AI가 이 원단 사진을 보고 배너 사진을 그렸어요. 색이 조금 다르거나 무늬 크기가 실제와 다를 수 있어요', why: '이 배너 사진을 만든 원단' }, // 누빔·체크는 실제보다 크게 그려지기도 한다
    real: { tag: '사진 속 원단', title: '배너에 보이는 사진이 이 원단의 실제 사진이에요', why: '이 배너 사진에 나온 원단' },
    like: { tag: '사진과 비슷한 원단', title: '이 배너 사진은 AI가 상상해서 그린 거라 똑같은 원단은 없어요. 원단 500가지 중 사진과 가장 비슷한 원단이에요', why: '배너 사진과 가장 비슷한 원단' },
    // 상상해서 그린 사진의 배너에 광고가 붙으면: 비슷한 원단 대신 광고 가게 원단 (kj-ads.js lead)
    ad: { tag: '광고 가게 원단', title: '이 배너 사진은 AI가 상상해서 그린 거라 똑같은 원단은 없어요. 광고 가게 원단 중 이 배너 조건에 맞는 원단을 보여 드려요', why: '광고 가게 원단' },
  };
  const photoKind = (k) => PHOTO_KINDS[k] || PHOTO_KINDS.drawn;

  function cardHTML(f) {
    const badge = f.badge ? BADGES[f.badge] : null;
    const isCat = f.source === 'catalog';
    const reason = state.ids && reasons[f.id];
    const isAd = Boolean(state.ids && state.adIds.has(f.id));
    const isPhoto = Boolean(state.ids && state.basis && state.basis.photo === f.id); // 배너 사진을 만든 실제 원단
    const price = f.price != null
      ? `<span class="product-price">${won(f.price)}원<small>/ ${esc(f.unit)}</small></span>`
      : '<span class="product-price is-ask">가격 문의</span>';
    const side = isCat
      ? `<span class="product-orders">${esc([f.thickness, f.gsm && `${f.gsm}g/㎡`].filter(Boolean).join(' · '))}</span>`
      : f.orders != null
        ? `<span class="product-orders">주문 ${won(f.orders)}</span>`
        : `<span class="product-orders">${esc((f.uses || []).slice(0, 2).join('·'))}</span>`;
    const action = f.soldOut
      ? '<button class="quick-add" type="button" disabled>품절</button>'
      : isCat
        ? `<button class="quick-add" type="button" data-open="${esc(f.id)}">수량 고르고 담기</button>`
        : f.price != null
        ? `<button class="quick-add" type="button" data-add="${esc(f.id)}">장바구니 담기</button>`
        : `<button class="quick-add" type="button" data-ask="${esc(f.id)}">상인에게 문의하기</button>`;
    return `
      <li>
        <article class="product-card${f.source === 'agent' ? ' is-agent' : ''}${isAd ? ' is-ad' : ''}" id="card-${esc(f.id)}" data-id="${esc(f.id)}">
          <div class="product-media">
            ${mediaHTML(f)}
            ${isPhoto ? `<span class="badge photo-tag" title="${photoKind(state.basis.photoKind).title}">${photoKind(state.basis.photoKind).tag}</span>` : badge ? `<span class="badge ${badge.tone}">${badge.label}</span>` : ''}
            <button class="like-btn" type="button" data-like="${esc(f.id)}" aria-pressed="${liked.has(f.id)}" aria-label="${esc(f.name)} 찜하기">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z"/></svg>
            </button>
            ${action}
          </div>
          <div class="product-body">
            <p class="product-shop">${esc(f.shop)}${isAd ? ` <span class="ad-tag" title="${AD_TITLE}">광고</span>` : ''}</p>
            <h3 class="product-name">${isCat ? `<button class="product-open" type="button" data-open="${esc(f.id)}">${esc(f.name)}</button>` : esc(f.name)}</h3>
            ${f.spec ? `<p class="product-spec">${esc(f.spec)}</p>` : ''}
            ${isCat ? colorDotsHTML(f) : ''}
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
    const typed = state.type ? window.KJMenu.typeLabel(state.category, state.type) : '';
    const page = !NOW.page ? '' : typed ? `${typed} 원단` : state.category !== 'all' ? `${catLabel()} 원단` : state.store ? `${(storeById[state.store] || {}).name || '가게'} 원단` : state.query ? `‘${state.query}’ 찾은 원단` : '';
    listTitle.textContent = m ? `‘${m[1]}’ 배너와 어울리는 원단` : page || listTitleDefault;
    if (NOW.page === 'fabrics') document.title = `${listTitle.textContent} · 큰장이음`;
  }

  /**
   * 배너 '더보기': 가게별로 묶는다. 가게 순서는 가장 잘 맞는 원단이 먼저 나온 가게부터(에이전트가 회차마다 가게 순서를 돌림),
   * 가게 안에서는 잘 맞는 순서 그대로.
   */
  function shopGroupsHTML(list) {
    const ad = list.filter((f) => state.adIds.has(f.id));
    const adHTML = ad.length ? `
      <li class="shop-group is-ad"><img class="ad-kwon" src="images/kwon/kwon-face.webp" alt="" width="40" height="40"><h3 class="shop-group-name">${esc(ad[0].shop || state.adStore)}</h3><span class="ad-tag" title="${AD_TITLE}">광고</span><span class="shop-group-count">${ad.length}개 · 이 배너 조건에 맞는 원단</span></li>
      ${ad.map(cardHTML).join('')}` : '';
    const groups = new Map();
    for (const f of list) {
      if (state.adIds.has(f.id)) continue;
      const k = f.shop || '가게 정보 없음';
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(f);
    }
    return adHTML + [...groups].map(([shop, fs]) => `
      <li class="shop-group"><h3 class="shop-group-name">${esc(shop)}</h3><span class="shop-group-count">${fs.length}개</span></li>
      ${fs.map(cardHTML).join('')}`).join('');
  }

  function render() {
    syncListTitle();
    const list = currentList();
    const shown = list.slice(0, state.limit);
    lastCount = list.length;

    grid.innerHTML = catalogState === 'loading' && !state.ids
      ? '<li class="sk-note" role="status">원단 500가지를 불러오는 중이에요</li>' + '<li class="sk" aria-hidden="true"><span></span><i></i><i></i></li>'.repeat(8) // 빈 화면 대신 자리부터 (2026-12-16 평가)
      : list.length
      ? (state.ids && state.byShop && state.sort === 'popular' ? shopGroupsHTML(shown) : shown.map(cardHTML).join(''))
      : `<li class="empty"><img class="empty-kwon" src="images/kwon/kwon-sorry.webp" alt="" width="377" height="480"><strong>조건에 맞는 원단이 아직 없어요</strong>다른 종류를 고르거나 필터를 풀어 보세요.${state.query ? `<span class="empty-try">이런 말로 찾아보세요 ${['면 거즈', '체크', '데님', '아기 옷', '커튼', '만원대'].map((w) => `<a href="/?q=${encodeURIComponent(w)}">${w}</a>`).join('')}</span>` : '<br><br>'}<button class="btn btn-line btn-sm" type="button" data-reset>전체 원단 보기</button></li>`;

    const rest = list.length - shown.length;
    moreBtn.hidden = list.length <= PAGE;
    moreBtn.textContent = rest > 0 ? `원단 더 보기 (${Math.min(STEP, rest)}개 · 남은 원단 ${won(rest)}개)` : `처음 ${PAGE}개만 보기`;

    // 고른 조건 꼬리표: 하나씩 × 로 빼거나 모두 지우기
    const tags = [];
    if (state.idsLabel) tags.push(['ids', '', state.idsLabel]);
    if (state.store) tags.push(['store', '', `${(storeById[state.store] || {}).name || ''} 가게`]);
    if (state.category !== 'all') tags.push(['cat', '', catLabel()]);
    if (state.type) tags.push(['type', '', window.KJMenu.typeLabel(state.category, state.type)]);
    if (state.query) tags.push(['query', '', `‘${state.query}’ 검색`]);
    SPEC_KEYS.forEach((k) => state[k].forEach((v) => tags.push([k, v, tagText(k, v)])));
    // 첫 화면은 부를 때만. 한 번 열면 조건을 다 지워도 전체 원단을 보여 준다 (2026-12-16: 가게를 고르고 지우면 목록이 사라져 이전 화면으로 돌아간 것 같았음)
    if (tags.length) state.open = true;
    $('#fabrics').hidden = !NOW.page && !state.open;
    note.hidden = tags.length === 0;
    note.innerHTML = tags.length
      ? `<span class="rn-count">조건에 맞는 원단 <strong>${won(list.length)}개</strong></span>`
        + tags.map(([k, v, t]) => `<button class="rn-tag" type="button" data-untag="${esc(k)}" data-value="${esc(v)}" aria-label="${esc(t)} 조건 빼기">${esc(t)}${X_ICON}</button>`).join('')
        + '<button class="rn-reset" type="button" data-reset>모두 지우기</button>'
        + (state.query && heardAs().fixed.length ? `<p class="rn-guide">${heard.fixed.map(([a, b]) => `‘${esc(a)}’ 대신 <b>‘${esc(b)}’</b>`).join(', ')}(으)로 찾았어요.</p>` : '')
        + (state.query && heardAs().dropped.length ? `<p class="rn-guide">‘${esc(state.query)}’에 모두 맞는 원단은 없어서, ${heard.dropped.map((w) => `‘${esc(w)}’`).join('·')}을(를) 빼고 찾았어요.</p>` : '')
        + window.KJSearch.guideOf(heardAs().query).map((g) => `<p class="rn-guide">원단 자료에 ‘${esc(g.word)}’ 용도가 따로 적혀 있지 않아서, ${esc(g.word + g.about)}에 많이 쓰는 종류(${g.kinds.map(esc).join('·')})를 모았어요. 살 때 가게에 한 번 더 물어보세요.</p>`).join('')
      : '';
    // 견적 창에 지금 보는 목록을 알려 줘요. 추천에는 광고를 넣지 않기로 해서 광고 원단은 빼요 (2026-12-17 사용자)
    if (window.KJDock && window.KJDock.see) window.KJDock.see(tags.length ? { label: tags.map((t) => t[2]).join(' · '), ids: list.filter((f) => !f.soldOut && !state.adIds.has(f.id)).map((f) => f.id) } : null);
    syncFilterBar();
    renderTypeChips();
    // 트렌드 배너 '더보기': 맨 위에 트렌드 근거
    basisBox.hidden = !state.basis;
    basisBox.innerHTML = state.basis ? basisHTML(state.basis) : '';
    syncWhy();
  }

  /* ── 원단 고르기 조건: 한 줄 단추 + 누르면 펼침 (2026-12-14 사용자 요청: 가안) ─────────────────────────────── */
  // 단추 하나 = 묶음 하나. 누르면 그 묶음의 선택지만 아래에 펼치고, 고른 것은 목록 위 꼬리표로 모인다.
  const FILTER_GROUPS = [
    { id: 'kind', label: '종류' },
    { id: 'fiber', label: '소재', keys: ['fiber'] },
    { id: 'use', label: '용도', keys: ['use'] },
    { id: 'pattern', label: '무늬', keys: ['pattern'] },
    { id: 'price', label: '가격', keys: ['price'] },
    { id: 'body', label: '두께·폭·스판', keys: ['thickness', 'width', 'stretch'] },
  ];
  const FIXED_OPTIONS = {
    thickness: [['얇음', '얇음'], ['보통', '보통'], ['두꺼움', '두꺼움']],
    width: [['narrow', '폭 140cm 미만'], ['wide', '대폭 140cm 이상']],
    price: window.KJSearch.PRICES.map((r) => [r.key, r.label]),
    stretch: [['yes', '스판 있음'], ['no', '스판 없음']],
  };
  const KEY_TITLE = { thickness: '두께', width: '원단 폭', stretch: '신축성', price: '가격 (1마)', fiber: '소재', pattern: '무늬', use: '용도' };
  const FACET_OF = { fiber: 'fibers', pattern: 'patternGroups', use: 'useGroups' };
  const X_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  const fbBar = $('#filter-bar');
  const fbRow = $('#fb-row');
  const fbPanel = $('#fb-panel');
  let openGroup = '';

  function optionsOf(key) {
    if (FIXED_OPTIONS[key]) return FIXED_OPTIONS[key].map(([value, label]) => ({ value, label }));
    return (catalog.facets[FACET_OF[key]] || []).map((o) => ({ value: o.value, label: o.value, count: o.count }));
  }
  function tagText(key, value) {
    const o = optionsOf(key).find((x) => x.value === value);
    const label = o ? o.label : value;
    return key === 'thickness' ? `두께 ${label}` : label;
  }
  function catLabel() { return (CATS.find((c) => c.id === state.category) || {}).label || ''; }
  const groupOf = (id) => FILTER_GROUPS.find((g) => g.id === id);
  function groupCount(g) {
    return g.keys ? g.keys.reduce((n, k) => n + state[k].size, 0) : Number(state.category !== 'all');
  }

  function renderFilterBar() {
    fbRow.innerHTML = FILTER_GROUPS.map((g) => `
      <button class="fb-btn" type="button" data-group="${g.id}" aria-expanded="false" aria-controls="fb-panel">
        <span>${esc(g.label)}</span><span class="fb-count"></span>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>
      </button>`).join('');
    syncFilterBar();
  }
  function panelHTML(g) {
    const head = `<div class="fb-panel-head"><strong>${esc(g.label)}</strong><span>${g.keys ? '여러 개 고를 수 있어요' : '하나만 고를 수 있어요'}</span>`
      + `<button class="fb-close" type="button" aria-label="닫기">${X_ICON}</button></div>`;
    if (!g.keys) {
      return head + `<div class="fb-opts">${CATS.map((c) => `
        <button class="fb-opt" type="button" data-cat="${esc(c.id)}" aria-pressed="false">${esc(c.label)}<span class="fb-n">${won(c.count)}</span></button>`).join('')}</div>`;
    }
    const many = g.keys.length > 1;
    return head + g.keys.map((k) => `
      ${many ? `<p class="fb-sub">${KEY_TITLE[k]}</p>` : ''}
      <div class="fb-opts">${optionsOf(k).map((o) => `
        <button class="fb-opt" type="button" data-key="${k}" data-value="${esc(o.value)}" aria-pressed="false">${esc(o.label)}${o.count != null ? `<span class="fb-n">${won(o.count)}</span>` : ''}</button>`).join('')}</div>`).join('')
      + `<div class="fb-panel-foot" hidden><button class="fb-clear" type="button" data-clear-group="${g.id}">이 조건 지우기</button></div>`;
  }
  // 단추의 숫자·눌림, 펼친 칸의 눌림을 지금 조건에 맞춘다 (render 때마다)
  function syncFilterBar() {
    $$('.fb-btn', fbRow).forEach((b) => {
      const g = groupOf(b.dataset.group);
      const n = groupCount(g);
      b.classList.toggle('is-on', n > 0);
      $('.fb-count', b).textContent = !n ? '' : g.keys ? ` ${n}` : ` · ${catLabel()}`;
      b.setAttribute('aria-expanded', String(openGroup === g.id));
    });
    $$('.fb-opt[data-key]', fbPanel).forEach((o) => o.setAttribute('aria-pressed', String(state[o.dataset.key].has(o.dataset.value))));
    $$('.fb-opt[data-cat]', fbPanel).forEach((o) => o.setAttribute('aria-pressed', String(o.dataset.cat === state.category)));
    const foot = $('.fb-panel-foot', fbPanel);
    if (foot && openGroup) foot.hidden = !groupCount(groupOf(openGroup));
  }
  function placePanel() {
    const btn = $(`.fb-btn[data-group="${openGroup}"]`, fbRow);
    if (!btn || matchMedia('(max-width: 760px)').matches) { fbPanel.style.left = ''; return; }
    const left = btn.getBoundingClientRect().left - fbBar.getBoundingClientRect().left;
    fbPanel.style.left = `${Math.max(0, Math.min(left, fbBar.clientWidth - fbPanel.offsetWidth))}px`;
  }
  function openFilter(id) {
    if (openGroup === id) { closeFilter(); return; }
    const g = groupOf(id);
    openGroup = id;
    fbPanel.innerHTML = panelHTML(g);
    fbPanel.setAttribute('aria-label', `${g.label} 고르기`);
    fbPanel.hidden = false;
    placePanel();
    syncFilterBar();
  }
  function closeFilter(focusBtn = false) {
    if (!openGroup) return;
    const id = openGroup;
    openGroup = '';
    fbPanel.hidden = true;
    fbPanel.innerHTML = '';
    syncFilterBar();
    if (focusBtn) $(`.fb-btn[data-group="${id}"]`, fbRow).focus();
  }
  renderFilterBar();

  fbRow.addEventListener('click', (e) => {
    const b = e.target.closest('.fb-btn');
    if (b) openFilter(b.dataset.group);
  });
  fbPanel.addEventListener('click', (e) => {
    if (e.target.closest('.fb-close')) { closeFilter(true); return; }
    const clear = e.target.closest('[data-clear-group]');
    if (clear) {
      groupOf(clear.dataset.clearGroup).keys.forEach((k) => state[k].clear());
      state.limit = STEP;
      render();
      $('.fb-opt', fbPanel).focus();
      return;
    }
    const cat = e.target.closest('.fb-opt[data-cat]');
    if (cat) {
      clearIds();
      state.limit = PAGE;
      setCategory(cat.dataset.cat);
      closeFilter(true); // 종류는 하나만 고르니 고르면 닫는다
      return;
    }
    const opt = e.target.closest('.fb-opt[data-key]');
    if (opt) {
      const set = state[opt.dataset.key];
      set.has(opt.dataset.value) ? set.delete(opt.dataset.value) : set.add(opt.dataset.value);
      state.limit = STEP;
      render();
    }
  });
  // 바깥을 누르거나 Esc 를 누르면 닫는다
  document.addEventListener('click', (e) => {
    if (openGroup && !e.target.closest('#filter-bar')) closeFilter();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && openGroup) closeFilter(true);
  });
  window.addEventListener('resize', () => { if (openGroup) placePanel(); });

  // 꼬리표 × : 그 조건 하나만 뺀다
  note.addEventListener('click', (e) => {
    const t = e.target.closest('[data-untag]');
    if (!t) return;
    const k = t.dataset.untag;
    if (k === 'ids') clearIds();
    else if (k === 'store') { state.store = ''; storeSelect.value = ''; }
    else if (k === 'query') { state.query = ''; searchInput.value = ''; }
    else if (k === 'type') state.type = '';
    else if (k !== 'cat') state[k].delete(t.dataset.value);
    state.limit = STEP;
    if (k === 'cat') setCategory('all'); else render();
    ($('.rn-tag', note) || $('.fb-btn', fbRow)).focus();
  });

  function setCategory(cat, type = '') {
    state.category = cat;
    state.type = type;
    $$('.main-nav [data-cat]').forEach((a) => {
      const on = a.dataset.cat === cat;
      a.classList.toggle('is-current', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    render();
  }
  function clearIds() { state.ids = null; state.idsLabel = ''; state.byShop = false; state.basis = null; state.adIds = new Set(); state.adStore = ''; reasons = {}; }

  // 주 메뉴는 누르면 새 페이지로 간다 (2026-12-15 사용자 요청, js/kj-menu.js). 지금 페이지 표시만
  window.KJMenu.wire(mainNav, $('#mega'));
  $$('.main-nav > [data-page]').forEach((a) => {
    if (a.dataset.page !== NOW.page) return;
    a.classList.add('is-current'); a.setAttribute('aria-current', 'page');
  });
  if (NOW.page) $('.logo').setAttribute('href', '/');
  /** 종류 페이지: 제목 아래 작은 종류 단추 (휴대폰에서도 바로 고르게) */
  function renderTypeChips() {
    const box = $('#type-chips');
    const col = NOW.cat && state.category === NOW.cat && !state.ids ? window.KJMenu.columns(catalog).find((c) => c.id === NOW.cat) : null;
    box.hidden = !col;
    box.innerHTML = col ? [{ id: '', label: '전체', count: col.count }, ...col.types].map((t) => `<a href="${window.KJMenu.href(col.id, t.id)}"${t.id === state.type ? ' aria-current="page"' : ''}>${esc(t.label)} <span>${won(t.count)}</span></a>`).join('') : '';
    const on = $('[aria-current]', box);
    if (on) box.scrollLeft = on.offsetLeft - box.offsetLeft - 16; // 휴대폰: 고른 종류가 보이게
  }

  /* ── 정렬 ─────────────────────────────── */
  $('#sort').addEventListener('change', (e) => { state.sort = e.target.value; render(); });

  /* ── 가게: 목록 위 고르기 + '서문시장 상점' 칸 ─────────────────────────────── */
  const storeSelect = $('#store-select');
  function showStore(id) {
    clearIds();
    state.store = id; storeSelect.value = id;
    state.limit = id ? STEP : PAGE;
    setCategory('all');
  }
  storeSelect.addEventListener('change', () => showStore(storeSelect.value));
  // 가게 사진 (2026-12-15 사용자 요청): 사장님이 상인 센터에서 올린 사진, 없으면 기본 가게 그림 (tools/draw-store-photos.py)
  let storePhotos = {};
  fetch('/api/ads?view=store-photos', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((d) => {
    if (!d || !d.photos || !Object.keys(d.photos).length) return;
    storePhotos = d.photos;
    if ($('#store-grid').querySelector(':scope > li:not(.sk)')) renderStores(); // 불러오는 중 자리(.sk)만 있으면 아직 그리지 않는다
  }).catch(() => {});
  // 가게 정보 (2026-12-15 사용자 요청): 사장님이 상인 센터 '가게 정보'에 적은 위치·영업시간·휴무일·연락처·판매 방식. 못 읽으면 카드는 원래 모습 그대로
  let storeInfo = {};
  const storeInfoRows = (i) => [['영업', i.hours], ['휴무', i.closed], ['문의', i.tel]].filter((r) => r[1]);
  $('#store-grid').addEventListener('error', (e) => { // 사진이 안 열리면 기본 그림
    const src = e.target.dataset && e.target.dataset.fallback;
    if (src) { delete e.target.dataset.fallback; e.target.src = src; }
  }, true);
  function renderStores() {
    storeSelect.innerHTML = '<option value="">전체 가게</option>'
      + catalog.stores.map((s) => `<option value="${esc(s.id)}">${esc(s.name)} (${s.count})</option>`).join('');
    storeSelect.value = state.store || ''; // 다시 그려도 고른 가게는 그대로
    const frontIds = adsFront.map((a) => a.storeId);
    const ordered = [...catalog.stores.filter((s) => frontIds.includes(s.id)), ...catalog.stores.filter((s) => !frontIds.includes(s.id))];
    $('#store-grid').innerHTML = ordered.map((s) => { const info = storeInfo[s.id] || {}, rows = storeInfoRows(info); return `
      <li>
        <article class="store-card${frontIds.includes(s.id) ? ' is-ad' : ''}">
          <div class="store-cover"><img src="${esc(storePhotos[s.id] || `images/stores/${s.id}.jpg`)}" data-fallback="images/stores/default.jpg" alt="${esc(s.name)} 가게 모습" loading="lazy" width="1200" height="750"></div>
          <div class="store-body">
            <p class="store-place">${esc(info.place || s.place)} <span class="store-virtual">가상 가게</span>${frontIds.includes(s.id) ? ` <span class="ad-tag" title="${AD_TITLE}">광고</span>` : ''}</p>
            <h3 class="store-name">${esc(s.name)}</h3>
            <p class="store-specialty">${esc(s.specialty)}</p>
            <p class="store-intro">${esc(s.intro)}</p>${rows.length ? `
            <dl class="store-info">${rows.map((r) => `<dt>${r[0]}</dt><dd>${esc(r[1])}</dd>`).join('')}</dl>` : ''}${info.ways && info.ways.length ? `
            <p class="store-ways">${info.ways.map((w) => `<span>${esc(w)}</span>`).join('')}</p>` : ''}
            <p class="store-meta">원단 <strong>${s.count}</strong>가지 · 1마 ${won(s.minPrice)}원부터</p>
            <button class="btn btn-line btn-sm" type="button" data-store="${esc(s.id)}">이 가게 원단 보기</button>
          </div>
        </article>
      </li>`; }).join('');
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-store]');
    if (!b) return;
    if (NOW.page === 'stores' || NOW.page === 'works') { location.href = `/?store=${encodeURIComponent(b.dataset.store)}`; return; } // 원단 목록이 없는 페이지
    if (dlg.open) dlg.close();
    state.query = ''; searchInput.value = '';
    showStore(b.dataset.store);
    goToFabrics();
  });

  /* ── 원단 자세히 보기 ─────────────────────────────── */
  const dlg = $('#fabric-dialog');
  const dlgInner = $('#fd-inner');
  let pick = null; // { id, color, qty }
  function specRows(f) {
    return [
      ['원단 번호', f.id],
      ['종류', f.kind],
      ['혼용률', f.blend],
      ['폭', `${f.widthCm}cm (${Math.round(f.widthCm / 2.54)}인치)`],
      ['무게·두께', [f.gsm && `${f.gsm}g/㎡`, `${f.thickness}${f.thicknessMm ? ` (${f.thicknessMm}mm)` : ''}`].filter(Boolean).join(' · ')],
      ['신축성', f.stretch == null ? '' : f.stretch ? '스판 있음' : '스판 없음'],
      ['무늬', f.patterns.join(', ')],
      f.finishes.length && ['가공', f.finishes.join(', ')],
      f.functions.length && ['기능', f.functions.join(', ')],
      f.features.length && ['특징', f.features.join(', ')],
      f.uses.length && ['추천 용도', f.uses.join(', ')],
      f.care.length && ['세탁', f.care.join(' · ')],
      ['생산', f.origin],
    ].filter((r) => r && r[1]);
  }
  function syncPick() {
    const f = byId[pick.id];
    $('#fd-qty').textContent = `${pick.qty}마`;
    $('#fd-total').textContent = `${won(f.price * pick.qty)}원`;
    const like = $('[data-fd-like]', dlgInner);
    like.setAttribute('aria-pressed', String(liked.has(f.id)));
    like.textContent = liked.has(f.id) ? '찜했어요' : '찜하기';
    colorNote();
  }
  function colorNote(text) {
    const n = $('#fd-colors-note');
    n.classList.toggle('is-ask', Boolean(text));
    n.textContent = text || (pick.color ? `고른 색: ${pick.color}` : '원하는 색을 눌러 주세요.');
  }
  /**
   * 비슷한 원단 (2026-12-14): 같은 조직(골지·트윌…)이 가장 크게, 그다음 소재·무늬·두께(무게)·용도·신축성·가격이 가까울수록 점수.
   * 같은 가게에서 4개, 다른 가게에서 4개(한 가게에서 2개까지). 이유는 맞은 것 중 앞의 두 가지.
   */
  function similarTo(f) {
    const fib = new Set(f.fibers || []);
    const pat = new Set(f.patternGroups || []);
    const use = new Set(f.useGroups || []);
    const weave = (f.kind || '').split(' · ').pop();
    const scored = [];
    for (const id of catalogIds) {
      if (id === f.id) continue;
      const g = byId[id];
      if (g.soldOut) continue;
      let score = 0;
      const why = [];
      if (g.kind === f.kind) { score += 5; why.push(`같은 ${weave}`); } else if (g.category === f.category) score += 2;
      const sameFib = (g.fibers || []).filter((v) => fib.has(v));
      const sameMain = g.fibers && f.fibers && g.fibers[0] === f.fibers[0];
      if (sameFib.length) { score += 2 + (sameMain ? 1 : 0); why.push(sameMain ? `${g.fibers[0]} 소재` : `${sameFib[0]} 섞임`); }
      const samePat = (g.patternGroups || []).filter((v) => pat.has(v));
      if (samePat.length) { score += samePat[0] === '무지' ? 1 : 2.5; why.push(samePat[0] === '무지' ? '무지' : `${samePat[0]} 무늬`); }
      const dg = Math.abs(g.gsm - f.gsm) / Math.max(g.gsm, f.gsm);
      if (dg < 0.2) { score += 2 * (1 - dg / 0.2); why.push('비슷한 두께'); }
      if (!!g.stretch === !!f.stretch) score += 0.5;
      score += Math.min((g.useGroups || []).filter((v) => use.has(v)).length, 3) * 0.5;
      if (Math.abs(g.price - f.price) / Math.max(g.price, f.price) < 0.25) score += 1;
      scored.push({ g, score, why: why.slice(0, 2) });
    }
    scored.sort((a, b) => b.score - a.score || byRank(a.g, b.g));
    const seen = new Set([f.name]); // 이름이 똑같은 원단은 한 번만
    const fresh = scored.filter((x) => !seen.has(x.g.name) && seen.add(x.g.name));
    const same = fresh.filter((x) => x.g.storeId === f.storeId).slice(0, 4);
    const other = [];
    const perStore = {};
    for (const x of fresh) {
      if (x.g.storeId === f.storeId || (perStore[x.g.storeId] || 0) >= 2) continue;
      perStore[x.g.storeId] = (perStore[x.g.storeId] || 0) + 1;
      other.push(x);
      if (other.length === 4) break;
    }
    return { same, other };
  }
  function simCardHTML({ g, why }, base) {
    const st = storeById[g.storeId] || {};
    const diff = g.price - base.price;
    const diffHTML = diff === 0 ? '<span class="sim-diff">같은 값</span>'
      : `<span class="sim-diff ${diff < 0 ? 'is-cheaper' : 'is-pricier'}">${diff < 0 ? '−' : '+'}${won(Math.abs(diff))}원</span>`;
    return `
      <li>
        <button class="sim-card" type="button" data-open="${esc(g.id)}">
          ${g.image ? `<img src="${esc(g.image)}" alt="" loading="lazy" width="400" height="400">` : `<span class="swatch-art" style="background:${esc(g.tone)}"></span>`}
          <span class="sim-body">
            <span class="sim-shop">${esc(st.name)}</span>
            <span class="sim-name">${esc(g.name)}</span>
            ${why.length ? `<span class="sim-why">${why.map((w) => `<span>${esc(w)}</span>`).join('')}</span>` : ''}
            <span class="sim-price">${won(g.price)}원<small>/1마</small>${diffHTML}</span>
          </span>
        </button>
      </li>`;
  }
  function similarHTML(f) {
    const { same, other } = similarTo(f);
    const st = storeById[f.storeId] || {};
    const group = (title, sub, list, more) => list.length ? `
      <div class="fd-sim-group">
        <div class="fd-sim-head">
          <div><h3 class="fd-sim-title">${title}</h3><p class="fd-sim-sub">${sub}</p></div>
          ${more || ''}
        </div>
        <ul class="fd-sim-list">${list.map((x) => simCardHTML(x, f)).join('')}</ul>
      </div>` : '';
    return `
      <section class="fd-similar" aria-labelledby="fd-sim-label">
        <h2 class="sr-only" id="fd-sim-label">비슷한 원단</h2>
        ${group(`${esc(st.name)}의 비슷한 원단`, '같은 가게라 한 번에 주문하기 좋아요.', same,
          `<button class="fd-sim-more" type="button" data-store="${esc(f.storeId)}">이 가게 원단 모두 보기 →</button>`)}
        ${group('다른 가게의 비슷한 원단', '값과 색을 다른 가게 원단과 견줘 보세요. 값 옆 숫자는 이 원단과의 차이예요.', other)}
      </section>`;
  }

  function openFabric(id) {
    const f = byId[id];
    if (!f || f.source !== 'catalog') return;
    const wasOpen = dlg.open;
    const st = storeById[f.storeId] || {};
    const groups = colorGroups(f);
    // 색: 이미 담은 원단이면 그때 고른 색, 색이 하나뿐이면 그 색 (2026-12-15)
    const kept = shopUser ? window.KJColors.get(shopUser.id, id) : '';
    const color = groups.some(([c]) => c === kept) ? kept : groups.length === 1 ? groups[0][0] : '';
    pick = { id, color, qty: Math.max(f.minMa || 1, f.sellUnitMa || 1) };
    dlgInner.innerHTML = `
      <button class="fd-close" type="button" data-close aria-label="닫기"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
      <div class="fd-media">
        ${mediaHTML(f, 400)}
        ${f.swatch ? '<span class="badge light">견본(스와치) 가능</span>' : ''}
      </div>
      <div class="fd-body">
        <p class="fd-shop"><button class="fd-store" type="button" data-store="${esc(f.storeId)}">${esc(st.name)}</button> · ${esc(st.place)} · ${esc(st.specialty)}</p>
        <h2 class="fd-name" id="fd-name">${esc(f.name)}</h2>
        <p class="fd-en">${esc(f.nameEn)}</p>
        <p class="fd-price"><strong>${won(f.price)}원</strong><small>/ 1마 (약 90cm)</small></p>
        <div class="fd-colors" role="radiogroup" aria-labelledby="fd-colors-title" aria-describedby="fd-colors-note">
          <p class="fd-colors-title" id="fd-colors-title">색 고르기 <span class="fd-color-total">전체 ${f.colors.length}색${colorGroups(f).length < f.colors.length ? ' · 숫자는 비슷한 색의 수' : ''}</span></p>
          <div class="fd-color-list">
            ${groups.map(([c, n]) => `<label class="fd-color" title="${esc(c)}${n > 1 ? ` ${n}가지` : ''}"><input type="radio" name="fd-color" value="${esc(c)}"${c === color ? ' checked' : ''}><span class="fd-chip" style="background:${esc(hexOf(c))}"></span>${n > 1 ? `<span class="fd-color-n" aria-hidden="true">${n}</span>` : ''}<span class="sr-only">${esc(c)}${n > 1 ? ` ${n}가지` : ''}</span></label>`).join('')}
          </div>
          <p class="fd-colors-note" id="fd-colors-note" aria-live="polite"></p>
        </div>
        <div class="fd-buy">
          <div class="fd-stepper" role="group" aria-label="수량 (마)">
            <button type="button" data-qty="-1" aria-label="1마 빼기">−</button>
            <output id="fd-qty" aria-live="polite">1마</output>
            <button type="button" data-qty="1" aria-label="1마 더하기">+</button>
          </div>
          <p class="fd-total">합계 <strong id="fd-total"></strong></p>
        </div>
        <div class="fd-actions">
          <button class="btn btn-accent" type="button" data-fd-add${f.soldOut ? ' disabled' : ''}>${f.soldOut ? '품절이에요' : '장바구니 담기'}</button>
          <button class="btn btn-line" type="button" data-fd-like aria-pressed="false">찜하기</button>
        </div>
        <div class="fd-actions fd-talk">
          <button class="btn btn-line" type="button" data-fd-talk="ask">가게에 물어보기</button>
          ${f.swatch ? '<button class="btn btn-line" type="button" data-fd-talk="swatch">견본 신청</button>' : ''}
        </div>
        ${f.soldOut ? '' : `<a class="fd-quote" href="/?quote=1&fabric=${encodeURIComponent(f.id)}"><img src="images/kwon/kwon-face.webp" alt="" width="40" height="40"><span><b>이 원단, 얼마나 사야 할까요?</b><small>만들 것을 말하면 필요한 양과 값을 알려 드려요</small></span><span aria-hidden="true">→</span></a>`}
        <p class="fd-note">화면에 따라 실제 색과 조금 달라 보일 수 있어요.${f.swatch ? ' 색이 걱정되면 위의 [견본 신청]으로 견본(스와치)을 먼저 받아 보세요.' : ''}</p>
        <dl class="fd-spec">${specRows(f).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
        <p class="fd-source">${f.sourceUrl ? `원단 정보: <a href="${esc(f.sourceUrl)}" target="_blank" rel="noopener">SWATCHON 공개 자료</a>` : '원단 정보: 상인이 올린 내용'} · 가게는 시연용 가상 가게예요</p>
      </div>
      ${similarHTML(f)}`;
    syncPick();
    if (!dlg.open) dlg.showModal();
    if (wasOpen) $('.fd-close', dlgInner).focus(); // 추천 원단을 눌러 바뀌었을 때 초점이 사라지지 않게
    dlgInner.scrollTop = 0;
    // 휴대폰의 '뒤로 가기'가 사이트를 나가지 않고 창만 닫게, 창을 열 때 방문 기록을 한 칸 만든다 (2026-12-15).
    // 원단 주소로 바로 들어왔거나(이미 #fabric-), 창 안에서 다른 원단으로 바뀐 것은 칸을 더 만들지 않는다
    const push = !wasOpen && !location.hash.startsWith('#fabric-');
    if (!wasOpen) histAdded = push;
    history[push ? 'pushState' : 'replaceState'](null, '', `#fabric-${f.id}`);
  }
  // 가게에 물어보기 · 견본 신청 (2026-12-17, js/kj-talk.js). 로그인 도구가 올 때까지 기다린다
  async function talkTo(f, storeName, mode) {
    try { await window.KJTalk.ask(await kjReady, { id: f.id, name: f.name, storeName }, mode); } catch { toast('지금은 열지 못해요. 잠시 뒤 다시 눌러 주세요.'); }
  }
  let histAdded = false; // 이 창을 열며 방문 기록을 한 칸 만들었는지
  dlg.addEventListener('close', () => {
    if (!location.hash.startsWith('#fabric-')) return; // '뒤로 가기'로 닫힘
    if (histAdded && !dlg.dataset.leaving) history.back(); // X 로 닫으면 만든 칸도 되돌린다. 안 그러면 뒤로 가기를 창 연 만큼 눌러야 함
    else history.replaceState(null, '', location.pathname + location.search + '#fabrics');
  });
  window.addEventListener('popstate', () => { if (dlg.open && !location.hash.startsWith('#fabric-')) dlg.close(); });
  const openFromHash = () => {
    const m = /^#fabric-(.+)$/.exec(decodeURIComponent(location.hash));
    if (m && byId[m[1]] && byId[m[1]].source === 'catalog') openFabric(m[1]);
  };
  window.addEventListener('hashchange', openFromHash);
  // 창에서 '이 가게 원단 보기'를 누르면 목록으로 옮겨 가므로, 닫으며 예전 자리로 되돌리지 않는다
  dlg.addEventListener('click', (e) => { if (e.target.closest('[data-store]')) { dlg.dataset.leaving = '1'; setTimeout(() => { delete dlg.dataset.leaving; }, 500); } }, true);
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg || e.target.closest('[data-close]')) { dlg.close(); return; }
    const sim = e.target.closest('[data-open]');
    if (sim) { openFabric(sim.dataset.open); return; }
    const q = e.target.closest('[data-qty]');
    if (q) {
      const g = byId[pick.id];
      const step = g.sellUnitMa || 1;
      const min = Math.max(g.minMa || 1, step);
      pick.qty = Math.min(99, Math.max(min, Math.round((pick.qty + Number(q.dataset.qty) * step) * 100) / 100));
      syncPick();
      return;
    }
    const f = pick && byId[pick.id];
    if (!f) return;
    if (e.target.closest('[data-fd-like]')) { toggleLike(f.id); return; }
    const talk = e.target.closest('[data-fd-talk]');
    if (talk) { talkTo(f, (storeById[f.storeId] || {}).name, talk.dataset.fdTalk); return; }
    const addBtn = e.target.closest('[data-fd-add]');
    if (addBtn && !pick.color && colorGroups(f).length) {
      colorNote('색을 먼저 골라 주세요.');
      $('.fd-color input', dlgInner).focus();
      return;
    }
    if (addBtn) {
      addBtn.disabled = true;
      addToCart(f.id, pick.qty, pick.color).then((ok) => {
        addBtn.disabled = false;
        if (ok && dlg.open) dlg.close();
      });
    }
  });

  dlg.addEventListener('change', (e) => {
    if (e.target.name !== 'fd-color') return;
    pick.color = e.target.value;
    // 이미 담긴 원단이면 '담기'를 다시 누르지 않아도 장바구니의 색이 바뀐다 (장바구니의 '색 바꾸기' 링크로 온 손님)
    const inCart = shopUser && serverCart.has(pick.id);
    if (inCart) window.KJColors.set(shopUser.id, pick.id, pick.color);
    colorNote();
    if (inCart) $('#fd-colors-note').textContent += ' · 장바구니에 담긴 것도 이 색으로 바꿨어요.';
  });

  /* ── 검색 ─────────────────────────────── */
  const searchInput = $('#search-input');
  // 로그인한 계정이 찾은 원단을 센다 → 배너 ⑥칸 '손님이 많이 찾는 원단' (2026-12-17 사용자: 가입한 계정의 검색만). 서버는 원단 이름만 세고 적은 글은 남기지 않는다 (api/_searches.mjs)
  async function countSearch(text) {
    if (!text || /^(localhost|127\.0\.0\.1)$/.test(location.hostname) || CONFIG.frameSlot) return;
    try {
      await (await kjReady).api('/api/hit?view=search', { q: text.slice(0, 60) }, 'POST', { quiet: true }); // 로그인 안 했으면 보내지 않는다
      loadMine(); // 방금 찾은 것까지 세어 ⑥칸을 바꾼다
    } catch { /* 못 세도 검색은 그대로 된다 */ }
  }
  $('#search-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const counted = countSearch(searchInput.value.trim());
    if (NOW.page === 'stores' || NOW.page === 'works') {
      const q = searchInput.value.trim();
      await Promise.race([counted, new Promise((r) => setTimeout(r, 600))]); // 화면을 옮기기 전에 보내지게 잠깐만 기다린다
      if (q) location.href = `/?q=${encodeURIComponent(q)}`;
      return;
    }
    state.query = searchInput.value.trim();
    clearIds();
    state.limit = STEP;
    setCategory('all');
    goToFabrics();
  });
  searchInput.addEventListener('search', () => { // 지우기(×) 눌렀을 때
    if (!searchInput.value && state.query) { state.query = ''; render(); }
  });

  function resetAll() {
    const extra = Boolean(state.query || state.ids || state.store || SPEC_KEYS.some((k) => state[k].size)); // 종류 말고 고른 조건
    state.query = ''; searchInput.value = '';
    clearIds();
    SPEC_KEYS.forEach((k) => state[k].clear());
    closeFilter();
    state.store = ''; storeSelect.value = '';
    state.limit = STEP;
    // 위쪽 메뉴에서 고른 종류(면·데님 등)는 남기고 아래에서 고른 조건만 지운다 (2026-12-16 평가: 모두 지우기 하면 위의 필터까지 지워짐)
    // 남은 것이 위 메뉴 종류뿐이면 그것까지 지운다 (kj-menu.js afterReset)
    const left = window.KJMenu.afterReset(NOW, state, extra);
    setCategory(left.cat, left.type);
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

  /* ── 정해진 원단만 보기: 배너 더보기, 기획전 ─────────────────────────────── */
  function showOnly(ids, label, why = {}, byShop = false, basis = null, ad = null) {
    state.query = ''; searchInput.value = '';
    for (const g of FILTER_GROUPS) for (const k of g.keys || []) state[k].clear(); // 앞에서 고른 조건이 남으면 배너 원단 24개가 2개만 보였다 (2026-12-15 점검)
    if (openGroup) closeFilter();
    state.ids = ids; state.idsLabel = label; state.byShop = byShop; state.basis = basis;
    state.adIds = new Set(ad ? ad.ids : []); state.adStore = ad ? ad.store : '';
    reasons = why;
    state.store = ''; storeSelect.value = '';
    state.limit = STEP;
    setCategory('all');
    goToFabrics();
  }
  // '오늘행사' 메뉴는 뺐다 (2026-12-14 사용자 요청 "일단 없애줘")

  /* ── 첫 화면 배너 ─────────────────────────────── */
  const hero = $('.hero');
  const heroMedia = $('#hero-media');
  const heroSlides = $('#hero-slides');
  const heroSwatches = $('#hero-swatches');
  const heroPrimary = $('#hero-primary');
  const heroSecondary = $('#hero-secondary');
  const heroAi = $('#hero-ai');
  const heroCredit = $('#hero-credit');
  const heroAd = $('#hero-ad');
  const heroAdTag = $('#hero-adtag');
  const heroAdSwatches = $('#hero-ad-swatches');
  // 광고 묶음 높이를 CSS 에 알려 준다 (좁은 화면에서 글·버튼 아래에 그만큼 자리를 만든다)
  if (heroAd && 'ResizeObserver' in window) new ResizeObserver(() => { if (heroAd.offsetHeight) hero.style.setProperty('--ad-h', `${Math.round(heroAd.offsetHeight)}px`); }).observe(heroAd); // 광고 없는 장에서는 마지막 높이를 그대로 (장마다 높이가 같게)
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
    const main = (s.look === 'sh-poster' ? s.image : set[0]) || s.image || set[0] || s.fabricImg || '';
    const b = set.find((u) => u !== main) || s.image || main;
    const c = set.find((u) => u !== main && u !== b) || s.image || main;
    const img = (u, cls = '', pos = '') => u ? `<img${cls || u === s.fabricImg ? ` class="${[cls, u === s.fabricImg ? 'is-fabric' : ''].filter(Boolean).join(' ')}"` : ''} src="${esc(u)}" alt=""${pos ? ` style="object-position:${esc(pos)}"` : ''}${lazy}>` : '';
    // 넓은 사진을 작은 틀에 넣을 때는 물건이 있는 쪽으로 (디자인 사진은 그대로). 같은 사진을 두 번 쓰면 둘째부터는 정해 둔 자리(old)
    const at = (u, old = '') => (u && u === s.image && (u !== main || !old) ? window.BannerAgent.wideFocus(s.room) : old);
    const mobile = main ? img(main, 'sh-mobile', at(main)) : `<div class="sh-mobile is-pattern" data-pattern="${esc(PATTERNS[s.slot] || 'quilt')}" style="--pt:${esc(s.pointColor || '#6b4a33')}"></div>`;
    const fab = (s.swatches || []).map((f) => f.name);
    // 순위표 2·3위: 사진을 한 가지 원단으로 그린 회차에는 AI 사진 대신 그 이름의 실제 원단 사진 (이름과 사진이 어긋나지 않게, 2026-12-15)
    const real = (i) => (i && s.photoId && s.swatches[i] && s.swatches[i].image) || '';
    let stage = '';
    switch (s.look) {
      case 'sh-poster': // 행사: 사진 전체 + 액자 테두리 + 가운데 아래 제목
        stage = `<div class="sh-full">${img(main)}</div><div class="sh-frame"></div>`;
        break;
      case 'sh-split': // 계절: 왼쪽 색 판(큰 계절 글씨) + 오른쪽 사진
        stage = `<div class="sh-word" lang="en">${esc(s.en ? String(s.en.title).split(' ').pop() : '')}</div><div class="sh-photo">${img(main, '', at(main))}</div>`;
        break;
      case 'sh-paper': // DIY: 패턴 종이 위 기울인 사진 두 장 + 테이프 + 가위 선
        stage = `<div class="sh-grid"></div><div class="sh-cut"></div><figure class="sh-polar is-a">${img(main, '', at(main))}</figure><figure class="sh-polar is-b">${img(b, '', at(b, '30% 50%'))}</figure><i class="sh-tape is-a"></i><i class="sh-tape is-b"></i>`;
        break;
      case 'sh-window': // 아기: 점무늬 바탕 + 둥근 창 사진 + 작은 동그라미 사진
        stage = `<div class="sh-dots"></div><div class="sh-arch">${img(main, '', at(main))}</div><div class="sh-bubble">${img(b, '', at(b, '60% 40%'))}</div>`;
        break;
      case 'sh-cover': // 트렌드: 잡지 표지 (위 머리띠 + 큰 사진 + 제목이 사진에 걸침)
        stage = `<div class="sh-mast"><b>THE FABRIC ISSUE</b><span>큰장이음 · 서문시장 원단</span></div><div class="sh-photo">${img(main, '', at(main))}</div>`;
        break;
      case 'sh-rank': // 많이 찾는: 1·2·3위 꼬리표
        stage = `<ol class="sh-ranks">${[main, b, c].map((u, i) => [real(i) || u, i]).map(([u, i]) => `<li class="r${i + 1}${real(i) ? ' is-real' : ''}"><div class="sh-ph">${img(u, '', i ? at(u, ['', '20% 50%', '80% 50%'][i]) : at(u) || '50% 50%')}</div><b>${i + 1}</b><span>${esc(fab[i] || '')}</span></li>`).join('')}</ol>`;
        break;
      case 'sh-tag': // 새 원단: 크라프트 종이 + 액자 사진 + NEW 도장
        stage = `<div class="sh-kraft"></div><div class="sh-box">${img(main, '', at(main))}</div><div class="sh-stamp" lang="en"><span>NEW<br>ARRIVAL</span></div>`;
        break;
      default:
    }
    return `<div class="hero-pic is-shape" data-shape="${esc(s.look)}">${mobile}<div class="sh-stage">${stage}</div></div>`;
  }
  const PATTERNS = { holiday: 'tartan', season: 'quilt', diy: 'stitch', baby: 'dots', trend: 'stripe', search: 'quilt', new: 'blocks' };
  function lookPicHTML(s, lazy) {
    const p = s.photos || {};
    const main = s.image || p.a || p.b || p.c || s.fabricImg || '';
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
    return `<div class="hero-pic is-look"><img${main === s.fabricImg ? ' class="is-fabric"' : ''} src="${esc(main)}" alt=""${lazy}></div>`;
  }

  function picHTML(s, i) {
    const lazy = i ? ' loading="lazy"' : '';
    if (s.editorial && isShape(s.look)) return shapePicHTML(s, lazy);
    if (s.editorial && s.look) return lookPicHTML(s, lazy);
    if (s.editorial) { // 사진 중심 배너 (2026-12-12): 넓은 AI 사진이 있으면 꽉 채우고, 없으면 색 면 + 사진 한 장
      const src = s.image || s.fabricImg || s.fallbackImg;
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

  function swatchButton(f, s) {
    const tag = f.id === s.photoId ? photoKind(s.photoKind).tag : ''; // 배너 사진 속 원단(또는 사진과 가장 비슷한 원단)
    const inner = f.image ? `<img src="${esc(f.image)}" alt="" width="62" height="62">` : `<span class="swatch-art" style="background:${esc(f.tone || f.swatch)}"></span>`;
    return `<li${tag ? ` class="is-photo" data-tag="${tag}"` : ''}><button type="button" data-swatch="${esc(f.id)}" title="${tag ? `${tag} · ` : ''}${esc(f.name)}" aria-label="${tag ? `${tag} ` : ''}${esc(f.name)} 보러 가기">${inner}</button></li>`;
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

    // 배너 광고 (2026-12-15): 디자이너 권 말풍선 + 그 가게의 이 배너 조건에 맞는 실제 원단. 'AI 생성' 바로 옆에 '광고'.
    //   광고 칸에서는 '관련 원단' 견본 줄 대신 광고 가게 원단 카드를 보여 준다 (두 줄을 같이 두지 않음)
    const ad = s.ad || null;
    hero.classList.toggle('has-ad', Boolean(ad));
    hero.classList.toggle('has-ad-set', slides.some((x) => x.ad)); // 광고 장이 하나라도 있으면 휴대폰에서 모든 장의 높이를 같게 (2026-12-16 평가: 넘길 때 출렁임)
    if (heroAd) {
      heroAd.hidden = !ad;
      heroAdTag.hidden = !ad;
      const shop = $('#hero-shop'); // 제목 아래: 가게 이름을 크게, 그 가게 원단 하나와 가격
      const f = ad ? byId[window.KJAds.mainFabric(ad.ids, s.photoId, ad.storeId, (id) => (byId[id] || {}).storeId)] : null;
      shop.hidden = !ad;
      shop.innerHTML = !ad ? '' : `${f && f.image ? `<button class="hero-shop-pic" type="button" data-swatch="${esc(f.id)}" aria-label="${esc(f.name)} 보러 가기"><img src="${esc(f.image)}" alt="" width="64" height="64"></button>` : ''}
        <div class="hero-shop-text"><p class="hero-shop-name"><strong>${esc(ad.short)}</strong><span class="ad-tag" title="${AD_TITLE}">광고</span></p>
        ${f ? `<p class="hero-shop-fabric">${s.photo && s.photo.kind !== 'like' && s.photo.id === f.id ? `<em title="${photoKind(s.photo.kind).title}">사진 속 원단</em> ` : ''}<span>${esc(f.name)}</span>${f.price != null ? ` <b>${esc(f.unit)} ${won(f.price)}원</b>` : ''}</p>` : ''}</div>`;
      const bubble = $('#hero-ad-bubble');
      bubble.textContent = '';
      if (ad) { // 가게 이름은 줄이 바뀌어도 끊기지 않게 묶음
        const at = ad.bubble.indexOf(ad.short);
        const name = document.createElement('b');
        name.textContent = ad.short;
        if (at < 0) bubble.textContent = ad.bubble;
        else bubble.append(ad.bubble.slice(0, at), name, ad.bubble.slice(at + ad.short.length));
      }
      // 광고 카드는 돈을 낸 가게 원단만 (2026-12-15 사용자: 광고한 가게에 더 이득이 되게). 사진 속 원단이 다른 가게 것이면 여기 넣지 않는다
      $('#hero-ad-label').textContent = ad ? `실제 원단 · ${ad.store}` : '';
      heroAdSwatches.innerHTML = ad ? [...new Set([f, ...ad.swatches])].filter(Boolean).slice(0, 4).map((x) => swatchButton(x, s)).join('') : '';
    }

    // 추천 원단 견본
    $('.hero-swatches').hidden = !s.swatches.length || Boolean(ad);
    $('#hero-swatches-label').textContent = s.swatchLabel;
    heroSwatches.innerHTML = ad ? '' : s.swatches.map((f) => swatchButton(f, s)).join('');

    // 버튼: 배너에 추천 원단이 있으면 '원단 더보기', 기리는 날 배너는 버튼 없이
    $('.hero-actions').hidden = Boolean(s.memorial);
    heroSecondary.textContent = ad ? `${ad.short} 원단 보기` : '가게 둘러보기'; // 광고 칸은 그 가게로 바로
    heroSecondary.setAttribute('href', ad ? '#fabrics' : '#stores');
    if (s.more) {
      heroPrimary.innerHTML = '원단 더보기 <span aria-hidden="true">→</span>';
      heroPrimary.setAttribute('href', '#fabrics');
    } else {
      heroPrimary.innerHTML = '원단 둘러보기 <span aria-hidden="true">→</span>';
      heroPrimary.setAttribute('href', '#fabrics');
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
    syncWhy();
  }

  /** 배너 바로 아래 '이 배너는 이렇게 골랐어요' 칸 (2026-12-15 사용자 요청): 지금 보이는 배너의 이유로 바꾼다.
   *  '원단 더보기'로 목록을 열면 같은 설명이 목록 맨 위에 나오므로 그동안은 감춘다. 이유가 없는 배너(기본 배너·기리는 날)에서도 감춘다 */
  let whyShown = '';
  function syncWhy() {
    const more = !NOW.page && !state.basis && slides.length ? moreOf(slides[current]) : null;
    const html = more && more[4] ? basisHTML(more[4]) : '';
    if (html === whyShown) return; // 그대로면 펼쳐 둔 '출처 보기'를 닫지 않게
    whyShown = html;
    const opened = whyBox.hidden;
    drawWhy($('#banner-why-box'), html);
    whyBox.hidden = !html;
    if (opened) fitWhy();
  }
  /** 왼쪽 글만 길어지지 않게 '컬렉션에서 본 것'과 광고 안내는 오른쪽 아래에 둔다 (배너마다 칸 높이가 비슷해진다) */
  function drawWhy(box, html) {
    box.innerHTML = html;
    const side = $('.mb-side', box);
    if (side) side.append(...$$('.mb-seen, .mb-ad', box));
  }
  /** 이유마다 글 길이가 달라서, 배너가 넘어갈 때 아래 칸이 들썩이지 않게 가장 긴 이유에 맞춰 높이를 잡아 둔다 */
  function fitWhy() {
    const box = $('#banner-why-box');
    if (whyBox.hidden) return;
    const probe = box.cloneNode(false);
    probe.removeAttribute('id');
    probe.style.cssText = `position:absolute;visibility:hidden;width:${box.offsetWidth}px`;
    box.after(probe);
    const heights = [];
    for (const s of slides) {
      const more = moreOf(s);
      if (!more || !more[4]) continue;
      drawWhy(probe, basisHTML(more[4]));
      heights.push(probe.offsetHeight);
    }
    probe.remove();
    heights.sort((a, b) => b - a);
    const narrow = window.matchMedia('(max-width: 760px)').matches; // 휴대폰은 한 줄로 쌓여 가장 긴 하나가 유독 길다 → 두 번째로 긴 것에 맞춤
    box.style.minHeight = `${(narrow && heights[1]) || heights[0] || 0}px`;
  }
  window.addEventListener('resize', fitWhy);

  function setSlides(list, source) {
    slides = list;
    hero.dataset.source = source;
    if (source === 'site') applyAds([]); // 배너 에이전트를 못 읽은 날: 광고 가게는 모두 '가게 둘러보기' 맨 앞 (리뷰 2026-12-15)
    heroMedia.innerHTML = list.map(picHTML).join('');
    heroSlides.innerHTML = list.map((s, i) => slideHTML(s, i, list.length)).join('');
    $('#hero-total').textContent = String(list.length).padStart(2, '0');
    hero.classList.remove('is-loading');
    // 관리자 비교 화면(?slot=)이면 그 칸 하나에 멈춰 둔다
    const at = CONFIG.frameSlot ? list.findIndex((s) => s.slot === CONFIG.frameSlot) : 0;
    showSlide(Math.max(0, at));
    fitWhy(); // 새 배너 묶음이면 이유 칸 높이도 다시
    startAuto();
  }

  // 에이전트 사진에 흰 띠가 같이 그려졌으면 잘라 낸 사진으로 바꾼다 (banner-agent.js trimPhoto, 2026-12-15)
  const trimmed = new Map(); // 사진 주소 → 잘라 낸 주소(또는 null)를 기다리는 Promise
  heroMedia.addEventListener('load', (e) => {
    const im = e.target;
    const src = im.getAttribute && im.getAttribute('src');
    const own = (s) => s.source === 'agent' && (s.image === src || Object.values(s.photos || {}).includes(src));
    if (!src || src.startsWith('blob:') || !slides.some(own)) return;
    if (!trimmed.has(src)) trimmed.set(src, window.BannerAgent.trimPhoto(src));
    trimmed.get(src).then((u) => { if (u && im.getAttribute('src') === src) im.src = u; });
  }, true);

  // 마우스가 올라가 있거나 키보드로 배너 안을 보고 있으면 자동으로 넘기지 않는다
  const hold = { hover: false, why: false, focus: false, user: false, away: false }; // why: 이유 칸을 읽는 중 // user: 손님이 멈춤 단추를 누름, away: 배너와 이유 칸을 모두 지나 아래를 보는 중
  function startAuto() {
    stopAuto();
    if (CONFIG.frameSlot || reduceMotion || slides.length < 2 || hold.user || hold.hover || hold.why || hold.focus || hold.away || document.hidden) return;
    autoTimer = setInterval(() => showSlide(current + 1), CONFIG.bannerIntervalMs || 6500);
  }
  function stopAuto() { clearInterval(autoTimer); }

  const pauseBtn = $('#hero-pause');
  if (reduceMotion || CONFIG.frameSlot) pauseBtn.hidden = true; // 저절로 넘어가지 않는 화면
  pauseBtn.addEventListener('click', () => {
    hold.user = !hold.user;
    pauseBtn.setAttribute('aria-label', hold.user ? '배너 자동 넘김 다시 시작' : '배너 자동 넘김 멈춤');
    pauseBtn.classList.toggle('is-paused', hold.user);
    startAuto();
  });
  $('#hero-prev').addEventListener('click', () => { showSlide(current - 1, { announce: true }); startAuto(); });
  $('#hero-next').addEventListener('click', () => { showSlide(current + 1, { announce: true }); startAuto(); });
  hero.addEventListener('mouseenter', () => { hold.hover = true; stopAuto(); });
  hero.addEventListener('mouseleave', () => { hold.hover = false; startAuto(); });
  // 이유 칸을 읽는 동안 배너가 넘어가 설명이 바뀌거나 사라지지 않게 (2026-12-16 평가: 설명을 보다가 사라짐)
  whyBox.addEventListener('mouseenter', () => { hold.why = true; stopAuto(); });
  whyBox.addEventListener('mouseleave', () => { hold.why = false; startAuto(); });
  for (const box of [hero, whyBox]) { // 단추·링크를 고르는 동안은 멈춘다 ('출처 보기'를 펼쳤는데 다른 배너로 바뀌지 않게)
    box.addEventListener('focusin', () => { hold.focus = true; stopAuto(); });
    box.addEventListener('focusout', (e) => {
      if (!box.contains(e.relatedTarget)) { hold.focus = false; startAuto(); }
    });
  }
  // 배너나 이유 칸이 화면에 있는 동안은 이유도 배너를 따라 계속 바뀐다 (2026-12-15 사용자 요청).
  // 둘 다 지나 아래 칸을 보고 있으면 멈춘다 (보던 화면이 밀리지 않게)
  if ('IntersectionObserver' in window) {
    const onScreen = new Map([[hero, true]]);
    const view = new IntersectionObserver((seen) => {
      for (const x of seen) onScreen.set(x.target, x.isIntersecting);
      hold.away = ![...onScreen.values()].some(Boolean);
      startAuto();
    }, { rootMargin: '-50% 0px 0px 0px' });
    view.observe(hero);
    view.observe(whyBox);
  }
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

  /** 사진 속 원단을 따로 얹은 칸은 그 원단을 뺀 목록 (앞쪽 matched 개 = 배너 조건에 맞은 원단) */
  const matchedFirst = (more) => (more.photoExtra ? more.ids.filter((id) => id !== more.basis.photo) : more.ids);

  function moreOf(s) {
    if (!s.more) return null;
    const label = s.more.related ? `‘${s.more.title}’ 배너 관련 원단 · 가게별` : `‘${s.more.title}’ 배너 추천 원단`;
    if (s.ad && !s.ad.loose) { // 광고 칸: 광고 가게의 이 배너 조건에 맞는 원단을 모두 맨 앞 한 묶음으로 (배너 카드에 보인 것부터)
      const adIds = window.KJAds.adGroup(matchedFirst(s.more), (s.more.basis || {}).matched, s.ad.storeId, storeIdOf, [s.photoId, ...s.ad.ids]); // 동그라미 1번·근거 칸의 원단이 그 가게 것이면 목록에서도 맨 앞
      const ids = [...adIds, ...s.more.ids.filter((id) => !adIds.includes(id))];
      const basis = s.more.basis ? { ...s.more.basis, ad: { store: s.ad.store, count: adIds.length } } : null;
      return [ids, label, s.more.reasons, true, basis, { ...s.ad, ids: adIds }];
    }
    return [s.more.ids, label, s.more.reasons, true, s.more.basis || null]; // 가게별로 묶기
  }
  /** 더보기를 누른 순간 원단 자료를 새로 읽어서, 상인이 방금 품절로 바꾼 원단은 빼고 보여 준다 */
  async function openMore(s) {
    const more = moreOf(s);
    if (!more) return false;
    showOnly(...more);
    if (s.more.catalog) return true; // 원단 500개에서 고른 목록은 그대로 (아래는 원단 자료를 못 읽은 날의 시연 원단)
    const now = await window.BannerAgent.relatedNow(s.more).catch(() => null);
    if (!now || state.ids !== more[0]) return true; // 못 읽었거나, 그새 다른 목록으로 바꿨으면 그대로
    for (const [id, card] of Object.entries(now.cards)) if (!byId[id] || byId[id].source === 'agent') byId[id] = card;
    s.more.ids = now.ids; s.more.reasons = now.reasons;
    state.ids = now.ids; state.idsLabel = `‘${s.more.title}’ 배너 관련 원단 · 가게별`; reasons = now.reasons;
    render();
    return true;
  }
  heroPrimary.addEventListener('click', (e) => {
    e.preventDefault();
    if (!moreOf(slides[current])) { state.open = true; render(); goToFabrics(); return; } // 기본 배너: 전체 목록
    openMore(slides[current]);
  });
  heroSecondary.addEventListener('click', (e) => {
    const ad = (slides[current] || {}).ad;
    if (!ad) return; // 기본: #stores 로 이동
    e.preventDefault();
    showOnly(null, ''); // 앞에서 고른 조건을 비우고
    showStore(ad.storeId);
  });
  const onSwatch = (e) => {
    const btn = e.target.closest('[data-swatch]');
    if (!btn) return;
    const id = btn.dataset.swatch;
    const ad = (slides[current] || {}).ad;
    if (ad && ad.loose && storeIdOf(id) === ad.storeId) { openFabric(id); return; } // 이 배너 목록에는 없는 원단이라 바로 그 원단을 연다
    if (moreOf(slides[current])) {
      openMore(slides[current]);
    } else {
      resetAll();
      state.open = true;
      state.limit = STEP;
      render();
      goToFabrics();
    }
    flashCard(id);
  };
  heroSwatches.addEventListener('click', onSwatch);
  $('#hero-shop').addEventListener('click', onSwatch);
  if (heroAdSwatches) heroAdSwatches.addEventListener('click', onSwatch); // 광고 견본도 같은 '원단 더보기'로

  /* ── 배너 관련 원단: 원단 실제데이터 500개에서 고른다 (2026-12-14 사용자 요청) ─────────────────────────────── */
  // 배너 에이전트가 정한 조건(related: 소재·무늬·용도·색·피할 것·채우기)을 원단 500개의 조직·가공·혼용률·무늬·용도에 맞춰 본다.
  // 색은 원단마다 여러 색이 있어서 색만 맞는 원단은 넣지 않는다 (트렌드 배너에 색만 같은 원단이 섞이던 것을 고침).
  const RELATED_MAX = 24;
  const kindIs = (f, re) => re.test(f.kind || '');
  const nameHas = (f, re) => re.test(f.name || '');
  const finHas = (f, re) => (f.finishes || []).some((x) => re.test(x));
  const fiberHas = (f, g) => (f.fibers || []).includes(g);
  const fiberMain = (f, g) => (f.fibers || [])[0] === g;
  const isLeather = (f) => kindIs(f, /가죽 대체/);
  const brushed = (f) => !isLeather(f) && (finHas(f, /기모/) || kindIs(f, /플란넬|플리스/) || nameHas(f, /기모/));
  const woolish = (f) => nameHas(f, /(^|\s)울|캐시미어|모직/) || kindIs(f, /멜톤/) || fiberMain(f, '울·캐시미어'); // '물방울'의 울은 아님
  const isCheck = (f) => (f.patterns || []).some((p) => /체크|하운드투스/.test(p)); // 헤링본은 체크가 아니다
  // [배너의 말, 맞는 원단인가, 추천 이유 (없으면 '<말> 소재')]
  const MATERIAL_RULES = [
    [/체크기모|기모체크/, (f) => brushed(f) && isCheck(f), '체크 기모 원단'],
    [/플란넬|^융$/, (f) => kindIs(f, /플란넬/), '플란넬 원단'],
    [/플리스|후리스/, (f) => kindIs(f, /플리스/), '플리스 원단'],
    [/뽀글이|부클|시어링|보아/, (f) => kindIs(f, /뽀글이/) || nameHas(f, /뽀글|부클|보아/), '뽀글이 원단'],
    [/극세사|밍크/, (f) => nameHas(f, /극세사|밍크/), '극세사 원단'],
    [/누빔|퀼팅/, (f) => nameHas(f, /누빔|퀼팅/), '누빔 원단'],
    [/펠트/, (f) => kindIs(f, /멜톤/), '펠트처럼 도톰한 멜톤'],
    [/기모/, brushed, '기모 원단'],
    [/코듀로이|골덴|코르덴/, (f) => kindIs(f, /골덴|코듀로이/), '코듀로이(골덴)'],
    [/트위드/, (f) => kindIs(f, /트위드/), '트위드'],
    [/울|캐시미어|모직|코트지/, woolish, '울 소재'],
    [/레더|가죽|피혁|스웨이드/, isLeather, '비건 레더·스웨이드'],
    [/벨벳|벨로아/, (f) => kindIs(f, /벨벳|벨베틴/), '벨벳'],
    [/새틴|공단/, (f) => kindIs(f, /새틴|샤무즈/), '새틴'],
    [/쉬폰|시폰|조젯/, (f) => kindIs(f, /쉬폰|조젯/), '쉬폰'],
    [/오간자|노방/, (f) => kindIs(f, /오간자/), '오간자'],
    [/레이스/, (f) => kindIs(f, /레이스/), '레이스'],
    [/튤|망사|메쉬/, (f) => kindIs(f, /튤|메쉬/), '튤·메쉬'],
    [/데님|청지/, (f) => kindIs(f, /데님|샴브레이/), '데님'],
    [/린넨|리넨|^마$/, (f) => fiberHas(f, '린넨·라미'), '린넨 소재'],
    [/인견|레이온|모달|리오셀|텐셀/, (f) => fiberHas(f, '레이온·리오셀'), '레이온 소재'],
    [/실크/, (f) => fiberHas(f, '실크'), '실크 소재'],
    [/거즈/, (f) => kindIs(f, /거즈/), '거즈'],
    [/시어서커/, (f) => kindIs(f, /시어서커/), '시어서커'],
    [/옥스포드/, (f) => kindIs(f, /옥스포드/), '옥스포드'],
    [/캔버스/, (f) => kindIs(f, /캔버스/), '캔버스'],
    [/방수|발수/, (f) => (f.functions || []).some((x) => /방수|발수/.test(x)) || finHas(f, /발수/) || kindIs(f, /PVC/), '방수·발수 원단'],
    [/나일론/, (f) => fiberMain(f, '나일론'), '나일론 소재'],
    [/폴리/, (f) => fiberMain(f, '폴리'), '폴리 소재'],
    [/니트|저지|다이마루/, (f) => f.category === 'knit', '니트'],
    [/면|코튼/, (f) => fiberMain(f, '면'), '면 소재'],
  ];
  // '피할 것'에만 나오는 말 (먼저 본다)
  const AVOID_RULES = [
    [/얇은니트/, (f) => f.category === 'knit' && f.thickness === '얇음'],
    [/여름면/, (f) => fiberMain(f, '면') && f.thickness === '얇음'],
    [/여름(소재|원단)/, (f) => f.thickness === '얇음' && (fiberHas(f, '린넨·라미') || kindIs(f, /시어서커|보일|거즈/))],
    [/비침|비치|시스루/, (f) => f.category === 'sheer' || kindIs(f, /보일|오간자|튤|메쉬/)],
    [/얇은|가벼운/, (f) => f.thickness === '얇음'],
    [/코팅/, (f) => finHas(f, /코팅|라미네이트/)],
    [/까슬/, woolish],
    [/형광|화려/, () => false],
  ];
  const PATTERN_RULES = [
    [/헤링본/, (f) => (f.patterns || []).includes('헤링본'), '헤링본'],
    [/하운드투스/, (f) => (f.patterns || []).includes('하운드투스'), '하운드투스'],
    [/체크|타탄|깅엄|격자/, isCheck, '체크'],
    [/플라워|꽃|플로럴/, (f) => (f.patternGroups || []).includes('꽃·자연'), '꽃'],
    [/도트|물방울/, (f) => (f.patterns || []).includes('도트'), '도트'],
    [/스트라이프|줄무늬/, (f) => (f.patternGroups || []).includes('스트라이프'), '스트라이프'],
  ];
  // 배너의 용도 말 → 원단 500개의 용도 묶음. 식탁보·오너먼트 같은 소품 용도는 원단 자료에 없어서 견주지 않는다
  const USE_RULES = [
    [/잠옷|파자마|수면|홈웨어|실내복/, '잠옷·홈웨어'],
    [/코트|자켓|재킷|아우터|점퍼|조끼|베스트/, '아우터·코트'],
    [/팬츠|바지|슬랙스|청바지/, '바지·청바지'],
    [/원피스|블라우스|스커트|치마/, '원피스·블라우스'],
    [/셔츠|티셔츠|맨투맨|후드/, '셔츠·티셔츠'],
    [/정장|수트/, '정장'],
    [/파티|웨딩|드레스/, '파티·웨딩'],
    [/운동복|레깅스|수영복/, '운동복·수영복'],
    [/안감/, '안감'],
  ];
  const COLOR_SAME = { 검정: '블랙', 검은색: '블랙', 회색: '그레이', 흰색: '화이트', 버건디: '와인', 갈색: '브라운', 남색: '네이비', 빨강: '레드', 초록: '그린' };
  const squash = (x) => String(x || '').replace(/\s+/g, '');
  const ruleFor = (rules, term) => { const t = squash(term); return t ? rules.find(([re]) => re.test(t)) : null; };
  function termTest(term) {
    const t = squash(term);
    if (!t) return null;
    const r = ruleFor(MATERIAL_RULES, t);
    if (r) return { term: t, test: r[1], label: r[2] };
    return { term: t, test: (f) => squash(`${f.name}${f.kind}`).includes(t), label: `${t} 원단` }; // 표에 없는 말: 원단 이름·조직에 그대로 있으면
  }
  /** 배너 한 장의 관련 원단 { ids, why }. 조건이 없는 배너·기리는 날·원단 자료를 못 읽었으면 null */
  function relatedFromCatalog(b, extraFill = [], photo = null) {
    const rq = b && b.related;
    if (!rq || b.memorial || catalogState !== 'ready') return null;
    const mats = (rq.materials || []).map(termTest).filter(Boolean);
    const pats = (rq.patterns || []).filter((t) => !/무지|솔리드|민무늬/.test(squash(t)))
      .map((t) => { const r = ruleFor(PATTERN_RULES, t); return r ? { test: r[1], label: r[2] } : null; }).filter(Boolean);
    const uses = (rq.uses || []).map((t) => { const r = ruleFor(USE_RULES, t); return r ? { group: r[1], label: squash(t) } : null; }).filter(Boolean);
    const colors = (rq.colors || []).map((c) => COLOR_SAME[squash(c)] || squash(c)).filter(Boolean);
    const avoids = (rq.avoid || []).map((t) => { const r = ruleFor(AVOID_RULES, t); return r ? { test: r[1] } : termTest(t); }).filter(Boolean);
    const pool = catalog.fabrics.filter((f) => !f.soldOut && !avoids.some((a) => a.test(f))); // 품절된 원단은 배너에서 권하지 않는다
    const why = {};
    const score = {};
    const hit = [];
    for (const f of pool) {
      const m = mats.find((x) => x.test(f));
      const p = pats.find((x) => x.test(f));
      const u = uses.find((x) => (f.useGroups || []).includes(x.group));
      const c = colors.find((x) => (f.colors || []).includes(x));
      // 소재가 맞아야 한다. 배너에 소재 조건이 없을 때만 무늬·용도로. 색만 맞는 원단은 넣지 않는다
      if (!(m || (p && (u || !mats.length)) || (u && !mats.length && !pats.length))) continue;
      const fresh = Boolean((rq.newOnly || b.slot === 'new') && f.isNew); // '새로 들어온 원단' 칸은 원단 500개의 새 원단을 앞에
      // 배너가 앞에 적은 소재일수록 앞에 (예: '코듀로이 입고' 배너는 코듀로이가 먼저)
      // 색: ① 행사 칸은 행사 색(크리스마스 레드·그린 등)이 맞으면 같은 원단 안에서 확실히 앞에 (2026-12-14 사용자 "크리스마스에 색깔도 참고"), 다른 칸은 순서만 살짝
      score[f.id] = (m ? 3 + (mats.length - 1 - mats.indexOf(m)) * 2.5 : 0) + (p ? 2 : 0) + (u ? 1.5 : 0) + (c ? (b.slot === 'holiday' ? 2 : 0.5) : 0) + (fresh ? 2 : 0);
      why[f.id] = [fresh ? '새로 들어온 원단' : '', m ? m.label : '', p ? `${p.label} 무늬` : '', u ? `${u.label}용` : '', c ? `${c} 색 있음` : ''].filter(Boolean).join(' · ');
      hit.push(f);
    }
    // 배너 에이전트가 광고 가게 원단으로 그린 사진: 맞은 소재(match)를 함께 보낸다. 여기 표와 견주는 법이 조금 달라도 조건에 맞는 원단이다 (2026-12-15)
    const photoId = photo ? photo.id : '';
    if (photo && photo.match && (rq.materials || []).includes(photo.match) && !hit.some((f) => f.id === photoId)) {
      const f = pool.find((x) => x.id === photoId);
      if (f) { hit.push(f); score[f.id] = 3; why[f.id] = `${photo.match} 원단`; }
    }
    // 점수가 같으면 원단 자료 순서(가게를 번갈아 놓은 추천순)
    hit.sort((a, c) => score[c.id] - score[a.id] || a.rank - c.rank);
    // 사진 속 원단도 조건에 맞으면 개수 제한에 밀려 빠지지 않게 맨 앞에 (2026-12-15)
    const sorted = window.BannerAgent.softFirst(b.slot, hit);
    const ids = [...sorted.filter((f) => f.id === photoId), ...sorted.filter((f) => f.id !== photoId)].slice(0, RELATED_MAX).map((f) => f.id);
    if (ids.length < 4) { // 맞는 원단이 적으면 비슷한 원단(fill)으로 채운다
      // 배너의 채우기 목록이 비었으면(예전 회차) 같은 회차 계절 칸의 원단으로
      const terms = ((rq.fill && rq.fill.length ? rq.fill : extraFill) || []).map(termTest).filter(Boolean);
      const rest = window.BannerAgent.softFirst(b.slot, pool);
      const each = Math.ceil(12 / Math.max(1, terms.length)); // 한 가지 원단에 몰리지 않게 나눠서 (모두 12개까지)
      for (const t of terms) {
        const stop = Math.min(12, ids.length + each);
        for (const f of rest) {
          if (ids.length >= stop) break;
          if (!ids.includes(f.id) && t.test(f)) { ids.push(f.id); why[f.id] = `비슷한 ${t.term} 원단`; }
        }
      }
    }
    return { ids, why, matched: Math.min(hit.length, RELATED_MAX) }; // matched: 조건에 맞은 원단 수 (나머지는 비슷한 원단으로 채움)
  }
  /* ── ⑥칸은 사람마다 다르게 (2026-12-17 사용자) ──
   * 로그인한 사람이 가장 많이 찾은 원단(검색창 + 견적 도우미)과 주문한 원단(2026-12-24 사용자: "주문기록도 쓰게")으로 그 사람에게만 바꿔 보여 준다.
   * 사람마다 AI 그림을 그리지 않고 그 원단의 실제 사진을 쓴다(그래서 'AI 생성' 표시가 없다). 찾은 적이 없거나 로그인 전이면 공통 배너 그대로 */
  /** 사진에 가게 번호표가 크게 보이는 원단 (2026-12-17 사진 500장을 보고 적음). 내 배너의 큰 사진으로는 나중에 쓴다 */
  const TAGGED = new Set('057466 061627 061630 046592 048465 057836 030358 057838 061508 056705 056704 049729 043373 050927 051618 075808 049619 075809 061109 061641 058436 040580 042002 050901 049944 056703 037962 050923 035834 049735 051209 056702 050486 058515 025618 058488 036730 055400 050930 051206 058479 050931 050934 025251 055443 046013 058460 048324 031448 037961 018939 041861 057403 033385 022147 025075 025601 045998 022037 029099 031151 043909 030010 031157 055460 009387 019336 036365 036508 046039 048671 049725 057851 013741 022322 022325 023288 024600 029094 029274 041301 049618 058557 019183 019322 020612'.split(' '));
  const plainFirst = (rel) => {
    const hit = rel.ids.slice(0, rel.matched), tagged = (id) => TAGGED.has(String(id).slice(-6));
    return { ...rel, ids: [...hit.filter((id) => !tagged(id)), ...hit.filter(tagged), ...rel.ids.slice(rel.matched)] };
  };
  let mine = null; // { name, words: [{ word, count, ordered? }], topics: [{ slot, word, count, ordered? }] } — count 는 찾은 횟수 + 주문 횟수, ordered 는 그중 주문
  async function loadMine() {
    if (NOW.page || CONFIG.frameSlot || new URLSearchParams(location.search).get('banner')) return; // 관리자가 보는 미리보기는 모두가 볼 모습 그대로
    try {
      const kj = await kjReady;
      const u = kj && await kj.user();
      if (!u) return;
      const got = await kj.api('/api/hit?view=search&me=1', undefined, 'GET', { quiet: true });
      mine = { name: u.name || '', words: got.mine || [], topics: got.topics || [] };
      await catalogReady;
      if (catalogState === 'ready' && hero.dataset.source === 'agent') drawCatalog();
    } catch { /* 못 읽으면 공통 배너 그대로 */ }
  }
  function applyMine(list) {
    const i = list.findIndex((s) => s.slot === 'search');
    if (i < 0 || !mine || CONFIG.frameSlot) return;
    const s = list[i].common || list[i]; // 공통 배너
    const common = s.more && s.more.banner;
    if (!common || s.memorial) return;
    // 원단 이름으로 찾은 것 먼저, 없으면 '아기' 같은 주제로 (그 주제 배너의 조건에 맞는 원단)
    const topicOf = (t) => { const o = list.find((x) => onTopic(x, t) && x.more && x.more.banner && x.more.banner.related); return o ? o.more.banner.related : null; };
    const tries = [...mine.words.map((x) => ({ ...x, related: { materials: [x.word], patterns: [], uses: [], colors: [], avoid: [], fill: [] } })), ...mine.topics.map((x) => ({ ...x, related: topicOf(x) }))];
    for (const { word, count, ordered = 0, related } of tries) {
      if (!related) continue;
      const rel = relatedFromCatalog({ slot: 'search', related });
      if (!rel || !rel.matched) continue;
      rel.ids = plainFirst(rel).ids; // 우리 시장에 없는 원단이면 다음으로 많이 찾은 것
      const who = mine.name ? `${mine.name}님` : '회원님';
      const title = `${who}이 많이 찾은 ${word}`;
      const banner = { ...common, label: '내가 많이 찾은 원단', title, related, photoFabric: { id: rel.ids[0], match: (related.materials || [])[0] || word },
        basis: { via: 'mine', word, count, ordered, who, top: [...mine.words, ...mine.topics].sort((a, b) => b.count - a.count), words: { materials: related.materials || [] }, sources: [] }, mine: true };
      list[i] = { ...s, common: s, label: banner.label, eyebrow: ordered ? '내 검색·주문으로 고른 원단' : '내 검색으로 고른 원단', titleLines: [`${who}이 많이 찾은`, `${word} 원단`], descLines: [ordered ? '찾아보고 주문한 원단을' : '직접 찾아본 원단을', '서문시장 가게에서 모았어요'],
        en: { kicker: 'Picked for You', title: 'Your Fabrics' }, image: '', photos: null, images: null, ai: null, credits: [], ad: null, more: { ...s.more, title, banner } };
      return;
    }
    list[i] = s;
  }
  /** 배너 순서도 내 검색에 맞춰 (2026-12-17 사용자): 내 배너(⑥칸)가 늘 맨 앞, 나머지는 내가 많이 찾은 것과 가까운 배너부터.
   *  '아기'를 많이 찾았으면 아기 배너, 원단을 많이 찾았으면 그 원단이 많이 든 배너가 앞에.
   *  기리는 날 배너는 늘 그대로 맨 앞, 찾은 원단이 없는 배너는 원래 순서대로 뒤에 */
  const SEASONS = ['겨울', '겨울', '봄', '봄', '봄', '여름', '여름', '여름', '가을', '가을', '가을', '겨울'];
  /** 찾은 주제가 이 배너 이야기인지. 행사·계절 칸은 때마다 주제가 달라서 지금 배너와 맞을 때만 */
  const onTopic = (s, t) => s.slot === t.slot && (t.slot === 'holiday' ? `${s.eyebrow || ''} ${s.more ? s.more.banner.title : ''}`.includes(t.word)
    : t.slot === 'season' ? SEASONS[new Date().getMonth()] === t.word : true);
  function arrangeMine(list) {
    list.forEach((s, i) => { s.at = s.at ?? i; });
    const words = mine && !CONFIG.frameSlot ? mine.words.map((x) => ({ ...x, t: termTest(x.word) })).filter((x) => x.t) : [];
    const topics = mine && !CONFIG.frameSlot ? mine.topics : [];
    const all = [...words, ...topics].reduce((a, x) => a + x.count, 0);
    const rank = new Map(list.map((s) => {
      if (s.memorial) return [s, 9];
      if (s.common) return [s, 8]; // 내 검색으로 바꾼 ⑥칸은 늘 맨 앞 (2026-12-17 사용자)
      const fs = s.rel && s.more ? s.rel.ids.slice(0, s.rel.matched).map((id) => byId[id]).filter(Boolean) : [];
      const hits = fs.length ? words.map((x) => { const has = fs.filter((f) => x.t.test(f)).length; return { word: x.word, has, n: (x.count / all) * (has / fs.length) }; }).filter((x) => x.n > 0).sort((a, b) => b.n - a.n) : [];
      const topic = topics.filter((t) => onTopic(s, t)).reduce((a, t) => ({ word: a.word || t.word, count: a.count + t.count }), { word: '', count: 0 });
      if (s.more && s.more.basis && topic.count) s.more.basis.ahead = { topic: topic.word };
      else if (hits.length) s.more.basis.ahead = { fabric: hits[0].word, has: hits[0].has, of: fs.length }; // 이유 칸: '30개 중 12개'
      return [s, hits.reduce((a, x) => a + x.n, 0) + (all ? topic.count / all : 0)];
    }));
    list.sort((a, b) => rank.get(b) - rank.get(a) || a.at - b.at);
    // 이유 칸 '왜 맨 앞에? / 왜 3번째?' 줄에 쓸 것 (2026-12-23 사용자: 배너가 왜 먼저 나오는지도 적기)
    const moved = list.some((s) => !s.memorial && rank.get(s) > 0); // 내 검색으로 순서가 바뀐 배너가 있는지
    const who = mine && mine.name ? `${mine.name}님` : '회원님';
    const login = !mine || CONFIG.frameSlot ? 'guest' : words.length || topics.length ? 'searched' : 'empty';
    const ordered = [...words, ...topics].some((x) => x.ordered); // 주문한 원단도 셌으면 이유 칸에 '찾거나 주문한'으로
    list.forEach((s, i) => {
      if (!s.more || !s.more.basis) return;
      const b = s.more.basis;
      const by = s.common ? 'mine' : b.ahead ? 'ahead' : moved ? 'away' : 'base';
      b.order = { n: i + 1, total: list.length, by, who, login, ordered };
    });
  }
  /** 에이전트 배너의 관련 원단·견본을 원단 500개에서 다시 고른다. 바뀐 것이 있으면 true */
  function useCatalogForSlides(list) {
    if (catalogState !== 'ready') return false;
    applyMine(list);
    let changed = false;
    const seasonSlide = list.find((x) => x.more && x.more.banner && x.more.banner.slot === 'season');
    const seasonFill = (seasonSlide && seasonSlide.more.banner.related && seasonSlide.more.banner.related.materials) || [];
    for (const s of list) {
      const b = s.more && s.more.banner;
      if (!b || !b.related) continue;
      // 근거 칸은 모든 배너에. 배너에 근거가 없으면 다시 맞춰 둔 근거(같은 회차·같은 시각 배너만),
      // 그것도 없으면 missing: 칸 고르는 방법과 배너가 정한 조건만
      const fill = !(b.basis && typeof b.basis === 'object') && basisFill && agentMeta && basisFill.week === agentMeta.week
        && (!basisFill.updatedAt || basisFill.updatedAt === agentMeta.updatedAt) ? (basisFill.banners || {})[b.slot] : null;
      const src = b.basis && typeof b.basis === 'object' ? b.basis : fill && typeof fill === 'object' ? fill : null;
      // ① 행사 색: 배너 조건에 색이 없으면(행사 색을 넣기 전 회차) 근거(행사표)의 행사 색으로 (2026-12-14)
      const eventColors = b.slot === 'holiday' && !(b.related.colors || []).length && src && src.words ? src.words.colors || [] : [];
      const rq = eventColors.length ? { ...b.related, colors: eventColors } : b.related;
      const onSite = (id) => (id && byId[id] && byId[id].source === 'catalog' ? id : null);
      const made = onSite(window.BannerAgent.photoFabricId(b));
      let rel = relatedFromCatalog(rq === b.related ? b : { ...b, related: rq }, seasonFill, made ? b.photoFabric : null);
      if (!rel) continue;
      if (b.mine) rel = plainFirst(rel);
      const has = Boolean(src);
      // 근거 문장·이유에는 실제로 목록에 있는 소재만 (예: 목록에 펠트가 없으면 '펠트를 골랐어요'라고 쓰지 않는다, 2026-12-15)
      const relTexts = rel.ids.map((id) => byId[id]).filter(Boolean)
        .map((f) => [f.name, f.kind, f.blend, ...(f.patterns || []), ...(f.finishes || []), ...(f.features || []), ...(f.fibers || [])].join(' '));
      const inList = (m) => relTexts.some((t) => String(m).split(/\s+/).every((part) => t.includes(part)));
      const present = (rq.materials || []).filter(inList);
      const chosen = { ...rq, materials: present.length ? present : rq.materials || [], patterns: (rq.patterns || []).filter((x) => /무지/.test(x) || inList(x)) };
      const basis = { ...(src || {}), missing: !has, slot: b.slot, label: b.label || '', title: b.title || '', chosen, total: rel.ids.length, matched: rel.matched };
      // 사진 속 실제 원단 (2026-12-15): 지금 사이트에 있는 원단일 때만 맨 앞에. 글로만 그린 예전 배너는 골라 둔 '가장 비슷한 원단'을 맨 앞에
      const shown = made || onSite(window.BannerAgent.similarFabricId(b, basisFill, agentMeta && agentMeta.week));
      s.photo = shown ? { id: shown, kind: !made ? 'like' : s.image || s.photos ? 'drawn' : 'real' } : null;
      if (made && s.photo.kind === 'real') { // 그 원단으로 그린 사진이 하나도 없으면 원단의 실제 사진을 배너 사진으로
        s.fabricImg = byId[made].image;
        if (!b.mine) s.ai = { text: 'AI 생성 문구', title: '이 배너의 문구는 AI로 만들었어요. 사진은 원단의 실제 사진이에요' };
      }
      s.rel = rel;
      s.more = { ...s.more, basis, catalog: true };
      setLead(s, s.photo);
      changed = true;
    }
    arrangeMine(list);
    applyAds(list);
    return changed;
  }

  /** 목록·동그라미 맨 앞과 근거 칸에 보여 줄 원단을 정한다. lead: { id, kind } (kind 는 PHOTO_KINDS) | null */
  function setLead(s, lead) {
    const { rel } = s;
    s.photoId = lead ? lead.id : null;
    s.photoKind = lead ? lead.kind : '';
    const first = window.BannerAgent.photoFirst(rel.ids, rel.matched, s.photoId);
    const basis = { ...s.more.basis, photo: null, photoKind: '', photoExtra: false };
    if (lead) Object.assign(basis, { photo: lead.id, photoKind: lead.kind, photoExtra: first.extra });
    const reasons = lead && !rel.why[lead.id] ? { ...rel.why, [lead.id]: photoKind(lead.kind).why } : rel.why;
    s.more = first.ids.length ? { ...s.more, ids: first.ids, reasons, basis, photoExtra: first.extra } : null;
    s.swatches = first.ids.slice(0, 4).map((id) => byId[id]).filter(Boolean);
    s.swatchLabel = lead ? `${photoKind(lead.kind).tag} · 관련 원단` : '이 배너와 관련된 원단';
  }

  const storeIdOf = (id) => (byId[id] || {}).storeId;
  /** 주제에 맞는 배너가 없는 광고 가게가 보여 줄 원단: 팔고 있는 원단을 추천순으로 ('새로 들어온 원단' 배너에서는 새 원단 먼저) */
  const storeFabrics = (slot, storeId) => {
    const mine = catalog.fabrics.filter((f) => f.storeId === storeId && !f.soldOut && byId[f.id]).sort((a, b) => a.rank - b.rank);
    return (slot === 'new' ? [...mine.filter((f) => f.isNew), ...mine.filter((f) => !f.isNew)] : mine).map((f) => f.id);
  };
  /** 광고 가게를 어느 배너에 둘지. 조건에 맞는 원단(목록 앞 matched 개)만 광고 원단으로, 뒤의 '비슷한 원단'은 쓰지 않는다 (리뷰 2026-12-15) */
  function placeAds(ads, list) {
    const pool = list.filter((s) => s.more && s.more.catalog && s.more.basis && !s.memorial).sort((a, b) => a.at - b.at); // 배너 순서가 사람마다 달라도 광고 자리는 같게
    // photo: 실제 원단을 보고 그린 사진의 원단 → 그 원단의 가게 광고는 그 배너로
    const drawn = (s) => (s.photo && s.photo.kind !== 'like' && s.rel.ids.slice(0, s.rel.matched).includes(s.photo.id) ? s.photo.id : null);
    const placed = window.KJAds.place(ads, pool.map((s) => ({ slot: s.more.basis.slot, ids: s.rel.ids, matched: s.rel.matched, photo: drawn(s), made: (s.more.banner.photoFabric || {}).ad || null })), storeIdOf, storeFabrics);
    return { pool, placed };
  }

  /** 오늘 광고 중인 가게를 배너에 붙인다 (s.ad). 맞는 원단이 없는 가게는 adsFront('가게 둘러보기' 맨 앞) */
  function applyAds(list) {
    for (const s of list) { s.ad = null; if (s.rel && s.more) setLead(s, s.photo); }
    adsFront = [];
    if (!window.KJAds || !adsNow.ads.length || catalogState !== 'ready') return;
    const { pool, placed } = placeAds(adsNow.ads, list);
    for (const s of pool) {
      const p = placed.bySlot[s.more.basis.slot];
      if (!p) continue;
      const short = shortStore(p.ad.storeName);
      s.ad = {
        storeId: p.ad.storeId, store: p.ad.storeName, short, ids: p.ids,
        swatches: p.ids.map((id) => byId[id]).filter(Boolean),
        // 권은 배너 주제에 맞춰 짧게 추천 (2026-12-17 사용자), 주인공은 가게. 말은 kj-ads.js 의 adSay
        bubble: window.KJAds.adSay(p.loose ? '' : s.more.basis.slot, short), // 주제에 맞는 원단이 아니면 주제를 말하지 않는다
        loose: Boolean(p.loose),
      };
      if (!p.loose) setLead(s, window.KJAds.lead(s.photo, s.ad, storeIdOf)); // 상상해서 그린 사진이면 근거 칸·동그라미 1번도 광고 가게 원단으로 (2026-12-15 사용자)
    }
    adsFront = placed.front;
    renderStores(); // 맞는 배너가 없는 광고 가게를 '가게 둘러보기' 맨 앞에
  }

  /* ── 근거 칸: 배너마다 '왜 이 원단인가' (배너 에이전트 current.json 의 basis) ─────────────────────────────── */
  // 2026-12-14 사용자 요청 "모든 칸에 근거칸". 에이전트가 근거를 싣기 전에 만든 배너에도, 그 칸을 어떻게 고르는지와 배너가 정한 조건은 보여 준다
  const VIA_TEXT = {
    runway: '서울패션위크 컬렉션',
    news: '패션 기사',
    'news-words': '패션 기사 제목',
    search: 'AI 웹 검색으로 찾은 기사·컬렉션 리뷰',
    market: '최근 서문시장에 새로 들어온 원단',
  };
  const SLOT_HOW = {
    holiday: '다가오는 공휴일·기념일·학교 행사를 달력에서 보고, 행사표에 적어 둔 원단으로 고르는 칸이에요.',
    season: '계절표에 이번 계절 원단으로 정해 둔 것 중에서 고르는 칸이에요.',
    diy: '계절 만들기 목록에서 회차마다 하나씩 돌아가며 소개하는 칸이에요.',
    baby: '계절표에 아기 옷·소품용으로 정해 둔 부드러운 원단으로 고르는 칸이에요.',
    trend: '패션 기사·AI 웹 검색·서울패션위크 컬렉션에서 본 트렌드로 고르는 칸이에요.',
    search: '사이트에서 손님이 최근 많이 찾은 단어로 고르는 칸이에요.',
    new: '최근 4주 안에 가게에 새로 들어온 원단을 소개하는 칸이에요.',
  };
  const lastHangul = (w) => { const s = String(w); const c = s.charCodeAt(s.length - 1) - 0xac00; return c >= 0 && c < 11172 ? c : -1; };
  const eulReul = (w) => (lastHangul(w) % 28 > 0 ? '을' : '를');
  const ieYo = (w) => (lastHangul(w) % 28 > 0 ? '이에요' : '예요');
  const euroRo = (w) => { const c = lastHangul(w) % 28; return c > 0 && c !== 8 ? '으로' : '로'; };
  const eunNeun = (w) => (lastHangul(w) % 28 > 0 ? '은' : '는');
  /** 트렌드 단어 중 계절표에서 온 것이 소재인지 색인지 무늬인지 (문장에 맞게) */
  const seasonKind = (b) => {
    const w = b.words || {};
    const kinds = [['materials', '원단'], ['colors', '색'], ['patterns', '무늬']].filter(([k]) => (b.fromSeason || []).some((x) => (w[k] || []).includes(x))).map(([, n]) => n);
    return kinds.length ? kinds.join('·') : '단어';
  };
  const SKIP_WHY = { recent: '지난 회차에 이미 소개해서', season: '철이 지나서', other: '이번 회차 다른 배너와 원단이 겹쳐서' };
  const mdText = (d) => { const [m, day] = String(d).slice(-5).split('-').map(Number); return m && day ? `${m}월 ${day}일` : ''; };
  const chipsRow = (label, arr, on = '') => (arr && arr.length ? `<div class="mb-words"><span>${label}</span>${arr.map((x) => `<em${x === on ? ' class="is-on"' : ''}>${esc(x)}</em>`).join('')}</div>` : '');
  /** 원단 성질: 이 원단을 왜 고르는지 사는 사람이 알 수 있게 (일반적인 원단 지식, 2026-12-15 사용자 "진짜 근거되는 문장") */
  const MATERIAL_WHY = [
    [/^체크기모$/, '체크무늬에 기모 가공을 더한 원단이라 따뜻하고, 체크는 연말 분위기를 내는 대표 무늬예요.'],
    [/^기모$/, '표면을 긁어 잔털을 일으킨 원단이라 촉감이 부드럽고, 털 사이 공기층 덕분에 따뜻해요.'],
    [/플란넬/, '살짝 기모해 부드럽고 따뜻해서 겨울 셔츠·잠옷·식탁보에 많이 써요.'],
    [/펠트/, '실로 짜지 않고 섬유를 눌러 만든 원단이라 잘라도 올이 풀리지 않아, 장식·소품을 바느질 적게 만들 수 있어요.'],
    [/플리스/, '가볍고 따뜻하며 빨리 말라서 넥워머·담요·겨울 소품에 좋아요.'],
    [/극세사/, '아주 가는 실로 만들어 촉감이 매끄럽고 포근해서 담요·수면 용품에 많이 써요.'],
    [/누빔/, '두 겹 사이에 솜을 넣고 박아 도톰하고 따뜻해서 이불·방석·조끼에 좋아요.'],
    [/뽀글이|부클|시어링/, '양털처럼 곱슬한 털이 공기를 품어 따뜻하고, 보기만 해도 겨울 느낌이 나요.'],
    [/^울혼방$/, '울에 다른 섬유를 섞어 울의 따뜻함은 살리고 관리는 쉬워요.'],
    [/^울$|모직/, '양모 원단이라 보온성이 좋고 모양이 잘 잡혀 코트·재킷 같은 겨울 겉옷에 써요.'],
    [/멜톤/, '울을 촘촘하게 다져 바람이 잘 통하지 않아 코트 원단으로 많이 써요.'],
    [/코듀로이|골덴/, '세로 골이 도드라진 도톰한 원단이라 가을·겨울 바지·가방에 많이 써요.'],
    [/벨루어|벨로아|벨벳/, '짧은 잔털이 촘촘하게 서 있어 촉감이 보드랍고 은은한 윤기가 나요.'],
    [/새틴/, '광택이 있고 매끄러워 망토·드레스 같은 의상에 많이 써요.'],
    [/방수천/, '물이 스며들지 않게 가공해 우산 커버·파우치에 써요.'],
    [/린넨/, '바람이 잘 통하고 빨리 말라 더운 철 옷·커튼에 좋아요.'],
    [/거즈/, '성글게 짜 가볍고 바람이 잘 통해 손수건·아기 용품에 좋아요.'],
    [/캔버스|옥스포드/, '두껍고 튼튼해서 가방·의자 커버처럼 힘을 받는 물건에 좋아요.'],
    [/^면/, '바느질이 쉽고 빨래가 편해 처음 만드는 소품에도 좋아요.'],
  ];
  const materialWhy = (m) => { const t = squash(m); const r = MATERIAL_WHY.find(([re]) => re.test(t)); return r ? r[1] : ''; };
  /** 배너가 고른 원단마다 왜 이 원단인지 (최대 3개) */
  const whyList = (mats) => {
    const rows = [...new Set((mats || []).filter(Boolean))].map((m) => [m, materialWhy(m)]).filter(([, t]) => t).slice(0, 3);
    return rows.length ? `<ul class="mb-why">${rows.map(([m, t]) => `<li><b>${esc(m)}</b>${esc(t)}</li>`).join('')}</ul>` : '';
  };
  const iGa = (w) => (lastHangul(w) % 28 > 0 ? '이' : '가');
  const dotJoin = (a, n = 3) => esc((a || []).filter(Boolean).slice(0, n).join('·'));
  const nowMonth = () => new Date().getMonth() + 1;
  /** 칸마다 근거 문장(lead: 사실 → 그래서 이 원단)·원단 이유(body)·오른쪽 낱말(chips)·작은 알림(note) */
  function basisParts(b) {
    const w = b.words || {};
    const ch = b.chosen || {};
    const mats = (ch.materials || []).filter(Boolean);
    const matText = dotJoin(mats);
    if (b.missing) { // 근거 자료가 아직 안 실린 배너: 칸 고르는 방법 + 배너가 정한 조건
      const how = b.slot === 'search' && /이맘때/.test(b.label) ? '손님 검색 자료가 없거나 오래돼서, 이맘때 많이 쓰는 계절 원단으로 고른 칸이에요.'
        : b.slot === 'new' && /최근 들어온/.test(b.label) ? '최근 4주 안에 새로 들어온 원단이 적어서, 가장 최근에 들어온 원단으로 만든 칸이에요.'
        : b.slot === 'new' && /이번에 소개하는/.test(b.label) ? '철에 맞는 원단을 3일마다 바꿔 가며 소개하는 칸이에요.'
        : SLOT_HOW[b.slot] || '';
      return {
        lead: esc(how),
        body: whyList(mats),
        chips: chipsRow('소재', ch.materials) + chipsRow('무늬', (ch.patterns || []).filter((p) => !/무지/.test(p))) + chipsRow('용도', ch.uses),
        note: '이번 회차 배너에는 아직 자세한 근거 자료가 실려 있지 않아요. 함께 적은 소재·무늬·용도는 배너를 만들 때 정한 원단 조건이에요.',
      };
    }
    const seen = (b.runwaySeen ? `<blockquote class="mb-seen"><p><strong>${esc(b.runway || '서울패션위크')} 컬렉션에서 본 것</strong>${esc(b.runwaySeen)}</p>
          <p class="mb-note">컬렉션 일부를 보고 정리한 글이에요. 런웨이 사진은 서울패션위크 이용약관(이미지 복제 금지)에 따라 싣지 않고 출처 링크만 달아요.</p></blockquote>` : '');
    if (b.slot === 'trend' && b.backfill === 'trend') { // 트렌드 단어마다 어디서 왔는지 (그날 웹 검색 기사 주소는 저장되지 않음)
      const rw = b.fromRunway || [];
      const no = b.unsourced || [];
      const noText = no.join('·');
      const look = [...(ch.materials || []), ...(ch.patterns || []).filter((x) => !/무지/.test(x))].filter((x) => rw.includes(x));
      return {
        lead: rw.length
          ? `<strong>${esc(b.runway || '서울패션위크')}</strong> 무대에 <strong>${dotJoin(rw, 4)}</strong>${rw.length > 4 ? ' 등' : iGa(rw[rw.length - 1])}${rw.length > 4 ? '이' : ''} 나왔어요. 그래서 ${look.length ? `<strong>${dotJoin(look)}</strong> 원단` : '이 배너의 원단'}을 골랐어요.`
          : '이 배너의 트렌드 단어는 서울패션위크 컬렉션에서 찾지 못했어요.',
        body: seen + whyList(mats)
          + ((b.fromSeason || []).length ? `<p class="mb-summary">${esc(b.fromSeason.join('·'))}${eunNeun(b.fromSeason[b.fromSeason.length - 1])} 컬렉션이 아니라 ${esc(b.season || '')}에 많이 쓰는 ${seasonKind(b)}${euroRo(seasonKind(b))} 더했어요.</p>` : ''),
        chips: chipsRow('서울패션위크', rw) + chipsRow(`${b.season || ''} 원단`, b.fromSeason) + chipsRow('출처 확인 못 함', no),
        note: no.length ? `${noText}${eunNeun(noText)} 이번 회차 웹 검색에서 고른 단어일 수 있지만, 검색으로 찾은 기사 주소가 남아 있지 않아 출처를 보여 드릴 수 없어요.` : '',
      };
    }
    if (b.slot === 'trend') {
      const from = b.via === 'runway' ? `<strong>${esc(b.runway || '서울패션위크')}</strong> 컬렉션` : `<strong>${esc(VIA_TEXT[b.via] || '트렌드 자료')}</strong>`;
      const trendWords = [...(w.colors || []).slice(0, 2), ...(w.materials || []).slice(0, 2), ...(w.patterns || []).slice(0, 1)];
      return {
        lead: b.via === 'season'
          ? `이번 회차는 트렌드 자료를 찾지 못해, ${esc(b.season || '이번 계절')}에 많이 쓰는 ${matText ? `<strong>${matText}</strong>` : '원단'}${euroRo(matText || '원단')} 골랐어요.`
          : `${from}에서 ${trendWords.length ? `<strong>${dotJoin(trendWords, 5)}</strong>${eulReul(trendWords[trendWords.length - 1])}` : '이번 시즌 색·소재를'} 봤어요. 그래서 ${matText ? `<strong>${matText}</strong> 원단` : '이 배너의 원단'}을 골랐어요.${b.runway && b.via !== 'runway' ? ` ${esc(b.runway)} 컬렉션도 함께 참고했어요.` : ''}`,
        body: seen + (b.summary && b.via !== 'runway' && b.via !== 'season' ? `<p class="mb-summary">${esc(b.summary)}</p>` : '') + whyList(mats),
        chips: chipsRow('색', w.colors) + chipsRow('소재', w.materials) + chipsRow('무늬', w.patterns),
      };
    }
    if (b.slot === 'holiday') {
      const ev = `<strong>${esc(b.event || '')}</strong>`;
      // 남은 날은 보는 날 기준 (배너를 만든 날 기준 daysLeft 는 하루하루 틀려진다)
      const today = new Date(); today.setHours(0, 0, 0, 0);
      const left = b.date ? Math.round((new Date(`${b.date}T00:00:00`) - today) / 86400000) : null;
      const when = b.date && left > 0 ? `${ev}(${mdText(b.date)})까지 <strong>${left}일</strong> 남았어요.`
        : b.date && left === 0 ? `오늘이 ${ev}(${mdText(b.date)})예요.`
        : b.period ? `${mdText(b.period.from)}부터 ${mdText(b.period.to)}까지는 ${ev} 때예요.` : `${ev}${ieYo(b.event || '')}.`;
      // '크리스마스 색'처럼 짧은 행사 이름은 그대로, '봄맞이 집 꾸미기'처럼 긴 이름은 '어울리는 색'
      const short = String(b.event || '').split('·')[0];
      const colors = (w.colors || []).length ? `${/\s/.test(short) || !short ? '어울리는' : esc(short)} 색(<strong>${dotJoin(w.colors)}</strong>)이 들어간 ` : '';
      const lead = `${when} 그래서 ${b.early ? '미리 준비하실 수 있게 ' : ''}${colors}${matText ? `<strong>${matText}</strong>` : '어울리는 원단'}${eulReul(matText || '원단')} 골랐어요.`;
      return {
        lead,
        body: whyList(mats) + ((w.colors || []).length ? `<p class="mb-summary">같은 원단이면 ${dotJoin(w.colors)} 색이 들어간 원단을 앞에 놓았어요.</p>` : ''),
        chips: chipsRow('행사 원단', w.materials) + chipsRow('행사 색', w.colors),
        note: (b.sources || []).length ? '공휴일·기념일 날짜는 한국천문연구원 특일 정보에서 받아요.' : '',
      };
    }
    if (b.slot === 'season') {
      const thick = b.thickness === '두꺼움' ? '도톰하고 따뜻한 ' : b.thickness === '얇음' ? '얇고 시원한 ' : '';
      const m = nowMonth();
      const inSeason = (b.months || []).includes(m);
      return {
        lead: `${inSeason ? `지금(${m}월)은` : '곧'} <strong>${esc(b.season || '')}</strong>${inSeason ? '이에요' : '이 와요'}. 그래서 ${thick}${matText ? `<strong>${matText}</strong>` : '계절 원단'}${eulReul(matText || '원단')} 골랐어요.`,
        body: whyList(mats) + (!inSeason && b.leadDays ? `<p class="mb-summary">계절이 바뀌기 ${b.leadDays}일 전부터 다음 계절 원단을 미리 보여 드려요.</p>` : ''),
        chips: chipsRow(`${b.season || ''} 원단`, w.materials) + chipsRow('색', (w.colors || [])) + chipsRow('무늬', (w.patterns || []).filter((x) => !/무지/.test(x))) + chipsRow('두께', b.thickness ? [b.thickness] : []),
      };
    }
    if (b.slot === 'diy') {
      const tools = (w.materials || []).length ? w.materials : mats;
      return {
        // 만들기 이름이 빈 회차(2026-12-14 회차)는 '이번 회차 만들기는 예요'로 깨지지 않게 계절 소품 만들기로 (2026-12-23)
        lead: `${b.project ? `이번 회차 만들기는 <strong>${esc(b.project)}</strong>${ieYo(b.project)}.` : `이번 회차는 <strong>${esc(b.season ? `${b.season} ` : '')}소품 만들기</strong>예요.`} 그래서 재료로 쓰기 좋은 ${matText ? `<strong>${matText}</strong>` : '원단'}${eulReul(matText || '원단')} 골랐어요.`,
        body: whyList(mats.length ? mats : tools),
        chips: chipsRow('만들기 목록', b.choices, b.project) + chipsRow('재료', tools),
      };
    }
    if (b.slot === 'baby') {
      const avoid = (ch.avoid || []).filter(Boolean);
      return {
        lead: `아기 피부에 바로 닿는 원단이라, 부드러운 ${matText ? `<strong>${matText}</strong>` : '원단'}${eulReul(matText || '원단')} 골랐어요.${avoid.length ? ` 피부에 거칠 수 있는 <strong>${dotJoin(avoid)}</strong> 등은 목록에서 뺐어요.` : ''}`,
        body: whyList(mats),
        chips: chipsRow(`${b.season || ''} 아기 원단`, w.materials) + chipsRow('뺀 것', avoid),
      };
    }
    if (b.slot === 'search' && b.via === 'mine') {
      // 주문한 원단도 센다 (2026-12-24 사용자): '3번 찾고 1번 주문했어요'
      const ord = b.ordered || 0, sought = (b.count || 0) - ord;
      const did = ord && sought > 0 ? `<strong>${won(sought)}번</strong> 찾고 <strong>${won(ord)}번</strong> 주문했어요`
        : ord ? `<strong>${won(ord)}번</strong> 주문했어요` : `<strong>${won(b.count)}번</strong> 찾았어요`;
      const chip = (t) => (t.ordered ? `${t.word} ${won(t.count)}번 (주문 ${won(t.ordered)})` : `${t.word} ${won(t.count)}번`);
      const anyOrder = (b.top || []).some((t) => t.ordered) || ord > 0;
      return {
        lead: `${esc(b.who)}이 <strong>‘${esc(b.word)}’</strong>${eulReul(b.word)} ${did}. 그래서 이 칸은 ${esc(b.who)}에게만 ${esc(b.word)} 원단으로 보여 드려요.`,
        body: whyList(((b.chosen || {}).materials || [b.word]).slice(0, 3)),
        chips: chipsRow(anyOrder ? '내가 찾고 주문한 것' : '내가 찾은 것', (b.top || []).map(chip), chip({ word: b.word, count: b.count, ordered: ord })),
        note: '로그인한 내 검색창·견적 도우미에서 찾은 횟수와 최근 60일 동안 주문한 원단을 함께 셌어요. 다른 사람에게는 보이지 않아요.',
      };
    }
    if (b.slot === 'search') {
      if (b.via === 'season') {
        return { lead: `손님 검색 자료가 없거나 오래돼서, 이맘때(${esc(b.season || '')}) 많이 쓰는 <strong>‘${esc(b.word || '')}’</strong>${euroRo(b.word || '')} 골랐어요.`, body: whyList([b.word]), chips: chipsRow('소재', w.materials) };
      }
      const weeks = b.weeks || [];
      const counts = b.counts || [];
      const skipped = (b.rank || 1) > 1 ? (b.skipped || []) : [];
      const why = [...new Set(skipped.map((x) => x.why))].map((k) => {
        const ws = skipped.filter((x) => x.why === k).map((x) => `‘${esc(x.word)}’`).join('·');
        return `${ws}${eunNeun(ws.replace(/[‘’]/g, ''))} ${SKIP_WHY[k] || SKIP_WHY.other} 건너뛰었어요.`;
      }).join(' ');
      const first = counts[0];
      const last = counts[counts.length - 1];
      const trendText = counts.length > 1 ? `최근 ${counts.length}주 동안 <strong>‘${esc(b.word || '')}’</strong> 검색이 ${won(first)}회에서 <strong>${won(last)}회</strong>로 ${last > first ? '늘었어요' : last < first ? '줄었지만 여전히 많아요' : '꾸준해요'}` : `<strong>‘${esc(b.word || '')}’</strong>${eulReul(b.word || '')} 많이 찾았어요`;
      return {
        lead: `${trendText}${(b.rank || 1) > 1 ? ` (검색 ${b.rank}위)` : ' (검색 1위)'}. 그래서 ${esc(b.word || '')} 원단을 모았어요.${why ? ` 더 많이 찾은 ${why}` : ''}`,
        body: (weeks.length ? `<p class="mb-summary">주별 검색 수 (${mdText(weeks[0])} 주 → ${mdText(weeks[weeks.length - 1])} 주): ${counts.map((c) => won(c)).join(' → ')}회</p>` : '') + whyList([b.word]),
        chips: chipsRow('검색 순위', (b.top || []).map((t) => `${t.word} ${won(t.count)}회`), `${b.word} ${won(last || 0)}회`),
        note: b.demo ? '지금 검색 숫자는 시연용으로 만든 숫자예요. 실제 서비스에서는 사이트 검색 기록을 주마다 세요.' : '',
      };
    }
    if (b.slot === 'new' && (b.via === 'intro' || /이번에 소개하는/.test(b.label))) { // 입고 날짜 자료가 없어 '새로 들어온'이라고 하지 않는 회차 (2026-12-15)
      return { lead: `서문시장 가게의 원단 500가지 중에서 이번에는 ${matText ? `<strong>${matText}</strong>` : '원단'}${eulReul(matText || '원단')} 골라 소개해요. 3일마다 다른 원단을 소개해요.`, body: whyList(mats), chips: chipsRow('소개하는 소재', mats) };
    }
    if (b.slot === 'new') {
      const span = (b.days || 28) % 7 ? `${b.days}일` : `${(b.days || 28) / 7}주`;
      return {
        lead: b.stale ? `최근 ${span} 안에 새로 들어온 원단이 적어서, 가장 최근에 들어온 원단 ${won(b.count || 0)}가지 중 ${matText ? `<strong>${matText}</strong>` : '원단'}${eulReul(matText || '원단')} 소개해요.`
          : b.count ? `최근 ${span} 안에 가게에 원단 <strong>${won(b.count)}가지</strong>가 새로 들어왔어요. 그중 ${matText ? `<strong>${matText}</strong>` : '원단'}${eulReul(matText || '원단')} 소개해요.`
          : `이번 회차 새 원단 칸에서는 ${matText ? `<strong>${matText}</strong>` : '원단'}${eulReul(matText || '원단')} 소개해요.`, // 들어온 원단 수가 0으로 실린 회차: '0가지가 새로 들어왔어요'라고 하지 않게 (2026-12-23)
        body: whyList(mats),
        chips: chipsRow('새로 들어온 소재', w.materials),
        note: b.demo ? '입고일은 배너 에이전트의 시연용 원단 자료에서 봤어요. 아래 목록은 원단 500가지에서 같은 소재를 모은 거예요.' : '',
      };
    }
    return { lead: esc(SLOT_HOW[b.slot] || '') };
  }
  /** 근거 칸 안 '사진 속 원단' 한 줄: 배너 사진을 만든 실제 원단과 누르면 그 원단 */
  function basisPhotoHTML(f, slot, kind, intro = false) {
    if (!f) return '';
    return `
        <div class="mb-photo">
          ${f.image ? `<img src="${esc(f.image)}" alt="" width="72" height="72">` : ''}
          <p><span class="photo-tag">${photoKind(kind).tag}</span> <b>${esc(f.name)}</b> · ${esc(f.shop)}<small>${photoKind(kind).title}.${slot === 'new' && !f.isNew && !intro ? ' 소재에 맞춰 고른 원단이고, 이번에 새로 들어온 원단은 아니에요.' : ''}</small></p>
          <button class="btn btn-line btn-sm" type="button" data-open="${esc(f.id)}">이 원단 보기</button>
        </div>`;
  }

  /** 이 배너가 왜 이 자리(맨 앞·3번째…)에 나오는지 (2026-12-23 사용자). b.order 는 arrangeMine 이 채운다.
   *  내 검색으로 순서가 바뀌었으면 그 까닭, 아니면 칸의 주제(행사·계절…)로 → { q, text, hint } | null */
  function orderParts(b) {
    const o = b.order;
    if (!o || !o.n) return null;
    const q = o.n === 1 ? '왜 맨 앞에?' : `왜 ${o.n}번째?`;
    const who = esc(o.who || '회원님');
    const front = o.n === 1 ? '맨 앞에' : '앞쪽에';
    const a = b.ahead || {};
    const before = o.n <= 2 ? front : '관련 없는 배너보다 앞에'; // 5번째인데 '앞쪽에'라고 하지 않게
    const found = o.ordered ? '찾거나 주문한' : '찾은'; // 주문한 원단도 센다 (2026-12-24)
    if (o.by === 'mine') return { q, text: `${who}이 직접 ${o.ordered ? '찾고 주문한' : '찾은'} 원단으로 만든 배너라 ${front} 보여 드려요.` };
    if (o.by === 'ahead' && a.topic) return { q, text: `${who}이 <strong>‘${esc(a.topic)}’</strong>${eulReul(a.topic)} 자주 ${o.ordered ? '찾거나 주문해서' : '찾아서'} ${before} 보여 드려요.` };
    if (o.by === 'ahead' && a.fabric) {
      const word = `${who}이 ${found} <strong>‘${esc(a.fabric)}’</strong> 원단`;
      const text = !(a.has && a.of) ? `${word}이 들어 있어서`
        : a.has === a.of ? `이 배너 원단 ${won(a.of)}개가 모두 ${word}이라`
        : `이 배너 원단 ${won(a.of)}개 중 <strong>${won(a.has)}개</strong>가 ${word}이라`;
      return { q, text: `${text} ${before} 보여 드려요.`, hint: o.n > 2 ? `${found} 원단이 많이 든 배너일수록 앞에 와요.` : '' };
    }
    if (o.by === 'away') return { q, text: `${who}이 ${found} 원단과 관련이 적어서, 관련 있는 배너 다음에 보여 드려요.` };
    // 내 검색과 상관없는 순서: 칸의 주제로
    const season = esc(b.season || '');
    const m = nowMonth();
    const near = o.n <= 2 ? front : '이 자리에';
    const text = b.slot === 'holiday' ? `날짜에 맞춰 준비해야 하는 <strong>행사</strong> 배너라 ${near} 보여 드려요.`
      : b.slot === 'season' && season && (b.months || []).length && !(b.months || []).includes(m) ? `곧 <strong>${season}</strong>${iGa(b.season)} 와서 미리 보시라고 ${near} 보여 드려요.`
      : b.slot === 'season' ? `지금 ${season ? `<strong>${season}</strong>에` : '이 계절에'} 바로 쓰는 원단이라 ${near} 보여 드려요.`
      : b.slot === 'diy' ? `${season ? `${season}에 ` : ''}만들기 좋은 소품을 소개하는 배너예요.`
      : b.slot === 'baby' ? `${season ? `${season} ` : ''}아기 옷·소품 원단을 소개하는 배너예요.`
      : b.slot === 'trend' ? '요즘 유행하는 색·소재를 소개하는 배너예요.'
      : b.slot === 'search' && (b.via === 'season' || /이맘때/.test(b.label || '')) ? '이맘때 많이 쓰는 원단을 소개하는 배너예요.'
      : b.slot === 'search' ? '다른 손님들이 요즘 많이 찾는 원단을 소개하는 배너예요.'
      : b.slot === 'new' && (b.via === 'intro' || /이번에 소개하는/.test(b.label || '')) ? '이번에 고른 원단을 소개하는 배너예요.'
      : b.slot === 'new' ? '새로 들어온 원단을 소개하는 배너예요.'
      : `‘${esc(b.label || '이번 주')}’ 배너예요.`;
    const hint = o.login === 'searched' ? `${o.ordered ? '찾아보거나 주문한' : '찾아본'} 원단과 맞는 배너가 없어서 정해진 순서대로 보여 드려요.`
      : o.login === 'empty' ? '아직 찾아보거나 주문한 원단이 없어서 정해진 순서예요. 원단을 찾아보거나 주문하면 그 원단이 든 배너가 앞으로 와요.'
      : '지금은 모두에게 같은 순서예요. 로그인하고 원단을 찾아보거나 주문하면 그 원단이 든 배너가 앞으로 와요.';
    return { q, text, hint };
  }

  function basisHTML(b) {
    const parts = basisParts(b);
    const order = orderParts(b);
    const ch = b.chosen || {};
    const picked = [...(ch.materials || []), ...(ch.patterns || []).filter((p) => !/무지/.test(p))].filter(Boolean);
    const what = picked.length ? esc(picked.join('·')) : (ch.uses || []).length ? `${esc(ch.uses.join('·'))} 용도` : '';
    const total = won(b.total || 0);
    const pick = b.matched === 0 && what
      ? `서문시장 가게 5곳의 원단 500가지에는 ${what} 원단이 없어서, 같은 철에 많이 쓰는 비슷한 원단 <strong>${total}개</strong>를 모았어요.`
      : `이 배너는 ${what ? `${what}${eulReul(what)} 기준으로 ` : ''}서문시장 가게 5곳의 원단 500가지 중 <strong>${total}개</strong>를 모았어요.${b.matched < b.total ? ' 맞는 원단이 적어서 비슷한 원단도 함께 넣었어요.' : ''} 원단마다 ‘추천 이유’에 맞은 조건을 적어 두었어요.`;
    const plus = b.photoExtra ? ' 여기에 사진 속 원단 1개를 더 놓았어요.' : '';
    const srcs = (b.sources || []).filter((x) => x && /^https?:\/\//.test(x.url || ''));
    return `
      <div class="mb-text">
        <p class="mb-kicker"><img class="mb-kwon" src="images/kwon/kwon-face.webp" alt="" width="36" height="36"><span>디자이너 권이 알려 드려요 · ${esc(b.label || '이번 주 배너')}</span></p>
        <h3 class="mb-title">‘${esc(b.title || '')}’ 배너는 이렇게 골랐어요</h3>
        <p class="mb-lead mb-qa"><span class="mb-q">왜 이 원단?</span><span>${parts.lead || ''}</span></p>
        ${order ? `<p class="mb-order mb-qa"><span class="mb-q">${order.q}</span><span>${order.text}${order.hint ? `<small>${esc(order.hint)}</small>` : ''}</span></p>` : ''}
        ${basisPhotoHTML(b.photo ? byId[b.photo] : null, b.slot, b.photoKind, /이번에 소개하는/.test(b.label || ''))}
        ${parts.body || ''}
        ${parts.note ? `<p class="mb-note">${esc(parts.note)}</p>` : ''}
        ${b.ad ? `<p class="mb-ad"><span class="ad-tag" title="${AD_TITLE}">광고</span> ${esc(b.ad.store)} 원단 ${b.ad.count}개를 맨 앞에 놓았어요. 광고 원단도 이 배너 조건에 맞는 원단이에요.</p>` : ''}
      </div>
      <div class="mb-side">
        ${parts.chips || ''}
        <p class="mb-pick">${pick}${plus}</p>
        ${srcs.length ? `<details class="mb-sources"><summary>출처 ${srcs.length}개 보기</summary><ul>${srcs.map((x) => `<li><a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.title || x.url)}</a></li>`).join('')}</ul></details>` : ''}
      </div>`;
  }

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
        s.room = s.look; // 사진을 그릴 때의 배치 (글 자리를 비운 쪽)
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
    agentMeta = { week: agent.week || '', updatedAt: agent.updatedAt || '' };
    useCatalogForSlides(agent.slides); // 관련 원단은 원단 실제데이터 500개에서 (2026-12-14)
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

  let heroShown = false;
  let agentSettled = false; // 배너 에이전트를 읽었거나 못 읽은 것이 정해졌나 (광고 위치를 관리자 화면에 알려 줄 때)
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
    })
    .finally(() => { agentSettled = true; });

  // 페이지를 열어 둔 동안에도 새 배너가 올라오면 바꾼다 (마우스를 올려 둔 동안은 다음 확인 때로 미룸)
  async function checkForNewBanners() {
    if (document.hidden || hold.hover || hold.why || hold.focus) return;
    const agent = await loadAgent().catch(() => null);
    if (!agent) return;
    const version = `${agent.source}|${agent.week}|${agent.updatedAt}`;
    if (version !== agentVersion) { useAgent(agent); render(); }
  }
  // 첫 화면을 열어 둔 채 관리자 화면에서 광고를 넣거나 끝내면, 이 창으로 돌아올 때 바로 바뀐다 (2026-12-17 사용자)
  async function checkForNewAds() {
    if (document.hidden || !window.KJAds || catalogState !== 'ready' || hero.dataset.source !== 'agent') return;
    const d = await window.KJAds.load();
    if (!d.today || JSON.stringify(d.ads) === JSON.stringify(adsNow.ads)) return; // 못 읽었으면(today 없음) 지금 광고 그대로
    adsNow = d;
    applyAds(slides);
    showSlide(current);
  }
  document.addEventListener('visibilitychange', checkForNewAds);
  if (CONFIG.bannerRefreshMs > 0) {
    setInterval(checkForNewBanners, CONFIG.bannerRefreshMs);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && agentVersion) checkForNewBanners(); });
  }

  /* ── 서버 장바구니·찜 (2026-12-15) ─────────────────────────────
     로그인한 손님이면 담기·찜을 /api/shop 에 저장한다 (마이페이지 장바구니·찜과 같은 목록).
     로그인 도구(window.KJ)는 kj-nav.js 가 나중에 불러오므로 생길 때까지 기다린다. */
  const SHOP = '/api/shop';
  let shopUser = null; // 로그인한 손님 (손님 계정일 때만)
  const serverCart = new Map(); // 원단 번호 → 담은 마
  const kjReady = new Promise((resolve) => {
    let tries = 0;
    const tick = () => {
      if (window.KJ && window.KJ.ready) resolve(window.KJ);
      else if (tries++ < 100) setTimeout(tick, 100);
      else resolve(null);
    };
    tick();
  });
  const shopCall = async (path, body, method, opts) => (await kjReady).api(SHOP + path, body, method, opts);
  function applyCartView(v) {
    serverCart.clear();
    for (const it of (v && v.items) || []) serverCart.set(it.product.id, it.qtyMa);
    if (shopUser) window.KJColors.keep(shopUser.id, [...serverCart.keys()]);
    updateCart();
  }
  function reflectLike(id) {
    for (const b of document.querySelectorAll(`[data-like="${CSS.escape(id)}"]`)) b.setAttribute('aria-pressed', String(liked.has(id)));
    if (dlg.open && pick && pick.id === id) syncPick();
  }
  function applyLikes(v) {
    const before = new Set(liked);
    liked.clear();
    for (const id of (v && v.productIds) || []) liked.add(id);
    for (const id of new Set([...before, ...liked])) reflectLike(id);
  }
  /** 담기·찜 전에: 로그인한 손님인지. 아니면 안내하고 null */
  async function needShopper() {
    const kj = await kjReady;
    if (!kj) { toast('로그인 기능을 불러오지 못했어요. 잠시 뒤 다시 해 주세요.'); return null; }
    const u = await kj.user().catch(() => null);
    if (!u) {
      toast('로그인하면 담고 찜할 수 있어요. 로그인 화면으로 갈게요.');
      setTimeout(() => kj.requireLogin(true), 1200);
      return null;
    }
    if (u.role !== 'customer') { toast('손님 계정으로 로그인해야 담고 찜할 수 있어요.'); return null; }
    shopUser = u;
    return u;
  }
  async function toggleLike(id) {
    if (!(await needShopper())) return;
    const on = !liked.has(id);
    on ? liked.add(id) : liked.delete(id);
    reflectLike(id);
    try {
      applyLikes(await shopCall(`/likes/${encodeURIComponent(id)}`, undefined, on ? 'PUT' : 'DELETE'));
      toast(on ? `${byId[id].name}을(를) 찜했어요. 마이페이지 찜 목록에 있어요.` : '찜을 풀었어요.');
    } catch (err) {
      on ? liked.delete(id) : liked.add(id);
      reflectLike(id);
      toast(err.message || '찜하지 못했어요. 잠시 뒤 다시 해 주세요.');
    }
  }
  /** 담기: 서버 장바구니는 '몇 마'를 정하는 방식이라, 이미 담은 만큼에 더한다 */
  async function addToCart(id, qty, color) {
    if (!(await needShopper())) return false;
    const f = byId[id];
    try {
      applyCartView(await shopCall('/cart')); // 장바구니 화면이나 다른 기기에서 바꾼 수량을 덮어쓰지 않게, 지금 담긴 양부터 다시 읽는다 (2026-12-15 점검)
      const next = Math.round(((serverCart.get(id) || 0) + qty) * 100) / 100;
      applyCartView(await shopCall(`/cart/${encodeURIComponent(id)}`, { qtyMa: next }, 'PUT'));
      const before = window.KJColors.get(shopUser.id, id);
      if (color) window.KJColors.set(shopUser.id, id, color);
      if (color && before && before !== color) { toast(`${f.name} ${next}마를 모두 ${color} 색으로 담았어요. 한 원단은 한 가지 색으로만 담겨요.`); return true; }
      toast(`${f.name}${color ? ` (${color})` : ''} ${qty}마를 장바구니에 담았어요${next !== qty ? ` (모두 ${next}마)` : ''}.`);
      return true;
    } catch (err) {
      toast(err.message || '장바구니에 담지 못했어요. 잠시 뒤 다시 해 주세요.');
      return false;
    }
  }
  // 들어올 때 로그인한 손님이면 서버의 장바구니 수와 찜을 불러온다
  (async () => {
    const kj = await kjReady;
    if (!kj) return;
    const u = await kj.user().catch(() => null);
    if (!u || u.role !== 'customer') return;
    shopUser = u;
    try { applyCartView(await shopCall('/cart', undefined, 'GET', { quiet: true })); } catch (err) {
      // 다른 곳에서 로그아웃해 풀린 로그인: 구경하던 손님을 로그인 화면으로 보내지 않고, 로그인 전 모습으로만 바꾼다
      if (err && err.status === 401 && !(await kj.user().catch(() => u))) { location.reload(); return; }
    }
    try { applyLikes(await shopCall('/likes', undefined, 'GET', { quiet: true })); } catch { /* 찜 표시는 누를 때 다시 맞춘다 */ }
  })();

  /* ── 찜 · 장바구니 · 문의 ─────────────────────────────── */
  const cartCount = $('#cart-count');
  const cartBtn = $('#cart-btn');
  function updateCart() {
    // 로그인한 손님은 서버 장바구니의 원단 수, 아니면 브라우저 안 예전 시연 원단 수
    const total = shopUser ? serverCart.size : [...cart.values()].reduce((a, b) => a + b, 0);
    cartCount.hidden = total === 0;
    cartCount.textContent = total;
    cartBtn.setAttribute('aria-label', `장바구니, 담은 원단 ${total}개`);
  }
  grid.addEventListener('click', (e) => {
    const like = e.target.closest('[data-like]');
    if (like) {
      const id = like.dataset.like;
      if (byId[id] && byId[id].source === 'catalog') { toggleLike(id); return; }
      liked.has(id) ? liked.delete(id) : liked.add(id);
      like.setAttribute('aria-pressed', String(liked.has(id)));
      toast(liked.has(id) ? `${byId[id].name}을(를) 찜했어요.` : '찜을 풀었어요.');
      return;
    }
    const add = e.target.closest('[data-add]');
    if (add) {
      const id = add.dataset.add;
      cart.set(id, (cart.get(id) || 0) + 1);
      updateCart();
      toast(`${byId[id].name} ${byId[id].unit}을(를) 장바구니에 담았어요.`);
      return;
    }
    const ask = e.target.closest('[data-ask]');
    if (ask) {
      const f = byId[ask.dataset.ask];
      talkTo(f, f.shop, 'ask');
      return;
    }
    // 원단 이름·'색 고르고 담기'·사진을 누르면 자세히 보기
    const open = e.target.closest('[data-open]');
    if (open) { openFabric(open.dataset.open); return; }
    const media = e.target.closest('.product-media');
    if (media && !e.target.closest('button')) openFabric(media.closest('.product-card').dataset.id);
  });
  // 배너 설명 상자의 '이 원단 보기' (사진 속 원단)
  for (const box of [basisBox, whyBox]) box.addEventListener('click', (e) => {
    const open = e.target.closest('[data-open]');
    if (open) openFabric(open.dataset.open);
  });
  cartBtn.addEventListener('click', () => {
    if (!cart.size) { toast('장바구니가 비어 있어요. 원단 사진 위의 ‘장바구니 담기’를 눌러 보세요.'); return; }
    const line = (key, n) => {
      const [id, ci] = key.split('#');
      const f = byId[id];
      return ci != null ? `${f.name} (${f.colors[ci]}) ${n}마` : `${f.name} ×${n}`;
    };
    const lines = [...cart].map(([key, n]) => line(key, n));
    const sum = [...cart].reduce((s, [key, n]) => s + byId[key.split('#')[0]].price * n, 0);
    toast(`${lines.join(', ')} · 합계 ${won(sum)}원`);
  });

  moreBtn.addEventListener('click', () => {
    state.limit = lastCount > state.limit ? state.limit + STEP : PAGE;
    render();
    if (state.limit === PAGE) goToFabrics();
  });

  /* 작품 게시판(js/works.js)에 넘기는 것: 원단 상세 창 열기, 원단 찾기, 오늘 광고 (2026-12-15) */
  let siteReady;
  let siteIsReady = false;
  window.KJSite = {
    ready: new Promise((r) => { siteReady = () => { siteIsReady = true; r(); }; }),
    openFabric: (id) => { if (byId[id]) openFabric(id); },
    fabric: (id) => byId[id] || null,
    store: (id) => storeById[id] || null,
    ads: () => adsNow.ads || [],
    /** 이 광고들이 지금 첫 화면 어디에 나오나 { 광고 번호: 배너 칸 | 'front' }. 배너·원단을 아직 읽는 중이면 null (관리자 화면이 물어봄, 2026-12-15) */
    adPlaces: (ads) => (window.KJAds && siteIsReady && agentSettled && catalogState === 'ready'
      ? window.KJAds.whereOf(placeAds(ads, hero.dataset.source === 'agent' ? slides : []).placed) : null),
    toast,
  };

  // 종류·가게·검색 페이지로 열렸으면 그 조건으로 시작
  if (NOW.page) {
    const h1 = { stores: '#stores-title', works: '#works-title' }[NOW.page] || '#trending-title';
    $(h1).setAttribute('role', 'heading'); $(h1).setAttribute('aria-level', '1'); // 배너의 큰 제목이 감춰지므로
    if (NOW.page !== 'fabrics') document.title = `${$(h1).textContent} · 큰장이음`;
    if (NOW.query) { state.query = NOW.query; searchInput.value = NOW.query; }
    if (NOW.cat) setCategory(NOW.cat, NOW.type);
  }
  render();
  loadMine();
  catalogReady.then(async (data) => {
    basisFill = await basisFillReady;
    if (!data || !Array.isArray(data.fabrics) || !data.fabrics.length) {
      catalogState = 'failed';
      console.warn('[큰장이음] 원단 자료(data/catalog.json)를 읽지 못해 예전 시연 원단을 보여 줘요.');
      render();
      siteReady();
      return;
    }
    useCatalog(data);
    catalogState = 'ready';
    adsNow = await adsReady; // 오늘 광고 (못 읽으면 광고 없이)
    if (NOW.store && storeById[NOW.store]) state.store = NOW.store;
    renderFilterBar();
    drawCatalog();
    siteReady();
    openFromHash();
    if (!new URLSearchParams(location.search).has('slot')) refreshFromDb(); // 관리자 비교 화면(칸 하나만, 한 번에 14개)에서는 읽지 않는다
  });

  // 위 메뉴 '손님 작품' 펼침 칸에 보일 작품 (2026-12-16 평가: 마지막 두 메뉴만 안 펼쳐짐)
  let menuWorks = [];
  fetch('data/works.json').then((r) => (r.ok ? r.json() : null)).then((d) => {
    menuWorks = (d && d.works) || [];
    if (catalog) $('#mega').innerHTML = window.KJMenu.panelHTML(window.KJMenu.columns(catalog).concat(window.KJMenu.extras(catalog, menuWorks)));
  }).catch(() => {});
  function useCatalog(data) {
    catalog = data;
    for (const s of data.stores) storeById[s.id] = s;
    for (const f of data.fabrics) byId[f.id] = catalogCard(f);
    catalogIds = data.fabrics.map((f) => f.id);
    CATS = data.categories;
    const open = $$('.mega-col.is-unfold').map((x) => x.dataset.col);
    $('#mega').innerHTML = window.KJMenu.panelHTML(window.KJMenu.columns(data).concat(window.KJMenu.extras(data, menuWorks)));
    $$('.mega-col').forEach((x) => { if (open.includes(x.dataset.col)) { x.classList.add('is-unfold'); $('.mega-toggle', x).setAttribute('aria-expanded', 'true'); } });
  }
  function drawCatalog() {
    // 배너가 먼저 왔으면 관련 원단·견본을 원단 500개에서 다시 고르고 배너를 다시 그린다
    const was = slides[current] && slides[current].slot;
    if (hero.dataset.source === 'agent' && useCatalogForSlides(slides)) {
      if (current) current = Math.max(0, slides.findIndex((s) => s.slot === was)); // 순서가 바뀌어도 보던 배너 그대로, 아직 첫 장이면 새 첫 장
      heroMedia.innerHTML = slides.map(picHTML).join('');
      heroSlides.innerHTML = slides.map((s, i) => slideHTML(s, i, slides.length)).join('');
      showSlide(current);
    } else if (hero.dataset.source === 'site') applyAds([]); // 기본 슬라이드: 광고 가게는 모두 가게 칸 맨 앞
    fitWhy();
    renderStores(); // 배너가 아직 없어도 가게 칸은 그린다 (배너가 오면 applyAds 가 다시 그림)
    render();
  }
  /** 품절·가격·숨기기·새로 올린 원단을 데이터베이스에서 읽어 얹는다 (js/kj-fabrics.js). 못 읽었거나 그대로면 화면도 그대로 */
  kjReady.then((kj) => (window.KJFabrics ? window.KJFabrics.loadStoreInfo(kj) : {})).then((got) => {
    if (!got || !Object.keys(got).length) return;
    storeInfo = got;
    if ($('#store-grid').childElementCount) renderStores();
  }).catch(() => {});

  async function refreshFromDb() {
    const got = window.KJFabrics ? await window.KJFabrics.refresh(await kjReady, catalog).catch(() => null) : null;
    if (!got) return;
    useCatalog(got.catalog);
    const on = new Set(catalogIds);
    for (const id of got.changed) if (!on.has(id)) delete byId[id]; // 숨긴 원단
    if (openGroup) closeFilter();
    drawCatalog();
    if (dlg.open && pick && got.changed.includes(pick.id)) { // 보고 있던 원단이 바뀌었으면 창도 새로
      if (byId[pick.id]) openFabric(pick.id); else dlg.close();
    } else if (!dlg.open) openFromHash(); // 새로 올린 원단 주소로 들어온 경우
  }
})();
