// 손님 작품의 하트·댓글 (2026-12-16 사용자: 손님 계정으로 하트·댓글이 눌러지게). 무료 요금제 함수 수(12개) 때문에 api/hit.mjs 가 ?view=works 로 부른다.
//   GET  /api/hit?view=works                          누구나: 작품마다 하트 수·댓글. 로그인했으면 내가 누른 하트와 내 댓글 표시도
//   POST /api/hit?view=works {action:'like', work, on}        로그인한 사람: 하트 누르기·빼기 (한 사람이 한 작품에 하나)
//   POST /api/hit?view=works {action:'comment', work, body}   로그인한 사람: 댓글 남기기
//   POST /api/hit?view=works {action:'uncomment', work, id}   댓글 쓴 사람(또는 관리자): 지우기
//   손님이 작품을 올리고 고치고 지우기, 관리자 확인 (2026-12-17)  → 규칙은 _works_posts.mjs
// 저장은 방문자 수와 같은 Redis. 작품마다 works:likes:{작품}(사람 번호 묶음), works:comments:{작품}(댓글 번호 → 댓글).
// 사람 번호는 밖으로 내보내지 않는다 (내 것인지만 mine 으로 알려 준다).
import { randomUUID } from 'node:crypto';
import { handlePosts, postLists, readPosts, slot, POSTS, POST_ACTIONS } from './_works_posts.mjs';

const WORKS = Array.from({ length: 30 }, (_, i) => `w${String(i + 1).padStart(2, '0')}`); // data/works.json 의 작품 번호 모양
export const MAX_BODY = 300; // 댓글 글자 수
export const MAX_PER_WORK = 300; // 작품 하나에 남길 수 있는 댓글 수
export const PER_MINUTE = 5; // 한 사람이 1분에 남길 수 있는 댓글 수
const likes = (w) => `works:likes:${w}`;
const comments = (w) => `works:comments:${w}`;
const no = (status, message) => ({ status, body: { error: message, message } });

