// 칸마다 취소 (2026-12-15 사용자): 관리자가 취소한 칸은 지금 사이트 배너 그대로 두고, 나머지 칸만 새 배너로 올린다.
// 관리자 페이지 → api/admin/decide.mjs (keep) → banner-publish.yml (keep 입력) → 여기. 올리기 바로 전에 묶음(site/)을 고친다.
// 실행: node scripts/keep_live.mjs site "new,diy"   (SITE_URL 이 있어야 함. 꾸러미 설치 없이 돈다)
// 지금 배너를 하나라도 못 받으면 멈춘다: 취소한 칸이 새 배너로 올라가면 안 되니까.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SLOTS = ['holiday', 'season', 'diy', 'baby', 'trend', 'search', 'new'];

/** 'new,diy' → ['new', 'diy'] */
export function parseKeep(raw) {
  const list = [...new Set(String(raw ?? '').split(',').map((x) => x.trim()).filter(Boolean))];
  for (const slot of list) if (!SLOTS.includes(slot)) throw new Error(`없는 칸이에요: ${slot}`);
  if (list.length === SLOTS.length) throw new Error('7칸을 모두 취소했으면 올릴 것이 없어요');
  return list;
}

export async function keepLive({ siteDir, slots, siteUrl, fetchFn = fetch, log = console.log }) {
  if (!slots.length) return;
  const base = String(siteUrl ?? '').trim().replace(/\/+$/, '');
  if (!base) throw new Error('SITE_URL 이 없어 지금 배너를 받을 수 없어요');
  const get = async (rel) => {
    let res;
    try { res = await fetchFn(`${base}/${rel}`); } catch (err) { throw new Error(`지금 배너를 받지 못했어요: ${rel} (${err.message})`); }
    if (!res.ok) throw new Error(`지금 배너를 받지 못했어요: ${rel} (${res.status})`);
    return res;
  };
  const file = (name) => path.join(siteDir, name);
  const readJson = (name) => JSON.parse(fs.readFileSync(file(name), 'utf8'));
  const fresh = readJson('current.json');
  const live = await (await get(`current.json?t=${Date.now()}`)).json();

  // 1) 다 받을 때까지 묶음은 건드리지 않는다
  const pictures = []; // [저장할 위치, 내용]
  const kept = new Map();
  for (const slot of slots) {
    const b = (live.banners ?? []).find((x) => x.slot === slot);
    if (!b) throw new Error(`지금 배너에 '${slot}' 칸이 없어요`);
    // 같은 회차면 새 사진과 이름이 같다 → 'kept-' 를 붙인다. 폴더는 images/design 만 (다시 만들기 때 site.mjs 가 만드는 폴더)
    const take = async (rel, key) => {
      if (!rel) return rel;
      const to = `${fresh.week}/images/design/kept-${slot}-${key}${path.extname(rel) || '.jpg'}`;
      pictures.push([to, Buffer.from(await (await get(rel)).arrayBuffer())]);
      return to;
    };
    kept.set(slot, {
      ...b,
      image: await take(b.image, 'main'),
      images: b.images ? { left: await take(b.images.left, 'left'), right: await take(b.images.right, 'right') } : b.images,
      photos: b.photos ? Object.fromEntries(await Promise.all(Object.entries(b.photos).map(async ([k, v]) => [k, await take(v, k)]))) : b.photos,
    });
  }
  let liveScenes = {};
  try { liveScenes = (await (await get(`history.json?t=${Date.now()}`)).json()).find((h) => h.week === live.week)?.scenes ?? {}; } catch { /* 장면 기록은 없어도 된다 (다음 회차 그림이 비슷해질 수 있을 뿐) */ }

  // 2) 묶음 고치기
  for (const [to, data] of pictures) { fs.mkdirSync(path.dirname(file(to)), { recursive: true }); fs.writeFileSync(file(to), data); }
  fresh.banners = fresh.banners.map((b) => kept.get(b.slot) ?? b);
  if (kept.has('search') && live.searchWord) fresh.searchWord = live.searchWord;
  // 다음 회차가 읽는 기록: 실제로 올라가는 배너대로
  if (fs.existsSync(file('history.json'))) {
    const history = readJson('history.json');
    const h = history.find((x) => x.week === fresh.week);
    if (h) {
      h.searchWord = fresh.searchWord;
      h.photoFabrics = fresh.banners.map((b) => b.photoFabric?.id).filter(Boolean);
      h.ads = Object.fromEntries(fresh.banners.filter((b) => b.photoFabric?.ad).map((b) => [b.photoFabric.ad, b.slot]));
      const scenes = { ...(h.scenes ?? {}) };
      for (const slot of slots) { delete scenes[slot]; if (liveScenes[slot]) scenes[slot] = liveScenes[slot]; }
      h.scenes = scenes;
      fs.writeFileSync(file('history.json'), `${JSON.stringify(history, null, 2)}\n`);
    }
  }
  fs.writeFileSync(file('current.json'), `${JSON.stringify(fresh, null, 2)}\n`);
  log(`취소한 ${slots.length}칸은 지금 배너 그대로: ${slots.join(', ')} (사진 ${pictures.length}장)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await keepLive({ siteDir: process.argv[2] ?? 'site', slots: parseKeep(process.argv[3]), siteUrl: process.env.SITE_URL });
}
