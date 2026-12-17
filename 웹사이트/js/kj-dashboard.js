/*
 * 상인 대시보드 (seller/index.html 의 '대시보드' 칸, 전역 KJDash)
 *
 * 한 화면에 모아 보여 줘요.
 *   1) 오늘 할 일 숫자: 새 요청 · 준비할 주문 · 결제 대기
 *   2) 미완료 / 완료 칸: 견적과 장바구니 주문을 한 건씩 카드로. 하루 넘게 기다린 건은 빨간 표시로 맨 위에
 *   3) 품절 상품: [다시 판매]
 *   5) 이번 주 장사: 주문 수, 매출, 많이 나간 원단 3개
 *   6) 손님 반응: 찜·장바구니에 많이 담긴 원단
 *
 * 상인 계정으로 로그인하면 서버 값을 읽어요 (/api/quote/quotes, /api/shop/orders, /api/products/mine).
 * 로그인 전이면 예시 값으로 보여 주고, 버튼을 누르면 이 화면에서만 바뀌어요.
 * 손님 찜·장바구니 수는 상인이 읽을 수 있는 서버 주소가 아직 없어서, 로그인했을 때는 안내만 보여 줘요.
 * 서버에서 온 글자는 모두 esc() 로 바꿔서 넣어요.
 */
