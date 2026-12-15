// 가게 사진 규칙 (2026-12-15 사용자 요청): 사장님이 상인 센터에서 올린 사진, 없으면 웹사이트의 기본 그림(images/stores/).
//   - 저장: Supabase 저장소 thumbs 통의 stores/<가게 번호>.<올린 때>.jpg. 표는 바꾸지 않는다. 가장 나중 것이 지금 사진.
//   - 올리는 자리는 로그인한 상인의 자기 가게 것만 서버가 내준다 (보낸 가게 번호는 보지 않음).
//   - 무료 요금제 함수 수(12개) 때문에 새 함수를 만들지 않고 api/ads.mjs 가 ?view=store-photos 로 부른다.
const NAME = /^([A-Za-z0-9_-]{1,64})\.(\d{1,16})\.jpg$/;
const MAX = 2 * 1024 * 1024; // 화면이 1200x750 으로 줄여 올리므로 보통 0.3MB

const fail = (status, message, error = 'store-photo') => ({ status, body: { error, message } });
const parseBody = (b) => {
  if (b && typeof b === 'object') return b;
  try { return JSON.parse(b) || {}; } catch { return {}; }
};
const entries = (files) => files.map((f) => ({ ...f, m: NAME.exec(f.name) })).filter((f) => f.m)
  .map((f) => ({ name: f.name, storeId: f.m[1], at: Number(f.m[2]), ok: f.type === 'image/jpeg' && f.size <= MAX }))
  .sort((a, b) => b.at - a.at);

/** deps = { photos: { list, sign, remove, url }, who, now } → { status, body } */
export async function handleStorePhotos(input, { photos, who, now = new Date() }) {
  const method = String(input.method || 'GET').toUpperCase();
  if (method === 'GET') {
    try {
      const out = {};
      for (const f of entries(await photos.list())) if (f.ok && !out[f.storeId]) out[f.storeId] = photos.url(f.name);
      return { status: 200, body: { photos: out } };
    } catch { return { status: 200, body: { photos: {} } }; } // 못 읽으면 기본 그림
  }
  if (method !== 'POST') return fail(405, '지원하지 않는 요청이에요');
  try {
    const user = await who(input);
    if (!user) return fail(401, '로그인이 필요해요', 'auth');
    if (user.role !== 'merchant' || !user.storeId) return fail(403, '상인 계정으로 로그인해 주세요', 'auth');
    const { action } = parseBody(input.body);
    if (action !== 'slot' && action !== 'reset') return fail(400, '모르는 요청이에요');
    const mine = entries(await photos.list()).filter((f) => f.storeId === user.storeId);
    // 새 사진이 다 올라올 때까지 지금 사진 하나는 남긴다 (올리다 실패해도 사진이 사라지지 않게)
    const keep = action === 'slot' ? mine.find((f) => f.ok) : null;
    const old = mine.filter((f) => f !== keep).map((f) => f.name);
    if (old.length) await photos.remove(old);
    if (action === 'reset') return { status: 200, body: { ok: true, storeId: user.storeId } };
    const name = `${user.storeId}.${now.getTime()}.jpg`;
    if (!NAME.test(name)) return fail(400, '가게 번호를 알 수 없어요');
    return { status: 200, body: { storeId: user.storeId, ...(await photos.sign(name)), url: photos.url(name) } };
  } catch (e) {
    return fail(503, (e && e.userMessage) || '잠시 후 다시 시도해 주세요');
  }
}
