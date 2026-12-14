/*
 * 큰장이음 첫 화면 연결 (전역 KJNav)
 *
 * 첫 화면(index.html, js/main.js)은 건드리지 않고, 그 위에 얹어서
 *   1) "준비 중"이던 계정 메뉴(로그인·회원가입·마이페이지·상인 입점)를 실제 화면으로 잇고
 *   2) 장바구니 버튼을 장바구니 화면(/cart/)으로 잇고
 *   3) 견적 도우미(/quote/)로 가는 입구를 주 메뉴와 화면 구석(떠 있는 버튼)에 넣어요.
 * index.html 에서 js/main.js 다음에 불러와요: <script src="js/kj-nav.js"></script>
 */
(function () {
  'use strict';

  var QUOTE = '/quote/';
  var CART = '/cart/';
  var TARGETS = {
    '로그인': '/login/',
    '회원가입': '/login/#signup',
    '마이페이지': '/cart/#orders',
    '상인 입점': '/quote/merchant.html',
    '상인 입점 신청': '/quote/merchant.html',
  };

  var KJNav = {};
  // 메뉴 글자로 갈 곳을 정해요. 모르는 글자는 null (그 메뉴는 그대로 둬요).
  KJNav.targetFor = function (text) {
    var key = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    return Object.prototype.hasOwnProperty.call(TARGETS, key) ? TARGETS[key] : null;
  };
  window.KJNav = KJNav;

  var wired = [];

  function wireLinks() {
    var list = document.querySelectorAll('a[data-soon]');
    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      var to = KJNav.targetFor(a.textContent);
      if (!to) continue;
      a.setAttribute('href', to);
      a.removeAttribute('data-soon');
      wired.push(a);
    }
  }

  // main.js 가 같은 링크와 버튼에 이미 "준비 중" 처리를 걸어 뒀어요.
  // 문서 단계에서 먼저 잡아 전달을 멈추면 그 처리는 돌지 않고, 링크의 기본 이동만 남아요.
  function onClick(e) {
    var t = e.target;
    if (!t || typeof t.closest !== 'function') return;
    if (t.closest('#cart-btn')) {
      e.stopImmediatePropagation();
      window.location.href = CART;
      return;
    }
    var a = t.closest('a');
    if (a && wired.indexOf(a) !== -1) e.stopImmediatePropagation();
  }

  function addQuoteEntries() {
    var nav = document.getElementById('main-nav');
    if (nav) {
      var link = document.createElement('a');
      link.setAttribute('href', QUOTE);
      link.textContent = '견적 도우미';
      nav.appendChild(link);
    }
    var style = document.createElement('style');
    style.textContent =
      '#kj-quote-fab{position:fixed;right:20px;bottom:20px;z-index:900;display:inline-flex;align-items:center;gap:8px;' +
      'padding:14px 20px;border-radius:999px;background:#b5532a;color:#fff;font-weight:700;font-size:15px;' +
      'text-decoration:none;box-shadow:0 6px 18px rgba(60,30,10,.28)}' +
      '#kj-quote-fab:hover{background:#97431f}' +
      '#kj-quote-fab:focus-visible{outline:3px solid #1f1a17;outline-offset:3px}' +
      '@media (max-width:520px){#kj-quote-fab{right:12px;bottom:12px;padding:12px 16px;font-size:14px}}';
    document.head.appendChild(style);
    var fab = document.createElement('a');
    fab.setAttribute('id', 'kj-quote-fab');
    fab.setAttribute('href', QUOTE);
    fab.setAttribute('aria-label', '원단 견적 도우미 열기');
    fab.textContent = '💬 견적 도우미';
    document.body.appendChild(fab);
  }

  function start() {
    wireLinks();
    addQuoteEntries();
    document.addEventListener('click', onClick, true);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
