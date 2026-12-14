/* 큰장이음 — 상인 센터(/seller/)에 로그인과 실제 견적 화면을 이어요.
 * seller/index.html 은 손대지 않고(스크립트 한 줄만 추가) 이 파일이 덧붙여요.
 *   1) 상인으로 로그인했으면 '견적·주문' 칸의 시연용 예시를 감추고, 실제 견적 화면(/quote/merchant.html)을 그 자리에 넣어요.
 *   2) 로그인 전이면 예시는 그대로 두고 로그인 안내를 보여 줘요.
 *   3) 위쪽 '사장님 화면' 글 옆에 가게 이름과 로그아웃을 넣어요.
 *   4) 주소가 /seller/#quote 이면 '견적·주문' 칸을 바로 열어요.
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
      if (mode === 'live') showLive(view); else showNote(view, mode);
      showAccount(u);
    }).catch(function () { /* 예시 그대로 */ });
  }

  window.KJSeller = KJSeller;
  if (typeof document === 'undefined' || !document.addEventListener) return;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
