// 검수 일치율을 터미널에 출력한다. 실행: `npm run result` (git pull 한 뒤)
import path from 'node:path';
import { DATA_DIR, readCsv, readJson, allLabels, agreement } from './core.mjs';

// 라운드: `npm run result -- 1차` 처럼 줄 수 있고, 없으면 설정.json 의 현재_라운드
const round = process.argv[2] ?? readJson('설정.json').현재_라운드 ?? '1차';
console.log(`${round} 검수 결과`);
const ids = readCsv(path.join(DATA_DIR, `${round}_표본.csv`)).map((r) => r.voc_id);
const r = agreement(allLabels(), readCsv(path.join(DATA_DIR, `ai_${round}.csv`)), round, ids);
console.log('검수자 완료:', r.완료, r.AI있음 ? '(AI 판정 있음)' : '(AI 판정 없음)');
console.table(Object.fromEntries(Object.entries(r.축).map(([a, v]) => [a, {
  '사람끼리 %': v.사람끼리, '사람 쌍': v.사람끼리_비교수, 'AI↔사람 %': v.AI_사람, 'AI 비교': v.AI_사람_비교수,
}])));
console.log(`갈린 건: ${r.건별.filter((x) => x.갈린축.length).length} / ${ids.length}`);
const cfg = readJson('설정.json');
const goal = cfg.완료_기준_평균 ?? 85;
const aiGoal = cfg.AI_완료_기준_평균 ?? 85;
console.log(`6개 축 평균 — 사람끼리 ${r.평균.사람끼리}% · AI↔사람 ${r.평균.AI_사람 ?? '-'}%`);
const human = r.평균.사람끼리 >= goal;
const ai = r.평균.AI_사람 != null && r.평균.AI_사람 >= aiGoal;
console.log(`① 사람끼리 ${goal}% 이상: ${human ? '통과' : '미달'}   ② AI↔사람 ${aiGoal}% 이상: ${ai ? '통과' : r.평균.AI_사람 == null ? 'AI 판정 없음' : '미달'}`);
console.log(human && ai ? '→ 검수 종료. 전체 분류 단계로' : !human ? '→ 기준표를 고치고 다음 라운드' : '→ 사람 기준은 유지, AI 판정 규칙을 고치고 다음 라운드');
