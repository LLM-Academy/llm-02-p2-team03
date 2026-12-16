// 비교할 모델. 이름에 '/'가 있으면 NVIDIA API, gemini-로 시작하면 Gemini API로 부른다.
import type { LlmClient } from '../src/agent/run.ts';
import { createGeminiClient } from '../src/agent/gemini.ts';
import { createNvidiaClient } from './nvidia.ts';

export const COMPARE_MODELS = [
  'gemini-3.5-flash-lite',   // 사이트 기본 모델. 3.6·3.8-flash는 무료 한도가 적어(3.6은 하루 20번, 2026-12-16 확인) 뺐다. 필요하면 --models로 부른다
  'nvidia/nemotron-3-ultra-550b-a55b',
  'qwen/qwen4-35b-a3b',
  'minimaxai/minimax-m3.1-flash',
];

type Env = Record<string, string | undefined>;

export function keyNameOf(model: string): 'GEMINI_API_KEY' | 'NVIDIA_API_KEY' {
  if (model.includes('/')) return 'NVIDIA_API_KEY';
  if (model.startsWith('gemini-')) return 'GEMINI_API_KEY';
  throw new Error(`모르는 모델이에요: ${model} (gemini-… 또는 NVIDIA의 회사/모델 이름)`);
}

/** 모델 하나만 쓰는 클라이언트. 한도에 걸려도 다른 모델로 넘어가지 않아야 비교가 섞이지 않는다 */
export function clientFor(model: string, env: Env, doFetch: typeof fetch): LlmClient {
  const name = keyNameOf(model);
  const apiKey = env[name];
  if (!apiKey) throw new Error(`${name}가 없어요. backend/.env에 넣어 주세요.`);
  return name === 'NVIDIA_API_KEY'
    ? createNvidiaClient({ apiKey, model, fetch: doFetch })
    : createGeminiClient({ apiKey, models: [model], fetch: doFetch });
}
