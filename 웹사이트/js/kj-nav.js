/*
 * 큰장이음 첫 화면 연결 (전역 KJNav)
 *
 * 첫 화면(index.html, js/main.js)은 건드리지 않고, 그 위에 얹어서
 *   1) "준비 중"이던 계정 메뉴(로그인·회원가입·마이페이지·상인 입점)를 실제 화면으로 잇고
 *   2) 장바구니 버튼을 장바구니 화면(/cart/)으로 잇고
 *   3) 견적 도우미(/quote/)로 가는 입구를 주 메뉴와 화면 구석(떠 있는 버튼)에 넣어요.
 *   4) 로그인한 사람에게는 '로그인·회원가입' 자리에 이름과 '로그아웃'을 보여 줘요.
 *      (로그인 상태를 알려고 Supabase 도우미 스크립트 세 개를 여기서 직접 불러와요)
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
    '상인 입점': '/seller/',
    '견적 도우미': '/quote/',
    '장바구니': '/cart/',
    '상인 입점 신청': '/seller/',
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
      // 위쪽 계정 메뉴의 '상인 입점'은 보여 주지 않아요. 상인은 '마이페이지'로 상인 센터에 들어가요
      if (String(a.textContent).replace(/\s+/g, ' ').trim() === '상인 입점') { a.hidden = true; a.style.display = 'none'; }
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
    if (!a || wired.indexOf(a) === -1) return;
    e.stopImmediatePropagation();
    if (a.getAttribute('data-kj-logout') !== null && window.KJ) {
      // 로그아웃: 토큰을 지운 다음 첫 화면을 새로 열어요
      e.preventDefault();
      window.KJ.signOut().then(function () { window.location.href = '/'; }, function () { window.location.href = '/'; });
    }
  }

  function addQuoteEntries() {
    var nav = document.getElementById('main-nav');
    if (!nav) return; // 첫 화면이 아닌 곳(견적 도우미·장바구니)에는 입구를 더 넣지 않아요
    var link = document.createElement('a');
    link.setAttribute('href', QUOTE);
    link.textContent = '견적 도우미';
    nav.appendChild(link);
    var style = document.createElement('style');
    style.textContent =
      '#kj-quote-fab{position:fixed;right:20px;bottom:20px;z-index:900;display:inline-flex;align-items:center;gap:8px;' +
      'padding:14px 20px;border-radius:999px;background:#b5532a;color:#fff;font-weight:700;font-size:15px;' +
      'text-decoration:none;box-shadow:0 6px 18px rgba(60,30,10,.28)}' +
      '#kj-quote-fab:hover{background:#97431f}' +
      '#kj-quote-fab img{width:34px;height:34px;margin:-8px 0 -8px -10px;border-radius:50%;background:#f6e7de}' +
      '#kj-quote-fab:focus-visible{outline:3px solid #1f1a17;outline-offset:3px}' +
      '@media (max-width:520px){#kj-quote-fab{right:12px;bottom:12px;padding:12px 16px;font-size:14px}#kj-quote-fab img{width:30px;height:30px}}';
    document.head.appendChild(style);
    var fab = document.createElement('a');
    fab.setAttribute('id', 'kj-quote-fab');
    fab.setAttribute('href', QUOTE);
    fab.setAttribute('aria-label', '디자이너 권에게 견적 도와줘 (원단 견적 도우미 열기)');
    // 디자이너 권(큰장이음 캐릭터) 얼굴 + "권에게 견적 도와줘" (2026-12-15 사용자 요청)
    var face = document.createElement('img');
    face.setAttribute('src', '/images/kwon/kwon-face.webp');
    face.setAttribute('alt', '');
    face.setAttribute('width', '34');
    face.setAttribute('height', '34');
    fab.appendChild(face);
    var label = document.createElement('span');
    label.textContent = '권에게 견적 도와줘';
    fab.appendChild(label);
    document.body.appendChild(fab);
  }

  // 로그인한 사람용으로 계정 메뉴를 바꿔요: 로그인 → 이름(내 화면으로), 회원가입 → 로그아웃, 마이페이지 → 내 화면.
  // links 는 이 파일이 이은 링크들(wired), kj 는 KJ 도우미. 바꾼 링크 수를 돌려줘요.
  KJNav.applyAccount = function (links, user, kj) {
    if (!user || !kj) return 0;
    var info = kj.accountLinks(user);
    var changed = 0;
    for (var i = 0; i < links.length; i++) {
      var a = links[i];
      var to = a.getAttribute('href');
      if (to === '/login/') {
        a.textContent = info.label;
        a.setAttribute('href', info.home);
        changed++;
      } else if (to === '/login/#signup') {
        a.textContent = '로그아웃';
        a.setAttribute('href', '/');
        a.setAttribute('data-kj-logout', '');
        changed++;
      } else if (to === '/cart/#orders') {
        a.setAttribute('href', info.home);
        changed++;
      }
    }
    return changed;
  };

  function loadScript(src, next) {
    var el = document.createElement('script');
    el.setAttribute('src', src);
    el.src = src;
    el.onload = next;
    el.onerror = function () { /* 못 불러오면 메뉴는 로그인 전 모습 그대로 둬요 */ };
    document.head.appendChild(el);
  }

  function showAccount() {
    var kj = window.KJ;
    if (!kj || !kj.ready) return;
    kj.user().then(function (u) { KJNav.applyAccount(wired, u, kj); }).catch(function () { /* 로그인 전 모습 그대로 */ });
  }

  function loadAccount() {
    // 관리자 비교 화면(?slot=)은 배너만 보는 작은 틀이라 로그인 도우미를 읽지 않아요 (틀 14개가 모두 읽어 관리자 화면이 느렸음, 2026-12-15)
    if ((window.KEUNJANG_CONFIG || {}).frameSlot) return;
    if (window.KJ) { showAccount(); return; }
    loadScript('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2', function () {
      loadScript('/js/kj-config.js', function () { loadScript('/js/kj-client.js', showAccount); });
    });
  }

  // 비밀번호 바꾸기 메일의 링크가 첫 화면으로 떨어지면(Supabase 에 로그인 화면 주소가 안 적혀 있을 때) 로그인 화면으로 넘겨요
  KJNav.recoveryTarget = function (hash) {
    return /(^#|&)(type=recovery|error_code=otp_expired)(&|$)/.test(String(hash || '')) ? '/login/' + hash : null;
  };

  function start() {
    var to = KJNav.recoveryTarget(window.location && window.location.hash);
    if (to) { window.location.replace(to); return; }
    wireLinks();
    addQuoteEntries();
    document.addEventListener('click', onClick, true);
    loadAccount();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
