/*
 * 큰장이음 배너 디자인 (칸마다 하나씩)
 * - 다른 쇼핑몰 배너는 '느낌'만 참고하고, 구성은 원단 가게 소재로 새로 짠다:
 *   원단 꼬리표, 핑킹가위 테두리, 줄자, 식서(원단 가장자리) 글씨띠, 가게 도장, 패턴 종이, 단추, 입고 상자.
 * - 배너 에이전트의 글(제목·설명·추천 원단)은 그대로 쓰고, 제목을 크게 배너의 중심 글씨로 쓴다.
 * - 배너에 적는 원단은 배너 에이전트가 고른 그 배너의 관련 원단(실제 원단 데이터)이다 (2026-12-12).
 *   에이전트 원단을 못 읽었을 때만 웹사이트 시연용 원단(data/products.json · stores.json, fabrics 의 상품 번호)을 쓴다.
 *   지금은 팀 시연용 가상 원단 18개. 실제 원단 데이터로 바꾸고 상품에 image(원단 사진 주소)가 있으면
 *   배너의 '사진 속 원단' 견본과 색 칩이 그 사진으로 바뀐다. 사진(photos)도 그 원단으로 다시 만들면 된다.
 * - 판은 1920×860 비율. 위치는 %, 크기는 cqw(배너 너비의 1%)라서 화면이 줄어도 같은 모양.
 * - 사진은 모두 AI로 만든 것. 배너 에이전트가 회차마다 그린 사진 세트(slide.photos {a,b,c})가 있으면 그것을,
 *   없는 자리는 기본 사진(images/banner-design)을 쓴다. 에이전트 사진일 때 원단 목록은 그 배너의 원단(slide.swatches)으로.
 *   'AI 생성' 표시는 그대로 보인다.
 * - 휴대폰(760px 이하)에서는 main 사진 한 장 + 글.
 */
