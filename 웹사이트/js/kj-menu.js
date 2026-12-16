/* 큰장이음 — 위쪽 메뉴와 종류별 원단 페이지 (2026-12-15 사용자 요청)
 *   "누를 때마다 각 부분에 맞는 원단이 뜨도록 페이지를 새로 열어서", "펼쳐진 메뉴에서 선택하면 새로운 페이지로 그 조건에 맞는 원단이".
 *   - 주소로 페이지를 정한다 (index.html 하나를 같이 쓴다. 페이지일 때는 배너와 다른 칸을 감춘다: style.css html.is-page)
 *       /?cat=knit  /?cat=knit&type=fleece  /?store=S05  /?q=린넨  /?page=stores  /?page=works
 *   - 펼침 메뉴의 종류(TYPES)는 원단 500개의 조직(kind)·소재(fibers)로 정한다. 원단이 0개인 종류는 메뉴에서 저절로 빠진다.
 * 브라우저에서는 window.KJMenu, 시험(node)에서는 module.exports.
 */
(function (root) {
  'use strict';

  var kind = function (re) { return function (f) { return re.test(f.kind || ''); }; };
  var fiber = function (name) { return function (f) { return (f.fibers || []).indexOf(name) >= 0; }; };
  var TYPES = {
    cotton: [
      ['denim', '데님·청지', kind(/데님|샴브레이/)], ['oxford', '옥스포드', kind(/옥스포드/)], ['twill', '트윌', kind(/트윌/)],
      ['plain', '평직·포플린', kind(/평직|포플린/)], ['gauze', '거즈', kind(/거즈/)], ['seersucker', '시어서커', kind(/시어서커/)],
      ['dobby', '도비', kind(/도비/)], ['canvas', '캔버스', kind(/캔버스/)], ['corduroy', '코듀로이(골덴)', kind(/골덴/)], ['ripstop', '립스탑', kind(/립스탑/)],
    ],
    natural: [
      ['linen', '린넨·라미', fiber('린넨·라미')], ['wool', '울·캐시미어', fiber('울·캐시미어')], ['rayon', '레이온·리오셀', fiber('레이온·리오셀')],
      ['gauze', '거즈', kind(/거즈/)], ['jacquard', '자카드', kind(/자카드/)], ['dobby', '도비', kind(/도비/)],
      ['twill', '트윌', kind(/트윌/)], ['oxford', '옥스포드', kind(/옥스포드/)], ['denim', '데님·샴브레이', kind(/데님|샴브레이/)],
    ],
    knit: [
      ['jersey', '다이마루', kind(/다이마루/)], ['rib', '골지', kind(/골지/)], ['fleece', '플리스·뽀글이', kind(/플리스|뽀글이/)],
      ['terry', '쭈리·테리', kind(/테리/)], ['velvet', '벨벳·벨루어', kind(/벨벳|Velour/)], ['pique', '피케(PK)', kind(/Pique/)],
      ['double', '더블 니트·폰테', kind(/더블 니트|퐁데로마/)], ['quilted', '누빔 니트', kind(/Quilted/)], ['jacquard', '자카드 니트', kind(/자카드/)], ['knit', '와플·굵은 니트', kind(/와플|로게이지/)],
    ],
    sheer: [
      ['voile', '보일', kind(/보일/)], ['chiffon', '쉬폰', kind(/쉬폰/)], ['organza', '오간자(노방)', kind(/오간자/)],
      ['georgette', '조젯', kind(/조젯/)], ['lace', '레이스', kind(/레이스/)], ['eyelet', '아일렛', kind(/아일렛/)],
    ],
    synthetic: [
      ['plain', '평직', kind(/평직/)], ['jacquard', '자카드', kind(/자카드/)], ['dobby', '도비', kind(/도비/)], ['double', '이중직', kind(/이중직/)],
      ['twill', '트윌', kind(/트윌/)], ['tweed', '트위드', kind(/트위드/)], ['flannel', '플란넬', kind(/플란넬/)], ['nylon', '나일론', fiber('나일론')],
    ],
    special: [
      ['suede', '인조 스웨이드', kind(/스웨이드/)], ['leather', '인조 가죽', kind(/레더/)], ['fur', '인조 퍼', kind(/Fur/)],
      ['pvc', 'PVC', kind(/PVC/)], ['tyvek', '타이벡', kind(/타이벡/)], ['canvas', '코팅 캔버스', kind(/캔버스/)],
    ],
  };
  var ORDER = ['cotton', 'knit', 'sheer', 'synthetic', 'natural', 'special']; // 위쪽 메뉴와 같은 순서 (2026-12-16 사용자: 펼침 칸과 메뉴 줄·종류를 맞게 — 린넨·레이온·울, 가죽·코팅도 위쪽 메뉴에)
  var typeOf = function (cat, id) {
    return (Object.prototype.hasOwnProperty.call(TYPES, cat) ? TYPES[cat] : []).filter(function (t) { return t[0] === id; })[0] || null;
  };

  /** 이 원단이 그 종류인지 (type 이 비면 큰 종류만) */
  function matches(f, cat, type) {
    if (f.category !== cat) return false;
    var t = type && typeOf(cat, type);
    return !type || Boolean(t && t[2](f));
  }
  function typeLabel(cat, type) { var t = typeOf(cat, type); return t ? t[1] : ''; }

  /** 펼침 메뉴에 쓸 것 [{ id, label, count, types: [{ id, label, count }] }] (원단이 있는 것만) */
  function columns(catalog) {
    var fabrics = catalog.fabrics || [];
    var count = function (cat, type) { return fabrics.filter(function (f) { return matches(f, cat, type); }).length; };
    var has = function (x) { return x.count > 0; };
    return ORDER.map(function (id) {
      var c = (catalog.categories || []).filter(function (x) { return x.id === id; })[0] || {};
      return { id: id, label: c.label || id, count: count(id, ''), types: TYPES[id].map(function (t) { return { id: t[0], label: t[1], count: count(id, t[0]) }; }).filter(has) };
    }).filter(has);
  }

  /** 주소의 ? 뒤 → 어느 페이지인지. page: 'fabrics' | 'stores' | 'works' | ''(첫 화면) */
  function parse(search) {
    var q = new URLSearchParams(search || '');
    var out = { page: '', cat: '', type: '', store: '', query: '' };
    if (q.has('slot')) return out; // 관리자 비교 화면은 늘 첫 화면
    var cat = q.get('cat') || '';
    var page = q.get('page') || '';
    if (Object.prototype.hasOwnProperty.call(TYPES, cat)) { out.page = 'fabrics'; out.cat = cat; out.type = typeOf(cat, q.get('type')) ? q.get('type') : ''; }
    else if (/^[A-Za-z0-9-]+$/.test(q.get('store') || '')) { out.page = 'fabrics'; out.store = q.get('store'); }
    else if ((q.get('q') || '').trim()) { out.page = 'fabrics'; out.query = q.get('q').trim(); }
    else if (page === 'stores' || page === 'works') out.page = page;
    return out;
  }
  function href(cat, type) { return '/?cat=' + cat + (type ? '&type=' + type : ''); }

  /** 원단 종류가 아닌 두 메뉴의 펼침 칸: '모두 보기'만 (2026-12-16 사용자 요청). 보여 줄 것이 없으면 칸도 뺀다 */
  function extras(catalog, works) {
    var out = [];
    if (((catalog && catalog.stores) || []).length) out.push({ id: 'stores', label: '서문시장 상점', href: '/?page=stores', items: [{ label: '모든 상점 보기', href: '/?page=stores' }] });
    if ((works || []).length) out.push({ id: 'works', label: '손님 작품', href: '/?page=works', items: [{ label: '모든 작품 보기', href: '/?page=works', count: works.length }] });
    return out;
  }

  /** 메뉴 글자 사이 빈 곳에 있는 마우스 → 가장 가까운 메뉴의 번호. boxes: 메뉴마다 { left, right } */
  function nearest(boxes, x) {
    var best = -1, min = Infinity;
    boxes.forEach(function (b, i) {
      var d = x < b.left ? b.left - x : x > b.right ? x - b.right : 0;
      if (d < min) { min = d; best = i; }
    });
    return best;
  }

  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  function panelHTML(cols) {
    return cols.map(function (c) {
      var items = c.items || [{ label: '전체 보기', href: href(c.id), count: c.count }].concat(c.types.map(function (t) { return { label: t.label, href: href(c.id, t.id), count: t.count }; }));
      return '<section class="mega-col" data-col="' + c.id + '"><p class="mega-head"><a href="' + (c.href || href(c.id)) + '">' + esc(c.label) + '</a>'
        + (items.length < 2 ? '' : '<button class="mega-toggle" type="button" aria-expanded="false" aria-label="' + esc(c.label) + (c.items ? ' 목록' : ' 종류') + ' 펼치기"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg></button>') + '</p>'
        + '<ul>' + items.map(function (t) {
          return '<li><a href="' + esc(t.href) + '">' + esc(t.label) + (t.count != null ? ' <span>' + t.count + '</span>' : '') + '</a></li>';
        }).join('') + '</ul></section>';
    }).join('');
  }

  /** 펼침 메뉴를 움직이게 한다. 컴퓨터: 종류에 마우스를 올리거나 Tab 으로 가면 펼침. 휴대폰: 전체 메뉴 안에서 종류마다 펼침 */
  function wire(nav, mega) {
    var timer = 0;
    // 넓은 화면(8칸): 펼침 칸 좌우 여백을 메뉴 줄 폭에 맞춰 메뉴 바로 아래에 그 칸이 오게 (css/style.css 의 1200px 규칙과 짝)
    var line = function () {
      var wide = root.matchMedia && root.matchMedia('(min-width: 1200px)').matches, box = mega.offsetParent;
      if (!wide || !box) { mega.style.paddingLeft = mega.style.paddingRight = ''; return; }
      var n = nav.getBoundingClientRect(), b = box.getBoundingClientRect();
      mega.style.paddingLeft = Math.round(n.left - b.left) + 'px';
      mega.style.paddingRight = Math.round(b.right - n.right) + 'px';
    };
    var want = ''; // 펼치려고 기다리는 칸
    var show = function (cat) {
      line();
      clearTimeout(timer);
      want = '';
      mega.classList.add('is-open');
      mark(cat);
    };
    var mark = function (cat) {
      mega.querySelectorAll('.mega-col').forEach(function (s) { s.classList.toggle('is-hot', s.dataset.col === cat); });
    };
    var hide = function () { clearTimeout(timer); want = ''; mega.classList.remove('is-open'); };
    var later = function (fn, ms) { clearTimeout(timer); timer = setTimeout(fn, ms); };
    var links = Array.prototype.slice.call(nav.querySelectorAll(':scope > a'));
    var catOf = function (a) { return a.dataset.cat || a.dataset.page; }; // 상점·작품도 펼친다
    var over = function (cat) {
      if (mega.classList.contains('is-open')) { show(cat); return; }
      if (want === cat) return; // 움직이는 동안 기다리는 시간이 자꾸 늘지 않게
      later(function () { show(cat); }, 120);
      want = cat;
    };
    // 글자 위만이 아니라 메뉴 줄 어디에 올려도 가까운 메뉴가 펼쳐진다 (2026-12-16 사용자: 글자 옆은 안 뜸)
    nav.addEventListener('mousemove', function (e) {
      if (mega.contains(e.target)) return;
      var a = links.filter(function (x) { return x.contains(e.target); })[0] || links[nearest(links.map(function (x) { return x.getBoundingClientRect(); }), e.clientX)];
      if (a && catOf(a)) over(catOf(a));
    });
    nav.addEventListener('mouseleave', function () { want = ''; later(hide, 220); });
    links.forEach(function (a) {
      var cat = catOf(a);
      a.addEventListener('focus', function () { if (cat && a.matches(':focus-visible')) show(cat); });
    });
    mega.addEventListener('mouseenter', function () { clearTimeout(timer); });
    // 펼친 칸 안에서도 마우스(또는 Tab)가 있는 칸으로 강조가 따라간다 (2026-12-16 사용자 요청)
    var follow = function (e) { var col = e.target.closest('.mega-col'); if (col) mark(col.dataset.col); };
    mega.addEventListener('mouseover', follow);
    mega.addEventListener('focusin', follow);
    nav.addEventListener('focusout', function (e) { if (!nav.contains(e.relatedTarget)) hide(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') hide(); });
    window.addEventListener('scroll', function () { if (!mega.matches(':hover')) hide(); }, { passive: true });
    mega.addEventListener('click', function (e) {
      var b = e.target.closest('.mega-toggle');
      if (!b) return;
      var open = b.closest('.mega-col').classList.toggle('is-unfold');
      b.setAttribute('aria-expanded', String(open));
    });
  }

  /**
   * '모두 지우기'를 누른 뒤 남길 종류. 아래에서 고른 조건(extra)이 있으면 그것만 지우고 위 메뉴에서 고른 종류(now)는 남긴다.
   * 지울 것이 위 메뉴 종류뿐이면 그것까지 지운다: 남기면 단추를 눌러도 아무 일이 없었다 (2026-12-16)
   */
  function afterReset(now, state, extra) {
    if (!now.cat || state.category !== now.cat) return { cat: 'all', type: '' };
    var nowType = now.type || '';
    var picked = state.type !== nowType && Boolean(state.type); // 세부 종류를 아래에서 따로 고름
    if (!extra && !picked) return { cat: 'all', type: '' };
    return { cat: now.cat, type: state.type ? nowType : '' }; // × 로 뺀 세부 종류는 되살리지 않는다
  }

  var KJMenu = { afterReset: afterReset, nearest: nearest, TYPES: TYPES, matches: matches, typeLabel: typeLabel, columns: columns, extras: extras, parse: parse, href: href, panelHTML: panelHTML, wire: wire };
  if (typeof module !== 'undefined' && module.exports) { module.exports = KJMenu; return; }
  root.KJMenu = KJMenu;
  // 배너가 잠깐 보였다 사라지지 않게 화면을 그리기 전에 정한다 (index.html 머리에서 불러옴)
  KJMenu.now = parse(location.search);
  if (KJMenu.now.page) { document.documentElement.classList.add('is-page'); document.documentElement.dataset.page = KJMenu.now.page; }
})(this);
