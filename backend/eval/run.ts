// 실제 LLM(Claude 또는 Gemini)을 불러 eval/cases.ts를 확인한다. 실행할 때마다 API 비용이 든다.
// 사용: npm run eval            (전체)
//       npm run eval -- 6 10    (그 줄만)
import { loadProducts, loadRules } from '../src/data.ts';
import { createProductStore } from '../src/catalog/products.ts';
import { newSession } from '../src/agent/session.ts';
import { runTurn, type TurnResult } from '../src/agent/run.ts';
import { createLlmClient } from '../src/agent/client.ts';
import { CASES } from './cases.ts';

const wanted = process.argv.slice(2).map(Number).filter(n => !Number.isNaN(n));
const cases = wanted.length ? CASES.filter(c => wanted.includes(c.id)) : CASES;
if (cases.length === 0) {
  console.error('돌릴 줄이 없어요. 있는 번호: ' + CASES.map(c => c.id).join(', '));
  process.exit(1);
}

const client = await createLlmClient();
console.log(`LLM: ${client.provider} (${client.model})\n`);
const products = createProductStore(loadProducts());
const rules = loadRules();
let failures = 0;

for (const c of cases) {
  const session = newSession(`eval-${c.id}`, 'eval', new Date());
  const results: TurnResult[] = [];
  const say = async (userText: string) => { results.push(await runTurn({ client, session, userText, products, rules })); };
  let problem: string | null;
  try {
    for (const t of c.turns) await say(t);
    if (c.selected) session.selectedProductIds = c.selected;
    if (c.confirm) {
      session.confirmedInputs = c.confirm;
      await say(`[고객 확인 완료] 고른 원단: ${(c.selected ?? []).join(', ')}`);
    }
    for (const t of c.after ?? []) await say(t);
    problem = c.check(results, session);
  } catch (e) {
    problem = '실행 중 오류: ' + (e instanceof Error ? e.message : String(e));
  }
  const summary = results.map(r => `[${r.cards.map(x => x.type).join(',')}] ${r.text.replace(/\s+/g, ' ').slice(0, 70)}`).join(' | ');
  if (problem) failures++;
  console.log(`${problem ? 'FAIL' : 'ok'} - ${c.id}${problem ? ` (${problem})` : ''}\n     ${summary}`);
}
console.log(`\n${cases.length - failures}/${cases.length} 통과`);
process.exit(failures ? 1 : 0);
