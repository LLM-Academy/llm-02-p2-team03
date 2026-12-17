// 문의·견본 신청·알림 (2026-12-17 사용자: 글로 문의할 곳, 견본 신청할 곳, 알림). 함수 수(12개)가 꽉 차서 api/hit.mjs 가 ?view=talk 로 부른다.
//   GET  /api/hit?view=talk               내 대화 전부와 알림 (손님은 내 것, 상인은 우리 가게 것)
//   GET  /api/hit?view=talk&only=notes    알림만 (종 단추)
//   POST {action:'ask', fabric, body}                     손님: 가게에 물어보기
//   POST {action:'swatch', fabric, way, to, body}         손님: 견본 신청 (way: visit 가게에서 받기 · parcel 택배)
//   POST {action:'reply', id, body}                       그 손님 · 그 가게: 이어서 쓰기
//   POST {action:'swatch-done', id, result, body}         그 가게: 견본을 보냈어요(sent) · 어려워요(no)
//   POST {action:'read', id}  ·  {action:'seen'}          대화를 읽음 · 알림을 봄
//   POST {action:'event', kind, id}                       주문·견적이 바뀐 뒤: 서버가 표를 직접 읽어 상대에게 알림 (화면의 말은 믿지 않는다)
// 대화는 손님·원단마다 하나. 저장은 Redis (표는 바꾸지 않는다). 글은 RPUSH 로 붙여서 둘이 같이 써도 사라지지 않는다.
//   talk:t:{번호} 대화 정보 · talk:m:{번호} 글 · talk:u:{손님} / talk:s:{가게} 대화 번호들(시각 순)
//   note:u:{손님} / note:s:{가게} 알림 30개 · note:seen:… 본 시각 · note:once:… 같은 일을 두 번 알리지 않게
// 택배 주소는 상인이 [보냈어요]나 [어려워요]를 누르면 바로 지운다.
import { createHash } from 'node:crypto';

export const MAX_BODY = 500;
export const MAX_LINES = 200;   // 대화 하나의 글 수
export const MAX_THREADS = 100; // 손님 한 사람의 대화 수
export const PER_MINUTE = 8;
export const MAX_NOTES = 30;
const ID = /^[0-9a-f]{20}$/;
const KEY = /^[A-Za-z0-9_-]{1,64}$/;
const T = (id) => `talk:t:${id}`, M = (id) => `talk:m:${id}`, TO = (id) => `talk:to:${id}`;
const box = (side, id) => `talk:${side}:${id}`; // side: u 손님 · s 가게
const notes = (side, id) => `note:${side}:${id}`, seen = (side, id) => `note:seen:${side}:${id}`;
const no = (status, message) => ({ status, body: { error: message, message } });
const ok = (body = {}) => ({ status: 200, body: { ok: true, ...body } });
const text = (v) => String(v ?? '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').replace(/\n{3,}/g, '\n\n').trim();
const line = (v) => text(v).replace(/\s+/g, ' ');
const obj = (raw) => (Array.isArray(raw) ? Object.fromEntries(raw.filter((_, i) => i % 2 === 0).map((k, i) => [k, raw[i * 2 + 1]])) : raw || {});
const parse = (v) => { try { return typeof v === 'string' ? JSON.parse(v) : v; } catch { return null; } };
export const threadId = (uid, fabric) => createHash('sha256').update(`${uid}:${fabric}`).digest('hex').slice(0, 20);

/** 상대에게 알림 하나. target = { side:'u'|'s', id }, note = { title, text, href }, once 가 있으면 그 일은 한 번만. 메일은 열쇠가 있을 때만 */
export async function tell({ redis, mail, now }, target, note, { once, mailOnce } = {}) {
  if (!target.id) return false;
  if (once && (await redis([['SET', `note:once:${once}`, '1', 'EX', 15552000, 'NX']]))[0] !== 'OK') return false;
  const at = now().toISOString();
  try {
    await redis([['LPUSH', notes(target.side, target.id), JSON.stringify({ ...note, at })], ['LTRIM', notes(target.side, target.id), 0, MAX_NOTES - 1]]);
  } catch (e) {
    if (once) await redis([['DEL', `note:once:${once}`]]).catch(() => {}); // 다음에 다시 알릴 수 있게
    throw e;
  }
  if (mail && mail.on) { // 글을 여러 번 주고받아도 메일은 10분에 한 통
    try {
      if (!mailOnce || (await redis([['SET', `note:mail:${mailOnce}`, '1', 'EX', 600, 'NX']]))[0] === 'OK') await mail.send(target, note);
    } catch { /* 메일이 안 가도 사이트 알림은 남았다 */ }
  }
  return true;
}

