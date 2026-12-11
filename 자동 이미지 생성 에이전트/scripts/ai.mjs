// AI 바꿔 끼우기. .env 의 AI_PROVIDER 로 고른다(비우면 열쇠가 있는 쪽, 둘 다 있으면 제미나이).
// '묻기 도구'(ai)는 모두 같은 모양이다:
//   ai.json({ system, prompt, schema }) -> JSON 글
//   ai.search({ system, prompt })       -> { text, sources:[{ title, url }] }
import { makeGemini, GeminiError, explainGeminiError } from './providers/gemini.mjs';
import { makeClaude, explainClaudeError } from './providers/claude.mjs';

export function makeAi({ env = process.env, fetchFn, log } = {}) {
  const chosen = (env.AI_PROVIDER ?? '').trim().toLowerCase()
    || (env.GEMINI_API_KEY ? 'gemini' : env.ANTHROPIC_API_KEY ? 'claude' : '');
  if (chosen === 'gemini') {
    return makeGemini({
      key: env.GEMINI_API_KEY,
      model: env.GEMINI_MODEL || undefined,
      searchModel: env.GEMINI_SEARCH_MODEL || env.GEMINI_MODEL || undefined,
      backupModel: env.GEMINI_BACKUP_MODEL || undefined,
      ...(log ? { log } : {}),
      ...(fetchFn ? { fetchFn } : {}),
    });
  }
  if (chosen === 'claude') {
    if (!env.ANTHROPIC_API_KEY) throw new Error('.env 에 ANTHROPIC_API_KEY 가 없어요.');
    return makeClaude({ apiKey: env.ANTHROPIC_API_KEY, model: env.CLAUDE_MODEL || undefined });
  }
  if (!chosen) throw new Error('AI 열쇠가 없어요. .env 의 GEMINI_API_KEY= 뒤에 제미나이 열쇠를 넣어 주세요.');
  throw new Error(`AI_PROVIDER 는 gemini 또는 claude 여야 해요 (지금: ${chosen})`);
}

/**
 * 정해진 JSON 모양(schema)으로 답을 받는다. JSON 이 아니거나 validate 가 문제를 돌려주면
 * 그 문제를 알려 주고 한 번 더 묻는다. 두 번째도 안 되면 오류.
 */
export async function askJson({ ai, system, prompt, schema, images, validate = () => [] }) {
  let feedback = '';
  for (let attempt = 1; attempt <= 2; attempt++) {
    const content = feedback ? `${prompt}\n\n[지난 답의 문제]\n${feedback}\n위 문제를 고쳐서 다시 써 주세요.` : prompt;
    const raw = await ai.json({ system, prompt: content, schema, ...(images?.length ? { images } : {}) });
    let data;
    try {
      data = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));
    } catch {
      feedback = '답이 JSON 모양이 아니었어요.';
      continue;
    }
    const problems = validate(data);
    if (!problems.length) return data;
    feedback = problems.join('\n');
  }
  throw new Error(`AI 답이 두 번 모두 검사를 통과하지 못했어요:\n${feedback}`);
}

/** 오류를 알아듣기 쉬운 말로 */
export function explainError(err) {
  if (err instanceof GeminiError) return explainGeminiError(err);
  const claude = explainClaudeError(err);
  if (claude) return claude;
  if (err?.name === 'TypeError' && /fetch failed/i.test(err.message)) return '인터넷 연결을 확인해 주세요.';
  return err?.message ?? String(err);
}
