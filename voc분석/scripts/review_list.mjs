// 사람 확인 목록: data/voc_분류.csv 에서 검토 Y + (관련성 O 인데 광고·홍보 신호) 를 뽑아 data/확인_목록.csv 로 만든다.
// 이미 확인_목록.csv 가 있으면 사람이 채운 칸(확인_*)은 voc_id 기준으로 그대로 둔다.
// 실행: node scripts/review_list.mjs
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, readCsv, readJson, toCsv, AXES, promoSignals } from './core.mjs';

const rules = readJson('기준값.json').홍보광고_신호;
const file = path.join(DATA_DIR, '확인_목록.csv');
const keep = new Map(fs.existsSync(file) ? readCsv(file).map((r) => [r.voc_id, r]) : []);
const FILL = ['확인_결과', ...AXES.map((a) => `확인_${a}`), '확인자', '확인_메모'];
const out = [];
for (const r of readCsv(path.join(DATA_DIR, 'voc_분류.csv'))) {
  const s = promoSignals(r.원문, rules);
  const sig = [...s.광고.map((w) => `광고:${w}`), ...s.홍보.map((w) => `홍보:${w}`)].join(', ');
  const why = [r.검토 === 'Y' && '검토', sig && r.관련성 === 'O' && '광고·홍보 신호'].filter(Boolean).join('+');
  if (!why) continue;
  const row = { voc_id: r.voc_id, 확인_사유: why, 출처종류: r.출처종류, 신호: sig, 제목: r.제목, 원문: r.원문 };
  for (const a of [...AXES, '메모']) row[`AI_${a}`] = r[a];
  for (const f of FILL) row[f] = keep.get(r.voc_id)?.[f] ?? '';
  out.push(row);
}
out.sort((a, b) => a.확인_사유.localeCompare(b.확인_사유) || a.출처종류.localeCompare(b.출처종류));
const cols = ['voc_id', '확인_사유', '출처종류', '신호', '제목', '원문', ...[...AXES, '메모'].map((a) => `AI_${a}`), ...FILL];
fs.writeFileSync(file, toCsv(out, cols));
const by = out.reduce((m, r) => ((m[r.확인_사유] = (m[r.확인_사유] ?? 0) + 1), m), {});
const done = out.filter((r) => r.확인_결과).length;
console.log(`확인 대상 ${out.length}건`, by, `확인 완료 ${done}건 → data/확인_목록.csv`);
