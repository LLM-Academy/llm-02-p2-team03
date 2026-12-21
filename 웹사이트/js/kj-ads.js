/* 큰장이음 — 광고 가게를 첫 화면 어디에 보여 줄지 (2026-12-15 사용자 결정)
 *   - 오늘 광고 중인 가게는 서버 /api/ads 가 알려 준다 (관리자 화면에서 넣으면 바로).
 *   - 가게마다 이번 회차 배너(ad.slot, 3일마다 다른 배너)가 정해져 있다. 그 배너 목록에 그 가게 원단이 있으면 그 배너에,
 *     없으면 다음 배너들 중 비어 있고 그 가게 원단이 맞는 배너에, 그것도 없으면 남은 빈 배너 아무 데나(loose, 2026-12-17 사용자),
 *     빈 배너도 없으면 '가게 둘러보기' 맨 앞(front)에.
 *   - 배너 사진을 그린 원단이 그 가게 것인 배너가 있으면 그 배너가 먼저 (2026-12-15 사용자: 사진 속 원단도 광고 가게 원단이게).
 *     배너 에이전트(scripts/ad_photo.mjs)도 이 파일의 place 로 칸을 정해서, 광고 중인 가게의 원단으로 사진을 그린다.
 *   - 배너를 만들 때 광고 가게를 정해 적어 둔 배너(made)는 적힌 대로 (2026-12-15: 3일마다 꼭 다른 배너로 가게 에이전트가 지난 회차를 보고 나눈다)
 *   - ⑥ '손님이 많이 찾는 원단'(search)에는 광고를 넣지 않는다.
 *   - 관리자 화면 '가게 고르기'에는 광고 중이거나 곧 시작하는 가게를 빼고 보여 준다 (openStores, 2026-12-15 사용자).
 *   - 광고 기간은 한 달 (monthEnd). 관리자 화면이 끝나는 날을 채울 때 쓴다.
 * 브라우저에서는 window.KJAds, 시험(node)에서는 module.exports.
 */
