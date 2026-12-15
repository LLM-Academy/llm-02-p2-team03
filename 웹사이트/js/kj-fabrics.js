/*
 * 큰장이음 첫 화면의 원단 목록을 DB(Supabase products·stores)에서 읽어요 (전역 KJFabrics)
 *
 * js/main.js 가 이 파일을 써요. DB를 읽지 못하면(설정 없음·연결 실패) null 을 돌려주고,
 * 첫 화면은 예전처럼 js/data.js 의 시연용 원단을 보여 줘요.
 * index.html 에서 kj-client.js 다음, main.js 앞에 불러와요.
 */
(function () {
  'use strict';

  var SHOP = '/api/shop';
  var COLUMNS = 'id,store_id,name,width_cm,sell_unit_ma,min_ma,price_per_ma,material,thickness,color,uses,pattern,blend,tags,in_stock,thumb_path,created_at';
  // 사진이 없는 상품은 색 이름에 맞는 바탕색을 보여 줘요
  var SWATCH = {
    '화이트': '#f7f5f0', '아이보리': '#f2ede1', '크림': '#f3ead6', '오트밀': '#e3d9c6', '베이지': '#e6d7bf', '연핑크': '#f3d3dc',
    '연노랑': '#f6e9a9', '카키': '#8a8a5c', '민트': '#bfe3d3', '그레이': '#bfbfbf', '세이지 그린': '#a9b8a0', '차콜': '#555555',
    '하늘색': '#c5d6ee', '네이비': '#1f3358', '블랙': '#222222',
  };
  var LINEN_LIKE = ['린넨', '라미', '레이온', '리오셀', '모달'];

  var KJFabrics = {};

  // 종류 칩(js/data.js 의 CATEGORIES)에 맞춰요. 한 원단이 여러 종류에 들 수 있어요.
  KJFabrics.categoriesOf = function (p) {
    var uses = p.uses || [];
    var out = [];
    if (p.material === '면') out.push('cotton');
    if (LINEN_LIKE.indexOf(p.material) !== -1) out.push('linen');
    if (uses.indexOf('옷') !== -1 || uses.indexOf('아기 옷') !== -1) out.push('apparel');
    if (uses.indexOf('커튼') !== -1 || uses.indexOf('침구') !== -1) out.push('bedding');
    return out;
  };

  var maText = function (n) { return String(n) + '마'; };

  // DB 한 줄 → 첫 화면 카드 모양 (js/data.js 의 FABRICS 와 같은 칸)
  KJFabrics.toCard = function (p, storeName, imageUrl) {
    var first = String(p.color || '').split('·')[0];
    return {
      id: p.id, source: 'db', name: p.name, shop: storeName || '',
      spec: ['폭 ' + p.width_cm + 'cm', p.blend || p.material, p.thickness].filter(Boolean).join(' · '),
      price: p.price_per_ma, unit: maText(p.sell_unit_ma), orders: null, addedAt: p.created_at || '',
      thickness: p.thickness, widthCm: p.width_cm, badge: null, event: false,
      image: imageUrl || null, swatch: SWATCH[first] || '#e9dfd0', alt: p.name + ' 원단',
      uses: p.uses || [], categories: KJFabrics.categoriesOf(p),
      keywords: [p.material, p.color, p.pattern, p.blend].concat(p.tags || []).filter(Boolean).join(' '),
      soldOut: p.in_stock === false, minMa: Number(p.min_ma), sellUnitMa: Number(p.sell_unit_ma),
    };
  };

  function mix(text) {
    var h = 2166136261;
    for (var i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return h >>> 0;
  }

  // 기본 순서: 사진 있는 원단 먼저, 그 안에서는 가게를 돌아가며 한 개씩 (같은 자료면 늘 같은 순서)
  KJFabrics.order = function (cards) {
    var lanes = {};
    cards.slice().sort(function (x, y) { return mix(x.id) - mix(y.id) || (x.id < y.id ? -1 : 1); }).forEach(function (c) {
      var k = (c.image ? '0' : '1') + c.shop;
      (lanes[k] = lanes[k] || []).push(c);
    });
    var out = [];
    ['0', '1'].forEach(function (photo) {
      var keys = Object.keys(lanes).filter(function (k) { return k.charAt(0) === photo; }).sort();
      for (var i = 0, more = true; more; i++) {
        more = false;
        keys.forEach(function (k) { if (lanes[k][i]) { out.push(lanes[k][i]); more = true; } });
      }
    });
    return out;
  };

  // 보이는 상품 전부를 카드로. 읽지 못하면 null (첫 화면은 시연용 원단을 그대로 보여 줘요)
  KJFabrics.load = async function (kj) {
    if (!kj || !kj.sb) return null;
    var got = await Promise.all([
      kj.sb.from('stores').select('id,name'),
      kj.sb.from('products').select(COLUMNS).eq('status', 'visible').order('id').limit(2000),
    ]);
    if (got[0].error || got[1].error || !got[1].data || !got[1].data.length) return null;
    var nameOf = {};
    (got[0].data || []).forEach(function (s) { nameOf[s.id] = s.name; });
    var thumbs = kj.sb.storage.from('thumbs');
    return KJFabrics.order(got[1].data.map(function (p) {
      var url = p.thumb_path ? thumbs.getPublicUrl(p.thumb_path).data.publicUrl : null;
      return KJFabrics.toCard(p, nameOf[p.store_id], url);
    }));
  };

  // 장바구니 응답(GET·PUT /api/shop/cart) → { 상품 번호: 담은 마 수 }
  KJFabrics.cartMap = function (view) {
    var out = {};
    ((view && view.items) || []).forEach(function (l) { if (l.product) out[l.product.id] = l.qtyMa; });
    return out;
  };

  // 처음 담으면 최소 수량, 이미 담았으면 판매 단위만큼 더해요
  KJFabrics.nextQty = function (card, now) {
    return now > 0 ? now + (card.sellUnitMa || 1) : (card.minMa || card.sellUnitMa || 1);
  };

  // 로그인한 사람과 그 사람의 찜·장바구니. 로그인 전이면 null. 손님이 아니면 찜·장바구니는 비어 있어요.
  KJFabrics.account = async function (kj) {
    if (!kj || !kj.ready) return null;
    var user = await kj.user();
    if (!user) return null;
    if (user.role !== 'customer') return { role: user.role, liked: [], cart: {} };
    var got = await Promise.all([kj.api(SHOP + '/likes'), kj.api(SHOP + '/cart')]);
    return { role: user.role, liked: (got[0] && got[0].productIds) || [], cart: KJFabrics.cartMap(got[1]) };
  };

  KJFabrics.setLike = function (kj, id, on) {
    return kj.api(SHOP + '/likes/' + encodeURIComponent(id), undefined, on ? 'PUT' : 'DELETE');
  };

  KJFabrics.setCart = function (kj, id, qtyMa) {
    return kj.api(SHOP + '/cart/' + encodeURIComponent(id), { qtyMa: qtyMa }, 'PUT');
  };

  window.KJFabrics = KJFabrics;
})();
