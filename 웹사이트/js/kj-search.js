/* 큰장이음 — 원단 검색과 가격 거르기 규칙 (2026-12-15)
 *   원단 자료는 색을 '블랙·화이트·네이비'로 적어 두어서, 손님이 '검정·흰색·남색'으로 찾으면 0개가 나왔다.
 *   평소에 쓰는 말을 자료의 말로 바꿔 함께 찾는다. 낱말이 여러 개면 모두 맞아야 한다.
 * 화면 없이 규칙만: main.js 가 쓰고 backend/test/search-words.test.ts 가 확인한다.
 */
(function (root) {
  'use strict';

  // [평소 말(뒤의 '색'은 떼고 본다), 자료에 적힌 말들]. 색 이름은 낱말 전체가 같을 때만 바꾼다
  var SAME = [
    ['검정 검은 까만 까망', '블랙'],
    ['흰 하얀 하양', '화이트'],
    ['파란 파랑 푸른', '블루'],
    ['빨간 빨강', '레드'],
    ['노란 노랑 옐로우 옐로', '노랑 옐로'],
    ['회 쥐', '그레이'],
    ['갈 밤', '브라운'],
    ['남 곤', '네이비'],
    ['초록 녹', '그린'],
    ['연두', '연두 연그린'],
    ['분홍', '핑크'],
    ['주황', '오렌지'],
    ['보라', '퍼플'],
    ['자주', '와인'],
    ['크림', '아이보리'],
    ['금', '골드'],
    ['은', '실버'],
    ['땡땡이 물방울', '도트'],
    ['줄무늬', '스트라이프 줄무늬'],
    ['청지', '데님 샴브레이'],
    ['인견', '레이온'],
    ['신축성', '스판'],
    ['후리스', '플리스'],
    ['코르덴', '골덴 코듀로이'],
    ['모직', '울'],
    ['망사', '튤 메쉬'],
    ['리넨', '린넨'],
    ['시폰', '쉬폰'],
    ['옥스퍼드', '옥스포드'],
    ['코듀로이', '골덴 코듀로이'],
    ['골덴', '골덴 코듀로이'],
    ['벨로아', '벨루어'],
    ['파자마 잠옷바지', '잠옷'],
    ['자켓 재킷 점퍼 잠바 겉옷', '아우터 점퍼 바람막이'],
    ['와이셔츠 남방', '셔츠'],
    ['레깅스 트레이닝복 츄리닝', '운동복'],
    ['청바지감', '청바지'],
    ['꽃무늬', '꽃 플라워'],
    ['비단', '실크'],
    ['폴리에스테르', '폴리에스터'],
  ];
  var ONLY_WITH_COLOR = ['회', '쥐', '갈', '밤', '남', '곤', '녹', '금', '은', '크림']; // 한 글자 등은 '색'이 붙었을 때만 (예: '은' 은 조사일 수 있음)
  var MAP = {};
  SAME.forEach(function (pair) {
    pair[0].split(' ').forEach(function (w) {
      var to = pair[1].split(' ');
      MAP[w + '색'] = to;
      if (ONLY_WITH_COLOR.indexOf(w) < 0) MAP[w] = to;
    });
  });

  /**
   * 원단 자료의 용도는 원피스·셔츠 같은 옷뿐이라 '이불·가방·아기'로 찾으면 0개였다 (2026-12-15).
   * 그 물건에 많이 쓰는 종류로 대신 찾는다. 자료에 적힌 사실이 아니라 짐작이라 화면에 꼭 그렇게 알려 준다(guideOf).
   *   words 찾는 말, kinds 원단 종류(자료의 kind), show 손님에게 보일 종류 이름, ok 더 볼 조건
   */
  var thick = function (f) { return f.thickness !== '얇음'; };
  var GUIDES = [
    { words: ['이불', '침구', '담요', '블랭킷', '베개'], kinds: ['거즈', '이중직', '플란넬', 'Quilted Knit', '뽀글이', '플리스', '폴라 플리스', 'Velour'], show: ['거즈', '이중직', '플란넬', '누빔 니트', '플리스', '뽀글이', '벨루어'] },
    { words: ['쿠션', '방석', '소파'], kinds: ['캔버스', '옥스포드', '자카드', '골덴', '벨벳', '벨베틴', '트위드', 'Quilted Knit'], show: ['캔버스', '옥스포드', '자카드', '골덴', '벨벳', '트위드'], ok: thick },
    { words: ['가방', '파우치', '에코백', '필통'], kinds: ['캔버스', '옥스포드', '데님', '비건 레더', '비건 스웨이드', '립스탑', '타이벡', 'PVC'], show: ['캔버스', '옥스포드', '데님', '비건 레더', '스웨이드', '타이벡'], ok: thick },
    { words: ['아기', '유아', '신생아', '베이비'], about: ' 옷과 이불', kinds: ['거즈', '이중직', '다이마루', '와플', '프렌치 테리', '플란넬', '더블 니트', '골지'], show: ['면 거즈', '면 이중직', '면 다이마루', '면 와플'], ok: function (f) { return (f.fibers || [])[0] === '면'; } },
    { words: ['한복'], kinds: ['오간자', '클립 자카드', '자카드'], show: ['오간자', '자카드'] },
    { words: ['앞치마'], kinds: ['캔버스', '옥스포드', '샴브레이', '데님'], show: ['캔버스', '옥스포드', '샴브레이', '데님'], ok: thick },
    // 옷 이름과 계절 (2026-12-16 점검: '후드티'·'겨울 코트'가 0개)
    { words: ['후드', '후드티', '후디', '후드집업', '기모후드'], kinds: ['프렌치 테리', '루프 테리', '플리스', '폴라 플리스', '더블 니트', '다이마루'], show: ['프렌치 테리', '루프 테리', '플리스', '더블 니트', '다이마루'] },
    { words: ['치마', '스커트'], kinds: ['트윌', '데님', '샴브레이', '골덴', '트위드', '포플린', '평직'], show: ['트윌', '데님', '샴브레이', '골덴', '트위드', '평직'] },
    { words: ['목도리', '머플러'], kinds: ['플리스', '폴라 플리스', '플란넬', '뽀글이', '트위드', '로게이지 니트', 'Velour'], show: ['플리스', '플란넬', '뽀글이', '트위드', '굵은 니트'] },
    { words: ['겨울', '겨울용', '방한', '따뜻한'], kinds: ['플란넬', '플리스', '폴라 플리스', '뽀글이', '멜톤', 'Quilted Knit', 'Vegan Fur', 'Velour', '골덴', '벨벳', '벨베틴', '트위드', '더블 니트'], show: ['플란넬', '플리스', '뽀글이', '멜톤', '골덴', '트위드', '기모 원단'], or: function (f) { return /기모/.test((f.finishes || []).concat(f.functions || []).join(' ')); } },
    { words: ['여름', '여름용', '시원한'], kinds: ['거즈', '보일', '시어서커', '아일렛', '포플린', '평직', '쉬폰', '조젯', '레이스'], show: ['거즈', '보일', '시어서커', '아일렛', '얇은 평직'], ok: function (f) { return f.thickness === '얇음'; } },
    { words: ['인형'], kinds: ['뽀글이', 'Vegan Fur', 'Velour', '플리스', '폴라 플리스', '벨벳'], show: ['뽀글이', '인조 퍼', '벨루어', '플리스', '벨벳'] },
  ];
  // '아기옷·가방용·이불감'처럼 붙여 쓴 말과, '아기 옷'의 '옷'처럼 뒤에 붙는 말
  var TAIL = /(원단|옷|용|감|천)$/;
  var FILLER = ['옷', '용', '감', '천', '원단', '만들기', '만들'];
  function guideFor(w) {
    var base = w.replace(TAIL, '');
    return GUIDES.find(function (g) { return g.words.indexOf(w) >= 0 || (base && g.words.indexOf(base) >= 0); }) || null;
  }
  function fits(g, f) {
    return (g.kinds.indexOf(String(f.kind || '').split(' · ').pop()) >= 0 && (!g.ok || g.ok(f))) || Boolean(g.or && g.or(f));
  }

  /** '만원 이하·2만원대·15,000원 이상'처럼 적은 1마 값 (2026-12-16 점검: '만원 이하'가 0개) */
  var DIGIT = { '일': 1, '이': 2, '삼': 3, '사': 4, '오': 5, '육': 6, '칠': 7, '팔': 8, '구': 9 };
  var N = '[0-9]+(?:\\.[0-9]+)?|[일이삼사오육칠팔구]';
  var PRICE = new RegExp('(?:(' + N + ')?\\s*만\\s*(?:(' + N + ')\\s*천)?|(' + N + ')\\s*천|([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{4,6}))\\s*원?\\s*(대|이하|미만|아래|밑|까지|안쪽|이상|초과|넘는|부터)(?=\\s|$|로|의)(?:로|의)?');
  function priceOf(query) {
    var m = PRICE.exec(String(query || ''));
    if (!m) return null;
    var num = function (x) { return x == null ? 0 : DIGIT[x] || Number(x); };
    var won = m[4] ? Number(m[4].replace(/,/g, '')) : m[3] ? num(m[3]) * 1000 : (m[1] == null ? 1 : num(m[1])) * 10000 + num(m[2]) * 1000;
    var step = m[4] ? (won % 10000 ? 1000 : 10000) : m[3] || m[2] ? 1000 : 10000;
    if (m[5] === '대') return { min: won, max: won + step - 1, text: m[0].trim() };
    return /이상|초과|넘는|부터/.test(m[5]) ? { min: won, max: Infinity, text: m[0].trim() } : { min: 0, max: won, text: m[0].trim() };
  }
  /** 검색말의 낱말. 값(만원 이하)은 빼고, '원단·천·만들기'처럼 뜻이 없는 말은 다른 낱말이 있으면 뺀다 */
  function wordsOf(query) {
    var p = priceOf(query);
    var all = String(query || '').replace(p ? p.text : '', ' ').toLowerCase().split(/\s+/).filter(Boolean);
    var real = all.filter(function (w) { return FILLER.indexOf(w) < 0; });
    return real.length || p ? real : all;
  }

  function textOf(f) {
    return [f.id, f.name, f.nameEn, f.kind, f.blend, f.spec, f.shop, f.alt]
      .concat(f.uses || [], f.patterns || [], f.finishes || [], f.functions || [], f.colors || [], f.stretch ? ['스판'] : [])
      .filter(Boolean).join(' ').toLowerCase();
  }

  function allIn(hay, query) {
    return wordsOf(query).every(function (w) {
      return hay.indexOf(w) >= 0 || (Object.prototype.hasOwnProperty.call(MAP, w) && MAP[w].some(function (x) { return hay.indexOf(x) >= 0; }));
    });
  }

  /** 검색말의 낱말이 모두 이 원단에 맞는지 */
  function matches(f, query) {
    var price = priceOf(query);
    if (price && (f.price == null || f.price < price.min || f.price > price.max)) return false;
    var words = wordsOf(query);
    var guides = words.map(guideFor);
    if (!guides.some(Boolean)) return allIn(textOf(f), query);
    var hay = textOf(f);
    return words.every(function (w, i) { return guides[i] ? fits(guides[i], f) : FILLER.indexOf(w) >= 0 || allIn(hay, w); });
  }

  // ── 잘못 적은 말과, 다 맞는 원단이 없을 때 (2026-12-16 점검: '린낸'·'기모 후드'가 0개로 끝남) ──
  /** 한글을 자음·모음으로 풀어 쓴다: 린낸 → ㄹㅣㄴㄴㅐㄴ (한 글자 안에서 하나만 틀린 것도 알아보게) */
  function letters(w) {
    return Array.from(w).map(function (ch) {
      var c = ch.charCodeAt(0) - 0xac00;
      if (c < 0 || c > 11171) return ch;
      return String.fromCharCode(0x1100 + Math.floor(c / 588), 0x1161 + Math.floor((c % 588) / 28)) + (c % 28 ? String.fromCharCode(0x11a7 + (c % 28)) : '');
    }).join('');
  }
  function distance(a, b) {
    var row = []; var i; var j;
    for (j = 0; j <= b.length; j++) row[j] = j;
    for (i = 1; i <= a.length; i++) {
      var prev = row[0]; row[0] = i;
      for (j = 1; j <= b.length; j++) { var keep = row[j]; row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = keep; }
    }
    return row[b.length];
  }
  function dictionary(fabrics) {
    var seen = {};
    Object.keys(MAP).forEach(function (w) { seen[w] = 1; });
    GUIDES.forEach(function (g) { g.words.concat(g.kinds).forEach(function (w) { seen[w.toLowerCase()] = 1; }); });
    fabrics.forEach(function (f) {
      [f.name, f.kind].concat(f.uses || [], f.patterns || [], f.finishes || [], f.functions || [], f.fibers || [], f.colors || []).join(' ').toLowerCase().split(/[\s·,()/]+/).forEach(function (w) { seen[w] = 1; });
    });
    return Object.keys(seen).filter(function (w) { return /^[가-힣]{2,}$/.test(w); }).map(function (w) { return [w, letters(w)]; });
  }
  function nearest(word, words) {
    if (!/^[가-힣]{2,}$/.test(word)) return '';
    var me = letters(word); var limit = me.length >= 8 ? 2 : 1; var best = ''; var far = limit + 1;
    words.forEach(function (x) {
      if (Math.abs(x[1].length - me.length) > limit || x[0] === word) return;
      var d = distance(me, x[1]);
      if (d < far || (d === far && best && x[0].length === word.length && best.length !== word.length)) { far = d; best = x[0]; }
    });
    return best;
  }
  /**
   * 손님이 적은 말을 원단을 찾을 수 있는 말로: { query: 이 말로 찾는다, fixed: [[적은 말, 고친 말]], dropped: [뺀 말] }
   * 그대로도 나오면 손대지 않는다. 고치거나 뺀 것은 화면이 꼭 알려 준다
   */
  function understand(query, fabrics) {
    var same = { query: query, fixed: [], dropped: [] };
    var any = function (q) { return fabrics.some(function (f) { return matches(f, q); }); };
    if (!String(query || '').trim() || !fabrics.length || any(query)) return same;
    var price = priceOf(query); var dict = null; var fixed = [];
    var words = wordsOf(query).map(function (w) {
      if (any(w)) return w;
      var stem = w.replace(/(무늬|원단)$/, ''); // '체크무늬·데님원단'
      if (stem.length >= 2 && stem !== w && any(stem)) return stem;
      dict = dict || dictionary(fabrics);
      var to = nearest(w, dict) || (stem !== w && nearest(stem, dict)) || '';
      if (to && any(to)) { fixed.push([w, to]); return to; }
      return w;
    });
    var join = function (list) { return list.concat(price ? [price.text] : []).join(' '); };
    if (any(join(words))) return { query: join(words), fixed: fixed, dropped: [] };
    // 다 맞는 원단이 없다: 아무 데도 없는 말부터 빼고, 그래도 없으면 하나씩 더 뺀다 (앞에 적은 말을 남긴다)
    var left = words.filter(any); var out = words.filter(function (w) { return left.indexOf(w) < 0; });
    while (left.length > 1 && !any(join(left))) {
      var cut = -1;
      for (var i = left.length - 1; i >= 0 && cut < 0; i--) if (any(join(left.filter(function (_, k) { return k !== i; })))) cut = i;
      out.push(left.splice(cut < 0 ? left.length - 1 : cut, 1)[0]);
    }
    if (!left.length || !any(join(left))) {
      if (price && left.length && any(left.join(' '))) return { query: left.join(' '), fixed: fixed, dropped: out.concat([price.text]) };
      return same;
    }
    return { query: join(left), fixed: fixed.filter(function (x) { return left.indexOf(x[1]) >= 0; }), dropped: out };
  }

  /** 자료에 없는 용도라 짐작으로 찾은 말들: [{ word, about(뒤에 붙일 말), kinds }] (없으면 빈 목록). 화면이 '이렇게 찾았어요'를 보여 준다 */
  function guideOf(query) {
    return wordsOf(query).filter(guideFor).map(function (w) {
      var g = guideFor(w);
      return { word: g.words.indexOf(w) >= 0 ? w : w.replace(TAIL, ''), about: g.about || '', kinds: g.show };
    });
  }

  /**
   * 이름까지 맞는 원단을 앞에. 원단마다 고를 수 있는 색이 여러 개라, '검정'을 찾으면 사진은 흰색이고 검정도 있는 원단이 먼저 나오던 것 (2026-12-15).
   * 이름의 색은 사진에 찍힌 색이다. 순서만 바꾸고 빼지 않는다
   */
  function nameFirst(list, query) {
    var first = []; var rest = [];
    list.forEach(function (f) { (allIn([f.name, f.kind].join(' ').toLowerCase(), query) ? first : rest).push(f); });
    return first.concat(rest);
  }

  // 1마 가격 칸. 원단 500개가 6,200~66,100원이라 예전 칸(7,000·12,000원)에는 대부분이 한 칸에 몰렸다
  var PRICES = [
    { key: 'low', label: '15,000원 이하', max: 15000 },
    { key: 'mid', label: '15,000~20,000원', max: 20000 },
    { key: 'high', label: '20,000원 초과', max: Infinity },
  ];
  function priceIn(price, key) {
    if (price == null) return false;
    var i = PRICES.findIndex(function (r) { return price <= r.max; });
    return i >= 0 && PRICES[i].key === key;
  }

  root.KJSearch = { understand: understand, priceOf: priceOf, matches: matches, guideOf: guideOf, nameFirst: nameFirst, PRICES: PRICES, priceIn: priceIn };
})(typeof window !== 'undefined' ? window : globalThis);
