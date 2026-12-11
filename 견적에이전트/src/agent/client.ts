// 어느 LLM을 쓸지 환경 변수로 고른다. LLM_PROVIDER=gemini면 Gemini, 없거나 claude면 Claude.
import type { LlmClient } from './run.ts';
import { createGeminiClient, DEFAULT_GEMINI_MODELS } from './gemini.ts';

export type Provider = 'claude' | 'gemini';
type Env = Record<string, string | undefined>;

/** GEMINI_MODELS(쉼표로 나눔) → GEMINI_MODEL 하나 → 기본 목록 */
export function geminiModels(env: Env): string[] {
  const list = (env.GEMINI_MODELS ?? '').split(',').map(s => s.trim()).filter(Boolean);
  if (list.length > 0) return list;
  return env.GEMINI_MODEL?.trim() ? [env.GEMINI_MODEL.trim()] : [...DEFAULT_GEMINI_MODELS];
}

export async function createLlmClient(env: Env = process.env): Promise<LlmClient & { provider: Provider; model: string }> {
  const provider = (env.LLM_PROVIDER || 'claude').toLowerCase();
  if (provider === 'gemini') {
    if (!env.GEMINI_API_KEY) throw new Error('LLM_PROVIDER=gemini인데 GEMINI_API_KEY가 없어요. .env에 넣어 주세요.');
    const models = geminiModels(env);
    return { ...createGeminiClient({ apiKey: env.GEMINI_API_KEY, models }), provider: 'gemini', model: models[0] };
  }
  if (provider !== 'claude') throw new Error(`LLM_PROVIDER는 claude 또는 gemini여야 해요: ${provider}`);
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic(env.ANTHROPIC_API_KEY ? { apiKey: env.ANTHROPIC_API_KEY } : {}) as unknown as LlmClient;
  return { beta: client.beta, provider: 'claude', model: env.QUOTE_AGENT_MODEL || 'claude-opus-5-5' };
}