const SELLER = '/seller/#talk', MINE = '/cart/#talk';

/** 주문·견적이 바뀐 뒤. 표를 읽어 지금 상태로 알린다 */
async function event(b, me, deps) {
  const { db } = deps, id = String(b.id || '');
  if (!KEY.test(id)) return no(400, '번호가 올바르지 않아요');
  const won = (n) => Number(n).toLocaleString('ko-KR') + '원';
  if (b.kind === 'order') { // 손님이 결제했다 → 가게마다 한 번
    const o = await db.order(id);
    if (!o || o.user_id !== me.id || o.status !== 'paid') return ok({ told: 0 });
    const by = new Map();
    for (const i of o.items) if (i.prep_status === 'preparing') by.set(i.store_id, [...(by.get(i.store_id) || []), i]);
    let told = 0;
    for (const [store, items] of by) {
      const more = items.length > 1 ? ` 외 ${items.length - 1}가지` : '';
      if (await tell(deps, { side: 's', id: store }, { title: '새 주문이 들어왔어요', text: `${items[0].product_name}${more}. 결제가 끝났으니 준비해 주세요.`, href: '/seller/#quote' }, { once: `paid:${id}:${store}` })) told++;
    }
    return ok({ told });
  }
  if (b.kind === 'item') { // 상인이 준비를 끝냈거나 품절로 취소했다 → 손님
    const i = await db.item(id);
    if (!i || me.role !== 'merchant' || !me.storeId || i.store_id !== me.storeId) return ok({ told: 0 });
    const note = i.prep_status === 'ready' ? { title: '원단이 준비됐어요', text: `${i.product_name} 준비가 끝났어요.` }
      : i.prep_status === 'cancelled' ? { title: '품절로 취소됐어요', text: `${i.product_name}이(가) 품절이라 ${won(i.amount)}을 환불했어요.` } : null;
    return ok({ told: note && await tell(deps, { side: 'u', id: i.user_id }, { ...note, href: '/cart/#orders' }, { once: `item:${id}:${i.prep_status}` }) ? 1 : 0 });
  }
  if (b.kind === 'quote') {
    const q = await db.quote(id);
    if (!q) return ok({ told: 0 });
    const kind = (q.merchant_response || {}).kind;
    if (me.role === 'merchant') {
      if (!me.storeId || q.store_id !== me.storeId) return ok({ told: 0 });
      const note = { awaiting_payment: { title: '견적이 수락됐어요', text: `${q.product_name} 견적을 가게에서 받아들였어요. 이제 결제할 수 있어요.` },
        countered: { title: '가게에서 다시 제안했어요', text: `${q.product_name} 견적을 확인해 주세요.` },
        rejected: { title: '견적을 받기 어렵대요', text: `${q.product_name}은(는) 이번에 어렵다고 해요.` } }[q.status];
      return ok({ told: note && await tell(deps, { side: 'u', id: q.user_id }, { ...note, href: `/?quote=1&s=${encodeURIComponent(q.session_id || '')}` }, { once: `quote:${id}:u:${q.status}` }) ? 1 : 0 });
    }
    if (q.user_id !== me.id) return ok({ told: 0 });
    const note = q.status === 'requested' ? { title: '새 견적 요청이 왔어요', text: `${q.product_name}. 답을 기다리고 있어요.` }
      : q.status === 'awaiting_payment' && kind === 'counter' ? { title: '손님이 제안을 받아들였어요', text: `${q.product_name}. 손님이 결제하면 다시 알려 드려요.` }
      : q.status === 'cancelled' ? { title: '손님이 견적을 취소했어요', text: `${q.product_name}. 준비하지 않아도 돼요.` } : null;
    return ok({ told: note && await tell(deps, { side: 's', id: q.store_id }, { ...note, href: '/seller/#quote' }, { once: `quote:${id}:s:${q.status}` }) ? 1 : 0 });
  }
  return no(400, '모르는 알림이에요');
}

