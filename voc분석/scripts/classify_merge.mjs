// 전체 분류 합치기: data/분류_작업/out_XX.jsonl 을 검사해 data/voc_분류.csv 와 data/분류_보고.md 로 만든다.
// 검사: 모든 voc_id가 한 번씩 있는지, 값이 기준값.json 목록에 있는지. 칭찬은 칭찬_자동 값으로, X는 나머지 칸을 비운다.
// 실행: node scripts/classify_merge.mjs
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, readCsv, readJson, toCsv, AXES, isExcluded } from './core.mjs';

const opts = readJson('기준값.json');
const work = path.join(DATA_DIR, '분류_작업');
const src = readCsv(path.join(DATA_DIR, 'voc_정리.csv'));
const byId = new Map();
const problems = [];
const outs = fs.readdirSync(work).filter((f) => /^out_\d+\.jsonl$/.test(f)).sort();
const batches = fs.readdirSync(work).filter((f) => /^batch_\d+\.jsonl$/.test(f));
for (const f of outs) {
  fs.readFileSync(path.join(work, f), 'utf8').split('\n').filter((l) => l.trim()).forEach((line, i) => {
    let r;
    try { r = JSON.parse(line); } catch { problems.push(`${f} ${i + 1}행: JSON 오류`); return; }
    if (byId.has(r.voc_id)) problems.push(`${f}: ${r.voc_id} 중복`);
    byId.set(r.voc_id, r);
  });
}
const rows = [];
for (const s of src) {
  const r = byId.get(s.voc_id);
  const row = { ...s, 관련성: '', 단계: '', 유형: '', 강도: '', 원인: '', 품목: '', 검토: '', 메모: '' };
  if (!r) { problems.push(`${s.voc_id}: 판정 없음`); rows.push(row); continue; }
  for (const a of [...AXES, '검토', '메모']) row[a] = String(r[a] ?? '').trim();
  if (isExcluded(row)) for (const a of AXES.slice(1)) row[a] = '';
  else {
    if (row.유형 === '칭찬') Object.assign(row, opts.칭찬_자동);
    for (const a of AXES) {
      if (a === '원인' && !row[a]) { row.검토 = 'Y'; continue; }
      if (!opts.축[a].includes(row[a])) problems.push(`${s.voc_id}: ${a}=${row[a] || '(빈칸)'}`);
    }
  }
  row.검토 = row.검토 === 'Y' ? 'Y' : '';
  rows.push(row);
}
const cols = [...Object.keys(src[0]), ...AXES, '검토', '메모'];
fs.writeFileSync(path.join(DATA_DIR, 'voc_분류.csv'), toCsv(rows, cols));

// 보고서
const count = (xs, k) => xs.reduce((m, x) => ((m[x[k]] = (m[x[k]] ?? 0) + 1), m), {});
const O = rows.filter((r) => r.관련성 === 'O');
const pain = O.filter((r) => r.유형 !== '칭찬');
const table = (obj, h) => `| ${h} | 건수 |\n|---|---|\n` + Object.entries(obj).sort((a, b) => b[1] - a[1]).map(([k, v]) => `| ${k || '(빈칸)'} | ${v} |`).join('\n');
const cross = {};
for (const r of pain) { const k = `${r.단계} × ${r.원인 || '(원인 없음)'}`; cross[k] ??= { n: 0, s: 0, 출처: new Set() }; cross[k].n++; cross[k].s += Number(r.강도) || 0; cross[k].출처.add(r.출처종류); }
const crossRows = Object.entries(cross).sort((a, b) => b[1].s - a[1].s).map(([k, v]) => `| ${k} | ${v.n} | ${v.s} | ${(v.s / v.n).toFixed(1)} | ${v.출처.size} |`).join('\n');
const md = `# VOC 전체 분류 보고

- 분류 대상: \`data/voc_정리.csv\` ${src.length}건, 기준표 ${opts.기준표_버전}
- 분류: Claude 하위 에이전트 ${outs.length}개 배치 (지시문 \`data/분류_작업/지시문.md\`). 7차 검수에서 AI↔사람 87%, 사람끼리 95%로 검증한 기준.
- 판정 누락·값 오류: ${problems.length}건${problems.length ? ' (아래 목록)' : ''}
- 사람 확인 대상: 검토 Y ${rows.filter((r) => r.검토 === 'Y').length}건

## 관련성
${table(count(rows, '관련성'), '관련성')}

## 유형 (관련성 O ${O.length}건)
${table(count(O, '유형'), '유형')}

## 출처별 (관련성 O)
${table(count(O, '출처종류'), '출처')}

## 불만·요청·질문 ${pain.length}건: 단계
${table(count(pain, '단계'), '단계')}

## 불만·요청·질문: 원인
${table(count(pain, '원인'), '원인')}

## 불만·요청·질문: 단계 × 원인 (강도 합 순)
강도 합 = 건수 × 강도(1~3)의 합. 페인포인트 우선순위 후보이며, Top 3는 근거 VOC 원문을 사람이 확인한 뒤 정한다.

| 단계 × 원인 | 건수 | 강도 합 | 평균 강도 | 출처 종류 수 |
|---|---|---|---|---|
${crossRows}
${problems.length ? `\n## 판정 누락·값 오류\n${problems.slice(0, 200).map((p) => `- ${p}`).join('\n')}\n` : ''}`;
fs.writeFileSync(path.join(DATA_DIR, '분류_보고.md'), md);
console.log(`배치 ${batches.length}개 중 결과 ${outs.length}개, 판정 ${byId.size}/${src.length}, 문제 ${problems.length}건 → data/voc_분류.csv, data/분류_보고.md`);
if (problems.length) console.log(problems.slice(0, 20).join('\n'));
