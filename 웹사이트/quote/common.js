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
    won: won,
    msgOf: msgOf,
    h: h,
  };
})();