/** 저장된 대화 → 화면에 보낼 모양. 사람 번호는 내보내지 않는다 */
function open(id, t, lines, to, side) {
  const mark = side === 's' ? t.readS : t.readU, by = side === 's' ? 'c' : 's';
  const list = (lines || []).map(parse).filter(Boolean);
  return {
    id, fabric: t.fabric, fabricName: t.fabricName, thumb: t.thumb || '', storeId: t.storeId, storeName: t.storeName,
    ...(side === 's' ? { name: t.name } : {}), last: t.last, closed: t.closed || '',
    swatch: t.sw ? { state: t.sw, way: t.swWay, at: t.swAt, ...(side === 's' && t.sw === 'asked' && to ? { to: parse(to) } : {}) } : null,
    lines: list.map((l) => ({ mine: l.by !== by, at: l.at, body: l.body, ...(l.k ? { k: l.k } : {}) })),
    unread: list.filter((l) => l.by === by && (!mark || l.at > mark)).length,
  };
}

/** input = { method, url, body, headers }, deps = { redis, who(headers) → { id, name, role, storeId } | null, db, mail, now } */
export async function handleTalk(input, { redis, who, db, mail = null, now = () => new Date() }) {
  const deps = { redis, db, mail, now };
  if (input.method !== 'GET' && input.method !== 'POST') return no(405, '지원하지 않는 요청이에요');
  const me = await who(input.headers);
  if (!me) return no(401, '로그인하면 쓸 수 있어요');
  const merchant = me.role === 'merchant';
  if (merchant && !me.storeId) return no(403, '가게가 연결되지 않은 계정이에요');
  const side = merchant ? 's' : 'u', home = merchant ? me.storeId : me.id;

  if (input.method === 'GET') {
    const [rawNotes, seenAt] = await redis([['LRANGE', notes(side, home), 0, MAX_NOTES - 1], ['GET', seen(side, home)]]);
    const list = (rawNotes || []).map(parse).filter(Boolean).map((n) => ({ title: n.title, text: n.text, href: n.href, at: n.at, isNew: !seenAt || n.at > seenAt }));
    const out = { notes: list, unread: list.filter((n) => n.isNew).length };
    if (new URL(input.url || '/', 'http://x').searchParams.get('only') === 'notes') return { status: 200, body: out };
    const ids = ((await redis([['ZRANGE', box(side, home), 0, MAX_THREADS - 1, 'REV']]))[0] || []).filter((x) => ID.test(x));
    if (!ids.length) return { status: 200, body: { ...out, threads: [] } };
    const raw = await redis(ids.flatMap((id) => [['HGETALL', T(id)], ['LRANGE', M(id), 0, -1], ['GET', TO(id)]]));
    const threads = ids.map((id, i) => [id, obj(raw[i * 3]), raw[i * 3 + 1], raw[i * 3 + 2]])
      .filter(([, t]) => (merchant ? t.storeId === me.storeId : t.uid === me.id)).map(([id, t, lines, to]) => open(id, t, lines, to, side));
    return { status: 200, body: { ...out, threads } };
  }

  const b = parse(input.body);
  if (!b || typeof b !== 'object') return no(400, '요청을 읽지 못했어요');
  if (b.action === 'seen') { await redis([['SET', seen(side, home), now().toISOString()]]); return ok(); }
  if (b.action === 'event') return event(b, me, deps);

  const writing = ['ask', 'swatch', 'reply', 'swatch-done'].includes(b.action);
  if (!writing && b.action !== 'read') return no(400, '모르는 요청이에요');
  const body = text(b.body);
  if (writing) {
    if (body.length > MAX_BODY) return no(400, `글은 ${MAX_BODY}자까지 쓸 수 있어요`);
    if (!body && (b.action === 'ask' || b.action === 'reply')) return no(400, '글을 적어 주세요');
    const rate = `talk:rate:${me.id}`;
    const [, n] = await redis([['SET', rate, '0', 'EX', 60, 'NX'], ['INCR', rate]]);
    if (Number(n) > PER_MINUTE) return no(429, '조금 쉬었다가 다시 보내 주세요');
  }
  const at = now().toISOString(), ms = now().getTime();
  /** 글 붙이기 + 대화를 맨 위로 + 쓴 사람은 읽은 것으로 */
  const push = async (id, t, l, more = []) => {
    const out = await redis([
      ['RPUSH', M(id), JSON.stringify({ by: merchant ? 's' : 'c', at, ...l })],
      ['HSET', T(id), 'last', at, merchant ? 'readS' : 'readU', at],
      ['ZADD', box('u', t.uid), ms, id], ['ZADD', box('s', t.storeId), ms, id], ...more,
    ]);
    if (!out[0]) throw new Error('글을 저장하지 못했어요'); // 보낸 줄 알고 기다리지 않게
  };
  const short = (s) => (s.length > 60 ? s.slice(0, 60) + '…' : s);

  if (b.action === 'ask' || b.action === 'swatch') {
    if (me.role !== 'customer') return no(403, '손님 계정으로 로그인하면 쓸 수 있어요');
    const fabric = String(b.fabric || '');
    if (!KEY.test(fabric)) return no(400, '없는 원단이에요');
    const p = await db.product(fabric);
    if (!p || p.status !== 'visible') return no(404, '지금은 볼 수 없는 원단이에요');
    const id = threadId(me.id, fabric);
    const [raw, lines, many] = await redis([['HGETALL', T(id)], ['LLEN', M(id)], ['ZCARD', box('u', me.id)]]);
    const old = obj(raw);
    if (!old.uid && Number(many) >= MAX_THREADS) return no(409, '문의가 너무 많아요. 전에 하던 대화에서 이어서 물어봐 주세요');
    if (Number(lines) >= MAX_LINES) return no(409, '이 대화는 글이 꽉 찼어요. 가게에 전화로 물어봐 주세요');
    const t = { uid: me.id, name: me.name, storeId: p.store_id, storeName: p.store_name, fabric, fabricName: p.name, thumb: p.thumb_path || '' };
    const keep = [['HSET', T(id), ...Object.entries(t).flat()]];
    if (b.action === 'ask') {
      await redis(keep);
      await push(id, t, { body });
      await tell(deps, { side: 's', id: t.storeId }, { title: '손님이 물어봤어요', text: `${p.name}: ${short(body)}`, href: SELLER }, { mailOnce: `${id}:s` });
      return ok({ id });
    }
    if (old.sw === 'asked') return no(409, '이미 견본을 신청했어요. 가게의 답을 기다려 주세요');
    const way = b.way;
    if (way !== 'visit' && way !== 'parcel') return no(400, '받는 방법을 골라 주세요');
    let to = null;
    if (way === 'parcel') {
      const v = b.to || {};
      to = { name: line(v.name), phone: line(v.phone), address: line(v.address) };
      if (!to.name || to.name.length > 30) return no(400, '받는 사람 이름을 적어 주세요');
      if (!/^[0-9 -]+$/.test(to.phone) || !/^0\d{8,10}$/.test(to.phone.replace(/\D/g, ''))) return no(400, '전화번호를 다시 봐 주세요');
      if (to.address.length < 8 || to.address.length > 150) return no(400, '받을 주소를 끝까지 적어 주세요');
    }
    // 두 번 눌러도 신청은 하나: 먼저 차지한 쪽만 이어 간다
    if ((await redis([['SET', `talk:lock:${id}`, '1', 'EX', 10, 'NX']]))[0] !== 'OK') return no(409, '신청하는 중이에요. 잠시만 기다려 주세요');
    if ((await redis([['HGET', T(id), 'sw']]))[0] === 'asked') return no(409, '이미 견본을 신청했어요. 가게의 답을 기다려 주세요'); // 기다리는 사이에 먼저 들어간 신청
    await redis([...keep, to ? ['SET', TO(id), JSON.stringify(to), 'EX', 7776000] : ['DEL', TO(id)]]); // 답이 없어도 주소는 90일 뒤 지워진다
    await push(id, t, { k: 'swatch', body: (way === 'parcel' ? '견본을 택배로 받고 싶어요.' : '견본을 가게에서 받고 싶어요.') + (body ? `\n${body}` : '') },
      [['HSET', T(id), 'sw', 'asked', 'swWay', way, 'swAt', at], ['DEL', `talk:lock:${id}`]]);
    await tell(deps, { side: 's', id: t.storeId }, { title: '견본 신청이 왔어요', text: `${p.name} · ${way === 'parcel' ? '택배' : '가게에서 받기'}`, href: SELLER });
    return ok({ id });
  }

  const id = String(b.id || '');
  if (!ID.test(id)) return no(404, '없는 대화예요');
  const [raw, lines] = await redis([['HGETALL', T(id)], ['LLEN', M(id)]]);
  const t = obj(raw);
  if (!t.uid || !(merchant ? t.storeId === me.storeId : t.uid === me.id)) return no(404, '없는 대화예요'); // 남의 대화인지 없는 대화인지 알려 주지 않는다
  if (b.action === 'read') { await redis([['HSET', T(id), merchant ? 'readS' : 'readU', at]]); return ok(); }
  if (t.closed) return no(409, '상대가 탈퇴해서 더 쓸 수 없는 대화예요');
  if (b.action === 'swatch-done') {
    if (!merchant) return no(403, '가게에서만 누를 수 있어요');
    if (b.result !== 'sent' && b.result !== 'no') return no(400, '모르는 답이에요');
    if (t.sw !== 'asked') return no(409, '이미 답한 견본 신청이에요');
    const said = b.result === 'no' ? '이 원단은 견본을 드리기 어려워요.' : t.swWay === 'parcel' ? '견본을 보냈어요.' : '견본을 준비했어요. 가게에 오시면 드릴게요.';
    await push(id, t, { k: b.result, body: said + (body ? `\n${body}` : '') }, [['HSET', T(id), 'sw', b.result], ['DEL', TO(id)]]);
    await tell(deps, { side: 'u', id: t.uid }, { title: b.result === 'no' ? '견본을 받기 어려워요' : t.swWay === 'parcel' ? '견본을 보냈어요' : '견본이 준비됐어요', text: `${t.storeName} · ${t.fabricName}`, href: MINE });
    return ok({ id });
  }
  if (Number(lines) >= MAX_LINES) return no(409, '이 대화는 글이 꽉 찼어요. 전화로 이야기해 주세요');
  await push(id, t, { body });
  if (merchant) await tell(deps, { side: 'u', id: t.uid }, { title: '가게에서 답이 왔어요', text: `${t.storeName}: ${short(body)}`, href: MINE }, { mailOnce: `${id}:u` });
  else await tell(deps, { side: 's', id: t.storeId }, { title: '손님이 물어봤어요', text: `${t.fabricName}: ${short(body)}`, href: SELLER }, { mailOnce: `${id}:s` });
  return ok({ id });
}

