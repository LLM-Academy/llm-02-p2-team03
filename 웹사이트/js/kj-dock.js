/*
 * 디자이너 권 견적 창 (전역 KJDock, 2026-12-16 사용자: 새 화면 말고 개발자 도구처럼 옆에 나란히)
 *
 * 견적 도우미는 따로 페이지가 없고, 첫 화면(index.html) 오른쪽에 붙는 이 창에서만 써요. 첫 화면은 그만큼 좁아져서 계속 쓸 수 있어요.
 *   - 넓은 화면(1100px~)      보던 화면을 왼쪽으로 좁히고 나란히. 줄자 모양 손잡이로 폭을 바꿔요
 *   - 그보다 좁은 화면         오른쪽 위에 얹어요
 *   - 휴대폰(~760px)          아래에서 올라와요
 * 여는 주소는 /?quote=1 (대화는 &s=, 원단은 &fabric=). 첫 화면에서 누르면 바로 열리고, 장바구니·결제 화면에서 누르면 첫 화면으로 가서 열려요.
 * 다른 화면에 다녀와도(장바구니 등) 하던 대화가 이어져요.
 * 창 안의 내용은 /quote/?dock=1 (quote/index.html + customer.js) 이고, 그 안에서 window.parent.KJDock 로 닫기·로그인·결제를 부탁해요.
 * 불러오는 순서: css/kj-dock.css, 그리고 js/kj-nav.js 보다 먼저 (링크를 먼저 잡아야 해요).
 */
