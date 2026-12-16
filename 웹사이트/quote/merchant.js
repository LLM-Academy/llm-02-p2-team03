/*
 * 상인 견적 화면 (quote/merchant.html)
 * 불러오는 순서: supabase-js → kj-config.js → kj-client.js → common.js → merchant.js
 * 서버에서 온 글자는 모두 textContent / DOM 만들기로만 넣어요.
 * 한 건은 한 곳에만 보여요 (2026-12-16 사용자): 결제 전 견적은 '견적 요청', 결제가 끝나면 '결제된 주문'으로 옮겨 가요.
 * 결제된 주문은 /api/shop/orders 로 읽고, 준비 중인 줄에 "준비 완료"·"품절로 취소" 버튼을 둬요.
 */
(function () {
  'use strict';

  var KJ = window.KJ;
  var Q = window.KJQuote;
  var h = Q.h, won = Q.won, msgOf = Q.msgOf;
  var API = '/api/quote';
  var SHOP = '/api/shop';
  var SOLDOUT_ASK = '환불돼요. 취소할까요?';
  var ALREADY = '이미 처리된 요청이에요';

  function $(id) { return document.getElementById(id); }

  var cards = new Map();   // id → { json, el }
  var watcher = null;
  var refreshing = false, again = false;

  function showAlert(text) {
    var a = $('alert');
    a.textContent = text || '';
    a.hidden = !text;
  }

  const readySelect = function () {
    return h('select', { 'aria-label': '준비 예상일' }, ['오늘', '내일', '3일 뒤', '일주일 뒤'].map(function (v) { return h('option', null, v); }));
  };

  // 상인 답을 보낸다. 이미 처리된 요청(409)이면 목록을 새로 읽고 그 문구를 보여 준다.
  async function respond(id, body) {
    showAlert('');
    try {
      await KJ.api(API + '/quotes/' + id + '/merchant', body);
      await refresh();
    } catch (e) {
      showAlert(msgOf(e));
      if (e && (e.status === 409 || e.message === ALREADY)) await refresh();
    }
  }

  function card(q) {
    var v = Q.statusView(q);
    var closed = v.locked;
    var pill = h('span', { class: 'pill st-' + q.status + (q.status === 'ready' ? ' good' : q.status === 'rejected' || q.status === 'cancelled' ? ' bad' : '') }, v.label); // st-: 상태마다 색 (quote.css)
    var kids = [
      h('h2', null, q.id + ' · ' + q.customerName, pill),
      h('div', { class: 'grid2' }, [
        ['원단', q.productName], ['만들 제품', q.itemText],
        ['필요한 양', q.needMa + '마' + (q.direct ? ' (고객이 직접 입력한 양, 여유분 없음)' : ' (여유분 포함)')],
        ['사야 하는 양', q.buyMa + '마'],
        ['최소 판매 단위', q.belowMin ? '미달이라 최소 단위로 맞췄어요' : '충족'],
        ['예상 금액', won(q.amount) + ' (1마 ' + won(q.pricePerMa) + ')'],
        ['요청 시각', new Date(q.requestedAt).toLocaleString('ko-KR')],
      ].map(function (r) { return [h('span', { class: 'sub' }, r[0]), h('span', { class: 'num' }, r[1])]; })),
    ];
    if (q.status === 'requested') {
      var panel = h('div', { class: 'panel', hidden: '' });
      var open = function () {
        panel.replaceChildren.apply(panel, Array.prototype.slice.call(arguments));
        panel.hidden = false;
      };
      kids.push(h('div', { class: 'btns' },
        h('button', { type: 'button', onclick: function () {
          var r = readySelect();
          open(h('label', null, '준비 예상일 ', r), h('div', { class: 'btns' },
            h('button', { type: 'button', onclick: function () { respond(q.id, { kind: 'accept', readyIn: r.value }); } }, '수락 확정')));
        } }, '수락'),
        h('button', { type: 'button', class: 'ghost', onclick: function () {
          var ma = h('input', { type: 'number', min: '0.5', step: '0.5', value: q.buyMa, id: 'ma-' + q.id });
          var price = h('input', { type: 'number', min: '100', step: '100', value: q.pricePerMa, id: 'pr-' + q.id });
          var why = h('select', { id: 'why-' + q.id }, ['이 제품은 원단이 더 들어요', '이 원단은 폭이 좁아요', '기타'].map(function (x) { return h('option', null, x); }));
          var memo = h('input', { type: 'text', maxlength: '100', placeholder: '한 줄 메모 (선택)', id: 'memo-' + q.id });
          var r = readySelect();
          open(h('div', { class: 'grid2' },
            h('label', { for: ma.id }, '수량(마)'), ma,
            h('label', { for: price.id }, '1마 값(원)'), price,
            h('label', { for: why.id }, '사유'), why,
            h('label', { for: memo.id }, '메모'), memo,
            h('span', null, '준비 예상일'), r),
          h('div', { class: 'sub' }, '다시 제안은 한 번만 할 수 있어요.'),
          h('div', { class: 'btns' }, h('button', { type: 'button', onclick: function () {
            var body = { kind: 'counter', buyMa: Number(ma.value), pricePerMa: Number(price.value), reason: why.value, readyIn: r.value };
            if (memo.value.trim()) body.memo = memo.value.trim();
            respond(q.id, body);
          } }, '다시 제안 보내기')));
        } }, '다시 제안'),
        h('button', { type: 'button', class: 'ghost', onclick: function () {
          var why = h('select', { id: 'no-' + q.id }, ['품절', '소량 판매 안 함', '기타'].map(function (x) { return h('option', null, x); }));
          open(h('label', { for: why.id }, '사유 ', why), h('div', { class: 'btns' },
            h('button', { type: 'button', onclick: function () { respond(q.id, { kind: 'reject', reason: why.value }); } }, '불가 확정')));
        } }, '불가')), panel);
    }
    if (q.status === 'countered') {
      var m = q.merchant || {};
      var buyMa = m.buyMa != null ? m.buyMa : q.buyMa;
      // 금액은 서버가 계산한 counterAmount만 쓴다(손님에게 보이고 결제되는 금액과 같다)
      kids.push(h('div', { class: 'sub' }, '다시 제안을 보냈어요: ' + buyMa + '마' + (q.counterAmount != null ? ', ' + won(q.counterAmount) : '') + '. 손님의 답을 기다리고 있어요.'));
    }
    if (q.status === 'awaiting_payment' && q.final) {
      kids.push(h('div', { class: 'num' }, '확정: ' + q.final.buyMa + '마 · ' + won(q.final.amount) + ' · 준비 예상 ' + q.final.readyIn),
        h('div', { class: 'sub' }, '손님의 결제를 기다리고 있어요. 결제가 끝나면 준비해 주세요.'));
    }
    if (q.status === 'preparing' && q.final) {
      kids.push(h('div', { class: 'num' }, '확정: ' + q.final.buyMa + '마 · ' + won(q.final.amount) + ' · 준비 예상 ' + q.final.readyIn));
    }
    if (q.status === 'ready' && q.final) kids.push(h('div', { class: 'sub' }, '준비 완료를 알렸어요. 확정: ' + q.final.buyMa + '마 · ' + won(q.final.amount)));
    if (q.status === 'rejected') kids.push(h('div', { class: 'sub' }, '불가로 답했어요. 사유: ' + ((q.merchant && q.merchant.reason) || '')));
    if (q.status === 'cancelled') kids.push(h('div', { class: 'sub' }, '손님이 취소했어요.'));
    return h('article', { class: 'card' + (closed ? ' closed' : '') }, kids);
  }

  // 바뀐 요청의 카드만 다시 그린다. 그래야 입력 중인 다시 제안 폼이 지워지지 않는다.
  async function refresh() {
    if (refreshing) { again = true; return; }
    refreshing = true;
    try {
      do {
        again = false;
        var list;
        try { list = await KJ.api(API + '/quotes'); } catch (e) { showAlert(msgOf(e)); return; }
        draw(Array.isArray(list) ? list : []);
      } while (again);
    } finally { refreshing = false; }
  }

  // 마지막으로 읽은 것. 견적과 주문은 따로 읽혀서, 하나가 바뀌면 다른 쪽도 다시 그려요 (주문을 못 읽은 동안은 견적을 빼지 않아요)
  var lastQuotes = null, lastOrders = null;
  var shownItems = function (o) { return (o.items || []).filter(function (it) { return Q.itemView(it).visible; }); }; // 결제 전(pending) 줄은 안 보여요
  /** '결제된 주문'에 이미 보이는 견적 번호들 */
  function paidQuotes() {
    var ids = {};
    (lastOrders || []).forEach(function (o) { if (o.quoteRequestId && shownItems(o).length) ids[o.quoteRequestId] = true; });
    return ids;
  }
  function draw(list) {
    lastQuotes = list;
    if (lastOrders) paintOrders();
    paintQuotes();
  }
  function paintQuotes() {
    var root = $('list');
    var note = keepNote('emptyNote');
    var els = [], paid = paidQuotes(), moved = 0;
    lastQuotes.forEach(function (q) {
      if (paid[q.id]) { moved++; return; }
      var json = JSON.stringify(q);
      var old = cards.get(q.id);
      if (old && old.json === json) { els.push(old.el); return; }
      var el = card(q);
      cards.set(q.id, { json: json, el: el });
      els.push(el);
    });
    var same = root.children.length === els.length && els.every(function (e, i) { return root.children[i] === e; });
    if (!same) root.replaceChildren.apply(root, els.length ? els : [note]);
    note.textContent = moved ? '답할 견적 요청이 없어요. 결제된 견적은 결제된 주문에 있어요.' : '아직 들어온 견적 요청이 없어요.';
    note.hidden = els.length > 0;
  }

  // ── 결제된 주문 (주문 줄 단위로 준비 완료·품절 취소) ──────────────

  var orderCards = new Map();      // 주문 id → { json, el }
  var inflight = new Set();        // 요청을 보내는 중인 줄 id
  var itemButtons = new Map();     // 줄 id → 그 줄의 버튼들 (보내는 동안 막으려고)
  var ordersRefreshing = false, ordersAgain = false;
  var ordersWatcher = null;

  function refreshOrders() {
    if (ordersRefreshing) { ordersAgain = true; return Promise.resolve(); }
    ordersRefreshing = true;
    return (async function () {
      try {
        do {
          ordersAgain = false;
          var list;
          try { list = await KJ.api(SHOP + '/orders'); } catch (e) { showAlert(msgOf(e)); return; }
          drawOrders(Array.isArray(list) ? list : []);
        } while (ordersAgain);
      } finally { ordersRefreshing = false; }
    })();
  }

  // 한 줄에 한 번에 하나만 보내요. 끝나면(실패해도) 그 주문 카드를 새로 그리고 목록을 다시 읽어요.
  async function itemAction(orderId, item, action) {
    if (inflight.has(item.id)) return;
    if (action === 'soldout' && !window.confirm(SOLDOUT_ASK)) return;
    inflight.add(item.id);
    showAlert('');
    (itemButtons.get(item.id) || []).forEach(function (b) { b.disabled = true; });
    try {
      await KJ.api(SHOP + '/order-items/' + encodeURIComponent(item.id) + '/' + action, {});
    } catch (e) {
      showAlert(msgOf(e));
    } finally {
      inflight.delete(item.id);
      itemButtons.delete(item.id);
      orderCards.delete(orderId);   // 눌려 있던 버튼을 풀려고 이 카드는 새로 그려요
    }
    await refreshOrders();
  }

  function itemRow(orderId, it) {
    var v = Q.itemView(it);
    var busy = inflight.has(it.id);
    var kids = [
      h('span', null, it.productName, ' · ', h('span', { class: 'num' }, it.qtyMa + '마 · ' + won(it.amount))),
      h('span', { class: 'pill st-' + it.prepStatus + (it.prepStatus === 'ready' ? ' good' : it.prepStatus === 'cancelled' ? ' bad' : '') }, v.label),
    ];
    if (v.actions) {
      var readyBtn = h('button', { type: 'button', 'data-action': 'ready', onclick: function () { itemAction(orderId, it, 'ready'); } }, '준비 완료');
      var soldBtn = h('button', { type: 'button', class: 'ghost', 'data-action': 'soldout', onclick: function () { itemAction(orderId, it, 'soldout'); } }, '품절로 취소');
      readyBtn.disabled = busy; soldBtn.disabled = busy;
      itemButtons.set(it.id, [readyBtn, soldBtn]);
      kids.push(h('span', { class: 'btns' }, readyBtn, soldBtn));
    }
    return h('div', { class: 'row item' }, kids);
  }

  // 주문의 출처: 견적에서 온 주문인지, 장바구니로 한 주문인지 (버튼은 같아요)
  function sourceLabel(o) { return o && o.source === 'cart' ? '장바구니 주문' : '견적 주문'; }

  // 견적에서 온 주문은 견적 카드에 있던 것(손님, 만들 제품, 준비 예상)도 같이 보여 줘요
  function orderCard(o, items, q) {
    var title = '주문 ' + o.id + (o.quoteRequestId ? ' · 견적 ' + o.quoteRequestId : '');
    var rows = q ? [['손님', q.customerName], ['만들 제품', q.itemText], ['필요한 양', q.needMa + '마'], ['준비 예상', q.final && q.final.readyIn]].filter(function (r) { return r[1]; }) : [];
    return h('article', { class: 'card' },
      h('h3', null, title, ' ', h('span', { class: 'pill' }, sourceLabel(o))),
      rows.length ? h('div', { class: 'grid2 order-facts' }, rows.map(function (r) { return [h('span', { class: 'sub' }, r[0]), h('span', { class: 'num' }, r[1])]; })) : null,
      items.map(function (it) { return itemRow(o.id, it); }));
  }

  function drawOrders(list) {
    lastOrders = list;
    paintOrders();
    if (lastQuotes) paintQuotes();
  }
  function paintOrders() {
    var root = $('orderList');
    var note = keepNote('emptyOrders');
    var els = [], quoteOf = {};
    (lastQuotes || []).forEach(function (q) { quoteOf[q.id] = q; });
    lastOrders.forEach(function (o) {
      var items = shownItems(o), q = quoteOf[o.quoteRequestId];
      if (!items.length) return;
      var json = JSON.stringify([o, q, Array.from(inflight)]);
      var old = orderCards.get(o.id);
      if (old && old.json === json) { els.push(old.el); return; }
      var el = orderCard(o, items, q);
      orderCards.set(o.id, { json: json, el: el });
      els.push(el);
    });
    var same = root.children.length === els.length && els.every(function (e, i) { return root.children[i] === e; });
    if (!same) root.replaceChildren.apply(root, els.length ? els : [note]);
    note.hidden = els.length > 0;
  }

  // 빈 목록 안내는 카드가 들어오면 화면에서 빠져요. 빠진 뒤에는 id로 다시 찾을 수 없어서 처음 찾은 것을 기억해 둬요.
  var notes = {};
  function keepNote(id) { return notes[id] || (notes[id] = $(id)); }

  function gate(text) {
    $('gateText').textContent = text;
    $('gate').hidden = false;
    $('emptyNote').hidden = true;
  }

  async function init() {
    // 상인 센터(/seller/) 안에 넣어 보여 줄 때는 머리 부분을 감춰요
    if (/[?&]embed=1(&|$)/.test(location.search)) document.documentElement.classList.add('kj-embed');
    if (!KJ || !KJ.ready) {
      if (KJ) KJ.showSetupNotice($('setup'));
      $('emptyNote').hidden = true;
      return;
    }
    var me = await KJ.user();
    if (!me) { await KJ.requireLogin(); return; } // 로그인 화면으로 보내는 중이에요
    if (me.role === 'admin') { await KJ.requireLogin(); return; } // 관리자 화면으로 보내는 중이에요
    if (me.role !== 'merchant' || !me.storeId) {
      gate('상인 계정으로 로그인해 주세요');
      return;
    }
    $('ordersBox').hidden = false;
    await Promise.all([refresh(), refreshOrders()]);
    var filter = Q.filterSafe(me.storeId) ? 'store_id=eq.' + me.storeId : null;
    watcher = filter ? Q.watchTable('quote_requests', filter, refresh) : Q.startWatch({ subscribe: null, poll: refresh });
    ordersWatcher = filter ? Q.watchTable('order_items', filter, refreshOrders) : Q.startWatch({ subscribe: null, poll: refreshOrders });
  }

  init().catch(function (e) { showAlert(msgOf(e)); });
})();
