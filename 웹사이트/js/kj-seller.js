/* 큰장이음 — 상인 센터(/seller/)에 로그인과 실제 견적 화면을 이어요.
 * seller/index.html 은 손대지 않고(스크립트 한 줄만 추가) 이 파일이 덧붙여요.
 *   1) 상인으로 로그인했으면 '견적·주문' 칸의 시연용 예시를 감추고, 실제 견적 화면(/quote/merchant.html)을 그 자리에 넣어요.
 *   2) 로그인 전이면 예시는 그대로 두고 로그인 안내를 보여 줘요.
 *   3) 위쪽 '사장님 화면' 글 옆에 가게 이름과 로그아웃을 넣어요.
 *   4) 주소가 /seller/#quote 이면 '견적·주문' 칸을 바로 열어요.
 *   5) 우리 가게 광고가 일주일 안에 끝나면 맨 위에 디자이너 권 알림을 띄워요 (2026-12-15 사용자). [연장 문의하기]는 관리자 화면에 '연장 문의'로 보여요.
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

  // ── 광고 끝 알림 ─────────────────────────────────────────
  var WEEK = ['일', '월', '화', '수', '목', '금', '토'];
  function dayParts(iso) {
    var y = +String(iso).slice(0, 4), m = +String(iso).slice(5, 7), d = +String(iso).slice(8, 10);
    return { m: m, d: d, w: WEEK[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] };
  }
  KJSeller.adNoticeText = function (n) {
    if (n.asked) return '연장 문의를 보냈어요. 관리자가 곧 연락드릴게요.';
    var name = String(n.storeName || '').replace(/\s*\(가상\)\s*$/, '');
    var p = dayParts(n.endsOn);
    var when = n.daysLeft === 0 ? '오늘(' + p.m + '월 ' + p.d + '일 ' + p.w + '요일)' : p.m + '월 ' + p.d + '일(' + p.w + ')에';
    return '사장님, ' + name + ' 광고가 ' + when + ' 끝나요. 광고를 조금 더 이어 가시겠어요?';
  };
  // host 안에 알림을 넣어요. send(action, id) 는 서버에 'ask-extend' 나 'dismiss' 를 보내는 약속(Promise)
  KJSeller.mountAdNotice = function (host, n, send) {
    var box = el('section', { 'class': 'kj-ad-notice', 'aria-label': '광고 끝 알림' });
    box.style.cssText = 'display:flex;align-items:flex-start;gap:12px;margin:18px 0 0;padding:14px 16px;border:1px solid #e9cdbd;border-radius:14px;background:#f6e7de;color:#2b241f';
    var face = el('img', { src: '/images/kwon/kwon-face.webp', alt: '디자이너 권', width: '48', height: '48' });
    face.style.cssText = 'flex:none;width:48px;height:48px;border-radius:50%;background:#fff';
    var text = el('p');
    text.style.cssText = 'margin:2px 0 0;font-size:15px;font-weight:600;line-height:1.55;word-break:keep-all';
    var say = function (t) { text.replaceChildren(document.createTextNode(t)); };
    say(KJSeller.adNoticeText(n));
    var acts = el('div');
    acts.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;margin-top:10px';
    var busy = false;
    function act(action) {
      if (busy) return;
      busy = true;
      Promise.resolve().then(function () { return send(action, n.id); }).then(function () {
        if (action === 'dismiss') { box.hidden = true; box.style.display = 'none'; return; }
        say(KJSeller.adNoticeText({ asked: true }));
        acts.replaceChildren();
      }, function () {
        say('보내지 못했어요. 잠시 뒤 다시 눌러 주세요.');
      }).then(function () { busy = false; });
    }
    function btn(label, main, action) {
      var b = el('button', { type: 'button' });
      b.append(document.createTextNode(label));
      b.style.cssText = 'padding:8px 14px;border-radius:999px;font-size:14px;font-weight:700;cursor:pointer;' +
        (main ? 'border:0;background:#b4552c;color:#fff' : 'border:1px solid #d9c3b5;background:#fff;color:#2b241f');
      b.addEventListener('click', function () { act(action); });
      return b;
    }
    if (!n.asked) acts.append(btn('연장 문의하기', true, 'ask-extend'), btn('이번엔 괜찮아요', false, 'dismiss'));
    var body = el('div');
    body.append(text, acts);
    box.append(face, body);
    host.append(box);
    return box;
  };
  function showAdNotice(kj, n) {
    var wrap = document.querySelector('.wrap');
    if (!wrap) return;
    var host = el('div');
    wrap.insertBefore(host, wrap.firstChild);
    KJSeller.mountAdNotice(host, n, function (action, id) { return kj.api('/api/ads', { action: action, id: id }); });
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
      if (mode === 'live') {
        showLive(view);
        // 광고 끝 알림: 끝나기 7일 전부터 (서버가 골라 줘요). 못 읽으면 조용히 넘어가요
        kj.api('/api/ads?view=merchant').then(function (d) { if (d && d.notice) showAdNotice(kj, d.notice); }).catch(function () {});
      } else showNote(view, mode);
      showAccount(u);
    }).catch(function () { /* 예시 그대로 */ });
  }

  window.KJSeller = KJSeller;
  if (typeof document === 'undefined' || !document.addEventListener) return;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
