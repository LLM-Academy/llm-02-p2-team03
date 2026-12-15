/*
 * 배너 에이전트 연결: 에이전트가 올린 current.json(배너)·fabrics.json(원단)을 읽어
 * 웹사이트 첫 화면 슬라이드와 '원단 더보기' 원단 카드로 바꾼다.
 *
 * current.json 모양 ('자동 이미지 생성 에이전트/scripts/site.mjs' 의 bannerData)
 *   { week, searchWord, page, updatedAt,
 *     banners: [{ slot, label, eyebrow, title, titleFont, en{kicker,title}, desc[], pointColor, textSide,
 *                 image | images{left,right}, photos, photoFabric{id,name,store,shown[]} | null (사진 속 실제 원단), memorial, credits, aiLabel{text,title},
 *                 related{materials[], uses[], colors[], patterns[], avoid[], fill[], newOnly}, relatedIds[] }] }
 *   (예전 모양: related 대신 recommendations[], en 없음 → 그 목록과 기본 영어 제목을 쓴다)
 *
 * '원단 더보기' = 배너와 관련된 원단 전부 (2026-12-11 결정: 점수로 고르는 추천은 하지 않음)
 *   관련 = 소재·용도(⑤ 트렌드 칸은 색·무늬도)가 맞는 원단 (새로 들어온 원단 칸은 그 원단들). 가장 잘 맞는 것부터 30개까지 (2026-12-13 밤).
 *   품절·숨김·피할 원단(avoid)은 뺀다. 누를 때마다 원단 자료를 새로 읽어서, 상인이 품절을 누르면 바로 빠진다.
 *   순서는 점수 없이 잘 맞는 묶음부터(relatedOf), 묶음 안에서는 가게를 돌아가며, 회차마다 가게 순서를 한 칸씩 민다.
 *   4개보다 적으면 fill 소재의 비슷한 원단으로 8개까지 채운다. 규칙은 에이전트 scripts/recommend.mjs 와 같다.
 */
