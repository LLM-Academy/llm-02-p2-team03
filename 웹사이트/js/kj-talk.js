/*
 * 큰장이음 — 문의·견본 신청·알림 (전역 KJTalk, 2026-12-17 사용자 요청)
 *   KJTalk.bell(kj, user, host)          종 단추: 새 알림 수와 알림 목록 (첫 화면·마이페이지·상인 페이지)
 *   KJTalk.ask(kj, fabric, mode)         원단 창의 [가게에 물어보기](ask)·[견본 신청](swatch) 창
 *   KJTalk.inbox(host, kj, side)         대화 목록. side: 'u' 손님(마이페이지) · 's' 상인(손님 문의)
 * 서버 규칙은 api/_talk.mjs. 남이 쓴 글이 화면에 나오므로 글은 모두 textContent 로만 넣어요 (HTML 로 넣지 않기).
 */
(function (root) {
  'use strict';
  var API = '/api/hit?view=talk';
  var MAX = 500; // api/_talk.mjs MAX_BODY 와 같게
  var KJTalk = {};

  // ── 글 ─────────────────────────────────────────────────────

  KJTalk.when = function (iso, now) {
    var t = Date.parse(iso);
    if (!isFinite(t)) return '';
    var d = new Date(t + 9 * 3600000), n = new Date((now === undefined ? Date.now() : now) + 9 * 3600000);
    var hm = String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0');
    return d.toISOString().slice(0, 10) === n.toISOString().slice(0, 10) ? '오늘 ' + hm : (d.getUTCMonth() + 1) + '월 ' + d.getUTCDate() + '일 ' + hm;
  };
  /** 견본 신청이 지금 어디까지 왔나. side 에 따라 말이 달라요 */
  KJTalk.swatchText = function (s, side) {
    if (!s) return '';
    var parcel = s.way === 'parcel';
    if (s.state === 'asked') return side === 's' ? (parcel ? '견본을 택배로 받고 싶어 해요' : '견본을 가게에서 받고 싶어 해요') : '견본 신청함 · 가게의 답을 기다려요';
    if (s.state === 'sent') return parcel ? '견본을 보냈어요' : '견본이 준비됐어요 · 가게에서 받기';
    return '견본을 받기 어려워요';
  };
  /** 먼저 볼 것: 답을 기다리는 견본 신청이나 안 읽은 글 → 나머지 (각각 새것부터) */
  KJTalk.sort = function (list, side) {
    var hot = function (t) { return t.unread > 0 || (side === 's' && !t.closed && t.swatch && t.swatch.state === 'asked') ? 1 : 0; };
    return list.slice().sort(function (a, b) { return hot(b) - hot(a) || (a.last < b.last ? 1 : -1); });
  };
  KJTalk.todo = function (list) { return list.filter(function (t) { return t.unread > 0 || (!t.closed && t.swatch && t.swatch.state === 'asked'); }).length; };
  /** 알림을 눌러 갈 곳: 우리 사이트 안의 주소만 */
  KJTalk.safeHref = function (v) { return /^\/(?!\/)[\w\-./?=&#%]*$/.test(String(v || '')) ? v : '/'; };

  root.KJTalk = KJTalk;
  if (typeof document === 'undefined' || !document.createElement) return;

  function h(tag, props) {
    var el = document.createElement(tag), p = props || {};
    Object.keys(p).forEach(function (k) {
      if (p[k] === null || p[k] === undefined || p[k] === false) return;
      if (k === 'on') Object.keys(p.on).forEach(function (e) { el.addEventListener(e, p.on[e]); });
      else el.setAttribute(k, p[k] === true ? '' : p[k]);
    });
    for (var i = 2; i < arguments.length; i++) [].concat(arguments[i]).forEach(function (c) { if (c !== null && c !== undefined && c !== false) el.append(c); });
    return el;
  }
  var msg = function (e) { return (e && e.message) || '잠시 뒤 다시 해 주세요'; };
  function photo(kj, path, cls) {
    var url = '';
    if (path) { try { url = kj.sb.storage.from('thumbs').getPublicUrl(path).data.publicUrl; } catch (e) { url = ''; } }
    return url ? h('img', { class: cls, src: url, alt: '', loading: 'lazy', width: '64', height: '64' }) : h('i', { class: cls, 'aria-hidden': 'true' });
  }
  /** 화면을 보고 있을 때만 되풀이 */
  function every(ms, fn) {
    setInterval(function () { if (!document.hidden) fn(); }, ms);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) fn(); });
  }

  // ── 종 ─────────────────────────────────────────────────────

  var bellRefresh = null, onSeen = []; // 종과 마이페이지 알림 탭 가운데 한쪽에서 보면 다른 쪽 숫자도 지워요
  function noteRow(x) {
    return h('li', null, h('a', { href: KJTalk.safeHref(x.href), class: x.isNew ? 'is-new' : '' }, h('b', null, x.title), h('span', null, x.text), h('small', null, KJTalk.when(x.at))));
  }
  function markSeen(kj) {
    return kj.api(API, { action: 'seen' }, 'POST', { quiet: true }).then(function () { onSeen.forEach(function (f) { f(); }); }, function () {});
  }

  /** 마이페이지의 '알림' 탭 (2026-12-17 사용자: 알림은 마이페이지에 오게). → { load(), show() }. onCount(안 읽은 수) */
  KJTalk.news = function (host, kj, onCount) {
    var notes = null, err = '', ticket = 0;
    host.classList.add('kt-box', 'kt-news');
    function draw() {
      if (!notes) { host.replaceChildren(h('p', { class: 'kt-empty' }, err || '불러오는 중이에요…')); return; }
      host.replaceChildren.apply(host, [err ? h('p', { class: 'kt-msg', role: 'alert' }, err) : null,
        notes.length ? h('ul', { class: 'kt-newslist', 'aria-label': '알림' }, notes.map(noteRow))
          : h('div', { class: 'kt-empty' }, h('b', null, '아직 알림이 없어요.'), h('p', null, '주문한 원단이 준비되거나, 견적·문의에 답이 오면 여기에 알려 드려요.'))].filter(Boolean));
    }
    function load() {
      var mine = ++ticket;
      return kj.api(API + '&only=notes', null, 'GET', { quiet: true }).then(function (d) {
        if (mine !== ticket) return;
        notes = d.notes || []; err = '';
        draw(); onCount(notes.filter(function (x) { return x.isNew; }).length);
      }, function (e) { if (mine === ticket) { err = msg(e); draw(); } });
    }
    // 새 알림의 색은 이 화면을 보는 동안 남겨 둬요 (무엇이 새것인지 알 수 있게). 숫자만 지워요
    function show() { return load().then(function () { if (!err && !document.hidden && notes.some(function (x) { return x.isNew; })) return markSeen(kj); }); }
    onSeen.push(function () { onCount(0); });
    draw();
    every(60000, function () { return host.closest('[hidden]') ? load() : show(); });
    return { load: load, show: show };
  };

  KJTalk.bell = function (kj, user, host) {
    if (!host || !user || user.role === 'admin' || document.getElementById('kt-bell')) return null;
    if (user.role === 'merchant' && !user.storeId) return null;
    var count = h('b', { class: 'kt-bell-n', hidden: true });
    var btn = h('button', { type: 'button', id: 'kt-bell', class: 'kt-bell', 'aria-expanded': 'false', 'aria-controls': 'kt-notes' }, h('span', { 'aria-hidden': 'true' }, '🔔'), ' 알림', count);
    var list = h('ul');
    var panel = h('div', { id: 'kt-notes', class: 'kt-notes', role: 'region', 'aria-label': '알림', hidden: true }, h('p', { class: 'kt-notes-t' }, '알림'), list, user.role === 'customer' ? h('a', { class: 'kt-more', href: '/cart/#news' }, '마이페이지에서 모두 보기') : null);
    var wrap = h('div', { class: 'kt-bellbox' + (user.role === 'merchant' ? ' kt-big' : '') }, btn, panel);
    host.append(wrap);
    var notes = [], failed = false;
    function draw() {
      var n = notes.filter(function (x) { return x.isNew; }).length;
      count.hidden = !n; count.textContent = String(n);
      btn.setAttribute('aria-label', n ? '새 알림 ' + n + '개' : '알림');
      list.replaceChildren.apply(list, notes.length ? notes.map(function (x) {
        return noteRow(x);
      }) : [h('li', { class: 'kt-none' }, failed ? '알림을 불러오지 못했어요. 잠시 뒤 다시 열어 주세요.' : '아직 알림이 없어요.')]);
    }
    function load() {
      return kj.api(API + '&only=notes', null, 'GET', { quiet: true }).then(function (d) { notes = d.notes || []; failed = false; }, function () { failed = true; }).then(function () { if (panel.hidden) draw(); });
    }
    function close() { panel.hidden = true; btn.setAttribute('aria-expanded', 'false'); draw(); }
    btn.addEventListener('click', function () {
      if (!panel.hidden) { close(); return; }
      draw();
      panel.hidden = false; btn.setAttribute('aria-expanded', 'true');
      if (notes.some(function (x) { return x.isNew; })) markSeen(kj);
    });
    document.addEventListener('click', function (e) {
      if (panel.hidden) return;
      if (!wrap.contains(e.target) || (e.target.closest && e.target.closest('#kt-notes a'))) close();
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !panel.hidden) { close(); btn.focus(); } });
    bellRefresh = load;
    onSeen.push(function () { notes.forEach(function (x) { x.isNew = false; }); count.hidden = true; btn.setAttribute('aria-label', '알림'); });
    every(60000, load);
    draw(); load();
    return wrap;
  };

  // ── 물어보기 · 견본 신청 창 ─────────────────────────────────

  KJTalk.ask = async function (kj, fabric, mode) {
    if (!kj || !kj.ready) throw new Error('로그인 도구를 불러오지 못했어요');
    var me = await kj.requireLogin();
    if (!me) return; // 로그인 화면으로 보내는 중이에요. 로그인하면 이 원단 창으로 돌아와요
    var swatch = mode === 'swatch', busy = false, changed = false;
    var dlg = h('dialog', { class: 'kt-dlg', 'aria-labelledby': 'kt-dlg-t' });
    var say = h('p', { class: 'kt-msg', role: 'alert' });
    var close = function () { if (!busy && (!changed || root.confirm('쓰던 글을 버리고 닫을까요?'))) dlg.close(); };
    var x = h('button', { type: 'button', class: 'kt-x', 'aria-label': '닫기', on: { click: close } }, '×');
    var head = [x, h('h2', { id: 'kt-dlg-t' }, swatch ? '견본 신청' : '가게에 물어보기'), h('p', { class: 'kt-dlg-f' }, h('b', null, fabric.storeName || '가게'), ' · ' + fabric.name)];
    dlg.addEventListener('cancel', function (e) { e.preventDefault(); close(); });
    dlg.addEventListener('close', function () { dlg.remove(); });
    document.body.append(dlg);
    if (me.role !== 'customer') {
      dlg.append(h('div', { class: 'kt-form' }, head, h('p', null, '손님 계정으로 로그인하면 쓸 수 있어요. 지금은 상인 계정이에요.')));
      dlg.showModal();
      return;
    }
    var field = function (id, label, props) { return h('label', { class: 'kt-field', for: id }, h('span', null, label), h('input', Object.assign({ id: id }, props))); };
    var area = h('textarea', { id: 'kt-body', rows: swatch ? '2' : '4', maxlength: String(MAX), placeholder: swatch ? '예: 네이비 색으로 보고 싶어요' : '예: 이 원단 30마 있나요? 언제 받을 수 있어요?' });
    var parcel = h('div', { class: 'kt-parcel', hidden: true },
      field('kt-name', '받는 사람', { autocomplete: 'name', maxlength: '30' }),
      field('kt-phone', '전화번호', { type: 'tel', inputmode: 'tel', autocomplete: 'tel', maxlength: '20', placeholder: '010-0000-0000' }),
      field('kt-addr', '주소', { autocomplete: 'street-address', maxlength: '150', placeholder: '동·호수까지 적어 주세요' }),
      h('p', { class: 'kt-small' }, '주소와 전화번호는 이 가게만 봐요. 가게가 답하면 바로 지워요.'));
    var way = function (v, label, on) { return h('label', { class: 'kt-way' }, h('input', { type: 'radio', name: 'kt-way', value: v, checked: on }), h('span', null, label)); };
    var send = h('button', { type: 'submit', class: 'kt-main' }, swatch ? '견본 신청하기' : '보내기');
    var form = h('form', { class: 'kt-form', novalidate: true }, head,
      swatch ? h('fieldset', { class: 'kt-ways' }, h('legend', null, '어떻게 받을까요?'), way('visit', '가게에서 받기', true), way('parcel', '택배로 받기')) : null,
      swatch ? parcel : null,
      h('label', { class: 'kt-field', for: 'kt-body' }, h('span', null, swatch ? '하고 싶은 말 (없으면 비워도 돼요)' : '물어볼 말'), area),
      swatch ? h('p', { class: 'kt-small' }, '견본 값이나 택배비가 드는지는 가게가 답으로 알려 드려요.') : null, say, send);
    var val = function (id) { return form.querySelector('#' + id).value.trim(); };
    form.addEventListener('input', function () { changed = true; });
    form.addEventListener('change', function () { if (swatch) parcel.hidden = form.querySelector('[name=kt-way]:checked').value !== 'parcel'; });
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (busy) return;
      var body = { action: swatch ? 'swatch' : 'ask', fabric: fabric.id, body: area.value };
      if (!swatch && !area.value.trim()) { say.textContent = '물어볼 말을 적어 주세요'; area.focus(); return; }
      if (swatch) {
        body.way = parcel.hidden ? 'visit' : 'parcel';
        if (!parcel.hidden) body.to = { name: val('kt-name'), phone: val('kt-phone'), address: val('kt-addr') };
      }
      busy = true; send.disabled = true; send.textContent = '보내는 중…'; say.textContent = '';
      try {
        await kj.api(API, body);
        busy = false; changed = false;
        form.replaceChildren(x, h('h2', { id: 'kt-dlg-t' }, swatch ? '견본을 신청했어요!' : '가게에 보냈어요!'),
          h('p', null, '답이 오면 마이페이지의 알림으로 알려 드려요.'),
          h('div', { class: 'kt-done' }, h('a', { class: 'kt-main', href: '/cart/#talk' }, '내 문의 보기'), h('button', { type: 'button', class: 'kt-sub', on: { click: close } }, '원단 더 보기')));
        form.querySelector('.kt-main').focus();
      } catch (err) {
        busy = false; send.disabled = false; send.textContent = swatch ? '견본 신청하기' : '보내기';
        say.textContent = msg(err);
      }
    });
    dlg.append(form);
    dlg.showModal();
  };

  // ── 대화 목록 ───────────────────────────────────────────────

  /** → { load(), show() }. onCount(건수) 는 탭·메뉴 옆 숫자 */
  KJTalk.inbox = function (host, kj, side, onCount) {
    var shop = side === 's', threads = null, openId = '', drafts = {}, errs = {}, busy = false, loadErr = '', seenKey = '', ticket = 0;
    host.classList.add('kt-box');
    if (shop) host.classList.add('kt-big');

    async function load() {
      var mine = ++ticket;
      try {
        var d = await kj.api(API, null, 'GET', { quiet: true });
        if (mine !== ticket || typing) return; // 더 나중에 부른 것이 먼저 왔거나, 그사이 글을 치기 시작했어요 (다음 차례에 읽어요)
        threads = KJTalk.sort(d.threads || [], side); loadErr = '';
      } catch (e) { if (mine !== ticket) return; loadErr = msg(e); }
      draw();
      var t = threads && threads.filter(function (z) { return z.id === openId; })[0];
      if (t && t.unread && !host.closest('[hidden]') && !document.hidden) read(t); // 열어 둔 대화에 새 글이 왔으면 읽은 것으로
    }
    function read(t) { t.unread = 0; count(); kj.api(API, { action: 'read', id: t.id }, 'POST', { quiet: true }).catch(function () {}); }
    function count() { if (onCount && threads) onCount(shop ? KJTalk.todo(threads) : threads.filter(function (t) { return t.unread; }).length, threads.length); }

    async function act(t, body) {
      if (busy) return false;
      busy = true; delete errs[t.id]; draw(true);
      var done = false;
      try { await kj.api(API, Object.assign({ id: t.id }, body)); done = true; } catch (e) { errs[t.id] = msg(e); }
      busy = false;
      if (done) { drafts[t.id] = ''; await load(); }
      draw(true);
      return done;
    }

    function card(t) {
      var on = t.id === openId, last = t.lines[t.lines.length - 1] || { body: '' };
      var asked = !t.closed && t.swatch && t.swatch.state === 'asked';
      var head = h('button', { type: 'button', class: 'kt-head', 'aria-expanded': on ? 'true' : 'false', 'data-kt': 'h' + t.id, on: { click: function () {
        openId = on ? '' : t.id; draw(true);
        if (!on && t.unread) { read(t); draw(true); }
      } } },
        photo(kj, t.thumb, 'kt-pic'),
        h('span', { class: 'kt-head-t' }, h('b', null, shop ? t.name + ' 손님' : t.storeName), h('span', null, t.fabricName), on ? null : h('span', { class: 'kt-last' }, last.body)),
        h('span', { class: 'kt-head-s' }, h('small', null, KJTalk.when(t.last)), t.unread ? h('em', null, '새 글 ' + t.unread) : null, asked && shop ? h('em', null, '견본 신청') : null));
      if (!on) return h('li', { class: 'kt-card' }, head);

      var lines = h('ul', { class: 'kt-lines', tabindex: '0', 'aria-label': '주고받은 글' }, t.lines.map(function (l) {
        return h('li', { class: l.mine ? 'is-mine' : '' }, h('p', null, l.body), h('small', null, (l.mine ? '나' : shop ? t.name + ' 손님' : t.storeName) + ' · ' + KJTalk.when(l.at)));
      }));
      var sw = null;
      if (t.swatch) {
        var to = t.swatch.to;
        sw = h('div', { class: 'kt-sw' }, h('b', null, KJTalk.swatchText(t.swatch, side)),
          to ? h('p', null, to.name + ' · ' + to.phone, h('br'), to.address) : null,
          asked && shop ? h('p', { class: 'kt-small' }, to ? '아래 단추를 누르면 주소와 전화번호는 지워져요. 봉투에 먼저 적어 주세요.' : '견본이 준비되면 아래 단추를 눌러 주세요.') : null,
          asked && shop ? h('div', { class: 'kt-row' },
            h('button', { type: 'button', class: 'kt-main', disabled: busy, on: { click: function () { if (!to || root.confirm('봉투에 주소를 적으셨나요? 누르면 주소가 지워져요.')) act(t, { action: 'swatch-done', result: 'sent' }); } } }, to ? '견본을 보냈어요' : '견본을 준비했어요'),
            h('button', { type: 'button', class: 'kt-sub', disabled: busy, on: { click: function () { if (root.confirm('견본이 어렵다고 손님에게 알릴까요?')) act(t, { action: 'swatch-done', result: 'no' }); } } }, '견본은 어려워요')) : null);
      }
      var area = h('textarea', { rows: '2', maxlength: String(MAX), 'aria-label': shop ? '답할 말' : '이어서 물어볼 말', placeholder: shop ? '손님에게 답할 말을 적어 주세요' : '이어서 물어볼 말을 적어 주세요', 'data-kt': 'a' + t.id, on: { input: function () { drafts[t.id] = area.value; } } });
      area.value = drafts[t.id] || '';
      area.disabled = busy;
      var form = t.closed ? h('p', { class: 'kt-small' }, '가게가 탈퇴해서 더 쓸 수 없는 대화예요.') : h('form', { class: 'kt-reply', on: { submit: function (e) {
        e.preventDefault();
        if (!area.value.trim()) { errs[t.id] = '글을 적어 주세요'; draw(true); return; }
        act(t, { action: 'reply', body: area.value });
      } } }, area, h('button', { type: 'submit', class: 'kt-main', disabled: busy }, busy ? '보내는 중…' : shop ? '답 보내기' : '보내기'));
      return h('li', { class: 'kt-card is-open' }, head, sw, lines, h('p', { class: 'kt-msg', role: 'alert' }, errs[t.id] || ''), form,
        shop ? null : h('a', { class: 'kt-link', href: '/#fabric-' + encodeURIComponent(t.fabric) }, '이 원단 다시 보기'));
    }

    function draw(force) {
      var key = JSON.stringify([threads, openId, loadErr]);
      if (!force && key === seenKey) return; // 바뀐 것이 없으면 쓰던 글을 건드리지 않게
      seenKey = key;
      var f = document.activeElement, at = f && host.contains(f) ? f.getAttribute('data-kt') : null, sel = at && at[0] === 'a' ? [f.selectionStart, f.selectionEnd] : null;
      count();
      if (!threads) { host.replaceChildren(h('p', { class: 'kt-empty' }, loadErr || '불러오는 중이에요…')); return; }
      var kids = [loadErr ? h('p', { class: 'kt-msg', role: 'alert' }, loadErr) : null,
        threads.length ? h('ul', { class: 'kt-list' }, threads.map(card))
          : h('div', { class: 'kt-empty' }, h('b', null, shop ? '아직 온 문의가 없어요.' : '아직 물어본 것이 없어요.'), h('p', null, shop ? '손님이 원단을 보다가 물어보면 여기에 나와요.' : '원단을 누르고 [가게에 물어보기]나 [견본 신청]을 눌러 보세요.'),
            shop ? null : h('a', { class: 'kt-main', href: '/#fabrics' }, '원단 보러 가기'))];
      host.replaceChildren.apply(host, kids.filter(Boolean));
      var box = host.querySelector('.kt-lines');
      if (box) box.scrollTop = box.scrollHeight;
      if (at) { var el = host.querySelector('[data-kt="' + at + '"]'); if (el) { el.focus({ preventScroll: true }); if (sel) el.setSelectionRange(sel[0], sel[1]); } }
    }

    var typing = false; // 한글을 조합하는 동안 화면을 다시 그리면 글자가 끊겨요
    host.addEventListener('compositionstart', function () { typing = true; });
    host.addEventListener('compositionend', function () { typing = false; });
    host.addEventListener('focusout', function () { typing = false; });
    draw();
    every(20000, function () { if (!host.closest('[hidden]') && !busy && !typing) load(); });
    return { load: load, show: function () { return load().then(function () { if (bellRefresh) bellRefresh(); }); } };
  };
})(typeof window !== 'undefined' ? window : globalThis);
