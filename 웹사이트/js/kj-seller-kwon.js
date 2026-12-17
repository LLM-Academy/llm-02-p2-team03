/* 큰장이음 — 상인 페이지의 디자이너 권 (2026-12-15 사용자: 상인 페이지를 디자이너 권을 넣어서 디자인).
 *   - 화면 맨 위 데님 띠(#kw)에 권이 서서, 지금 열린 칸에서 사장님이 할 일을 실제 숫자로 말해 준다.
 *   - 광고 이야기(권하기·남은 날·승인·비상)는 옆 쪽지(#kw-ad)에 나온다. 글과 단추는 js/kj-seller.js 가 만든다.
 *     광고가 1주일 안에 끝나면(비상) 광고 이야기가 권의 큰 말풍선 자리로 온다.
 *   - 넓은 화면에서는 띠의 주머니 네 개에 새 요청·준비할 주문·결제 대기·하루 넘은 건수를 보여 준다.
 *   - 등록·답하기·준비 완료·고치기처럼 한 가지를 끝내면 12초 동안 두 팔을 들고 무엇이 끝났는지 말한 다음, 다음 할 일을 말한다
 *     (cheer, 2026-12-16 사용자: 완료되면 권도 말도 바뀌어야 함). 끝난 것을 확인한 뒤에만 부른다.
 *   - '견적·주문' 메뉴 옆에 답하거나 준비할 건수를 붙인다 (상인으로 로그인했을 때만).
 * 화면의 사실은 window.kjFacts 에 모인다: tab, role, reg, mine, shop 은 seller/index.html 이, jobs 는 이 파일과 kj-dashboard.js 가 적는다.
 * 브라우저에서는 window.KJKwon, 시험(node)에서는 module.exports.
 */