window.BANNER_DESIGNS = (() => {
  const IMG = 'images/banner-design/';
  const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ── 원단 데이터 → 견본 그림 ─────────────────────────────── */
  const COLOR = {
    아이보리: '#f3ecdc', 화이트: '#fbfbf9', 오트밀: '#d9ccb5', 연핑크: '#f3d2d0', 연노랑: '#f5e6a6', 베이지: '#d8c3a0',
    카키: '#7b7a4c', 민트: '#a9dccb', 그레이: '#a2a19d', '세이지 그린': '#a3b49a', 차콜: '#3d3d40', 크림: '#f2e9d3', 하늘색: '#bcd8ee', 네이비: '#24324a',
  };
  function swatchCss(p) {
    if (!p) return '#ddd';
    if (p.swatchBg && !p.image) return p.swatchBg;
    if (p.image) return `center/cover url("${p.image}")`;
    const [c1, c2] = String(p.color || '').split('·').map((c) => COLOR[c.trim()] || '#d8d2c8');
    if (p.pattern === '줄무늬') return `repeating-linear-gradient(90deg, ${c1} 0 22%, ${c2 || '#fff'} 22% 34%)`;
    if (p.pattern === '도트') return `radial-gradient(circle, #fff 18%, transparent 20%) 0 0/34% 34%, ${c1}`;
    if (p.pattern === '꽃무늬') return `radial-gradient(circle, #e58e8e 14%, transparent 16%) 0 0/40% 40%, radial-gradient(circle, #8fb08a 10%, transparent 12%) 20% 20%/40% 40%, ${c1}`;
    if (p.pattern === '레이스') return `radial-gradient(circle, transparent 30%, rgba(0,0,0,.08) 32%, transparent 36%) 0 0/30% 30%, ${c1}`;
    return c1;
  }
  // '사진 속 원단' 메모: 원단 이름 · 색 · 가게 (데이터에서)
  /* ── 지금 그리는 배너(에이전트 사진 세트가 있으면 그 사진과 그 배너 원단) ─────────────────────────────── */
  let CUR = null;
  const agentPhotos = () => Boolean(CUR && CUR.photos && Object.keys(CUR.photos).length);
  // 기본 사진 이름 → 사진 세트 자리: r-holiday-a → a, r-search-2 → b, r-new → a
  const slotKey = (name) => ({ 1: 'a', 2: 'b', 3: 'c' }[name.slice(-1)] || (/-[abc]$/.test(name) ? name.slice(-1) : 'a'));
  const photo = (name) => (CUR && CUR.photos && CUR.photos[slotKey(name)]) || `${IMG}${name}.jpg`;
  // 배너 원단: 에이전트가 고른 그 배너의 관련 원단(실제 원단 데이터)이 있으면 늘 그것을 쓴다.
  // (2026-12-12 사용자 요청: 기본 사진일 때도 실제 원단으로. 그래서 제목은 '사진 속 원단' 대신 '이 배너의 원단')
  // 에이전트 원단이 없을 때(배너 에이전트를 못 읽음)만 웹사이트 시연용 원단(ids)으로.
  const realFabrics = () => Boolean(CUR && CUR.swatches && CUR.swatches.length);
  function fabricItems(ids, data) {
    if (realFabrics()) {
      return CUR.swatches.map((c) => ({ name: c.name, color: (c.colors || []).join('·'), store: c.shop, image: c.image, swatchBg: c.swatch, isDemo: c.demo }));
    }
    return ids.map((id) => data.product(id)).filter(Boolean);
  }

  function fabricNote(style, ids, data, { dark = false, short = false } = {}) {
    const items = fabricItems(ids, data);
    if (!items.length) return '';
    const demo = items.some((p) => p.isDemo);
    const li = items.map((p) => `<li><i style="background:${esc(swatchCss(p))}"></i>${esc(p.name)}${short ? '' : `<em>${esc(p.color)}${p.store ? ` · ${esc(p.store)}` : ''}</em>`}</li>`).join('');
    return `<div class="d-abs d-fabnote${dark ? ' is-dark' : ''}" style="${style}"><b>${realFabrics() ? '이 배너의 원단' : '사진 속 원단'}</b><ul>${li}</ul>${demo ? '<small>시연용 가상 데이터</small>' : ''}</div>`;
  }

  // 입고 송장: 보낸 곳·받는 곳 + 원단 목록(데이터에서)
  function packingList(style, ids, data) {
    const items = fabricItems(ids, data);
    const li = items.map((p) => `<li><i style="background:${esc(swatchCss(p))}"></i>${esc(p.name)}</li>`).join('');
    return `<div class="d-abs d-label" style="${style}">
      <p class="d-label-row"><span><small>FROM</small>대구 서문시장</span><span><small>TO</small>내 작업실</span></p>
      <p class="d-label-head"><small>입고 원단 ${items.length}종</small></p>
      <ul>${li}</ul>
      ${items.some((p) => p.isDemo) ? '<small class="d-label-demo">시연용 가상 데이터</small>' : ''}
      <p class="d-barcode"></p>
    </div>`;
  }

  /* ── 원단 가게 소재 ─────────────────────────────── */
  // 핑킹가위로 자른 테두리 (사방 톱니)
  function pinked(teeth = 22, depth = 1.6) {
    const pts = [];
    const side = (f) => { for (let i = 0; i <= teeth; i++) pts.push(f(i / teeth, i % 2)); };
    side((t, o) => `${(t * 100).toFixed(2)}% ${o ? depth : 0}%`);
    side((t, o) => `${100 - (o ? depth : 0)}% ${(t * 100).toFixed(2)}%`);
    side((t, o) => `${(100 - t * 100).toFixed(2)}% ${100 - (o ? depth : 0)}%`);
    side((t, o) => `${o ? depth : 0}% ${(100 - t * 100).toFixed(2)}%`);
    return `clip-path:polygon(${pts.join(',')})`;
  }
  const ph = (name, style, cls = '', extra = '') => `<figure class="d-ph ${cls}" style="${style}${extra ? ';' + extra : ''}"><img src="${photo(name)}" alt="" loading="lazy"></figure>`;
  const box = (style, inner = '', cls = '') => `<div class="d-abs ${cls}" style="${style}">${inner}</div>`;
  // 원단 꼬리표
  const tag = (style, top, bottom) => `<div class="d-abs d-tag" style="${style}"><i class="d-tag-hole"></i><b>${esc(top)}</b><span>${esc(bottom)}</span></div>`;
  // 식서 글씨띠 (원단 가장자리에 찍힌 글씨와 색 점)
  const selvedge = (style, dots, dark = false) => {
    const unit = `<span>SEOMUN MARKET · 큰장이음 · DAEGU</span>${dots.map((c) => `<i style="background:${c}"></i>`).join('')}`;
    return `<div class="d-abs d-selvedge${dark ? ' is-dark' : ''}" style="${style}">${unit.repeat(6)}</div>`;
  };
  // 가게 도장
  let stampN = 0;
  const stamp = (style, ring, center, color) => {
    const id = `d-stamp-${++stampN}`;
    return `<svg class="d-abs d-stamp" style="${style}" viewBox="0 0 120 120" aria-hidden="true">
      <defs><path id="${id}" d="M60 60 m-43 0 a43 43 0 1 1 86 0 a43 43 0 1 1 -86 0"/></defs>
      <circle cx="60" cy="60" r="56" fill="none" stroke="${color}" stroke-width="3"/>
      <circle cx="60" cy="60" r="32" fill="none" stroke="${color}" stroke-width="1.4"/>
      <text font-size="11" letter-spacing="2.2" fill="${color}"><textPath href="#${id}">${esc(ring)}</textPath></text>
      <text x="60" y="66" text-anchor="middle" font-size="17" font-weight="800" fill="${color}">${esc(center)}</text>
    </svg>`;
  };
  const note = (style, text, cls = '') => `<div class="d-abs d-note ${cls}" style="${style}">${text}</div>`;
  const vertical = (style, text) => `<div class="d-abs d-vertical" style="${style}">${text}</div>`;
  const star = (style, color) => `<svg class="d-abs" style="${style}" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 0 C11 7 13 9 20 10 C13 11 11 13 10 20 C9 13 7 11 0 10 C7 9 9 7 10 0Z" fill="${color}"/></svg>`;
  const button = (style, color) => `<svg class="d-abs" style="${style}" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="19" fill="${color}"/><circle cx="20" cy="20" r="14" fill="none" stroke="rgba(0,0,0,.12)" stroke-width="1.4"/><g fill="rgba(0,0,0,.22)"><circle cx="16" cy="16" r="2.2"/><circle cx="24" cy="16" r="2.2"/><circle cx="16" cy="24" r="2.2"/><circle cx="24" cy="24" r="2.2"/></g></svg>`;

  const designs = {
    // ① 행사: 원단으로 싼 선물 — 꽉 찬 사진, 세로 글, 꼬리표 단 플리스 견본, 연말 도장
    holiday: {
      layout: 'holiday', tone: 'light', main: IMG + 'r-holiday-a.jpg', solid: '#f4ece0', bg: '#f4ece0',
      fabrics: ['P011', 'P007', 'P017'],
      html: (s, d) =>
        ph('r-holiday-a', 'right:0;top:0;width:50%;height:100%') +
        vertical('left:42.6%;top:5%', '올해의 마지막 선물은<br><em>원단</em>으로') +
        ph('r-holiday-b', 'left:40.5%;top:57%;width:16%;height:38%;transform:rotate(-5deg)', 'd-shadow', pinked(24, 1.5)) +
        tag('left:39%;top:54%;transform:rotate(-16deg)', s.label || '행사', 'No.12') +
        stamp('left:88%;top:76%;width:9%;transform:rotate(-10deg)', '연말 원단 · 큰장이음 · 서문시장 · ', '12월', '#f4ece0') +
        star('left:41%;top:4%;width:1.3%', '#b8893f') + star('left:57.5%;top:90%;width:1.1%', '#9b1c2e') +
        fabricNote('left:6%;top:86%;width:35%', ['P011', 'P007', 'P017'], d, { short: true }),
    },
    // ② 계절: 왼쪽 진한 단색 판에 글 + 오른쪽 핑킹 사진 세 장, 판 아래 식서 띠
    season: {
      layout: 'season', tone: 'dark', main: IMG + 'r-season-a.jpg', solid: '#2f4a3a', bg: 'linear-gradient(90deg, #2f4a3a 0 46%, #f4ecdc 46% 100%)',
      fabrics: ['P018', 'P016', 'P017'],
      html: (s, d) =>
        note('left:5.4%;top:8%', 'Winter Fabric — warm &amp; brushed', 'is-serif is-light') +
        selvedge('left:0;top:93%;width:46%;height:4.6%', ['#e9c46a', '#d98b5f', '#f4ecdc', '#9cb6a4'], true) +
        ph('r-season-a', 'left:48.5%;top:4%;width:28%;height:92%', 'd-shadow', pinked(30, 1)) +
        ph('r-season-b', 'left:78%;top:4%;width:20.5%;height:45%', 'd-shadow', pinked(22, 1.4)) +
        ph('r-season-c', 'left:78%;top:51%;width:20.5%;height:45%', 'd-shadow', pinked(22, 1.4)) +
        fabricNote('left:5.4%;top:85%;width:39%', ['P018', 'P016', 'P017'], d, { dark: true, short: true }),
    },
    // ③ DIY: 패턴 종이 위 — 줄자, 원형 재단 조각, 시접 메모
    diy: {
      layout: 'diy', tone: 'light', main: IMG + 'r-diy-a.jpg', solid: '#f3efe6', bg: '#f3efe6',
      fabrics: ['P009'],
      html: (s, d) => '<div class="d-dotgrid"></div>' +
        box('left:0;top:3%;width:100%;height:4.6%', '', 'd-measure') +
        ph('r-diy-a', 'left:44.5%;top:14%;width:32%;aspect-ratio:1', 'is-round is-cut') +
        note('left:75.2%;top:12%', '✂', 'is-scissor') +
        note('left:58%;top:90%', '시접 1cm 남기고 동그랗게 자르기', 'is-ko') +
        ph('r-diy-b', 'left:78%;top:19%;width:20%;height:62%;transform:rotate(4deg)', 'd-shadow', pinked(18, 1.6)) +
        note('left:79%;top:9.5%', '재료 준비', 'is-ko') +
        fabricNote('left:78%;top:86%;width:20%', ['P009'], d),
    },
    // ④ 아기: 크림 바탕, 둥근 사진 두 장을 실 땀으로 잇고 단추를 흩뿌림
    baby: {
      layout: 'baby', tone: 'light', main: IMG + 'r-baby-a.jpg', solid: '#fbf1e4', bg: '#fbf1e4',
      fabrics: ['P004', 'P009', 'P001'],
      html: (s, d) =>
        `<svg class="d-abs d-thread" style="left:44%;top:4%;width:54%;height:92%" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="M2 22 C 20 2, 30 42, 48 32 S 80 72, 98 62" fill="none" stroke="#e5a49c" stroke-width="2" stroke-dasharray="7 6" vector-effect="non-scaling-stroke"/></svg>` +
        ph('r-baby-a', 'left:43.5%;top:3%;width:31%;aspect-ratio:1', 'is-round is-rim d-shadow') +
        ph('r-baby-b', 'left:71.5%;top:33%;width:26%;aspect-ratio:1', 'is-round is-rim d-shadow') +
        button('left:41%;top:76%;width:4%', '#f4c6be') + button('left:92%;top:8%;width:3.2%', '#cfe6da') + button('left:76%;top:5%;width:2.4%', '#f6d993') + button('left:63%;top:86%;width:2.6%', '#f4c6be') +
        fabricNote('left:6%;top:86%;width:40%', ['P004', 'P009', 'P001'], d, { short: true }),
    },
    // ⑤ 트렌드: 이번 철 색 — 위 식서 띠, 데이터에서 뽑은 색 칩, 길게 자른 원단, 큰 사진
    trend: {
      layout: 'trend', tone: 'light', main: IMG + 'r-trend-a.jpg', solid: '#ffffff', bg: '#ffffff',
      fabrics: ['P006', 'P010', 'P008', 'P012'],
      html: (s, d) => {
        const chips = fabricItems(['P006', 'P010', 'P008', 'P012'], d)
          .map((p) => `<div><i style="background:${esc(swatchCss(p))}"></i><b>${esc(p.color)}</b><span>${esc(p.name)}</span></div>`).join('');
        return selvedge('left:0;top:0;width:100%;height:5.5%', ['#24324a', '#a2a19d', '#7b7a4c', '#3d3d40'], true) +
          `<div class="d-abs d-chips" style="left:42%;top:13%;width:10.5%;height:76%">${chips}</div>` +
          ph('r-trend-b', 'left:54%;top:13%;width:8%;height:76%', 'd-shadow', pinked(30, 3)) +
          ph('r-trend-a', 'left:63.5%;top:5.5%;width:36.5%;height:94.5%') +
          note('left:42%;top:7%', 'this season’s palette', 'is-serif');
      },
    },
    // ⑥ 많이 찾는 원단: 번호표 — 위에 사진, 아래 떼는 순위 표(원단 이름)
    search: {
      layout: 'search', tone: 'dark', main: IMG + 'r-search-1.jpg', solid: '#2b2420', bg: '#2b2420',
      fabrics: ['P009', 'P007', 'P008'],
      html: (s, d) => '<div class="d-quilt"></div>' +
        [['r-search-1', 39.5, 1, 'P009', '누빔 조끼'], ['r-search-2', 59.5, 2, 'P009', '누빔 가방'], ['r-search-3', 79.5, 3, 'P007', '원단 묶음']].map(([img, x, n, id, what], i) => {
          const p = realFabrics() ? (fabricItems([], d)[i] || null) : d.product(id);
          if (realFabrics()) what = '';
          return `<div class="d-abs d-ticket" style="left:${x}%;top:${5 + i * 3}%;width:19%;height:${90 - i * 3}%">
            <figure class="d-ph"><img src="${photo(img)}" alt="" loading="lazy"></figure>
            <div class="d-stub"><b>${n}</b><span>위</span><em>${what ? `${esc(what)}<br>` : ''}${esc(p ? p.name : '')}</em></div>
          </div>`;
        }).join('') +
        note('left:5.4%;top:10%', '이번 주 손님들이 가장 많이 찾았어요', 'is-ko is-light') +
        fabricNote('left:5.4%;top:87%;width:32%', ['P009', 'P007', 'P008'], d, { dark: true, short: true }),
    },
    // ⑦ 새 원단: 입고 상자 — 크라프트 포장지, 테이프, 송장, 입고 도장
    new: {
      layout: 'new', tone: 'light', main: IMG + 'r-new.jpg', solid: '#dcc7a6', bg: '#dcc7a6',
      fabrics: ['P001', 'P005', 'P004', 'P006', 'P009', 'P011', 'P007', 'P008', 'P016'],
      html: (s, d) => '<div class="d-kraft"></div>' +
        ph('r-new', 'left:41%;top:4%;width:42%;height:92%', 'is-boxed d-shadow') +
        box('left:38.6%;top:5%;width:8%;height:4.2%;transform:rotate(-38deg)', '', 'd-ptape') +
        box('left:77.6%;top:88%;width:8%;height:4.2%;transform:rotate(-38deg)', '', 'd-ptape') +
        packingList('left:81%;top:6%;width:17.5%;transform:rotate(2.5deg)', ['P001', 'P005', 'P004', 'P006', 'P009', 'P011', 'P007', 'P008', 'P016'], d) +
        stamp('left:39.5%;top:60%;width:9.5%;transform:rotate(-12deg)', '서문시장 입고 · 큰장이음 · NEW · ', '입고', '#b3352a'),
    },
  };
  // 그리는 동안 CUR 에 지금 배너를 둔다. main(휴대폰 사진)도 사진 세트 a 가 있으면 그것
  for (const des of Object.values(designs)) {
    const draw = des.html;
    des.html = (s, d) => { CUR = s; try { return draw(s, d); } finally { CUR = null; } };
    des.mainOf = (s) => (s && s.photos && s.photos.a) || des.main;
  }
  return designs;
})();