(function (root) {
  'use strict';

  var AD_SLOTS = ['holiday', 'season', 'diy', 'baby', 'trend', 'new']; // api/_ads.mjs 와 같은 순서
  var PER_BANNER = 3; // 한 배너에 그 가게 원단 몇 개까지 앞에 놓나

  /** 새로 광고를 넣을 수 있는 가게: 광고 중이거나 시작 전인 광고가 없는 가게만. ads 는 /api/ads?view=admin 의 목록 */
  function openStores(stores, ads) {
    return (stores || []).filter(function (s) {
      return !(ads || []).some(function (a) { return a.storeId === s.id && (a.active || a.upcoming); });
    });
  }

  /** 오늘 광고 중인 가게. 서버가 없거나 실패하면 광고 없이 */
  function load(fetchFn) {
    var f = fetchFn || (typeof fetch === 'function' ? fetch : null);
    if (!f) return Promise.resolve({ today: null, round: 0, ads: [] });
    return f('/api/ads', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) { return d && Array.isArray(d.ads) ? d : { today: null, round: 0, ads: [] }; })
      .catch(function () { return { today: null, round: 0, ads: [] }; });
  }

  /**
   * ads: [{ storeId, seat, slot, ... }], slots: [{ slot, ids, matched }] (지금 첫 화면 배너와 그 목록), storeOf(id) → 가게 id
   *   made: 배너를 만들 때 정해 둔 광고 가게 id (없으면 null)
   *   photo: 배너 사진을 그린 실제 원단 (없거나 AI가 상상해서 그린 사진이면 null)
   *   matched: 목록 앞에서 몇 개가 배너 조건에 맞는 원단인지 (뒤는 '비슷한 원단'으로 채운 것 → 광고 원단으로 쓰지 않음, 리뷰 2026-12-15)
   *   anyOf(slot, storeId) → 그 가게의 팔고 있는 원단 id 들. 주면 주제에 맞는 원단이 없는 가게도 남은 빈 배너에 둔다(loose)
   *     2026-12-17 사용자: 관리자 화면에서 광고를 넣으면 바로 나오게. loose 광고는 '이 배너에 맞는 원단'이라고 말하지 않는다.
   * → { bySlot: { [slot]: { ad, ids, loose? } }, front: [ad] }
   */
  function place(ads, slots, storeOf, anyOf) {
    var lists = {};
    var photos = {};
    var made = {};
    (slots || []).forEach(function (s) {
      if (AD_SLOTS.indexOf(s.slot) < 0) return;
      lists[s.slot] = conditionIds(s.ids, s.matched);
      photos[s.slot] = s.photo || null;
      made[s.slot] = s.made || null;
    });
    var inPhoto = function (slot, storeId) { return Boolean(photos[slot]) && storeOf(photos[slot]) === storeId; };
    var mine = function (slot, storeId) {
      var ids = (lists[slot] || []).filter(function (id) { return storeOf(id) === storeId; });
      if (inPhoto(slot, storeId)) ids = [photos[slot]].concat(ids.filter(function (id) { return id !== photos[slot]; })); // 사진 속 원단이 맨 앞
      return ids.slice(0, PER_BANNER);
    };
    var bySlot = {};
    var left = (ads || []).slice().sort(function (a, b) { return a.seat - b.seat; });
    // 자기 배너(own) 또는 그다음 배너부터 차례로, 비어 있고 조건(fits)이 맞는 배너에 둔다
    var put = function (own, fits) {
      left = left.filter(function (ad) {
        var start = Math.max(0, AD_SLOTS.indexOf(ad.slot));
        for (var k = own ? 0 : 1; k < (own ? 1 : AD_SLOTS.length); k++) {
          var slot = own ? ad.slot : AD_SLOTS[(start + k) % AD_SLOTS.length];
          if (bySlot[slot] || !fits(slot, ad.storeId)) continue;
          bySlot[slot] = { ad: ad, ids: mine(slot, ad.storeId) };
          return false;
        }
        return true;
      });
    };
    var matches = function (slot, storeId) { return mine(slot, storeId).length > 0; };
    var planned = function (slot, storeId) { return made[slot] === storeId && matches(slot, storeId); };
    put(true, planned);   // 0) 배너를 만들 때 이 가게로 정해 둔 배너
    put(false, planned);
    put(true, inPhoto);   // 1) 자기 배너 사진이 그 가게 원단
    put(false, inPhoto);  // 2) 다른 배너 사진이 그 가게 원단 (배너를 그린 뒤에 넣은 광고)
    put(true, matches);   // 3) 자기 배너 조건에 맞는 원단이 있음
    put(false, matches);  // 4) 다른 배너 조건에 맞는 원단이 있음
    // 5) 맞는 배너가 없는 가게: 자기 배너부터 남은 빈 배너에. 아기 배너는 다른 자리가 없을 때만 (아기 옷에 안 맞는 원단일 수 있어서)
    if (anyOf) {
      left = left.filter(function (ad) {
        var ids = [];
        var start = Math.max(0, AD_SLOTS.indexOf(ad.slot));
        var slot = AD_SLOTS.slice(start).concat(AD_SLOTS.slice(0, start))
          .sort(function (a, b) { return (a === 'baby') - (b === 'baby'); })
          .filter(function (s) { return lists[s] && !bySlot[s]; })[0];
        if (slot) ids = anyOf(slot, ad.storeId).slice(0, PER_BANNER);
        if (!ids.length) return true;
        bySlot[slot] = { ad: ad, ids: ids, loose: true };
        return false;
      });
    }
    return { bySlot: bySlot, front: left };
  }

  /**
   * 배너 동그라미 맨 앞과 설명 칸에 보여 줄 원단 { id, kind } | null (2026-12-15 사용자: 여기에도 광고 가게 원단이 나오게)
   *   photo: { id, kind } 사진 속 원단(drawn·real) 또는 사진과 비슷한 원단(like), ad: { storeId, ids } | null
   *   'like' 는 AI가 상상해서 그린 사진이라 어느 가게 원단도 아니다 → 광고 가게 원단으로 바꿔 보여 준다(kind 'ad').
   *   실제 원단을 보고 그린 사진은 다른 가게 원단이어도 그대로 둔다 (사진과 설명이 어긋나지 않게. 다음 회차부터 광고 가게 원단으로 그린다)
   */
  function lead(photo, ad, storeOf) {
    if (!ad || !ad.ids || !ad.ids.length) return photo || null;
    if (photo && (photo.kind !== 'like' || storeOf(photo.id) === ad.storeId)) return photo;
    return { id: ad.ids[0], kind: 'ad' };
  }

  /** place 결과 → { 광고 번호: 지금 나오는 배너 칸, 배너에 못 들어갔으면 'front' } (관리자 화면 표시용) */
  function whereOf(placed) {
    var out = {};
    Object.keys(placed.bySlot).forEach(function (slot) { out[placed.bySlot[slot].ad.id] = slot; });
    placed.front.forEach(function (ad) { out[ad.id] = 'front'; });
    return out;
  }

  /** 목록에서 배너 조건에 맞는 원단만 (matched 를 모르면 모두) */
  function conditionIds(ids, matched) {
    var list = ids || [];
    return typeof matched === 'number' ? list.slice(0, Math.max(0, matched)) : list.slice();
  }

  /** '원단 더보기' 맨 앞 광고 묶음: 배너 카드에 보인 원단(shown)부터, 그 가게의 조건에 맞는 원단만 */
  function adGroup(ids, matched, storeId, storeOf, shown) {
    var mine = conditionIds(ids, matched).filter(function (id) { return storeOf(id) === storeId; });
    var first = (shown || []).filter(function (id, i, all) { return mine.indexOf(id) >= 0 && all.indexOf(id) === i; });
    return first.concat(mine.filter(function (id) { return first.indexOf(id) < 0; }));
  }

  /**
   * 배너 제목 아래에 크게 보여 줄 광고 가게 원단 하나 (2026-12-15 사용자: 광고한 가게에 더 이득이 되게)
   * 배너 사진 속 원단이 그 가게 원단이면 그것, 다른 가게 원단이면 쓰지 않고 그 가게의 첫 원단
   */
  function mainFabric(ids, photoId, storeId, storeOf) {
    return photoId && storeOf(photoId) === storeId ? photoId : (ids || [])[0] || '';
  }

  /** 이름 뒤에 을/를 (포근원단을, 한올상회를). 한글로 끝나지 않으면 '을(를)' */
  function withObject(name) {
    var c = String(name || '').charCodeAt(String(name || '').length - 1) - 0xac00;
    return name + (c >= 0 && c < 11172 ? (c % 28 ? '을' : '를') : '을(를)');
  }

  // 배너에서 권이 하는 광고 말 (2026-12-17 사용자: 소개보다 추천하는 광고 느낌으로). 배너 주제에 맞춰 권한다.
  // '제일 싸요·인기 1위·품질 최고'처럼 근거를 대야 하는 말은 쓰지 않는다 (표시광고법 실증 책임)
  var SAY = {
    holiday: '특별한 날엔', season: '이번 계절엔', diy: '직접 만들 땐',
    baby: '아기 옷 만들 땐', trend: '요즘 스타일엔', 'new': '새 원단 찾으신다면',
  };
  function adSay(slot, name) {
    return (SAY[slot] || '원단 찾으신다면') + ' ' + withObject(name) + ' 추천해요!';
  }

  /** 시작한 날부터 한 달이 끝나는 날 (12월 15일 → 1월 14일). 다음 달에 그날이 없으면 그달 마지막 날 */
  function monthEnd(day) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day || '');
    if (!m) return '';
    var last = new Date(Date.UTC(+m[1], +m[2] + 1, 0)).getUTCDate(); // 다음 달 마지막 날
    var end = +m[3] > last ? last : +m[3] - 1;
    return new Date(Date.UTC(+m[1], +m[2], end)).toISOString().slice(0, 10);
  }

  var KJAds = { AD_SLOTS: AD_SLOTS, load: load, place: place, lead: lead, whereOf: whereOf, adGroup: adGroup, mainFabric: mainFabric, withObject: withObject, adSay: adSay, monthEnd: monthEnd, openStores: openStores };
  if (typeof module !== 'undefined' && module.exports) module.exports = KJAds;
  else root.KJAds = KJAds;
})(this);
