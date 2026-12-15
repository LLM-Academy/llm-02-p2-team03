/*
 * 장바구니에 담은 원단의 '고른 색' (2026-12-15 사용자 요청) → 전역 KJColors
 *
 * 장바구니 표(cart_items)에는 색 칸이 없어서, 고른 색은 이 브라우저에만 손님별로 적어 둬요.
 * 주문할 때 cart.js 가 서버에 함께 보내면, 서버가 주문 줄의 원단 이름 뒤에 "(색: 네이비)"로 붙여서
 * 그때부터는 손님의 주문 내역과 가게 화면에 모두 보여요.
 * 한 원단은 장바구니에 한 줄뿐이라 색도 하나예요.
 * 쓰는 곳: index.html(js/main.js), cart/index.html(cart/cart.js)
 */
(function () {
  'use strict';

  var NAME = /^[가-힣A-Za-z0-9 ·/()-]{1,20}$/; // 서버(backend/src/routes/shop.ts)와 같은 규칙
  function keyOf(uid) { return 'kj-cart-colors:' + uid; }

  function read(uid) {
    if (!uid) return {};
    try {
      var v = JSON.parse(localStorage.getItem(keyOf(uid)) || '{}');
      return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    } catch (e) { return {}; }
  }
  function write(uid, all) {
    try { localStorage.setItem(keyOf(uid), JSON.stringify(all)); } catch (e) { /* 저장을 막아 둔 브라우저: 색 없이 담겨요 */ }
  }
  function own(all, id) {
    return Object.prototype.hasOwnProperty.call(all, id) && typeof all[id] === 'string' && NAME.test(all[id]) ? all[id] : '';
  }

  window.KJColors = {
    get: function (uid, id) { return own(read(uid), id); },
    set: function (uid, id, color) {
      if (!uid || !NAME.test(String(color))) return;
      var all = read(uid);
      all[id] = String(color);
      write(uid, all);
    },
    // 장바구니에 있는 원단의 색만 남겨요 (빼거나 결제한 원단의 색이 다음에 담을 때 튀어나오지 않게)
    keep: function (uid, ids) {
      var all = read(uid);
      var gone = Object.keys(all).filter(function (id) { return ids.indexOf(id) < 0; });
      if (!gone.length) return;
      gone.forEach(function (id) { delete all[id]; });
      write(uid, all);
    },
    // 주문에 보낼 { 원단 번호: 색 }
    pick: function (uid, ids) {
      var all = read(uid), out = {};
      ids.forEach(function (id) { var c = own(all, id); if (c) out[id] = c; });
      return out;
    },
  };
})();
