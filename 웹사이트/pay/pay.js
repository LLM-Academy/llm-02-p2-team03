/*
 * 결제 결과 화면 (pay/success.html, pay/fail.html) → 전역 KJPay
 * 두 화면 모두 불러오는 순서: supabase-js → kj-config.js → kj-client.js → pay.js
 * 돌아갈 곳(장바구니 / 견적)은 주소가 아니라 서버의 주문(source)으로 정해요. 서버에서 주문을 찾지 못하면 첫 화면의 견적 창(/?quote=1)이에요.
 * 주소에서 온 글자는 모두 textContent 로만 화면에 넣어요 (마크업 해석 없음).
 * 어느 화면인지는 <body data-page="success|fail"> 로 알아요.
 */
(function () {
  'use strict';

  var BAD = '결제 정보가 올바르지 않아요';
  var ORDER_ID = /^[A-Za-z0-9_-]{6,64}$/;
  var QUOTE_ID = /^[A-Za-z0-9_-]+$/;
  var AD_ORDER = /^ad-/; // 상인의 광고비 결제 (api/_ads.mjs 가 만든 주문 번호). 확인은 서버가 하고, 돌아갈 곳은 늘 상인 화면이에요
  var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  var CODE_MAX = 100, MESSAGE_MAX = 300;

  // 주소의 ?이름=값 에서 처음 나온 값을 돌려줘요. 없거나 풀 수 없으면 null.
  function param(search, name) {
    if (typeof search !== 'string') return null;
    var parts = search.replace(/^\?/, '').split('#')[0].split('&');
    for (var i = 0; i < parts.length; i++) {
      var eq = parts[i].indexOf('=');
      var k = eq < 0 ? parts[i] : parts[i].slice(0, eq);
      if (k !== name) continue;
      try { return decodeURIComponent((eq < 0 ? '' : parts[i].slice(eq + 1)).replace(/\+/g, ' ')); } catch (e) { return null; }
    }
    return null;
  }

  // 토스가 성공 주소에 붙여 준 paymentKey, orderId, amount 를 서버에 보내기 전에 확인해요.
  function parsePayParams(search) {
    var paymentKey = param(search, 'paymentKey');
    var orderId = param(search, 'orderId');
    var amount = param(search, 'amount');
    if (!paymentKey || paymentKey.length > 200) return { ok: false, message: BAD };
    if (orderId === null || !ORDER_ID.test(orderId)) return { ok: false, message: BAD };
    if (amount === null || !/^[1-9][0-9]*$/.test(amount) || !Number.isSafeInteger(Number(amount))) return { ok: false, message: BAD };
    return { ok: true, paymentKey: paymentKey, orderId: orderId, amount: Number(amount) };
  }

  // 실패 주소의 code, message. 너무 길면 잘라요. 없으면 빈 글자.
  function parseFailParams(search) {
    var code = param(search, 'code') || '';
    var message = param(search, 'message') || '';
    return { code: code.slice(0, CODE_MAX), message: message.slice(0, MESSAGE_MAX) };
  }

  // 실패 주소의 글(message)은 누구나 바꿔 적을 수 있어서 화면에 그대로 보이지 않아요. 오류 코드로 우리 글을 골라요 (2026-12-15 점검).
  var FAIL_TEXT = {
    PAY_PROCESS_CANCELED: '결제를 취소했어요',
    USER_CANCEL: '결제를 취소했어요',
    PAY_PROCESS_ABORTED: '결제가 중간에 멈췄어요. 다시 시도해 주세요',
    REJECT_CARD_COMPANY: '카드 회사가 결제를 받아 주지 않았어요. 다른 카드로 해 보거나 카드 회사에 물어보세요',
  };
  function failText(code) {
    return Object.prototype.hasOwnProperty.call(FAIL_TEXT, code) ? FAIL_TEXT[code] : '결제를 마치지 못했어요';
  }

  function $(id) { return document.getElementById(id); }
  function msgOf(e) { return (e && e.message) || '요청을 처리하지 못했어요'; }
  function showAlert(text) {
    var a = $('alert');
    a.textContent = text || '';
    a.hidden = !text;
  }

  // 서버의 내 주문 목록(GET /api/shop/orders)에서 이 주문의 source 를 찾아요. 못 찾거나 읽지 못하면 null.
  async function sourceOf(KJ, orderId) {
    if (!KJ || typeof orderId !== 'string' || !ORDER_ID.test(orderId)) return null;
    try {
      var list = await KJ.api('/api/shop/orders');
      if (!Array.isArray(list)) return null;
      for (var i = 0; i < list.length; i++) if (list[i] && list[i].id === orderId) return list[i].source || null;
    } catch (e) { /* 못 찾으면 기본값으로 돌아가요 */ }
    return null;
  }

  // 결제가 끝나지 않은 주문의 돌아갈 곳. 장바구니 주문이면 장바구니, 아니면(못 찾음 포함) 기본값 첫 화면의 견적 창.
  function setUnpaidBack(source) {
    if (source === 'cart') {
      $('backLink').setAttribute('href', '/cart/');
      $('backLink').textContent = '장바구니로 돌아가기';
      return true;
    }
    $('backLink').setAttribute('href', '/?quote=1');
    return false;
  }

  function setAdBack() {
    $('backLink').setAttribute('href', '/seller/');
    $('backLink').textContent = '상인 화면으로 돌아가기';
  }

  // 한 화면을 여는 동안 승인 요청은 한 번만 보내요 (이중 전송 막기).
  var sent = false;

  // 주문이 견적에서 왔으면 그 대화로, 못 찾으면 견적 창만 열어요 (둘 다 첫 화면). (장바구니 주문은 runSuccess 에서 /cart/ 로 가요)
  async function backHref(KJ, order) {
    var id = order && order.quoteRequestId;
    if (typeof id !== 'string' || !QUOTE_ID.test(id)) return '/?quote=1';
    try {
      var q = await KJ.api('/api/quote/quotes/' + id);
      if (q && typeof q.sessionId === 'string' && UUID.test(q.sessionId)) return '/?quote=1&s=' + q.sessionId;
    } catch (e) { /* 못 찾아도 돌아갈 곳은 있어요 */ }
    return '/?quote=1';
  }

  async function runSuccess() {
    var KJ = window.KJ;
    if (!KJ || !KJ.ready) {
      if (KJ) KJ.showSetupNotice($('setup'));
      $('resultTitle').textContent = '결제 설정이 필요해요';
      return;
    }
    var me = await KJ.requireLogin();
    if (!me) return; // 로그인 화면으로 보내는 중이에요
    var p = parsePayParams(location.search);
    if (!p.ok) {
      $('resultTitle').textContent = '결제를 확인하지 못했어요';
      showAlert(p.message);
      return;
    }
    if (sent) return;
    sent = true;
    var isAd = AD_ORDER.test(p.orderId);
    try {
      if (isAd) {
        setAdBack();
        await KJ.api('/api/ads', { action: 'pay-confirm', paymentKey: p.paymentKey, orderId: p.orderId, amount: p.amount });
        $('resultTitle').textContent = '고마워요, 사장님! 결제가 끝났어요';
        $('resultText').textContent = '광고 신청이 관리자에게 접수됐어요. 승인하면 상인 화면에서 알려 드릴게요.';
        return;
      }
      var r = await KJ.api('/api/shop/payments/confirm', { paymentKey: p.paymentKey, orderId: p.orderId, amount: p.amount });
      $('resultTitle').textContent = '결제가 끝났어요';
      // 어디로 돌아갈지는 주소가 아니라 서버가 돌려준 주문(source)으로 정해요.
      if (r && r.order && r.order.source === 'cart') {
        $('resultText').textContent = '가게마다 사장님이 준비를 시작해요.';
        $('backLink').setAttribute('href', '/cart/#orders');
        $('backLink').textContent = '주문 내역 보기';
        return;
      }
      $('resultText').textContent = '사장님이 준비를 시작해요. 진행 상황은 견적 화면에서 볼 수 있어요.';
      $('backLink').setAttribute('href', await backHref(KJ, r && r.order));
    } catch (e) {
      $('resultTitle').textContent = '결제를 확인하지 못했어요';
      showAlert(msgOf(e));
      if (e && (e.status === 402 || e.status === 500 || e.status === 502 || e.status === 503)) {
        $('resultText').textContent = '잠시 뒤에 이 화면을 새로고침하면 다시 확인해요. 같은 결제가 두 번 되지는 않아요.';
      }
      if (!isAd) setUnpaidBack(await sourceOf(KJ, p.orderId));
    }
  }

  async function runFail() {
    var f = parseFailParams(location.search);
    showAlert(failText(f.code));
    var c = $('failCode');
    c.textContent = f.code ? '오류 코드: ' + f.code : '';
    c.hidden = !f.code;
    if (AD_ORDER.test(param(location.search, 'orderId') || '')) {
      setAdBack();
      $('failHint').textContent = '돈은 빠져나가지 않았어요. 상인 화면에서 다시 신청할 수 있어요.';
      return;
    }
    // 로그인돼 있을 때만 서버에 물어요 (실패 화면에서 로그인 화면으로 보내지 않아요)
    var KJ = window.KJ, orderId = param(location.search, 'orderId'), source = null;
    if (KJ && KJ.ready && orderId && ORDER_ID.test(orderId)) {
      try { if (await KJ.user()) source = await sourceOf(KJ, orderId); } catch (e) { source = null; }
    }
    if (!setUnpaidBack(source)) return;
    $('failHint').textContent = '돈은 빠져나가지 않았어요. 장바구니에서 다시 결제할 수 있어요.';
    // 장바구니 주문은 결제 대기 주문을 취소해요(그대로 두면 주문 내역에 "결제를 기다리고 있어요"로 남아요).
    // 장바구니는 그대로라 다시 결제하면 새 주문이 생겨요. 승인이 진행 중이면 서버가 거절하고(409), 그때는 그대로 둬요.
    // 견적 주문은 취소하지 않아요: 견적 화면에서 같은 주문으로 다시 결제해요.
    try { await KJ.api('/api/shop/orders/' + encodeURIComponent(orderId) + '/cancel', {}); } catch (e) { /* 화면은 그대로 */ }
  }

  window.KJPay = { parsePayParams: parsePayParams, parseFailParams: parseFailParams };

  var page = document.body && document.body.getAttribute ? document.body.getAttribute('data-page') : null;
  if (page === 'success') runSuccess().catch(function (e) { showAlert(msgOf(e)); });
  else if (page === 'fail') runFail().catch(function () { /* 기본 링크(/?quote=1)가 남아요 */ });
})();
