// 광고 중인 가게의 원단으로 배너 사진 그리기 (2026-12-15 사용자: "광고받은 가게의 원단이 배너에 사용되도록").
//   - 오늘 광고 중인 가게와 이번 회차 칸은 웹사이트 /api/ads 가 알려 준다 (관리자 화면에서 넣은 것, 누구나 볼 수 있는 공개 목록).
//   - 어느 칸에 둘지는 여기서 정해 배너에 적는다(photoFabric.ad). 웹사이트(kj-ads.js place)는 적힌 대로 그 배너에 광고를 붙인다.
//   - 못 읽으면 광고 없이 평소처럼 만든다 (회차는 멈추지 않음).
export const ADS_URL = 'https://axaa-three.vercel.app/api/ads';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** 이번 회차에 광고 중인 가게 [{ storeId, seat, slot, … }]. round: 만드는 회차 번호 (광고 칸은 회차마다 달라서 같은 회차일 때만 쓴다) */
export async function loadAds({ round, url = process.env.ADS_URL?.trim() || ADS_URL, fetchFn = fetch, log = () => {}, wait = pause }) {
  let why = '';
  for (let i = 0; i < 2; i++) {
    if (i) await wait(3000);
    try {
      const r = await fetchFn(url, { signal: AbortSignal.timeout(10_000) });
      if (!r.ok) throw new Error(`응답 ${r.status}`);
      const d = await r.json();
      if (!Array.isArray(d?.ads)) throw new Error('광고 목록이 아님');
      if (d.round !== round) { log('지금 회차가 아닌 배너라 광고 가게 원단은 쓰지 않아요'); return []; }
      return d.ads;
    } catch (err) { why = String(err?.message ?? err); }
  }
  log(`광고 가게를 못 읽어서 광고 없이 만들어요 (${why})`);
  return [];
}

/** 웹사이트 kj-ads.js·api/_ads.mjs 와 같은 순서. ⑥ search 는 광고 없음 */
export const AD_SLOTS = ['holiday', 'season', 'diy', 'baby', 'trend', 'new'];

/**
 * 칸마다 사진에 쓸 광고 가게 { season: 'S05' } (2026-12-15 사용자: "3일에 한번씩 다른 배너에서, 광고 받은 가게의 원단으로").
 * 광고 가게를 한꺼번에 나눈다: ① 한 곳이라도 더 배너에 → ② 지난 회차와 다른 배너 → ③ 칸 소재가 바로 맞는 배너 → ④ 이번 회차 자기 차례 배너.
 * (차례대로 먼저 넣으면 뒤 가게가 갈 곳이 없어지거나 같은 배너에 남는 일이 있었다)
 *   fit(slot, storeId) → 2 칸 소재에 맞음 · 1 계절·색·두께가 맞음 · 0 안 맞음
 *   previous: 지난 회차 { 가게: 칸 } (없으면 차례표의 앞 칸), now: 다시 만들기일 때 지금 배너 { 칸: 가게 }
 */
export function adStores(ads, { fit, previous = {}, now = {} }) {
  const list = [...(ads ?? [])].sort((a, b) => a.seat - b.seat).slice(0, AD_SLOTS.length);
  const before = (ad) => previous[ad.storeId] ?? AD_SLOTS[(AD_SLOTS.indexOf(ad.slot) + AD_SLOTS.length - 1) % AD_SLOTS.length];
  let best = { score: -1, at: {} };
  const walk = (i, at, score) => {
    if (i === list.length) { if (score > best.score) best = { score, at: { ...at } }; return; }
    if (score + (list.length - i) * 2100 <= best.score) return;
    const ad = list[i];
    for (const slot of AD_SLOTS) {
      if (at[slot]) continue;
      const f = fit(slot, ad.storeId);
      if (!f) continue;
      at[slot] = ad.storeId;
      walk(i + 1, at, score + 1000 + (slot === before(ad) ? 0 : 100) + (f > 1 ? 10 : 0) + (slot === ad.slot ? 5 : 0) + (now[slot] === ad.storeId ? 900 : 0));
      delete at[slot];
    }
    walk(i + 1, at, score);
  };
  walk(0, {}, 0);
  return best.at;
}
