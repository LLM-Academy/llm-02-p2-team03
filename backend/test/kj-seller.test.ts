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

// ── 광고 끝 알림 (2026-12-15 사용자: 끝나기 일주일 전에 상인에게 알림) ──
import { fakeDom, flush, textOf, button, click, findAll } from './fake-dom.ts';

function loadWithDom() {
  const win: any = {};
  const { document } = fakeDom();
  vm.runInNewContext(read('js/kj-seller.js'), { window: win, document });
  return { S: win.KJSeller, document };
}
const NOTICE = { id: 7, storeName: '포근원단 (가상)', endsOn: '2026-12-22', daysLeft: 7, asked: false };

test('adNoticeText: 비상 안내에 가게 이름(가상 뗌)·남은 날·끝나는 날, 오늘 끝나는 날, 신청한 뒤에는 고마워요', () => {
  const { S } = loadWithDom();
  assert.deepEqual({ ...S.adNoticeText(NOTICE) }, { title: '비상, 비상! 광고 연장하시겠어요?', text: '사장님, 포근원단 광고 만료까지 7일 남았어요. 12월 22일(화)까지 첫 화면에 나와요. 연장하시면 한 달 더 소개해 드릴게요.' });
  assert.match(S.adNoticeText({ ...NOTICE, endsOn: '2026-12-15', daysLeft: 0 }).text, /^사장님, 포근원단 광고가 오늘\(12월 15일\(화\)\) 끝나요\./);
  const t = S.adNoticeText({ ...NOTICE, asked: true });
  assert.match(t.title, /고마워요/);
  assert.match(t.text, /광고 만료까지 7일 남았어요/);
});

const img = (box: any) => findAll(box, (e) => e.tagName === 'IMG')[0].attrs.src;
const alt = (box: any) => findAll(box, (e) => e.tagName === 'IMG')[0].attrs.alt;

test('mountAdNotice: 비상 그림으로 연장할지 묻고, [연장 신청하기]는 ask-extend 를 보내고 고마워요로 바뀐다', async () => {
  const { S, document } = loadWithDom();
  const host = document.createElement('div');
  const sent: any[] = [];
  const box = S.mountAdNotice(host, NOTICE, (action: string, id: number) => { sent.push([action, id]); return Promise.resolve({ ok: true }); });
  assert.equal(host.children[0], box);
  assert.equal(img(box), '/images/kwon/kwon-alert.webp');
  assert.equal(alt(box), '깜짝 놀라 뛰어오는 디자이너 권'); // 2026-12-15 사용자가 준 그림
  assert.ok(textOf(box).includes('광고 연장하시겠어요?'));
  assert.ok(button(box, '이번엔 괜찮아요'));
  click(button(box, '연장 신청하기'));
  await flush();
  assert.deepEqual(sent, [['ask-extend', 7]]);
  assert.ok(textOf(box).includes('고마워요'));
  assert.equal(img(box), '/images/kwon/kwon-thanks.webp');
  assert.equal(alt(box), '두 팔을 들고 기뻐하는 디자이너 권');
  assert.equal(button(box, '연장 신청하기'), undefined);
});

test('mountAdNotice: [이번엔 괜찮아요]는 dismiss 를 보내고 감춘 뒤 알려 준다(남은 날 안내로), 이미 신청했으면 버튼 없이 고마워요', async () => {
  const { S, document } = loadWithDom();
  const sent: any[] = [];
  let after = 0;
  const box = S.mountAdNotice(document.createElement('div'), NOTICE, (action: string, id: number) => { sent.push([action, id]); return Promise.resolve({ ok: true }); }, () => { after++; });
  click(button(box, '이번엔 괜찮아요'));
  await flush();
  assert.deepEqual(sent, [['dismiss', 7]]);
  assert.equal(box.hidden, true);
  assert.equal(after, 1);
  const asked = S.mountAdNotice(document.createElement('div'), { ...NOTICE, asked: true }, () => Promise.resolve());
  assert.equal(findAll(asked, (e) => e.tagName === 'BUTTON').length, 0);
  assert.equal(img(asked), '/images/kwon/kwon-thanks.webp');
});

test('mountAdNotice: 보내지 못하면 알림은 남기고 다시 누르라고 알려 준다', async () => {
  const { S, document } = loadWithDom();
  const box = S.mountAdNotice(document.createElement('div'), NOTICE, () => Promise.reject(new Error('x')));
  click(button(box, '연장 신청하기'));
  await flush();
  assert.ok(textOf(box).includes('보내지 못했어요'));
  assert.ok(button(box, '연장 신청하기'));
});

