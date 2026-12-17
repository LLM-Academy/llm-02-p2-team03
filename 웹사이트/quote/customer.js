/*
 * 손님 대화 화면 (quote/index.html). 첫 화면 오른쪽 견적 창(js/kj-dock.js) 안에서만 열려요.
 * 불러오는 순서: supabase-js → kj-config.js → kj-client.js → common.js → customer.js
 * 서버에서 온 글자는 모두 textContent / DOM 만들기로만 넣어요.
 */
(function () {
  'use strict';

  var KJ = window.KJ;
  var Q = window.KJQuote;
  var h = Q.h, won = Q.won, msgOf = Q.msgOf;
  var API = '/api/quote';
  var READ_ONLY = '견적을 요청한 대화는 이어 쓸 수 없어요';
  var QUOTE_CHANGED = '그 사이 사야 하는 양이나 금액이 바뀌었어요. 새 견적을 확인해 주세요'; // 서버(routes/quote.ts)와 같은 글
  var CONFIRM_MARK = '[고객 확인 완료]'; // 서버가 넣는 안내 글이라 지난 글 다시 그리기에서는 감춰요
  var REFRESH_LIST = { '/chat': 1, '/confirm': 1, '/quotes': 1 };
  var SHOP = '/api/shop';

  var LABEL = { size: '사이즈(키)', count: '개수', widthCm: '완성 가로(cm)', heightCm: '완성 세로(cm)', windowWidthCm: '창 가로(cm)', windowHeightCm: '창 세로(cm)', pleat: '주름 정도', needCm: '필요한 양(cm)', amount: '필요한 양', unit: '단위' };
  var REQUIRED = { clothes: ['size', 'count'], flat: ['widthCm', 'heightCm', 'count'], curtain: ['windowWidthCm', 'windowHeightCm', 'pleat'], direct: ['amount', 'unit'] };
  var SHOWN = { clothes: REQUIRED.clothes, flat: REQUIRED.flat, curtain: REQUIRED.curtain, direct: ['needCm'] };
  // 서버(routes/quote.ts)가 받는 가장 큰 값. 넘으면 보내기 전에 알려 줘요
  var LIMIT = { size: [1000, ''], count: [100, '개'], widthCm: [1000, 'cm'], heightCm: [1000, 'cm'], windowWidthCm: [1000, 'cm'], windowHeightCm: [1000, 'cm'] };
  var MAX_NEED_CM = 10000;
  var STEPS = ['요청', '상인 확인', '결제', '준비 중', '준비 완료'];
  var STAGE = { requested: 0, countered: 1, awaiting_payment: 2, preparing: 3, ready: 4 };

  function $(id) { return document.getElementById(id); }

  // 이 화면을 담고 있는 견적 창. 창 밖에서 열렸으면(첫 화면으로 옮겨 가는 중) 아무것도 하지 않아요
  var DOCK = window.parent !== window && window.parent.KJDock || null;
  if (!DOCK) return;

  // ── 디자이너 권 ───────────────────────────────────────────
  // 맨 위에서 지금 손님이 할 일을 한 줄로 말해요. [그림, 큰 말, 작은 말]
  // 그림: 안내할 때는 견본을 든 권(stand), 기다리는 동안은 줄자로 재는 권(work), 기쁜 일은 thanks, 막히거나 안 된다고 할 때는 난처한 권(sorry)
  var KWON = {
    hi: ['kwon-stand', '무엇을 만드실 거예요?', '만들 것과 크기만 말해 주시면, 얼마나 사야 하는지 알려 드려요.'],
    browse: ['kwon', '이 중에서 골라 드릴까요?', '마음에 드는 원단을 고르면 얼마나 사야 하는지 알려 드려요.'],
    fabric: ['kwon', '이 원단, 좋지요!', '무엇을 만들지 말해 주시면 필요한 양을 알려 드려요.'],
    busy: ['kwon-work', '잠깐만요, 재고 있어요!', '맞는 원단과 양을 꼼꼼히 볼게요.'],
    talk: ['kwon-stand', '편하게 답해 주세요', '잘 모르는 것은 모른다고 하셔도 괜찮아요.'],
    recommend: ['kwon', '마음에 드는 원단을 골라 주세요', '사진을 누르면 자세히 볼 수 있어요.'],
    confirm: ['kwon', '제가 맞게 들었나요?', '크기가 맞으면 ‘맞아요’를 눌러 주세요.'],
    form: ['kwon-stand', '빈칸만 채워 주세요', '크기를 알아야 원단이 모자라지 않아요.'],
    quote: ['kwon-thanks', '견적이 나왔어요!', '마음에 들면 ‘견적 요청’을 눌러 주세요. 사장님께 보내 드려요.'],
    unsupported: ['kwon-sorry', '이건 아직 계산하지 못해요', '아래에서 계산할 수 있는 것을 봐 주세요.'],
    error: ['kwon-sorry', '앗, 잠깐 막혔어요', '아래 빨간 글을 봐 주세요.'],
    requested: ['kwon-work', '사장님께 전해 드렸어요', '사장님이 답하면 여기에 바로 보여 드려요.'],
    countered: ['kwon', '사장님이 다시 제안하셨어요', '바뀐 양과 금액을 보고 정해 주세요.'],
    awaiting_payment: ['kwon-thanks', '사장님이 좋다고 하셨어요!', '결제하면 바로 준비를 시작해요.'],
    preparing: ['kwon-work', '원단을 준비하고 있어요', '준비가 끝나면 여기에 알려 드려요.'],
    ready: ['kwon-thanks', '원단이 준비됐어요!', '예쁘게 만드세요. 또 필요한 게 있으면 물어보세요.'],
    rejected: ['kwon-sorry', '이번에는 어렵다고 하세요', '다른 원단으로 다시 찾아 드릴게요.'],
    cancelled: ['kwon', '요청을 취소했어요', '다시 필요하면 언제든 물어보세요.'],
    login: ['kwon-stand', '로그인하면 바로 도와드려요', '견적과 사장님 답을 여기에 모아 둘게요.'],
    admin: ['kwon-stand', '지금은 관리자로 들어와 있어요', '견적은 손님 계정으로 물어볼 수 있어요.'],
    merchant: ['kwon-stand', '지금은 상인 계정이에요', '견적은 손님 계정으로 물어볼 수 있어요.'],
  };
  var mood = null;
  function kwon(name) {
    var k = KWON[name];
    if (!k || mood === name) return;
    mood = name;
    $('kwonFig').setAttribute('src', '/images/kwon/' + k[0] + '.webp');
    $('kwonFig').setAttribute('data-mood', name);
    $('kwonSay').textContent = k[1];
    $('kwonSub').textContent = k[2];
  }

  var sessionId = null;
  var epoch = 0;            // 대화를 바꿀 때마다 올려서, 늦게 도착한 답이 다른 대화에 그려지지 않게 해요
  var busy = false;
  var locked = false;
  var selectedCount = 0;    // 화면에서 고른 원단 수
  var pendingConfirm = null;
  var recommended = false;  // 이 대화에 추천 원단 카드가 있는지
  var quoteCards = [];      // 지금까지 보여 준 견적 카드. 새 견적이 나오면 앞의 것은 잠가요
  var watcher = null;
  var sessionsCache = [];
  var seq = 0;
  var me = null;            // 로그인한 회원 (토스 customerKey로 써요)
  var paying = false;       // 결제창을 여는 중에는 다시 누르지 못하게 해요

  // ── 알림과 입력 칸 ────────────────────────────────────────

  function showAlert(text) {
    var a = $('alert');
    a.textContent = text || '';
    a.hidden = !text;
  }

  function setInputs() {
    var off = busy || locked;
    $('text').disabled = off;
    $('sendBtn').disabled = off;
  }

  function lockConversation(note) {
    locked = true;
    var n = $('lockNote');
    n.textContent = note;
    n.hidden = false;
    $('againBtn').hidden = false;
    suggest([]);
    setInputs();
  }

  function unlockConversation() {
    locked = false;
    var n = $('lockNote');
    n.textContent = '';
    n.hidden = true;
    $('againBtn').hidden = true;
    setInputs();
  }

  function onFail(e) {
    showAlert(msgOf(e));
    kwon('error');
    if (e && e.status === 409 && e.message === READ_ONLY) lockConversation(READ_ONLY);
  }

  // 버튼 같은 곳에서 부르는 비동기 함수가 던져도 처리 안 된 거절이 남지 않게 감싸요.
  function act(fn) {
    return function () {
      var args = arguments;
      Promise.resolve().then(function () { return fn.apply(null, args); }).catch(onFail);
    };
  }

  // ── 대화창 ────────────────────────────────────────────────

  function push(node) { var log = $('log'); log.append(node); log.scrollTop = log.scrollHeight; return node; }
  function bot(t) { return t ? push(h('div', { class: 'msg bot' }, t)) : null; }
  // 디자이너 권이 말하는 첫인사와 기다리는 동안 (큰 그림은 맨 위 권의 자리에 있어서 여기는 얼굴만, kwon.css)
  function hello(t) { return push(h('div', { class: 'msg bot q-hello' }, t)); }
  function user(t) { return push(h('div', { class: 'msg user' }, t)); }
  function clearLog() { $('log').replaceChildren(); }
  function lockCard(card) { card.querySelectorAll('button, input, select').forEach(function (e) { e.disabled = true; }); }
  function suggest(list) {
    $('suggest').replaceChildren.apply($('suggest'), list.map(function (t) {
      return h('button', { type: 'button', class: 'ghost', onclick: act(function () { return send(t); }) }, t);
    }));
  }

  // ── 첫 화면에서 보고 있는 목록으로 먼저 추천하기 (2026-12-17 사용자) ──
  // 아직 아무 말도 안 한 대화에서만 해요. 하던 대화에는 끼어들지 않아요. AI 를 부르지 않고 목록 앞쪽 원단을 그대로 보여 줘요.
  var untouched = false;
  // 권하는 제품은 필요한 양을 계산할 수 있는 것만 (backend/data/rules.json 과 같아요). [제품, 맞는 원단, 크기까지 넣은 예시, 크기 칸 종류]
  // '소품' 용도에는 가죽·타이벡도 있어서 식탁보·손수건은 소재와 두께까지 봐요. 담요는 따뜻한 원단 이름으로 골라요.
  function usedFor(p, use) { return [].concat(p.uses || []).indexOf(use) >= 0; }
  function cottonLinen(p) { return usedFor(p, '소품') && (p.material === '면' || p.material === '린넨'); }
  var MAKE = [
    ['아기 원피스', function (p) { return usedFor(p, '아기 옷'); }, '아기 원피스 90 사이즈 한 벌', 'clothes'],
    ['파우치', function (p) { return usedFor(p, '소품'); }, '파우치 가로 20cm 세로 15cm 한 개', 'flat'],
    ['식탁보', function (p) { return cottonLinen(p) && p.thickness === '보통'; }, '식탁보 가로 140cm 세로 100cm 한 장', 'flat'],
    ['손수건', function (p) { return cottonLinen(p) && p.thickness === '얇음'; }, '손수건 가로 40cm 세로 40cm 두 장', 'flat'],
    ['무릎담요', function (p) { return /플리스|뽀글이|누빔|플란넬|극세사/.test(p.name || ''); }, '무릎담요 가로 100cm 세로 70cm 한 장', 'flat'],
    ['창문 커튼', function (p) { return usedFor(p, '커튼'); }, '창문 커튼', 'curtain']
  ];
  function makes(id) { return infoOf[id] ? MAKE.filter(function (m) { return m[1](infoOf[id]); }) : []; }
  function makesItem(id, item) { return makes(id).some(function (m) { return m[0] === item; }); }
  var browsing = '';        // 지금 그려 둔 목록. 같은 목록이면 다시 그리지 않아요
  function browseView(use) {
    var v = DOCK.seeing ? DOCK.seeing() : null;
    if (!v) return null;
    var can = v.ids.filter(function (id) { return infoOf[id] && infoOf[id].in_stock !== false; });
    var items = MAKE.map(function (m) { return m[0]; }).filter(function (item) { return can.some(function (id) { return makesItem(id, item); }); });
    var fits = can.filter(function (id) { return use ? makesItem(id, use) : makes(id).length > 0; });
    var ids = (fits.length || use ? fits : can).slice(0, 3); // 계산되는 제품에 맞는 원단이 하나도 없으면 목록 앞쪽 원단
    return ids.length ? { label: v.label, uses: items, ids: ids } : null;
  }
  function browse(use) {
    var v = browseView(use);
    if (!v) return false;
    browsing = JSON.stringify([v.label, v.ids, v.uses]);
    clearLog(); suggest([]);
    kwon('browse');
    hello('지금 ‘' + v.label + '’ 원단을 보고 계시네요. ' + (use ? use + ' 만들기에 쓰는 원단이에요.' : v.uses.length ? '무엇을 만들지 고르면 거기에 맞는 원단을 보여 드려요.' : '마음에 드는 원단을 고르고 필요한 양을 알려 주세요.'));
    push(h('div', { class: 'card browse' },
      v.uses.length > 0 && h('div', { class: 'chips', role: 'group', 'aria-label': '만들 것' }, v.uses.map(function (u) {
        return h('button', { type: 'button', class: u === use ? null : 'ghost', 'aria-pressed': String(u === use), onclick: act(function () { if (!busy) browse(u === use ? '' : u); }) }, u);
      })),
      h('h3', null, use ? use + '에 어울리는 원단' : '이런 원단은 어떠세요?'),
      v.ids.map(function (id) {
        var view = Q.productView(infoOf[id], storeOf[id]);
        return h('div', { class: 'row pick' }, thumbLink(id), h('div', { class: 'pick-body' },
          h('strong', null, view.name), h('div', { class: 'sub' }, [view.priceText, storeOf[id]].filter(Boolean).join(' · ')),
          h('div', { class: 'btns' }, h('button', { type: 'button', class: 'ghost', 'aria-label': view.name + ' 원단으로 견적 묻기', onclick: act(async function () {
            if (busy) return;
            await pickFabric(id, use);
          }) }, '이 원단으로 묻기'))));
      })));
    $('log').scrollTop = 0;
    return true;
  }
  // 첫 화면에서 종류나 조건을 바꾸면 견적 창(js/kj-dock.js)이 불러요
  window.KJQuoteSee = function () {
    if (!untouched || busy || locked) return;
    var v = browseView();
    if (v ? browsing === JSON.stringify([v.label, v.ids, v.uses]) : !browsing) return;
    clearLog();
    greet();
  };

  function greet() {
    untouched = true; browsing = '';
    if (browse()) return;
    kwon('hi');
    hello('안녕하세요, 디자이너 권이에요. 만들고 싶은 것을 말해 주시면 맞는 원단을 찾고, 필요한 양과 예상 금액을 알려 드려요.');
    suggest(['아기 원피스 만들고 싶어요', '90 사이즈 아기 원피스 한 벌 만들래요', '거실 커튼 하려고요', '무릎담요 만들래요']);
  }

  // ── 첫 화면 원단 창에서 온 손님 (주소의 fabric=원단 번호, 2026-12-16 점검) ──
  // 그 원단을 먼저 골라 두고, 만들 것만 물어요. 고른 원단이 없으면(품절·숨김) 보통 대화로 시작해요.
  var fromFabric = null; // { id, name }: 첫 말에 원단 이름을 붙여 도우미가 다른 원단을 다시 추천하지 않게 해요
  function fabricFromUrl() {
    var id = new URLSearchParams(location.search).get('fabric') || '';
    return /^[A-Za-z0-9-]{1,64}$/.test(id) ? id : null;
  }
  async function startWithFabric(id) {
    newConversation();
    var view = Q.productView(infoOf[id], storeOf[id]);
    if (!view || view.soldOut) { showAlert('보시던 원단은 지금 살 수 없어요. 만들고 싶은 것을 말해 주시면 다른 원단을 찾아 드려요.'); return; }
    await pickFabric(id);
  }
  // 원단 하나를 골라 두고 만들 것을 물어요. 골랐으면 true
  async function pickFabric(id, item) {
    var view = Q.productView(infoOf[id], storeOf[id]);
    var my = epoch;
    untouched = false;
    clearLog(); suggest([]);
    if (!(await call('/select', { sessionId: sessionId, productIds: [id] }))) {
      if (my === epoch && !locked) { var why = $('alert').textContent; greet(); showAlert(why); } // 고르지 못했으면 처음으로
      return false;
    }
    if (my !== epoch) return false;
    selectedCount = 1;
    kwon('fabric');
    fromFabric = { id: id, name: view.name };
    push(h('div', { class: 'card' }, h('h3', null, '고른 원단'),
      h('div', { class: 'row pick' }, thumbLink(id), h('div', { class: 'pick-body' }, h('strong', null, view.name), h('div', { class: 'sub' }, [view.priceText, storeOf[id]].filter(Boolean).join(' · '))))));
    if (item) { // 만들 것을 이미 골랐으면 다시 묻지 않고 크기 칸을 바로 보여 줘요
      hello(item + '에 쓸 원단으로 골라 뒀어요. 크기를 적어 주시면 필요한 양과 예상 금액을 알려 드려요.');
      kwon('form');
      formCard({ type: MAKE.filter(function (m) { return m[0] === item; })[0][3], item: item }, []);
      return true;
    }
    hello('이 원단으로 무엇을 만드세요? 만들 것과 크기를 말해 주시면 필요한 양과 예상 금액을 알려 드려요.');
    suggest(makes(id).map(function (m) { return m[2]; }).concat('필요한 양을 이미 알아요'));
    return true;
  }

  // ── 서버 호출 ─────────────────────────────────────────────

  function get(path) { return KJ.api(API + path); }

  // 한 번에 하나씩만 보내요. 실패하면 알림 칸에 문구를 띄우고 입력 칸을 다시 열어요.
  // handled(오류)가 true를 돌려주면 부른 쪽이 알아서 한다는 뜻이라 알림을 띄우지 않아요.
  async function call(path, body, handled) {
    if (busy) return null;
    var my = epoch;
    busy = true; setInputs(); showAlert('');
    var before = mood;
    kwon('busy');
    var wait = push(h('div', { class: 'msg bot sub q-wait' }, '맞는 원단과 양을 재고 있어요…'));
    try {
      var r = await KJ.api(API + path, body);
      if (my !== epoch) return null;
      if (REFRESH_LIST[path]) loadList();
      return r;
    } catch (e) {
      if (my === epoch && !(handled && handled(e))) onFail(e);
      return null;
    } finally {
      wait.remove();
      busy = false; setInputs();
      if (mood === 'busy') kwon(before); // 답에 맞는 말은 show() 가 이어서 해요
    }
  }

  // ── 가게 이름 ────────────────────────────────────────────
  // 추천 카드에 어느 가게 원단인지 보여 줘요. 가게와 상품은 누구나 읽을 수 있는 표라 브라우저가 바로 읽어요.
  var storeOf = {}; // 상품 번호 → 가게 이름
  var infoOf = {};  // 상품 번호 → 상품 한 줄 (추천 카드의 사진과 '상품 보기' 창에 써요)
  var PRODUCT_COLS = 'id,store_id,name,width_cm,sell_unit_ma,min_ma,price_per_ma,material,thickness,color,uses,pattern,touch,sheer,stretch,blend,wash,intro,tags,in_stock,thumb_path';
  async function loadStores() {
    if (!KJ || !KJ.sb) return;
    try {
      var got = await Promise.all([KJ.sb.from('stores').select('id,name'), KJ.sb.from('products').select(PRODUCT_COLS)]);
      var nameOf = {};
      (got[0].data || []).forEach(function (s) { nameOf[s.id] = s.name; });
      (got[1].data || []).forEach(function (p) { infoOf[p.id] = p; if (nameOf[p.store_id]) storeOf[p.id] = nameOf[p.store_id]; });
    } catch (e) { /* 가게 이름·사진 없이 보여 줘요 */ }
  }

  // ── 상품 사진과 '상품 보기' 창 ─────────────────────────────
  // 사진은 누구나 볼 수 있는 thumbs 저장소에 있어요. 주소를 못 만들면 null(사진 없이 보여 줘요).
  function thumbUrl(path) {
    try {
      if (!path || !KJ || !KJ.sb || !KJ.sb.storage) return null;
      var r = KJ.sb.storage.from('thumbs').getPublicUrl(path);
      return (r && r.data && r.data.publicUrl) || null;
    } catch (e) { return null; }
  }
  function photo(view, cls) {
    var url = thumbUrl(view.thumbPath);
    return url ? h('img', { class: cls, src: url, alt: view.name + ' 사진', loading: 'lazy' })
      : h('span', { class: cls + ' none', 'aria-hidden': 'true' }, '사진 없음');
  }
  var productBox = null;
  function openProduct(id) {
    var view = Q.productView(infoOf[id], storeOf[id]);
    if (!view) return;
    if (productBox) productBox.remove();
    var close = function () { if (productBox) { if (typeof productBox.close === 'function' && productBox.open) productBox.close(); productBox.remove(); productBox = null; } };
    productBox = h('dialog', { class: 'p-box', 'aria-label': view.name + ' 상품 정보', onclick: function (e) { if (e.target === productBox) close(); }, onclose: function () { if (productBox) { productBox.remove(); productBox = null; } } },
      photo(view, 'p-photo'),
      h('div', { class: 'p-body' },
        h('h3', null, view.name, view.soldOut && h('span', { class: 'chip note' }, '품절')),
        h('div', { class: 'price' }, view.priceText),
        view.intro && h('div', { class: 'sub' }, view.intro),
        h('dl', { class: 'p-facts' }, view.facts.map(function (f) { return [h('dt', null, f[0]), h('dd', null, f[1])]; })),
        h('div', { class: 'btns' }, h('button', { type: 'button', class: 'ghost', onclick: close }, '닫기'))));
    document.body.append(productBox);
    if (typeof productBox.showModal === 'function') productBox.showModal(); else productBox.setAttribute('open', '');
  }
  // 추천 줄 왼쪽의 사진. 누르면 상품 정보를 보여 줘요. 카드가 잠겨도(원단을 고른 뒤) 볼 수 있게 버튼이 아니라 링크로 둬요.
  function thumbLink(id) {
    var view = Q.productView(infoOf[id], storeOf[id]);
    if (!view) return null;
    return h('a', { href: '#', class: 'thumb', 'data-product': id, 'aria-label': view.name + ' 상품 정보 보기', title: '상품 정보 보기',
      onclick: function (e) { if (e && e.preventDefault) e.preventDefault(); openProduct(id); } }, photo(view, 'thumb-img'));
  }

  function show(result) {
    if (!result) return;
    var cards = result.cards || [];
    kwon(cards.length ? cards[cards.length - 1].type : 'talk');
    bot(result.text);
    cards.forEach(renderCard);
  }

  async function send(text) {
    text = String(text || '').trim();
    if (!text || busy || locked || !sessionId) return;
    var my = epoch;
    untouched = false;
    user(text); $('text').value = ''; suggest([]);
    var first = fromFabric; fromFabric = null;
    var r = await call('/chat', { sessionId: sessionId, text: first ? '이 원단으로 볼게요: ' + first.name + '. ' + text : text });
    if (my !== epoch) return;
    if (!r && first) fromFabric = first; // 보내지 못했으면 다음 말에 다시 붙여요
    show(r);
    if (!locked) focusText();
  }

  // 크기를 확인한다. 원단을 아직 안 골랐으면 값을 기억해 두고 원단을 고른 뒤에 견적을 낸다.
  async function confirmInputs(inputs) {
    if (selectedCount === 0) {
      pendingConfirm = inputs;
      kwon('recommend');
      bot('크기는 기억해 둘게요. ' + (recommended ? '추천 원단에서 마음에 드는 것을 고르면 바로 견적을 보여 드려요.' : '원단을 고르면 바로 견적을 보여 드려요. 만들 제품을 말해 주시면 원단을 추천해 드려요.'));
      return;
    }
    show(await call('/confirm', { sessionId: sessionId, inputs: inputs }));
  }

  // ── 카드 ──────────────────────────────────────────────────

  // picked: 대화를 다시 열 때 이미 골라 둔 원단 번호(추천 카드에 표시하고 잠가요)
  function renderCard(card, picked) {
    if (card.type === 'recommend') return recommendCard(card, picked);
    if (card.type === 'confirm') return confirmCard(card.inputs);
    if (card.type === 'form') return formCard(card.inputs, card.missing || []);
    if (card.type === 'unsupported') {
      return push(h('div', { class: 'card' }, h('h3', null, card.message),
        h('div', { class: 'sub' }, '지금 필요한 양을 계산할 수 있는 제품: ' + (card.supported || []).join(', '))));
    }
    if (card.type === 'quote') return quoteCard(card);
  }

  function recommendCard(card, picked) {
    recommended = true;
    var c = card.conditions || {};
    var chips = [c.item ? '만들 것: ' + c.item : c.use && '용도: ' + c.use, c.materials && c.materials.length && '소재: ' + c.materials.join(', '),
      c.thickness && c.thickness.length && '두께: ' + c.thickness.join(', '), c.colors && c.colors.length && '색: ' + c.colors.join(', ')].filter(Boolean);
    var checks = [];
    var btn = h('button', { type: 'button', disabled: '', onclick: act(async function () {
      var ids = checks.filter(function (x) { return x.checked; }).map(function (x) { return x.value; });
      var names = card.items.filter(function (i) { return ids.indexOf(i.productId) >= 0; }).map(function (i) { return i.name; });
      var my = epoch;
      lockCard(el);
      var sel = await call('/select', { sessionId: sessionId, productIds: ids });
      if (!sel) { if (my === epoch && !locked) unlockCard(el, sync); return; }
      selectedCount = ids.length;
      user(names.join(', ') + '(으)로 볼게요');
      // 이미 크기를 확인했으면 다시 묻지 않고 바로 견적을 낸다
      if (pendingConfirm) { var inputs = pendingConfirm; pendingConfirm = null; await confirmInputs(inputs); }
      else if (sel.hasConfirmedInputs) show(await call('/confirm', { sessionId: sessionId }));
      else show(await call('/chat', { sessionId: sessionId, text: '이 원단으로 볼게요: ' + names.join(', ') }));
    }) }, '이 원단으로 견적 보기');
    function sync() {
      var n = checks.filter(function (x) { return x.checked; }).length;
      btn.disabled = n < 1;
      checks.forEach(function (x) { if (!x.checked) x.disabled = n >= 3; });
    }
    var el = push(h('div', { class: 'card' },
      h('h3', null, '추천 원단'),
      h('div', { class: 'sub' }, 'AI가 고른 조건 (말로 바꿀 수 있어요)'),
      h('div', { class: 'chips' }, chips.map(function (x) { return h('span', { class: 'chip' }, x); })),
      card.notice && h('div', { class: 'warn' }, card.notice),
      (card.items || []).map(function (i) {
        var cb = h('input', { type: 'checkbox', value: i.productId, id: 'pick-' + (++seq), onchange: sync });
        checks.push(cb);
        var thumb = thumbLink(i.productId);
        return h('div', { class: thumb ? 'row pick' : 'row' }, thumb,
          h('div', { class: 'pick-body' },
            h('label', { for: cb.id }, cb, h('strong', null, i.name)),
            h('div', { class: 'chips' }, storeOf[i.productId] && h('span', { class: 'chip store' }, '가게: ' + storeOf[i.productId]), (i.matched || []).map(function (x) { return h('span', { class: 'chip' }, x); }),
              (i.differs || []).map(function (x) { return h('span', { class: 'chip diff' }, x); }),
              i.note && h('span', { class: 'chip note' }, i.note))));
      }),
      h('div', { class: 'fine' }, '최대 3개까지 고를 수 있어요. 금액은 크기를 확인한 뒤에 보여 드려요.'),
      h('div', { class: 'btns' }, btn)));
    // 다시 연 대화: 이미 고른 원단은 표시하고, 고른 직후처럼 카드를 잠가요(바꾸려면 말로 해요).
    var had = checks.filter(function (x, n) { return (picked || []).indexOf(card.items[n].productId) >= 0; });
    if (had.length) { had.forEach(function (x) { x.checked = true; }); selectedCount = had.length; lockCard(el); }
  }

  // 선택 요청이 실패했을 때 카드를 다시 쓸 수 있게 되돌려요.
  function unlockCard(card, sync) {
    card.querySelectorAll('input').forEach(function (e) { e.disabled = false; });
    sync();
  }

  function confirmCard(inputs) {
    var rows = [['만들 제품', inputs.item]].concat((SHOWN[inputs.type] || []).map(function (k) { return [LABEL[k], inputs[k]]; }));
    var el = push(h('div', { class: 'card' },
      h('h3', null, '이렇게 이해했어요'),
      h('div', { class: 'grid2' }, rows.map(function (r) { return [h('span', { class: 'sub' }, r[0]), h('span', { class: 'num' }, r[1])]; })),
      inputs.type === 'direct' && h('div', { class: 'fine' }, '직접 입력한 양이에요. 여유분은 포함되지 않았어요'),
      h('div', { class: 'btns' },
        h('button', { type: 'button', onclick: act(async function () { lockCard(el); user('맞아요'); await confirmInputs(inputs); }) }, '맞아요'),
        h('button', { type: 'button', class: 'ghost', onclick: act(function () {
          lockCard(el); user('고칠게요');
          formCard(inputs.type === 'direct' ? { type: 'direct', item: inputs.item, amount: inputs.needCm, unit: 'cm' } : inputs, []);
        }) }, '고칠게요'))));
  }

  function formCard(inputs, missing) {
    var fields = {};
    var err = h('div', { class: 'warn', role: 'alert' });
    var grid = h('div', { class: 'grid2' }, (REQUIRED[inputs.type] || []).map(function (k) {
      var id = 'f-' + (++seq);
      var options = k === 'pleat' ? ['보통', '풍성'] : k === 'unit' ? ['마', 'cm'] : null;
      var cls = missing.indexOf(k) >= 0 ? 'miss' : null;
      var field = options
        ? h('select', { id: id, class: cls }, options.map(function (v) { return h('option', { value: v, selected: inputs[k] === v ? '' : null }, v); }))
        : h('input', { id: id, type: 'number', min: k === 'amount' ? '0.1' : '1', step: k === 'amount' ? '0.1' : '1', value: inputs[k] != null ? inputs[k] : null, class: cls });
      fields[k] = field;
      return [h('label', { for: id }, LABEL[k]), field];
    }));
    var el = push(h('div', { class: 'card' },
      h('h3', null, '빠진 칸을 채워 주세요'),
      h('div', { class: 'sub' }, '만들 제품: ' + inputs.item),
      grid, err,
      h('div', { class: 'btns' }, h('button', { type: 'button', onclick: act(async function () {
        var values = {};
        for (var k in fields) {
          var isSelect = fields[k].tagName === 'SELECT';
          var v = isSelect ? fields[k].value : Number(fields[k].value);
          var okNumber = k === 'amount' ? v > 0 : Number.isInteger(v) && v >= 1;
          if (!isSelect && !okNumber) {
            err.textContent = LABEL[k] + '을(를) ' + (k === 'amount' ? '0보다 큰 숫자로' : '1 이상의 정수로') + ' 넣어 주세요.';
            fields[k].focus();
            return;
          }
          if (!isSelect && LIMIT[k] && v > LIMIT[k][0]) {
            err.textContent = LABEL[k] + ' 칸에는 ' + LIMIT[k][0].toLocaleString('ko-KR') + LIMIT[k][1] + '까지 넣을 수 있어요.';
            fields[k].focus();
            return;
          }
          values[k] = v;
        }
        if (inputs.type === 'direct' && Math.ceil(values.amount * (values.unit === '마' ? 90 : 1)) > MAX_NEED_CM) {
          err.textContent = '필요한 양은 ' + (values.unit === '마' ? '111마' : '10,000cm') + '까지 넣을 수 있어요.';
          fields.amount.focus();
          return;
        }
        var out = inputs.type === 'direct'
          ? { type: 'direct', item: inputs.item, needCm: Math.ceil(values.amount * (values.unit === '마' ? 90 : 1)) }
          : Object.assign({ type: inputs.type, item: inputs.item }, values);
        lockCard(el); user('칸을 채웠어요');
        await confirmInputs(out);
      }) }, '이대로 확인'))));
  }

  function quoteCard(card) {
    var v = card.view;
    // 크기나 원단을 바꿔 새 견적이 나왔으면 앞의 견적으로는 요청하지 못하게 잠가요(숫자가 달라서 헷갈려요).
    quoteCards.forEach(function (c) {
      lockCard(c);
      if (c.className.indexOf('old') < 0) { c.className += ' old'; c.append(h('div', { class: 'fine' }, '아래에 새 견적이 있어요.')); }
    });
    var el = push(h('div', { class: 'card quote' },
      h('h3', null, '예상 견적'),
      v.amountRange && h('div', { class: 'price num' }, '약 ' + won(v.amountRange.min) + ' ~ ' + won(v.amountRange.max)),
      v.amountRange && h('div', { class: 'fine' }, '가게가 다른 원단이라 금액은 범위로 보여 드려요. 원단을 누르면 그 원단의 금액이 보여요.'),
      v.rows.map(function (r) { return quoteRow(r, (card.steps || {})[r.productId] || [], card.source); }),
      (card.skipped || []).map(function (s) { return h('div', { class: 'row' }, h('div', { class: 'top' }, h('span', null, s.name)), h('div', { class: 'warn' }, s.message)); }),
      h('div', { class: 'fine' }, '사장님 확인 전 예상 금액이에요. 1마 = 90cm 기준.')));
    quoteCards = [el];
    return el;
  }

  function quoteRow(r, steps, source) {
    var actions = h('div', { class: 'btns' });
    var back = r.belowMin ? h('button', { type: 'button', class: 'ghost', onclick: act(async function () {
      var res = await call('/back', { sessionId: sessionId, productId: r.productId, reason: 'below_min' });
      if (!res) return;
      user('원단 추천으로 돌아갈게요');
      selectedCount = 0;
      kwon('recommend');
      bot('같은 조건으로 다시 보여 드려요. 크기는 기억하고 있어요.');
      (res.cards || []).forEach(renderCard);
    }) }, '원단 추천으로 돌아가기') : null;
    function fill(row) {
      var ask = h('button', { type: 'button', onclick: act(async function () {
        var changed = false;
        var q = await call('/quotes', { sessionId: sessionId, productId: row.productId, buyMa: row.buyMa, amount: row.amount },
          function (e) { changed = !!e && e.status === 409 && e.message === QUOTE_CHANGED; return changed; });
        if (changed) { bot(QUOTE_CHANGED); show(await call('/confirm', { sessionId: sessionId })); return; }
        if (!q) return;
        ask.disabled = true;
        user(row.name + ' ' + row.buyMa + '마로 견적을 요청할게요');
        lockConversation(READ_ONLY);
        showQuote(q);
      }) }, '견적 요청');
      actions.replaceChildren.apply(actions, [h('span', { class: 'price num' }, won(row.amount)), ask, back].filter(Boolean));
    }
    if (r.amount !== undefined) fill(r);
    else {
      actions.replaceChildren.apply(actions, [h('button', { type: 'button', class: 'ghost', onclick: act(async function () {
        var d = await call('/quote-detail', { sessionId: sessionId, productId: r.productId });
        if (d && d.view && d.view.rows && d.view.rows[0]) fill(d.view.rows[0]);
      }) }, '이 원단 금액 보기'), back].filter(Boolean));
    }
    return h('div', { class: 'row' },
      h('div', { class: 'top' }, h('span', null, r.name), h('span', { class: 'num' }, '필요한 양 ' + r.needMa + '마 → 사야 하는 양 ' + r.buyMa + '마')),
      r.direct && h('div', { class: 'fine' }, '직접 입력한 양이에요. 여유분은 포함되지 않았어요'),
      r.belowMin && h('div', { class: 'warn' }, '최소 ' + r.minMa + '마부터 살 수 있어요. ' + r.buyMa + '마를 사면 약 ' + r.leftoverMa + '마가 남아요.'),
      h('details', null, h('summary', null, '계산 과정 보기'), h('ol', null, steps.map(function (s) { return h('li', null, s); })), h('div', null, '출처: ' + source)),
      actions);
  }

  // ── 결제 (토스페이먼츠 SDK v2, 시험 열쇠만) ────────────────────

  // 결제창 열기는 첫 화면이 해요 (js/kj-dock.js 의 pay → js/kj-pay.js). 좁은 창 안에 띄우지 않으려고요.

  function readOrder(quote) {
    return KJ.api(SHOP + '/orders').then(function (list) { return Q.orderForQuote(list, quote); });
  }

  // ── 견적 진행 (실시간, 끊기면 10초마다 한 번 다시 묻기) ──────

  function stopWatch() { if (watcher) { watcher.stop(); watcher = null; } }

  function showQuote(first) {
    stopWatch();
    var my = epoch;
    var el = push(h('div', { class: 'card' }));
    var explained = null;
    var lastJson = '';
    var latest = first;
    var order;                // undefined: 아직 못 읽음, null: 없음, 아니면 이 견적의 주문
    var loadingOrder = false;

    var decide = act(async function (decision) {
      var q = await call('/quotes/' + first.id + '/customer', { decision: decision });
      if (q && my === epoch) draw(q);
    });

    // 결제하기: 주문을 다시 읽어 결제 전인지 확인하고, 주문 금액 그대로 토스 결제창을 열어요.
    async function startPay(q, btn) {
      if (paying) return;
      var chk = Q.tossKeyCheck((window.KJ_CONFIG || {}).tossClientKey);
      if (!chk.ok) { showAlert(chk.message); return; }
      paying = true;
      if (btn) btn.disabled = true;
      showAlert('');
      try {
        var fresh = await readOrder(q);
        if (my !== epoch) return;
        if (!fresh || fresh.status !== 'pending_payment') {
          showAlert('이미 결제됐거나 취소된 주문이에요');
          order = undefined; lastJson = '';
          await poll();
          return;
        }
        order = fresh;
        await DOCK.pay({
          key: chk.key, customerKey: me.id,
          amount: fresh.totalAmount, orderId: fresh.id, orderName: Q.orderNameOf(q.productName),
        });
      } catch (e) {
        showAlert(msgOf(e));
      } finally {
        paying = false;
        if (btn) btn.disabled = false;
      }
    }

    // 결제 전 주문 취소: 물어본 뒤에 보내요. 끝나면 견적을 다시 읽어 화면을 맞춰요.
    async function cancelOrder(ord, btn) {
      if (!window.confirm('주문을 취소할까요?')) return;
      if (btn) btn.disabled = true;
      showAlert('');
      try {
        await KJ.api(SHOP + '/orders/' + encodeURIComponent(ord.id) + '/cancel', {});
      } catch (e) {
        showAlert(msgOf(e));
      } finally {
        if (btn) btn.disabled = false;
      }
      order = undefined; lastJson = '';
      await poll();
    }

    function draw(q) {
      if (my !== epoch) return;
      latest = q;
      var json = JSON.stringify([q, order === undefined ? 0 : order]);
      if (json === lastJson) return;
      lastJson = json;
      kwon(q.status);
      var v = Q.statusView(q);
      var stage = STAGE[q.status];
      var stopped = stage === undefined;
      var kids = [
        h('h3', null, '견적 ' + q.id + ' · ' + q.productName, h('span', { class: 'pill' + (q.status === 'ready' ? ' good' : stopped ? ' bad' : '') }, v.label)),
        h('div', { class: 'steps' }, STEPS.map(function (s, i) { return h('span', { class: !stopped && i <= stage ? 'done' : null }, s); }),
          stopped && h('span', { class: 'stop' }, v.label)),
        h('div', null, v.message),
      ];
      var m = q.merchant || {};
      var fin = q.final;
      if (q.status === 'requested') {
        kids.push(h('div', { class: 'sub' }, '요청 시각 ' + new Date(q.requestedAt).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })));
      }
      if (q.status === 'countered') {
        var text = h('div', null, explained || '내용을 확인하고 있어요…');
        // 바뀐 숫자는 AI 글과 따로 항상 보여 줘요. 얼마인지 모르고 수락하지 않게요.
        var ma = m.buyMa != null ? m.buyMa : q.buyMa, per = m.pricePerMa != null ? m.pricePerMa : q.pricePerMa;
        kids.push(h('div', { class: 'grid2', 'data-role': 'counter' },
          h('span', { class: 'sub' }, '양'), h('span', { class: 'num' }, ma === q.buyMa ? ma + '마' : q.buyMa + '마 → ' + ma + '마'),
          h('span', { class: 'sub' }, '1마 값'), h('span', { class: 'num' }, per === q.pricePerMa ? won(per) : won(q.pricePerMa) + ' → ' + won(per)),
          h('span', { class: 'sub' }, '금액'), h('span', { class: 'price num' }, won(q.amount) + (q.counterAmount != null ? ' → ' + won(q.counterAmount) : ''))));
        kids.push(text, h('div', { class: 'sub' }, '사유: ' + (m.reason || '') + (m.memo ? ' · ' + m.memo : '') + ' · 준비 예상: ' + (m.readyIn || '')));
        if (!explained) {
          get('/quotes/' + q.id + '/explain').then(function (x) { explained = x.text; text.textContent = x.text; })
            .catch(function () { text.textContent = '사장님이 다시 제안하셨어요.'; });
        }
      }
      if (fin && (q.status === 'awaiting_payment' || q.status === 'preparing' || q.status === 'ready')) {
        kids.push(h('div', null, fin.buyMa + '마 · ', h('span', { class: 'price num' }, won(fin.amount)), ' · 준비 예상: ' + fin.readyIn));
      }
      var plan = Q.payPlan(q, order);
      if (v.canPay && order === undefined && !loadingOrder) {
        loadingOrder = true;
        readOrder(q).then(function (o) { order = o; }, function () { order = null; }).then(function () {
          loadingOrder = false;
          if (my === epoch) { lastJson = ''; draw(latest); }
        });
      }
      if (plan.canPay) {
        var payBtn = h('button', { type: 'button', 'data-action': 'pay', onclick: act(function () { return startPay(q, payBtn); }) }, '결제하기');
        var cancelBtn = plan.canCancelOrder
          ? h('button', { type: 'button', class: 'ghost', 'data-action': 'cancel-order', onclick: act(function () { return cancelOrder(order, cancelBtn); }) }, '주문 취소')
          : null;
        kids.push(h('div', { class: 'btns' }, payBtn, cancelBtn));
      }
      if (plan.note) kids.push(h('div', { class: Q.refundNote(q) ? null : 'sub', 'data-role': 'pay-note' }, plan.note));
      if (q.status === 'rejected' && !Q.refundNote(q)) kids.push(h('div', null, '사유: ' + (m.reason || '')));
      if (v.canDecide) {
        var b = [];
        if (q.status === 'countered') b.push(h('button', { type: 'button', onclick: function () { decide('accept'); } }, '수락'));
        b.push(h('button', { type: 'button', class: 'ghost', onclick: function () { decide('cancel'); } }, q.status === 'requested' ? '요청 취소' : '취소'));
        kids.push(h('div', { class: 'btns' }, b));
      }
      if (q.status === 'rejected') {
        kids.push(h('div', { class: 'btns' }, h('button', { type: 'button', class: 'ghost', onclick: act(function () { newConversation(); }) }, '새 대화로 다시 찾아보기')));
      }
      el.className = 'card' + (v.locked ? ' closed' : '');
      el.replaceChildren.apply(el, kids);
      $('log').scrollTop = $('log').scrollHeight;
      if (v.locked) stopWatch();
    }

    draw(first);
    if (Q.statusView(first).locked) return;
    var filter = Q.filterSafe(first.id) ? 'id=eq.' + first.id : null;
    var poll = function () { return get('/quotes/' + first.id).then(draw); };
    watcher = filter ? Q.watchTable('quote_requests', filter, poll) : Q.startWatch({ subscribe: null, poll: poll });
  }

  // ── 대화 목록 ─────────────────────────────────────────────

  function renderList() {
    var ul = $('sessionList');
    if (!sessionsCache.length) {
      ul.replaceChildren(h('li', { class: 'empty' }, '아직 지난 대화가 없어요'));
      return;
    }
    ul.replaceChildren.apply(ul, sessionsCache.map(function (s) {
      var current = s.id === sessionId;
      return h('li', null, h('button', {
        type: 'button', 'aria-current': current ? 'true' : null,
        onclick: act(function () { return openFromList(s.id); }),
      }, s.title || '새 대화', s.quoteRequestId ? h('span', { class: 'tag' }, '견적을 요청했어요') : null));
    }));
  }

  async function loadList() {
    try {
      var list = await get('/sessions');
      sessionsCache = Array.isArray(list) ? list : [];
      renderList();
    } catch (e) {
      showAlert(msgOf(e));
    }
  }

  function openFromList(id) {
    $('sessionsBox').removeAttribute('open'); // 좁은 창에서는 목록이 대화를 덮어서, 고르면 접어요
    if (busy || id === sessionId) return;
    setUrl(id);
    return openSession(id);
  }

  // 지금 대화를 주소에 적고 창도 기억하게 해서, 다른 화면에 다녀와도 이어져요.
  function setUrl(id) {
    history.replaceState(null, '', location.pathname + '?dock=1&s=' + id);
    DOCK.remember(id);
  }

  // 견적 창을 휴대폰에서 열자마자 자판이 올라와 권의 말을 가리지 않게, 손가락으로 쓰는 화면에서는 손님이 누를 때만
  function focusText() {
    if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) return;
    if ($('text').focus) $('text').focus();
  }

  // ── 대화 열기 ─────────────────────────────────────────────

  function resetState() {
    busy = false; untouched = false; selectedCount = 0; pendingConfirm = null; recommended = false; fromFabric = null; quoteCards = [];
    stopWatch();
    unlockConversation();
    suggest([]);
  }

  function newConversation() {
    epoch++;
    resetState();
    sessionId = crypto.randomUUID();
    setUrl(sessionId);
    clearLog();
    greet();
    renderList();
    focusText();
  }

  async function openSession(id) {
    var my = ++epoch;
    resetState();
    sessionId = id;
    clearLog();
    showAlert('');
    renderList();
    var s;
    try {
      s = await get('/sessions/' + id);
    } catch (e) {
      if (my !== epoch) return;
      newConversation();
      // 아직 한마디도 안 한 대화도 이어 열어요. 서버에 없는 것이 당연하니 조용히 새로 시작해요
      if (!(e && e.status === 404)) showAlert(msgOf(e));
      return;
    }
    if (my !== epoch) return;
    (s.messages || []).forEach(function (m) {
      if (!m.text) return;
      if (m.role === 'user') {
        if (m.text.indexOf(CONFIRM_MARK) === 0) return;
        user(m.text);
      } else bot(m.text);
    });
    // 대화 기록에는 글만 있어서, 추천·견적 카드는 서버가 지금 상태로 다시 만들어 준 것을 그려요.
    if (!Q.isLocked(s)) {
      var cards = s.cards || [];
      if ((s.messages || []).length) kwon(cards.length ? cards[cards.length - 1].type : 'talk');
      cards.forEach(function (c) { renderCard(c, s.selectedProductIds); });
    }
    if (Q.isLocked(s)) {
      lockConversation(READ_ONLY);
      try {
        var q = await get('/quotes/' + s.quoteRequestId);
        if (my !== epoch) return;
        showQuote(q);
      } catch (e) {
        if (my === epoch) showAlert(msgOf(e));
      }
    } else if (!(s.messages || []).length) {
      greet();
    }
  }

  // ── 시작 ──────────────────────────────────────────────────

  // 견적 창 안에서는 창이 통째로 로그인 화면으로 바뀌지 않게, 로그인 단추를 보여 주고 전체 화면에서 로그인해요.
  function loginInDock() {
    KJ.requireLogin = async function (force) {
      var u = force ? null : await KJ.user();
      if (u && u.role !== 'admin' && u.role !== 'merchant') return u;
      epoch++;
      stopWatch();
      locked = true; setInputs();
      clearLog(); suggest([]); showAlert('');
      $('sessionsBox').hidden = true;
      $('send').hidden = true;
      kwon(!u ? 'login' : u.role === 'merchant' ? 'merchant' : 'admin');
      push(h('ol', { class: 'how' }, [['만들 것을 말하면', '맞는 원단을 골라 드려요'], ['크기를 알려 주면', '사야 할 양과 예상 금액을 알려 드려요'], ['마음에 들면', '사장님께 견적을 보내 드려요']].map(function (x) { return h('li', null, h('strong', null, x[0]), x[1]); })));
      if (!u) {
        push(h('div', { class: 'btns gate' },
          h('button', { type: 'button', onclick: function () { DOCK.login(); } }, '로그인하고 물어보기'),
          h('button', { type: 'button', class: 'ghost', onclick: function () { DOCK.login(true); } }, '회원가입')));
      }
      return null;
    };
  }

  function wire() {
    if (KJ && KJ.ready) loginInDock();
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) DOCK.close(); });
    $('againBtn').addEventListener('click', act(function () { if (busy) return; showAlert(''); newConversation(); }));
    $('send').addEventListener('submit', function (e) { e.preventDefault(); act(function () { return send($('text').value); })(); });
    $('newBtn').addEventListener('click', act(function () { if (busy) return; showAlert(''); newConversation(); $('sessionsBox').removeAttribute('open'); }));
  }

  async function init() {
    wire();
    if (!KJ || !KJ.ready) {
      if (KJ) KJ.showSetupNotice($('setup'));
      $('text').disabled = true; $('sendBtn').disabled = true; $('newBtn').disabled = true;
      return;
    }
    me = await KJ.requireLogin();
    if (!me) return; // 로그인 단추를 보여 주고 기다려요
    await loadStores();
    var fromUrl = Q.sessionIdFromUrl(location.search);
    loadList();
    var fabric = fabricFromUrl();
    if (fromUrl) await openSession(fromUrl); else if (fabric) await startWithFabric(fabric); else newConversation();
  }

  init().catch(function (e) { showAlert(msgOf(e)); });
})();
