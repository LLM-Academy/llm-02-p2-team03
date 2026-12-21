// 회원 탈퇴 (2026-12-17 사용자 요청). api/hit.mjs 가 ?view=leave 로 부른다.
//   GET  내가 지금 탈퇴할 수 있나 → { can, why }
//   POST {confirm:'탈퇴'}  탈퇴하기
// 순서: 막을 일 확인 → 작품·댓글·하트·문의·알림(Redis) → 주문·견적·가게(표) → 계정. 앞에서 실패하면 계정이 남으니 다시 누르면 이어서 된다.
// 결제 기록이 있는 손님은 계정을 지울 수 없다(payments 가 일부러 막음, backend/db/003_orders.sql). 그때는 이름·메일을 지우고 다시 못 들어오게 잠근다.
// 되돌릴 수 없는 일이라 시연용 가게(S01~S05, is_demo)와 관리자는 막아 둔다.
import { randomBytes } from 'node:crypto';
import { forgetTalk, supabaseCall } from './_talk.mjs';
import { forgetWorks } from './_works.mjs';
import { forgetSearches } from './_searches.mjs';

export const WORD = '탈퇴';
const no = (status, message) => ({ status, body: { error: message, message } });

/** 막을 일이 있으면 그 까닭 | '' */
async function why(me, db) {
  if (me.role === 'admin') return '관리자 계정은 여기서 탈퇴할 수 없어요';
  if (me.role === 'merchant') {
    if (me.storeId && await db.isDemoStore(me.storeId)) return '시연용 가게 계정이라 탈퇴할 수 없어요';
    if (me.storeId && await db.storeBusy(me.storeId)) return '준비 중인 주문이 있어요. 준비 완료나 품절로 마친 뒤에 탈퇴할 수 있어요';
    if (me.storeId && await db.adWaiting(me.storeId)) return '결제한 광고 신청이 아직 처리되지 않았어요. 처리된 뒤에 탈퇴할 수 있어요';
    return '';
  }
  return await db.customerBusy(me.id) ? '가게에서 준비 중이거나 결제를 확인하고 있는 주문이 있어요. 끝난 뒤에 탈퇴할 수 있어요' : '';
}

/** deps = { who, db, redis, photos(작품 사진), storePhotos } → { status, body } */
export async function handleLeave(input, { who, db, redis, photos, storePhotos }) {
  if (input.method !== 'GET' && input.method !== 'POST') return no(405, '지원하지 않는 요청이에요');
  const me = await who(input.headers);
  if (!me) return no(401, '로그인이 필요해요');
  const stop = await why(me, db);
  if (input.method === 'GET') return { status: 200, body: { can: !stop, why: stop } };
  let b = input.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = null; } }
  if (!b || b.confirm !== WORD) return no(400, `'${WORD}'라고 적어 주세요`);
  if (stop) return no(me.role === 'admin' || stop.startsWith('시연용') ? 403 : 409, stop);

  const store = me.role === 'merchant' && me.storeId;
  if (store) await db.closeStore(store); // 먼저 상품을 숨겨야 정리하는 동안 새 주문이 안 들어온다
  else await db.closeCustomer(me.id);
  await forgetWorks(me, { redis, photos });
  await forgetTalk(me, { redis });
  await forgetSearches(me, { redis });
  if (store) {
    try {
      const mine = (await storePhotos.list()).map((f) => f.name).filter((n) => n.startsWith(`${store}.`));
      if (mine.length) await storePhotos.remove(mine);
    } catch { /* 가게가 이미 숨겨져서 사진은 보이지 않는다 */ }
  }
  const kept = await db.removeUser(me);
  return { status: 200, body: { ok: true, kept } };
}

