import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('../../웹사이트/', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), 'utf8');

function load() {
  const win: any = {};
  vm.runInNewContext(read('js/kj-seller.js'), { window: win });
  return win.KJSeller;
}

test('modeFor: 가게가 있는 상인만 실제 견적 화면, 로그인 전은 로그인 안내, 그 밖은 예시', () => {
  const S = load();
  assert.equal(S.modeFor(null), 'login');
  assert.equal(S.modeFor({ role: 'merchant', storeId: 'S01' }), 'live');
  assert.equal(S.modeFor({ role: 'merchant', storeId: null }), 'other');
  assert.equal(S.modeFor({ role: 'customer' }), 'other');
  assert.equal(S.modeFor({ role: 'admin' }), 'other');
});

test('상인 센터는 로그인 도우미와 kj-seller.js 를 순서대로 불러온다', () => {
  const html = read('seller/index.html');
  const order = ['@supabase/supabase-js@2', '/js/kj-config.js', '/js/kj-client.js', '/js/kj-seller.js'].map(s => html.indexOf(s));
  assert.ok(order.every(i => i > 0), '네 스크립트가 모두 있어야 해요');
  assert.deepEqual([...order].sort((a, b) => a - b), order);
});

test('견적 화면은 embed=1 이면 머리 부분을 감춘다', () => {
  assert.match(read('quote/merchant.js'), /embed=1[\s\S]{0,80}kj-embed/);
  assert.match(read('quote/quote.css'), /\.kj-embed \.q-head \{ display: none; \}/);
  assert.match(read('js/kj-seller.js'), /\/quote\/merchant\.html\?embed=1/);
});

test('toMine: DB 상품 한 줄을 내 상품 카드 값으로 바꾼다 (품절·숨김 상태, 사진 주소, 등록 시각)', () => {
  const S = load();
  const p = { id: 'QL-000001', name: '하늘색 면 거즈', blend: '면 100%', material: '면', widthCm: 140, sellUnitMa: 1, pricePerMa: 12000, inStock: true, status: 'visible', createdAt: '2026-12-15T01:00:00.000Z', thumbPath: 'S01/QL-000001.jpg' };
  const m = S.toMine(p, 'https://x/thumbs/S01/QL-000001.jpg');
  assert.equal(m.db, true);
  assert.equal(m.id, 'QL-000001');
  assert.equal(m.name, '하늘색 면 거즈');
  assert.equal(m.status, 'sale');
  assert.equal(m.img, 'https://x/thumbs/S01/QL-000001.jpg');
  assert.equal(m.created, Date.parse('2026-12-15T01:00:00.000Z'));
  assert.equal(m.pricePerMa, 12000);
  assert.equal(m.widthCm, 140);
  assert.equal(S.toMine({ ...p, inStock: false }, null).status, 'out');
  assert.equal(S.toMine({ ...p, inStock: false, status: 'hidden' }, null).status, 'hide', '숨김이 품절보다 먼저');
  assert.equal(S.toMine({ ...p, createdAt: 'x' }, null).created, 0);
  assert.equal(S.toMine(p, null).img, null);
});

test('loadMine: 상인이면 /api/products/mine 을 읽어 카드 값으로 돌려주고, 사진 주소는 thumbs 저장소에서 만든다', async () => {
  const S = load();
  const calls: string[] = [];
  const kj = {
    api: async (path: string) => { calls.push(path); return [{ id: 'P001', name: '면', inStock: true, status: 'visible' }, { id: 'QL-1', name: '린넨', inStock: true, status: 'visible', thumbPath: 'S01/QL-1.jpg' }]; },
    sb: { storage: { from: (b: string) => ({ getPublicUrl: (p: string) => ({ data: { publicUrl: `https://x/${b}/${p}` } }) }) } },
  };
  const list = await S.loadMine(kj);
  assert.deepEqual(calls, ['/api/products/mine']);
  assert.deepEqual(list.map((m: any) => [m.id, m.img]), [['P001', null], ['QL-1', 'https://x/thumbs/S01/QL-1.jpg']]);
});

test('setStock·setHidden: 서버에 보내고, 돌아온 상품으로 카드 값을 바꾼다', async () => {
  const S = load();
  const calls: any[] = [];
  const kj = { api: async (path: string, body: any, method?: string) => { calls.push([path, JSON.parse(JSON.stringify(body)), method ?? 'POST']); return { id: 'QL-1', name: '린넨', inStock: body.inStock ?? true, status: body.hidden ? 'hidden' : 'visible' }; } };
  const m = S.toMine({ id: 'QL-1', name: '린넨', inStock: true, status: 'visible' }, 'u');
  await S.setStock(kj, m, false);
  assert.equal(m.status, 'out');
  assert.equal(m.img, 'u', '사진은 그대로');
  await S.setHidden(kj, m, true);
  assert.equal(m.status, 'hide');
  assert.deepEqual(calls, [['/api/products/QL-1', { inStock: false }, 'PATCH'], ['/api/products/QL-1/hide', { hidden: true }, 'POST']]);
});

