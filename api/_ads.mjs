// 광고 가게 규칙 (2026-12-15 사용자 결정). 배포 함수(api/ads.mjs)와 미리보기 서버(웹사이트/serve.mjs)가 함께 쓴다.
//   - 관리자가 관리자 화면 '광고 가게' 칸에서 가게·기간을 넣는다. 동시에 6곳까지 (배너 ①②③④⑤⑦ 에 한 곳씩, ⑥ 은 광고 없음).
//   - 자리 k 는 회차(2026-12-14 부터 3일마다)마다 다른 배너로 간다: AD_SLOTS[(k-1+회차) mod 6].
//   - 광고 중 = 끝내기 안 함 && 시작일 ≤ 오늘 ≤ 종료일 (한국 날짜, 그날 포함). 끝나면 공개 목록에서 바로 빠진다
//     → 첫 화면 배너·가게 칸·디자이너 권 댓글이 자동으로 사라진다.
//   - 상인 알림: 광고 중이고 종료일까지 0~7일 남았고 '이번엔 괜찮아요'를 누르지 않았으면.
//   - 상인 보기의 ad: 지금 광고(없으면 가장 먼저 시작할 광고)와 남은 날 → 디자이너 권이 '만료까지 며칠'을 말한다.
//   - 광고 신청: 광고가 없는 상인이 가게 이름·전화번호를 보내고(apply) 토스로 결제한다(pay-confirm). 기다리는 신청은 가게마다 하나.
//     결제가 끝난 신청만 관리자 화면에 접수된다. 금액은 서버(AD_PRICE)가 정하고 브라우저가 보낸 값은 맞는지만 본다.
//     관리자가 [승인하기](approve)를 누르면 그 가게 광고가 바로 들어가고 신청이 끝난다. [목록에서 빼기](request-done)는 광고 없이 끝낸다. 전화번호는 관리자 보기에만 나간다.
//     승인한 광고(store_ads.created_at)와 신청(done_at)에는 같은 시각을 적는다 → 상인 보기 ad.approvedAt 이 그 시각이고, 디자이너 권이 '관리자가 승인했어요'라고 알려 준다.
//   - 상인 보기의 hasAd: 광고 중이거나 시작 전인 광고가 있나 (없는 가게에만 디자이너 권이 광고를 권한다).
// 저장소(deps.store)와 로그인 확인(deps.who)은 부르는 쪽이 준다: 배포는 Supabase store_ads 표, 미리보기는 내 컴퓨터 파일.
import { randomUUID } from 'node:crypto';
import state from './_banner_state.cjs';

export const AD_SLOTS = ['holiday', 'season', 'diy', 'baby', 'trend', 'new']; // ⑥ search 는 광고 없음
export const SEATS = AD_SLOTS.length;
const CYCLE_ANCHOR = '2026-12-14'; // _banner_state.cjs · 배너 에이전트와 같은 회차
const CYCLE_DAYS = 3;
const NOTICE_DAYS = 7;
// 한 달 광고비. research 가지 BM/배너 단가.md 의 첫 유료 가격(첫 화면 배너 1장, 1개월, 3만 원, 부가세 별도). 값을 바꿀 때는 여기만 고친다
export const AD_PRICE = { supply: 30000, vat: 3000, total: 33000 };
const NO_TABLE = '광고 저장 표(store_ads)가 아직 데이터베이스에 없어요. backend/db/008_store_ads.sql 을 먼저 적용해 주세요.';

const NO_REQUEST_TABLE = '신청 저장 표(store_ad_requests)가 아직 데이터베이스에 없거나 예전 것이에요. backend/db/010_ad_requests.sql 을 먼저 적용해 주세요.';
const NOT_READY = '지금은 광고 결제를 열지 못했어요. 돈은 빠져나가지 않았어요. 잠시 뒤 다시 눌러 주세요';

