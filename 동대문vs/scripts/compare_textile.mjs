// 수집된 점포 CSV로 동대문 vs 서문시장 섬유 점포 수를 비교한다.
// 실행: 동대문vs 폴더에서 `npm run compare:textile [-- B_stores_YYYYMMDD.csv]`
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, parseCsv, saveClean, today } from './lib.mjs';
import { compareAreas, categoryCounts } from './stores.mjs';

const cleanDir = path.join(DATA_DIR, 'clean');
const input = process.argv[2]
  ?? fs.readdirSync(cleanDir).filter((f) => /^B_stores_\d{8}\.csv$/.test(f)).sort().at(-1);
if (!input) {
  console.log('B_stores_*.csv 가 없습니다. 먼저 npm run collect:stores');
  process.exit(1);
}

const srcFile = path.join(cleanDir, input);
const rows = parseCsv(fs.readFileSync(srcFile, 'utf8'));
const srcMeta = JSON.parse(fs.readFileSync(srcFile.replace(/\.csv$/, '.meta.json'), 'utf8'));
const date = today();
const meta = {
  source_url: srcMeta.source_url,
  table_id: srcMeta.table_id,
  license: srcMeta.license,
  is_preliminary: false,
  reference_month: srcMeta.reference_month,
  derived_from: `data/clean/${input}`,
  note: 'textile_share_pct 는 계산값 = textile_stores / total_stores × 100. 섬유 합계에 의류(참고)는 넣지 않음.',
};

const cmp = compareAreas(rows);
const cats = categoryCounts(rows);
saveClean(`B_textile_store_compare_${date}.csv`, cmp, meta);
saveClean(`B_textile_store_categories_${date}.csv`, cats, {
  ...meta,
  note: '지역 안 업종 소분류별 점포 수. textile_group 이 빈 칸이면 섬유로 세지 않은 업종.',
});

console.table(cmp);
console.log('\n섬유 그룹으로 분류된 업종 소분류:');
console.table(cats.filter((c) => c.textile_group));
