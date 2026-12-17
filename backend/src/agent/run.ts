import type { Rules } from '../types.ts';
import { MATERIALS, USES } from '../catalog/products.ts';
import { counterDiff, type QuoteRequest } from '../quote/transitions.ts';
import { buildSystemPrompt } from './prompt.ts';
import type { ChatBlock, ChatMessage, Session } from './session.ts';
import { TOOLS, fillRecommend, supportedItems, type Card, type SearchWord, type ToolContext } from './tools.ts';

/** 테스트에서 가짜로 바꿔 끼우는 최소 모양 */
export interface LlmClient {
  beta: { messages: { create(params: { messages: ChatMessage[] } & Record<string, unknown>): Promise<{ stop_reason: string | null; content: any[] }> } };
  /** 처음 쓸 때 만들어지는 클라이언트(api/deps.ts의 lazyLlm)면 미리 만들어 본다. 설정이 없으면 던진다 */
  ready?(): Promise<void>;
}
export interface TurnResult { text: string; cards: Card[]; searches: SearchWord[]; failed?: 'api_error' | 'refusal' | 'too_many_steps' }

export const FAIL_TEXT = '잠시 후 다시 시도해 주세요';
const MAX_STEPS = 8;
// 'auto'면 Gemini 어댑터가 설정된 모델 목록(GEMINI_MODELS)을 앞에서부터 쓴다. gemini-… 이름을 주면 그 모델만 쓴다
const DEFAULT_MODEL = 'auto';
const modelOf = (model?: string) => model || DEFAULT_MODEL;

const baseParams = (model?: string) => ({
  model: modelOf(model),
  max_tokens: 16000,
  betas: ['server-side-fallback-2026-07-01'],
  fallbacks: 'default',
  output_config: { effort: 'medium' },
});

/** 저장하기 전에 text·tool_use·tool_result만 남긴다 (thinking 같은 다른 블록은 버린다) */
const keepBlocks = (content: any[]): ChatBlock[] =>
  content.filter(b => b?.type === 'text' || b?.type === 'tool_use' || b?.type === 'tool_result') as ChatBlock[];

/** 서버가 손님 확인을 모델에 알릴 때 앞에 붙이는 표시. 모델이 답에 따라 적어도 손님에게는 보이지 않게 지운다. */
export const CONFIRM_MARK = '[고객 확인 완료]';
export const cleanReply = (text: string): string =>
  text.split(CONFIRM_MARK).map(t => t.trim()).filter(Boolean).join(' ').replace(/ ([.,!?])/g, '$1');

const textOf = (content: any[]): string =>
  cleanReply(content.filter(b => b?.type === 'text').map(b => b.text as string).join(''));