test('mountAdStatus: 광고 중이면 만료까지 며칠 남았는지, 시작 전이면 언제부터인지 말해 준다', () => {
  const { S, document } = loadWithDom();
  const on = S.mountAdStatus(document.createElement('div'), '포근원단 (가상)', { active: true, daysLeft: 21, startsOn: '2026-12-05', endsOn: '2027-01-05', asked: false });
  assert.ok(textOf(on).includes('광고 만료까지 21일 남았어요'), textOf(on));
  assert.ok(textOf(on).includes('1월 5일(화)까지'));
  const soon = S.mountAdStatus(document.createElement('div'), '포근원단', { active: false, daysLeft: 40, startsOn: '2026-12-20', endsOn: '2027-01-19', asked: false });
  assert.ok(textOf(soon).includes('12월 20일(일)에 시작'), textOf(soon));
  assert.doesNotMatch(textOf(soon), /남았어요/);
});

test('start: 가게가 있는 상인이면 광고 상태를 지켜보며 알림을 띄운다', () => {
  assert.match(read('js/kj-seller.js'), /mode === 'live'[\s\S]{0,400}KJSeller\.watchAd\(kj, /);
});

test('권의 세 그림은 크기가 같다 (2026-12-15 사용자: 캐릭터 크기 통일)', () => {
  const size = (n: string) => { const b = readFileSync(new URL('images/kwon/' + n, root)); assert.equal(b.toString('latin1', 12, 16), 'VP8X', n); return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1]; };
  assert.deepEqual(size('kwon-alert.webp'), size('kwon.webp'));
  assert.deepEqual(size('kwon-thanks.webp'), size('kwon.webp'));
});

// ── 광고 권하기 (2026-12-15 사용자: 상인이 로그인하면 디자이너 권이 광고를 해 보라고 권하는 문구) ──
const PRICE = { supply: 30000, vat: 3000, total: 33000 };
const submit = (box: any) => findAll(box, (e) => e.tagName === 'FORM')[0].listeners.submit[0]({ preventDefault() {} });
const inputs = (box: any) => findAll(box, (e) => e.tagName === 'INPUT');

test('mountAdInvite: 권이 말풍선으로 광고를 권하고 [바로 신청하기]를 보여 준다', () => {
  const { S, document } = loadWithDom();
  const host = document.createElement('div');
  const box = S.mountAdInvite(host, { storeName: '포근원단', request: null, price: PRICE }, () => Promise.resolve(), () => {});
  assert.equal(host.children[0], box);
  assert.equal(img(box), '/images/kwon/kwon.webp');
  const t = textOf(box);
  assert.ok(t.includes('광고 한번 해 보세요'), t);
  assert.ok(t.includes('한 달 동안'), t);
  assert.doesNotMatch(t, /배너/, '맞는 배너가 없는 가게는 가게 둘러보기 맨 앞에 나와서, 배너라고 약속하지 않아요');
  assert.ok(t.includes('1주일 전'), t);
  assert.ok(button(box, '바로 신청하기'));
  assert.doesNotMatch(t, /매출|보장|무료|[0-9,]+ ?원(?!단)/, '효과·가격을 지어내지 않아요');
});

test('광고 신청: 가게 이름·전화번호를 확인하고 결제창을 연다, 두 번 눌러도 한 번만', async () => {
  const { S, document } = loadWithDom();
  const sent: any[] = [];
  const box = S.mountAdInvite(document.createElement('div'), { storeName: '포근원단 (가상)', request: null, price: PRICE }, (v: any) => { sent.push({ ...v }); return Promise.resolve({ ok: true }); }, () => {});
  click(button(box, '바로 신청하기'));
  const [name, tel] = inputs(box);
  assert.equal(name.value, '포근원단', '로그인한 가게 이름을 미리 적어 둬요');
  assert.ok(button(box, '결제하기'));
  tel.value = '010-12';
  submit(box);
  await flush();
  assert.equal(sent.length, 0);
  assert.ok(textOf(box).includes('전화번호를 다시 확인'));
  tel.value = ' 010-1234-5678 ';
  name.value = ' ';
  submit(box);
  assert.ok(textOf(box).includes('가게 이름을 적어 주세요'));
  name.value = '포근원단 2호점';
  submit(box);
  submit(box);
  await flush();
  assert.deepEqual(sent, [{ storeName: '포근원단 2호점', phone: '010-1234-5678' }]);
  assert.ok(textOf(box).includes('33,000원'));
  assert.ok(!textOf(box).includes('고마워요'), '고마워요는 결제를 마치고 돌아온 뒤에');
});