(function () {
  'use strict';

  var DAY = 24 * 60 * 60 * 1000;
  var KJDash = {};

  // ── 상태 나누기 ──────────────────────────────────────────
  // 견적 상태 → [칸, 묶음, 사장님에게 보이는 말]. 칸: todo(미완료) · done(완료) · off(취소)
  // 묶음: new(새 요청) · prep(준비할 주문) · pay(결제 대기) · wait(손님 확인 대기)
  var QUOTE = {
    requested: ['todo', 'new', '새 요청 · 답해 주세요'],
    countered: ['todo', 'wait', '다시 제안함 · 손님 확인 기다리는 중'],
    awaiting_payment: ['todo', 'pay', '결제 기다리는 중'],
    preparing: ['todo', 'prep', '결제 완료 · 준비해 주세요'],
    ready: ['done', 'done', '준비 끝'],
    rejected: ['off', 'off', '판매 어려움으로 답함'],
    cancelled: ['off', 'off', '취소됨'],
  };
  // 장바구니 주문 줄 상태 (pending 은 결제 전이라 상인에게 보이지 않아요)
  var ITEM = {
    preparing: ['todo', 'prep', '결제 완료 · 준비해 주세요'],
    ready: ['done', 'done', '준비 끝'],
    cancelled: ['off', 'off', '품절로 취소'],
  };
  // 미완료 칸 순서: 사장님이 손댈 건 먼저, 손님 차례인 건 나중
  var ORDER = { new: 0, prep: 1, pay: 2, wait: 3 };

  function time(s) { var t = Date.parse(s); return isNaN(t) ? 0 : t; }

  /** 견적·주문 → 카드 한 줄씩. 견적에서 나온 주문은 견적 카드로 이미 보이니 장바구니 주문만 더해요 */
  KJDash.cards = function (quotes, orders, now) {
    now = now || Date.now();
    var out = [];
    (quotes || []).forEach(function (q) {
      var s = QUOTE[q.status];
      if (!s) return;
      var f = q.final || {};
      out.push({
        id: 'q:' + q.id, kind: 'quote', rawId: q.id, col: s[0], group: s[1], label: s[2],
        title: q.productName || '원단', who: q.customerName || '손님', what: q.itemText || '',
        qty: f.buyMa || q.buyMa || null, amount: q.counterAmount || f.amount || q.amount || null,
        at: time(q.requestedAt),
      });
    });
    (orders || []).forEach(function (o) {
      if (o.source === 'quote') return;
      (o.items || []).forEach(function (i) {
        var s = ITEM[i.prepStatus];
        if (!s) return;
        out.push({
          id: 'o:' + i.id, kind: 'order', rawId: i.id, col: s[0], group: s[1], label: s[2],
          title: i.productName || '원단', who: '장바구니 주문', what: '',
          qty: i.qtyMa || null, amount: i.amount || null, at: time(o.createdAt),
        });
      });
    });
    out.forEach(function (c) {
      // 하루 넘게 사장님 답이나 준비를 기다린 건 (손님 차례인 건은 빼요)
      c.late = c.col === 'todo' && (c.group === 'new' || c.group === 'prep') && c.at > 0 && now - c.at > DAY;
    });
    return out;
  };

  /** 미완료: 늦은 건 → 묶음 순서 → 오래된 순. 완료·취소: 최근 순 */
  KJDash.split = function (cards) {
    var todo = cards.filter(function (c) { return c.col === 'todo'; }).sort(function (a, b) {
      return (b.late - a.late) || (ORDER[a.group] - ORDER[b.group]) || (a.at - b.at);
    });
    var recent = function (a, b) { return b.at - a.at; };
    return {
      todo: todo,
      done: cards.filter(function (c) { return c.col === 'done'; }).sort(recent),
      off: cards.filter(function (c) { return c.col === 'off'; }).sort(recent),
    };
  };

  /** 오늘 할 일 숫자 */
  KJDash.counts = function (cards) {
    var n = { new: 0, prep: 0, pay: 0, late: 0 };
    cards.forEach(function (c) {
      if (c.col !== 'todo') return;
      if (n[c.group] != null) n[c.group]++;
      if (c.late) n.late++;
    });
    return n;
  };

  /** 이번 주(월요일 0시부터) 결제된 주문: 주문 수, 매출(취소 줄 뺌), 많이 나간 원단 3개(마 기준) */
  KJDash.week = function (orders, now) {
    var d = new Date(now || Date.now());
    var monday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)).getTime();
    var count = 0, sales = 0, by = {};
    (orders || []).forEach(function (o) {
      if (o.status === 'pending_payment' || time(o.createdAt) < monday) return;
      var live = (o.items || []).filter(function (i) { return i.prepStatus !== 'cancelled' && i.prepStatus !== 'pending'; });
      if (!live.length) return;
      count++;
      live.forEach(function (i) {
        sales += Number(i.amount) || 0;
        var k = i.productName || '원단';
        by[k] = (by[k] || 0) + (Number(i.qtyMa) || 0);
      });
    });
    var top = Object.keys(by).map(function (k) { return { name: k, ma: by[k] }; })
      .sort(function (a, b) { return b.ma - a.ma; }).slice(0, 3);
    return { count: count, sales: sales, top: top, since: monday };
  };

  function dayKey(t) { var d = new Date(t); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }
  function monKey(t) { var d = new Date(t); return d.getFullYear() + '-' + (d.getMonth() + 1); }

  /** 매출 그래프 값. mode 'day' = 오늘까지 14일, 'month' = 이번 달까지 6달. 결제된 주문의 줄 금액(취소·결제 전 줄 뺌) */
  KJDash.series = function (orders, mode, now) {
    var d = new Date(now || Date.now()), out = [], idx = {};
    var n = mode === 'month' ? 6 : 14;
    for (var k = n - 1; k >= 0; k--) {
      var t = mode === 'month' ? new Date(d.getFullYear(), d.getMonth() - k, 1) : new Date(d.getFullYear(), d.getMonth(), d.getDate() - k);
      var key = mode === 'month' ? monKey(t) : dayKey(t);
      idx[key] = out.length;
      out.push({
        key: key, sales: 0, count: 0,
        label: mode === 'month' ? (t.getMonth() + 1) + '월' : (t.getMonth() + 1) + '/' + t.getDate(),
        full: mode === 'month' ? t.getFullYear() + '년 ' + (t.getMonth() + 1) + '월' + (k === 0 ? ' (' + d.getDate() + '일까지)' : '') : (t.getMonth() + 1) + '월 ' + t.getDate() + '일 (' + '일월화수목금토'[t.getDay()] + ')',
      });
    }
    (orders || []).forEach(function (o) {
      if (o.status === 'pending_payment') return;
      var at = time(o.createdAt);
      if (!at) return;
      var i = idx[mode === 'month' ? monKey(at) : dayKey(at)];
      if (i == null) return;
      var amt = 0;
      (o.items || []).forEach(function (it) { if (it.prepStatus !== 'cancelled' && it.prepStatus !== 'pending') amt += Number(it.amount) || 0; });
      if (!amt) return;
      out[i].sales += amt;
      out[i].count++;
    });
    return out;
  };

  // ── 예시 값 (로그인 전) ──────────────────────────────────
  function demo(now) {
    var h = function (n) { return new Date(now - n * 60 * 60 * 1000).toISOString(); };
    var quotes = [
      { id: 'd1', productName: '20수 면 (아이보리)', customerName: '손님 A', itemText: '아기 원피스 90 사이즈 1벌', buyMa: 2, amount: 15600, status: 'requested', requestedAt: h(30) },
      { id: 'd2', productName: '광폭 암막 커튼 원단 (차콜)', customerName: '손님 B', itemText: '거실 커튼 240×230cm 2장', buyMa: 6, amount: 87000, status: 'requested', requestedAt: h(3) },
      { id: 'd3', productName: '바이오워싱 소프트 린넨', customerName: '손님 C', itemText: '파우치 5개', buyMa: 1, amount: 9200, status: 'countered', counterAmount: 8500, requestedAt: h(20) },
      { id: 'd4', productName: '아이보리 거즈 이중지', customerName: '손님 E', itemText: '아기 속싸개 1장', buyMa: 1, amount: 7800, status: 'awaiting_payment', requestedAt: h(6) },
      { id: 'd5', productName: '선염 깅엄 체크 면', customerName: '손님 D', itemText: '앞치마 2개', buyMa: 2, amount: 10800, status: 'preparing', requestedAt: h(28), final: { buyMa: 2, amount: 10800 } },
      { id: 'd6', productName: '20수 면 (아이보리)', customerName: '손님 F', itemText: '아기 이불 커버 1장', buyMa: 3, amount: 23400, status: 'ready', requestedAt: h(50), final: { buyMa: 3, amount: 23400 } },
      { id: 'd7', productName: '바이오워싱 소프트 린넨', customerName: '손님 G', itemText: '식탁보 1장', buyMa: 2, amount: 18400, status: 'ready', requestedAt: h(70), final: { buyMa: 2, amount: 18400 } },
      { id: 'd8', productName: '광폭 암막 커튼 원단 (차콜)', customerName: '손님 H', itemText: '방 커튼 1장', buyMa: 3, amount: 43500, status: 'cancelled', requestedAt: h(40) },
    ];
    var orders = [
      { id: 'o1', source: 'cart', status: 'paid', createdAt: h(5), items: [
        { id: 'i1', productName: '아이보리 거즈 이중지', qtyMa: 2, amount: 15600, prepStatus: 'preparing' },
        { id: 'i2', productName: '20수 면 (아이보리)', qtyMa: 1, amount: 7800, prepStatus: 'preparing' } ] },
      { id: 'o2', source: 'cart', status: 'paid', createdAt: h(26), items: [
        { id: 'i3', productName: '선염 깅엄 체크 면', qtyMa: 3, amount: 16200, prepStatus: 'ready' } ] },
      { id: 'o3', source: 'cart', status: 'paid', createdAt: h(45), items: [
        { id: 'i4', productName: '면 스트라이프 (네이비)', qtyMa: 2, amount: 13000, prepStatus: 'cancelled' } ] },
      // 견적에서 나온 결제 주문 (견적 카드와 겹치지 않게 카드에는 안 나오고, 이번 주 장사에만 세요)
      { id: 'o4', source: 'quote', status: 'paid', createdAt: h(28), items: [
        { id: 'i5', productName: '선염 깅엄 체크 면', qtyMa: 2, amount: 10800, prepStatus: 'preparing' } ] },
      { id: 'o5', source: 'quote', status: 'paid', createdAt: h(50), items: [
        { id: 'i6', productName: '20수 면 (아이보리)', qtyMa: 3, amount: 23400, prepStatus: 'ready' } ] },
      { id: 'o6', source: 'quote', status: 'paid', createdAt: h(70), items: [
        { id: 'i7', productName: '바이오워싱 소프트 린넨', qtyMa: 2, amount: 18400, prepStatus: 'ready' } ] },
    ];
    // 그래프를 보여 주려고 만든 지난 6달 예시 주문 (늘 같은 값이 나오게 정해진 난수로)
    //  달마다 원단 시장 흐름을 따라 다르게: 7~8월 여름 비수기 → 9월 가을 옷·소품 → 10월 커튼 교체 → 11월 겨울 준비(기모·암막) 최고 → 12월 연말 소품
    //  요일마다: 일요일은 쉬는 가게가 많아 거의 없고, 토요일 손님이 가장 많아요
    var MONTH = { 6: 0.6, 7: 0.4, 8: 0.85, 9: 1.1, 10: 1.5, 11: 1.15 };          // getMonth(): 6=7월 … 11=12월
    var MONTH_ITEMS = {
      6: [['린넨 거즈 (화이트)', 8800], ['20수 면 (아이보리)', 7800], ['시어서커 스트라이프', 6900]],
      7: [['린넨 거즈 (화이트)', 8800], ['시어서커 스트라이프', 6900], ['20수 면 (아이보리)', 7800]],
      8: [['선염 깅엄 체크 면', 5400], ['바이오워싱 소프트 린넨', 9200], ['20수 면 (아이보리)', 7800]],
      9: [['광폭 암막 커튼 원단 (차콜)', 14500], ['바이오워싱 소프트 린넨', 9200], ['선염 깅엄 체크 면', 5400]],
      10: [['광폭 암막 커튼 원단 (차콜)', 14500], ['기모 체크 플란넬 (레드)', 11000], ['양면 극세사 (베이지)', 9800]],
      11: [['기모 체크 플란넬 (레드)', 11000], ['아이보리 거즈 이중지', 7800], ['양면 극세사 (베이지)', 9800]],
    };
    var WEEK = [0.05, 0.8, 0.9, 1, 1, 1.25, 1.7];                                    // 일 월 화 수 목 금 토
    var seed = 20261215;
    var rnd = function () { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
    for (var day = 3; day < 182; day++) {
      var at = now - day * DAY, dt = new Date(at), m = dt.getMonth();
      if (MONTH[m] == null) continue;
      var want = 1.6 * MONTH[m] * WEEK[dt.getDay()] * (0.6 + rnd() * 0.8);
      var per = Math.floor(want) + (rnd() < want % 1 ? 1 : 0);
      for (var j = 0; j < per; j++) {
        var list = MONTH_ITEMS[m], pick = list[rnd() < 0.5 ? 0 : rnd() < 0.6 ? 1 : 2];
        var q = [1, 1, 2, 2, 3, 4][Math.floor(rnd() * 6)] + (pick[1] > 14000 ? 1 : 0); // 커튼은 한 마 더
        orders.push({ id: 'h' + day + '-' + j, source: 'quote', status: 'paid', createdAt: new Date(at - (j * 3 + 2) * 3600000).toISOString(), items: [
          { id: 'hi' + day + '-' + j, productName: pick[0], qtyMa: q, amount: q * pick[1], prepStatus: 'ready' } ] });
      }
    }
    var products = [
      { id: 'p1', name: '면 스트라이프 (네이비)', pricePerMa: 6500, inStock: false, status: 'out' },
      { id: 'p2', name: '워싱 데님 10온스', pricePerMa: 9800, inStock: false, status: 'out' },
      { id: 'p3', name: '20수 면 (아이보리)', pricePerMa: 7800, inStock: true, status: 'sale' },
    ];
    var react = [
      { name: '아이보리 거즈 이중지', likes: 14, carts: 6 },
      { name: '바이오워싱 소프트 린넨', likes: 11, carts: 3 },
      { name: '광폭 암막 커튼 원단 (차콜)', likes: 7, carts: 4 },
    ];
    return { quotes: quotes, orders: orders, products: products, react: react };
  }

  // ── 화면 ─────────────────────────────────────────────────
  var STYLE = [
    // 상인 페이지(견적·주문·내 상품)의 숫자 칸·회색 바탕 칸·카드 모양을 그대로 따라요
    '.kd-sec{margin-bottom:30px}',
    '.kd-sec>h2{font-size:30px;margin:0 0 14px;font-weight:700;letter-spacing:-.01em}',
    '.kd-sum{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}',
    '.kd-sum button{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px 16px;text-align:left;font:inherit;color:var(--ink);cursor:pointer;min-height:48px}',
    '.kd-sum button:hover{border-color:var(--acc)}',
    '.kd-sum b{display:block;font-size:30px;font-weight:800;line-height:1.2}',
    '.kd-sum span{font-size:18px;color:var(--sub)}',
    '.kd-sum .r b{color:var(--red)}',
    '.kd-cols{display:grid;grid-template-columns:1.2fr 1fr;gap:18px}',
    '.kd-col{background:var(--bg2);border-radius:14px;padding:10px}',
    '.kd-col .fchip{cursor:default;display:inline-flex;margin:0 0 10px}',
    '.kd-c{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px 16px;margin-bottom:10px;display:flex;gap:14px;align-items:center;justify-content:space-between;box-shadow:0 14px 30px -26px rgba(60,30,10,.6)}',
    '.kd-c:last-child{margin-bottom:0}',
    '.kd-c.act{border-color:var(--acc)}',
    '.kd-c.late{border:2px solid var(--red)}',
    '.kd-c .who2{font-size:18px;color:var(--sub)}',
    '.kd-c h3{font-size:21px;margin:2px 0 4px;line-height:1.35}',
    '.kd-c .meta{font-size:18px;color:#4a413a}',
    '.kd-c .st{font-size:18px;font-weight:700;color:var(--acc);margin-top:4px}',
    '.kd-c .st.wait{color:var(--sub)}',
    '.kd-c .st.done{color:var(--ok)}',
    '.kd-c .st.off{color:var(--sub);font-weight:400}',
    '.kd-c .btn{min-height:48px;font-size:19px;white-space:nowrap}',
    '.kd-empty{color:var(--sub);font-size:19px;padding:14px 6px;margin:0}',
    '.kd-more{font-size:18px;color:var(--sub);margin:10px 4px 0}',
    '.kd-more summary{cursor:pointer;padding:6px 0}',
    '.kd-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:18px;margin-bottom:40px}',
    '.kd-box{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:18px;box-shadow:0 14px 30px -26px rgba(60,30,10,.6)}',
    '.kd-box .eyebrow{margin-bottom:6px}',
    '.kd-box h2{font-size:25px;margin:0 0 4px;font-weight:700}',
    '.kd-box .sub{font-size:18px;color:var(--sub);margin:0 0 12px}',
    '.kd-row{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:9px 0;border-top:1px solid var(--line);font-size:20px}',
    '.kd-row:first-of-type{border-top:0}',
    '.kd-row .btn{min-height:48px;font-size:18px;padding:0 16px}',
    '.kd-big{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px}',
    '.kd-big div{background:var(--bg2);border-radius:10px;padding:10px 12px}',
    '.kd-big b{display:block;font-size:27px;font-weight:800}',
    '.kd-big span{font-size:18px;color:var(--sub)}',
    '.kd-rank{display:inline-flex;width:22px;height:22px;border-radius:50%;background:var(--indbg);color:var(--acc);font-size:18px;font-weight:800;align-items:center;justify-content:center;margin-right:8px}',
    '.kd-note{font-size:18px;color:var(--sub);background:var(--bg2);border-radius:10px;padding:8px 12px;margin:0}',
    '.kd-chart{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:18px;margin-bottom:30px;position:relative;box-shadow:0 14px 30px -26px rgba(60,30,10,.6)}',
    '.kd-chart .hd{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;margin-bottom:6px}',
    '.kd-chart .eyebrow{margin-bottom:6px}',
    '.kd-chart h2{font-size:25px;margin:0 0 4px;font-weight:700}',
    '.kd-chart .tot{font-size:18px;color:var(--sub);margin:0}',
    '.kd-chart .tot b{color:var(--ink);font-size:27px;font-weight:800;margin-right:6px}',
    '.kd-seg{display:flex;gap:6px;background:var(--bg2);border-radius:14px;padding:6px}',
    '.kd-seg .fchip{min-height:48px}',
    '.kd-svg{display:block;width:100%;height:auto;overflow:visible}',
    '.kd-svg text{font-size:18px;fill:var(--sub);pointer-events:none}',
    '.kd-svg .cross,.kd-svg .dot{opacity:0;pointer-events:none}',
    '.kd-svg g:hover .cross,.kd-svg g:hover .dot,.kd-svg .hit:focus-visible~.cross,.kd-svg .hit:focus-visible~.dot{opacity:1}',
    '.kd-svg .mk{stroke:#fff;stroke-width:4px;paint-order:stroke;fill:var(--ink);font-weight:700;font-size:18px}',
    '.kd-svg .hit{fill:transparent;cursor:pointer}',
    '.kd-svg .hit:focus{outline:none}',
    '.kd-ex{font-size:18px;color:var(--sub);margin:6px 0 0}',
    '.kd-ex b{color:var(--ink)}',
    '.kd-ex .hi,.kd-ex .lo{font-weight:700;color:var(--acc)}',
    '.kd-ex .sep{margin:0 8px}',
    '.kd-tip{position:absolute;pointer-events:none;background:var(--dark);color:#fff;border-radius:10px;padding:8px 12px;font-size:18px;line-height:1.5;white-space:nowrap;transform:translate(-50%,-100%);z-index:2}',
    '.kd-tip b{font-size:20px}',
    '.kd-table{width:100%;border-collapse:collapse;font-size:19px;margin-top:8px}',
    '.kd-table th,.kd-table td{text-align:right;padding:6px 8px;border-top:1px solid var(--line)}',
    '.kd-table th:first-child,.kd-table td:first-child{text-align:left}',
    '@media(max-width:1180px){.kd-cols,.kd-grid{grid-template-columns:minmax(0,1fr)}.kd-sum{grid-template-columns:1fr 1fr}}',
  ].join('');

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function won(n) { return n ? Number(n).toLocaleString('ko-KR') + '원' : ''; }
  function ma(n) { return n ? (Math.round(n * 10) / 10) + '마' : ''; }
  function ago(t, now) {
    if (!t) return '';
    var m = Math.floor((now - t) / 60000);
    if (m < 60) return m <= 1 ? '방금' : m + '분 전';
    var h = Math.floor(m / 60);
    if (h < 24) return h + '시간 전';
    var d = Math.floor(h / 24);
    return d === 1 ? '어제' : d + '일 전';
  }

  var S = { live: false, data: null, loading: false, err: '', chart: 'day', rows: null };

  function action(c) {
    if (c.col !== 'todo') return '';
    if (S.live) {
      // 실제 답·준비 완료는 견적·주문 칸의 화면에서 해요 (금액 다시 제안·준비 예상일을 거기서 고르니까)
      return c.group === 'new' || c.group === 'prep' ? '<button class="btn sm" data-kd="open">견적·주문에서 처리</button>' : '';
    }
    if (c.group === 'new') return '<button class="btn sm" data-kd="accept" data-id="' + esc(c.id) + '">수락하기</button>';
    if (c.group === 'prep') return '<button class="btn sm" data-kd="ready" data-id="' + esc(c.id) + '">준비 완료</button>';
    return '';
  }

  // 견적·주문 칸의 카드처럼: 작은 글(누가·언제) → 원단 이름 → 내용 → 상태
  function card(c, now) {
    var who = [c.who, ago(c.at, now)].filter(Boolean).map(esc).join(' · ');
    var meta = [c.what, ma(c.qty), won(c.amount)].filter(Boolean).map(esc).join(' · ');
    var act = c.col === 'todo' && (c.group === 'new' || c.group === 'prep');
    var tone = c.col === 'done' ? 'done' : c.col === 'off' ? 'off' : act ? '' : 'wait';
    return '<article class="kd-c' + (c.late ? ' late' : act ? ' act' : '') + '"><div>' +
      '<span class="who2">' + who + (c.late ? '<span class="tag2">하루 넘게 기다림</span>' : '') + '</span>' +
      '<h3>' + esc(c.title) + '</h3>' + (meta ? '<div class="meta">' + meta + '</div>' : '') +
      '<div class="st ' + tone + '">' + esc(c.label) + '</div></div>' + action(c) + '</article>';
  }

  function render() {
    var host = document.getElementById('v-dash');
    if (!host) return;
    var now = Date.now();
    if (S.loading && !S.data) { host.innerHTML = head() + '<p class="mode">불러오는 중이에요…</p>'; return; }
    var d = S.data || { quotes: [], orders: [], products: [], react: null };
    var cards = KJDash.cards(d.quotes, d.orders, now);
    var p = KJDash.split(cards), n = KJDash.counts(cards), w = KJDash.week(d.orders, now);
    if (window.KJKwon && S.data) { n.live = S.live; window.KJKwon.set('jobs', n); } // 권이 같은 숫자로 말하게
    var out = (d.products || []).filter(function (m) { return m.status === 'out'; });
    var DONE_MAX = 6;
    var list = function (cs) { return cs.map(function (c) { return card(c, now); }).join(''); };
    host.innerHTML = head() +
      (S.err ? '<p class="mode" style="color:var(--red)">' + esc(S.err) + '</p>' : '') +
      (S.live ? '' : '<p class="mode">아래는 시연용 예시예요. 실제 주문과 매출은 상인 계정으로 로그인하면 보여요. 버튼을 누르면 이 화면에서만 바뀌어요. <a href="/login/?next=%2Fseller%2F%23dash">로그인하기</a></p>') +
      '<section class="kd-sec" aria-label="오늘 할 일"><div class="kd-sum">' +
        '<button class="' + (n.new ? 'r' : '') + '" data-kd="todo"><b>' + n.new + '</b><span>새 요청 (답이 필요해요)</span></button>' +
        '<button class="' + (n.prep ? 'r' : '') + '" data-kd="todo"><b>' + n.prep + '</b><span>준비할 주문</span></button>' +
        '<button data-kd="todo"><b>' + n.pay + '</b><span>손님 결제 기다리는 중</span></button>' +
        '<button class="' + (n.late ? 'r' : '') + '" data-kd="todo"><b>' + n.late + '</b><span>하루 넘게 기다린 건 (먼저 처리)</span></button>' +
      '</div></section>' +
      '<section class="kd-sec" aria-label="미완료와 완료"><p class="eyebrow">To Do &amp; Done</p><h2>미완료 · 완료</h2><div class="kd-cols">' +
        '<div class="kd-col" id="kd-todo"><span class="fchip on">미완료<em>' + p.todo.length + '</em></span>' +
          (p.todo.length ? list(p.todo) : '<p class="kd-empty">할 일이 모두 끝났어요.</p>') + '</div>' +
        '<div class="kd-col"><span class="fchip">완료<em>' + p.done.length + '</em></span>' +
          (p.done.length ? list(p.done.slice(0, DONE_MAX)) : '<p class="kd-empty">아직 끝난 건이 없어요.</p>') +
          (p.done.length > DONE_MAX ? '<p class="kd-more">이전 완료 ' + (p.done.length - DONE_MAX) + '건은 견적·주문 칸에서 볼 수 있어요.</p>' : '') +
          (p.off.length ? '<details class="kd-more"><summary>취소된 건 ' + p.off.length + '개</summary>' + list(p.off) + '</details>' : '') +
        '</div>' +
      '</div></section>' +
      chart(d.orders, now) +
      '<div class="kd-grid">' +
        '<section class="kd-box" aria-label="품절 상품"><p class="eyebrow">Sold Out</p><h2>품절 상품</h2><p class="sub">재고가 다시 들어왔으면 눌러 주세요.</p>' +
          (out.length ? out.map(function (m) {
            return '<div class="kd-row"><span>' + esc(m.name) + '</span><button class="btn sm ghost" data-kd="restock" data-id="' + esc(m.id) + '">다시 판매</button></div>';
          }).join('') : '<p class="kd-empty">품절 상품이 없어요.</p>') + '</section>' +
        '<section class="kd-box" aria-label="이번 주 장사"><p class="eyebrow">This Week</p><h2>이번 주 장사</h2><p class="sub">월요일부터 결제된 주문이에요. 취소된 줄은 빼요.</p>' +
          '<div class="kd-big"><div><b>' + w.count + '건</b><span>주문</span></div><div><b>' + (w.sales ? won(w.sales) : '0원') + '</b><span>매출</span></div></div>' +
          (w.top.length ? w.top.map(function (t, i) {
            return '<div class="kd-row"><span><span class="kd-rank">' + (i + 1) + '</span>' + esc(t.name) + '</span><b>' + esc(ma(t.ma)) + '</b></div>';
          }).join('') : '<p class="kd-empty">이번 주 주문이 아직 없어요.</p>') + '</section>' +
        '<section class="kd-box" aria-label="손님 반응"><p class="eyebrow">Customers</p><h2>손님 반응</h2><p class="sub">찜·장바구니에 많이 담긴 원단이에요. 아직 안 팔렸지만 관심이 많아요.</p>' +
          (d.react ? d.react.map(function (r, i) {
            return '<div class="kd-row"><span><span class="kd-rank">' + (i + 1) + '</span>' + esc(r.name) + '</span><span>♥ ' + r.likes + ' · 🛒 ' + r.carts + '</span></div>';
          }).join('') : '<p class="kd-note">손님 찜·장바구니 수는 서버에 가게별 집계가 생기면 보여요.</p>') + '</section>' +
      '</div>';
    sizeChart();
  }
  /** 그래프 칸의 실제 폭을 재서, 달라졌으면 그 폭으로 다시 그려요 */
  function sizeChart() {
    var el = document.querySelector('#v-dash .kd-chart'), svg = el && el.querySelector('.kd-svg');
    if (!svg || !S.data) return;
    var w = Math.round(svg.parentNode.clientWidth - 2 * parseFloat(window.getComputedStyle(el).paddingLeft));
    if (w < 200 || Math.abs(w - (S.cw || 760)) < 2) return;
    var open = !!el.querySelector('details[open]');
    S.cw = w;
    el.outerHTML = chart(S.data.orders, Date.now());
    if (open) document.querySelector('#v-dash .kd-chart details').open = true;
  }

  function niceMax(v) {
    if (v <= 0) return 10000;
    var step = Math.pow(10, Math.floor(Math.log10(v)));
    var m = [1, 2, 2.5, 5, 10].map(function (x) { return x * step; }).filter(function (x) { return x >= v; })[0];
    return m;
  }
  function manwon(n) { return n === 0 ? '0' : n >= 10000 ? (Math.round(n / 1000) / 10) + '만' : n.toLocaleString('ko-KR'); }

  /** 가장 높은·낮은 칸 (같은 값이면 더 최근 칸). 모두 0이면 null */
  KJDash.extremes = function (rows) {
    if (!rows.length || rows.every(function (r) { return !r.sales; })) return null;
    var hi = 0, lo = 0;
    rows.forEach(function (r, i) { if (r.sales >= rows[hi].sales) hi = i; if (r.sales <= rows[lo].sales) lo = i; });
    return { hi: hi, lo: lo };
  };

  function chart(orders, now) {
    var rows = KJDash.series(orders, S.chart, now), ex = KJDash.extremes(rows);
    var total = rows.reduce(function (a, r) { return a + r.sales; }, 0), cnt = rows.reduce(function (a, r) { return a + r.count; }, 0);
    // 그래프는 보이는 폭 그대로 그려요. 줄여서 보여 주면 글자까지 작아져서 어르신이 못 읽어요 (2026-12-17)
    var W = S.cw || 760, H = 260, L = 62, R = 24, T = 36, B = 34, pw = W - L - R, ph = H - T - B;
    var max = niceMax(Math.max.apply(null, rows.map(function (r) { return r.sales; })) || 0);
    var step = rows.length > 1 ? pw / (rows.length - 1) : 0;
    var X = function (i) { return L + step * i; }, Y = function (v) { return T + ph - (v / max) * ph; };
    var f1 = function (n) { return n.toFixed(1); };
    var grid = [0, 0.5, 1].map(function (f) {
      var v = max * f, yy = f1(Y(v));
      return '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + yy + '" y2="' + yy + '" stroke="' + (f ? '#e7e3dd' : '#cfc9c0') + '" stroke-width="1"/>' +
        '<text x="' + (L - 8) + '" y="' + (Number(yy) + 6) + '" text-anchor="end">' + manwon(v) + '</text>';
    }).join('');
    var pts = rows.map(function (r, i) { return f1(X(i)) + ',' + f1(Y(r.sales)); });
    var line = '<polyline points="' + pts.join(' ') + '" fill="none" stroke="#b4552c" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>';
    var area = '<polygon points="' + f1(X(0)) + ',' + f1(T + ph) + ' ' + pts.join(' ') + ' ' + f1(X(rows.length - 1)) + ',' + f1(T + ph) + '" fill="#b4552c" fill-opacity=".1"/>';
    var every = Math.max(1, Math.ceil(58 / (step || 58)));
    var cols = rows.map(function (r, i) {
      var x = X(i), y = Y(r.sales), x0 = i ? x - step / 2 : L - 10, x1 = i < rows.length - 1 ? x + step / 2 : W - R + 10;
      var lab = (rows.length - 1 - i) % every === 0 ? '<text x="' + f1(x) + '" y="' + (H - 8) + '" text-anchor="middle">' + esc(r.label) + '</text>' : '';
      return '<g><rect class="hit" tabindex="0" data-i="' + i + '" x="' + f1(x0) + '" y="' + T + '" width="' + f1(x1 - x0) + '" height="' + ph + '" aria-label="' +
        esc(r.full + ' 매출 ' + (r.sales ? won(r.sales) : '0원') + ', 주문 ' + r.count + '건') + '"/>' +
        '<line class="cross" x1="' + f1(x) + '" x2="' + f1(x) + '" y1="' + T + '" y2="' + (T + ph) + '" stroke="#cfc9c0" stroke-width="1"/>' +
        '<circle class="dot" cx="' + f1(x) + '" cy="' + f1(y) + '" r="5" fill="#b4552c" stroke="#fff" stroke-width="2"/>' + lab + '</g>';
    }).join('');
    // 최고·최저: 점과 이름표 (글자는 글자색, 점만 그래프 색)
    var mark = function (i, kind) {
      var x = X(i), y = Y(rows[i].sales), up = kind === 'hi' || y > T + ph - 28;
      var anchor = x < L + 75 ? 'start' : x > W - R - 75 ? 'end' : 'middle';
      var ty = up ? y - 13 : y + 24;
      return '<circle cx="' + f1(x) + '" cy="' + f1(y) + '" r="5" fill="' + (kind === 'hi' ? '#b4552c' : '#fff') + '" stroke="#b4552c" stroke-width="2"/>' +
        '<text class="mk" x="' + f1(x) + '" y="' + f1(ty) + '" text-anchor="' + anchor + '">' + (kind === 'hi' ? '최고 ' : '최저 ') + esc(rows[i].sales ? won(rows[i].sales) : '0원') + '</text>';
    };
    var marks = ex ? mark(ex.hi, 'hi') + (ex.lo !== ex.hi ? mark(ex.lo, 'lo') : '') : '';
    var svg = '<svg class="kd-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + (S.chart === 'month' ? '월별' : '일별') + ' 매출 꺾은선 그래프">' +
      grid + area + line + marks + cols + '</svg>';
    var hl = ex ? '<p class="kd-ex"><span class="hi">▲ 최고</span> ' + esc(rows[ex.hi].full) + ' <b>' + won(rows[ex.hi].sales) + '</b>' +
      (ex.lo !== ex.hi ? '<span class="sep">·</span><span class="lo">▽ 최저</span> ' + esc(rows[ex.lo].full) + ' <b>' + (rows[ex.lo].sales ? won(rows[ex.lo].sales) : '0원') + '</b>' : '') + '</p>' : '';
    var table = '<details class="kd-more"><summary>표로 보기</summary><table class="kd-table"><thead><tr><th>' + (S.chart === 'month' ? '달' : '날짜') +
      '</th><th>매출</th><th>주문</th></tr></thead><tbody>' + rows.map(function (r, i) {
        var tag = ex && i === ex.hi ? ' (최고)' : ex && i === ex.lo && ex.lo !== ex.hi ? ' (최저)' : '';
        return '<tr><td>' + esc(r.full) + tag + '</td><td>' + (r.sales ? won(r.sales) : '0원') + '</td><td>' + r.count + '건</td></tr>';
      }).join('') + '</tbody></table></details>';
    S.rows = rows;
    return '<section class="kd-chart" aria-label="매출 통계"><div class="hd"><div><p class="eyebrow">Sales</p><h2>매출 통계</h2><p class="tot"><b>' + (total ? won(total) : '0원') + '</b>' +
      (S.chart === 'month' ? '최근 6달' : '최근 14일') + ' · 주문 ' + cnt + '건 · 취소된 줄은 빼요</p>' + hl + '</div>' +
      '<div class="kd-seg" role="group" aria-label="기간"><button data-kd="chart" data-id="day" class="fchip' + (S.chart === 'day' ? ' on' : '') + '" aria-pressed="' + (S.chart === 'day') + '">일별</button>' +
      '<button data-kd="chart" data-id="month" class="fchip' + (S.chart === 'month' ? ' on' : '') + '" aria-pressed="' + (S.chart === 'month') + '">월별</button></div></div>' +
      svg + '<div class="kd-tip" id="kd-tip" hidden></div>' + table + '</section>';
  }

  function tip(e) {
    var box = document.getElementById('kd-tip');
    if (!box) return;
    var hit = e.target.closest && e.target.closest('.hit');
    if (!hit || !S.rows) { box.hidden = true; return; }
    var r = S.rows[Number(hit.dataset.i)], host = box.parentNode.getBoundingClientRect(), b = hit.getBoundingClientRect();
    var dot = hit.parentNode.querySelector('.dot'), bar = dot ? dot.getBoundingClientRect() : b;
    box.innerHTML = esc(r.full) + '<br><b>' + (r.sales ? won(r.sales) : '0원') + '</b> · 주문 ' + r.count + '건';
    var z = parseFloat(document.documentElement.style.zoom) || 1, k = CSS.supports('zoom', '1') && !('currentCSSZoom' in hit) ? 1 : z;
    box.style.left = ((b.left + b.width / 2 - host.left) / k) + 'px';
    box.style.top = ((Math.min(bar.top, b.bottom) - host.top) / k - 8) + 'px';
    box.hidden = false;
  }

  function head() {
    return ''; // 제목과 할 일 안내는 화면 맨 위 디자이너 권이 말해요 (js/kj-seller-kwon.js)
  }

  // ── 데이터 읽기 ──────────────────────────────────────────
  async function load() {
    var kj = window.KJ, seller = window.KJSeller;
    S.loading = true; S.err = '';
    render();
    try {
      var u = kj && kj.ready ? await kj.user() : null;
      if (u && seller && seller.modeFor(u) === 'live') {
        var r = await Promise.all([
          kj.api('/api/quote/quotes').catch(function () { return null; }),
          kj.api('/api/shop/orders').catch(function () { return null; }),
          seller.loadMine(kj).catch(function () { return null; }),
        ]);
        S.live = true;
        if (r.some(function (x) { return x == null; })) S.err = '일부 정보를 불러오지 못했어요. 잠시 뒤 다시 열어 주세요.';
        S.data = { quotes: r[0] || [], orders: r[1] || [], products: r[2] || [], react: null };
      } else {
        S.live = false;
        if (!S.data) S.data = demo(Date.now());
      }
    } catch (e) {
      S.live = false;
      if (!S.data) S.data = demo(Date.now());
    }
    S.loading = false;
    render();
  }

  function find(id) {
    var d = S.data, k = id.split(':');
    if (k[0] === 'q') return { q: d.quotes.filter(function (x) { return x.id === k[1]; })[0] };
    var hit = null;
    d.orders.forEach(function (o) { (o.items || []).forEach(function (i) { if (i.id === k[1]) hit = i; }); });
    return { i: hit };
  }

  function toast(t) {
    var el = document.createElement('div');
    el.className = 'toast'; el.textContent = t;
    document.body.appendChild(el);
    setTimeout(function () { el.remove(); }, 2200);
  }

  async function onClick(e) {
    var b = e.target.closest('[data-kd]');
    if (!b) return;
    var a = b.dataset.kd, id = b.dataset.id;
    if (a === 'chart') { S.chart = id === 'month' ? 'month' : 'day'; render(); return; }
    if (a === 'todo') { var t = document.getElementById('kd-todo'); if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    if (a === 'open') { var m = document.querySelector('#menu a[data-v="quote"]'); if (m) m.click(); return; }
    if (a === 'restock') {
      var p = (S.data.products || []).filter(function (x) { return x.id === id; })[0];
      if (!p) return;
      if (S.live) {
        b.disabled = true;
        try { await window.KJSeller.setStock(window.KJ, p, true); toast('다시 판매로 바꿨어요'); }
        catch (err) { toast('바꾸지 못했어요. 다시 눌러 주세요'); b.disabled = false; return; }
      } else { p.inStock = true; p.status = 'sale'; toast('다시 판매로 바꿨어요 (예시)'); }
      render();
      return;
    }
    if (S.live) return;
    var f = find(id);
    if (a === 'accept' && f.q) { f.q.status = 'awaiting_payment'; toast('견적을 보냈어요. 손님 결제를 기다려요 (예시)'); }
    if (a === 'ready') {
      if (f.q) f.q.status = 'ready';
      if (f.i) f.i.prepStatus = 'ready';
      toast('준비 완료로 옮겼어요 (예시)');
    }
    render();
  }

  KJDash.show = function () { load(); };

  if (typeof document === 'undefined' || !document.addEventListener) { if (typeof module !== 'undefined') module.exports = KJDash; return; }
  window.KJDash = KJDash;
  var style = document.createElement('style');
  style.textContent = STYLE;
  document.head.appendChild(style);
  function start() {
    var host = document.getElementById('v-dash');
    if (!host) return;
    host.addEventListener('click', onClick);
    ['mouseover', 'focusin'].forEach(function (ev) { host.addEventListener(ev, tip); });
    host.addEventListener('mouseleave', function () { var t = document.getElementById('kd-tip'); if (t) t.hidden = true; });
    window.addEventListener('resize', sizeChart);
    if (window.location.hash === '#dash') { var a = document.querySelector('#menu a[data-v="dash"]'); if (a) a.click(); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