const q = encodeURIComponent;
/** 탈퇴에 쓰는 표와 계정 (비밀 열쇠) */
export function leaveDb(opts = {}) {
  const call = supabaseCall(opts);
  const rows = async (path) => (await call(`/rest/v1/${path}`)) || [];
  const patch = (path, body) => call(`/rest/v1/${path}`, { method: 'PATCH', body });
  const inList = (ids) => `in.(${ids.map((x) => `"${String(x).replace(/["\\]/g, '')}"`).join(',')})`;
  /** 결제 전 주문을 취소한다. 100개씩 (주소가 너무 길어지지 않게) */
  const cancelOrders = async (ids) => { for (let i = 0; i < ids.length; i += 100) await patch(`orders?id=${q(inList(ids.slice(i, i + 100)))}&status=eq.pending_payment`, { status: 'cancelled' }); };
  return {
    isDemoStore: async (id) => { const s = (await rows(`stores?id=eq.${q(id)}&select=is_demo`))[0]; return !s || s.is_demo !== false; }, // 모르면 막는다
    storeBusy: async (id) => (await rows(`order_items?store_id=eq.${q(id)}&prep_status=eq.preparing&select=id&limit=1`)).length > 0,
    adWaiting: async (id) => {
      try { return (await rows(`store_ad_requests?store_id=eq.${q(id)}&done_at=is.null&paid_at=not.is.null&select=id&limit=1`)).length > 0; }
      catch (e) { if (e.status === 404 || e.status === 400) return false; throw e; } // 광고 신청 표가 없는 곳
    },
    customerBusy: async (uid) => {
      const open = await rows(`orders?user_id=eq.${q(uid)}&status=in.(paid,pending_payment)&select=status,order_items(prep_status),payments(order_id)`);
      return open.some((o) => (o.status === 'paid' ? (o.order_items || []).some((i) => i.prep_status === 'preparing' || i.prep_status === 'pending') : [].concat(o.payments || []).length > 0));
    },
    async closeStore(id) {
      await patch(`products?store_id=eq.${q(id)}`, { status: 'hidden', in_stock: false });
      const items = await rows(`order_items?store_id=eq.${q(id)}&prep_status=eq.pending&select=order_id,orders!inner(status)&orders.status=eq.pending_payment`);
      await cancelOrders([...new Set(items.map((i) => i.order_id))]);
      await patch(`quote_requests?store_id=eq.${q(id)}&status=in.(requested,countered,awaiting_payment)`, { status: 'rejected', merchant_response: { kind: 'reject', reason: '기타' } });
      try { await patch(`store_ads?store_id=eq.${q(id)}&ended_at=is.null`, { ended_at: new Date().toISOString() }); } catch (e) { if (e.status !== 404) throw e; }
      await patch(`stores?id=eq.${q(id)}`, { name: '탈퇴한 가게', intro: '', info: {} });
    },
    async closeCustomer(uid) {
      const open = await rows(`orders?user_id=eq.${q(uid)}&status=eq.pending_payment&select=id`);
      await cancelOrders(open.map((o) => o.id));
      await patch(`quote_requests?user_id=eq.${q(uid)}&status=in.(requested,countered,awaiting_payment)`, { status: 'cancelled' });
      await patch(`quote_requests?user_id=eq.${q(uid)}`, { customer_name: '탈퇴한 손님' });
      await patch(`chat_sessions?user_id=eq.${q(uid)}`, { title: '', messages: [], state: {} });
    },
    /** 계정을 지운다. 결제 기록 때문에 못 지우면 이름·메일을 지우고 잠근다 → 기록이 남았으면 true */
    async removeUser(me) {
      const path = `/auth/v1/admin/users/${q(me.id)}`;
      const paid = (await rows(`payments?select=order_id,orders!inner(user_id)&orders.user_id=eq.${q(me.id)}&limit=1`)).length > 0;
      if (!paid) {
        try { await call(path, { method: 'DELETE' }); return false; } catch (e) { if (e.status === 404) return false; /* 다른 기록이 붙잡고 있으면 아래처럼 잠근다 */ }
      }
      const user = (await call(path)) || {};
      const blank = Object.fromEntries(Object.keys(user.user_metadata || {}).map((k) => [k, null])); // null 을 보내야 지워진다
      try { await call('/auth/v1/logout?scope=global', { method: 'POST', token: me.token }); } catch { /* 아래에서 잠그므로 새로 들어올 수 없다 */ }
      await call(`/rest/v1/profiles?id=eq.${q(me.id)}`, { method: 'PATCH', body: { name: '탈퇴한 회원' } });
      for (const t of ['cart_items', 'likes']) await call(`/rest/v1/${t}?user_id=eq.${q(me.id)}`, { method: 'DELETE' });
      await call(path, { method: 'PUT', body: { email: `left-${me.id}@leave.invalid`, email_confirm: true, password: randomBytes(24).toString('base64url'), user_metadata: blank, ban_duration: '876000h' } });
      return true;
    },
  };
}
