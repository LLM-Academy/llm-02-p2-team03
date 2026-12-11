// Claude 로 묻기 (공식 SDK @anthropic-ai/sdk). 유료라 지금은 쓰지 않고, .env 에서 AI_PROVIDER=claude 로 고를 때만 쓴다.
import Anthropic from '@anthropic-ai/sdk';

export const CLAUDE_DEFAULT_MODEL = 'claude-opus-5-5';
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

const textOf = (res) => res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');

/** client 를 안 주면 ANTHROPIC_API_KEY 로 만든다. 돌려주는 것은 ai.mjs 의 '묻기 도구' 모양 { name, model, json, search } */
export function makeClaude({ client, apiKey, model = CLAUDE_DEFAULT_MODEL } = {}) {
  const c = client ?? new Anthropic({ apiKey });

  /** 한 번 묻는다. 안전 검사로 거절되면 서버가 다른 모델로 다시 해 보게 fallbacks 를 켠다. */
  async function send(params) {
    const res = await c.beta.messages.create({
      model,
      max_tokens: 16000,
      betas: [FALLBACK_BETA],
      fallbacks: 'default',
      ...params,
      output_config: { effort: 'medium', ...(params.output_config ?? {}) },
    });
    if (res.stop_reason === 'refusal') {
      throw new Error(`Claude 가 이 요청을 거절했어요 (${res.stop_details?.category ?? '분류 없음'}). 문구나 주제를 바꿔 다시 해 주세요.`);
    }
    if (res.stop_reason === 'max_tokens') throw new Error('Claude 답이 너무 길어 중간에 잘렸어요.');
    return res;
  }

  return {
    name: 'claude',
    model,
    async json({ system, prompt, schema, images = [] }) {
      const content = images.length
        ? [...images.map((im) => ({ type: 'image', source: { type: 'base64', media_type: im.mimeType, data: im.data } })), { type: 'text', text: prompt }]
        : prompt;
      const res = await send({ system, messages: [{ role: 'user', content }], output_config: { format: { type: 'json_schema', schema } } });
      return textOf(res);
    },
    /** 웹 검색. 검색이 길어 중간에 멈추면(pause_turn) 그대로 이어서 묻는다. */
    async search({ system, prompt, maxUses = 5, maxResumes = 3 }) {
      const messages = [{ role: 'user', content: prompt }];
      const sources = new Map();
      let container;
      let text = '';
      for (let round = 0; round <= maxResumes; round++) {
        const res = await send({
          system,
          messages,
          tools: [{ type: 'web_search_20260318', name: 'web_search', max_uses: maxUses }],
          ...(container ? { container } : {}),
        });
        container = res.container?.id ?? container;
        for (const block of res.content) {
          if (block.type === 'web_search_tool_result' && Array.isArray(block.content)) {
            for (const r of block.content) if (r.url && !sources.has(r.url)) sources.set(r.url, { title: r.title ?? '', url: r.url });
          }
        }
        text += textOf(res);
        if (res.stop_reason !== 'pause_turn') return { text, sources: [...sources.values()] };
        messages.push({ role: 'assistant', content: res.content });
      }
      throw new Error('웹 검색이 너무 오래 걸려 멈췄어요. 다시 해 주세요.');
    },
  };
}

/** Claude 오류면 알아듣기 쉬운 말, 아니면 null */
export function explainClaudeError(err) {
  if (err instanceof Anthropic.AuthenticationError) return 'Claude 열쇠(ANTHROPIC_API_KEY)가 맞지 않아요. .env 를 확인해 주세요.';
  if (err instanceof Anthropic.PermissionDeniedError) return `이 Claude 열쇠로는 쓸 수 없는 기능이에요: ${err.message}`;
  if (err instanceof Anthropic.RateLimitError) return 'Claude 를 잠깐 너무 많이 불렀어요. 1분 뒤에 다시 해 주세요.';
  if (err instanceof Anthropic.BadRequestError) return `Claude 가 요청을 받지 않았어요. 크레딧(충전 금액)이 없을 때도 이렇게 나와요.\n${err.message}`;
  if (err instanceof Anthropic.APIConnectionError) return '인터넷 연결을 확인해 주세요.';
  return null;
}
