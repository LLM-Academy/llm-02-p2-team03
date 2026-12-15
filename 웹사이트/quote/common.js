/*
 * 견적 화면 공통 (손님 대화 customer.js, 상인 merchant.js가 같이 써요) → 전역 KJQuote
 *
 * 브라우저 없이 시험할 수 있게 판단하는 부분은 순수 함수로 두었어요 (test/quote-pages.test.ts).
 * 서버·사용자·LLM에서 온 글자는 textContent나 DOM 만들기로만 화면에 넣어요 (마크업 해석 없음).
 */
(function () {
  'use strict';

  var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  // 상태 → 화면에 보일 말. locked 는 "더 바뀔 일이 없는 끝 상태"예요 (버튼 없음, 지켜보기를 멈춰요).
  var STATUS = {
    requested: { label: '요청', message: '사장님 확인을 기다리고 있어요', canDecide: true },
    countered: { label: '상인 확인 (다시 제안)', message: '사장님이 다시 제안하셨어요', canDecide: true },
    awaiting_payment: { label: '결제 대기', message: '결제를 기다리고 있어요', canPay: true },
    preparing: { label: '준비 중', message: '사장님이 준비하고 있어요' },
    ready: { label: '준비 완료', message: '준비가 끝났어요', locked: true },
    rejected: { label: '불가', message: '사장님이 어렵다고 하셨어요', locked: true },
    cancelled: { label: '취소', message: '요청을 취소했어요', locked: true },
  };

  function statusView(quote) {
    var status = quote && quote.status;
    var s = Object.prototype.hasOwnProperty.call(STATUS, status) ? STATUS[status] : null;
    if (!s) return { label: status ? String(status) : '', message: '', canPay: false, canDecide: false, locked: false };
    return { label: s.label, message: s.message, canPay: !!s.canPay, canDecide: !!s.canDecide, locked: !!s.locked };
  }

  // 주소의 ?s= 값이 UUID일 때만 돌려줘요.
  function sessionIdFromUrl(search) {
    if (typeof search !== 'string') return null;
    var m = /[?&]s=([^&#]*)/.exec(search);
    if (!m) return null;
    var v;
    try { v = decodeURIComponent(m[1]); } catch (e) { return null; }
    return UUID.test(v) ? v : null;
  }

  // 견적을 요청한 대화는 읽기만 돼요.
  function isLocked(session) {
    return !!(session && session.quoteRequestId);
  }

  /*
   * 실시간이 건강하면 가만히 있고, 끊기거나 오류이면(또는 실시간을 못 쓰면) intervalMs마다 poll을 불러요.
   *   subscribe(onEvent, onStatus) → 구독 해제 함수.  onStatus 에는 Supabase 구독 상태 글자가 와요.
   *   poll() → 최신 값을 다시 읽어 화면을 고쳐요 (Promise여도 되고, 실패해도 조용히 넘겨요).
   */
  function startWatch(opts) {
    var intervalMs = opts.intervalMs || 10000;
    var setT = opts.setTimer || function (fn, ms) { return setInterval(fn, ms); };
    var clearT = opts.clearTimer || function (t) { clearInterval(t); };
    var timer = null, off = null, stopped = false, wasDown = false;

    function runPoll() {
      if (stopped) return;
      try {
        var r = opts.poll();
        if (r && typeof r.catch === 'function') r.catch(function () {});
      } catch (e) { /* 다음 차례에 다시 해요 */ }
    }
    function startPolling() {
      wasDown = true;
      if (timer === null && !stopped) timer = setT(runPoll, intervalMs);
    }
    function stopPolling() {
      if (timer !== null) { clearT(timer); timer = null; }
    }
    function onStatus(status) {
      if (stopped) return;
      if (status === 'SUBSCRIBED') {
        stopPolling();
        if (wasDown) { wasDown = false; runPoll(); } // 끊겼던 동안 놓친 변화를 한 번 따라잡아요
      } else if (status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        startPolling();
      }
    }

    if (typeof opts.subscribe === 'function') {
      try { off = opts.subscribe(function () { runPoll(); }, onStatus); } catch (e) { off = null; startPolling(); }
    } else {
      startPolling();
    }

    return {
      stop: function () {
        stopped = true;
        stopPolling();
        if (typeof off === 'function') { try { off(); } catch (e) { /* 이미 닫혔어요 */ } }
        off = null;
      },
    };
  }

  // ── 결제 판단 (순수 함수) ─────────────────────────────────────

  var NEED_SETUP = '결제 설정이 필요해요';
  var TEST_ONLY = '시험용 결제 열쇠만 쓸 수 있어요';
  var ORDER_NAME_MAX = 100;

  // 토스 클라이언트 열쇠 확인. 비었으면 설정 안내, live_ 이거나 test_ 가 아니면 거절해요(시험 결제만 써요).
  function tossKeyCheck(key) {
    var k = typeof key === 'string' ? key.trim() : '';
    if (!k) return { ok: false, message: NEED_SETUP };
    if (k.indexOf('test_') !== 0) return { ok: false, message: TEST_ONLY };
    return { ok: true, key: k };
  }

  // 토스 결제창에 보일 주문 이름: 앞뒤 공백을 자르고 최대 100자(글자 단위). 비면 기본 이름을 써요.
  function orderNameOf(name) {
    var t = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : '';
    if (!t) return '원단 주문';
    var chars = Array.from(t);
    return chars.length > ORDER_NAME_MAX ? chars.slice(0, ORDER_NAME_MAX - 1).join('') + '…' : t;
  }

  // 견적에 맞는 주문 찾기: 견적이 가리키는 주문 번호 먼저, 없으면 견적 번호로.
  function orderForQuote(orders, quote) {
    if (!Array.isArray(orders) || !quote) return null;
    var i, o;
    if (quote.orderId) {
      for (i = 0; i < orders.length; i++) { o = orders[i]; if (o && o.id === quote.orderId) return o; }
    }
    for (i = 0; i < orders.length; i++) { o = orders[i]; if (o && o.quoteRequestId && o.quoteRequestId === quote.id) return o; }
    return null;
  }

  var REFUNDED = '품절로 취소되어 환불됐어요';

  // 결제 뒤 상인이 품절로 취소한 견적(주문이 있고, 사유가 품절인 불가)이면 환불 안내 문구를, 아니면 ''.
  function refundNote(quote) {
    if (!quote || quote.status !== 'rejected' || !quote.orderId) return '';
    return quote.merchant && quote.merchant.reason === '품절' ? REFUNDED : '';
  }

  /*
   * 견적 상태와 주문 상태로 손님 화면의 결제 버튼을 정해요.
   *   canPay          "결제하기" 버튼을 켜요 (견적이 결제 대기이고 주문이 결제 전일 때만)
   *   canCancelOrder  "주문 취소" 버튼을 보여요 (결제 전 주문)
   *   note            버튼 대신(또는 옆에) 보일 안내 글
   * order 는 undefined(아직 못 읽음) / null(없음) / 주문 객체.
   */
  function payPlan(quote, order) {
    var none = { canPay: false, canCancelOrder: false, note: '' };
    var refunded = refundNote(quote);
    if (refunded) return { canPay: false, canCancelOrder: false, note: refunded };
    if (!statusView(quote).canPay) return none;
    if (order === undefined) return { canPay: false, canCancelOrder: false, note: '주문을 확인하고 있어요' };
    if (!order) return { canPay: false, canCancelOrder: false, note: '주문을 찾지 못했어요. 잠시 뒤에 다시 열어 주세요' };
    if (order.status === 'pending_payment') return { canPay: true, canCancelOrder: true, note: '' };
    if (order.status === 'paid') return { canPay: false, canCancelOrder: false, note: '결제를 확인하고 있어요' };
    return { canPay: false, canCancelOrder: false, note: '취소된 주문이에요' };
  }

  // 상인 주문 줄 상태 → 화면에 보일 말, 버튼을 보일지(준비 중인 줄만).
  var ITEM_STATUS = {
    preparing: { label: '준비 중', actions: true },
    ready: { label: '준비 완료', actions: false },
    cancelled: { label: '품절로 취소', actions: false },
  };
  function itemView(item) {
    var s = item && Object.prototype.hasOwnProperty.call(ITEM_STATUS, item.prepStatus) ? ITEM_STATUS[item.prepStatus] : null;
    return s ? { visible: true, label: s.label, actions: s.actions } : { visible: false, label: '', actions: false };
  }

  // 실제 화면에서 쓰는 연결: KJ.onChange 로 실시간을 듣고, 안 되면 poll 로 물어요.
  function watchTable(table, filter, poll) {
    var KJ = window.KJ;
    return startWatch({
      poll: poll,
      subscribe: KJ && typeof KJ.onChange === 'function'
        ? function (cb, onStatus) { return KJ.onChange(table, filter, cb, onStatus); }
        : null,
    });
  }

  // 아이디를 실시간 필터에 넣기 전에 모양을 확인해요.
  function filterSafe(v) {
    return typeof v === 'string' && /^[A-Za-z0-9_-]+$/.test(v);
  }

  function won(n) { return Number(n).toLocaleString('ko-KR') + '원'; }

  function msgOf(e) {
    return (e && e.message) || '요청을 처리하지 못했어요';
  }

  // 상품 한 줄(products 표의 공개 읽기, 밑줄 이름) → 추천 카드의 '상품 보기' 창에 쓸 값.
  // 비어 있는 칸은 빼요. 못 읽은 상품이면 null.
  function productView(p, storeName) {
    if (!p || typeof p !== 'object') return null;
    var facts = [];
    var add = function (label, v) {
      if (Array.isArray(v)) v = v.filter(Boolean).join(', ');
      if (v != null && v !== '' && v !== false) facts.push([label, String(v)]);
    };
    add('가게', storeName);
    add('소재', p.blend || p.material);
    add('폭', p.width_cm ? p.width_cm + 'cm' : null);
    add('두께', p.thickness);
    add('색', p.color);
    add('무늬', p.pattern);
    add('촉감', p.touch);
    add('비침', p.sheer);
    add('신축성', p.stretch);
    add('용도', p.uses);
    add('세탁', p.wash);
    add('최소 주문', p.min_ma ? p.min_ma + '마부터 (' + (p.sell_unit_ma || 1) + '마 단위)' : null);
    add('태그', p.tags);
    var price = Number(p.price_per_ma);
    return {
      id: p.id, name: p.name || '', intro: p.intro || '', thumbPath: p.thumb_path || null, soldOut: p.in_stock === false,
      priceText: price > 0 ? won(price) + ' / 1마' : '가격 문의', facts: facts,
    };
  }

  // 요소 만들기: 글자는 모두 텍스트 노드로 넣어요.
  function h(tag, attrs) {
    var e = document.createElement(tag);
    for (var k in (attrs || {})) {
      var v = attrs[k];
      if (k === 'class') e.className = v;
      else if (k.indexOf('on') === 0) e.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) e.setAttribute(k, v);
    }
    var kids = Array.prototype.slice.call(arguments, 2);
    var flat = [];
    (function walk(list) {
      list.forEach(function (x) { if (Array.isArray(x)) walk(x); else flat.push(x); });
    })(kids);
    flat.forEach(function (kid) {
      if (kid != null && kid !== false) e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    });
    return e;
  }

  window.KJQuote = {
    statusView: statusView,
    sessionIdFromUrl: sessionIdFromUrl,
    isLocked: isLocked,
    startWatch: startWatch,
    watchTable: watchTable,
    filterSafe: filterSafe,
    tossKeyCheck: tossKeyCheck,
    orderNameOf: orderNameOf,
    orderForQuote: orderForQuote,
    refundNote: refundNote,
    payPlan: payPlan,
    itemView: itemView,
    productView: productView,
    won: won,
    msgOf: msgOf,
    h: h,
  };
})();
