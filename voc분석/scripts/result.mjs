// 1차 검수 일치율을 터미널에 출력한다. 실행: `npm run result` (git pull 한 뒤)
import path from 'node:path';
import { DATA_DIR, readCsv, allLabels, agreement } from './core.mjs';

const ids = readCsv(path.join(DATA_DIR, '1차_표본.csv')).map((r) => r.voc_id);
const r = agreement(allLabels(), readCsv(path.join(DATA_DIR, 'ai_1차.csv')), '1차', ids);
console.log('검수자 완료:', r.완료, r.AI있음 ? '(AI 판정 있음)' : '(AI 판정 없음)');
console.table(Object.fromEntries(Object.entries(r.축).map(([a, v]) => [a, {
  '사람끼리 %': v.사람끼리, '사람 쌍': v.사람끼리_비교수, 'AI↔사람 %': v.AI_사람, 'AI 비교': v.AI_사람_비교수,
}])));
console.log(`갈린 건: ${r.건별.filter((x) => x.갈린축.length).length} / ${ids.length}`);