(function () {
  'use strict';

  var root = window, doc = document;
  var KEY = 'kj-dock', WIDTH_KEY = 'kj-dock-width';
  var PUSH_FROM = 1100, SHEET_TO = 760;
  var MIN = 360, MAX = 760, PAGE_MIN = 640;

  var KJDock = {};

  // ── 순수 함수 (test/kj-dock.test.ts) ────────────────────────

  // 견적을 묻는 주소(/?quote=1, 예전 주소 /quote/)면 창 안에 열 주소, 아니면 null. 대화(s)와 원단(fabric)만 넘겨요.
  KJDock.srcFor = function (href, base) {
    var u;
    try { u = new URL(href, base); } catch (e) { return null; }
    if (u.origin !== new URL(base).origin) return null;
    if (!(u.pathname === '/' && u.searchParams.has('quote')) && !/^\/quote\/(index\.html)?$/.test(u.pathname)) return null;
    var out = '/quote/?dock=1';
    ['s', 'fabric'].forEach(function (k) {
      var v = u.searchParams.get(k);
      if (v && /^[A-Za-z0-9-]{1,64}$/.test(v)) out += '&' + k + '=' + v;
    });
    return out;
  };

  // 창 폭: 너무 좁지도, 보던 화면을 못 쓰게 넓지도 않게
  KJDock.fitWidth = function (want, win) {
    var w = Number(want) > 0 ? Number(want) : win >= 1600 ? 460 : 420;
    return Math.round(Math.max(MIN, Math.min(w, MAX, win - PAGE_MIN)));
  };

  // 화면 폭 조건을 창 폭만큼 옮겨요: 창이 440px 를 쓰면 (max-width: 960px) 는 1400px 부터 맞아야 해요
  KJDock.shiftQuery = function (query, px) {
    return String(query).replace(/\((min|max)-width:\s*([\d.]+)px\)/g, function (all, side, n) {
      return '(' + side + '-width: ' + (Number(n) + px) + 'px)';
    });
  };

  // 화면 폭 단위(vw)도 남은 폭 기준으로 바꿔요
  KJDock.shiftVw = function (css) {
    return String(css).replace(/(-?\d*\.?\d+)vw\b/g, 'calc($1 * var(--kj-vw))');
  };

  root.KJDock = KJDock;

  // 다른 화면 안에 작게 들어간 경우(관리자 배너 비교 틀, 상인 화면 안)에는 창을 달지 않아요
  if (root.parent && root.parent !== root) return;
  if (!doc.documentElement || !doc.documentElement.classList) return;

  var html = doc.documentElement;
  var box = null, frame = null, tape = null, scrim = null;
  var opened = false, push = 0, opener = null, announcing = false;
  var backStep = false; // 휴대폰에서 창을 열며 방문 기록을 한 칸 만들었는지

  // ── 기억: 이 탭에서 창이 열려 있었는지, 어느 대화였는지 ────────

  function recall() {
    try { return JSON.parse(root.sessionStorage.getItem(KEY)) || {}; } catch (e) { return {}; }
  }
  function keep(patch) {
    try { root.sessionStorage.setItem(KEY, JSON.stringify(Object.assign(recall(), patch))); } catch (e) { /* 기억 없이 써요 */ }
  }
  function savedWidth() {
    try { return Number(root.localStorage.getItem(WIDTH_KEY)) || 0; } catch (e) { return 0; }
  }

  // ── 보던 화면 좁히기 ───────────────────────────────────────
  // 화면 모양(css)은 창 크기를 보고 바뀌는데, 창 크기는 그대로라서 조건과 vw 를 남은 폭에 맞춰 옮겨요.

  var original = new WeakMap(); // 규칙 → 원래 글
  function eachRule(rules, fn) {
    for (var i = 0; i < rules.length; i++) {
      fn(rules[i]);
      if (rules[i].cssRules && rules[i].cssRules.length) eachRule(rules[i].cssRules, fn);
    }
  }
  function shiftPage(px) {
    Array.prototype.forEach.call(doc.styleSheets, function (sheet) {
      if (/kj-dock\.css/.test(sheet.href || '')) return; // 창 모양은 진짜 창 크기를 봐요
      var rules;
      try { rules = sheet.cssRules; } catch (e) { return; } // 글씨체처럼 다른 곳에서 온 것
      if (!rules) return;
      eachRule(rules, function (r) {
        if (r.media && r.media.mediaText !== undefined) {
          if (!original.has(r)) original.set(r, r.media.mediaText);
          var m = KJDock.shiftQuery(original.get(r), px);
          if (r.media.mediaText !== m) r.media.mediaText = m;
        } else if (r.style && r.selectorText !== undefined) {
          if (!original.has(r)) {
            if (!/\dvw\b/.test(r.style.cssText)) return;
            original.set(r, r.style.cssText);
          }
          var css = px ? KJDock.shiftVw(original.get(r)) : original.get(r);
          if (r.style.cssText !== css) r.style.cssText = css;
        }
      });
    });
  }

  // 자바스크립트가 묻는 화면 폭도 같은 답이 나오게 (kj-menu.js 의 펼침 칸, main.js 의 이유 칸)
  if (typeof root.matchMedia === 'function') {
    var realMedia = root.matchMedia.bind(root);
    root.matchMedia = function (q) { return realMedia(push ? KJDock.shiftQuery(q, push) : q); };
  }

  function layout() {
    var win = root.innerWidth;
    var w = KJDock.fitWidth(savedWidth(), win);
    var sheet = win <= SHEET_TO;
    push = opened && win >= PUSH_FROM ? w : 0;
    html.style.setProperty('--kj-dock', w + 'px');
    html.style.setProperty('--kj-vw', 'calc((100vw - ' + push + 'px) / 100)');
    html.classList.toggle('kj-docked', opened);
    html.classList.toggle('kj-pushed', push > 0);
    html.classList.toggle('kj-sheet', opened && sheet);
    shiftPage(push);
    if (tape) {
      tape.setAttribute('aria-valuenow', w);
      tape.setAttribute('aria-valuemin', MIN);
      tape.setAttribute('aria-valuemax', KJDock.fitWidth(MAX, win));
    }
    // 보던 화면에 폭이 바뀌었다고 알려요 (배너 높이, 펼친 칸 자리)
    announcing = true;
    root.dispatchEvent(new Event('resize'));
    announcing = false;
  }

  // ── 창 만들기 ──────────────────────────────────────────────

  function el(tag, attrs) {
    var e = doc.createElement(tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  }

  function build() {
    scrim = el('div', { id: 'kj-dock-scrim' });
    scrim.addEventListener('click', function () { KJDock.close(); });

    box = el('aside', { id: 'kj-dock', 'aria-label': '디자이너 권 견적 창' });
    tape = el('div', { class: 'kj-tape', role: 'separator', tabindex: '0', 'aria-orientation': 'vertical', 'aria-label': '견적 창 폭 바꾸기', title: '끌어서 폭 바꾸기 (두 번 누르면 처음 폭)' });
    var x = el('button', { type: 'button', class: 'kj-dock-x', 'aria-label': '견적 창 닫기' });
    x.textContent = '✕';
    x.addEventListener('click', function () { KJDock.close(); });
    var wait = el('div', { class: 'kj-dock-wait', role: 'status' });
    var run = el('img', { src: '/images/kwon/kwon-work.webp', alt: '', width: '377', height: '480' });
    var say = el('p', {});
    say.textContent = '디자이너 권이 준비하고 있어요';
    wait.append(run, say);
    frame = el('iframe', { title: '원단 견적 도우미' });
    frame.addEventListener('load', function () { box.classList.add('is-ready'); });
    box.append(wait, frame, x, tape);
    doc.body.append(scrim, box);
    box.addEventListener('keydown', function (e) { if (e.key === 'Escape') KJDock.close(); });
    wireTape();
  }

  function wireTape() {
    var from = null, queued = false, next = 0;
    function set(w) {
      next = KJDock.fitWidth(w, root.innerWidth);
      try { root.localStorage.setItem(WIDTH_KEY, String(next)); } catch (e) { /* 이번만 바꿔요 */ }
      if (queued) return;
      queued = true;
      root.requestAnimationFrame(function () { queued = false; layout(); });
    }
    tape.addEventListener('pointerdown', function (e) {
      from = { x: e.clientX, w: box.offsetWidth };
      tape.setPointerCapture(e.pointerId);
      box.classList.add('is-sizing'); // 끄는 동안 창 안의 화면이 마우스를 가져가지 않게
      e.preventDefault();
    });
    tape.addEventListener('pointermove', function (e) { if (from) set(from.w + from.x - e.clientX); });
    var end = function () { from = null; box.classList.remove('is-sizing'); };
    tape.addEventListener('pointerup', end);
    tape.addEventListener('pointercancel', end);
    tape.addEventListener('dblclick', function () { try { root.localStorage.removeItem(WIDTH_KEY); } catch (e) { /* 그대로 */ } layout(); });
    tape.addEventListener('keydown', function (e) {
      var d = e.key === 'ArrowLeft' ? 24 : e.key === 'ArrowRight' ? -24 : 0;
      if (d) { e.preventDefault(); set(box.offsetWidth + d); }
    });
  }

  // ── 열기·닫기 ──────────────────────────────────────────────

  // 원단 창은 닫힐 때 '뒤로 가기'를 한 번 해요(main.js). 그 사이에 창을 불러오면 브라우저가 불러오기를 끊어서,
  // 주소에서 원단 번호(#fabric-)가 빠진 것을 보고 이어 가요 (얼마나 걸릴지는 컴퓨터마다 달라서 시간으로 재지 않아요).
  function afterBack(fn) {
    var tries = 0;
    (function look() {
      if (/^#fabric-/.test(root.location.hash) && ++tries < 100) { root.setTimeout(look, 30); return; }
      fn();
    })();
  }

  // src: srcFor 가 준 주소. 원단이나 대화를 정하지 않았으면 이 탭에서 하던 대화를 이어요.
  KJDock.open = function (src, quiet) {
    var fresh = /&(s|fabric)=/.test(src);
    var asked = fresh ? src : '/quote/?dock=1' + (recall().q || '');
    // 원단 창이 열려 있으면 닫아요. 안 닫으면 그 창이 견적 창을 가려요
    var dialogs = doc.querySelectorAll('dialog[open]');
    Array.prototype.forEach.call(dialogs, function (d) { d.close(); });
    if (!box) build();
    if (fresh) box.classList.remove('is-ready');
    var load = function () {
      if (!frame.getAttribute('src')) frame.setAttribute('src', asked);
      else if (fresh) frame.contentWindow.location.replace(asked); // replace: '뒤로 가기'가 창 안에서 먹히지 않게
      // 휴대폰에서는 '뒤로 가기'가 사이트를 나가지 않고 창만 닫게, 방문 기록을 한 칸 만들어요 (원단 창과 같은 방법)
      if (opened && !backStep && root.innerWidth <= SHEET_TO) { backStep = true; root.history.pushState({ kjDock: 1 }, ''); }
    };
    if (fresh) keep({ q: src.replace('/quote/?dock=1', '') });
    keep({ open: true, login: false });
    opened = true;
    box.classList.toggle('is-still', !!quiet);
    layout();
    if (dialogs.length) afterBack(load); else load();
    if (!quiet) { var x = box.querySelector('.kj-dock-x'); if (x.focus) x.focus({ preventScroll: true }); }
  };

  KJDock.close = function () {
    if (!opened) return;
    opened = false;
    keep({ open: false });
    layout();
    if (backStep) { backStep = false; root.history.back(); } // 만든 칸도 되돌려요
    var back = opener && opener.isConnected && opener.offsetParent !== null ? opener : doc.getElementById('kj-quote-fab');
    if (back && back.focus) back.focus({ preventScroll: true });
  };

  KJDock.isOpen = function () { return opened; };

  // ── 창 안(customer.js)에서 부르는 것 ────────────────────────

  // 지금 대화를 기억해요. 다른 화면으로 옮기거나 다시 열 때 이어 가요
  KJDock.remember = function (sessionId) { keep({ q: '&s=' + encodeURIComponent(sessionId) }); };

  // 첫 화면에서 지금 보는 목록 { label, ids }. 조건이 없거나 맞는 원단이 없으면 null (main.js 의 render 가 알려 줘요)
  var seen = null;
  KJDock.see = function (list) {
    seen = list && list.ids && list.ids.length ? list : null;
    var inside = null;
    try { inside = frame && frame.contentWindow && frame.contentWindow.KJQuoteSee; } catch (e) { /* 아직 불러오는 중 */ }
    if (typeof inside === 'function') inside();
  };
  KJDock.seeing = function () { return seen; };

  // 로그인은 전체 화면에서 하고, 끝나면 보던 화면으로 돌아와 창을 다시 열어요
  KJDock.login = function (signup) {
    keep({ open: true, login: true });
    var l = root.location;
    l.href = '/login/?next=' + encodeURIComponent(l.pathname + l.search + l.hash) + (signup ? '#signup' : '');
  };

  // 결제창은 좁은 창 안이 아니라 전체 화면에 띄워요
  KJDock.pay = function (order) {
    if (root.KJToss) return root.KJToss.open(order);
    return new Promise(function (ok, no) {
      var s = el('script', { src: '/js/kj-pay.js' });
      s.onload = function () { root.KJToss.open(order).then(ok, no); };
      s.onerror = function () { no(new Error('결제창을 불러오지 못했어요. 잠시 뒤에 다시 눌러 주세요')); };
      doc.head.append(s);
    });
  };

  // ── 시작 ──────────────────────────────────────────────────

  doc.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    var src = a && a.target !== '_blank' ? KJDock.srcFor(a.getAttribute('href'), root.location.href) : null;
    if (!src) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    opener = a;
    KJDock.open(src);
  }, true);

  root.addEventListener('popstate', function () { if (backStep) { backStep = false; KJDock.close(); } });
  root.addEventListener('resize', function () { if (!announcing && opened) layout(); });
  root.addEventListener('load', function () { if (opened) layout(); }); // 늦게 온 모양(css)까지 맞춰요

  var here = root.location, was = recall();
  var want = KJDock.srcFor(here.href, here.href);
  if (want) {
    // 다른 화면에서 견적을 물으러 온 손님. 새로고침할 때마다 다시 열리지 않게 주소에서는 지워요
    var left = new URLSearchParams(here.search);
    ['quote', 's', 'fabric'].forEach(function (k) { left.delete(k); });
    root.history.replaceState(null, '', here.pathname + (String(left) ? '?' + left : '') + here.hash);
    KJDock.open(want, true);
  } else if (was.open && (was.login || root.innerWidth > SHEET_TO)) KJDock.open('/quote/?dock=1', true);
})();