window.BannerAgent = (() => {
  'use strict';

  /* ── 원단 견본 그림: 사진이 없는 원단은 색·무늬·소재로 그린다 ─────────────────────────────── */
  const COLOR_HEX = {
    크림: '#eee3c6', 아이보리: '#f2ead8', 화이트: '#f7f5f0', 그린: '#3f6b4a', 레드: '#b3262d',
    네이비: '#26324d', 파스텔: '#e8cdd5', 블루: '#3c63a0', 민트: '#a7d6c3', 브라운: '#6b4a33',
    버건디: '#6e1f2a', 머스타드: '#c9962e', 연두: '#a6c86a', 그레이: '#9a9792', 블랙: '#2a2725',
    베이지: '#d9c6a5', 핑크: '#e7a9b6', 카키: '#6f6a45', 차콜: '#4a4744',
  };
  const FUZZY = ['뽀글이', '극세사', '플리스', '기모', '펠트', '체크 기모'];
  const RIB = ['니트', '얇은 니트', '코듀로이'];

  function hex(name) { return COLOR_HEX[name] || '#cbbfae'; }
  function isLight(h) {
    const n = parseInt(h.slice(1), 16);
    return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) > 170;
  }

  /** CSS background 값. 데이터의 글자는 그대로 넣지 않고, 정해 둔 색·무늬만 쓴다 */
  function swatchBackground(f) {
    const colors = (f.colors || []).map(hex);
    const c1 = colors[0] || '#cbbfae';
    const c2 = colors[1];
    const has = (list, words) => (list || []).some((x) => words.includes(x));
    const pats = f.patterns || [];
    const mats = f.materials || [];
    const shade = 'linear-gradient(135deg, rgba(255,255,255,.16), rgba(0,0,0,.14))';
    const ink = isLight(c1) ? 'rgba(60,40,30,.22)' : 'rgba(0,0,0,.32)';
    const glow = isLight(c1) ? 'rgba(255,255,255,.5)' : 'rgba(255,255,255,.18)';
    let layers;

    if (has(pats, ['체크']) || has(mats, ['체크', '면 체크', '체크 기모'])) {
      const band = c2 ? `${c2}aa` : ink;
      layers = [
        `repeating-linear-gradient(0deg, ${band} 0 16px, transparent 16px 32px)`,
        `repeating-linear-gradient(90deg, ${band} 0 16px, transparent 16px 32px)`,
        `repeating-linear-gradient(0deg, transparent 0 7px, ${glow} 7px 8px, transparent 8px 16px)`,
      ];
    } else if (has(pats, ['스트라이프'])) {
      layers = [`repeating-linear-gradient(90deg, ${c2 || glow} 0 9px, transparent 9px 24px)`];
    } else if (has(pats, ['도트'])) {
      layers = [`radial-gradient(circle, ${c2 || glow} 3.5px, transparent 4px) 0 0 / 20px 20px`];
    } else if (has(pats, ['잔꽃', '플라워', '캐릭터'])) {
      layers = [
        `radial-gradient(circle at 30% 30%, ${c2 || '#e39aa9'} 3px, transparent 4px) 0 0 / 22px 22px`,
        `radial-gradient(circle at 70% 75%, #8fb48a 2.5px, transparent 3.5px) 0 0 / 22px 22px`,
      ];
    } else if (has(pats, ['헤링본'])) {
      layers = [
        `repeating-linear-gradient(45deg, ${ink} 0 2px, transparent 2px 7px) 0 0 / 100% 14px`,
        `repeating-linear-gradient(-45deg, ${ink} 0 2px, transparent 2px 7px) 0 7px / 100% 14px`,
      ];
    } else if (has(pats, ['전통 문양'])) {
      layers = [
        `repeating-linear-gradient(45deg, rgba(201,150,46,.55) 0 2px, transparent 2px 18px)`,
        `repeating-linear-gradient(-45deg, rgba(201,150,46,.55) 0 2px, transparent 2px 18px)`,
      ];
    } else if (has(mats, ['누빔'])) {
      layers = [
        `repeating-linear-gradient(45deg, ${ink} 0 1.5px, transparent 1.5px 24px)`,
        `repeating-linear-gradient(-45deg, ${ink} 0 1.5px, transparent 1.5px 24px)`,
      ];
    } else if (has(mats, FUZZY)) {
      layers = [
        `radial-gradient(circle, ${glow} 1px, transparent 2px) 0 0 / 6px 6px`,
        `radial-gradient(circle, ${ink} 1px, transparent 2px) 3px 3px / 6px 6px`,
      ];
    } else if (has(mats, RIB)) {
      layers = [`repeating-linear-gradient(90deg, ${ink} 0 2px, transparent 2px 8px)`];
    } else {
      layers = [
        `repeating-linear-gradient(0deg, ${ink} 0 1px, transparent 1px 4px)`,
        `repeating-linear-gradient(90deg, ${ink} 0 1px, transparent 1px 4px)`,
      ];
    }
    return [shade, ...layers, c1].join(', ');
  }

  /* ── 원단: 에이전트 원단 → 웹사이트 상품 카드 모양 ─────────────────────────────── */
  const CATEGORY_BY_MATERIAL = [
    ['notions', ['리본', '레이스', '지퍼', '단추']],
    ['bedding', ['누빔', '극세사', '커튼 원단', '방수천']],
    ['linen', ['린넨', '레이온', '거즈', '이중거즈', '시어서커']],
    ['apparel', ['울', '울 혼방', '얇은 니트', '코듀로이', '새틴', '나일론', '한복 원단', '양단', '노방', '뽀글이', '플리스']],
  ];
  function categoryOf(f) {
    if (f.kind === '부자재') return 'notions';
    for (const [cat, words] of CATEGORY_BY_MATERIAL) if ((f.materials || []).some((m) => words.includes(m))) return cat;
    return 'cotton';
  }

  function toCard(f) {
    const mats = [...new Set(f.materials || [])].join('·');
    return {
      id: f.id,
      source: 'agent',
      category: categoryOf(f),
      name: f.name,
      // 실제 원단 데이터(SWATCHON)는 서문시장 가게가 아니라 공급사라 출처를 함께 적는다 (2026-12-12)
      shop: [f.source === 'SWATCHON' ? `SWATCHON ${f.store}` : f.store, f.floor].filter(Boolean).join(' · '),
      spec: [f.widthCm ? `폭 ${f.widthCm}cm` : '', mats, f.thickness].filter(Boolean).join(' · '),
      uses: f.uses || [],
      price: null, // 에이전트 원단 자료에는 가격이 없다 → '가격 문의'
      unit: '1마',
      orders: null,
      addedAt: f.addedAt || '',
      thickness: f.thickness === '중간' ? '보통' : f.thickness,
      widthCm: f.widthCm ?? null,
      badge: f.soldOut ? 'soldout' : (f.kind === '부자재' ? 'notion' : null),
      soldOut: Boolean(f.soldOut),
      image: f.photo || null,
      swatch: swatchBackground(f),
      colors: f.colors || [],
      demo: Boolean(f.demo),
      alt: `${f.name} 원단 견본`,
    };
  }

  /* ── 관련 원단: 배너 에이전트 scripts/recommend.mjs 의 relatedFabrics 와 같은 규칙 ─────────────────────────────── */
  const norm = (x) => String(x).replace(/\s+/g, '');
  const same = (a, b) => { const x = norm(a); const y = norm(b); return x === y || x.includes(y) || y.includes(x); };
  const CYCLE_ANCHOR = Date.UTC(2026, 11, 14);
  function roundOf(week) {
    const t = Date.parse(`${week}T00:00:00Z`);
    return Number.isFinite(t) ? Math.floor(Math.round((t - CYCLE_ANCHOR) / 86400000) / 3) : 0;
  }

  /** 관련 원단 id 와 '왜 관련인지' (점수 아님, 맞은 조건을 그대로 보여 줌). 관련 조건이 없는 배너는 null */
  function relatedOf(b, items, week) {
    const rq = b && b.related;
    if (!rq || b.memorial) return null;
    // 원단 쪽이 조건을 품을 때만 (recommend.mjs covers 와 같음)
    const covers = (q, v) => { const x = norm(q); const y = norm(v); return x === y || y.includes(x); };
    // 빈 글자 조건은 무시 (모든 원단과 맞아 버림, recommend.mjs relatedQuery 와 같음)
    const firstHit = (qs, vs) => (qs || []).find((q) => norm(q || '') && (vs || []).some((v) => covers(q, v)));
    const newSet = new Set(b.relatedIds || []);
    const why = {};
    // 배너 에이전트 recommend.mjs 의 relatedTier 와 같은 규칙 (2026-12-13 다시 정함)
    // 0: 소재·무늬 + (용도 또는 색)  1: 소재·무늬만  2: 용도+색  3: 용도만  4: 색만  5: 채우기(fill, 4개 미만일 때만)
    const tier = {};
    const rank = {};
    const avoid = (rq.avoid || []).filter((a) => norm(a || ''));
    // 한 글자 말('울')은 이름이 아니라 소재로만 비교 (recommend.mjs avoided 와 같음)
    const avoided = (f) => avoid.some((a) => [...(norm(a).length > 1 ? [f.name] : []), ...(f.materials || [])].some((v) => v && same(a, v)));
    const ok = items.filter((f) => {
      if (!f || !f.id || f.hidden || f.soldOut || avoided(f)) return false;
      if (rq.newOnly) { if (!newSet.has(f.id)) return false; why[f.id] = '새로 들어온 원단'; tier[f.id] = 0; rank[f.id] = 0; return true; }
      const m = firstHit(rq.materials, f.materials);
      const u = firstHit(rq.uses, f.uses);
      const p = firstHit((rq.patterns || []).filter((x) => !['무지', '솔리드', '민무늬'].includes(norm(x))), f.patterns); // 무지는 무늬가 아님
      const c0 = firstHit(rq.colors, f.colors);
      const c = c0 && (m || p || u || rq.colorAlone !== false) ? c0 : null; // ① 행사 색은 순서만: 색만 맞는 원단은 넣지 않음 (recommend.mjs 와 같음, 2026-12-14)
      const strong = m || p;
      const fl = !strong && !u && !c ? firstHit(rq.fill, f.materials) : null;
      if (!strong && !u && !c && !fl) return false;
      tier[f.id] = strong && (u || c) ? 0 : strong ? 1 : u && c ? 2 : u ? 3 : c ? 4 : 5;
      // 같은 묶음 안에서는 맞은 조건(소재·무늬·용도·색)이 많은 원단이 앞 (recommend.mjs relatedHits 와 같음)
      if (tier[f.id] !== 5) tier[f.id] = tier[f.id] * 10 + (4 - [m, p, u, c].filter(Boolean).length);
      // 같은 자리 안에서는 문구에 적힌 소재끼리 번갈아 (recommend.mjs relatedRank·mix 와 같음)
      const mi = (rq.materials || []).findIndex((q) => norm(q || '') && (f.materials || []).some((v) => covers(q, v)));
      rank[f.id] = mi < 0 ? 9 : Math.min(mi, 9);
      why[f.id] = fl ? `비슷한 ${fl} 원단` : [c ? `${c} 색` : '', m ? `소재 ${m}` : '', p ? `${p} 무늬` : '', u ? `${u}용` : ''].filter(Boolean).join(' · ') + ' 원단';
      return true;
    });
    const n0 = (list) => {
      const byStore = new Map();
      for (const f of [...list].sort((a, c) => a.id.localeCompare(c.id))) {
        const k = f.store || '';
        if (!byStore.has(k)) byStore.set(k, []);
        byStore.get(k).push(f);
      }
      const stores = [...byStore.keys()].sort((a, c) => a.localeCompare(c));
      const n = stores.length;
      const shift = n ? ((roundOf(week) % n) + n) % n : 0;
      const order = [...stores.slice(shift), ...stores.slice(0, shift)].map((k) => byStore.get(k));
      const out = [];
      for (let i = 0; order.some((l) => l[i]); i++) for (const l of order) if (l[i]) out.push(l[i].id);
      return out;
    };
    const keys = [...new Set(ok.map((f) => tier[f.id]).filter((t) => t !== 5))].sort((a, c) => a - c);
    const mix = (list) => {
      const lanes = [...new Set(list.map((f) => rank[f.id]))].sort((a, c) => a - c).map((r) => n0(list.filter((f) => rank[f.id] === r)));
      const out = [];
      for (let i = 0; lanes.some((l) => l[i]); i++) for (const l of lanes) if (l[i]) out.push(l[i]);
      return out;
    };
    const ids = keys.flatMap((t) => mix(ok.filter((f) => tier[f.id] === t))).slice(0, 30); // MAX_RELATED 30
    if (ids.length < 4) ids.push(...n0(ok.filter((f) => tier[f.id] === 5)).slice(0, 8 - ids.length)); // FILL_MIN 4 · FILL_UPTO 8
    return { ids, why };
  }

  /* ── 배너: current.json 한 칸 → 첫 화면 슬라이드 ─────────────────────────────── */
  function safeColor(c) { return /^#[0-9a-fA-F]{3,8}$/.test(c || '') ? c : '#8a2d2d'; }
  function url(base, rel) { return rel ? new URL(rel, new URL(base, location.href)).href : null; }

  /* 큰 영어 제목: 에이전트가 정해 둔 표(자동 이미지 생성 에이전트/scripts/english.mjs)에서 골라 보낸다.
     예전 배너처럼 en 이 없으면 아래 기본 표로 채운다 (판매 말은 넣지 않는다) */
  const EN_TITLE = {
    holiday: { kicker: 'Seasonal Days', title: 'Celebrate Handmade' },
    season: { kicker: 'Winter Fabric', title: 'Winter Warmth' },
    diy: { kicker: 'Weekend Project', title: 'Make Something Cozy' },
    baby: { kicker: 'Gentle on Skin', title: 'Soft for Little Ones' },
    trend: { kicker: 'Trend Report', title: 'Color of the Season' },
    search: { kicker: 'Seomun Market', title: 'Most Loved Fabrics' },
    new: { kicker: 'Fresh from the Shop', title: 'Just Arrived' },
  };
  function englishOf(b, week) {
    if (b.memorial) return null;
    if (b.en && typeof b.en.title === 'string' && b.en.title.trim()) return { kicker: String(b.en.kicker || ''), title: b.en.title.trim() };
    const m = /^\d{4}-(\d{2})-(\d{2})/.exec(String(week || ''));
    const month = m ? Number(m[1]) : 0;
    if (b.slot === 'holiday' && month === 12 && Number(m[2]) <= 25) return { kicker: 'Handmade Holiday', title: 'Merry Christmas' };
    if (b.slot === 'season' && month) {
      const ko = [, '겨울', '겨울', '봄', '봄', '봄', '여름', '여름', '여름', '가을', '가을', '가을', '겨울'][month];
      return { 겨울: EN_TITLE.season, 봄: { kicker: 'Spring Fabric', title: 'Spring Bloom' }, 여름: { kicker: 'Summer Fabric', title: 'Summer Breeze' }, 가을: { kicker: 'Autumn Fabric', title: 'Autumn Layers' } }[ko];
    }
    return EN_TITLE[b.slot] || null;
  }

  /**
   * 사진 속 실제 원단을 더보기 맨 앞에 놓는다 (2026-12-15: 배너 사진을 사이트의 실제 원단으로 만듦).
   * matched: 배너 조건에 맞은 원단 수(ids 앞쪽). extra: 조건에 맞아 들어온 원단이 아니라 따로 얹은 것 → 개수·광고 묶음에서는 뺀다
   */
  function photoFirst(ids, matched, photoId) {
    if (!photoId) return { ids, extra: false };
    return { ids: [photoId, ...ids.filter((id) => id !== photoId)], extra: !ids.slice(0, matched).includes(photoId) };
  }

  /**
   * 넓은 AI 사진(16:5)을 작은 틀에 넣을 때 보여 줄 쪽 (object-position). 사진은 배치(look)마다 글 자리를 비우고 그려서,
   * 가운데로 자르면 물건이 잘린다 → 물건을 둔 쪽으로. 배너 에이전트 scripts/text_room.mjs 의 LOOK_ROOMS 와 같은 쪽 (2026-12-15)
   * center·centercard 는 가운데가 비어 있고 물건이 양옆에 있어서 한쪽(오른쪽)을 보여 준다
   */
  const WIDE_FOCUS = { right: '0% 50%', card: '0% 50%', left: '100% 50%', leftcard: '100% 50%', center: '100% 50%', centercard: '100% 50%' };
  function wideFocus(look) { return WIDE_FOCUS[look] || '50% 50%'; }

  /** 아기 배너 목록: 사진이 검정·차콜뿐인 원단은 뒤로 (2026-12-15: 아기 벨루어 배너 둘째 자리에 블랙 플리스가 나오던 것). 순서만 바꾼다 */
  function softFirst(slot, list) {
    if (slot !== 'baby') return list;
    const dark = (f) => { const c = String(f.dbColor || '').split('·').filter(Boolean); return c.length > 0 && c.every((x) => x === '블랙' || x === '차콜'); };
    return [...list.filter((f) => !dark(f)), ...list.filter(dark)];
  }

  /** 배너 사진을 만들 때 정한 실제 원단 번호. 정한 배너는 사진도 동그라미도 이 원단이다 (2026-12-15 사용자 "똑같이 되도록") */
  function photoFabricId(b) {
    const p = b && b.photoFabric;
    return p && p.id ? p.id : null;
  }

  /**
   * 화면에 보여 줄 배너 사진. 원단을 정한 배너는 그 원단을 보고 그린 사진(shown)만 남긴다.
   * 하나도 안 남으면 모두 null → main.js 가 그 원단의 실제 사진을 보여 준다
   */
  function ownPhotos(b) {
    const own = photoFabricId(b) ? (b.photoFabric.shown || []) : null;
    const photos = Object.entries(b.photos && typeof b.photos === 'object' ? b.photos : {}).filter(([k, v]) => /^[a-c]$/.test(k) && v && (!own || own.includes(`photo-${k}`)));
    return {
      image: b.image && (!own || own.includes('main')) ? b.image : null,
      images: b.images && !own ? b.images : null, // 좌우 두 장은 찾아온 사진이라 정한 원단이 아니다
      photos: photos.length ? Object.fromEntries(photos) : null,
    };
  }

  /**
   * 실제 원단 없이 글로만 그린 예전 배너에 눈으로 골라 둔 '사진과 가장 비슷한 원단' (data/banner-basis.json 의 similar).
   * 같은 회차·같은 제목일 때만: 다시 만들어 사진이 바뀐 칸에는 쓰지 않는다
   */
  function similarFabricId(b, fill, week) {
    const x = fill && fill.week === week && fill.similar ? fill.similar[b.slot] : null;
    return x && x.title === b.title && !photoFabricId(b) ? x.id : null;
  }

  function toSlide(b, base, cards, items, week) {
    // 새 모양(related) 이 있으면 관련 원단(잘 맞는 30개까지), 옛 모양(recommendations) 이면 그 목록
    const rel = relatedOf(b, items, week);
    const recs = b.memorial ? [] : (b.recommendations || []);
    const recIds = rel ? rel.ids : recs.map((r) => r.fabricId);
    const why = rel ? rel.why : Object.fromEntries(recs.map((r) => [r.fabricId, r.reason]));
    const own = ownPhotos(b);
    const credits = own.image || own.images ? Object.values(b.credits || {}).filter((c) => c && c.photographer) : [];
    return {
      source: 'agent',
      slot: b.slot,
      label: b.label || '',
      theme: 'light',
      eyebrow: b.eyebrow || '',
      en: englishOf(b, week),
      titleLines: [String(b.title || '')],
      titleFont: b.titleFont === 'serif' ? 'serif' : 'sans',
      descLines: [].concat(b.desc || []).filter(Boolean),
      pointColor: safeColor(b.pointColor),
      textSide: own.images ? 'center' : (b.textSide === 'left' ? 'left' : 'right'),
      image: url(base, own.image),
      // 웹사이트 배너 디자인용 사진 세트 { a, b, c } (에이전트 design_photos 단계). 없는 자리는 기본 사진
      photos: own.photos ? Object.fromEntries(Object.entries(own.photos).map(([k, v]) => [k, url(base, v)])) : null,
      images: own.images ? { left: url(base, own.images.left), right: url(base, own.images.right) } : null,
      memorial: Boolean(b.memorial),
      // 배너 배치 (에이전트 text_room.mjs 가 회차마다 정함, 7장이 모두 다름). 없으면 main.js 가 같은 규칙으로 정한다
      look: typeof b.look === 'string' ? b.look : null,
      round: roundOf(week),
      ai: { text: (b.aiLabel && b.aiLabel.text) || 'AI 생성', title: (b.aiLabel && b.aiLabel.title) || '이 배너는 AI로 만들었어요' },
      credits: credits.map((c) => ({ name: c.photographer, source: c.source || '', url: /^https:\/\//.test(c.url || '') ? c.url : '' })),
      swatchLabel: rel ? '이 배너와 관련된 원단' : '이 배너 추천 원단',
      swatches: recIds.map((id) => cards[id]).filter((c) => c && !c.soldOut).slice(0, 4),
      more: recIds.length || rel ? { ids: recIds, reasons: why, title: b.title, related: Boolean(rel), banner: b } : null,
    };
  }

  /* ── 사진 위·아래에 같이 그려진 흰 띠 잘라 내기 (2026-12-15: ⑦ 가방 사진 아래쪽) ── */
  /**
   * 흰 띠가 위·아래 몇 줄인지. 진짜 흰 벽·흰 천을 자르지 않게, 줄 전체가 하얗고 그 안쪽 줄은 갑자기 하얗지 않을 때만.
   * data: RGBA 값. 높이의 2% 보다 얇거나 30% 보다 두꺼우면 띠로 보지 않는다
   */
  function blankEdges(data, w, h) {
    const white = (y) => {
      let n = 0;
      for (let x = 0; x < w; x += 1) { const i = (y * w + x) * 4; if (data[i] > 238 && data[i + 1] > 238 && data[i + 2] > 238) n += 1; }
      return n / w;
    };
    const run = (at) => {
      let n = 0;
      while (n < h && white(at(n)) > 0.97) n += 1;
      if (n < h * 0.02 || n > h * 0.3) return 0;
      return white(at(Math.min(h - 1, n + 2))) < 0.3 ? n : 0; // n + 2: 경계 줄은 반쯤 섞인 색일 수 있다
    };
    return { top: run((n) => n), bottom: run((n) => h - 1 - n) };
  }
  /** 띠가 있으면 잘라 낸 사진의 주소(blob:), 없거나 읽지 못하면 null */
  function trimPhoto(src) {
    return new Promise((resolve) => {
      const im = new Image();
      im.crossOrigin = 'anonymous';
      im.onerror = () => resolve(null);
      im.onload = () => {
        try {
          const w = im.naturalWidth; const h = im.naturalHeight;
          const c = document.createElement('canvas');
          const g = c.getContext('2d', { willReadFrequently: true });
          c.width = 96; c.height = h; // 가로만 줄여서 본다 (세로는 줄 수가 정확해야 함)
          g.drawImage(im, 0, 0, 96, h);
          const e = blankEdges(g.getImageData(0, 0, 96, h).data, 96, h);
          if (!e.top && !e.bottom) { resolve(null); return; }
          const top = e.top ? e.top + 3 : 0; // 경계의 번진 줄까지
          const bottom = e.bottom ? e.bottom + 3 : 0;
          c.width = w; c.height = h - top - bottom;
          g.drawImage(im, 0, -top);
          c.toBlob((b) => resolve(b ? URL.createObjectURL(b) : null), 'image/jpeg', 0.93);
        } catch { resolve(null); }
      };
      im.src = src;
    });
  }

  /* ── 읽기 ─────────────────────────────── */
  async function getJson(href, timeoutMs) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(href, { cache: 'no-cache', signal: ctrl.signal });
      return res.ok ? await res.json() : null;
    } catch {
      return null; // 파일로 열었거나, 아직 올린 배너가 없거나, 연결이 안 될 때
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * 배너와 원단을 읽는다. 쓸 만한 배너가 하나도 없으면 null (→ 기본 슬라이드)
   * @returns {Promise<null | {week, updatedAt, searchWord, slides, cards}>}
   */
  // 큰 사진이 없어도(검수에서 떨어짐·무료 양 끝) 잡지형 디자인이 있는 칸은 디자인 사진·기본 사진으로 보여 준다
  // (2026-12-11 점검: 큰 사진이 빠진 칸이 웹사이트에서 사라져, 승인한 미리보기와 달라졌음)
  const hasDesign = (slot) => Boolean(window.BANNER_DESIGNS && window.BANNER_DESIGNS[slot]);
  const usableBanners = (current) => (current && Array.isArray(current.banners) ? current.banners : [])
    .filter((b) => b && b.title && (b.image || b.images || hasDesign(b.slot)));
  const fabricItems = (data) => (Array.isArray(data) ? data : (data && Array.isArray(data.items) ? data.items : []));

  /**
   * sources: 배너 묶음 주소들. 앞에서부터 시도해서 배너가 있는 첫 곳을 쓴다.
   * fabricsUrls: 원단 자료 주소들({base} = 고른 배너 주소). 앞에서부터 시도.
   */
  let lastFabrics = null;
  async function readFabrics(root, fabricsUrls, timeoutMs, fresh = false) {
    for (const tpl of fabricsUrls) {
      let href = new URL(tpl.replace('{base}', root), location.href).href;
      if (fresh) href += (href.includes('?') ? '&' : '?') + 't=' + Date.now(); // 누를 때마다 '지금' 재고
      const items = fabricItems(await getJson(href, timeoutMs)); // 올린 묶음에 없으면 html 이 와서 건너뛴다
      // 원단 사진(fabric-photos/<원단코드>.jpg)은 fabrics.json 이 있는 곳 기준 주소로 바꾼다 (2026-12-12: 실제 원단 사진)
      if (items.length) return items.map((f) => (f && f.photo && !/^(https?:|data:)/.test(f.photo) ? { ...f, photo: new URL(f.photo, href).href } : f));
    }
    return [];
  }

  /**
   * '원단 더보기'를 누른 순간: 원단 자료를 새로 읽어 관련 원단을 다시 고른다 (품절이 바로 빠짐).
   * 못 읽으면 null → 처음 읽은 목록을 그대로 쓴다.
   */
  async function relatedNow(more) {
    if (!more || !more.related || !lastFabrics) return null;
    const { root, fabricsUrls, timeoutMs, week } = lastFabrics;
    const items = await readFabrics(root, fabricsUrls, timeoutMs, true);
    if (!items.length) return null;
    const cards = {};
    for (const f of items) if (f && f.id && !f.hidden) cards[f.id] = toCard(f);
    const rel = relatedOf(more.banner, items, week);
    return rel ? { ids: rel.ids, reasons: rel.why, cards } : null;
  }

  async function load({ sources = [], fabricsUrls = ['{base}fabrics.json'], timeoutMs = 5000 }) {
    if (new URLSearchParams(location.search).get('banner') === 'off') return null;
    let root = null;
    let current = null;
    for (const base of [].concat(sources).filter(Boolean)) {
      const r = new URL(base, location.href).href;
      const data = await getJson(new URL('current.json', r).href, timeoutMs);
      if (usableBanners(data).length) { root = r; current = data; break; }
    }
    if (!current) return null;
    const banners = usableBanners(current);

    const items = await readFabrics(root, fabricsUrls, timeoutMs);
    lastFabrics = { root, fabricsUrls, timeoutMs, week: current.week };
    const cards = {};
    for (const f of items) if (f && f.id && !f.hidden) cards[f.id] = toCard(f);
    // 원단 자료를 못 읽었으면: 추천 이유만이라도 보여 주는 빈 카드
    for (const b of banners) {
      for (const r of b.recommendations || []) {
        if (!cards[r.fabricId] && !items.length) {
          cards[r.fabricId] = { ...toCard({ id: r.fabricId, name: `추천 원단 ${r.fabricId}`, colors: [], materials: [] }), shop: '가게 정보는 상인에게 문의', spec: '' };
        }
      }
    }
    return {
      source: root,
      week: current.week,
      updatedAt: current.updatedAt,
      searchWord: current.searchWord,
      fabricsLoaded: items.length > 0,
      slides: banners.map((b) => toSlide(b, root, cards, items, current.week)),
      cards,
    };
  }

  return { blankEdges, trimPhoto, load, relatedNow, swatchBackground, relatedOf, photoFirst, photoFabricId, ownPhotos, similarFabricId, softFirst, wideFocus }; // relatedOf: 배너 에이전트 시험이 같은 규칙인지 비교할 때 씀
})();
