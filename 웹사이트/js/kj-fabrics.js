/*
 * 큰장이음 첫 화면 원단에 데이터베이스의 '지금 상태'를 얹어요 (전역 KJFabrics)
 *
 * 첫 화면은 미리 만들어 둔 원단 자료(data/catalog.json)로 바로 그려요. 그래서 품절·가격·숨기기가 바뀌어도
 * 화면에는 예전 그대로 나왔어요(2026-12-15 점검). js/main.js 가 첫 화면을 그린 다음 이 파일로 한 번 더 읽어서
 *   1) 품절이면 품절로, 값·최소 주문이 바뀌었으면 바뀐 값으로
 *   2) 숨긴 원단은 빼고
 *   3) 상인이 새로 올린 원단은 더해요 (첫 화면에 있는 가게의 원단만. 새로 가입한 가게는 확인하는 절차가 생기면 넣어요)
 * 데이터베이스를 읽지 못하면 null 을 돌려주고, 첫 화면은 원단 자료 그대로 보여 줘요.
 */
(function () {
  'use strict';

  var PAGE = 1000; // Supabase 는 한 번에 1,000줄까지만 줘요
  var NOW_COLUMNS = 'id,name,width_cm,price_per_ma,min_ma,sell_unit_ma,in_stock';
  var NEW_COLUMNS = NOW_COLUMNS + ',store_id,material,thickness,color,uses,pattern,blend,stretch,thumb_path,created_at';

  // 사진이 없는 상품은 색 이름에 맞는 바탕색을 보여 줘요
  var TONE = {
    '화이트': '#f7f5f0', '아이보리': '#f2ede1', '크림': '#f3ead6', '오트밀': '#e3d9c6', '베이지': '#e6d7bf', '연핑크': '#f3d3dc',
    '연노랑': '#f6e9a9', '카키': '#8a8a5c', '민트': '#bfe3d3', '그레이': '#bfbfbf', '세이지 그린': '#a9b8a0', '차콜': '#555555',
    '하늘색': '#c5d6ee', '네이비': '#1f3358', '블랙': '#222222',
  };
  // [상품에 적힌 소재, 첫 화면 '소재' 조건, 첫 화면 '종류']
  var FIBERS = [
    [/면/, '면', 'cotton'], [/린넨|리넨|라미|마혼방/, '린넨·라미', 'natural'], [/레이온|리오셀|모달|텐셀|인견/, '레이온·리오셀', 'natural'],
    [/실크/, '실크', 'natural'], [/울|캐시미어/, '울·캐시미어', 'natural'], [/폴리(?!에틸렌|우레탄)/, '폴리', 'synthetic'], [/나일론/, '나일론', 'synthetic'],
    [/PVC|TPU|EVA|폴리에틸렌|가죽/i, '기타', 'special'],
  ];
  var PATTERNS = [[/무지|솔리드/, '무지'], [/체크/, '체크'], [/스트라이프|줄무늬/, '스트라이프'], [/꽃|플라워|자연/, '꽃·자연'], [/도트|땡땡이|기하학/, '도트·기하학']];

  var KJFabrics = {};

  function fibersOf(text) {
    var out = FIBERS.filter(function (r) { return r[0].test(text); });
    return out.length ? out : [[null, '기타', '']];
  }

  /** 상인이 새로 올린 상품 한 줄 → 첫 화면 원단 자료(catalog.json)와 같은 칸. 모르는 값은 비워 둬요 (지어내지 않아요) */
  KJFabrics.toFabric = function (p, imageUrl, rank) {
    var colors = String(p.color || '').split(/[·,/]/).map(function (c) { return c.trim(); }).filter(Boolean);
    var main = fibersOf(String(p.material || ''))[0];
    var fibers = [];
    fibersOf([p.material, p.blend].filter(Boolean).join(' ')).forEach(function (r) { if (fibers.indexOf(r[1]) < 0) fibers.push(r[1]); });
    var pattern = p.pattern && PATTERNS.filter(function (r) { return r[0].test(p.pattern); })[0];
    return {
      id: p.id, storeId: p.store_id, category: main[2], name: p.name, nameEn: '', kind: p.material || '', blend: p.blend || p.material || '',
      fibers: fibers, widthCm: p.width_cm, gsm: null, thicknessMm: null, thickness: p.thickness || '', stretch: p.stretch ? p.stretch !== '없음' : null,
      patterns: p.pattern ? [p.pattern] : [], patternGroups: p.pattern ? [pattern ? pattern[1] : '그림·기타'] : [], uses: p.uses || [], useGroups: [],
      finishes: [], functions: [], features: [], care: [], price: p.price_per_ma, swatch: false, isNew: false, origin: '', colors: colors,
      image: imageUrl || null, tone: TONE[colors[0]] || '#e9dfd0', alt: p.name + ' 원단', sourceUrl: '', dbColor: colors[0] || '',
      minMa: Number(p.min_ma), sellUnitMa: Number(p.sell_unit_ma), addedAt: p.created_at || '', rank: rank, soldOut: p.in_stock === false,
    };
  };

  function count(list, key, value) {
    return list.filter(function (f) { return [].concat(f[key] || []).indexOf(value) >= 0; }).length;
  }

  /**
   * 원단 자료에 지금 상태를 얹어요. 바뀐 것이 없으면 null.
   * now: 보이는 상품 전부(NOW_COLUMNS), fresh: 상인이 새로 올린 상품(NEW_COLUMNS), imageOf(경로) → 사진 주소
   * → { catalog, changed: [바뀐·빠진·더한 원단 번호] }
   */
  KJFabrics.apply = function (catalog, now, fresh, imageOf) {
    var byId = {};
    var changed = [];
    now.forEach(function (p) { byId[p.id] = p; });
    var known = {};
    var fabrics = [];
    catalog.fabrics.forEach(function (f) {
      known[f.id] = true;
      var p = byId[f.id];
      if (!p) { changed.push(f.id); return; } // 숨긴 원단
      var next = { name: p.name, widthCm: p.width_cm, price: p.price_per_ma, minMa: Number(p.min_ma), sellUnitMa: Number(p.sell_unit_ma), soldOut: p.in_stock === false };
      var same = Object.keys(next).every(function (k) { return k === 'soldOut' ? Boolean(f.soldOut) === next.soldOut : f[k] === next[k]; });
      if (same) { fabrics.push(f); return; }
      changed.push(f.id);
      fabrics.push(Object.assign({}, f, next));
    });
    var stores = {};
    catalog.stores.forEach(function (s) { stores[s.id] = true; });
    (fresh || []).forEach(function (p, i) {
      if (known[p.id] || !byId[p.id] || !stores[p.store_id]) return;
      changed.push(p.id);
      fabrics.push(KJFabrics.toFabric(p, p.thumb_path ? imageOf(p.thumb_path) : null, 100000 + i));
    });
    if (!changed.length) return null;
    var facets = {};
    Object.keys(catalog.facets).forEach(function (k) {
      facets[k] = catalog.facets[k].map(function (o) { return Object.assign({}, o, { count: count(fabrics, k, o.value) }); });
    });
    return {
      changed: changed,
      catalog: Object.assign({}, catalog, {
        fabrics: fabrics,
        facets: facets,
        categories: catalog.categories.map(function (c) { return Object.assign({}, c, { count: c.id === 'all' ? fabrics.length : count(fabrics, 'category', c.id) }); }),
        stores: catalog.stores.map(function (s) {
          var mine = fabrics.filter(function (f) { return f.storeId === s.id; });
          return Object.assign({}, s, { count: mine.length, minPrice: mine.length ? Math.min.apply(null, mine.map(function (f) { return f.price; })) : s.minPrice });
        }),
      }),
    };
  };

  // 끝까지 읽어요. 중간에 한 번이라도 실패하면 null (일부만 읽고 나머지를 '숨긴 원단'으로 오해하지 않게)
  async function readAll(query) {
    var out = [];
    for (var from = 0; ; from += PAGE) {
      var r = await query().order('id').range(from, from + PAGE - 1);
      if (r.error || !r.data) return null;
      out = out.concat(r.data);
      if (r.data.length < PAGE) return out;
    }
  }

  /** 데이터베이스를 읽어 원단 자료에 얹어요. 못 읽었거나 바뀐 것이 없으면 null */
  KJFabrics.refresh = async function (kj, catalog) {
    if (!kj || !kj.sb) return null;
    var visible = function (columns) { return kj.sb.from('products').select(columns).eq('status', 'visible'); };
    var got = await Promise.all([
      readAll(function () { return visible(NOW_COLUMNS); }),
      readAll(function () { return visible(NEW_COLUMNS).eq('is_demo', false); }),
    ]);
    if (!got[0] || !got[0].length) return null;
    return KJFabrics.apply(catalog, got[0], got[1] || [], function (path) {
      return kj.sb.storage.from('thumbs').getPublicUrl(path).data.publicUrl;
    });
  };

  // ── 가게 정보 (stores 표의 info 칸, 사장님이 상인 센터 '가게 정보'에 적은 것) ──
  var text = function (v) { return typeof v === 'string' ? v.trim() : ''; };
  var list = function (v) { return Array.isArray(v) ? v.map(text).filter(Boolean) : []; };
  /** stores 한 줄 → 가게 카드에 보일 글. 적지 않은 것은 '' (카드가 그 줄을 빼요) */
  KJFabrics.storeInfo = function (row) {
    var i = row && row.info && typeof row.info === 'object' ? row.info : {};
    var zone = text(i.zone), floor = text(i.floor), ho = text(i.ho), open = text(i.open), close = text(i.close);
    var days = list(i.days), etc = text(i.closedEtc);
    return {
      place: zone ? ['서문시장 ' + zone, floor && floor + '층', ho && ho + '호'].filter(Boolean).join(' ') : '',
      hours: open && close ? open + ' ~ ' + close : '',
      closed: [days.length ? days.join('·') + '요일' : '', etc].filter(Boolean).join(', '),
      tel: text(i.tel),
      ways: list(i.ways),
    };
  };
  /** 가게 번호 → 카드에 보일 글. 못 읽으면 {} (카드는 원래 모습 그대로) */
  KJFabrics.loadStoreInfo = async function (kj) {
    if (!kj || !kj.sb) return {};
    var r = await kj.sb.from('stores').select('id, info');
    if (r.error || !r.data) return {};
    var out = {};
    r.data.forEach(function (row) { out[row.id] = KJFabrics.storeInfo(row); });
    return out;
  };

  window.KJFabrics = KJFabrics;
})();
