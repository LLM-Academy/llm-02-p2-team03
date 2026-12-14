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
    return role === 'merchant' ? '/quote/merchant.html' : '/';
  };

  KJ.emailLooksValid = function (s) {
    return typeof s === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());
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

  KJ.signOut = async function () {
    if (sb) await sb.auth.signOut();
  };

  // ── 서버 호출 ──────────────────────────────────────────────

  // 화면이 404·409 같은 경우를 나눠 다룰 수 있게 Error에 HTTP 상태를 붙여요.
  function withStatus(err, status) { err.status = status; return err; }

  KJ.api = async function (path, body, method) {
    if (!sb) throw new Error(NEED_SETUP);
    if (KJ.safeNext(path) !== path) throw new Error('주소가 올바르지 않아요'); // 토큰이 다른 사이트로 가지 않게
    var s = await session();
    if (!s) {
      await KJ.requireLogin(true);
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
      await KJ.requireLogin(true);
      throw withStatus(new Error((data && data.error) || NEED_LOGIN), 401);
    }
    if (!res.ok) throw withStatus(new Error((data && data.error) || '요청에 실패했어요'), res.status);
    return data;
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

  window.KJ = KJ;
})();