/** 탈퇴할 때: 손님이면 대화를 통째로 지우고, 상인이면 대화를 닫는다(손님의 글은 손님 것). 알림·주소도 지운다 */
export async function forgetTalk(me, { redis }) {
  const merchant = me.role === 'merchant', side = merchant ? 's' : 'u', home = merchant ? me.storeId : me.id;
  if (!home) return;
  const ids = ((await redis([['ZRANGE', box(side, home), 0, -1]]))[0] || []).filter((x) => ID.test(x));
  if (ids.length) {
    const ts = (await redis(ids.map((id) => ['HGETALL', T(id)]))).map(obj);
    await redis(ids.flatMap((id, i) => (merchant
      ? [['HSET', T(id), 'closed', 'store', 'storeName', '탈퇴한 가게', ...(ts[i].sw === 'asked' ? ['sw', 'no'] : [])], ['DEL', TO(id)]]
      : [['DEL', T(id)], ['DEL', M(id)], ['DEL', TO(id)], ...(ts[i].storeId ? [['ZREM', box('s', ts[i].storeId), id]] : [])])));
  }
  await redis([['DEL', box(side, home)], ['DEL', notes(side, home)], ['DEL', seen(side, home)], ['DEL', `talk:rate:${me.id}`]]);
}

// ── 진짜 연결 (Supabase · 메일) ──────────────────────────────