const PAGE_PRODUCT = {
  name: '아이보리 20수 면', widthCm: 110, sellUnitMa: 0.5, minMa: 0.5, pricePerMa: 5000, priceAsk: false,
  material: '면', thickness: '보통', uses: ['옷'], color: '아이보리', pattern: null, touch: '부드러움', sheer: null, stretch: null,
  blend: '면 100%', fireproof: null, inStock: true, wash: null, yarn: '20수', intro: null, tags: ['사계절'],
  sources: { material: 'say', color: 'see', thickness: 'ai', intro: 'sug', widthCm: 'edit', wash: 'def', name: 'zzz' },
};

test('toDraft: 등록 화면의 값을 서버가 받는 모양으로 바꾼다 (빈 칸은 빼고, 출처는 서버 말로)', () => {
  const S = load();
  const d = S.toDraft(PAGE_PRODUCT);
  assert.deepEqual(JSON.parse(JSON.stringify(d.missing)), []);
  assert.deepEqual(JSON.parse(JSON.stringify(d.body)), {
    name: '아이보리 20수 면', widthCm: 110, sellUnitMa: 0.5, minMa: 0.5, pricePerMa: 5000,
    material: '면', thickness: '보통', uses: ['옷'], color: '아이보리', touch: '부드러움', blend: '면 100%', yarn: '20수',
    tags: ['사계절'], inStock: true,
    sources: { material: '말', color: '영상', thickness: '추정', intro: '추정', widthCm: '직접 확인', wash: '추정' },
  });
});

test('toDraft: 서버에 꼭 있어야 하는 칸이 비면 그 이름을 돌려준다 (가격 문의·롤 단위는 저장할 수 없다)', () => {
  const S = load();
  const d = S.toDraft({ ...PAGE_PRODUCT, pricePerMa: null, priceAsk: true, sellUnitMa: 'roll', minMa: null, thickness: null, color: null, uses: [], widthCm: null, material: null });
  assert.deepEqual(JSON.parse(JSON.stringify(d.missing)), ['폭', '판매 단위(마)', '가격', '원단 종류', '두께', '색', '추천 용도']);
  assert.equal(S.toDraft({ ...PAGE_PRODUCT, fireproof: false }).body.fireproof, false);
  assert.equal(S.toDraft({ ...PAGE_PRODUCT, tags: Array.from({ length: 14 }, (_, i) => 't' + i) }).body.tags.length, 10);
  assert.equal(S.toDraft({ ...PAGE_PRODUCT, intro: '가'.repeat(150) }).body.intro.length, 100);
});

test('saveProduct: 사진을 먼저 올리고 그 경로와 함께 상품을 저장한다. 사진이 실패해도 상품은 저장한다', async () => {
  const S = load();
  const mk = (uploadFails: boolean) => {
    const calls: any[] = [];
    const kj = {
      api: async (path: string, body: any) => {
        calls.push([path, JSON.parse(JSON.stringify(body))]);
        if (path === '/api/products/thumb-url') return { path: 'S01/abc.jpg', token: 'tk', uploadUrl: 'u' };
        return { id: 'P019', ...body, status: 'visible', createdAt: '2026-12-15T02:00:00.000Z' };
      },
      sb: { storage: { from: (b: string) => ({
        uploadToSignedUrl: async (p: string, t: string) => { calls.push(['upload', b, p, t]); return uploadFails ? { error: { message: 'x' } } : { data: {}, error: null }; },
        getPublicUrl: (p: string) => ({ data: { publicUrl: `https://x/${b}/${p}` } }),
      }) } },
    };
    return { calls, kj };
  };
  const ok = mk(false);
  const m = await S.saveProduct(ok.kj, PAGE_PRODUCT, { size: 10 });
  assert.deepEqual(ok.calls.map(c => c[0]), ['/api/products/thumb-url', 'upload', '/api/products']);
  assert.deepEqual(ok.calls[0][1], { ext: 'jpg' });
  assert.deepEqual(ok.calls[1], ['upload', 'thumbs', 'S01/abc.jpg', 'tk']);
  assert.equal(ok.calls[2][1].thumbPath, 'S01/abc.jpg');
  assert.equal(m.id, 'P019');
  assert.equal(m.db, true);
  assert.equal(m.img, 'https://x/thumbs/S01/abc.jpg');

  const bad = mk(true);
  const m2 = await S.saveProduct(bad.kj, PAGE_PRODUCT, { size: 10 });
  assert.equal(bad.calls[2][1].thumbPath, undefined);
  assert.equal(m2.img, null);

  const none = mk(false);
  await S.saveProduct(none.kj, PAGE_PRODUCT, null);
  assert.deepEqual(none.calls.map(c => c[0]), ['/api/products']);

  await assert.rejects(S.saveProduct(mk(false).kj, { ...PAGE_PRODUCT, color: null }, null), /색/);
});

