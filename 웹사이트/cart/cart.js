/*
 * 장바구니·찜·주문 내역 화면 (cart/index.html) → 전역 KJCart
 * 불러오는 순서: supabase-js → kj-config.js → kj-client.js → quote/common.js → js/kj-pay.js → cart.js
 * 서버·상품에서 온 글자는 모두 textContent / DOM 만들기로만 넣어요 (마크업 해석 없음).
 * 장바구니와 찜은 서버가 진실이에요: 바꿀 때마다 서버가 돌려준 장바구니로 화면 전체를 다시 그려요.
 *
 * 결제하기: 서버가 장바구니로 주문을 만들고(POST /api/shop/orders), 그 주문의 금액·번호로 토스 결제창을 열어요.
 * 결제가 끝나면 서버가 주문한 상품만 장바구니에서 빼요. 결제창을 닫으면 장바구니는 그대로예요.
 * 주문 내역 탭(#orders): 장바구니 주문을 탭을 열 때마다 서버(GET /api/shop/orders)에서 다시 읽어요.
 * 작품 하트·댓글 탭(#works): 손님 작품에 내가 누른 하트와 내가 단 댓글을 GET /api/hit?view=works 에서 읽어요 (작품 사진·제목은 data/works.json).
 *   내가 올린 작품(2026-12-17)도 같은 탭 위쪽에. 고치기는 손님 작품 화면의 글쓰기 창(/?page=works&edit=번호)으로 가고, 지우기는 여기서 바로 해요.
 * KJCart.hooks.onPay 에 다른 함수를 넣으면 그것을 불러요(없으면 "결제하기"가 꺼져요).
 */
