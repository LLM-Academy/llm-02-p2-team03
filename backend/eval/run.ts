// 견적 에이전트: 실제 LLM을 불러 eval/cases.ts를 확인하고 eval/results/에 저장한다. 실행할 때마다 API 사용량이 든다.
// 사용: npm run eval -- --compare   (그 밖의 옵션은 runner.ts 위쪽)
import { loadProducts, loadRules } from '../src/data.ts';
import { createProductStore } from '../src/catalog/products.ts';
import { newSession } from '../src/agent/session.ts';
import { runTurn, type TurnResult } from '../src/agent/run.ts';
import { CASES } from './cases.ts';
import { clientFor } from './models.ts';
import type { Result } from './record.ts';
import { runEval } from './runner.ts';

const products = createProductStore(loadProducts());
const rules = loadRules();

await runEval({
  agent: '견적 에이전트', dir: '', sources: ['src', 'eval/cases.ts', 'data'],
  ids: CASES.map(c => c.id),
  questionOf: id => {
    const c = CASES.find(x => x.id === id);
    return c ? [...c.turns, ...(c.after ?? [])].join(' → ') : '(지금은 없는 문제)';
  },
  async solve(id, model, fetch) {
    const c = CASES.find(x => x.id === id);
    if (!c) throw new Error('지금은 없는 문제예요');
    const client = clientFor(model, process.env, fetch);
    const session = newSession(`eval-${c.id}`, 'eval', new Date());
    const results: TurnResult[] = [];
    const turns: Result['turns'] = [];
    const say = async (userText: string) => {
      const r = await runTurn({ client, session, userText, products, rules });
      results.push(r);
      turns.push({ user: userText, text: r.text, cards: r.cards.map(x => x.type) });
    };
    for (const t of c.turns) await say(t);
    if (c.selected) session.selectedProductIds = c.selected;
    if (c.confirm) {
      session.confirmedInputs = c.confirm;
      await say(`[고객 확인 완료] 고른 원단: ${(c.selected ?? []).join(', ')}`);
    }
    for (const t of c.after ?? []) await say(t);
    return { problem: c.check(results, session), turns };
  },
});
