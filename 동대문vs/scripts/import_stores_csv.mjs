// data.go.kr 에서 직접 내려받은 상가(상권)정보 CSV(서울·대구)를 읽어
// 비교 지역의 시군구 점포만 골라 data/clean/B_stores_YYYYMMDD.csv 로 저장한다.
// 실행: 동대문vs 폴더에서 `npm run import:stores [-- 파일1.csv 파일2.csv]`
//       파일을 안 주면 data/raw/ 안의 모든 .csv 를 읽는다.
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, saveClean, today } from './lib.mjs';
import { readCsvFile } from './csvstream.mjs';
import { AREAS, mapHeader, rowFromFile, CLEAN_COLUMNS } from './stores.mjs';

const rawDir = path.join(DATA_DIR, 'raw');
const files = process.argv.slice(2).length
  ? process.argv.slice(2)
  : fs.readdirSync(rawDir).filter((f) => /\.csv$/i.test(f)).map((f) => path.join(rawDir, f));
if (!files.length) {
  console.log('data/raw/ 에 CSV가 없습니다. data.go.kr 15083033 에서 서울·대구 파일을 받아 넣어 주세요.');
  process.exit(1);
}

// 파일 이름에 기준년월(예: 202609)이 있으면 쓴다. 없으면 빈 칸 (확인 필요).
const ymOf = (f) => path.basename(f).match(/(20\d{2})(0[1-9]|1[0-2])/)?.slice(1, 3).join('') ?? '';

const wanted = new Set(AREAS.flatMap((a) => a.signguCd));
const rows = [];
const report = [];

for (const file of files) {
  let idx = null;
  let kept = 0;
  const ym = ymOf(file);
  const info = await readCsvFile(file, (cells, header) => {
    idx ??= mapHeader(header);
    const r = rowFromFile(cells, idx, ym);
    if (wanted.has(r.signguCd)) { rows.push(r); kept++; }
  });
  report.push({ file: path.basename(file), encoding: info.encoding, delimiter: JSON.stringify(info.delimiter), rows: info.rows, kept });
}

console.table(report);
if (!rows.length) {
  console.log(`비교 지역 시군구(${[...wanted].join(', ')}) 점포가 하나도 없습니다. 서울·대구 파일이 맞는지, 시군구코드 열을 확인해 주세요.`);
  process.exit(1);
}

const file = saveClean(
  `B_stores_${today()}.csv`,
  rows,
  {
    source_url: 'https://www.data.go.kr/data/15083033/fileData.do',
    table_id: 'data.go.kr 15083033 (소상공인시장진흥공단_상가(상권)정보, 파일데이터)',
    license: '이용허락범위 제한 없음 (data.go.kr 표기, 공공누리 유형 확인 필요)',
    is_preliminary: false,
    reference_month: [...new Set(rows.map((r) => r.stdrYm))].filter(Boolean).join(',') || '확인 필요',
    source_files: report.map((r) => r.file),
    note: `사람이 직접 내려받은 파일. 시군구 ${[...wanted].join(', ')} 점포만 남김. 상호명·지점명·주소는 저장하지 않음.`,
  },
  CLEAN_COLUMNS,
);
console.log(`저장: ${file} (${rows.length}건)`);