test('광고 신청: 결제하지 못하면 적은 것은 남기고 까닭을 알려 준다, 이미 결제한 가게는 고마워요만', async () => {
  const { S, document } = loadWithDom();
  const box = S.mountAdInvite(document.createElement('div'), { storeName: '포근원단', request: null, price: PRICE }, () => Promise.reject(new Error('결제를 취소했어요')), () => {});
  click(button(box, '바로 신청하기'));
  inputs(box)[1].value = '0531234567';
  submit(box);
  await flush();
  assert.ok(textOf(box).includes('결제를 취소했어요'));
  assert.equal(inputs(box)[1].value, '0531234567');
  assert.equal(button(box, '결제하기').disabled, false);
  const done = S.mountAdInvite(document.createElement('div'), { storeName: '포근원단', request: { paidAt: 'x' } }, () => Promise.resolve(), () => {});
  assert.ok(textOf(done).includes('고마워요'));
  assert.equal(findAll(done, (e) => e.tagName === 'BUTTON').length, 0);
});

test('mountAdInvite: [다음에 볼게요]를 누르면 감추고 알려 준다', () => {
  const { S, document } = loadWithDom();
  let later = 0;
  const box = S.mountAdInvite(document.createElement('div'), { storeName: '', request: null, price: PRICE }, () => Promise.resolve(), () => { later++; });
  click(button(box, '다음에 볼게요'));
  assert.equal(box.hidden, true);
  assert.equal(box.style.display, 'none');
  assert.equal(later, 1);
});

test('권하는 말은 광고가 없는 가게에만, [다음에 볼게요] 뒤 7일 동안은 쉰다 (가게마다 따로)', () => {
  const { S } = loadWithDom();
  const kept: Record<string, string> = {};
  const store = { getItem: (k: string) => (k in kept ? kept[k] : null), setItem: (k: string, v: string) => { kept[k] = v; } };
  const day = 86400_000, now = Date.parse('2026-12-15T03:00:00Z');
  const none = { storeId: 'S01', notice: null, hasAd: false };
  assert.equal(S.shouldInvite(none, store, now), true);
  assert.equal(S.shouldInvite({ ...none, hasAd: true }, store, now), false);
  assert.equal(S.shouldInvite({ ...none, hasAd: undefined }, store, now), false, '서버가 알려 주지 않으면 권하지 않아요');
  assert.equal(S.shouldInvite(null, store, now), false);
  S.inviteLater('S01', store, now);
  assert.equal(S.shouldInvite(none, store, now + 7 * day - 1), false);
  assert.equal(S.shouldInvite(none, store, now + 7 * day), true);
  assert.equal(S.shouldInvite({ ...none, storeId: 'S02' }, store, now), true);
  const broken = { getItem() { throw new Error('막힘'); }, setItem() { throw new Error('막힘'); } };
  assert.equal(S.shouldInvite(none, broken, now), true, '저장소가 막혀 있어도 화면은 그대로');
  S.inviteLater('S01', broken, now);
});

// ── 상품 등록 첫머리 (2026-12-15 사용자: 큰 소개 글은 없애고 '에이전트가 하는 일'을 크게 → 같은 날 저녁 '에이전트가 하는 일'도 뺌) ──
test('상품 등록 화면: 큰 소개 글도 에이전트가 하는 일 칸도 없이 바로 새 원단 등록이 나온다 (단계 설명 글은 남겨 둠)', () => {
  const html = read('seller/index.html');
  assert.doesNotMatch(html, /영상 한 번이면|온라인 진열대에|class="stats"/);
  assert.doesNotMatch(html, /<h1>에이전트가 하는 일<\/h1>|id="notes"/);
  const notes = vm.runInNewContext('(' + /const NOTES=(\[[\s\S]*?\]\]);/.exec(html)![1] + ')') as string[][];
  assert.deepEqual([...notes.map((n) => n[0])], ['촬영', '분석', '확인', '등록']);
  for (const n of notes) {
    assert.equal(n.length, 3, '이름, 한 줄 요약, 자세한 설명');
    assert.ok(n[1].length <= 34, `요약은 한눈에: ${n[1]}`);
    assert.ok(n[2].length > n[1].length);
  }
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
  assert.ok(html.includes("PC('sellUnitMa',[[1,'1마'],[0.5,'반마']]"), '포스터에서는 롤 단위를 고를 수 없다');
  assert.ok(html.includes("if(val('sellUnitMa')==='roll'&&!m.includes('판매 단위'))m.push('판매 단위')"), '말로 롤이라고 했으면 다시 고르게 한다');
  assert.match(html, /if\(!val\('color'\)\)m\.push\('색'\);if\(!val\('thickness'\)\)m\.push\('두께감'\)/);
  assert.match(html, /KJSeller\.startVideo\(st\.file\)/);
  assert.match(html, /await KJSeller\.videoReady\(\)/);
});