/** 로그인한 사람 → { id, name, admin, merchant(상인일 때만) } | null. 확인하지 못하면 던진다 */
export async function supabaseUser(headers, { env = process.env, fetch: fetchFn = fetch } = {}) {
  const m = /^Bearer\s+(\S+)$/i.exec(String((headers || {}).authorization || '').trim());
  if (!m) return null;
  const url = (env.SUPABASE_URL || '').trim().replace(/\/+$/, ''), key = (env.SUPABASE_SECRET_KEY || '').trim();
  if (!url || !key) throw new Error('no config');
  const u = await fetchFn(`${url}/auth/v1/user`, { headers: { apikey: key, Authorization: `Bearer ${m[1]}` } });
  if (u.status >= 500 || u.status === 429) throw new Error(`로그인 확인 ${u.status}`);
  if (!u.ok) return null;
  const user = await u.json().catch(() => null);
  if (!user || typeof user.id !== 'string' || !user.id) return null;
  const p = await fetchFn(`${url}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=role,name`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
  if (!p.ok) throw new Error('profiles');
  const row = ((await p.json().catch(() => [])) || [])[0] || {};
  return { id: user.id, name: String(row.name || '').trim().slice(0, 30) || '손님', admin: row.role === 'admin', ...(row.role === 'merchant' ? { merchant: true } : {}) };
}

/** HGETALL 결과([번호, 글, 번호, 글…] 또는 { 번호: 글 }) → 오래된 것부터 */
function readComments(raw, me) {
  const pairs = Array.isArray(raw) ? raw.filter((_, i) => i % 2).map((v, i) => [raw[i * 2], v]) : Object.entries(raw || {});
  return pairs.map(([id, v]) => { try { return { id, ...(typeof v === 'string' ? JSON.parse(v) : v) }; } catch { return null; } })
    .filter((c) => c && c.body)
    .sort((a, b) => (a.at < b.at ? -1 : 1))
    .map((c) => ({ id: c.id, author: c.name, at: c.at, body: c.body, mine: Boolean(me && (c.uid === me.id || me.admin)),
      ...(me && me.admin && c.uid !== me.id ? { other: true } : {}) })); // 관리자가 지울 수 있을 뿐 직접 쓴 것은 아닌 댓글
}

/** input = { method, body, headers }, deps = { redis(명령들) → 결과들, user(headers), photos(작품 사진 저장소), now } → { status, body } */
export async function handleWorks(input, { redis, user, photos, now = () => new Date() }) {
  const post = input.method === 'POST';
  if (!post && input.method !== 'GET') return no(405, '지원하지 않는 요청이에요');
  let me = null;
  try { me = await user(input.headers); } catch { if (post) return no(503, '로그인을 확인하지 못했어요. 잠시 뒤 다시 해 주세요'); }
  if (!post) {
    const [raw] = await redis([['HGETALL', POSTS]]);
    const lists = postLists(readPosts(raw), me, photos);
    const ids = [...WORKS, ...lists.posts.map((p) => p.id)]; // 확인받은 작품만: 확인 중인 작품은 하트·댓글도 나가지 않는다
    const out = await redis(ids.flatMap((w) => [['SCARD', likes(w)], ['HGETALL', comments(w)], me ? ['SISMEMBER', likes(w), me.id] : ['ECHO', '0']]));
    const works = {};
    ids.forEach((w, i) => {
      const n = Number(out[i * 3]) || 0, list = readComments(out[i * 3 + 1], me), liked = Boolean(me) && Number(out[i * 3 + 2]) === 1;
      if (n || list.length) works[w] = { likes: n, liked, comments: list };
    });
    return { status: 200, body: { works, ...lists } };
  }
  if (!me) return no(401, '로그인하면 하트와 댓글을 남길 수 있어요');
  let b = input.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = null; } }
  if (b && POST_ACTIONS.includes(b.action)) return handlePosts(b, me, { redis, photos, now });
  const w = b && b.work;
  if (!WORKS.includes(w)) {
    const shown = typeof w === 'string' && readPosts((await redis([['HGETALL', POSTS]]))[0]).some((p) => p.id === w && p.status === 'ok');
    if (!shown) return no(400, '없는 작품이에요');
  }

  if (b.action === 'like') {
    const [, n] = await redis([[b.on ? 'SADD' : 'SREM', likes(w), me.id], ['SCARD', likes(w)]]);
    return { status: 200, body: { likes: Number(n) || 0, liked: Boolean(b.on) } };
  }
  if (b.action === 'comment') {
    const body = String(b.body ?? '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').replace(/\n{3,}/g, '\n\n').trim();
    if (!body) return no(400, '댓글을 적어 주세요');
    if (body.length > MAX_BODY) return no(400, `댓글은 ${MAX_BODY}자까지 쓸 수 있어요`);
    const rate = `works:rate:${me.id}`;
    const [, count, size] = await redis([['SET', rate, '0', 'EX', '60', 'NX'], ['INCR', rate], ['HLEN', comments(w)]]);
    if (Number(count) > PER_MINUTE) return no(429, '댓글을 너무 빨리 남기고 있어요. 1분 뒤에 다시 해 주세요');
    if (Number(size) >= MAX_PER_WORK) return no(409, '이 작품에는 댓글이 가득 찼어요');
    const id = randomUUID(), at = now().toISOString();
    await redis([['HSET', comments(w), id, JSON.stringify({ uid: me.id, name: me.name, at, body })]]);
    return { status: 201, body: { comment: { id, author: me.name, at, body, mine: true } } };
  }
  if (b.action === 'uncomment') {
    const id = String(b.id || '');
    const [raw] = await redis([['HGET', comments(w), id]]);
    if (!raw) return no(404, '이미 지워진 댓글이에요');
    const c = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (c.uid !== me.id && !me.admin) return no(403, '내가 쓴 댓글만 지울 수 있어요');
    await redis([['HDEL', comments(w), id]]);
    return { status: 200, body: { ok: true } };
  }
  return no(400, '지원하지 않는 요청이에요');
}

/** 탈퇴할 때: 내 작품(사진·하트·댓글까지)과 다른 작품에 남긴 내 하트·댓글을 지운다 */
export async function forgetWorks(me, { redis, photos }) {
  const [raw, waiting] = await redis([['HGETALL', POSTS], ['GET', slot(me.id)]]);
  const posts = readPosts(raw), mine = posts.filter((p) => p.uid === me.id);
  if (mine.length) await redis(mine.flatMap((p) => [['HDEL', POSTS, p.id], ['DEL', likes(p.id)], ['DEL', comments(p.id)]]));
  const names = [...mine.map((p) => p.photo), waiting].filter(Boolean);
  if (names.length) { try { await photos.remove(names); } catch { /* 글이 지워져서 사진은 어디에도 안 나온다 */ } }
  const rest = [...WORKS, ...posts.filter((p) => p.uid !== me.id).map((p) => p.id)];
  const said = await redis(rest.map((w) => ['HGETALL', comments(w)]));
  const drop = rest.flatMap((w, i) => {
    const pairs = Array.isArray(said[i]) ? said[i].filter((_, k) => k % 2 === 0).map((id, k) => [id, said[i][k * 2 + 1]]) : Object.entries(said[i] || {});
    const ids = pairs.filter(([, v]) => { try { return (typeof v === 'string' ? JSON.parse(v) : v).uid === me.id; } catch { return false; } }).map(([id]) => id);
    return [['SREM', likes(w), me.id], ...ids.map((id) => ['HDEL', comments(w), id])];
  });
  await redis([...drop, ['DEL', slot(me.id)], ['DEL', `works:rate:${me.id}`]]);
}
