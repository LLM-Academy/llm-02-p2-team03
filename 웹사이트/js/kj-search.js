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

  function textOf(f) {
    return [f.id, f.name, f.nameEn, f.kind, f.blend, f.spec, f.shop, f.alt]
      .concat(f.uses || [], f.patterns || [], f.finishes || [], f.functions || [], f.colors || [], f.stretch ? ['스판'] : [])
      .filter(Boolean).join(' ').toLowerCase();
  }

  function allIn(hay, query) {
    return String(query || '').toLowerCase().split(/\s+/).filter(Boolean).every(function (w) {
      return hay.indexOf(w) >= 0 || (Object.prototype.hasOwnProperty.call(MAP, w) && MAP[w].some(function (x) { return hay.indexOf(x) >= 0; }));
    });
  }

  /** 검색말의 낱말이 모두 이 원단에 맞는지 */
  function matches(f, query) { return allIn(textOf(f), query); }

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

  root.KJSearch = { matches: matches, nameFirst: nameFirst, PRICES: PRICES, priceIn: priceIn };
})(typeof window !== 'undefined' ? window : globalThis);
