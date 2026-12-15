// 광고 중인 가게의 원단으로 배너 사진 그리기 (2026-12-15 사용자: "광고받은 가게의 원단이 배너에 사용되도록").
//   - 오늘 광고 중인 가게와 이번 회차 칸은 웹사이트 /api/ads 가 알려 준다 (관리자 화면에서 넣은 것, 누구나 볼 수 있는 공개 목록).
//   - 어느 칸에 둘지는 웹사이트와 같은 규칙(웹사이트/js/kj-ads.js place)으로 정한다: 자기 칸 주제에 맞는 원단이 없으면 맞는 다음 칸.
//   - 못 읽으면 광고 없이 평소처럼 만든다 (회차는 멈추지 않음).
import { createRequire } from 'node:module';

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

/**
 * 칸마다 사진에 쓸 광고 가게 { season: 'S05' }
 * slots: [{ slot, fabrics: 그 칸 주제에 맞는 사진 원단들, photo: 지금 배너 사진의 원단(다시 만들기일 때) | null }]
 */
export function adStores(ads, slots) {
  if (!ads?.length) return {};
  const KJAds = createRequire(import.meta.url)('../../웹사이트/js/kj-ads.js');
  const store = new Map(slots.flatMap((s) => [...s.fabrics, s.photo].filter(Boolean)).map((f) => [f.id, f.storeId]));
  const { bySlot } = KJAds.place(ads, slots.map((s) => ({ slot: s.slot, ids: s.fabrics.map((f) => f.id), matched: s.fabrics.length, photo: s.photo?.id ?? null })), (id) => store.get(id));
  return Object.fromEntries(Object.entries(bySlot).map(([slot, x]) => [slot, x.ad.storeId]));
}
