/* 큰장이음 — 상인 센터(/seller/)에 로그인과 실제 견적 화면을 이어요.
 * seller/index.html 은 손대지 않고(스크립트 한 줄만 추가) 이 파일이 덧붙여요.
 *   1) 상인으로 로그인했으면 '견적·주문' 칸의 시연용 예시를 감추고, 실제 견적 화면(/quote/merchant.html)을 그 자리에 넣어요.
 *   2) 로그인 전이면 예시는 그대로 두고 로그인 안내를 보여 줘요.
 *   3) 위쪽 '사장님 화면' 글 옆에 가게 이름과 로그아웃을 넣어요.
 *   4) 주소가 /seller/#quote 이면 '견적·주문' 칸을 바로 열어요.
 *   5) 상인으로 로그인했으면 '내 상품' 칸에 내 가게의 DB 상품을 보여 줘요 (품절 처리·숨기기는 서버에 저장돼요).
 *   6) 상인으로 로그인했으면 '상품 등록'에서 등록한 원단을 DB에 저장해요 (대표 사진은 thumbs 저장소에 올려요).
 */
(function () {
  'use strict';

  var KJSeller = {};
  var QUOTE_SRC = '/quote/merchant.html?embed=1';
  var LOGIN_URL = '/login/?next=' + encodeURIComponent('/seller/#quote');

  // 로그인 상태에 따라 '견적·주문' 칸에 무엇을 보여 줄지: 'live'(실제 화면) | 'login'(로그인 안내) | 'other'(상인이 아님)
  KJSeller.modeFor = function (user) {
    if (!user) return 'login';
    return user.role === 'merchant' && user.storeId ? 'live' : 'other';
  };

  // ── 내 상품 (DB) ─────────────────────────────────────────
  // 서버의 상품 한 줄 → '내 상품' 카드가 쓰는 값. 숨김이 품절보다 먼저예요.
  KJSeller.toMine = function (p, imgUrl) {
    var t = Date.parse(p.createdAt);
    return {
      db: true, id: p.id, name: p.name, intro: p.intro, blend: p.blend, material: p.material,
      widthCm: p.widthCm, sellUnitMa: p.sellUnitMa, pricePerMa: p.pricePerMa, inStock: p.inStock !== false,
      status: p.status === 'hidden' ? 'hide' : p.inStock === false ? 'out' : 'sale',
      created: isNaN(t) ? 0 : t, img: imgUrl || null,
    };
  };
  function thumbUrl(kj, path) {
    try {
      if (!path || !kj.sb || !kj.sb.storage) return null;
      var r = kj.sb.storage.from('thumbs').getPublicUrl(path);
      return (r && r.data && r.data.publicUrl) || null;
    } catch (e) { return null; }
  }
  // 내 가게 상품 전부(숨긴 것 포함). 서버가 로그인한 상인의 가게 것만 돌려줘요.
  KJSeller.loadMine = async function (kj) {
    var list = await kj.api('/api/products/mine');
    return (Array.isArray(list) ? list : []).map(function (p) { return KJSeller.toMine(p, thumbUrl(kj, p.thumbPath)); });
  };
  function apply(m, p) {
    var next = KJSeller.toMine(p, m.img);
    for (var k in next) m[k] = next[k];
    return m;
  }
  KJSeller.setStock = async function (kj, m, inStock) {
    return apply(m, await kj.api('/api/products/' + encodeURIComponent(m.id), { inStock: inStock }, 'PATCH'));
  };
  KJSeller.setHidden = async function (kj, m, hidden) {
    return apply(m, await kj.api('/api/products/' + encodeURIComponent(m.id) + '/hide', { hidden: hidden }, 'POST'));
  };
  // ── 상품 등록 (DB) ───────────────────────────────────────
  // 등록 화면의 출처 표시 → 서버가 받는 말
  var SOURCE = { say: '말', see: '영상', ai: '추정', sug: '추정', def: '추정', edit: '직접 확인' };
  var TEXT_KEYS = ['pattern', 'touch', 'sheer', 'stretch', 'blend', 'wash', 'yarn', 'intro'];
  function cut(v) { return Array.from(String(v)).slice(0, 100).join(''); }
  // 등록 화면의 상품 값 → { body: 서버에 보낼 값, missing: 서버에 꼭 있어야 하는데 빈 칸 이름 }
  // 서버는 가격과 마 단위가 있어야 견적을 낼 수 있어서, '가격 문의'와 '롤 단위'는 저장하지 못해요.
  KJSeller.toDraft = function (pr) {
    var missing = [], body = {};
    var unit = typeof pr.sellUnitMa === 'number' && pr.sellUnitMa > 0 && Number.isInteger(pr.sellUnitMa * 2) ? pr.sellUnitMa : null;
    var price = Math.round(Number(pr.pricePerMa));
    var uses = (Array.isArray(pr.uses) ? pr.uses : []).filter(Boolean);
    body.name = cut(pr.name || '새 원단');
    if (Number(pr.widthCm) > 0) body.widthCm = Math.round(Number(pr.widthCm)); else missing.push('폭');
    if (unit) { body.sellUnitMa = unit; body.minMa = unit; } else missing.push('판매 단위(마)');
    if (!pr.priceAsk && price > 0) body.pricePerMa = price; else missing.push('가격');
    if (pr.material) body.material = cut(pr.material); else missing.push('원단 종류');
    if (pr.thickness) body.thickness = pr.thickness; else missing.push('두께');
    if (pr.color) body.color = cut(pr.color); else missing.push('색');
    if (uses.length) body.uses = uses.map(cut); else missing.push('추천 용도');
    TEXT_KEYS.forEach(function (k) { if (pr[k] != null && String(pr[k]).trim() !== '') body[k] = cut(String(pr[k]).trim()); });
    if (typeof pr.fireproof === 'boolean') body.fireproof = pr.fireproof;
    var tags = (Array.isArray(pr.tags) ? pr.tags : []).filter(Boolean).slice(0, 10).map(cut);
    if (tags.length) body.tags = tags;
    body.inStock = pr.inStock !== false;
    var sources = {};
    for (var k in (pr.sources || {})) if (SOURCE[pr.sources[k]]) sources[k] = SOURCE[pr.sources[k]];
    if (Object.keys(sources).length) body.sources = sources;
    return { body: body, missing: missing };
  };
  // 대표 사진(JPEG) 올리기. 실패하면 null(상품은 사진 없이 저장해요).
  async function uploadThumb(kj, blob) {
    try {
      if (!blob || !kj.sb || !kj.sb.storage) return null;
      var slot = await kj.api('/api/products/thumb-url', { ext: 'jpg' });
      var r = await kj.sb.storage.from('thumbs').uploadToSignedUrl(slot.path, slot.token, blob, { contentType: 'image/jpeg' });
      return r && r.error ? null : slot.path;
    } catch (e) { return null; }
  }
  // 등록: 사진을 올리고 상품을 저장한 뒤 '내 상품' 카드 값으로 돌려줘요. 빈 칸이 있으면 그 이름을 담아 던져요.
  KJSeller.saveProduct = async function (kj, pr, thumbBlob) {
    var d = KJSeller.toDraft(pr);
    if (d.missing.length) throw new Error('이 칸을 채워야 저장할 수 있어요: ' + d.missing.join(', '));
    var path = await uploadThumb(kj, thumbBlob);
    if (path) d.body.thumbPath = path;
    var row = await kj.api('/api/products', d.body);
    return KJSeller.toMine(row, thumbUrl(kj, row.thumbPath));
  };

  KJSeller.dbOn = false; // '내 상품'이 DB 목록을 보여 주는 중인지 (seller/index.html 이 안내 글을 고를 때 봐요)
  function showMine(kj) {
    if (typeof window.kjMine !== 'function') return;
    window.kjMine('loading');
    KJSeller.loadMine(kj).then(function (list) { KJSeller.dbOn = true; window.kjMine(list); })
      .catch(function () { window.kjMine('error'); });
  }

  function el(tag, attrs, text) {
    var n = document.createElement(tag);
    for (var k in attrs) n.setAttribute(k, attrs[k]);
    if (text) n.textContent = text;
    return n;
  }

  function showLive(view) {
    ['.mode', '#qsum', '#qfilter', '#qlist'].forEach(function (sel) {
      var x = view.querySelector(sel);
      if (x) x.style.display = 'none'; // 이 화면의 CSS가 display 를 정해 둬서 hidden 만으로는 안 감춰져요
    });
    var frame = el('iframe', { id: 'kj-quote-frame', src: QUOTE_SRC, title: '견적 요청과 주문' });
    frame.style.cssText = 'display:block;width:100%;min-height:70vh;border:0;background:transparent';
    // 안쪽 화면 높이에 맞춰 늘려서 스크롤이 두 겹으로 생기지 않게 해요
    frame.addEventListener('load', function () {
      var fit = function () {
        try { frame.style.height = Math.max(400, frame.contentDocument.documentElement.scrollHeight) + 'px'; } catch (e) { /* 그대로 둬요 */ }
      };
      fit();
      try { new ResizeObserver(fit).observe(frame.contentDocument.body); } catch (e) { setInterval(fit, 1500); }
    });
    view.appendChild(frame);
  }

  function showNote(view, mode) {
    var note = view.querySelector('.mode');
    if (!note) return;
    note.textContent = mode === 'login'
      ? '아래 요청은 시연용 예시예요. 실제 견적 요청은 상인 계정으로 로그인하면 보여요. '
      : '아래 요청은 시연용 예시예요. 실제 견적 요청은 상인 계정에서만 보여요. ';
    if (mode === 'login') note.appendChild(el('a', { href: LOGIN_URL }, '로그인하기'));
  }

  function showAccount(user) {
    var who = document.querySelector('.shead .who');
    if (!who || !user) return;
    who.textContent = '';
    window.KJ.mountLogout(who, user, '/');
  }

  function openFromHash() {
    if (window.location.hash !== '#quote') return;
    var a = document.querySelector('#menu a[data-v="quote"]');
    if (a) a.click();
  }

  function start() {
    var view = document.getElementById('v-quote');
    openFromHash();
    window.addEventListener('hashchange', openFromHash);
    var kj = window.KJ;
    if (!view || !kj || !kj.ready) return; // 설정 전이면 예시 그대로
    kj.user().then(function (u) {
      var mode = KJSeller.modeFor(u);
      if (mode === 'live') { showLive(view); showMine(kj); } else showNote(view, mode);
      showAccount(u);
    }).catch(function () { /* 예시 그대로 */ });
  }

  window.KJSeller = KJSeller;
  if (typeof document === 'undefined' || !document.addEventListener) return;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
