// 상가(상권)정보 API로 비교 지역의 시군구 전체 점포를 받아 저장한다.
// 실행: 동대문vs 폴더에서 `npm run collect:stores`  (키: .env 의 DATA_GO_KR_KEY, "일반 인증키(Decoding)")
import { loadEnv, maskUrl, fetchJson, saveRaw, saveClean, today } from './lib.mjs';
import { STORE_API, AREAS, parseStorePage, cleanStore, CLEAN_COLUMNS } from './stores.mjs';

loadEnv();
const KEY = process.env.DATA_GO_KR_KEY;
if (!KEY) {
  console.log('DATA_GO_KR_KEY 가 없어 상가정보 수집을 건너뜁니다. 동대문vs/.env.example 참고.');
  process.exit(0);
}

function pageUrl(signguCd, pageNo) {
  const u = new URL(`${STORE_API.base}/${STORE_API.inDongPath}`);
  u.searchParams.set('serviceKey', KEY);
  u.searchParams.set('pageNo', String(pageNo));
  u.searchParams.set('numOfRows', String(STORE_API.maxRows));
  u.searchParams.set('divId', 'signguCd');
  u.searchParams.set('key', signguCd);
  u.searchParams.set('type', 'json');
  return u.toString();
}

const date = today();
const signguList = [...new Set(AREAS.flatMap((a) => a.signguCd))];
const rows = [];
const raw = {};
let stdrYm = '';

for (const sg of signguList) {
  raw[sg] = [];
  let page = 1, total = Infinity, got = 0;
  while (got < total) {
    const url = pageUrl(sg, page);
    const json = await fetchJson(url);
    raw[sg].push(json);
    const p = parseStorePage(json);
    if (p.noData) break;
    total = p.totalCount;
    stdrYm ||= p.stdrYm;
    for (const it of p.items) rows.push(cleanStore(it, p.stdrYm));
    got += p.items.length;
    console.log(`${sg} page ${page}: ${p.items.length}건 (누적 ${got}/${total})`);
    if (p.items.length === 0) break;
    page++;
    await new Promise((r) => setTimeout(r, 200));
  }
}

saveRaw(`B_stores_signgu_${date}.json`, raw);
const file = saveClean(
  `B_stores_${date}.csv`,
  rows,
  {
    source_url: maskUrl(pageUrl('{signguCd}', '{pageNo}')),
    table_id: STORE_API.dataId,
    license: STORE_API.license,
    is_preliminary: false,
    reference_month: stdrYm,
    note: `시군구 ${signguList.join(', ')} 전체 점포. 상호명·지점명·세부주소는 저장하지 않음.`,
  },
  CLEAN_COLUMNS,
);
console.log(`저장: ${file} (${rows.length}건, 기준년월 ${stdrYm || '응답에 없음'})`);
