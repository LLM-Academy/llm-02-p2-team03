// 대화에 쓰는 LLM은 Gemini 하나다. GEMINI_API_KEY가 있어야 하고, 모델은 GEMINI_MODELS / GEMINI_MODEL로 바꾼다.
import type { LlmClient } from './run.ts';
import { createGeminiClient, DEFAULT_GEMINI_MODELS } from './gemini.ts';

type Env = Record<string, string | undefined>;

/** GEMINI_MODELS(쉼표로 나눔) → GEMINI_MODEL 하나 → 기본 목록 */
export function geminiModels(env: Env): string[] {
  const list = (env.GEMINI_MODELS ?? '').split(',').map(s => s.trim()).filter(Boolean);
  if (list.length > 0) return list;
  return env.GEMINI_MODEL?.trim() ? [env.GEMINI_MODEL.trim()] : [...DEFAULT_GEMINI_MODELS];
}

/** model은 처음 시도하는 모델 이름이다(안내용) */
export async function createLlmClient(env: Env = process.env): Promise<LlmClient & { model: string }> {
  if (!env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY가 없어요. .env에 넣어 주세요.');
  const models = geminiModels(env);
  return { ...createGeminiClient({ apiKey: env.GEMINI_API_KEY, models }), model: models[0] };
}
