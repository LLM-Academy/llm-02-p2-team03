// 소상공인시장진흥공단 상가(상권)정보 API 파싱·집계 (네트워크 없는 순수 함수들)
// 명세: https://www.data.go.kr/data/15012005/openapi.do

export const STORE_API = {
  base: 'https://apis.data.go.kr/B553077/api/open/sdsc2',
  // "행정동 단위 상가업소 조회". 명세 페이지에는 한글 이름만 있고 경로가 없다.
  // storeListInDong 는 확인 필요: 첫 실제 호출로 확인한다.
  inDongPath: 'storeListInDong',
  dataId: 'data.go.kr 15012005',
  license: '이용허락범위 제한 없음 (data.go.kr 표기, 공공누리 유형 확인 필요)',
  maxRows: 1000,
};

/** 비교 지역. 행정동 이름으로 거른다 (API 응답의 adongNm 기준). */
export const AREAS = [
  {
    area: '동대문',
    signguCd: ['11110', '11140'], // 서울 종로구, 서울 중구
    // 동대문종합시장(종로5·6가동), 평화시장 일대(광희동). 범위는 팀 확인 필요.
    adongNm: ['종로5·6가동', '광희동'],
  },
  {
    // 광장시장 원단 상가가 있는 동. 서울에서 섬유 점포가 가장 많은 동이라 따로 한 줄로 본다.
    // 전체 점포가 많은(8천여 곳) 도심 동이라 섬유 비중은 낮게 나온다.
    area: '광장시장 일대',
    signguCd: ['11110'], // 서울 종로구
    adongNm: ['종로1·2·3·4가동'],
  },
  {
    area: '서문시장',
    signguCd: ['27110'], // 대구 중구
    adongNm: ['대신동'],
  },
];

/**
 * 섬유 품목 그룹. 업종 소분류명(indsSclsNm)·중분류명·표준산업분류명(ksicNm)에 정규식을 건다.
 * 위에서부터 처음 맞는 그룹 하나로 분류한다.
 * 실제 데이터의 업종명을 보고 고친다 (category 목록 CSV 참고).
 */
// 코드는 상가(상권)정보 202609 파일에서 확인한 상권업종 소분류 코드.
// 코드가 없을 때만 소분류명(indsSclsNm)에 정규식을 건다. 중분류명("섬유·의복·신발 소매")은 쓰지 않는다.
export const TEXTILE_GROUPS = [
  { group: '커튼·침구', codes: ['G20906'], re: /커튼|침구|이불|블라인드/ }, // 침구류/커튼 소매업
  { group: '한복', codes: ['G20904'], re: /한복/ }, // 한복 소매업
  { group: '원단·직물', codes: ['G20909'], re: /원단|직물|섬유|포목|수예|편조|면사/ }, // 실/섬유제품 소매업
  // 패션 의류는 우리 범위 밖(동대문 플랫폼 영역)이라 참고로만 센다.
  // 남성·여성·유아용·기타 의류 소매업
  { group: '의류(참고)', codes: ['G20901', 'G20902', 'G20903', 'G20905'], re: /의류|의복|양복|셔츠|속옷|아동복|남성복|여성복/ },
];

/** 응답 JSON에서 store 배열과 totalCount를 꺼낸다. 두 가지 봉투 모양을 모두 받는다. */
export function parseStorePage(json) {
  const header = json?.header ?? json?.response?.header ?? {};
  const code = header.resultCode;
  if (code !== undefined && code !== '00' && code !== '03') {
    throw new Error(`API 오류 ${code}: ${header.resultMsg ?? ''}`);
  }
  const body = json?.body ?? json?.response?.body ?? {};
  let items = body.items ?? [];
  if (!Array.isArray(items)) items = items.item ?? [];
  if (!Array.isArray(items)) items = [items];
  return {
    items,
    totalCount: Number(body.totalCount ?? items.length),
    stdrYm: header.stdrYm ?? '',
    noData: code === '03',
  };
}

/** 개수 집계에 필요한 열만 남긴다. 상호명·지점명·세부 주소는 넣지 않는다. */
export const CLEAN_COLUMNS = [
  'bizesId', 'indsLclsCd', 'indsLclsNm', 'indsMclsCd', 'indsMclsNm', 'indsSclsCd', 'indsSclsNm',
  'ksicCd', 'ksicNm', 'ctprvnCd', 'ctprvnNm', 'signguCd', 'signguNm', 'adongCd', 'adongNm', 'stdrYm',
];

/**
 * 파일데이터(data.go.kr 15083033) CSV의 한글 열 이름 → API 필드 이름.
 * 페이지에 열 목록이 없어 이름은 확인 필요. 공백·괄호를 지운 뒤 비교한다.
 */