(function (root) {
  'use strict';

  var FACES = {
    basic: { src: '/images/kwon/kwon.webp', alt: '디자이너 권' },
    alert: { src: '/images/kwon/kwon-alert.webp', alt: '깜짝 놀라 뛰어오는 디자이너 권' },
    thanks: { src: '/images/kwon/kwon-thanks.webp', alt: '두 팔을 들고 기뻐하는 디자이너 권' },
    run: { src: '/images/kwon/kwon-run.webp', alt: '열심히 뛰어가는 디자이너 권' }, // 저장·등록하는 동안
    // 2026-12-16 사용자가 보낸 그림 두 장
    work: { src: '/images/kwon/kwon-work.webp', alt: '작업대에서 줄자로 원단을 재는 디자이너 권' }, // 영상을 보고 분석하는 동안
    check: { src: '/images/kwon/kwon-stand.webp', alt: '원단 견본을 들고 서 있는 디자이너 권' }, // 사장님이 내용을 확인할 차례
    sorry: { src: '/images/kwon/kwon-sorry.webp', alt: '걱정스러운 얼굴로 원단 견본을 쥔 디자이너 권' } // 빈칸이 남았거나 보여 줄 것이 없을 때 (급한 일은 alert)
  };
  var TABS = { dash: '대시보드', reg: '상품 등록', mine: '내 상품', quote: '견적·주문', talk: '손님 문의', shop: '가게 정보' };
  var LOGIN = { label: '로그인하기', href: '/login/?next=%2Fseller%2F' };
  var t = function (mood, title, text, links) { return { mood: mood, title: title, text: text, links: links || [] }; };
  var go = function (label, tab) { return { label: label, go: tab }; };

  // 답할 요청과 준비할 주문을 한 문장으로
  function todoText(j) {
    var a = j.new ? '새 요청 ' + j.new + '건에 답' : '', b = j.prep ? '주문 ' + j.prep + '건을 준비' : '';
    return a && b ? a + '하고, ' + b + '해 주세요.' : (a || b) + '해 주세요.';
  }

  function sayDash(f) {
    var j = f.jobs;
    if (!j) return t('basic', '안녕하세요, 사장님!', '오늘 들어온 요청과 주문을 세고 있어요.');
    var links = j.live ? [go('견적·주문 열기', 'quote')] : [];
    if (j.late) return t('alert', '하루 넘게 기다린 건이 ' + j.late + '건 있어요!', '이것부터 먼저 봐 주세요. ' + todoText(j), links);
    if (j.new + j.prep) return t('basic', '사장님, 오늘 할 일이 ' + (j.new + j.prep) + '건 있어요.', todoText(j), links);
    return t('thanks', '지금은 밀린 일이 없어요!', j.pay ? '손님 결제를 기다리는 건이 ' + j.pay + '건 있어요. 결제가 되면 준비할 주문으로 알려 드릴게요.' : '새 견적 요청이 오면 제가 여기서 알려 드릴게요.', [go('새 원단 등록하기', 'reg')]);
  }

  function sayQuote(f) {
    if (f.role !== 'live') return t('basic', '손님 요청은 이렇게 들어와요.', '지금 보이는 건 예시예요. 상인 계정으로 로그인하면 우리 가게 요청이 보여요.', f.role === 'login' ? [LOGIN] : []);
    var j = f.jobs;
    if (!j) return t('basic', '손님 요청을 가져오고 있어요.', '잠시만 기다려 주세요.');
    if (j.new) return t(j.late ? 'alert' : 'basic', '답을 기다리는 요청이 ' + j.new + '건 있어요.', '[수락], [다시 제안], [불가] 중에서 골라 주세요.' + (j.prep ? ' 준비할 주문도 ' + j.prep + '건 있어요.' : ''));
    if (j.prep) return t(j.late ? 'alert' : 'basic', '준비할 주문이 ' + j.prep + '건 있어요.', '원단을 다 챙기셨으면 준비가 끝났다고 눌러 주세요.');
    return t('thanks', '모두 답하셨어요!', j.pay ? '이제 손님 결제를 기다리면 돼요. 기다리는 건이 ' + j.pay + '건 있어요.' : '새 요청이 오면 메뉴 옆에 숫자로 알려 드릴게요.');
  }

  function sayTalk(f) {
    if (f.role !== 'live') return t('basic', '손님이 글로 물어보는 곳이에요.', '상인 계정으로 로그인하면 우리 가게에 온 문의가 보여요.', f.role === 'login' ? [LOGIN] : []);
    if (!f.talk) return t('basic', '손님 문의를 가져오고 있어요.', '잠시만 기다려 주세요.');
    if (f.talk.n) return t('basic', '답을 기다리는 손님이 ' + f.talk.n + '명 있어요.', '손님 이름을 누르면 글을 읽고 답할 수 있어요.');
    if (!f.talk.all) return t('basic', '아직 온 문의가 없어요.', '손님이 물어보거나 견본을 신청하면 메뉴 옆에 숫자로 알려 드릴게요.');
    return t('thanks', '문의에 모두 답하셨어요!', '새 글이 오면 메뉴 옆에 숫자로 알려 드릴게요.');
  }

  /** 여러 원단을 한 번에 올렸을 때. b = { total, busy, ready, ok(빈칸 없이 준비됨), err, done, saving } */
  function sayBatch(b) {
    if (b.saving) return t('run', '원단을 하나씩 등록하고 있어요!', '다 끝날 때까지 이 화면을 닫지 말아 주세요.');
    if (b.busy) return t('work', '영상 ' + b.total + '개를 차례로 보고 있어요!', (b.ready ? b.ready + '개는 준비됐고, ' : '') + b.busy + '개 남았어요. 준비된 것부터 먼저 보셔도 돼요.');
    if (b.err) return t('alert', '원단 ' + b.err + '개를 분석하지 못했어요.', '그 원단의 [다시 시도]를 눌러 주세요.' + (b.ready ? ' 나머지 ' + b.ready + '개는 준비됐어요.' : ''));
    if (b.fail) return t('alert', '원단 ' + b.fail + '개를 등록하지 못했어요!', '적으신 내용은 그대로 있어요. 잠시 뒤 [한 번에 등록]을 다시 눌러 주세요.');
    var miss = b.ready - b.ok;
    if (miss) return t('check', '원단 ' + miss + '개에 빈칸이 있어요.', '빈칸을 채워 주세요.' + (b.ok ? ' 나머지 ' + b.ok + '개는 바로 등록할 수 있어요.' : ''));
    if (b.ok) return t('thanks', '원단 ' + b.ok + '개가 모두 준비됐어요!', '맞는지 보고 맨 아래 [준비된 ' + b.ok + '개 한 번에 등록]을 눌러 주세요.');
    return t('thanks', '원단 ' + b.done + '개를 등록했어요!', '내 상품에서 언제든 볼 수 있어요.', [go('내 상품 보기', 'mine')]);
  }

  function sayReg(f) {
    var r = f.reg || { step: 0, miss: [] };
    if (!r.step && r.batch) return sayBatch(r.batch);
    if (r.step === 1) {
      if (r.err) return t('alert', '분석하다가 멈췄어요.', '아래 빨간 글을 보고 다시 해 주세요.');
      if (r.ex) return t('run', '예시 원단을 꺼내 오고 있어요!', '금방 보여 드릴게요.');
      return t('work', r.voiceOnly ? '말씀하신 걸 정리하고 있어요!' : '영상을 열심히 보고 있어요!', r.voiceOnly ? '보통 5~15초 걸려요.' : '색, 무늬, 두께를 읽는 중이에요. 보통 20~40초 걸려요.');
    }
    if (r.step === 2) {
      if (r.saving) return t('run', '새 원단을 저장하고 있어요!', '저장이 끝날 때까지 이 화면을 닫지 말아 주세요.');
      if (r.err) return t('alert', '저장하지 못했어요!', '적으신 내용은 그대로 있어요. 잠시 뒤 [이대로 등록하기]를 다시 눌러 주세요.');
      if (r.miss.length) return t('check', '제가 채워 봤어요. ' + r.miss.length + '칸만 더 알려 주세요.', '남은 칸: ' + r.miss.join(', ') + '. 제가 채운 칸도 맞는지 봐 주세요.');
      return t('thanks', '다 채웠어요! 맞는지 봐 주세요.', '틀린 줄은 누르면 고칠 수 있어요. 맞으면 [이대로 등록하기]를 눌러 주세요.');
    }
    if (r.step === 3) return t('thanks', '새 원단을 등록했어요!', r.saved ? '내 상품에서 언제든 볼 수 있어요.' : '지금은 예시라서 새로고침하면 사라져요.');
    if (r.file) return t('thanks', '영상 잘 받았어요!', '아래 분석 단추를 눌러 주세요. 영상에서 말씀하신 대로 칸을 채울게요.');
    return t('basic', '찍고 말씀만 하세요. 칸은 제가 채울게요.', '15초 영상을 찍으면서 말로 설명해 주세요. 마지막에 맞는지만 봐 주세요.');
  }

  function sayMine(f) {
    var m = f.mine;
    if (!m || m.load === 'loading') return t('basic', '우리 가게 원단을 꺼내 오고 있어요.', '잠시만 기다려 주세요.');
    if (m.load === 'error') return t('sorry', '원단을 불러오지 못했어요.', '이 화면을 새로고침해 주세요.');
    var add = [go('+ 새 원단 등록', 'reg')];
    if (!m.all) return t('basic', '첫 원단을 등록해 볼까요?', '영상 하나면 돼요. 나머지 칸은 제가 채울게요.', add);
    if (m.out) return t('basic', '품절인 원단이 ' + m.out + '개 있어요.', '다시 들어왔으면 [다시 판매]를 눌러 주세요.', add);
    if (!m.sale) return t('sorry', '지금 손님에게 보이는 원단이 없어요.', '숨긴 원단은 [다시 보이기]를 누르면 다시 나와요.', add);
    return t('basic', '원단 ' + m.sale + '개를 팔고 있어요.', '다 나간 원단은 [품절 처리]를 눌러 주세요. 손님이 헛걸음하지 않아요.', add);
  }

  function sayShop(f) {
    var miss = (f.shop || { miss: [] }).miss;
    if (miss.length) return t('sorry', '가게 정보 ' + miss.length + '칸이 비어 있어요.', '마이크를 누르고 가게를 소개해 주세요. 제가 칸을 채울게요. 모르는 칸은 비워 두고 저장해도 돼요.');
    return t('thanks', '가게 정보를 다 채웠어요!', '맞는지 보고 맨 아래 저장 단추를 눌러 주세요.');
  }

  var SAY = { dash: sayDash, reg: sayReg, mine: sayMine, quote: sayQuote, talk: sayTalk, shop: sayShop };
  /** 화면의 사실 → 권의 말 { mood, title, text, links: [{ label, go | href }] } */
  function say(f) {
    if (f.done && f.done.tab === f.tab) return { mood: 'thanks', done: true, title: f.done.title, text: f.done.text, links: f.done.links || [] };
    return (SAY[f.tab] || sayReg)(f);
  }
  /** 견적·주문에서 단추를 누르기 전과 뒤의 건수로 정말 끝났는지 보고, 무엇이 끝났는지 → [제목, 글] | null */
  var ENDED = {
    '수락 확정': ['new', '견적을 수락했어요!', '손님이 결제하면 준비할 주문으로 알려 드릴게요.'],
    '다시 제안 보내기': ['new', '다시 제안을 보냈어요!', '손님이 답하면 여기서 바로 알려 드릴게요.'],
    '불가 확정': ['new', '손님께 어렵다고 알려 드렸어요.', '고른 이유도 함께 보냈어요.'],
    '준비 완료': ['prep', '준비 완료를 알렸어요!', '손님 화면에도 준비가 끝났다고 나와요.'],
    '품절로 취소': ['prep', '품절로 취소했어요.', '손님께 자동으로 환불돼요.'],
  };
  function ended(label, was, now) {
    var e = ENDED[String(label || '').trim()];
    if (!e || !was || !now || !(now[e[0]] < was[e[0]])) return null;
    var left = now.new + now.prep;
    return [e[1], e[2] + (left ? ' 남은 할 일은 ' + left + '건이에요.' : ' 이제 밀린 일이 없어요!')];
  }

  /** 권의 얼굴: 광고 비상이 먼저, 그다음 지금 하는 일, 그다음 광고 고마워요 */
  function mood(saying, ad) {
    if (saying.done) return 'thanks'; // 방금 끝낸 일은 광고 비상보다 먼저 (12초)
    if (ad === 'alert') return 'alert';
    if (ad === 'thanks' && saying.mood === 'basic') return 'thanks';
    return saying.mood;
  }
  /** 광고 쪽지를 잠시 접어 두는 때: 원단을 분석하거나 확인하는 동안 (비상은 접지 않는다) */
  function adRest(f, ad) { return ad !== 'alert' && f.tab === 'reg' && !!f.reg && (f.reg.step === 1 || f.reg.step === 2); }
  /** 띠 주머니의 숫자. 로그인 전의 예시 숫자는 대시보드 칸에서만 (아래 예시 카드와 같은 숫자) */
  function pockets(f) {
    var j = f.jobs || (f.role === 'live' ? { new: '–', prep: '–', pay: '–', late: '–', live: true } : null); // 세는 동안은 줄표
    if (!j || !(j.live || f.tab === 'dash')) return [];
    return [['새 요청', j.new, 1], ['준비할 주문', j.prep, 1], ['결제 대기', j.pay, 0], ['하루 넘음', j.late, 1]].map(function (x) { return { label: x[0], n: x[1], hot: !!(x[1] > 0 && x[2]) }; });
  }
  /** 메뉴 옆 숫자: 상인이 답하거나 준비할 건수 */
  function badge(f) { return f.role === 'live' && f.jobs && f.jobs.live ? f.jobs.new + f.jobs.prep : 0; }

  /** 분석하는 동안 권이 뛰어가는 길 (2026-12-17 사용자: 진행 순서를 권이 뛰어가도록).
   *  marks: 줄마다 '' | 'run' | 'done'. 돌려주는 값은 갈 곳 x(0~1)와 걸리는 시간 ms.
   *  AI 를 기다리는 줄이 오래 걸려서 길의 대부분을 주고, 끝났다는 소식 전에는 그 줄의 끝까지 가지 않는다 */
  function runTo(marks) {
    var n = marks.length, i = n - 1;
    while (i >= 0 && !marks[i]) i--;
    if (i < 0) return { x: 0, ms: 0 };
    var ends = n === 4 ? [.14, .8, .92, 1] : n === 2 ? [.16, 1] : marks.map(function (m, k) { return (k + 1) / n; });
    if (marks[i] === 'done') return { x: ends[i], ms: 350 };
    var from = i ? ends[i - 1] : 0, long = i === 1;
    return { x: from + (ends[i] - from) * .92, ms: long ? (n === 2 ? 14000 : 32000) : 450 };
  }

  var KJKwon = { FACES: FACES, runTo: runTo, TABS: TABS, say: say, mood: mood, adRest: adRest, badge: badge, pockets: pockets, ended: ended };
  if (typeof module !== 'undefined' && module.exports) { module.exports = KJKwon; return; }
  root.KJKwon = KJKwon;

  // ── 화면 ─────────────────────────────────────────────────
  var document = root.document, facts = root.kjFacts = root.kjFacts || {}, ad = null, shown = '';
  var $ = function (id) { return document.getElementById(id); };
  var calm = function () { return root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches; };

  KJKwon.draw = function () {
    var band = $('kw');
    if (!band) return;
    if (!facts.tab) facts.tab = 'reg';
    if (facts.done && facts.done.tab !== facts.tab) facts.done = null; // 다른 칸으로 가면 그 칸의 말을 한다
    var s = say(facts), m = mood(s, ad), key = JSON.stringify([facts.tab, s, m]);
    band.dataset.ad = ad && !adRest(facts, ad) ? ad : 'none';
    drawBadge();
    drawPockets();
    if (key === shown) return; // 같은 말이면 그대로 둔다 (읽어 주는 화면이 되풀이하지 않게)
    shown = key;
    $('kw-tab').textContent = TABS[facts.tab] || '';
    $('kw-title').textContent = s.title;
    $('kw-text').textContent = s.text;
    $('kw-go').replaceChildren.apply($('kw-go'), s.links.map(function (l) {
      var a = document.createElement('a');
      a.href = l.href || '#';
      a.textContent = l.label;
      if (l.go) a.dataset.go = l.go; // seller/index.html 이 칸을 바꿔 준다
      return a;
    }));
    var img = $('kw-fig');
    if (img.getAttribute('src') !== FACES[m].src) {
      img.src = FACES[m].src;
      img.alt = FACES[m].alt;
      if (img.animate && !calm()) img.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(-14px)' }, { transform: 'translateY(0)' }], { duration: 320, easing: 'ease-out' }); // 표정이 바뀔 때 한 번 폴짝
    }
    band.dataset.mood = m;
  };
  function drawBadge() {
    badgeOn('quote', badge(facts));
    badgeOn('talk', facts.role === 'live' && facts.talk ? facts.talk.n : 0);
  }
  function badgeOn(tab, n) {
    var a = document.querySelector('#menu a[data-v="' + tab + '"]');
    if (!a) return;
    var em = a.querySelector('em');
    if (!n) { if (em) em.remove(); return; }
    if (!em) { em = document.createElement('em'); a.appendChild(em); }
    em.textContent = n;
    em.setAttribute('aria-label', '할 일 ' + n + '건');
  }
  function drawPockets() {
    var host = $('kw-facts'), list = pockets(facts), key = JSON.stringify(list);
    if (!host || host.dataset.key === key) return;
    host.dataset.key = key;
    host.replaceChildren.apply(host, list.map(function (x) {
      var a = document.createElement('a'), b = document.createElement('b');
      a.href = '#';
      a.dataset.go = 'quote';
      if (x.hot) a.className = 'hot';
      b.textContent = x.n;
      a.append(b, x.label);
      return a;
    }));
  }
  KJKwon.set = function (name, value) { facts[name] = value; KJKwon.draw(); };
  /** 한 가지를 끝냈을 때. 지금 열린 칸에서 12초 동안 말하고 다음 할 일로 넘어간다 */
  var doneTimer = 0;
  KJKwon.cheer = function (title, text, links) {
    root.clearTimeout(doneTimer);
    facts.done = { tab: facts.tab, title: title, text: text || '', links: links || [] };
    shown = ''; // 같은 일을 또 끝내도 다시 폴짝 뛰며 말한다
    KJKwon.draw();
    var fig = $('kw-fig');
    if (fig && fig.animate && !calm()) fig.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(-16px)' }, { transform: 'translateY(0)' }], { duration: 360, iterations: 2, easing: 'ease-out' });
    doneTimer = root.setTimeout(function () { facts.done = null; KJKwon.draw(); }, 12000);
  };
  /** 광고 쪽지가 바뀔 때 js/kj-seller.js 가 부른다: 'basic' | 'alert' | 'thanks' | null(쪽지 없음) */
  KJKwon.ad = function (kind) { ad = kind; KJKwon.draw(); };

  // ── 할 일 세기 ───────────────────────────────────────────
  // 대시보드 칸은 kj-dashboard.js 가 읽은 값을 넘겨주고, 다른 칸에서는 여기서 읽는다
  var asking = false, last = 0;
  KJKwon.count = function (force) {
    var kj = root.KJ, dash = root.KJDash;
    if ((asking && !force) || facts.role !== 'live' || (facts.tab === 'dash' && !force) || !kj || !dash || document.hidden || (!force && Date.now() - last < 30000)) return Promise.resolve();
    asking = true;
    return Promise.all([kj.api('/api/quote/quotes'), kj.api('/api/shop/orders')]).then(function (r) {
      last = Date.now();
      var n = dash.counts(dash.cards(r[0], r[1], last));
      n.live = true;
      KJKwon.set('jobs', n);
    }).catch(function () { /* 못 읽으면 보이던 말을 그대로 둔다 */ }).then(function () { asking = false; });
  };
  // 견적·주문 칸의 안쪽 화면에서 단추를 누르면 건수가 바뀔 때까지 몇 번 다시 센다 (서버가 늦어도 놓치지 않게, 누른 것만으로 끝났다고 하지 않게)
  var WAITS = [700, 1300, 2500, 4500];
  KJKwon.watchFrame = function (frame) {
    var turn = 0;
    var follow = function (label) {
      var was = facts.jobs, mine = ++turn, i = 0;
      (function next() {
        if (i >= WAITS.length || mine !== turn) return;
        root.setTimeout(function () {
          if (mine !== turn) return;
          KJKwon.count(true).then(function () {
            var say = ended(label, was, facts.jobs);
            if (say && mine === turn) { turn++; KJKwon.cheer(say[0], say[1]); } else next();
          });
        }, WAITS[i++]);
      })();
    };
    frame.addEventListener('load', function () {
      try { frame.contentDocument.addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('button'); if (b && ENDED[b.textContent.trim()]) follow(b.textContent); }); } catch (e) { /* 다음에 칸을 열 때 다시 센다 */ }
    });
  };
  document.addEventListener('visibilitychange', function () { KJKwon.count(); });
  root.setInterval(function () { KJKwon.count(); }, 60000);
  KJKwon.draw();
  KJKwon.count();
})(typeof window !== 'undefined' ? window : globalThis);
