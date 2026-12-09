// 전체 분류용 배치 만들기: data/voc_정리.csv 를 글자 수 기준으로 나눠 data/분류_작업/batch_XX.jsonl 로 저장한다.
// 각 줄: { voc_id, 출처종류, 원문, 신호 }  (신호 = 홍보·광고 표현, 판정 참고용)
// 실행: node scripts/classify_batches.mjs [배치당_글자수=35000] [배치당_최대건수=150]
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, readCsv, readJson, promoSignals } from './core.mjs';

const budget = Number(process.argv[2] ?? 35000);
const maxRows = Number(process.argv[3] ?? 150); // 한 배치에 너무 많은 건이 몰리지 않게
const rules = readJson('기준값.json').홍보광고_신호;
const out = path.join(DATA_DIR, '분류_작업');
fs.mkdirSync(out, { recursive: true });
for (const f of fs.readdirSync(out)) if (/^batch_\d+\.jsonl$/.test(f)) fs.rmSync(path.join(out, f));

const rows = readCsv(path.join(DATA_DIR, 'voc_정리.csv'));
const batches = [[]];
let size = 0;
for (const r of rows) {
  if ((size + r.원문.length > budget || batches.at(-1).length >= maxRows) && batches.at(-1).length) { batches.push([]); size = 0; }
  const s = promoSignals(r.원문, rules);
  batches.at(-1).push({ voc_id: r.voc_id, 출처종류: r.출처종류, 원문: r.원문, 신호: [...s.광고.map((w) => `광고:${w}`), ...s.홍보.map((w) => `홍보:${w}`)].join(', ') });
  size += r.원문.length;
}
batches.forEach((b, i) => fs.writeFileSync(path.join(out, `batch_${String(i + 1).padStart(2, '0')}.jsonl`), b.map((x) => JSON.stringify(x)).join('\n') + '\n'));
console.log(`배치 ${batches.length}개`, batches.map((b) => b.length).join(' '));
