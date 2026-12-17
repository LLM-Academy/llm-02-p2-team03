/* 큰장이음 — 상인 센터(/seller/)에 로그인과 실제 견적 화면을 이어요.
 * seller/index.html 은 손대지 않고(스크립트 한 줄만 추가) 이 파일이 덧붙여요.
 *   1) 상인으로 로그인했으면 '견적·주문' 칸의 시연용 예시를 감추고, 실제 견적 화면(/quote/merchant.html)을 그 자리에 넣어요.
 *   2) 로그인 전이면 예시는 그대로 두고 로그인 안내를 보여 줘요.
 *   3) 위쪽 '사장님 화면' 글 옆에 가게 이름과 로그아웃을 넣어요.
 *   4) 주소가 /seller/#quote 이면 '견적·주문' 칸을 바로 열어요.
 *   5) 우리 가게가 광고 중이면 맨 위에서 디자이너 권이 만료까지 며칠 남았는지 알려 줘요. 일주일 안에 끝나면 깜짝 놀라 뛰어와서 연장할지 물어요 (2026-12-15 사용자).
 *      [연장 신청하기]를 누르면 "고마워요"로 바뀌고 관리자 화면에 '연장 신청 있음'으로 보여요.
 *   6) 광고가 없는 가게에는 권이 광고를 권해요. [바로 신청하기]로 가게 이름·전화번호를 적고 결제하면 관리자 화면 '광고 신청서'에 접수돼요. [다음에 볼게요]를 누르면 7일 쉬어요.
 *      관리자가 신청을 승인하면 권이 "관리자가 승인했어요"라고 알려 줘요. [확인했어요]를 누르면 남은 날 안내로 바뀌어요 (2026-12-15 사용자).
 *   7) 상인으로 로그인했으면 '내 상품' 칸에 내 가게의 DB 상품을 보여 줘요 (품절 처리·숨기기는 서버에 저장돼요).
 *   8) 상인으로 로그인했으면 '상품 등록'에서 등록한 원단을 DB에 저장해요 (대표 사진은 thumbs 저장소에 올려요).
 *   9) 영상은 브라우저에서 줄여서(앞 30초, 세로 480 이하) videos 저장소에 올려요. 줄이지 못하면 영상 없이 저장해요.
 *      권은 화면 맨 위 띠에 한 명만 서 있고(js/kj-seller-kwon.js), 5)·6) 은 그 옆 쪽지(#kw-ad)에 나와요. 모양은 css/seller-kwon.css 의 .kb
 *  10) '가게 정보'에서 가게 사진을 바꿔요 (2026-12-15 사용자). 안 넣으면 기본 가게 그림이 보여요.
 *  11) 상인으로 로그인했으면 '가게 정보' 칸에 DB에 저장된 내 가게 정보를 채우고, [가게 정보 저장]은 DB에 저장해요.
 */