/** 전화번호: 숫자 9~11자리(0으로 시작) → 줄표를 넣어 돌려준다, 아니면 null */
export function cleanPhone(v) {
  const raw = String(v ?? '').trim();
  if (!/^[\d\s().-]+$/.test(raw)) return null;
  const n = raw.replace(/\D/g, '');
  const m = /^(02)(\d{3,4})(\d{4})$/.exec(n) || /^(050\d)(\d{3})(\d{4})$/.exec(n) || /^(0[1-9]\d)(\d{3,4})(\d{4})$/.exec(n);
  return m ? m.slice(1).join('-') : null;
}

const dayNum = (d) => Math.round(Date.parse(`${d}T00:00:00Z`) / 86400_000);
const isDay = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;

export const roundOf = (day) => Math.floor((dayNum(day) - dayNum(CYCLE_ANCHOR)) / CYCLE_DAYS);
export const slotFor = (seat, round) => AD_SLOTS[(((seat - 1 + round) % SEATS) + SEATS) % SEATS];
export const isActive = (ad, day) => !ad.ended_at && ad.starts_on <= day && day <= ad.ends_on;
const isLive = (ad, day) => !ad.ended_at && ad.ends_on >= day; // 광고 중이거나 시작 전
const overlaps = (ad, s, e) => !ad.ended_at && ad.starts_on <= e && s <= ad.ends_on;

/** 그 기간 내내 비어 있는 가장 작은 자리 (없으면 null) */
export function pickSeat(ads, startsOn, endsOn, exceptId = null) {
  for (let k = 1; k <= SEATS; k++) {
    if (!ads.some((a) => a.id !== exceptId && a.seat === k && overlaps(a, startsOn, endsOn))) return k;
  }
  return null;
}

const ok = (body, status = 200) => ({ status, body });
const fail = (status, message, error = 'ads') => ({ status, body: { error, message } });
const parseBody = (b) => {
  if (b && typeof b === 'object') return b;
  if (typeof b === 'string' && b.trim()) { try { return JSON.parse(b); } catch { return null; } }
  return {};
};

function views(names, today, round) {
  const name = (id) => names[id] || id;
  const pub = (a) => ({ id: a.id, storeId: a.store_id, storeName: name(a.store_id), seat: a.seat, slot: slotFor(a.seat, round), startsOn: a.starts_on, endsOn: a.ends_on });
  const admin = (a) => {
    const active = isActive(a, today);
    return {
      ...pub(a), note: a.note || '', active,
      upcoming: !a.ended_at && a.starts_on > today,
      ended: Boolean(a.ended_at) || a.ends_on < today,
      daysLeft: active ? dayNum(a.ends_on) - dayNum(today) : null,
      extendAsked: Boolean(a.extend_asked_at),
      createdAt: a.created_at || null,
    };
  };
  return { name, pub, admin };
}
// 관리자 목록 순서: 광고 중(자리 순) → 시작 전(시작일 순) → 지난 광고(최근 끝난 것부터)
const adminOrder = (x, y) => {
  const g = (a) => (a.active ? 0 : a.upcoming ? 1 : 2);
  return g(x) - g(y) || (g(x) === 0 ? x.seat - y.seat : g(x) === 1 ? (x.startsOn < y.startsOn ? -1 : 1) : (x.endsOn < y.endsOn ? 1 : -1));
};

/**
 * /api/ads 하나로 모두: 공개 GET (오늘 광고) · ?view=admin · ?view=merchant · POST {action}
 * input = { method, url, body, headers }, deps = { store, who, now } → { status, body }
 */
