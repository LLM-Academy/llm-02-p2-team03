// voc/ 의 CSV를 합쳐 data/voc_merged.csv 를 만들고, 1차 검수 표본(data/1차_표본.csv)을 뽑는다.
// 실행: voc분석 폴더에서 `npm run prepare:voc`
// 1차 표본은 한 번 뽑아 커밋하면 고정된다. 다시 뽑으려면 `npm run prepare:voc -- --새표본`
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, readJson, mergeVoc, stratifiedSample, toCsv, MERGED_COLUMNS } from './core.mjs';

const cfg = readJson('설정.json');
const { rows, report } = mergeVoc();
console.table(report);

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.writeFileSync(path.join(DATA_DIR, 'voc_merged.csv'), toCsv(rows, MERGED_COLUMNS));
const byType = rows.reduce((m, r) => ((m[r.출처종류] = (m[r.출처종류] ?? 0) + 1), m), {});
console.log(`합친 VOC: ${rows.length}건`, byType);

const sampleFile = path.join(DATA_DIR, '1차_표본.csv');
if (fs.existsSync(sampleFile) && !process.argv.includes('--새표본')) {
  console.log('1차 표본은 이미 있어 그대로 둡니다:', sampleFile);
} else {
  const sample = stratifiedSample(rows, cfg['1차_표본_수'], cfg.seed, cfg['1차_최소_글자수']);
  fs.writeFileSync(sampleFile, toCsv(sample, MERGED_COLUMNS));
  const per = sample.reduce((m, r) => ((m[r.원본파일] = (m[r.원본파일] ?? 0) + 1), m), {});
  console.log(`1차 표본 ${sample.length}건 저장`, per);
}
