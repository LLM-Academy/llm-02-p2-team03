// ⑥칸: 손님이 실제로 검색한 원단 수를 웹사이트에서 읽는다 (2026-12-17 사용자: "손님이 검색하는 걸 보고 6번 배너를").
//   세는 곳: 웹사이트 api/_searches.mjs (검색창 + 견적 도우미, 원단 이름만). 못 읽거나 검색이 적으면 null → 계절 소재로 정한다.
import { loadPhotoFabrics, matchOf } from './photo_fabric.mjs';

export const SEARCH_URL = 'https://axaa-three.vercel.app/api/hit?view=search';
/** 최근 7일에 이만큼은 찾아야 '손님이 많이 찾는'이라고 한다 (한두 명이 찾은 것을 많이 찾는다고 하지 않게) */
export const MIN_SEARCHES = 5;

/** 많이 찾은 원단 중 배너 사진을 만들 실제 원단이 있는 것만 남긴다 → { weeks, rows } | null */
export function usable(data, photoFabrics = loadPhotoFabrics()) {
  if (!Array.isArray(data?.weeks) || !Array.isArray(data?.rows)) return null;
  const rows = data.rows.filter((r) => typeof r?.word === 'string' && Array.isArray(r.counts) && r.counts.length === data.weeks.length
    && Number(r.counts.at(-1)) >= MIN_SEARCHES && photoFabrics.some((f) => matchOf(f, [r.word])));
  return rows.length ? { weeks: data.weeks, rows } : null;
}

export async function loadSearches({ url = process.env.SEARCH_URL?.trim() || SEARCH_URL, fetchFn = fetch, photoFabrics, log = () => {} } = {}) {
  try {
    const r = await fetchFn(url, { signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new Error(`응답 ${r.status}`);
    const data = usable(await r.json(), photoFabrics);
    if (!data) log(`최근 7일에 ${MIN_SEARCHES}번 이상 찾은 원단이 아직 없어요`);
    return data;
  } catch (err) { log(`손님 검색 수를 못 읽었어요 (${err?.message ?? err})`); return null; }
}