(function () {
  'use strict';

  var KJSeller = {};
  var QUOTE_SRC = '/quote/merchant.html?embed=1';
  var LOGIN_URL = '/login/?next=' + encodeURIComponent('/seller/#quote');

  // 로그인 상태에 따라 '견적·주문' 칸에 무엇을 보여 줄지: 'live'(실제 화면) | 'login'(로그인 안내) | 'other'(상인이 아님)
  KJSeller.modeFor = function (user) {
    if (!user) return 'login';
    return user.role === 'merchant' && user.storeId ? 'live' : 'other';
  };

  // ── 내 상품 (DB) ─────────────────────────────────────────
  // 서버의 상품 한 줄 → '내 상품' 카드가 쓰는 값. 숨김이 품절보다 먼저예요.
  KJSeller.toMine = function (p, imgUrl, videoUrl) {
    var t = Date.parse(p.createdAt);
    return {
      db: true, id: p.id, name: p.name, intro: p.intro, blend: p.blend, material: p.material,
      widthCm: p.widthCm, sellUnitMa: p.sellUnitMa, pricePerMa: p.pricePerMa, inStock: p.inStock !== false,
      status: p.status === 'hidden' ? 'hide' : p.inStock === false ? 'out' : 'sale',
      created: isNaN(t) ? 0 : t, img: imgUrl || null, video: videoUrl || null,
    };
  };
  function publicUrl(kj, bucket, path) {
    try {
      if (!path || !kj.sb || !kj.sb.storage) return null;
      var r = kj.sb.storage.from(bucket).getPublicUrl(path);
      return (r && r.data && r.data.publicUrl) || null;
    } catch (e) { return null; }
  }
  function thumbUrl(kj, path) { return publicUrl(kj, 'thumbs', path); }
  function videoUrl(kj, path) { return publicUrl(kj, 'videos', path); }
  // 내 가게 상품 전부(숨긴 것 포함). 서버가 로그인한 상인의 가게 것만 돌려줘요.
  KJSeller.loadMine = async function (kj) {
    var list = await kj.api('/api/products/mine');
    return (Array.isArray(list) ? list : []).map(function (p) { return KJSeller.toMine(p, thumbUrl(kj, p.thumbPath), videoUrl(kj, p.videoPath)); });
  };
  function apply(m, p) {
    var next = KJSeller.toMine(p, m.img, m.video);
    for (var k in next) m[k] = next[k];
    return m;
  }
  KJSeller.setStock = async function (kj, m, inStock) {
    return apply(m, await kj.api('/api/products/' + encodeURIComponent(m.id), { inStock: inStock }, 'PATCH'));
  };
  // 올린 상품의 이름·값·폭·혼용률 고치기 (2026-12-16 점검: 값을 잘못 올려도 고칠 수 없었음)
  // 적은 것 → { patch: 바뀐 것만 } 또는 { error: 사장님께 보일 말 }
  KJSeller.editPatch = function (m, v) {
    var num = function (x) { var t = String(x == null ? '' : x).replace(/[,\s원cm]/g, ''); return /^\d+$/.test(t) ? Number(t) : NaN; };
    var name = String(v.name || '').trim(), price = num(v.price), width = num(v.width), blend = v.blend == null ? null : String(v.blend).trim();
    if (!name) return { error: '원단 이름을 적어 주세요' };
    if (name.length > 60) return { error: '원단 이름은 60자까지 쓸 수 있어요' };
    if (!(price >= 100 && price <= 1000000)) return { error: '1마 값은 100원부터 1,000,000원까지 숫자로 적어 주세요' };
    if (!(width >= 10 && width <= 400)) return { error: '폭은 10cm부터 400cm까지 숫자로 적어 주세요' };
    if (blend !== null && blend.length > 100) return { error: '혼용률은 100자까지 쓸 수 있어요' };
    var patch = {};
    if (name !== m.name) patch.name = name;
    if (price !== m.pricePerMa) patch.pricePerMa = price;
    if (width !== m.widthCm) patch.widthCm = width;
    if (blend !== null && blend !== (m.blend || '')) patch.blend = blend;
    return { patch: patch };
  };
  KJSeller.edit = async function (kj, m, patch) {
    return apply(m, await kj.api('/api/products/' + encodeURIComponent(m.id), patch, 'PATCH'));
  };
  KJSeller.setHidden = async function (kj, m, hidden) {
    return apply(m, await kj.api('/api/products/' + encodeURIComponent(m.id) + '/hide', { hidden: hidden }, 'POST'));
  };
  // ── 상품 등록 (DB) ───────────────────────────────────────
  // 등록 화면의 출처 표시 → 서버가 받는 말
  var SOURCE = { say: '말', see: '영상', ai: '추정', sug: '추정', def: '추정', edit: '직접 확인' };
  var TEXT_KEYS = ['pattern', 'touch', 'sheer', 'stretch', 'blend', 'wash', 'yarn', 'intro'];
  function cut(v) { return Array.from(String(v)).slice(0, 100).join(''); }
  // 등록 화면의 상품 값 → { body: 서버에 보낼 값, missing: 서버에 꼭 있어야 하는데 빈 칸 이름 }
  // 서버는 가격과 마 단위가 있어야 견적을 낼 수 있어서, '가격 문의'와 '롤 단위'는 저장하지 못해요.
  KJSeller.toDraft = function (pr) {
    var missing = [], body = {};
    var unit = typeof pr.sellUnitMa === 'number' && pr.sellUnitMa > 0 && Number.isInteger(pr.sellUnitMa * 2) ? pr.sellUnitMa : null;
    var price = Math.round(Number(pr.pricePerMa));
    var uses = (Array.isArray(pr.uses) ? pr.uses : []).filter(Boolean);
    body.name = cut(pr.name || '새 원단');
    if (Number(pr.widthCm) > 0) body.widthCm = Math.round(Number(pr.widthCm)); else missing.push('폭');
    if (unit) { body.sellUnitMa = unit; body.minMa = unit; } else missing.push('판매 단위(마)');
    if (!pr.priceAsk && price > 0) body.pricePerMa = price; else missing.push('가격');
    if (pr.material) body.material = cut(pr.material); else missing.push('원단 종류');
    if (pr.thickness) body.thickness = pr.thickness; else missing.push('두께');
    if (pr.color) body.color = cut(pr.color); else missing.push('색');
    if (uses.length) body.uses = uses.map(cut); else missing.push('추천 용도');
    TEXT_KEYS.forEach(function (k) { if (pr[k] != null && String(pr[k]).trim() !== '') body[k] = cut(String(pr[k]).trim()); });
    if (typeof pr.fireproof === 'boolean') body.fireproof = pr.fireproof;
    var tags = (Array.isArray(pr.tags) ? pr.tags : []).filter(Boolean).slice(0, 10).map(cut);
    if (tags.length) body.tags = tags;
    body.inStock = pr.inStock !== false;
    var sources = {};
    for (var k in (pr.sources || {})) if (SOURCE[pr.sources[k]]) sources[k] = SOURCE[pr.sources[k]];
    if (Object.keys(sources).length) body.sources = sources;
    return { body: body, missing: missing };
  };
  // 대표 사진(JPEG) 올리기. 실패하면 null(상품은 사진 없이 저장해요).
  async function uploadThumb(kj, blob) {
    try {
      if (!blob || !kj.sb || !kj.sb.storage) return null;
      var slot = await kj.api('/api/products/thumb-url', { ext: 'jpg' });
      var r = await kj.sb.storage.from('thumbs').uploadToSignedUrl(slot.path, slot.token, blob, { contentType: 'image/jpeg' });
      return r && r.error ? null : slot.path;
    } catch (e) { return null; }
  }
  // 줄인 영상 올리기. video 는 { blob, ext }. 실패하면 null(상품은 영상 없이 저장해요).
  async function uploadVideo(kj, video) {
    try {
      if (!video || !video.blob || !kj.sb || !kj.sb.storage) return null;
      var slot = await kj.api('/api/products/video-url', { ext: video.ext });
      var r = await kj.sb.storage.from('videos').uploadToSignedUrl(slot.path, slot.token, video.blob, { contentType: video.ext === 'mp4' ? 'video/mp4' : 'video/webm' });
      return r && r.error ? null : slot.path;
    } catch (e) { return null; }
  }
  // 등록: 사진과 (있으면) 줄인 영상을 올리고 상품을 저장한 뒤 '내 상품' 카드 값으로 돌려줘요. 빈 칸이 있으면 그 이름을 담아 던져요.
  KJSeller.saveProduct = async function (kj, pr, thumbBlob, video) {
    var d = KJSeller.toDraft(pr);
    if (d.missing.length) throw new Error('이 칸을 채워야 저장할 수 있어요: ' + d.missing.join(', '));
    var path = await uploadThumb(kj, thumbBlob);
    if (path) d.body.thumbPath = path;
    var vpath = await uploadVideo(kj, video);
    if (vpath) d.body.videoPath = vpath;
    var row = await kj.api('/api/products', d.body);
    return KJSeller.toMine(row, thumbUrl(kj, row.thumbPath), videoUrl(kj, row.videoPath));
  };

  // ── 영상 줄이기 ──────────────────────────────────────────
  var VIDEO = { maxSeconds: 30, maxHeight: 480, fps: 24, videoBps: 800000, audioBps: 64000 };
  KJSeller.VIDEO = VIDEO;
  // 줄인 크기: 세로 480 이하로 비율을 지키고, 짝수로 맞춰요(코덱이 홀수 크기를 못 받아요).
  KJSeller.videoSize = function (w, h) {
    var k = Math.min(1, VIDEO.maxHeight / Math.min(w, h));
    var even = function (n) { return Math.max(2, Math.floor(n * k / 2) * 2); };
    return { width: even(w), height: even(h) };
  };
  // 이 브라우저가 녹화할 수 있는 형식. mp4 를 먼저 골라요(아이폰에서도 재생돼요). 없으면 null.
  KJSeller.videoFormat = function (isSupported) {
    var list = [['video/mp4;codecs=avc1,mp4a.40.2', 'mp4'], ['video/mp4', 'mp4'], ['video/webm;codecs=vp9,opus', 'webm'], ['video/webm;codecs=vp8,opus', 'webm'], ['video/webm', 'webm']];
    for (var i = 0; i < list.length; i++) if (isSupported(list[i][0])) return { mime: list[i][0], ext: list[i][1] };
    return null;
  };
  // 영상 파일을 다시 녹화해서 줄여요: 화면 밖에서 재생하면서 작은 캔버스에 그리고, 그 캔버스와 소리를 낮은 화질로 녹화해요.
  // 재생 속도 그대로라 영상 길이만큼(최대 30초) 걸려요. → { blob, ext, seconds, trimmed } | 못 줄이면 null.
  // signal.cancelled 가 true 가 되면 멈추고 null.
  KJSeller.compressVideo = function (file, signal) {
    signal = signal || {};
    return new Promise(function (resolve) {
      var fmt = typeof MediaRecorder === 'function' ? KJSeller.videoFormat(function (m) { return MediaRecorder.isTypeSupported(m); }) : null;
      if (!file || !fmt) { resolve(null); return; }
      var url = URL.createObjectURL(file), v = document.createElement('video'), done = false, rec = null, timer = null, actx = null;
      var finish = function (out) {
        if (done) return; done = true;
        clearInterval(timer);
        try { v.pause(); } catch (e) { /* 이미 멈췄어요 */ }
        try { if (actx) actx.close(); } catch (e) { /* 그대로 둬요 */ }
        URL.revokeObjectURL(url);
        resolve(out);
      };
      v.playsInline = true; v.preload = 'auto'; v.src = url;
      v.addEventListener('error', function () { finish(null); });
      v.addEventListener('loadedmetadata', function () {
        try {
          if (!v.videoWidth || !v.videoHeight) { finish(null); return; }
          var size = KJSeller.videoSize(v.videoWidth, v.videoHeight);
          var c = document.createElement('canvas'); c.width = size.width; c.height = size.height;
          var g = c.getContext('2d');
          var stream = c.captureStream(VIDEO.fps);
          // 소리는 스피커로 내보내지 않고 녹화 쪽으로만 보내요. 소리를 못 잡으면 소리 없이 녹화해요.
          try {
            var AC = window.AudioContext || window.webkitAudioContext;
            actx = new AC();
            var dest = actx.createMediaStreamDestination();
            actx.createMediaElementSource(v).connect(dest);
            dest.stream.getAudioTracks().forEach(function (t) { stream.addTrack(t); });
          } catch (e) { v.muted = true; }
          var chunks = [];
          rec = new MediaRecorder(stream, { mimeType: fmt.mime, videoBitsPerSecond: VIDEO.videoBps, audioBitsPerSecond: VIDEO.audioBps });
          rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
          rec.onerror = function () { finish(null); };
          rec.onstop = function () {
            var blob = new Blob(chunks, { type: fmt.ext === 'mp4' ? 'video/mp4' : 'video/webm' });
            var full = isFinite(v.duration) ? v.duration : 0;
            finish(signal.cancelled || !blob.size ? null : { blob: blob, ext: fmt.ext, seconds: Math.min(full || VIDEO.maxSeconds, VIDEO.maxSeconds), trimmed: full > VIDEO.maxSeconds + 0.5 });
          };
          var stop = function () { if (rec && rec.state !== 'inactive') rec.stop(); };
          v.addEventListener('ended', stop);
          // 탭이 뒤에 있어도 돌도록 화면 갱신(rAF)이 아니라 시계로 그려요.
          timer = setInterval(function () {
            if (signal.cancelled) { stop(); return; }
            g.drawImage(v, 0, 0, c.width, c.height);
            if (v.currentTime >= VIDEO.maxSeconds) stop();
          }, 1000 / VIDEO.fps);
          rec.start(1000);
          var p = v.play();
          if (p && p.catch) p.catch(function () { v.muted = true; v.play().catch(function () { stop(); finish(null); }); });
          // 재생이 멈춰 서도 끝없이 기다리지 않아요.
          setTimeout(stop, (VIDEO.maxSeconds + 15) * 1000);
        } catch (e) { finish(null); }
      });
    });
  };
  // 등록 화면이 쓰는 한 건짜리 작업: 분석을 시작할 때 startVideo, 저장할 때 videoReady 를 기다려요. 새로 시작하면 앞의 것은 멈춰요.
  var job = null;
  KJSeller.startVideo = function (file) {
    if (job) job.signal.cancelled = true;
    var signal = { cancelled: false };
    job = { signal: signal, done: KJSeller.compressVideo(file, signal).catch(function () { return null; }) };
  };
  KJSeller.videoReady = function () { return job ? job.done : Promise.resolve(null); };
  KJSeller.dropVideo = function () { if (job) job.signal.cancelled = true; job = null; };

  // ── 가게 정보 (DB) ───────────────────────────────────────
  var SHOP_API = '/api/products/store';
  var SHOP_TEXT = ['name', 'intro', 'zone', 'floor', 'ho', 'open', 'close', 'closedEtc', 'tel'], SHOP_LIST = ['days', 'items', 'ways'];
  // 서버가 받는 칸만, 모양을 맞춰서 (글은 글로, 목록은 목록으로)
  KJSeller.toShop = function (x) {
    var out = {};
    SHOP_TEXT.forEach(function (k) { out[k] = typeof x[k] === 'string' ? x[k].trim() : ''; });
    out.floor = out.floor.replace(/\s*층$/, ''); out.ho = out.ho.replace(/\s*호$/, ''); // '1층', '23호'로 적어도 숫자만 (카드가 층·호를 붙여요)
    SHOP_LIST.forEach(function (k) { out[k] = Array.isArray(x[k]) ? x[k].filter(function (v) { return typeof v === 'string' && v; }) : []; });
    return out;
  };
  KJSeller.loadShop = async function (kj) { return KJSeller.toShop((await kj.api(SHOP_API)) || {}); };
  KJSeller.saveShop = async function (kj, x) { return KJSeller.toShop((await kj.api(SHOP_API, KJSeller.toShop(x), 'PUT')) || {}); };
  KJSeller.shopOn = false; // '가게 정보'가 DB의 내 가게를 보여 주는 중인지 (seller/index.html 이 저장할 곳을 고를 때 봐요)
  function showShop(kj) {
    if (typeof window.kjShop !== 'function') return;
    window.kjShop('loading');
    KJSeller.loadShop(kj).then(function (s) { KJSeller.shopOn = true; window.kjShop(s); })
      .catch(function () { window.kjShop('error'); });
  }

  KJSeller.dbOn = false; // '내 상품'이 DB 목록을 보여 주는 중인지 (seller/index.html 이 안내 글을 고를 때 봐요)
  function showMine(kj) {
    if (typeof window.kjMine !== 'function') return;
    window.kjMine('loading');
    KJSeller.loadMine(kj).then(function (list) { KJSeller.dbOn = true; window.kjMine(list); })
      .catch(function () { window.kjMine('error'); });
  }

  function el(tag, attrs, text) {
    var n = document.createElement(tag);
    for (var k in attrs) n.setAttribute(k, attrs[k]);
    if (text) n.textContent = text;
    return n;
  }

  function showLive(view) {
    ['.mode', '#qsum', '#qfilter', '#qlist'].forEach(function (sel) {
      var x = view.querySelector(sel);
      if (x) x.style.display = 'none'; // 이 화면의 CSS가 display 를 정해 둬서 hidden 만으로는 안 감춰져요
    });
    var frame = el('iframe', { id: 'kj-quote-frame', src: QUOTE_SRC, title: '견적 요청과 주문' });
    frame.style.cssText = 'display:block;width:100%;min-height:70vh;border:0;background:transparent';
    // 안쪽 화면 높이에 맞춰 늘려서 스크롤이 두 겹으로 생기지 않게 해요
    frame.addEventListener('load', function () {
      var fit = function () {
        try { frame.style.height = Math.max(320, frame.contentDocument.body.scrollHeight) + 'px'; frame.style.minHeight = '0'; } catch (e) { /* 그대로 둬요 */ }
      };
      fit();
      try { new ResizeObserver(fit).observe(frame.contentDocument.body); } catch (e) { setInterval(fit, 1500); }
    });
    if (window.KJKwon) window.KJKwon.watchFrame(frame);
    view.appendChild(frame);
  }

  function showNote(view, mode) {
    var note = view.querySelector('.mode');
    if (!note) return;
    note.textContent = mode === 'login'
      ? '아래 요청은 시연용 예시예요. 실제 견적 요청은 상인 계정으로 로그인하면 보여요. '
      : '아래 요청은 시연용 예시예요. 실제 견적 요청은 상인 계정에서만 보여요. ';
    if (mode === 'login') note.appendChild(el('a', { href: LOGIN_URL }, '로그인하기'));
  }

  function showAccount(user) {
    var who = document.querySelector('.shead .who');
    if (!who || !user) return;
    who.textContent = '';
    window.KJ.mountLogout(who, user, '/');
  }

  // 손님 계정으로 들어오면 상인 화면 대신 안내만 보여 줘요 (2026-12-16 사용자: 손님에게도 가게 정보를 적으라고 했음)
  KJSeller.showCustomerGate = function (kj) {
    ['.gnb', '#kw', '.wrap'].forEach(function (sel) {
      var x = document.querySelector(sel);
      if (x) x.style.display = 'none';
    });
    var box = el('section', { id: 'kj-customer-gate', role: 'status', style: 'box-sizing:border-box;width:100%;max-width:560px;margin:56px auto 96px;padding:0 20px;text-align:center' });
    box.append(el('img', { src: '/images/kwon/kwon-sorry.webp', alt: '', style: 'height:180px;width:auto;margin:0 auto 18px;display:block' }));
    box.append(el('h1', { style: 'font-size:30px;margin:0 0 8px' }, '상인 계정으로 보는 화면이에요'));
    box.append(el('p', { style: 'font-size:20px;line-height:1.6;margin:0 0 22px;word-break:keep-all;text-wrap:balance' }, '지금은 손님 계정으로 로그인돼 있어요. 가게를 등록하려면 상인 계정으로 로그인해 주세요.'));
    var row = el('div', { style: 'display:flex;gap:10px;justify-content:center;flex-wrap:wrap' });
    row.append(el('a', { href: '/', class: 'btn', style: 'width:auto;padding:12px 22px;text-decoration:none' }, '손님 화면으로 가기'));
    var sw = el('button', { type: 'button', class: 'btn ghost', style: 'width:auto;padding:12px 22px' }, '로그아웃하고 상인으로 로그인');
    sw.addEventListener('click', function () {
      sw.disabled = true;
      var go = function () { window.location.href = '/login/?next=' + encodeURIComponent('/seller/'); };
      return kj.signOut().then(go, go);
    });
    row.append(sw);
    box.append(row);
    var foot = document.querySelector('footer.foot');
    document.body.insertBefore(box, foot);
    // 내용이 짧아도 맨 아래 칸은 화면 바닥에 붙여요
    Object.assign(document.body.style, { display: 'flex', flexDirection: 'column', minHeight: '100vh' });
    if (foot) foot.style.marginTop = 'auto';
    return box;
  };

  // ── 광고 끝 알림 ─────────────────────────────────────────
  var WEEK = ['일', '월', '화', '수', '목', '금', '토'];
  function dayParts(iso) {
    var y = +String(iso).slice(0, 4), m = +String(iso).slice(5, 7), d = +String(iso).slice(8, 10);
    return { m: m, d: d, w: WEEK[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] };
  }
  var bare = function (name) { return String(name || '').replace(/\s*\(가상\)\s*$/, ''); };
  var dateText = function (iso) { var p = dayParts(iso); return p.m + '월 ' + p.d + '일(' + p.w + ')'; };
  // 권이 하는 말 { title, text }. 광고 중이면 만료까지 며칠 남았는지 늘 알려 줘요
  KJSeller.adLeftText = function (a) {
    if (!a.active) return '광고는 ' + dateText(a.startsOn) + '에 시작해서 ' + dateText(a.endsOn) + '까지예요.';
    return a.daysLeft === 0 ? '광고가 오늘(' + dateText(a.endsOn) + ') 끝나요.' : '광고 만료까지 ' + a.daysLeft + '일 남았어요.';
  };
  KJSeller.adNoticeText = function (n) {
    var left = KJSeller.adLeftText({ active: true, daysLeft: n.daysLeft, endsOn: n.endsOn });
    if (n.asked) return { title: '고마워요, 사장님!', text: '연장 신청을 잘 받았어요. 관리자가 확인하고 연락드릴게요. ' + left };
    return {
      title: '비상, 비상! 광고 연장하시겠어요?',
      text: '사장님, ' + bare(n.storeName) + ' ' + left + (n.daysLeft === 0 ? '' : ' ' + dateText(n.endsOn) + '까지 첫 화면에 나와요.') + ' 연장하시면 한 달 더 소개해 드릴게요.'
    };
  };
  KJSeller.adStatusText = function (storeName, a) {
    if (!a.active) return { title: '곧 광고를 시작해요!', text: '사장님, ' + bare(storeName) + ' ' + KJSeller.adLeftText(a) };
    return { title: KJSeller.adLeftText(a), text: '사장님, ' + bare(storeName) + ' 원단은 제가 첫 화면에서 열심히 소개하고 있어요. 광고는 ' + dateText(a.endsOn) + '까지예요.' };
  };
  KJSeller.adApprovedText = function (storeName, a) {
    return {
      title: '사장님, 관리자가 승인했어요!',
      text: a.active ? bare(storeName) + ' 광고가 시작됐어요. ' + dateText(a.endsOn) + '까지 제가 첫 화면에서 열심히 소개할게요.'
        : bare(storeName) + ' ' + KJSeller.adLeftText(a) + ' 그때부터 제가 첫 화면에서 열심히 소개할게요.'
    };
  };
  var THANKS = { title: '고마워요, 사장님!', text: '결제와 광고 신청이 끝났어요. 관리자가 승인하면 제가 여기서 바로 알려 드릴게요.' };
  var won = function (n) { return Number(n).toLocaleString('ko-KR') + '원'; };

  // ── 권과 말풍선 (권하기·신청하기·만료 안내·비상·고마워요가 같이 써요) ──
  var KWON = '/images/kwon/kwon.webp', KWON_ALERT = '/images/kwon/kwon-alert.webp', KWON_THANKS = '/images/kwon/kwon-thanks.webp';
  function kwonBox(host, cls, label) {
    var box = el('section', { 'class': 'kb ' + cls, 'aria-label': label });
    var kwon = el('img', { 'class': 'kb-fig', src: KWON, alt: '디자이너 권' });
    var bubble = el('div', { 'class': 'kb-bubble' });
    var talk = el('div', { role: 'status' }), more = el('div');
    bubble.append(talk, more);
    box.append(kwon, bubble);
    host.append(box);
    face('basic');
    return {
      box: box,
      say: function (t) {
        talk.replaceChildren(line(t.title, 'kb-t'), line(t.text, 'kb-p'));
      },
      more: function () { more.replaceChildren.apply(more, arguments); },
      thanks: function (t) {
        kwon.setAttribute('src', KWON_THANKS);
        kwon.setAttribute('alt', '두 팔을 들고 기뻐하는 디자이너 권');
        this.say(t);
        more.replaceChildren();
        face('thanks');
      },
      alert: function () {
        kwon.setAttribute('src', KWON_ALERT);
        kwon.setAttribute('alt', '깜짝 놀라 뛰어오는 디자이너 권');
        face('alert');
      },
      hide: function () { box.hidden = true; box.style.display = 'none'; face(null); }
    };
  }
  // 화면 맨 위에 서 있는 권의 표정도 같이 바꿔요: 'basic' | 'alert' | 'thanks' | null(쪽지 없음)
  function face(kind) { if (window.KJKwon) window.KJKwon.ad(kind); }
  function line(text, cls, css) { var p = el('p', cls ? { 'class': cls } : {}); p.append(document.createTextNode(text)); if (css) p.style.cssText = css; return p; }
  function pill(label, main, onClick) {
    var b = el('button', { type: main === 'submit' ? 'submit' : 'button', 'class': main ? 'kb-btn main' : 'kb-btn' });
    b.append(document.createTextNode(label));
    if (onClick) b.addEventListener('click', onClick);
    return b;
  }
  function row() {
    var d = el('div', { 'class': 'kb-row' });
    d.append.apply(d, arguments);
    return d;
  }
  var warn = function (t) { return line(t, '', 'margin:8px 0 0;font-size:19px;font-weight:600;color:#a02a1c'); };

  // 끝나기 7일 안: 권이 깜짝 놀라 뛰어와서 연장할지 물어요. send(action, id) 는 서버에 'ask-extend' 나 'dismiss' 를 보내는 약속(Promise)
  KJSeller.mountAdNotice = function (host, n, send, onDismiss) {
    var k = kwonBox(host, 'kj-ad-notice', '광고 끝 알림');
    if (n.asked) { k.thanks(KJSeller.adNoticeText(n)); return k.box; }
    k.say(KJSeller.adNoticeText(n));
    k.alert();
    var busy = false;
    function act(action) {
      if (busy) return;
      busy = true;
      Promise.resolve().then(function () { return send(action, n.id); }).then(function () {
        if (action === 'dismiss') { k.hide(); if (onDismiss) onDismiss(); return; }
        k.thanks(KJSeller.adNoticeText({ asked: true, daysLeft: n.daysLeft, endsOn: n.endsOn }));
      }, function () {
        k.more(warn('보내지 못했어요. 잠시 뒤 다시 눌러 주세요.'), acts);
      }).then(function () { busy = false; });
    }
    var acts = row(pill('연장 신청하기', true, function () { act('ask-extend'); }), pill('이번엔 괜찮아요', false, function () { act('dismiss'); }));
    k.more(acts);
    return k.box;
  };
  // 광고 중(또는 시작 전): 만료까지 며칠 남았는지
  KJSeller.mountAdStatus = function (host, storeName, a) {
    var k = kwonBox(host, 'kj-ad-status', '우리 가게 광고 안내');
    k.say(KJSeller.adStatusText(storeName, a));
    return k.box;
  };
  // 관리자가 신청을 승인했을 때: 기뻐하는 권이 알려 주고, [확인했어요]를 누르면 onSeen
  KJSeller.mountAdApproved = function (host, storeName, a, onSeen) {
    var k = kwonBox(host, 'kj-ad-approved', '광고 승인 소식');
    k.thanks(KJSeller.adApprovedText(storeName, a));
    k.more(row(pill('확인했어요', true, onSeen)));
    return k.box;
  };
  // 어느 승인까지 봤는지는 이 브라우저에 적어 둬요 (못 적으면 다음에 또 보여요)
  var seenKey = function (storeId) { return 'kj-ad-approved-' + storeId; };
  function approvedNews(d) {
    if (!d.ad || !d.ad.approvedAt) return false;
    try { return window.localStorage.getItem(seenKey(d.storeId)) !== d.ad.approvedAt; } catch (e) { return true; }
  }
  function topHost() {
    var side = document.getElementById('kw-ad'); // 디자이너 권 옆의 광고 쪽지
    if (side) return side;
    var wrap = document.querySelector('.wrap');
    if (!wrap) return null;
    var host = el('div');
    wrap.insertBefore(host, wrap.firstChild);
    return host;
  }
  // 조건이 바뀔 때마다 권이 바뀌게 (2026-12-15 사용자): 처음 열 때, 이 화면으로 돌아올 때, 열어 둔 동안 5분마다 서버에 물어봐요.
  // 달라진 것이 없으면 그대로 둬요 (적던 신청서나 감춘 안내를 건드리지 않게). 못 읽으면 보이던 것을 그대로 둬요
  var AD_CHECK = 5 * 60000;
  KJSeller.watchAd = function (kj, host) {
    var shown = '';
    function check() {
      if (document.hidden) return Promise.resolve();
      return kj.api('/api/ads?view=merchant').then(function (d) {
        var now = d ? JSON.stringify([d.hasAd, d.ad, d.request, d.notice]) : shown;
        if (now === shown) return;
        shown = now;
        host.replaceChildren();
        face(null);
        showAd(kj, d, host);
      }).catch(function () {});
    }
    document.addEventListener('visibilitychange', check);
    window.setInterval(check, AD_CHECK);
    return check();
  };
  function showAd(kj, d, host) {
    var status = function () { KJSeller.mountAdStatus(host, d.storeName, d.ad); };
    if (d.notice) KJSeller.mountAdNotice(host, d.notice, function (action, id) { return kj.api('/api/ads', { action: action, id: id }); }, d.ad ? status : null);
    else if (approvedNews(d)) KJSeller.mountAdApproved(host, d.storeName, d.ad, function () {
      try { window.localStorage.setItem(seenKey(d.storeId), d.ad.approvedAt); } catch (e) { /* 다음에 또 보여요 */ }
      host.replaceChildren();
      status();
    });
    else if (d.ad) status();
    else showAdInvite(kj, d, host);
  }

  // ── 광고 권하기 ─────────────────────────────────────────
  var INVITE_REST = 7 * 86400000; // [다음에 볼게요]를 누르면 이만큼 쉬어요
  var inviteKey = function (storeId) { return 'kj-ad-invite-' + storeId; };
  // 광고 중이거나 시작 전인 광고가 없는 가게에만. d 는 /api/ads?view=merchant 의 답
  KJSeller.shouldInvite = function (d, storage, now) {
    if (!d || d.notice || d.hasAd !== false) return false;
    try { return !(now < Number(storage.getItem(inviteKey(d.storeId)) || 0)); } catch (e) { return true; }
  };
  KJSeller.inviteLater = function (storeId, storage, now) {
    try { storage.setItem(inviteKey(storeId), String(now + INVITE_REST)); } catch (e) { /* 저장을 못 하면 다음에 또 보여요 */ }
  };
  // 권이 광고를 권하고 [바로 신청하기] → 가게 이름·전화번호 → [결제하기] → 토스 결제창 → /pay/success.html.
  // 결제를 마치고 돌아오면 d.request 가 있어서 "고마워요". d = { storeName, request, price },
  // send({ storeName, phone }) 는 신청을 적고 결제창을 여는 약속(Promise). 결제창을 닫으면 실패로 끝나요
  KJSeller.mountAdInvite = function (host, d, send, onLater) {
    var k = kwonBox(host, 'kj-ad-invite', '디자이너 권의 광고 안내');
    function thanks() { k.thanks(THANKS); }
    if (d.request) { thanks(); return k.box; } // 결제까지 마친 신청을 관리자가 보고 있어요
    function invite() {
      k.say({
        title: '사장님, 좋은 원단은 손님 눈에 띄어야죠. 저랑 광고 한번 해 보세요!',
        text: '한 달 동안 큰장이음 첫 화면에서 제가 사장님 가게를 소개해 드려요. 끝나기 1주일 전에는 연장하실지 미리 여쭤볼게요.'
      });
      k.more(row(pill('바로 신청하기', true, form), pill('다음에 볼게요', false, function () { k.hide(); onLater(); })));
    }
    function field(label, attrs) {
      var l = el('label', { 'class': 'kb-field' }), i = el('input', attrs);
      l.append(document.createTextNode(label), i);
      return { label: l, input: i };
    }
    function form() {
      k.say({ title: '광고 신청하기', text: '두 칸을 적고 결제하시면 바로 접수돼요.' });
      var name = field('가게 이름', { type: 'text', name: 'storeName', maxlength: '60', autocomplete: 'organization', required: '' });
      var tel = field('사장님 전화번호', { type: 'tel', name: 'phone', maxlength: '20', autocomplete: 'tel', inputmode: 'tel', placeholder: '예: 010-1234-5678', required: '' });
      name.input.value = bare(d.storeName);
      var msg = el('div', { role: 'alert' }), done = pill('결제하기', 'submit'), f = el('form', { novalidate: '' });
      var p = d.price, small = 'margin:4px 0 0;font-size:18px;color:#544d45';
      f.append(name.label, tel.label, line('전화번호는 광고 안내에만 쓰고 관리자만 볼 수 있어요.', '', small),
        line('한 달 광고비 ' + won(p.total), '', 'margin:14px 0 0;font-size:21px;font-weight:700'),
        line('광고비 ' + won(p.supply) + ' + 부가세 ' + won(p.vat) + ' · 지금은 시험 결제라 실제 돈은 빠져나가지 않아요.', '', small), msg, row(done, pill('취소', false, invite)));
      f.addEventListener('submit', function (e) {
        e.preventDefault();
        if (done.disabled) return;
        var v = { storeName: String(name.input.value).trim(), phone: String(tel.input.value).trim() };
        var bad = !v.storeName ? [name, '가게 이름을 적어 주세요.'] : !KJSeller.phoneOk(v.phone) ? [tel, '전화번호를 다시 확인해 주세요. (예: 010-1234-5678)'] : null;
        if (bad) { msg.replaceChildren(warn(bad[1])); bad[0].input.focus(); return; }
        done.disabled = true;
        msg.replaceChildren();
        Promise.resolve().then(function () { return send(v); }).then(null, function (err) { // 되면 결제 확인 화면으로 넘어가요
          done.disabled = false;
          msg.replaceChildren(warn((err && err.message) || '결제창을 열지 못했어요. 잠시 뒤 다시 눌러 주세요.'));
        });
      });
      k.more(f);
      (name.input.value ? tel : name).input.focus();
    }
    invite();
    return k.box;
  };
  // 서버(api/_ads.mjs cleanPhone)가 다시 확인해요. 여기서는 숫자 9~11자리인지만
  KJSeller.phoneOk = function (v) { return /^[\d\s().-]+$/.test(v) && /^0\d{8,10}$/.test(String(v).replace(/\D/g, '')); };
  // 신청을 서버에 적고(아직 관리자에게 안 보여요) 토스 결제창을 열어요. 금액·주문 번호는 서버가 준 값만 써요
  async function payAd(kj, v) {
    var key = String((window.KJ_CONFIG || {}).tossClientKey || '');
    if (!window.KJToss || key.indexOf('test_') !== 0) throw new Error('결제 설정이 아직 없어요');
    var u = await kj.user();
    var o = await kj.api('/api/ads', { action: 'apply', storeName: v.storeName, phone: v.phone });
    try {
      return await window.KJToss.open({ key: key, customerKey: u.id, amount: o.amount, orderId: o.orderId, orderName: o.orderName });
    } catch (e) {
      if (e && (e.code === 'USER_CANCEL' || e.code === 'PAY_PROCESS_CANCELED')) throw new Error('결제를 취소했어요. 다시 하시려면 [결제하기]를 눌러 주세요.');
      throw e;
    }
  }
  function showAdInvite(kj, d, host) {
    var storage = null;
    try { storage = window.localStorage; } catch (e) { /* 막혀 있으면 없이 */ }
    if (!d.request && !KJSeller.shouldInvite(d, storage, Date.now())) return;
    KJSeller.mountAdInvite(host, d, function (v) { return payAd(kj, v); },
      function () { KJSeller.inviteLater(d.storeId, storage, Date.now()); });
  }

  // ── 가게 사진 ────────────────────────────────────────────
  var PHOTO_API = '/api/ads?view=store-photos';
  // 가운데를 가로 8 : 세로 5 로 자르고 1200x750 까지 줄여요 (첫 화면 가게 카드 모양)
  KJSeller.photoCrop = function (w, h) {
    var cw = Math.min(w, Math.round(h * 8 / 5)), ch = Math.min(h, Math.round(w * 5 / 8));
    var outW = Math.min(1200, cw);
    return { x: Math.round((w - cw) / 2), y: Math.round((h - ch) / 2), w: cw, h: ch, outW: outW, outH: Math.round(outW * 5 / 8) };
  };
  // 사진 파일 → 줄인 JPEG. 다시 그리므로 사진에 들어 있던 촬영 위치 같은 정보는 빠져요
  async function shrinkPhoto(file) {
    var bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    var c = KJSeller.photoCrop(bmp.width, bmp.height);
    var canvas = document.createElement('canvas');
    canvas.width = c.outW; canvas.height = c.outH;
    var g = canvas.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.outW, c.outH);
    g.drawImage(bmp, c.x, c.y, c.w, c.h, 0, 0, c.outW, c.outH);
    return new Promise(function (ok, no) { canvas.toBlob(function (b) { if (b) ok(b); else no(new Error('사진을 줄이지 못했어요')); }, 'image/jpeg', 0.86); });
  }
  KJSeller.saveStorePhoto = async function (kj, blob) {
    var slot = await kj.api(PHOTO_API, { action: 'slot' });
    var r = await kj.sb.storage.from('thumbs').uploadToSignedUrl(slot.path, slot.token, blob, { contentType: 'image/jpeg' });
    if (r && r.error) throw new Error('사진을 올리지 못했어요');
    return slot.url;
  };
  function showStoreImage(url) {
    KJSeller.storeImage = url; // seller/index.html 의 가게 카드가 다시 그릴 때도 이 사진을 써요
    var img = document.getElementById('shop-img');
    if (img) img.src = url;
  }
  // 사진이 없을 때: 첫 화면과 같은 우리 가게 기본 그림, 그것도 없으면(새 가게) 공통 그림
  function showBasicImage(storeId) {
    var url = '/images/stores/' + encodeURIComponent(storeId) + '.jpg', t = new Image();
    t.onload = function () { showStoreImage(url); };
    t.onerror = function () { showStoreImage('/images/stores/default.jpg'); };
    t.src = url;
  }
  function mountStorePhoto(kj, user) {
    var host = document.getElementById('sphoto');
    if (!host) return;
    var note = el('p', { role: 'status' });
    var say = function (t) { note.textContent = t; };
    var file = el('input', { type: 'file', accept: 'image/*', hidden: '' });
    var pick = el('button', { type: 'button', 'class': 'main' }), reset = el('button', { type: 'button' });
    pick.textContent = '가게 사진 바꾸기'; reset.textContent = '기본 그림으로 되돌리기';
    var row = el('div', { 'class': 'row' });
    row.append(pick, reset);
    host.replaceChildren(note, row, file);
    var setHas = function (has) { reset.hidden = !has; say(has ? '손님에게 보이는 우리 가게 사진이에요.' : '아직 올린 사진이 없어서 기본 그림이 보여요.'); };
    var lock = function (on) { pick.disabled = reset.disabled = on; };
    setHas(false);
    showBasicImage(user.storeId);
    lock(true);
    fetch(PHOTO_API, { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
      var url = d && d.photos && d.photos[user.storeId];
      if (url) { showStoreImage(url); setHas(true); }
    }).catch(function () {}).then(function () { lock(false); });
    pick.addEventListener('click', function () { file.click(); });
    file.addEventListener('change', async function () {
      var f = file.files && file.files[0];
      file.value = '';
      if (!f) return;
      lock(true);
      say('사진을 올리는 중이에요…');
      try {
        var blob;
        try { blob = await shrinkPhoto(f); } catch (e) { say('이 사진은 열 수 없어요. JPG나 PNG 사진을 골라 주세요.'); return; }
        showStoreImage(await KJSeller.saveStorePhoto(kj, blob));
        setHas(true);
        say('가게 사진을 바꿨어요. 손님 화면에도 바로 보여요.');
      } catch (e) { say('사진을 바꾸지 못했어요. 잠시 뒤 다시 눌러 주세요.'); } finally { lock(false); }
    });
    reset.addEventListener('click', async function () {
      lock(true);
      try {
        await kj.api(PHOTO_API, { action: 'reset' });
        showBasicImage(user.storeId);
        setHas(false);
      } catch (e) { say('되돌리지 못했어요. 잠시 뒤 다시 눌러 주세요.'); } finally { lock(false); }
    });
  }

  // 손님 문의·견본 신청, 알림 종, 회원 탈퇴 (2026-12-17 사용자 요청: js/kj-talk.js, js/kj-leave.js)
  function mountTalk(kj, u) {
    if (window.KJLeave) window.KJLeave.mount(document.getElementById('leave-box'), kj, u);
    var host = document.getElementById('talk-box');
    if (!window.KJTalk || !host) return;
    window.KJTalk.bell(kj, u, document.querySelector('.sbar'));
    KJSeller.talkBox = window.KJTalk.inbox(host, kj, 's', function (n, all) { if (window.KJKwon) window.KJKwon.set('talk', { n: n, all: all }); });
    KJSeller.talkBox.load();
  }

  function openFromHash() {
    var to = window.location.hash.slice(1);
    if (to !== 'quote' && to !== 'talk') return;
    var a = document.querySelector('#menu a[data-v="' + to + '"]');
    if (a) a.click();
  }

  function start() {
    var view = document.getElementById('v-quote');
    openFromHash();
    window.addEventListener('hashchange', openFromHash);
    var kj = window.KJ;
    var tell = function (mode) { if (typeof window.kjRole === 'function') window.kjRole(mode); }; // AI 분석·마이크는 상인일 때만 켜요 (seller/index.html)
    if (!view || !kj || !kj.ready) { tell('login'); return; } // 설정 전이면 예시 그대로
    kj.user().then(function (u) {
      var mode = KJSeller.modeFor(u);
      tell(mode);
      if (u && u.role === 'customer') { KJSeller.showCustomerGate(kj); showAccount(u); return; }
      if (mode === 'live') {
        showLive(view);
        showMine(kj);
        showShop(kj);
        mountStorePhoto(kj, u);
        mountTalk(kj, u);
        // 광고 중이면 만료까지 남은 날, 끝나기 7일 전부터 비상 알림(서버가 골라 줘요), 광고가 없으면 권하는 말. 못 읽으면 조용히 넘어가요
        var adHost = topHost();
        if (adHost) KJSeller.watchAd(kj, adHost);
      } else showNote(view, mode);
      showAccount(u);
    }).catch(function () { tell('login'); /* 예시 그대로 */ });
  }

  window.KJSeller = KJSeller;
  if (typeof document === 'undefined' || !document.addEventListener) return;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
