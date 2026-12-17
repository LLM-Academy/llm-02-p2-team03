/*
 * 큰장이음 첫 화면 연결 (전역 KJNav)
 *
 * 첫 화면(index.html, js/main.js)은 건드리지 않고, 그 위에 얹어서
 *   1) "준비 중"이던 계정 메뉴(로그인·회원가입·마이페이지·상인 입점)를 실제 화면으로 잇고
 *   2) 장바구니 버튼을 장바구니 화면(/cart/)으로 잇고
 *   3) 견적 도우미(/?quote=1)를 여는 입구를 화면 구석(떠 있는 버튼)에 넣어요. (주 메뉴에서는 뺌, 2026-12-15)
 *      눌렀을 때 첫 화면 오른쪽에 창으로 여는 것은 js/kj-dock.js 가 해요. (2026-12-16)
 *   4) 로그인한 사람에게는 '로그인·회원가입' 자리에 이름과 '로그아웃'을 보여 줘요.
 *      (로그인 상태를 알려고 Supabase 도우미 스크립트 세 개를 여기서 직접 불러와요)
 * index.html 에서 js/main.js 다음에 불러와요: <script src="js/kj-nav.js"></script>
 */
(function () {
  'use strict';

  var QUOTE = '/?quote=1';
  var CART = '/cart/';
  var TARGETS = {
    '로그인': '/login/',
    '회원가입': '/login/#signup',
    '마이페이지': '/cart/#orders',
    '상인 입점': '/seller/',
    '장바구니': '/cart/',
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
    if (!nav) return; // 첫 화면이 아닌 곳(장바구니 등)에는 입구를 더 넣지 않아요
    var style = document.createElement('style');
    style.textContent =
      '#kj-quote-fab{position:fixed;right:20px;bottom:20px;z-index:900;display:flex;align-items:center;gap:12px;' +
      'padding:11px 24px 11px 88px;border-radius:999px;background:#b5532a;color:#fff;border:3px solid #fff;line-height:1.3;' +
      'text-decoration:none;box-shadow:0 10px 28px rgba(60,30,10,.38);transition:transform .2s,background .2s}' +
      '#kj-quote-fab:hover{background:#97431f;transform:translateY(-3px)}' +
      '#kj-quote-fab img{position:absolute;left:8px;bottom:3px;width:72px;height:72px;border-radius:50%;background:#f6e7de;border:3px solid #fff;box-shadow:0 4px 10px rgba(60,30,10,.25)}' +
      '#kj-quote-fab small{display:block;font-size:12.5px;font-weight:500;color:#ffe9dc}' +
      '#kj-quote-fab b{display:block;font-size:18px;font-weight:800;letter-spacing:-.02em;white-space:nowrap}' +
      '#kj-quote-fab:focus-visible{outline:3px solid #1f1a17;outline-offset:3px}' +
      '#kj-quote-fab{transition:transform .2s,background .2s,opacity .2s,visibility 0s}' +
      '#kj-quote-fab.is-tucked{opacity:0;visibility:hidden;transform:translateY(16px);transition:transform .2s,opacity .2s,visibility 0s .2s}' +
      '#kj-quote-fab span{overflow:hidden;white-space:nowrap}' +
      '#kj-quote-fab.is-small{width:78px;height:78px;box-sizing:border-box;padding:0;gap:0}#kj-quote-fab.is-small span{width:0;opacity:0}' +
      '#kj-quote-fab.is-small img{left:0;bottom:0}' +
      '@media (hover:hover){#kj-quote-fab.is-small:hover,#kj-quote-fab.is-small:focus-visible{width:auto;height:auto;padding:11px 24px 11px 88px;gap:12px}' +
      '#kj-quote-fab.is-small:hover span,#kj-quote-fab.is-small:focus-visible span{width:auto;opacity:1}#kj-quote-fab.is-small:hover img,#kj-quote-fab.is-small:focus-visible img{left:8px;bottom:3px}}' +
      '@keyframes kj-hello{0%,100%{transform:rotate(0)}25%{transform:rotate(-9deg)}75%{transform:rotate(9deg)}}' +
      '@media (prefers-reduced-motion:no-preference){#kj-quote-fab img{animation:kj-hello .7s ease-in-out 1.2s 3}#kj-quote-fab:hover img{animation:kj-hello .7s ease-in-out infinite}}' +
      '@media (max-width:520px){#kj-quote-fab.is-small{width:62px;height:62px;padding:0}#kj-quote-fab.is-small img{left:0}#kj-quote-fab{right:12px;bottom:12px;padding:8px 18px 8px 68px}#kj-quote-fab img{left:6px;width:56px;height:56px}#kj-quote-fab small{font-size:11.5px}#kj-quote-fab b{font-size:15.5px}}';
    document.head.appendChild(style);
    var fab = document.createElement('a');
    fab.setAttribute('id', 'kj-quote-fab');
    fab.setAttribute('href', QUOTE);
    fab.setAttribute('aria-label', 'Mr.권에게 견적 도와줘 (원단 견적 도우미 열기)');
    // 디자이너 권(큰장이음 캐릭터) 얼굴 + "Mr.권에게 견적 도와줘" (2026-12-15 사용자 요청)
    var face = document.createElement('img');
    face.setAttribute('src', '/images/kwon/kwon-face.webp');
    face.setAttribute('alt', '');
    face.setAttribute('width', '72');
    face.setAttribute('height', '72');
    fab.appendChild(face);
    var label = document.createElement('span');
    var hint = document.createElement('small');
    hint.textContent = '얼마나 살지 모르겠다면';
    var name = document.createElement('b');
    name.textContent = 'Mr.권에게 견적 도와줘';
    label.appendChild(hint);
    label.appendChild(name);
    fab.appendChild(label);
    document.body.appendChild(fab);
    // 배너 위에 겹치면 잠깐 숨겨요: 배너 오른쪽 아래의 권과 광고 원단을 가리지 않게 (2026-12-16 평가: 배너가 잘려)
    var hero = document.querySelector ? document.querySelector('.hero') : null, queued = false;
    if (!hero || !fab.getBoundingClientRect) return;
    var check = function () {
      queued = false;
      if (hero.hidden) { fab.classList.remove('is-tucked'); return; }
      var h = hero.getBoundingClientRect(), f = fab.getBoundingClientRect();
      fab.classList.toggle('is-tucked', h.height > 0 && h.bottom > f.top + 8 && h.top < f.bottom);
    };
    // 원단 값과 맨 아래 링크를 가리지 않게 (2026-12-16 점검): 6초 뒤나 화면을 내리면 얼굴만 남기고, 맨 아래 칸이 보이면 그 위로 올린다
    var foot = document.querySelector('.site-footer');
    var shrink = function () { fab.classList.add('is-small'); };
    window.setTimeout(shrink, 6000);
    // 상점 페이지처럼 짧은 화면은 내리지 않아도 맨 아래 칸이 보이므로, 처음 그릴 때와 높이가 바뀔 때도 올린다 (2026-12-17)
    var raise = function () {
      var lift = foot ? window.innerHeight - foot.getBoundingClientRect().top : 0;
      fab.style.marginBottom = lift > 0 ? Math.round(lift) + 'px' : '';
    };
    window.addEventListener('scroll', function () {
      if (window.scrollY > 160) shrink();
      raise();
    }, { passive: true });
    window.addEventListener('resize', raise);
    if (window.ResizeObserver) new ResizeObserver(raise).observe(document.body);
    raise();
    var soon = function () { if (!queued) { queued = true; window.requestAnimationFrame(check); } };
    window.addEventListener('scroll', soon, { passive: true });
    window.addEventListener('resize', soon);
    window.addEventListener('load', soon);
    if (window.ResizeObserver && hero) new ResizeObserver(soon).observe(hero);
    check();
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

  // 상인이 손님 화면을 보러 왔을 때: 화면 위에 '상인 페이지로 돌아가기' 띠를 크게 (2026-12-16 피드백: 손님 화면에서 상인 페이지로 다시 못 감)
  KJNav.mountSellerReturn = function (user) {
    if (!user || user.role !== 'merchant' || typeof document === 'undefined' || !document.body) return null;
    if (/^\/seller\//.test(window.location.pathname) || document.getElementById('kj-seller-return')) return null;
    var bar = document.createElement('div');
    bar.id = 'kj-seller-return';
    bar.setAttribute('role', 'note');
    bar.style.cssText = 'position:sticky;top:0;z-index:1000;display:flex;gap:12px;align-items:center;justify-content:center;flex-wrap:wrap;background:#1d1e20;color:#fff;padding:10px 16px;font-size:15px';
    var t = document.createElement('span');
    t.textContent = '사장님은 지금 손님 화면을 보고 있어요.';
    var a = document.createElement('a');
    a.href = '/seller/';
    a.textContent = '🛠 상인 페이지로 돌아가기';
    a.style.cssText = 'background:#fff;color:#1d1e20;font-weight:800;border-radius:99px;padding:7px 16px;text-decoration:none';
    bar.appendChild(t); bar.appendChild(a);
    document.body.insertBefore(bar, document.body.firstChild);
    return bar;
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
    kj.user().then(function (u) { KJNav.applyAccount(wired, u, kj); KJNav.mountSellerReturn(u); if (window.KJTalk && window.KJTalk.bell) window.KJTalk.bell(kj, u, document.querySelector('.account')); }).catch(function () { /* 로그인 전 모습 그대로 */ });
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
