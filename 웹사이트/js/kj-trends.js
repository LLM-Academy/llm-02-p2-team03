/* 큰장이음 — 배너 밑 '요즘 트렌드' 칸 (2026-12-15 사용자 요청)
 *   카드 하나 = 트렌드 하나. 누르면 /?trend=<id> 페이지에서 그 조건에 맞는 실제 원단만 보여 준다.
 *   근거: 배너 에이전트가 정리한 2026 F/W 서울패션위크 흐름(data/banner-basis.json 의 trend.runwaySeen). seen = 그 글에 나온 말.
 *   사진은 배너 에이전트가 AI로 만든 사진(실제 원단 사진이 아님) → 칸 아래에 적는다. 철이 바뀌면 이 목록을 고친다.
 * 브라우저에서는 window.KJTrends, 시험(node)에서는 module.exports.
 */
(function (root) {
  'use strict';

  var has = function (list, re) { return (list || []).some(function (x) { return re.test(x); }); };
  var list = [
    {
      id: 'quilt', seen: '누빔 코트', title: '도톰하게 누빈 겨울, 누빔 원단', desc: '코트부터 방석까지, 솜을 품어 포근해요', en: 'Quilted Collection',
      image: 'images/trends/quilt.jpg', alt: '벤치에 걸쳐 둔 크림색 누빔 담요',
      match: function (f) { return /Quilted|누빔/i.test(f.kind + f.name) || has(f.finishes, /Quilted|누빔/i); },
    },
    {
      id: 'red', seen: '레드', title: '겨울 옷장의 한 점, 레드 원단', desc: '올겨울 포인트 색, 레드로 하나 만들어요', en: 'Red Collection',
      image: 'images/trends/red-check.jpg', alt: '빨간 체크 원단과 실패, 단추',
      match: function (f) { return /레드/.test(f.name); }, // 체크는 무대 배경의 무늬였으므로 색만 본다 (2026-12-15 사용자 요청)
    },
    {
      id: 'shearling', seen: '시어링', title: '복슬복슬 시어링, 뽀글이와 플리스', desc: '조끼와 담요로 만들기 좋은 따뜻한 털 원단', en: 'Shearling & Fleece Collection',
      image: 'images/trends/shearling.jpg', alt: '창가 탁자에 개어 둔 아이보리 털 원단',
      match: function (f) { return /뽀글이|플리스|Vegan Fur/.test(f.kind); },
    },
  ];
  var source = { name: '2026 F/W 서울패션위크', url: 'https://seoulfashionweek.org/hmpg/fawk/high/seapHigtListPage.do' };

  function get(id) { return list.filter(function (t) { return t.id === id; })[0] || null; }
  function pick(fabrics, id) { var t = get(id); return t ? fabrics.filter(t.match) : []; }
  function cardsHTML() {
    return list.map(function (t) {
      return '<li><a class="trend-card" href="/?trend=' + t.id + '"><span class="trend-photo"><img src="' + t.image + '" alt="' + t.alt + '" width="880" height="660" loading="lazy"></span>'
        + '<strong>' + t.title + '</strong><span class="trend-desc">' + t.desc + '</span><span class="trend-en" lang="en">' + t.en.replace('&', '&amp;') + '</span></a></li>';
    }).join('');
  }

  var KJTrends = { list: list, source: source, get: get, pick: pick, cardsHTML: cardsHTML };
  if (typeof module !== 'undefined' && module.exports) { module.exports = KJTrends; return; }
  root.KJTrends = KJTrends;
})(this);