export async function handleAds(input, deps) {
  const now = deps.now || new Date();
  const today = state.kstDay(now);
  const round = roundOf(today);
  const method = String(input.method || 'GET').toUpperCase();
  const view = new URL(input.url || '/', 'http://x').searchParams.get('view') || '';
  const storeNames = async () => {
    try { return Object.fromEntries((await deps.store.stores()).map((s) => [s.id, s.name])); } catch { return {}; }
  };
  try {
    if (method === 'GET' && !view) { // 누구나: 첫 화면이 열 때마다 읽는다
      let ads;
      try { ads = await deps.store.list(); } catch { return ok({ today, round, ads: [] }); } // 표가 없거나 못 읽으면 광고 없이 (첫 화면은 그대로)
      const v = views(await storeNames(), today, round);
      return ok({ today, round, ads: ads.filter((a) => isActive(a, today)).sort((x, y) => x.seat - y.seat).map(v.pub) });
    }
    if (method !== 'GET' && method !== 'POST') return fail(405, '지원하지 않는 요청이에요');
    const who = await deps.who(input);
    if (!who) return fail(401, '로그인이 필요해요', 'auth');
    const isAdmin = who.role === 'admin';
    const isMerchant = who.role === 'merchant' && Boolean(who.storeId);

    if (method === 'GET') {
      if (view === 'admin') {
        if (!isAdmin) return fail(403, '관리자 계정으로 로그인해 주세요', 'auth');
        const [ads, stores] = [await deps.store.list(), await deps.store.stores()];
        const v = views(Object.fromEntries(stores.map((s) => [s.id, s.name])), today, round);
        let requests = [], requestsNote = '';
        try {
          requests = (await deps.store.requests()).filter((r) => !r.done_at && r.paid_at).sort((x, y) => x.id - y.id)
            .map((r) => ({ id: r.id, storeId: r.store_id, storeName: v.name(r.store_id), typedName: r.store_name, phone: r.phone, amount: r.amount, paidAt: r.paid_at }));
        } catch (e) { requestsNote = e && e.code === 'no-table' ? NO_REQUEST_TABLE : '신청을 읽지 못했어요. 잠시 뒤 새로고침해 주세요.'; } // 광고 목록은 그대로 보인다
        return ok({ today, round, stores, requests, requestsNote, ads: ads.map(v.admin).sort(adminOrder) });
      }
      if (view === 'merchant') {
        if (!isMerchant) return fail(403, '상인 계정으로 로그인해 주세요', 'auth');
        const ads = await deps.store.list();
        const v = views(await storeNames(), today, round);
        const a = ads.filter((x) => x.store_id === who.storeId && isActive(x, today) && !x.notice_dismissed_at)
          .map((x) => ({ x, left: dayNum(x.ends_on) - dayNum(today) }))
          .filter((y) => y.left >= 0 && y.left <= NOTICE_DAYS)
          .sort((p, q) => p.left - q.left)[0];
        const live = ads.filter((x) => x.store_id === who.storeId && isLive(x, today)).sort((p, q) => (p.starts_on < q.starts_on ? -1 : 1))[0];
        const hasAd = Boolean(live);
        let mine = [];
        try { mine = (await deps.store.requests()).filter((x) => x.store_id === who.storeId && x.paid_at); } catch { /* 못 읽으면 신청 전처럼 */ }
        const approved = live && mine.some((x) => x.done_at && Date.parse(x.done_at) === Date.parse(live.created_at)); // 신청을 승인해서 넣은 광고
        const ad = live ? { startsOn: live.starts_on, endsOn: live.ends_on, active: isActive(live, today), daysLeft: dayNum(live.ends_on) - dayNum(today), asked: Boolean(live.extend_asked_at), approvedAt: approved ? new Date(live.created_at).toISOString() : null } : null;
        const waiting = live ? null : mine.find((x) => !x.done_at);
        const request = waiting ? { paidAt: waiting.paid_at } : null;
        return ok({ today, storeId: who.storeId, storeName: v.name(who.storeId), hasAd, ad, request, price: AD_PRICE, notice: a ? { id: a.x.id, storeName: v.name(a.x.store_id), endsOn: a.x.ends_on, daysLeft: a.left, asked: Boolean(a.x.extend_asked_at) } : null });
      }
      return fail(400, '모르는 보기예요');
    }

    const body = parseBody(input.body);
    if (!body) return fail(400, '보낸 내용을 읽지 못했어요');
    const action = String(body.action || '');
    const ads = await deps.store.list();
    const find = () => ads.find((a) => String(a.id) === String(body.id));

    if (['add', 'approve', 'end', 'extend'].includes(action)) {
      if (!isAdmin) return fail(403, '관리자 계정으로 로그인해 주세요', 'auth');
      const stores = await deps.store.stores();
      const v = views(Object.fromEntries(stores.map((s) => [s.id, s.name])), today, round);
      if (action === 'add' || action === 'approve') {
        const { startsOn, endsOn } = body;
        let storeId = body.storeId, note = String(body.note || '').trim().slice(0, 200);
        if (action === 'approve') { // 가게는 브라우저가 보낸 값이 아니라 신청서의 가게로
          const r = (await deps.store.requests()).find((x) => String(x.id) === String(body.id) && x.paid_at);
          if (!r) return fail(404, '그 신청을 찾지 못했어요');
          if (r.done_at) return fail(409, '이미 처리한 신청이에요');
          storeId = r.store_id;
          note = `광고 신청 승인 · ${Number(r.amount).toLocaleString('ko-KR')}원 결제`;
        }
        if (!stores.some((s) => s.id === storeId)) return fail(400, '광고할 가게를 골라 주세요');
        if (!isDay(startsOn) || !isDay(endsOn)) return fail(400, '날짜를 다시 골라 주세요 (예: 2026-12-15)');
        if (endsOn < startsOn) return fail(400, '끝 날이 시작 날보다 빨라요');
        if (endsOn < today) return fail(400, '이미 지난 기간이에요');
        if (ads.some((a) => a.store_id === storeId && overlaps(a, startsOn, endsOn))) return fail(409, `${v.name(storeId)}는 그 기간에 이미 광고 중이에요`);
        const seat = pickSeat(ads, startsOn, endsOn);
        if (!seat) return fail(409, '그 기간에는 광고 자리 6개가 모두 찼어요. 다른 기간을 골라 주세요');
        const at = now.toISOString(); // 광고와 신청에 같은 시각 → 상인 보기의 approvedAt
        const row = await deps.store.insert({ store_id: storeId, seat, starts_on: startsOn, ends_on: endsOn, note, created_at: at });
        try { for (const r of await deps.store.requests()) if (r.store_id === storeId && !r.done_at) await deps.store.updateRequest(r.id, { done_at: at }); } catch { /* 광고는 이미 들어갔다. 신청은 [목록에서 빼기]로 지울 수 있다 */ }
        return ok({ ad: v.admin(row) }, 201);
      }
      const ad = find();
      if (!ad) return fail(404, '그 광고를 찾지 못했어요');
      if (action === 'end') {
        if (ad.ended_at) return ok({ ad: v.admin(ad) });
        return ok({ ad: v.admin(await deps.store.update(ad.id, { ended_at: now.toISOString() })) });
      }
      // extend: 같은 광고의 끝 날만 늦춘다 (권의 댓글·자리가 그대로 이어지게)
      if (!isLive(ad, today)) return fail(400, '끝난 광고는 연장할 수 없어요. 새로 넣어 주세요');
      if (!isDay(body.endsOn)) return fail(400, '날짜를 다시 골라 주세요 (예: 2026-12-15)');
      if (body.endsOn <= ad.ends_on) return fail(400, '지금 끝 날보다 늦은 날을 골라 주세요');
      const from = state.addDays(ad.ends_on, 1);
      if (ads.some((a) => a.id !== ad.id && a.store_id === ad.store_id && overlaps(a, from, body.endsOn))) return fail(409, `${v.name(ad.store_id)}는 그 기간에 이미 다른 광고가 있어요`);
      if (ads.some((a) => a.id !== ad.id && a.seat === ad.seat && overlaps(a, from, body.endsOn))) return fail(409, `그 기간에는 자리 ${ad.seat}에 다른 광고가 있어요`);
      return ok({ ad: v.admin(await deps.store.update(ad.id, { ends_on: body.endsOn, extend_asked_at: null, notice_dismissed_at: null })) });
    }

    if (action === 'request-done') {
      if (!isAdmin) return fail(403, '관리자 계정으로 로그인해 주세요', 'auth');
      const r = (await deps.store.requests()).find((x) => String(x.id) === String(body.id));
      if (!r) return fail(404, '그 신청을 찾지 못했어요');
      if (!r.done_at) await deps.store.updateRequest(r.id, { done_at: now.toISOString() });
      return ok({ ok: true });
    }

    if (action === 'apply') {
      if (!isMerchant) return fail(403, '상인 계정으로 로그인해 주세요', 'auth');
      const storeName = String(body.storeName || '').replace(/\s+/g, ' ').trim();
      const phone = cleanPhone(body.phone);
      if (!storeName || storeName.length > 60) return fail(400, '가게 이름을 적어 주세요 (60자까지)');
      if (!phone) return fail(400, '전화번호를 다시 확인해 주세요 (예: 010-1234-5678)');
      if (ads.some((a) => a.store_id === who.storeId && isLive(a, today))) return fail(409, '이미 광고 중이거나 곧 시작할 광고가 있어요');
      if (!deps.toss) return fail(503, NOT_READY);
      const orderId = `ad-${randomUUID()}`;
      try {
        const waiting = (await deps.store.requests()).filter((x) => !x.done_at);
        const open = waiting.find((x) => x.store_id === who.storeId);
        if (open && open.paid_at) return fail(409, '이미 결제하신 광고 신청이 있어요. 관리자가 곧 확인할게요');
        // 자리가 없는데 돈부터 받지 않게: 앞으로 한 달 빈 자리 - 이미 결제하고 기다리는 가게
        const until = state.addDays(today, 30);
        let free = 0;
        for (let k = 1; k <= SEATS; k++) if (!ads.some((a) => a.seat === k && overlaps(a, today, until))) free++;
        if (free <= waiting.filter((x) => x.paid_at).length) return fail(409, '지금은 광고 자리 6개가 모두 찼어요. 자리가 나면 다시 신청해 주세요');
        const row = { store_name: storeName, phone, order_id: orderId, amount: AD_PRICE.total };
        if (open) await deps.store.updateRequest(open.id, row); // 결제하지 않고 다시 보내면 새로 적은 것으로
        else await deps.store.insertRequest({ store_id: who.storeId, ...row });
      } catch { return fail(503, NOT_READY); }
      return ok({ orderId, amount: AD_PRICE.total, orderName: '큰장이음 첫 화면 광고 1개월' }, 201);
    }

    if (action === 'pay-confirm') {
      if (!isMerchant) return fail(403, '상인 계정으로 로그인해 주세요', 'auth');
      const { paymentKey, orderId, amount } = body;
      if (typeof paymentKey !== 'string' || !paymentKey || paymentKey.length > 200 || typeof orderId !== 'string' || !orderId) return fail(400, '결제 정보가 올바르지 않아요');
      if (!deps.toss) return fail(503, NOT_READY);
      const r = (await deps.store.requests()).find((x) => x.order_id === orderId && x.store_id === who.storeId);
      if (!r) return fail(404, '그 광고 신청을 찾지 못했어요. 상인 화면에서 다시 신청해 주세요');
      if (r.paid_at) return ok({ ok: true }); // 새로고침
      if (amount !== r.amount) return fail(400, '결제 금액이 맞지 않아요');
      const t = await deps.toss.confirm({ paymentKey, orderId, amount });
      if (!t.ok) return t.down ? fail(502, '결제 서버에 연결하지 못했어요') : fail(402, '결제가 승인되지 않았어요. 상인 화면에서 다시 신청해 주세요');
      await deps.store.updateRequest(r.id, { paid_at: now.toISOString(), payment_key: paymentKey });
      return ok({ ok: true });
    }

    if (action === 'ask-extend' || action === 'dismiss') {
      if (!isMerchant) return fail(403, '상인 계정으로 로그인해 주세요', 'auth');
      const ad = find();
      if (!ad) return fail(404, '그 광고를 찾지 못했어요');
      if (ad.store_id !== who.storeId) return fail(403, '우리 가게 광고만 고칠 수 있어요', 'auth');
      if (!isLive(ad, today)) return fail(400, '이미 끝난 광고예요');
      await deps.store.update(ad.id, action === 'ask-extend' ? { extend_asked_at: now.toISOString() } : { notice_dismissed_at: now.toISOString() });
      return ok({ ok: true });
    }
    return fail(400, '모르는 요청이에요');
  } catch (e) {
    if (e && e.code === 'no-table') return fail(503, NO_TABLE, 'no-table');
    return fail(503, (e && e.userMessage) || '잠시 후 다시 시도해 주세요');
  }
}
