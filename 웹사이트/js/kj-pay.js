/*
 * 토스 결제창 열기 (견적 화면 customer.js, 장바구니 화면 cart.js, 상인 광고 신청 kj-seller.js가 같이 써요) → 전역 KJToss
 * 결제창 스크립트(토스페이먼츠 SDK v2)는 처음 열 때 한 번만 불러와요. 시험 열쇠(test_)만 받아요.
 * 금액과 주문 번호는 서버가 준 주문의 값만 넣어요. 결과는 pay/success.html, pay/fail.html 로 돌아와요.
 */
(function () {
  'use strict';

  var TOSS_SDK = 'https://js.tosspayments.com/v2/standard';
  var SDK_FAIL = '결제창을 불러오지 못했어요. 잠시 뒤에 다시 눌러 주세요';
  var ORDER_NAME_MAX = 100;
  var loading = null;

  // 결제창 스크립트를 한 번만 불러와요. 실패하면 다음에 다시 시도할 수 있게 비워 둬요.
  function load() {
    if (window.TossPayments) return Promise.resolve();
    if (loading) return loading;
    loading = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = TOSS_SDK;
      s.async = true;
      s.addEventListener('load', function () {
        if (window.TossPayments) resolve();
        else { loading = null; reject(new Error(SDK_FAIL)); }
      });
      s.addEventListener('error', function () { loading = null; reject(new Error(SDK_FAIL)); });
      (document.head || document.body).append(s);
    });
    return loading;
  }

  /*
   * 결제창을 열어요. o = { key: 확인한 시험 열쇠, customerKey, amount, orderId, orderName }
   * 손님이 창을 닫거나 오류가 나면 SDK의 오류를 그대로 던져요(부르는 쪽이 문구를 보여요).
   */
  async function open(o) {
    await load();
    var payment = window.TossPayments(o.key).payment({ customerKey: o.customerKey });
    return payment.requestPayment({
      method: 'CARD',
      amount: { currency: 'KRW', value: o.amount },
      orderId: o.orderId,
      orderName: o.orderName,
      successUrl: location.origin + '/pay/success.html',
      failUrl: location.origin + '/pay/fail.html',
    });
  }

  // 장바구니 주문의 결제창 이름: "<첫 상품 이름> 외 N건" (한 줄이면 이름만). 모두 100자 안으로 첫 이름을 줄여요.
  function cartOrderName(items) {
    var list = Array.isArray(items) ? items : [];
    var first = list[0] && typeof list[0].productName === 'string' ? list[0].productName.replace(/\s+/g, ' ').trim() : '';
    if (!first) first = '원단';
    var suffix = list.length > 1 ? ' 외 ' + (list.length - 1) + '건' : '';
    var room = ORDER_NAME_MAX - Array.from(suffix).length;
    var chars = Array.from(first);
    if (chars.length > room) first = chars.slice(0, room - 1).join('') + '…';
    return first + suffix;
  }

  window.KJToss = { load: load, open: open, cartOrderName: cartOrderName };
})();