test('videoSize: 세로·가로 중 짧은 쪽을 480 이하로 줄이고 짝수로 맞춘다. 작은 영상은 키우지 않는다', () => {
  const S = load();
  assert.deepEqual({ ...S.videoSize(1920, 1080) }, { width: 852, height: 480 });
  assert.deepEqual({ ...S.videoSize(1080, 1920) }, { width: 480, height: 852 });
  assert.deepEqual({ ...S.videoSize(320, 240) }, { width: 320, height: 240 });
  assert.deepEqual({ ...S.videoSize(641, 361) }, { width: 640, height: 360 });
});

test('videoFormat: mp4를 먼저 고르고, 없으면 webm, 아무것도 안 되면 null', () => {
  const S = load();
  assert.equal(S.videoFormat(() => true).ext, 'mp4');
  assert.deepEqual({ ...S.videoFormat((m: string) => m.startsWith('video/webm')) }, { mime: 'video/webm;codecs=vp9,opus', ext: 'webm' });
  assert.equal(S.videoFormat(() => false), null);
  assert.equal(S.VIDEO.maxSeconds, 30);
});

test('saveProduct: 줄인 영상이 있으면 videos 통에 올리고 그 경로를 같이 저장한다. 영상이 실패해도 상품은 저장한다', async () => {
  const S = load();
  const mk = (videoFails: boolean) => {
    const calls: any[] = [];
    const kj = {
      api: async (path: string, body: any) => {
        calls.push([path, JSON.parse(JSON.stringify(body))]);
        if (path === '/api/products/video-url') return { path: 'S01/vid.' + body.ext, token: 'vt', uploadUrl: 'u' };
        return { id: 'P019', ...body, status: 'visible' };
      },
      sb: { storage: { from: (b: string) => ({
        uploadToSignedUrl: async (p: string, t: string, _blob: unknown, o: any) => { calls.push(['upload', b, p, t, o.contentType]); return videoFails ? { error: { message: 'x' } } : { error: null }; },
        getPublicUrl: (p: string) => ({ data: { publicUrl: `https://x/${b}/${p}` } }),
      }) } },
    };
    return { calls, kj };
  };
  const ok = mk(false);
  const m = await S.saveProduct(ok.kj, PAGE_PRODUCT, null, { blob: { size: 9 }, ext: 'webm' });
  assert.deepEqual(ok.calls.map(c => c[0]), ['/api/products/video-url', 'upload', '/api/products']);
  assert.deepEqual(ok.calls[0][1], { ext: 'webm' });
  assert.deepEqual(ok.calls[1], ['upload', 'videos', 'S01/vid.webm', 'vt', 'video/webm']);
  assert.equal(ok.calls[2][1].videoPath, 'S01/vid.webm');
  assert.equal(m.video, 'https://x/videos/S01/vid.webm');

  const bad = mk(true);
  const m2 = await S.saveProduct(bad.kj, PAGE_PRODUCT, null, { blob: { size: 9 }, ext: 'mp4' });
  assert.equal(bad.calls[2][1].videoPath, undefined);
  assert.equal(m2.video, null);
});

test('상인 센터: DB에 저장할 때는 가격 문의·롤 단위를 감추고 색·두께·용도를 필수로 받는다', () => {
  const html = read('seller/index.html');
  assert.match(html, /const dbMode=\(\)=>!!\(window\.KJSeller&&KJSeller\.dbOn\)&&!st\.ex;/);
  assert.match(html, /dbMode\(\)&&x==='roll'/);
  assert.match(html, /if\(!val\('color'\)\)m\.push\('색'\);if\(!val\('thickness'\)\)m\.push\('두께감'\)/);
  assert.match(html, /KJSeller\.startVideo\(st\.file\)/);
  assert.match(html, /await KJSeller\.videoReady\(\)/);
});
