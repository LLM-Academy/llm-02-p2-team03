// 상품 등록 에이전트의 '말로 등록'을 실제 LLM으로 확인하고 eval/results/listing/에 저장한다. 실행할 때마다 API 사용량이 든다.
// 사용: npm run eval:listing -- --compare   (그 밖의 옵션은 runner.ts 위쪽)
import { LISTING_CASES, checkListing } from './listing-cases.ts';
import { askText, loadAnalyze } from './listing-ask.ts';
import { runEval } from './runner.ts';

const analyze = loadAnalyze();
const caseOf = (id: number) => LISTING_CASES.find(c => c.id === id);

await runEval({
  agent: '상품 등록 에이전트 (말로 등록)', dir: 'listing', sources: ['../api/analyze.mjs', 'eval/listing-cases.ts'],
  ids: LISTING_CASES.map(c => c.id),
  questionOf: id => caseOf(id)?.said ?? '(지금은 없는 문제)',
  async solve(id, model, fetch) {
    const c = caseOf(id);
    if (!c) throw new Error('지금은 없는 문제예요');
    const prompt = c.mode === 'shop' ? analyze.buildShopPrompt(c.said) : analyze.buildPrompt(c.said, 0);
    const text = await askText(model, prompt, process.env, fetch);
    const turns = [{ user: c.said, text, cards: [] }];
    let answer: unknown;
    try { answer = analyze.parseJSON(text); } catch { return { problem: '답이 JSON이 아니에요', turns }; }
    return { problem: checkListing(c, answer), turns };
  },
});
