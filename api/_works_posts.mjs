// 손님이 올린 작품 (2026-12-17 사용자: 손님 작품 칸의 [작품 올리기], 마이페이지에서 고치기·지우기). _works.mjs 가 부른다.
//   POST /api/hit?view=works {action:'photo'}                                       손님: 사진 올릴 자리 받기 (한 사람에 하나)
//   POST {action:'post', photo, title, body, fabrics}                                손님: 올리기 → '확인 중'
//   POST {action:'edit', work, title, body, fabrics, photo?}                         올린 손님: 고치기 → 다시 '확인 중'
//   POST {action:'delete', work}                                                     올린 손님(또는 관리자): 지우기
//   POST {action:'approve', work, rev} · {action:'reject', work, rev, reason}        관리자: 보이기 · 돌려보내기
// 관리자가 확인한 작품만 다른 사람에게 보인다. 고치면 다시 확인한다 (확인받은 뒤에 다른 사진으로 바꾸지 못하게).
// 저장: Redis works:posts (작품 번호 → 글). 사진은 저장소 thumbs 통의 works/ 폴더. 표(SQL)는 바꾸지 않는다.
import { randomUUID } from 'node:crypto';

export const POSTS = 'works:posts';
export const MAX_TITLE = 30;
export const MAX_TEXT = 300;
export const MAX_FABRICS = 5;
export const MAX_POSTS = 20; // 한 사람이 올려 둘 수 있는 작품 수
const MAX_PHOTO = 3 * 1024 * 1024; // 화면이 1400 으로 줄여 올리므로 보통 0.4MB
const ID = /^u[0-9a-f]{12}$/;
const FABRIC = /^[A-Za-z0-9_-]{1,40}$/;
export const slot = (uid) => `works:slot:${uid}`; // 받아 둔 사진 자리 (아직 작품에 안 쓴 것)
const no = (status, message) => ({ status, body: { error: message, message } });
const ok = (body, status = 200) => ({ status, body });
const day = (at) => new Date(Date.parse(at) + 9 * 3600000).toISOString().slice(0, 10);
const clean = (v) => String(v ?? '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '');

/** HGETALL 결과 → 새것부터 */
export function readPosts(raw) {
  const values = Array.isArray(raw) ? raw.filter((_, i) => i % 2) : Object.values(raw || {});
  return values.map((v) => { try { return typeof v === 'string' ? JSON.parse(v) : v; } catch { return null; } })
    .filter((p) => p && ID.test(p.id)).sort((a, b) => (a.at < b.at ? 1 : -1));
}
/** 밖으로 내보낼 모양 (사람 번호는 빼고) */
const open = (p, url) => ({ id: p.id, title: p.title, author: p.name, date: day(p.at), photo: url(p.photo), body: p.body, fabrics: p.fabrics });
export function postLists(posts, me, photos) {
  const url = photos ? photos.url : () => '';
  const out = { posts: posts.filter((p) => p.status === 'ok').map((p) => open(p, url)) };
  if (me) out.mine = posts.filter((p) => p.uid === me.id).map((p) => ({ ...open(p, url), status: p.status, reason: p.reason || '' }));
  if (me && me.admin) out.waiting = posts.filter((p) => p.status === 'wait').map((p) => ({ ...open(p, url), rev: p.rev }));
  return out;
}

function readForm(b) {
  const title = clean(b.title).replace(/\s+/g, ' ').trim();
  const body = clean(b.body).replace(/\n{3,}/g, '\n\n').trim();
  const fabrics = [...new Set(Array.isArray(b.fabrics) ? b.fabrics.map(String) : [])];
  if (!title) return { bad: '작품 이름을 적어 주세요' };
  if (title.length > MAX_TITLE) return { bad: `작품 이름은 ${MAX_TITLE}자까지 쓸 수 있어요` };
  if (body.length > MAX_TEXT) return { bad: `한마디는 ${MAX_TEXT}자까지 쓸 수 있어요` };
  if (fabrics.length > MAX_FABRICS) return { bad: `원단은 ${MAX_FABRICS}개까지 고를 수 있어요` };
  if (!fabrics.every((f) => FABRIC.test(f))) return { bad: '원단을 다시 골라 주세요' };
  return { title, body, fabrics };
}

export const POST_ACTIONS = ['photo', 'post', 'edit', 'delete', 'approve', 'reject'];
/** me 는 로그인한 사람. deps = { redis, photos: { sign, find, remove, url }, now } → { status, body } */
export async function handlePosts(b, me, { redis, photos, now }) {
  const posts = async () => readPosts((await redis([['HGETALL', POSTS]]))[0]);
  const save = (p) => redis([['HSET', POSTS, p.id, JSON.stringify(p)]]);
  const drop = async (name) => { try { await photos.remove([name]); } catch { /* 글은 이미 정리됐다. 사진만 남으므로 손님에게는 성공 */ } };
  /** 내가 받은 자리에 정말 사진이 올라왔나 → 안내 글 | null */
  const photoBad = async (name) => {
    const [mine] = await redis([['GET', slot(me.id)]]);
    if (!name || mine !== name) return '사진을 다시 골라 주세요';
    const f = await photos.find(name);
    return f && f.type === 'image/jpeg' && f.size > 0 && f.size <= MAX_PHOTO ? null : '사진이 다 올라가지 않았어요. 다시 골라 주세요';
  };

  if (b.action === 'photo' || b.action === 'post' || b.action === 'edit') {
    if (me.admin || me.merchant) return no(403, '작품은 손님 계정으로 올릴 수 있어요');
  }
  if (b.action === 'photo') {
    const name = `${randomUUID()}.jpg`;
    const [old] = await redis([['GET', slot(me.id)], ['SET', slot(me.id), name]]);
    if (old) await drop(old);
    return ok({ photo: name, ...(await photos.sign(name)) });
  }
  if (b.action === 'post') {
    const f = readForm(b);
    if (f.bad) return no(400, f.bad);
    if ((await posts()).filter((p) => p.uid === me.id).length >= MAX_POSTS) return no(409, `작품은 ${MAX_POSTS}개까지 올려 둘 수 있어요. 마이페이지에서 예전 작품을 지우고 올려 주세요`);
    const bad = await photoBad(b.photo);
    if (bad) return no(400, bad);
    const p = { id: `u${randomUUID().replace(/-/g, '').slice(0, 12)}`, uid: me.id, name: me.name, at: now().toISOString(), rev: 1, status: 'wait', photo: b.photo, ...f };
    await save(p);
    await redis([['DEL', slot(me.id)]]);
    return ok({ work: { ...open(p, photos.url), status: p.status, reason: '' } }, 201);
  }

  const p = ID.test(String(b.work)) ? (await posts()).find((x) => x.id === b.work) : null;
  if (!p) return no(404, '이미 지워진 작품이에요');
  if (b.action === 'edit') {
    if (p.uid !== me.id) return no(403, '내가 올린 작품만 고칠 수 있어요');
    const f = readForm(b);
    if (f.bad) return no(400, f.bad);
    const bad = b.photo ? await photoBad(b.photo) : null;
    if (bad) return no(400, bad);
    const next = { ...p, ...f, photo: b.photo || p.photo, rev: p.rev + 1, status: 'wait', reason: '' };
    await save(next);
    if (b.photo) { await redis([['DEL', slot(me.id)]]); await drop(p.photo); }
    return ok({ work: { ...open(next, photos.url), status: next.status, reason: '' } });
  }
  if (b.action === 'delete') {
    if (p.uid !== me.id && !me.admin) return no(403, '내가 올린 작품만 지울 수 있어요');
    await redis([['HDEL', POSTS, p.id], ['DEL', `works:likes:${p.id}`], ['DEL', `works:comments:${p.id}`]]);
    await drop(p.photo);
    return ok({ ok: true });
  }
  // 확인: 관리자만, 지금 보고 있는 그 글만 (보는 사이에 손님이 고쳤으면 다시 보게)
  if (!me.admin) return no(403, '관리자만 할 수 있어요');
  if (p.rev !== Number(b.rev) || p.status !== 'wait') return no(409, '그사이에 작품이 바뀌었어요. 다시 확인해 주세요');
  const reason = b.action === 'reject' ? clean(b.reason).trim().slice(0, 100) : '';
  await save({ ...p, status: b.action === 'approve' ? 'ok' : 'no', reason });
  return ok({ ok: true });
}