test('가게 정보: /api/products/store 에서 읽고, 저장은 서버가 받는 칸만 PUT 으로 보낸다', async () => {
  const S = load();
  const calls: any[] = [];
  const saved = { name: '가나상회', intro: '소개', zone: '2지구', floor: '1', ho: '23', open: '09:00', close: '18:00', days: ['일'], closedEtc: '', tel: '053-000-0000', items: ['커튼'], ways: ['택배 발송'] };
  const kj = { api: async (path: string, body?: unknown, method?: string) => { calls.push([path, body, method]); return body || { name: '가나상회', intro: null, info: 'x' }; } };
  const got = await S.loadShop(kj);
  assert.deepEqual(calls[0], ['/api/products/store', undefined, undefined]);
  assert.deepEqual(JSON.parse(JSON.stringify(got)), { name: '가나상회', intro: '', zone: '', floor: '', ho: '', open: '', close: '', closedEtc: '', tel: '', days: [], items: [], ways: [] });
  const back = await S.saveShop(kj, { ...saved, name: ' 가나상회 ', updated: 1, id: 'S02' });
  assert.equal(calls[1][0], '/api/products/store');
  assert.equal(calls[1][2], 'PUT');
  assert.deepEqual(JSON.parse(JSON.stringify(calls[1][1])), JSON.parse(JSON.stringify({ ...saved })), '모르는 칸은 빼고 앞뒤 빈칸을 뗀다');
  assert.deepEqual(JSON.parse(JSON.stringify(back)), saved);
});

test('상인 센터: 가게 정보는 상인으로 로그인하면 DB에서 채우고 DB에 저장한다', () => {
  const html = read('seller/index.html'), js = read('js/kj-seller.js');
  assert.match(html, /function kjShop\(v\)/);
  assert.match(html, /if\(shopDb\(\)\)\{[^\n]*\n[^\n]*KJSeller\.saveShop\(KJ,SHOP\)/);
  assert.match(js, /showMine\(kj\);\r?\n\s+showShop\(kj\);/);
});

test("toShop: 예시대로 '1층', '23호'로 적어도 서버에는 숫자만 보낸다", () => {
  const w: any = {};
  vm.runInNewContext(read('js/kj-seller.js'), Object.assign(w, { window: w, console }));
  const s = w.KJSeller.toShop({ name: '가게', floor: '1층', ho: '23 호' });
  assert.deepEqual([s.floor, s.ho], ['1', '23']);
  const b = w.KJSeller.toShop({ name: '가게', floor: 'B1', ho: '7' });
  assert.deepEqual([b.floor, b.ho], ['B1', '7']);
});

test('손님 계정으로 상인 페이지에 오면 상인 화면을 감추고 안내만 보여 준다 (2026-12-16 사용자)', async () => {
  const document: any = fakeDom().document;
  const parts: Record<string, any> = { '.gnb': document.createElement('nav'), '#kw': document.createElement('section'), '.wrap': document.createElement('div') };
  document.querySelector = (s: string) => parts[s] ?? null;
  document.body = document.createElement('body');
  document.body.insertBefore = (n: any) => document.body.append(n);
  for (const p of Object.values(parts)) p.style ??= {};
  const win: any = { location: { href: '' } };
  vm.runInNewContext(read('js/kj-seller.js'), { window: win, document: Object.assign(document, { readyState: 'loading', addEventListener() {} }) });
  let out = 0;
  const box = win.KJSeller.showCustomerGate({ signOut: () => { out++; return Promise.resolve(); } });
  for (const p of Object.values(parts)) assert.equal(p.style.display, 'none');
  assert.ok(findAll(box, (e) => e.textContent === '상인 계정으로 보는 화면이에요').length === 1);
  const b = findAll(box, (e) => e.tagName === 'BUTTON')[0];
  await b.listeners.click[0]({});
  assert.equal(out, 1);
  assert.equal(win.location.href, '/login/?next=%2Fseller%2F');
  assert.match(read('js/kj-seller.js'), /u\.role === 'customer'\) \{ KJSeller\.showCustomerGate\(kj\); showAccount\(u\); return; \}/);
  assert.doesNotMatch(read('index.html'), /상인 입점 신청/);
});