export async function runTurn(a: {
  client: LlmClient; session: Session; userText: string;
  products: ToolContext['products']; rules: Rules; model?: string;
}): Promise<TurnResult> {
  const { session } = a;
  const startLength = session.messages.length;
  const { messages: _m, ...snapshot } = structuredClone({ ...session, messages: [] });
  // 실패한 턴은 메시지뿐 아니라 도구가 바꾼 다른 칸(conditions, itemText …)도 되돌린다
  const failTurn = (failed: NonNullable<TurnResult['failed']>): TurnResult => {
    session.messages.length = startLength;
    for (const k of Object.keys(session)) if (k !== 'messages') delete (session as any)[k];
    Object.assign(session, snapshot);
    return { text: FAIL_TEXT, cards: [], searches: [], failed };
  };

  const ctx: ToolContext = { session, products: a.products, rules: a.rules, cards: [], searches: [] };
  // 소재 목록은 실제로 등록된 상품에서 만든다(목록에 없는 이름으로 찾으면 0개가 된다). 가죽은 소재 칸이 아니라 이름으로 찾는다
  const registered = a.products.registeredMaterials();
  const system = buildSystemPrompt({ materials: registered.length ? [...new Set([...registered, '가죽'])] : MATERIALS, uses: USES, supportedItems: supportedItems(a.rules) });
  const tools = TOOLS.map(t => ({ name: t.name, description: t.description, input_schema: t.input_schema }));
  session.messages.push({ role: 'user', content: a.userText });

  for (let step = 0; step < MAX_STEPS; step++) {
    let response: { stop_reason: string | null; content: any[] };
    try {
      response = await a.client.beta.messages.create({ ...baseParams(a.model), system, tools, messages: session.messages });
    } catch (e) {
      console.error('[runTurn] LLM 호출 실패:', e instanceof Error ? e.message : e);
      return failTurn('api_error');
    }
    if (response.stop_reason === 'refusal') return failTurn('refusal');
    // 잘린 응답의 도구 입력은 믿을 수 없으므로 실행하지 않는다
    if (response.stop_reason === 'max_tokens' || response.stop_reason === 'model_context_window_exceeded') return failTurn('api_error');

    const kept = keepBlocks(response.content);
    if (kept.length === 0) return failTurn('api_error');   // 남는 블록이 없는 응답은 저장하지 않는다
    session.messages.push({ role: 'assistant', content: kept });
    const toolUses = response.content.filter(b => b?.type === 'tool_use');
    if (toolUses.length === 0) {
      fillRecommend(ctx);
      return { text: textOf(response.content), cards: ctx.cards, searches: ctx.searches };
    }

    const results = toolUses.map(use => {
      const tool = TOOLS.find(t => t.name === use.name);
      let result: { content: string; isError?: boolean };
      try {
        result = tool ? tool.run(use.input, ctx) : { content: '없는 도구예요', isError: true };
      } catch (e) {
        console.error(`[runTurn] 도구 ${use.name} 실행 실패:`, e);
        result = { content: '도구 실행 중 오류가 났어요', isError: true };
      }
      return { type: 'tool_result' as const, tool_use_id: use.id as string, content: result.content, ...(result.isError ? { is_error: true } : {}) };
    });
    session.messages.push({ role: 'user', content: results });
  }
  return failTurn('too_many_steps');
}

const won = (n: number) => `${n.toLocaleString('ko-KR')}원`;

/** 상인의 재제안을 고객에게 풀어 준다 (기획 7.3). 숫자는 코드가 계산해 넘기고, 실패하면 코드가 만든 문장을 쓴다. */
export async function explainCounter(a: { client: LlmClient; request: QuoteRequest; model?: string }): Promise<string> {
  const r = a.request;
  const m = r.merchant?.kind === 'counter' ? r.merchant : undefined;
  const diff = counterDiff(r);
  const buyMa = r.buyMa + diff.deltaMa;
  const fallback = `사장님이 ${buyMa}마로 다시 제안하셨어요. 예상 금액은 ${won(diff.newAmount)}이에요.`;
  if (!m) return fallback;

  const prompt = `원단 가게 사장님이 고객의 견적 요청에 다시 제안했어요. 아래 내용을 고객에게 해요체 두세 문장으로 알려 주세요. 숫자는 아래 값만 그대로 쓰고 새로 계산하지 마세요. 목록 기호 없이 문장으로만 써 주세요.

원단: ${r.productName}
만들 제품: ${r.itemText}
처음 요청: ${r.buyMa}마, 1마 ${r.pricePerMa}원, 금액 ${r.amount}원
사장님 제안: ${buyMa}마, 1마 ${m.pricePerMa ?? r.pricePerMa}원, 금액 ${diff.newAmount}원
달라진 양: ${diff.deltaMa}마
달라진 금액: ${diff.deltaAmount}원
사유: ${m.reason}
메모: ${m.memo || '없음'}
준비 예상: ${m.readyIn}`;

  try {
    const response = await a.client.beta.messages.create({ ...baseParams(a.model), messages: [{ role: 'user', content: prompt }] });
    if (response.stop_reason !== 'end_turn') return fallback;
    return textOf(response.content) || fallback;
  } catch (e) {
    console.error('[explainCounter] LLM 호출 실패:', e instanceof Error ? e.message : e);
    return fallback;
  }
}
