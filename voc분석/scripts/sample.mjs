// 검수 표본 뽑기: data/voc_정리.csv 에서 출처종류마다 고르게 뽑아 data/<라운드>_표본.csv 로 저장한다.
// 실행: `npm run sample -- 2차` (이미 있으면 그대로 둔다. 다시 뽑으려면 --새표본)
// 검수자가 키워드·원본분류를 보고 따라가지 않도록 표본 파일에는 넣지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, readJson, readCsv, toCsv, stratifiedSample, MERGED_COLUMNS } from './core.mjs';

const round = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? readJson('설정.json').현재_라운드;
const cfg = readJson('설정.json');
const n = cfg[`${round}_표본_수`] ?? 20;
const minLen = cfg[`${round}_최소_글자수`] ?? 30;
const out = path.join(DATA_DIR, `${round}_표본.csv`);
if (fs.existsSync(out) && !process.argv.includes('--새표본')) {
  console.log(`${out} 가 이미 있어 그대로 둡니다. 다시 뽑으려면 --새표본`);
  process.exit(0);
}
// 키워드가 하나도 없는 VOC(짧은 반응 등)는 표본에서 뺀다. 판정 연습이 되는 건만.
// 이전 라운드 표본에 나온 글은 다시 뽑지 않는다.
const used = new Set(fs.readdirSync(DATA_DIR).filter((f) => /^\d+차_표본\.csv$/.test(f) && f !== `${round}_표본.csv`)
  .flatMap((f) => readCsv(path.join(DATA_DIR, f)).map((r) => r.voc_id)));
const rows = readCsv(path.join(DATA_DIR, 'voc_정리.csv')).filter((r) => r.키워드없음 !== 'Y' && !used.has(r.voc_id));
const sample = stratifiedSample(rows, n, cfg.seed + parseInt(round, 10) * 7, minLen, '출처종류');
fs.writeFileSync(out, toCsv(sample, MERGED_COLUMNS));
console.log(`${round} 표본 ${sample.length}건 저장`, sample.reduce((m, r) => ((m[r.출처종류] = (m[r.출처종류] ?? 0) + 1), m), {}));