const conf = (env) => ({ url: (env.SUPABASE_URL || '').trim().replace(/\/+$/, ''), key: (env.SUPABASE_SECRET_KEY || '').trim() });
/** 비밀 열쇠로 Supabase 부르기. 실패하면 상태를 붙여 던진다 */
export function supabaseCall({ env = process.env, fetch: fetchFn = fetch } = {}) {
  const { url, key } = conf(env);
  return async (path, { method = 'GET', body, token } = {}) => {
    if (!url || !key) throw new Error('no config');
    const r = await fetchFn(`${url}${path}`, {
      method, headers: { apikey: key, Authorization: `Bearer ${token || key}`, ...(body ? { 'Content-Type': 'application/json' } : {}), ...(path.startsWith('/rest/') && method !== 'GET' ? { Prefer: 'return=minimal' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!r.ok) throw Object.assign(new Error(`데이터베이스 ${r.status}`), { status: r.status });
    return r.json().catch(() => null);
  };
}
const q = encodeURIComponent;

/** 로그인한 사람 → { id, name, role, storeId, token } | null */
export async function supabasePerson(headers, opts = {}) {
  const m = /^Bearer\s+(\S+)$/i.exec(String((headers || {}).authorization || '').trim());
  if (!m) return null;
  const call = supabaseCall(opts);
  let u;
  try { u = await call('/auth/v1/user', { token: m[1] }); } catch (e) { if (e.status && e.status < 500 && e.status !== 429) return null; throw e; }
  if (!u || typeof u.id !== 'string' || !u.id) return null;
  const p = ((await call(`/rest/v1/profiles?id=eq.${q(u.id)}&select=role,name,store_id`)) || [])[0] || {};
  return { id: u.id, name: String(p.name || '').trim().slice(0, 30) || '손님', role: p.role || 'customer', storeId: p.store_id || null, token: m[1] };
}

export function talkDb(opts = {}) {
  const call = supabaseCall(opts), one = async (path) => ((await call(`/rest/v1/${path}`)) || [])[0] || null;
  return {
    async product(id) {
      const p = await one(`products?id=eq.${q(id)}&select=id,name,store_id,status,thumb_path,stores(name)`);
      return p && { ...p, store_name: (p.stores || {}).name || '' };
    },
    async order(id) {
      const o = await one(`orders?id=eq.${q(id)}&select=id,user_id,status,order_items(store_id,product_name,prep_status)`);
      return o && { ...o, items: o.order_items || [] };
    },
    async item(id) {
      const i = await one(`order_items?id=eq.${q(id)}&select=id,store_id,product_name,amount,prep_status,orders(user_id)`);
      return i && { ...i, user_id: (i.orders || {}).user_id };
    },
    quote: (id) => one(`quote_requests?id=eq.${q(id)}&select=id,user_id,store_id,session_id,product_name,status,merchant_response`),
  };
}

/** 메일 (Brevo). Vercel 에 BREVO_API_KEY 와 MAIL_FROM(보내는 주소)이 있을 때만 켜진다. 글 내용은 메일에 넣지 않는다 */
export function brevoMail({ env = process.env, fetch: fetchFn = fetch } = {}) {
  const key = (env.BREVO_API_KEY || '').trim(), from = (env.MAIL_FROM || '').trim();
  const site = 'https://' + ((env.VERCEL_PROJECT_PRODUCTION_URL || '').trim() || 'axaa-three.vercel.app');
  const call = supabaseCall({ env, fetch: fetchFn });
  return {
    on: Boolean(key && from),
    async send(target, note) {
      const ids = target.side === 'u' ? [target.id] : ((await call(`/rest/v1/profiles?store_id=eq.${q(target.id)}&role=eq.merchant&select=id&limit=5`)) || []).map((p) => p.id);
      for (const id of ids) {
        const to = ((await call(`/auth/v1/admin/users/${q(id)}`)) || {}).email;
        if (!to || /\.(test|invalid|example)$/i.test(to)) continue; // 시연용 계정
        await fetchFn('https://api.brevo.com/v3/smtp/email', {
          method: 'POST', headers: { 'api-key': key, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(4000),
          body: JSON.stringify({ sender: { email: from, name: '큰장이음' }, to: [{ email: to }], subject: `[큰장이음] ${note.title}`, textContent: `${note.title}\n\n큰장이음에서 확인해 주세요.\n${site}${note.href}\n` }),
        });
      }
    },
  };
}