export const KOR_COLUMNS = {
  bizesId: ['상가업소번호'],
  indsLclsCd: ['상권업종대분류코드'],
  indsLclsNm: ['상권업종대분류명'],
  indsMclsCd: ['상권업종중분류코드'],
  indsMclsNm: ['상권업종중분류명'],
  indsSclsCd: ['상권업종소분류코드'],
  indsSclsNm: ['상권업종소분류명'],
  ksicCd: ['표준산업분류코드'],
  ksicNm: ['표준산업분류명'],
  ctprvnCd: ['시도코드'],
  ctprvnNm: ['시도명'],
  signguCd: ['시군구코드'],
  signguNm: ['시군구명'],
  adongCd: ['행정동코드'],
  adongNm: ['행정동명'],
};
export const REQUIRED_FILE_COLUMNS = ['indsSclsNm', 'signguCd', 'adongNm'];

const norm = (s) => String(s).replace(/[\s()（）_]/g, '');

/** 헤더 배열에서 각 API 필드의 열 위치를 찾는다. 필수 열이 없으면 헤더를 보여주며 실패한다. */
export function mapHeader(header) {
  const h = header.map(norm);
  const idx = {};
  for (const [field, names] of Object.entries(KOR_COLUMNS)) {
    const i = h.findIndex((x) => names.map(norm).includes(x) || x === field);
    if (i !== -1) idx[field] = i;
  }
  const missing = REQUIRED_FILE_COLUMNS.filter((f) => !(f in idx));
  if (missing.length) {
    throw new Error(`필요한 열을 못 찾음: ${missing.join(', ')}\n파일 헤더: ${header.join(' | ')}`);
  }
  return idx;
}

export function rowFromFile(cells, idx, stdrYm = '') {
  const item = {};
  for (const [field, i] of Object.entries(idx)) item[field] = (cells[i] ?? '').trim();
  return cleanStore(item, stdrYm);
}

export function cleanStore(item, stdrYm = '') {
  const row = {};
  for (const c of CLEAN_COLUMNS) row[c] = item[c] ?? '';
  if (!row.stdrYm) row.stdrYm = stdrYm;
  return row;
}

export function textileGroup(row) {
  if (row.indsSclsCd) return TEXTILE_GROUPS.find((g) => g.codes.includes(row.indsSclsCd))?.group ?? null;
  return TEXTILE_GROUPS.find((g) => g.re.test(row.indsSclsNm ?? ''))?.group ?? null;
}

// 행정동 이름은 파일에 "종로5.6가동", 다른 곳에 "종로5·6가동"으로 쓰여 가운뎃점·마침표를 지우고 비교한다.
const dongKey = (s) => String(s ?? '').replace(/[·.ㆍ\s]/g, '');

export function areaOf(row, areas = AREAS) {
  const d = dongKey(row.adongNm);
  return areas.find((a) => a.signguCd.includes(String(row.signguCd)) && a.adongNm.some((n) => dongKey(n) === d))?.area ?? null;
}

/**
 * 지역별 점포 수 비교표.
 * total_stores: 그 지역 전체 점포, textile_*: 그룹별 점포, share: 섬유(의류 제외) 비중 (계산값)
 */
export function compareAreas(rows, areas = AREAS) {
  const out = [];
  for (const a of areas) {
    const inArea = rows.filter((r) => areaOf(r, [a]));
    const counts = Object.fromEntries(TEXTILE_GROUPS.map((g) => [g.group, 0]));
    for (const r of inArea) {
      const g = textileGroup(r);
      if (g) counts[g]++;
    }
    const textile = Object.entries(counts)
      .filter(([g]) => g !== '의류(참고)')
      .reduce((s, [, n]) => s + n, 0);
    out.push({
      area: a.area,
      adong: a.adongNm.join('+'),
      total_stores: inArea.length,
      textile_stores: textile,
      textile_share_pct: inArea.length ? +((textile / inArea.length) * 100).toFixed(1) : 0,
      ...Object.fromEntries(Object.entries(counts).map(([g, n]) => [`n_${g}`, n])),
    });
  }
  return out;
}

/** 지역 안의 업종 소분류별 점포 수 (분류 규칙 점검용). */
export function categoryCounts(rows, areas = AREAS) {
  const map = new Map();
  for (const r of rows) {
    const area = areaOf(r, areas);
    if (!area) continue;
    const key = `${area}|${r.indsSclsCd || r.indsSclsNm}`;
    const cur = map.get(key) ?? {
      area, indsMclsNm: r.indsMclsNm, indsSclsCd: r.indsSclsCd, indsSclsNm: r.indsSclsNm,
      textile_group: textileGroup(r) ?? '', stores: 0,
    };
    cur.stores++;
    map.set(key, cur);
  }
  return [...map.values()].sort((a, b) => a.area.localeCompare(b.area) || b.stores - a.stores);
}
