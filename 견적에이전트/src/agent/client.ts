// 어느 LLM을 쓸지 환경 변수로 고른다. LLM_PROVIDER=gemini면 Gemini, 없거나 claude면 Claude.
import type { LlmClient } from './run.ts';
import { createGeminiClient, DEFAULT_GEMINI_MODEL } from './gemini.ts';

export type Provider = 'claude' | 'gemini';
type Env = Record<string, string | undefined>;

export async function createLlmClient(env: Env = process.env): Promise<LlmClient & { provider: Provider; model: string }> {
  const provider = (env.LLM_PROVIDER || 'claude').toLowerCase();
  if (provider === 'gemini') {
    if (!env.GEMINI_API_KEY) throw new Error('LLM_PROVIDER=gemini인데 GEMINI_API_KEY가 없어요. .env에 넣어 주세요.');
    const model = env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;
    return { ...createGeminiClient({ apiKey: env.GEMINI_API_KEY, model }), provider: 'gemini', model };
  }
  if (provider !== 'claude') throw new Error(`LLM_PROVIDER는 claude 또는 gemini여야 해요: ${provider}`);
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic(env.ANTHROPIC_API_KEY ? { apiKey: env.ANTHROPIC_API_KEY } : {}) as unknown as LlmClient;
  return { beta: client.beta, provider: 'claude', model: env.QUOTE_AGENT_MODEL || 'claude-opus-5-5' };
}
