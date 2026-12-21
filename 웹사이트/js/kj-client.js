/*
 * 큰장이음 브라우저 도우미 (전역 KJ)
 *
 * 페이지에서 불러오는 순서 (이 순서를 지켜야 해요):
 *   1) <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>   → 전역 supabase
 *   2) <script src="/js/kj-config.js"></script>                                       → window.KJ_CONFIG
 *   3) <script src="/js/kj-client.js"></script>                                       → window.KJ
 *
 * 설정이 비어 있거나 CDN이 안 떠도 죽지 않아요: KJ.ready 가 false 이고, KJ.sb 는 null,
 * KJ.user() 는 null, KJ.api() 는 "설정이 필요해요"로 거절돼요.
 */
(function () {
  'use strict';

  var cfg = window.KJ_CONFIG || {};
  var NEED_SETUP = '설정이 필요해요';
  var NEED_LOGIN = '로그인이 필요해요';
  var ADMIN_HOME = '/admin/';

  var sb = null;
  try {
    if (cfg.supabaseUrl && cfg.supabaseKey && window.supabase && typeof window.supabase.createClient === 'function') {
      sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey);
    }
  } catch (e) {
    sb = null;
  }

  var KJ = { sb: sb, ready: !!sb, config: cfg };

  // ── 순수 함수 (브라우저 없이 시험할 수 있어요) ──────────────────

  // 같은 사이트의 경로만 받아요. 그 밖에는 '/'.
  KJ.safeNext = function (next) {
    if (typeof next !== 'string' || next.charAt(0) !== '/') return '/';
    if (next.charAt(1) === '/' || next.charAt(1) === '\\') return '/';
    if (/[\u0000-\u001f\u007f]/.test(next)) return '/'; // 탭·줄바꿈은 브라우저가 지워서 //가 될 수 있어요
    return next;
  };

  KJ.homeFor = function (role) {
    if (role === 'admin') return ADMIN_HOME;
    return '/'; // 상인도 첫 화면으로 가요. 상인 센터(/seller/)는 '마이페이지'로 들어가요
  };

  KJ.emailLooksValid = function (s) {
    return typeof s === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());
  };

  // 비밀번호 바꾸기 메일의 링크로 들어왔는지 (주소의 # 뒤에 Supabase 가 붙여 줘요).
  // 'recovery' 새 비밀번호를 정할 차례, 'expired' 링크가 오래됐거나 이미 씀, null 그냥 들어옴
  KJ.recoveryState = function (hash) {
    var p = new URLSearchParams(String(hash || '').replace(/^#/, ''));
    if (p.get('type') === 'recovery' && p.get('access_token')) return 'recovery';
    if (p.get('error') && /otp_expired|access_denied/.test((p.get('error_code') || '') + ' ' + p.get('error'))) return 'expired';
    return null;
  };

  KJ.passwordProblem = function (s) {
    if (typeof s !== 'string' || s.length < 8) return '비밀번호는 8자 이상이어야 해요';
    return null;
  };

  // ── 안내 ───────────────────────────────────────────────────

  // el 이 있으면 그 안에, 없으면 본문 맨 위에 "설정이 필요해요" 안내를 보여 줘요.
  KJ.showSetupNotice = function (el) {
    var msg = NEED_SETUP + ' (Supabase 주소와 열쇠를 kj-config.js에 넣어 주세요)';
    if (el) { el.textContent = msg; el.hidden = false; return el; }
    var box = document.createElement('div');
    box.setAttribute('role', 'status');
    box.style.cssText = 'padding:10px 16px;background:#f6e7de;color:#97431f;text-align:center;font-size:14px';
    box.textContent = msg;
    if (document.body) document.body.insertBefore(box, document.body.firstChild);
    return box;
  };

  // ── 로그인 상태 ────────────────────────────────────────────

  async function session() {
    if (!sb) return null;
    var r = await sb.auth.getSession();
    return (r && r.data && r.data.session) || null;
  }

  KJ.user = async function () {
    if (!sb) return null;
    var s = await session();
    if (!s) return null;
    var r = await sb.from('profiles').select('id, role, store_id, name').eq('id', s.user.id).maybeSingle();
    if (r && r.error) throw r.error; // 읽기 실패를 '행 없음'으로 오해하지 않아요
    var p = r && r.data;
    if (!p) return { id: s.user.id, role: 'customer', storeId: null, name: '' };
    return { id: p.id, role: p.role, storeId: p.store_id || null, name: p.name || '' };
  };

  function goLogin() {
    var here = window.location.pathname + window.location.search + window.location.hash;
    window.location.href = '/login/?next=' + encodeURIComponent(here);
  }

  // force 가 true 이면 로그인 상태를 묻지 않고 바로 보내요 (토큰이 거절된 경우).
  KJ.requireLogin = async function (force) {
    if (force) { goLogin(); return null; }
    var u = await KJ.user();
    if (!u) { goLogin(); return u; }
    // 관리자 계정은 관리자 화면만 써요. 손님·상인 화면에 오면 관리자 화면으로 보내요.
    if (u.role === 'admin' && window.location.pathname.indexOf(ADMIN_HOME) !== 0) {
      window.location.href = ADMIN_HOME;
      return null;
    }
    return u;
  };

  // 이 브라우저에 남은 Supabase 로그인 토큰(sb-...-auth-token)을 지워요.
  function clearStoredTokens() {
    var ls;
    try { ls = window.localStorage; } catch (e) { return; }
    if (!ls) return;
    var keys = [];
    for (var i = 0; i < ls.length; i++) {
      var k = ls.key(i);
      if (k && /^sb-.+-auth-token/.test(k)) keys.push(k);
    }
    keys.forEach(function (k) { try { ls.removeItem(k); } catch (e) { /* 다음 열쇠로 */ } });
  }

  // 로그아웃: ① 서버에 알려 '이 브라우저의' 로그인만 못 쓰게 하고 ② 이 브라우저에 저장된 토큰을 지워요.
  // scope 를 안 적으면 같은 계정의 모든 기기가 로그아웃돼서, 컴퓨터에서 나가면 휴대폰도 풀렸어요(2026-12-15 점검).
  // ①이 실패해도(인터넷이 끊겼을 때) ②는 꼭 해요. 그래야 다음 사람이 이 브라우저로 들어오지 못해요.
  KJ.signOut = async function () {
    if (sb) {
      try { await sb.auth.signOut({ scope: 'local' }); } catch (e) { /* 아래에서 직접 지워요 */ }
    }
    clearStoredTokens();
  };

  // 로그인한 사람에게 보여 줄 이름 표시와 '내 화면' 주소
  KJ.accountLinks = function (u) {
    var role = u && u.role;
    var name = String((u && u.name) || '').trim();
    return {
      label: (function (n) { return /님$/.test(n) ? n : n + '님'; })(name || (role === 'admin' ? '관리자' : '회원')), // '시험손님' → '시험손님' ('님님' 방지)
      home: role === 'admin' ? ADMIN_HOME : role === 'merchant' ? '/seller/' : '/cart/#orders',
    };
  };

  // nav 안에 이름과 로그아웃 버튼을 넣어요. 로그아웃하면 after(기본 '/')로 가요.
  KJ.mountLogout = function (nav, u, after) {
    if (!nav || !u || (nav.querySelector && nav.querySelector('[data-kj-logout]'))) return null;
    var who = document.createElement('span');
    who.setAttribute('data-kj-who', '');
    who.textContent = KJ.accountLinks(u).label;
    who.style.cssText = 'margin-left:12px;font-size:14px';
    var btn = document.createElement('button');
    btn.setAttribute('type', 'button');
    btn.setAttribute('data-kj-logout', '');
    btn.textContent = '로그아웃';
    btn.style.cssText = 'margin-left:8px;padding:4px 10px;border:1px solid currentColor;border-radius:999px;background:transparent;color:inherit;font:inherit;font-size:13px;cursor:pointer';
    btn.addEventListener('click', async function () {
      btn.disabled = true;
      await KJ.signOut();
      window.location.href = after || '/';
    });
    nav.appendChild(who);
    nav.appendChild(btn);
    return btn;
  };

  // ── 서버 호출 ──────────────────────────────────────────────

  // 화면이 404·409 같은 경우를 나눠 다룰 수 있게 Error에 HTTP 상태를 붙여요.
  function withStatus(err, status) { err.status = status; return err; }

  // opts.quiet: 로그인이 풀렸어도 로그인 화면으로 보내지 않아요 (첫 화면처럼 로그인 없이도 보는 곳에서 미리 읽을 때)
  KJ.api = async function (path, body, method, opts) {
    if (!sb) throw new Error(NEED_SETUP);
    if (KJ.safeNext(path) !== path) throw new Error('주소가 올바르지 않아요'); // 토큰이 다른 사이트로 가지 않게
    var s = await session();
    if (!s) {
      if (!(opts && opts.quiet)) await KJ.requireLogin(true);
      throw new Error(NEED_LOGIN);
    }
    var hasBody = body !== undefined && body !== null;
    var init = {
      method: method || (hasBody ? 'POST' : 'GET'),
      headers: { Authorization: 'Bearer ' + s.access_token },
    };
    if (hasBody) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    var res = await fetch(path, init);
    var data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (res.status === 401) {
      // 서버가 받지 않는 로그인이에요(다른 곳에서 풀렸거나 없어진 계정). 브라우저에 남은 것을 먼저 지워요.
      // 안 지우면 로그인 화면이 '로그인됨'으로 보고 다시 여기로 보내서 끝없이 오가요 (관리자 화면에서 2026-12-14 실제로 일어남)
      await KJ.signOut();
      if (!(opts && opts.quiet)) await KJ.requireLogin(true);
      throw withStatus(new Error((data && data.error) || NEED_LOGIN), 401);
    }
    if (!res.ok) throw withStatus(new Error((data && data.error) || '요청에 실패했어요'), res.status);
    var told = KJ.newsOf(init.method, path, body, data);
    if (told) {
      // 주문·견적이 바뀌었으니 상대에게 알려 달라고 해요. 무엇이 바뀌었는지는 서버가 표에서 직접 읽어요 (api/_talk.mjs).
      // 화면을 옮겨도 가게 keepalive. 실패해도 주문·견적은 이미 끝났으니 조용히 넘어가요
      try {
        fetch('/api/hit?view=talk', { method: 'POST', keepalive: true, headers: { Authorization: 'Bearer ' + s.access_token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'event', kind: told.kind, id: told.id }) }).catch(function () {});
      } catch (e) { /* 알림만 못 가요 */ }
    }
    return data;
  };

  /** 상대에게 알릴 일인가 → { kind: order·item·quote, id } | null */
  KJ.newsOf = function (method, path, body, data) {
    if (method !== 'POST') return null;
    var p = String(path).split('?')[0], m;
    if (p === '/api/shop/payments/confirm') return body && body.orderId ? { kind: 'order', id: body.orderId } : null;
    if ((m = /^\/api\/shop\/order-items\/([^/]+)\/(?:ready|soldout)$/.exec(p))) return { kind: 'item', id: decodeURIComponent(m[1]) };
    if (p === '/api/quote/quotes') return data && data.id ? { kind: 'quote', id: data.id } : null;
    if ((m = /^\/api\/quote\/quotes\/([^/]+)\/(?:merchant|customer)$/.exec(p))) return { kind: 'quote', id: decodeURIComponent(m[1]) };
    return null;
  };

  // ── 실시간 ─────────────────────────────────────────────────

  var channelSeq = 0;
  // onStatus(선택)에는 구독 상태 글자('SUBSCRIBED', 'CLOSED', 'CHANNEL_ERROR', 'TIMED_OUT')가 와요.
  KJ.onChange = function (table, filter, cb, onStatus) {
    if (!sb) return function () {};
    var spec = { event: '*', schema: 'public', table: table };
    if (filter) spec.filter = filter;
    var ch = sb.channel('kj-' + table + '-' + (++channelSeq)).on('postgres_changes', spec, cb).subscribe(function (status) {
      if (typeof onStatus === 'function') onStatus(status);
    });
    return function () { sb.removeChannel(ch); };
  };

  // 견적 도우미·상인·장바구니 화면(머리에 .q-head nav 가 있는 화면)은 로그인했으면 로그아웃을 자동으로 넣어요.
  function autoMountLogout() {
    if (!sb || typeof document.querySelector !== 'function') return;
    var nav = document.querySelector('.q-head nav');
    if (!nav) return;
    KJ.user().then(function (u) { if (u) KJ.mountLogout(nav, u); }).catch(function () { /* 화면 쪽에서 따로 알려요 */ });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', autoMountLogout);
  else autoMountLogout();

  window.KJ = KJ;
})();