(function () {
  'use strict';

  var KJ = window.KJ;
  var Q = window.KJQuote;
  var h = Q.h, msgOf = Q.msgOf;
  var SHOP = '/api/shop';
  // 고른 색 (js/kj-colors.js). 파일을 못 읽어도 장바구니는 그대로 써요
  var Colors = window.KJColors || { get: function () { return ''; }, keep: function () {}, pick: function () { return {}; } };
  var MAX_MA = 1000;
  var ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
  var HIDDEN_PROBLEM = '지금은 살 수 없어요';
  var SOLD_OUT_PROBLEM = '품절이에요';
  var BAD_ADD = '상품 주소가 올바르지 않아요';
  var ORDER_FAIL = '주문을 만들지 못했어요. 잠시 뒤에 다시 눌러 주세요';
  var WORKS = '/api/hit?view=works';
  var TABS = ['cart', 'likes', 'orders', 'news', 'talk', 'works'];
  var WORK_STATUS = { wait: '확인 중이에요', ok: '손님 작품에 보여요', no: '고쳐 주세요' };
  var TITLES = { cart: '장바구니', likes: '찜한 원단', orders: '주문 내역', news: '알림', talk: '문의·견본', works: '작품 하트·댓글' };
  var LINE_STATUS = { preparing: '준비 중', ready: '준비 완료', cancelled: '품절로 취소되어 환불됐어요' };
  var WAITING = '결제를 기다리고 있어요';
  var QUOTE_WAITING = '결제를 기다리고 있어요. 견적 도우미의 지난 대화에서 결제할 수 있어요';
  var CANCEL_ASK = '결제를 기다리는 주문을 취소할까요?';
  // 빈 화면에 보여 줄 원단 (2026-12-15 사용자 요청). 가게마다 사진에 스티커가 없고 색이 서로 다른 것을 앞에서부터 써요
  //   광고 중인 가게가 있으면 다섯 칸 모두 그 가게 원단, 없으면 가게마다 하나씩
  var PICKS = {
    S01: ['QL-041868', 'QL-059885', 'QL-050673', 'QL-059251', 'QL-047420', 'QL-026452', 'QL-009078'], // 한올상회
    S02: ['QL-059103', 'QL-060419', 'QL-059119', 'QL-047761', 'QL-041984', 'QL-023653', 'QL-043800'], // 모시결
    S03: ['QL-057642', 'QL-042466', 'QL-061002', 'QL-048625', 'QL-056301', 'QL-059875', 'QL-036825'], // 새벽직물
    S04: ['QL-060880', 'QL-051409', 'QL-060717', 'QL-042460', 'QL-041267', 'QL-055892', 'QL-036645'], // 달빛커튼원단
    S05: ['QL-055604', 'QL-048753', 'QL-048651', 'QL-049001', 'QL-019679', 'QL-047392', 'QL-055660'], // 포근원단
  };
  var MIN_PICKS = 3;
  var MAX_PICKS = 5;

  // ── 순수 함수 (브라우저 없이 시험할 수 있어요) ──────────────────

  function decimals(n) {
    var s = String(n);
    if (/e/i.test(s)) return 6;
    var i = s.indexOf('.');
    return i < 0 ? 0 : Math.min(6, s.length - i - 1);
  }

  // 판매 단위만큼 늘리고(dir=1) 줄여서(dir=-1) 새 수량을 돌려줘요. 못 가면 null.
  // 0.1 + 0.2 같은 어긋남이 없게 소수 자릿수만큼 곱한 정수끼리 계산해요 (보통 10배, 즉 십분의 일 마).
  // 수량이 판매 단위의 배수가 아니면(예: 단위 0.5인데 2.3) + 는 위 칸(2.5), − 는 아래 칸(2)으로 가요.
  // 닿을 수 있는 가장 작은 양은 최소 이상인 첫 단위 칸이에요 (최소 1.2, 단위 0.5 → 1.5). 최소 미만에서 + 는 그 칸으로 올려요.
  function stepQty(product, qtyMa, dir) {
    if (!product || (dir !== 1 && dir !== -1)) return null;
    var unit = Number(product.sellUnitMa), min = Number(product.minMa), qty = Number(qtyMa);
    if (!(unit > 0) || !(min > 0) || !isFinite(qty)) return null;
    var scale = Math.pow(10, Math.max(decimals(unit), decimals(min), decimals(qty)));
    var q = Math.round(qty * scale), u = Math.round(unit * scale), m = Math.round(min * scale);
    var lowest = Math.ceil(m / u) * u;
    var onGrid = q % u === 0;
    var next;
    if (dir === 1) {
      next = onGrid ? q + u : Math.ceil(q / u) * u;
      if (next < lowest) next = lowest;
    } else {
      next = onGrid ? q - u : Math.floor(q / u) * u;
      if (next < lowest) return null;
    }
    if (next > MAX_MA * scale) return null;
    return next / scale;
  }

  // 결제할 수 있는 장바구니: 줄이 있고, 문제 있는 줄이 하나도 없어야 해요.
  function canPay(view) {
    if (!view || !Array.isArray(view.items) || view.items.length === 0) return false;
    for (var i = 0; i < view.items.length; i++) if (view.items[i].problem) return false;
    return true;
  }

  // 주소의 ?add= 를 읽어요. state: none(없음) / ok / bad(모양이 틀림)
  function parseAdd(search) {
    if (typeof search !== 'string') return { state: 'none', id: null };
    var parts = search.replace(/^\?/, '').split('#')[0].split('&');
    for (var i = 0; i < parts.length; i++) {
      var eq = parts[i].indexOf('=');
      if ((eq < 0 ? parts[i] : parts[i].slice(0, eq)) !== 'add') continue;
      var v;
      try { v = decodeURIComponent((eq < 0 ? '' : parts[i].slice(eq + 1)).replace(/\+/g, ' ')); } catch (e) { return { state: 'bad', id: null }; }
      return ID_RE.test(v) ? { state: 'ok', id: v } : { state: 'bad', id: null };
    }
    return { state: 'none', id: null };
  }

  // 사진 주소는 https:// 나 / 로 시작할 때만 써요 (// 로 시작하는 다른 사이트 주소와 javascript: 는 막아요).
  function safeImg(url) {
    if (typeof url !== 'string') return null;
    if (/[\u0000-\u001f\u007f]/.test(url)) return null; // 탭·줄바꿈은 브라우저가 지워서 //가 될 수 있어요
    if (/^https:\/\//i.test(url)) return url;
    if (url.charAt(0) === '/' && url.charAt(1) !== '/' && url.charAt(1) !== '\\') return url;
    return null;
  }

  function dateText(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    try { return d.toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' }); } catch (e) { return d.toISOString().slice(0, 10); }
  }

  // 주문 내역에 보일 주문: 장바구니에서 결제한 것과 견적으로 결제한 것(2026-12-15 점검: 견적 주문이 안 보였어요). names 는 상품 번호 → 이름(주문 줄에 이름이 없을 때만 써요).
  // 결제되지 않고 취소된 주문(줄이 모두 pending이고 환불도 없음)은 빼고, 장바구니의 결제 대기 주문은 가장 새것 하나만 남겨요. 새것이 위.
  function orderHistory(orders, names) {
    if (!Array.isArray(orders)) return [];
    names = names || {};
    var shown = orders.filter(function (o) {
      if (!o || !Array.isArray(o.items)) return false;
      if (o.status === 'cancelled') return Number(o.refundedAmount) > 0 || !o.items.every(function (i) { return i.prepStatus === 'pending'; });
      return o.status === 'paid' || o.status === 'pending_payment';
    }).sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); });
    var out = [], waiting = false;
    shown.forEach(function (o) {
      var pending = o.status === 'pending_payment', quote = o.source === 'quote';
      if (pending && !quote) { if (waiting) return; waiting = true; }
      out.push({
        id: o.id, productIds: o.items.map(function (i) { return i.productId; }), quote: quote, pending: pending, statusText: pending ? (quote ? QUOTE_WAITING : WAITING) : '', dateText: dateText(o.createdAt),
        total: Number(o.totalAmount) || 0, refunded: Number(o.refundedAmount) || 0,
        lines: o.items.map(function (i) {
          return { name: i.productName || names[i.productId] || String(i.productId), qtyMa: i.qtyMa, amount: i.amount, statusText: LINE_STATUS[i.prepStatus] || '' };
        }),
      });
    });
    return out;
  }

  // 내가 하트를 누르거나 댓글을 단 작품만. 댓글을 최근에 단 것부터, 하트만 누른 것은 그 뒤.
  // works: data/works.json 의 작품들, said: 서버가 준 { 작품 번호: { liked, comments } }. other 는 관리자가 지울 수 있을 뿐 직접 쓴 댓글은 아니에요
  function myWorks(works, said) {
    return (Array.isArray(works) ? works : []).map(function (w) {
      var t = (said && said[w.id]) || {};
      var own = (Array.isArray(t.comments) ? t.comments : []).filter(function (c) { return c && c.mine && !c.other; });
      return { id: w.id, title: w.title, photo: w.photo, author: w.author, liked: !!t.liked, comments: own, last: own.length ? String(own[own.length - 1].at) : '' };
    }).filter(function (x) { return x.liked || x.comments.length; })
      .sort(function (a, b) { return b.last.localeCompare(a.last); });
  }

  // 디자이너 권이 하는 말 (2026-12-15 사용자 요청). n: 개수, 아직 못 읽었으면 null
  // own: 작품 탭에서 내가 올린 작품 수
  function kwonSay(name, n, own) {
    if (name === 'works' && own) return '올려 주신 작품이 ' + own + '개 있어요. 여기서 고치거나 지울 수 있어요';
    if (name === 'likes') return n === null ? '찜한 원단을 여기에 모아 둬요' : n ? '찜한 원단이 ' + n + '가지 있어요. 품절되기 전에 담아 보세요' : '아직 찜한 원단이 없네요. 마음에 드는 원단에 하트를 눌러 주세요';
    if (name === 'orders') return n === null ? '주문한 원단이 어디까지 준비됐는지 알려 드려요' : n ? '주문이 ' + n + '건 있어요. 준비 상태를 여기서 확인하세요' : '아직 주문이 없네요. 첫 원단을 같이 골라 볼까요?';
    if (name === 'news') return n ? '새 소식이 ' + n + '개 있어요. 누르면 바로 볼 수 있어요' : '주문·견적·문의 소식이 오면 여기에 알려 드려요';
    if (name === 'talk') return n ? '가게에서 새 글이 왔어요. 가게 이름을 누르면 읽을 수 있어요' : '가게에 물어본 것과 견본 신청을 여기에 모아 둬요';
    if (name === 'works') return n === null ? '작품에 남긴 하트와 댓글을 모아 둬요' : n ? '작품 ' + n + '개에 마음을 남기셨네요. 제목을 누르면 다시 볼 수 있어요' : '아직 남긴 하트나 댓글이 없네요. 다른 손님의 작품을 구경해 보세요';
    return n === null ? '담아 둔 원단을 여기에 모아 둬요' : n ? '원단을 ' + n + '가지 담으셨네요. 양이 헷갈리면 제가 계산해 드릴게요' : '아직 담은 원단이 없네요. 뭘 만들지 알려 주시면 제가 골라 드릴게요';
  }

  // 말에 맞는 권의 그림 (2026-12-16 사용자가 보낸 그림): 주문이 있으면 원단을 재는 권, 찜은 견본을 든 권
  function kwonFace(name, n) {
    return '/images/kwon/' + (name === 'orders' && n ? 'kwon-work' : name === 'cart' && n ? 'kwon' : 'kwon-stand') + '.webp';
  }

  // 가게마다 살 수 있는 첫 원단 하나씩. rows 는 공개 읽기 결과(숨긴 상품은 없음)
  function pickPerStore(groups, rows) {
    return groups.map(function (ids) {
      for (var i = 0; i < ids.length; i++) for (var j = 0; j < rows.length; j++) if (rows[j].id === ids[i] && rows[j].inStock) return rows[j];
      return null;
    }).filter(Boolean);
  }

  // 광고 가게 원단만 MAX_PICKS 개. 가게가 여럿이면 자리 순서대로 번갈아 담고, 첫 가게는 회차(3일)마다 바뀌어요
  function pickAds(ads, round, byStore, rows) {
    var stores = ads.slice().sort(function (a, b) { return a.seat - b.seat; }).map(function (a) {
      return (byStore[a.storeId] || []).map(function (id) { return rows.filter(function (r) { return r.id === id && r.inStock; })[0]; }).filter(Boolean);
    }).filter(function (list) { return list.length; });
    var start = stores.length ? ((round % stores.length) + stores.length) % stores.length : 0;
    stores = stores.slice(start).concat(stores.slice(0, start));
    var out = [];
    for (var turn = 0; turn < MAX_PICKS; turn++) stores.forEach(function (list) { if (list[turn] && out.length < MAX_PICKS) out.push(list[turn]); });
    return out;
  }

  // 원단 500개(QL- 번호)는 첫 화면에 사진과 상세 창이 있어요
  function isCatalog(id) { return /^QL-\d{1,12}$/.test(String(id)); }

  function formatWon(n) { return Number(n).toLocaleString('ko-KR') + '원'; }
  function formatQty(n) { return String(Math.round(Number(n) * 1e6) / 1e6) + '마'; }

  // 공개 읽기(products)의 줄(밑줄 이름)을 서버 응답과 같은 이름으로 바꿔요.
  function fromRow(r) {
    return {
      id: r.id, storeId: r.store_id, name: r.name, sellUnitMa: Number(r.sell_unit_ma), minMa: Number(r.min_ma),
      pricePerMa: Number(r.price_per_ma), thumbPath: r.thumb_path || undefined, inStock: !!r.in_stock, status: r.status,
    };
  }

  // ── 화면 상태 ──────────────────────────────────────────────

  var hooks = { onPay: null };
  var view = null;          // 서버가 준 장바구니 { items, total }
  var likeIds = [];
  var likeRows = {};        // 찜한 상품 번호 → 공개 읽기에서 읽힌 상품 (숨긴 상품은 없음)
  var likesLoaded = false;
  var storeNames = {};
  var busy = false;
  var merchant = false;
  var me = null;            // 로그인한 손님 (토스 customerKey로 써요)
  var orderRows = [];       // orderHistory 결과
  var ordersLoaded = false;
  var workRows = [];        // myWorks 결과
  var talkBox = null, talkNew = null, newsBox = null, newsNew = null; // 알림, 가게와 나눈 대화 (js/kj-talk.js), 안 읽은 대화 수
  var myPosts = [];         // 내가 올린 작품 (확인 중인 것도)
  var worksLoaded = false;
  var productNames = {};    // 주문 줄에 이름이 없을 때 공개 읽기로 채운 이름
  var picks = [];           // 빈 화면에 보여 줄 원단 (빈 탭을 처음 볼 때 한 번만 읽어요)
  var picksAsked = false;
  var tab = 'cart';

  function $(id) { return document.getElementById(id); }
  function setAlert(text) { $('cart-alert').textContent = text || ''; }

  function showMerchant() {
    merchant = true;
    $('merchant-msg').textContent = '손님 계정으로 이용해 주세요';
    $('merchant-note').hidden = false;
    $('tabs').hidden = true;
    $('panel-cart').hidden = true;
    $('panel-likes').hidden = true;
    $('panel-orders').hidden = true;
    $('panel-news').hidden = true; $('panel-talk').hidden = true;
    $('panel-works').hidden = true;
    $('kwon').hidden = true;
  }

  // 서버 호출. 403은 상인 계정이라는 뜻이라 안내로 바꾸고, 호출한 쪽에는 handled 오류로 알려요.
  async function api(path, body, method) {
    try {
      return await KJ.api(path, body, method);
    } catch (e) {
      if (e && e.status === 403) { showMerchant(); e.handled = true; }
      throw e;
    }
  }
  function fail(e) { if (!(e && e.handled)) setAlert(msgOf(e)); }

  function client() { return KJ && KJ.sb; }

  // 공개 읽기: 숨긴 상품은 돌아오지 않아요.
  async function readProducts(ids) {
    var r = await client().from('products').select('id, store_id, name, sell_unit_ma, min_ma, price_per_ma, thumb_path, in_stock, status').in('id', ids);
    if (r.error) throw r.error;
    return (r.data || []).map(fromRow);
  }

  async function ensureStores(storeIds) {
    var need = storeIds.filter(function (id, i) { return id && !(id in storeNames) && storeIds.indexOf(id) === i; });
    if (!need.length) return;
    try {
      var r = await client().from('stores').select('id, name').in('id', need);
      (r.data || []).forEach(function (s) { storeNames[s.id] = s.name; });
    } catch (e) { /* 가게 이름만 비어요 */ }
  }

  function thumbOf(product) {
    if (!product || !product.thumbPath) return null;
    try {
      var r = client().storage.from('thumbs').getPublicUrl(product.thumbPath);
      return safeImg(r && r.data && r.data.publicUrl);
    } catch (e) { return null; }
  }

  function thumb(product) {
    var src = thumbOf(product);
    if (src) return h('img', { class: 'c-thumb', src: src, alt: '', loading: 'lazy', width: '400', height: '400' });
    return emptyThumb();
  }
  function emptyThumb() { return h('div', { class: 'c-thumb c-thumb-empty', 'aria-hidden': 'true' }); }
  // 원단 이름: 첫 화면에 있는 원단이면 누를 수 있어요. 누르면 이 화면에서 원단 정보 창을 열어요 (2026-12-16 점검: 첫 화면으로 나갔어요).
  // 주소(href)는 예전 그대로 둬서, 창을 못 여는 브라우저나 새 탭으로 열기는 첫 화면 원단 창으로 가요. p: 서버가 준 상품(값·가게), 주문 줄에는 없어요
  function nameOf(id, name, p) {
    if (!isCatalog(id)) return h('strong', { class: 'c-name' }, name);
    var a = h('a', { href: '/#fabric-' + id, 'data-fabric': id, 'aria-haspopup': 'dialog' }, name);
    a.addEventListener('click', function (ev) {
      if (ev && (ev.defaultPrevented || ev.button > 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey)) return;
      var opened = false;
      try { opened = openFabric(id, { name: name, price: p ? p.pricePerMa : null, storeId: p ? p.storeId : null }, a); } catch (e) { opened = false; }
      if (opened && ev && ev.preventDefault) ev.preventDefault();
    });
    return h('strong', { class: 'c-name' }, a);
  }

  // ── 원단 정보 창 ───────────────────────────────────────────
  // 사진·이름·가게·1마 값·혼용률·폭·두께·무늬를 보여 줘요. 자세한 정보(data/catalog.json, 크기가 커요)는 처음 열 때 한 번만 읽어요.
  // 값과 가게는 서버가 준 상품 것이 먼저예요 (주문 줄은 원단 자료의 값). 닫으면(닫기·Esc·바깥) 누른 원단 이름으로 초점이 돌아가요.

  var POP_LOADING = '원단 정보를 읽고 있어요';
  var POP_FAILED = '원단 정보를 지금은 읽지 못했어요. 첫 화면에서 볼 수 있어요';
  var POP_MISSING = '자세한 원단 정보가 없어요. 첫 화면에서 볼 수 있어요';
  var catalogAsk = null;    // 원단 자료 읽기 (한 번만, 못 읽으면 다음에 다시)
  var pop = null;           // 열린 창 { id, back, pushed }
  var popWired = false;

  // 원단 정보 창의 표: [이름, 값]. 자료에 없는 칸은 빼요 (지어내지 않아요)
  function fabricFacts(f) {
    if (!f || typeof f !== 'object') return [];
    var text = function (v) { return typeof v === 'string' ? v.trim() : ''; };
    var list = function (v) { return Array.isArray(v) ? v.filter(function (x) { return typeof x === 'string' && x; }).join(', ') : ''; };
    var w = Number(f.widthCm), gsm = Number(f.gsm), mm = Number(f.thicknessMm), thick = text(f.thickness);
    return [
      ['종류', text(f.kind)],
      ['혼용률', text(f.blend)],
      ['폭', w > 0 ? w + 'cm (' + Math.round(w / 2.54) + '인치)' : ''],
      ['무게·두께', [gsm > 0 ? gsm + 'g/㎡' : '', thick ? thick + (mm > 0 ? ' (' + mm + 'mm)' : '') : ''].filter(Boolean).join(' · ')],
      ['신축성', f.stretch === true ? '스판 있음' : f.stretch === false ? '스판 없음' : ''],
      ['무늬', list(f.patterns)],
      ['추천 용도', list(f.uses)],
    ].filter(function (r) { return r[1]; });
  }

  function loadCatalog() {
    if (!catalogAsk) {
      catalogAsk = (typeof window.fetch === 'function' ? window.fetch('/data/catalog.json', { cache: 'no-cache' }) : Promise.reject(new Error('fetch')))
        .then(function (r) { if (!r || !r.ok) throw new Error('catalog'); return r.json(); })
        .then(function (c) {
          var out = { fabrics: Object.create(null), stores: Object.create(null) };
          (Array.isArray(c && c.fabrics) ? c.fabrics : []).forEach(function (f) { if (f && typeof f.id === 'string') out.fabrics[f.id] = f; });
          (Array.isArray(c && c.stores) ? c.stores : []).forEach(function (s) { if (s && typeof s.id === 'string') out.stores[s.id] = s; });
          return out;
        });
      catalogAsk.catch(function () { catalogAsk = null; });
    }
    return catalogAsk;
  }

  // 창 안의 글: 가게, 이름(창의 이름표), 1마 값, 표. state: loading / ok / failed
  function popInfo(id, known, cat, state) {
    var f = cat ? cat.fabrics[id] : null;
    var catStore = f && cat.stores[f.storeId];
    var store = storeNames[known.storeId || (f && f.storeId)] || (catStore && typeof catStore.name === 'string' ? catStore.name : '');
    var price = Number(known.price) > 0 ? Number(known.price) : f && Number(f.price) > 0 ? Number(f.price) : 0;
    var rows = fabricFacts(f);
    var note = state === 'loading' ? POP_LOADING : state === 'failed' ? POP_FAILED : rows.length ? '' : POP_MISSING;
    return [
      store ? h('p', { class: 'c-pop-store' }, store) : null,
      h('h2', { id: 'fabric-pop-name' }, known.name || (f && typeof f.name === 'string' && f.name) || id),
      price ? h('p', { class: 'c-pop-price' }, h('strong', { class: 'num' }, formatWon(price)), h('small', null, '/ 1마 (약 90cm)')) : null,
      rows.length ? h('dl', { class: 'c-pop-spec' }, rows.map(function (r) { return h('div', null, h('dt', null, r[0]), h('dd', null, r[1])); })) : null,
      note ? h('p', { class: 'c-pop-note sub' }, note) : null,
    ].filter(Boolean);
  }

  function wirePop(dlg) {
    popWired = true;
    $('fabric-pop-close').addEventListener('click', function () { dlg.close(); });
    dlg.addEventListener('click', function (ev) { if (ev && ev.target === dlg) dlg.close(); }); // 창 바깥 어두운 곳
    dlg.addEventListener('close', function () {
      var cur = pop;
      pop = null;
      if (!cur) return;
      // 닫기·Esc 로 닫았으면 열 때 만든 방문 기록 칸을 되돌려요 ('뒤로 가기'로 닫았으면 이미 돌아갔어요)
      if (cur.pushed && history.state && history.state.kjFabricPop) history.back();
      var back = cur.back;
      if (back && back.isConnected === false) {
        back = typeof document.querySelector === 'function' ? document.querySelector('#panel-' + tab + ' a[data-fabric="' + cur.id + '"]') : null;
      }
      if (back && typeof back.focus === 'function') back.focus();
    });
    if (typeof window.addEventListener === 'function') {
      window.addEventListener('popstate', function () {
        if (pop) pop.pushed = false;
        if (dlg.open) dlg.close();
      });
    }
  }

  // 창을 열면 true. 창을 못 여는 브라우저면 false 라서 링크대로 첫 화면으로 가요. known: { name, price, storeId }, back: 닫으면 초점을 돌려줄 곳
  function openFabric(id, known, back) {
    var dlg = $('fabric-pop'), body = $('fabric-pop-body');
    if (!isCatalog(id) || !dlg || !body || typeof dlg.showModal !== 'function') return false;
    if (!popWired) wirePop(dlg);
    var info = h('div', { class: 'c-pop-info' });
    body.replaceChildren(
      h('div', { class: 'c-pop-pic' }, h('img', { src: '/images/fabrics/' + id + '.jpg', alt: (known.name || id) + ' 원단 사진', width: '400', height: '400' })),
      h('div', { class: 'c-pop-text' }, info, h('a', { class: 'c-pop-home', href: '/#fabric-' + id }, '첫 화면에서 보기')));
    var cur = pop = { id: id, back: back || null, pushed: false };
    var draw = function (cat, state) { if (pop === cur) info.replaceChildren.apply(info, popInfo(id, known, cat, state)); };
    draw(null, 'loading');
    if (!dlg.open) dlg.showModal();
    // 휴대폰의 '뒤로 가기'가 장바구니를 떠나지 않고 창만 닫게 방문 기록을 한 칸 만들어요 (첫 화면 원단 창과 같아요)
    if (typeof history !== 'undefined' && typeof history.pushState === 'function') { history.pushState({ kjFabricPop: true }, ''); cur.pushed = true; }
    loadCatalog().then(function (cat) { draw(cat, 'ok'); }, function () { draw(null, 'failed'); });
    return true;
  }

  function btn(label, action, id, onclick, opts) {
    var b = h('button', { type: 'button', class: (opts && opts.ghost) ? 'ghost' : null, 'data-action': action, 'data-id': id, 'aria-label': opts && opts.aria, onclick: onclick }, label);
    b.disabled = busy || !!(opts && opts.disabled);
    return b;
  }

  function inCart(id) {
    return !!view && view.items.some(function (it) { return it.product && it.product.id === id; });
  }

  // ── 그리기 ─────────────────────────────────────────────────

  // 고른 색 + 고르러 가는 링크. 링크는 첫 화면 원단 창이 열리는 원단(QL-…)에만 있어요.
  function colorRow(id) {
    var color = Colors.get(me && me.id, id);
    var link = /^QL-/.test(id) ? h('a', { class: 'c-color-link', href: '/#fabric-' + encodeURIComponent(id) }, color ? '색 바꾸기' : '색 고르기') : null;
    if (!color && !link) return null;
    return h('span', { class: 'c-color' }, color ? h('b', null, '색: ' + color) : h('span', { class: 'sub' }, '고른 색이 없어요'), link);
  }

  function cartLine(item) {
    var p = item.product;
    var blocked = item.problem === HIDDEN_PROBLEM || item.problem === SOLD_OUT_PROBLEM;
    var dec = stepQty(p, item.qtyMa, -1), inc = stepQty(p, item.qtyMa, 1);
    return h('li', { class: 'c-line' + (item.problem ? ' has-problem' : '') },
      thumb(p),
      h('div', { class: 'c-info' },
        h('span', { class: 'sub' }, storeNames[p.storeId] || ''),
        nameOf(p.id, p.name, p),
        colorRow(p.id),
        h('span', { class: 'sub num' }, '1마 ' + formatWon(p.pricePerMa)),
        item.problem ? h('span', { class: 'c-problem' }, item.problem) : null),
      h('div', { class: 'c-side' },
        h('div', { class: 'c-step' },
          btn('−', 'dec', p.id, function () { changeQty(item, -1); }, { aria: '수량 줄이기', disabled: blocked || dec === null, ghost: true }),
          h('span', { class: 'c-qty num' }, formatQty(item.qtyMa)),
          btn('+', 'inc', p.id, function () { changeQty(item, 1); }, { aria: '수량 늘리기', disabled: blocked || inc === null, ghost: true })),
        h('span', { class: 'price num' }, formatWon(item.amount)),
        btn('빼기', 'remove', p.id, function () { removeLine(p.id); }, { ghost: true })));
  }

  function renderCart() {
    var items = view ? view.items : [];
    $('cart-list').replaceChildren.apply($('cart-list'), items.map(cartLine));
    var empty = $('cart-empty');
    empty.textContent = '장바구니가 비어 있어요';
    empty.hidden = !view || items.length > 0;
    $('cart-total').textContent = formatWon(view ? view.total : 0);
    $('cart-pay').disabled = busy || typeof hooks.onPay !== 'function' || !canPay(view);
  }

  function likeLine(id) {
    var p = likeRows[id];
    if (!p) {
      return h('li', { class: 'c-line dim' },
        h('div', { class: 'c-thumb c-thumb-empty', 'aria-hidden': 'true' }),
        h('div', { class: 'c-info' },
          h('strong', { class: 'c-name' }, '볼 수 없는 상품'),
          h('span', { class: 'c-problem' }, HIDDEN_PROBLEM)),
        h('div', { class: 'c-side' }, btn('찜 빼기', 'unlike', id, function () { unlike(id); }, { ghost: true })));
    }
    var add;
    if (inCart(id)) add = h('span', { class: 'sub' }, '이미 담겨 있어요');
    else if (!p.inStock) add = h('span', { class: 'c-problem' }, SOLD_OUT_PROBLEM);
    else add = btn('장바구니에 담기', 'add-cart', id, function () { addFromLike(id); });
    return h('li', { class: 'c-line' },
      thumb(p),
      h('div', { class: 'c-info' },
        h('span', { class: 'sub' }, storeNames[p.storeId] || ''),
        nameOf(p.id, p.name, p),
        h('span', { class: 'sub num' }, '1마 ' + formatWon(p.pricePerMa) + ' · 최소 ' + formatQty(p.minMa))),
      h('div', { class: 'c-side' }, add, btn('찜 빼기', 'unlike', id, function () { unlike(id); }, { ghost: true })));
  }

  function renderLikes() {
    $('likes-list').replaceChildren.apply($('likes-list'), likeIds.map(likeLine));
    var empty = $('likes-empty');
    empty.textContent = '찜한 상품이 없어요';
    empty.hidden = !likesLoaded || likeIds.length > 0;
  }

  function orderCard(o) {
    return h('li', { class: 'o-card', 'data-order': o.id },
      h('div', { class: 'o-head' },
        h('span', { class: 'sub' }, o.dateText + (o.quote ? ' · 견적 주문' : '')),
        h('strong', { class: 'price num' }, '합계 ' + formatWon(o.total)),
        o.refunded > 0 ? h('span', { class: 'c-problem num' }, '환불 ' + formatWon(o.refunded)) : null),
      h('ul', { class: 'o-lines' }, o.lines.map(function (l, i) {
        var id = o.productIds[i];
        var tone = l.statusText === LINE_STATUS.cancelled ? ' is-bad' : l.statusText === LINE_STATUS.ready ? ' is-ready' : '';
        return h('li', { class: 'o-line' },
          isCatalog(id) ? h('img', { class: 'c-thumb', src: '/images/fabrics/' + id + '.jpg', alt: '', loading: 'lazy', width: '400', height: '400' }) : emptyThumb(),
          h('div', { class: 'c-info' },
            nameOf(id, l.name),
            h('span', { class: 'sub num' }, formatQty(l.qtyMa))),
          h('div', { class: 'o-side' },
            h('span', { class: 'o-amount num' }, formatWon(l.amount)),
            l.statusText ? h('span', { class: 'o-state' + tone }, l.statusText) : null),
          tone === ' is-ready' && isCatalog(id) ? h('a', { class: 'o-make', href: '/?page=works&make=' + encodeURIComponent(id) }, '이 원단으로 만든 작품 올리기') : null);
      })),
      o.pending ? h('div', { class: 'o-foot' },
        h('span', { class: 'sub' }, o.statusText),
        o.quote ? h('a', { href: '/?quote=1' }, '견적 도우미 열기') : null,
        btn('주문 취소', 'cancel-order', o.id, function () { cancelOrder(o.id); }, { ghost: true })) : null);
  }

  function renderOrders() {
    $('orders-list').replaceChildren.apply($('orders-list'), orderRows.map(orderCard));
    var empty = $('orders-empty');
    empty.textContent = '주문 내역이 없어요';
    empty.hidden = !ordersLoaded || orderRows.length > 0;
  }

  function workPhoto(url) { return /^https:/i.test(url || '') ? safeImg(url) : safeImg('/' + String(url || '').replace(/^\/+/, '')); }
  function workCard(w) {
    var src = workPhoto(w.photo);
    return h('li', { class: 'w-card', 'data-work': w.id },
      src ? h('img', { class: 'c-thumb', src: src, alt: '', loading: 'lazy', width: '400', height: '400' }) : emptyThumb(),
      h('div', { class: 'c-info' },
        h('strong', { class: 'c-name' }, h('a', { href: '/#work-' + w.id }, w.title)),
        h('span', { class: 'w-marks' },
          h('span', null, w.author + '님의 작품'),
          w.liked ? h('span', { class: 'w-like' }, '♥ 하트 누름') : null,
          w.liked ? btn('하트 취소', 'work-unlike', w.id, function () { unlikeWork(w.id); }, { ghost: true, aria: w.title + ' 작품의 하트 취소' }) : null,
          w.comments.length ? h('span', null, '내 댓글 ' + w.comments.length + '개') : null),
        w.comments.length ? h('ul', { class: 'w-said', 'aria-label': '내가 단 댓글' }, w.comments.map(function (c) {
          return h('li', null, h('span', { class: 'sub' }, dateText(c.at),
            btn('삭제', 'work-uncomment', c.id, function () { uncommentWork(w.id, c.id); }, { ghost: true, aria: '내 댓글 삭제' })), c.body);
        })) : null));
  }

  // 내가 올린 작품 한 장: 지금 상태, 고치기, 지우기
  function postCard(p) {
    var src = workPhoto(p.photo);
    return h('li', { class: 'w-card', 'data-post': p.id },
      src ? h('img', { class: 'c-thumb', src: src, alt: '', loading: 'lazy', width: '400', height: '400' }) : emptyThumb(),
      h('div', { class: 'c-info' },
        h('strong', { class: 'c-name' }, p.status === 'ok' ? h('a', { href: '/#work-' + p.id }, p.title) : p.title),
        h('span', { class: 'w-marks' }, h('span', { class: 'o-state' + (p.status === 'ok' ? ' is-ready' : p.status === 'no' ? ' is-bad' : '') }, WORK_STATUS[p.status] || ''), h('span', null, p.date)),
        p.status === 'no' && p.reason ? h('p', { class: 'w-why' }, '이유: ' + p.reason) : null,
        h('div', { class: 'w-do' },
          h('a', { href: '/?page=works&edit=' + encodeURIComponent(p.id), 'aria-label': p.title + ' 고치기' }, '고치기'),
          btn('지우기', 'post-delete', p.id, function () { deletePost(p); }, { ghost: true, aria: p.title + ' 지우기' }))));
  }
  function deletePost(p) {
    if (typeof window.confirm === 'function' && !window.confirm("'" + p.title + "' 작품을 지울까요? 하트와 댓글도 함께 지워지고, 되돌릴 수 없어요.")) return;
    mutate(async function () {
      await api(WORKS, { action: 'delete', work: p.id });
      myPosts = myPosts.filter(function (x) { return x.id !== p.id; });
      workRows = workRows.filter(function (x) { return x.id !== p.id; });
    }, false);
  }

  // 2026-12-16 사용자 요청: 작품 하트·댓글 탭에서 바로 지우기 (서버 규칙은 api/_works.mjs: 하트는 on:false, 댓글은 쓴 사람만 uncomment)
  function dropWork(id, fn, done) {
    mutate(async function () {
      await fn();
      workRows = workRows.map(function (w) { return w.id === id ? done(w) : w; }).filter(function (w) { return w.liked || w.comments.length; });
    }, false);
  }
  function unlikeWork(id) {
    dropWork(id, function () { return api(WORKS, { action: 'like', work: id, on: false }); }, function (w) { return Object.assign({}, w, { liked: false }); });
  }
  function uncommentWork(id, cid) {
    if (typeof window.confirm === 'function' && !window.confirm('이 댓글을 삭제할까요? 지운 댓글은 되돌릴 수 없어요.')) return;
    dropWork(id, function () { return api(WORKS, { action: 'uncomment', work: id, id: cid }); }, function (w) { return Object.assign({}, w, { comments: w.comments.filter(function (c) { return c.id !== cid; }) }); });
  }

  function renderWorks() {
    $('works-list').replaceChildren.apply($('works-list'), workRows.map(workCard));
    $('posts-list').replaceChildren.apply($('posts-list'), myPosts.map(postCard));
    $('posts-box').hidden = !myPosts.length;
    $('works-said-title').hidden = !myPosts.length || !workRows.length;
    var empty = $('works-empty');
    empty.textContent = '올린 작품도, 남긴 하트나 댓글도 없어요';
    empty.hidden = !worksLoaded || workRows.length > 0 || myPosts.length > 0;
  }

  function render() {
    if (merchant) return;
    renderCart();
    renderLikes();
    renderOrders();
    renderWorks();
    renderHead();
  }

  // 큰 제목(화면 읽기 프로그램에만 들려줘요), 탭의 개수, 권의 말
  function renderHead() {
    var n = { cart: view ? view.items.length : null, likes: likesLoaded ? likeIds.length : null, orders: ordersLoaded ? orderRows.length : null, news: newsNew, talk: talkNew, works: worksLoaded ? workRows.length + myPosts.length : null };
    TABS.forEach(function (t) { $('n-' + t).textContent = n[t] ? String(n[t]) : ''; });
    $('cart-count').textContent = (n.cart || 0) + '가지';
    $('page-title').textContent = TITLES[tab];
    $('kwon-say').textContent = kwonSay(tab, n[tab], myPosts.length);
    var fig = $('kwon').querySelector && $('kwon').querySelector('img'), face = kwonFace(tab, n[tab]);
    if (fig && fig.getAttribute('src') !== face) fig.setAttribute('src', face);
    renderPicks(tab !== 'talk' && tab !== 'news' && n[tab] === 0);
  }

  // 보고 있는 탭이 비었을 때만 추천 원단을 보여요. 못 읽으면 조용히 감춰요
  function renderPicks(empty) {
    if (empty && !picksAsked && !merchant) { picksAsked = true; loadPicks(); }
    $('picks').hidden = !empty || picks.length < MIN_PICKS;
  }

  async function loadPicks() {
    var groups = Object.keys(PICKS).map(function (s) { return PICKS[s]; });
    var ads = [];
    try {
      var now = { round: 0, ads: [] };
      try { if (window.KJAds) now = await window.KJAds.load(); } catch (e) { /* 광고를 못 읽으면 광고 없이 */ }
      var rows = await readProducts([].concat.apply([], groups));
      picks = pickAds(now.ads, now.round, PICKS, rows);
      if (picks.length >= MIN_PICKS) ads = now.ads.filter(function (a) { return picks.some(function (p) { return p.storeId === a.storeId; }); });
      else picks = pickPerStore(groups, rows);
      await ensureStores(picks.map(function (p) { return p.storeId; }));
    } catch (e) { picks = []; return; }
    $('picks-ad').hidden = !ads.length;
    $('picks-title').textContent = !ads.length ? '가게마다 원단 하나씩 골라 봤어요'
      : ads.length > 1 ? '가게 ' + ads.length + '곳의 원단을 소개해요'
      : window.KJAds.withObject(String(ads[0].storeName || '').replace(/\s*\(가상\)\s*$/, '')) + ' 소개해요';
    $('picks-list').replaceChildren.apply($('picks-list'), picks.map(function (p) {
      return h('li', null, h('a', { href: '/#fabric-' + p.id },
        h('span', { class: 'c-pick-pic' }, h('img', { src: '/images/fabrics/' + p.id + '.jpg', alt: '', loading: 'lazy', width: '400', height: '400' })),
        h('span', { class: 'sub' }, storeNames[p.storeId] || ''),
        h('strong', null, p.name),
        h('span', { class: 'c-pick-price num' }, '1마 ' + formatWon(p.pricePerMa))));
    }));
    renderHead();
  }

  // ── 탭 ─────────────────────────────────────────────────────

  function setTab(name, updateUrl) {
    tab = TABS.indexOf(name) >= 0 ? name : 'cart';
    TABS.forEach(function (n) {
      var on = n === tab;
      $('tab-' + n).setAttribute('aria-selected', on ? 'true' : 'false');
      $('tab-' + n).setAttribute('tabindex', on ? '0' : '-1');
      $('panel-' + n).hidden = !on;
    });
    if (updateUrl && typeof history !== 'undefined') {
      history.replaceState(null, '', location.pathname + location.search + (tab === 'cart' ? '' : '#' + tab));
    }
    renderHead();
    // 주문 내역은 탭을 열 때마다 다시 읽어요 (처음 열 때는 init 이 로그인 뒤에 읽어요)
    if (tab === 'orders' && me && !merchant) loadOrders();
    if (tab === 'works' && me && !merchant) loadWorks();
    if (tab === 'talk' && talkBox && !merchant) talkBox.show();
    if (tab === 'news' && newsBox && !merchant) newsBox.show();
  }

  // ── 바꾸기 ─────────────────────────────────────────────────

  async function applyView(v) {
    await ensureStores((v.items || []).map(function (it) { return it.product && it.product.storeId; }));
    view = v;
    Colors.keep(me && me.id, (v.items || []).map(function (it) { return it.product && it.product.id; }));
  }

  async function loadCart() {
    await applyView(await api(SHOP + '/cart'));
  }

  // 한 번에 하나만: 요청 중에는 단추가 꺼지고, 겹쳐 눌러도 무시해요.
  async function mutate(fn, rereadOnError) {
    if (busy || merchant) return;
    busy = true;
    setAlert('');
    render();
    try {
      await fn();
    } catch (e) {
      fail(e);
      if (rereadOnError && !(e && e.handled)) { try { await loadCart(); } catch (e2) { /* 오류 문구는 위에서 보였어요 */ } }
    } finally {
      busy = false;
      render();
    }
  }

  function putQty(id, qtyMa) {
    return api(SHOP + '/cart/' + encodeURIComponent(id), { qtyMa: qtyMa }, 'PUT').then(applyView);
  }

  function changeQty(item, dir) {
    var next = stepQty(item.product, item.qtyMa, dir);
    if (next === null) return;
    mutate(function () { return putQty(item.product.id, next); }, true);
  }

  function removeLine(id) {
    mutate(function () { return api(SHOP + '/cart/' + encodeURIComponent(id), undefined, 'DELETE').then(applyView); }, true);
  }

  function addFromLike(id) {
    var p = likeRows[id];
    if (!p || inCart(id)) return;
    mutate(function () { return putQty(id, p.minMa); }, true);
  }

  function unlike(id) {
    mutate(async function () {
      var r = await api(SHOP + '/likes/' + encodeURIComponent(id), undefined, 'DELETE');
      likeIds = Array.isArray(r && r.productIds) ? r.productIds : likeIds.filter(function (x) { return x !== id; });
    }, false);
  }

  // 결제하기: 서버가 지금 장바구니로 주문을 만들고(고른 색이 있으면 함께 보내요), 그 주문의 금액·번호로 결제창을 열어요.
  // 장바구니에 문제가 생겼으면(409) 서버 문구를 보이고 장바구니를 다시 읽어요. 결제창을 닫아도 장바구니는 그대로예요.
  // 결제창을 닫거나 결제창에서 오류가 나면 방금 만든 결제 대기 주문을 취소해요. 그대로 두면 주문 내역에
  // "결제를 기다리고 있어요"로 남아요. 승인이 진행 중인 주문은 서버가 취소를 거절하니(409) 그때는 그대로 둬요.
  function payCart() {
    var chk = Q.tossKeyCheck((window.KJ_CONFIG || {}).tossClientKey);
    if (!chk.ok) { setAlert(chk.message); return Promise.resolve(); }
    return mutate(async function () {
      var colors = Colors.pick(me && me.id, (view ? view.items : []).map(function (it) { return it.product.id; }));
      var order = await api(SHOP + '/orders', Object.keys(colors).length ? { colors: colors } : {}, 'POST');
      if (!order || typeof order.id !== 'string' || !Number.isSafeInteger(order.totalAmount) || order.totalAmount <= 0) throw new Error(ORDER_FAIL);
      try {
        await window.KJToss.open({
          key: chk.key, customerKey: me && me.id,
          amount: order.totalAmount, orderId: order.id, orderName: window.KJToss.cartOrderName(order.items),
        });
      } catch (e) {
        try { await api(SHOP + '/orders/' + encodeURIComponent(order.id) + '/cancel', {}, 'POST'); } catch (e2) { /* 결제창 문구를 보여요 */ }
        throw e;
      }
    }, true);
  }
  hooks.onPay = payCart;

  // 주문 내역 읽기. 줄에 이름이 없으면 공개 읽기로 이름을 채우고, 못 읽으면 상품 번호를 보여요.
  async function loadOrders() {
    try {
      var list = await api(SHOP + '/orders');
      var need = [];
      (Array.isArray(list) ? list : []).forEach(function (o) {
        if (!o || !Array.isArray(o.items)) return;
        o.items.forEach(function (i) {
          var id = i && i.productId;
          if (!i.productName && typeof id === 'string' && ID_RE.test(id) && !(id in productNames) && need.indexOf(id) < 0) need.push(id);
        });
      });
      if (need.length) {
        try { (await readProducts(need)).forEach(function (p) { productNames[p.id] = p.name; }); } catch (e) { /* 번호로 보여요 */ }
      }
      orderRows = orderHistory(list, productNames);
      ordersLoaded = true;
    } catch (e) {
      fail(e);
    }
    render();
  }

  // 결제 대기 주문 취소: 한 번 묻고, 서버에 보낸 뒤(거절돼도) 주문 내역을 다시 읽어요.
  function cancelOrder(id) {
    if (typeof window.confirm !== 'function' || !window.confirm(CANCEL_ASK)) return;
    mutate(async function () {
      try {
        await api(SHOP + '/orders/' + encodeURIComponent(id) + '/cancel', {}, 'POST');
      } finally {
        await loadOrders();
      }
    }, false);
  }

  async function readWorks() {
    var r = await window.fetch('/data/works.json', { cache: 'no-cache' });
    if (!r.ok) throw new Error('작품을 불러오지 못했어요. 잠시 뒤에 다시 열어 주세요');
    return r.json();
  }

  // 작품에 남긴 하트·댓글 읽기. 이 탭을 보고 있을 때만 오류를 알려요 (다른 탭에서는 개수만 안 보여요)
  async function loadWorks() {
    try {
      var got = await Promise.all([KJ.api(WORKS, null, 'GET', { quiet: true }), readWorks()]);
      var said = got[0] || {}, posts = Array.isArray(said.posts) ? said.posts : [];
      myPosts = Array.isArray(said.mine) ? said.mine : [];
      workRows = myWorks(posts.concat((got[1] && got[1].works) || []), said.works);
      worksLoaded = true;
    } catch (e) {
      if (tab === 'works') fail(e);
    }
    render();
  }

  async function loadLikes() {
    try {
      var r = await api(SHOP + '/likes');
      var ids = Array.isArray(r && r.productIds) ? r.productIds : [];
      var rows = ids.length ? await readProducts(ids) : [];
      likeRows = {};
      rows.forEach(function (p) { likeRows[p.id] = p; });
      await ensureStores(rows.map(function (p) { return p.storeId; }));
      likeIds = ids;
      likesLoaded = true;
    } catch (e) {
      if (!$('cart-alert').textContent) fail(e); // 먼저 보인 오류는 덮어쓰지 않아요
      // 읽지 못했을 때 모든 상품을 "살 수 없어요"로 보이지 않게, 목록은 비워 둬요
    }
  }

  // ?add= 로 온 상품을 담아요. 이미 담겨 있으면 수량을 건드리지 않아요.
  // 서버가 답을 못 한 경우(네트워크 오류, 상태 없음)에는 true 를 돌려줘요: 주소의 add 를 남겨 새로고침이 다시 시도하게요.
  async function handleAdd(add) {
    if (add.state === 'bad') { setAlert(BAD_ADD); return false; }
    if (inCart(add.id)) return false;
    try {
      var rows = await readProducts([add.id]);
      if (!rows.length) { setAlert(HIDDEN_PROBLEM); return false; }
      await putQty(add.id, rows[0].minMa);
      return false;
    } catch (e) {
      fail(e);
      return !(e && typeof e.status === 'number');
    }
  }

  // 새로고침해도 또 담지 않게 주소에서 add 만 지워요 (다른 값과 #likes 는 그대로).
  function clearAdd() {
    var keep = location.search.replace(/^\?/, '').split('&').filter(function (p) { return p && p.split('=')[0] !== 'add'; });
    history.replaceState(null, '', location.pathname + (keep.length ? '?' + keep.join('&') : '') + (location.hash || ''));
  }

  async function init() {
    if (!KJ || !KJ.ready) {
      if (KJ && KJ.showSetupNotice) KJ.showSetupNotice($('setup'));
      $('tabs').hidden = true;
      $('panel-cart').hidden = true;
      $('panel-likes').hidden = true;
      $('panel-orders').hidden = true;
      $('panel-news').hidden = true; $('panel-talk').hidden = true;
      $('panel-works').hidden = true;
      $('kwon').hidden = true;
      return;
    }
    TABS.forEach(function (n, i) {
      $('tab-' + n).addEventListener('click', function () { setTab(n, true); });
      // 화살표·Home·End 로 탭을 옮겨요 (선택된 탭만 Tab 키로 닿으니까 꼭 필요해요)
      $('tab-' + n).addEventListener('keydown', function (ev) {
        var to = ev.key === 'ArrowRight' ? (i + 1) % TABS.length
          : ev.key === 'ArrowLeft' ? (i + TABS.length - 1) % TABS.length
          : ev.key === 'Home' ? 0
          : ev.key === 'End' ? TABS.length - 1 : -1;
        if (to < 0) return;
        if (ev.preventDefault) ev.preventDefault();
        setTab(TABS[to], true);
        $('tab-' + TABS[to]).focus();
      });
    });
    $('cart-pay').addEventListener('click', function () {
      if (!busy && canPay(view) && typeof hooks.onPay === 'function') hooks.onPay(view);
    });
    $('tabs').setAttribute('role', 'tablist');
    TABS.forEach(function (n) {
      $('tab-' + n).setAttribute('role', 'tab');
      $('tab-' + n).setAttribute('aria-controls', 'panel-' + n);
      $('panel-' + n).setAttribute('role', 'tabpanel');
      $('panel-' + n).setAttribute('aria-labelledby', 'tab-' + n);
    });
    $('cart-alert').setAttribute('aria-live', 'polite');
    // 위쪽 '마이페이지'나 이름을 이 화면에서 누르면 주소의 # 만 바뀌어서, 그때도 탭을 옮겨요
    var tabFromHash = function () { setTab(String(location.hash || '').slice(1), false); };
    if (window.addEventListener) window.addEventListener('hashchange', function () { if (!merchant) tabFromHash(); });
    tabFromHash();
    me = await KJ.requireLogin();
    if (!me) return; // 로그인 화면으로 보내는 중이에요 (?add 는 돌아올 주소에 실려 가요)
    if (me.role === 'merchant') { showMerchant(); return; }
    if (window.KJLeave) window.KJLeave.mount($('leave-box'), KJ, me);
    if (window.KJTalk) {
      talkBox = window.KJTalk.inbox($('talk-box'), KJ, 'u', function (n) { if (talkNew !== n) { talkNew = n; renderHead(); } });
      talkBox.load();
      newsBox = window.KJTalk.news($('news-box'), KJ, function (n) { if (newsNew !== n) { newsNew = n; renderHead(); } });
      if (tab === 'news') newsBox.show(); else newsBox.load();
    }
    var add = parseAdd(location.search);
    try {
      await loadCart();
    } catch (e) {
      fail(e);
      render();
      return; // 장바구니를 못 읽으면 담지 않고, ?add 도 남겨 둬서 새로고침하면 다시 해요
    }
    if (add.state !== 'none') {
      if (!(await handleAdd(add))) clearAdd();
    }
    render();
    if (tab === 'orders') await loadOrders();
    await loadLikes();
    render();
    await loadWorks();
  }

  window.KJCart = {
    kwonSay: kwonSay, PICKS: PICKS, pickPerStore: pickPerStore, pickAds: pickAds, stepQty: stepQty, canPay: canPay, parseAdd: parseAdd, safeImg: safeImg, orderHistory: orderHistory,
    fabricFacts: fabricFacts, myWorks: myWorks,
    formatWon: formatWon, formatQty: formatQty,
    hooks: hooks,
    getView: function () { return view; },
  };

  init().catch(function (e) { fail(e); });
})();
