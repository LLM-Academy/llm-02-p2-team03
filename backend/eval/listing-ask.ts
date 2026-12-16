// 사이트의 api/analyze.mjs가 쓰는 지시문과 JSON 읽기를 그대로 가져오고, 같은 설정으로 모델에 한 번 묻는다.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createNvidiaClient } from './nvidia.ts';
import { keyNameOf } from './models.ts';

export interface Analyze {
  buildPrompt(said: string, imageCount: number): string;
  buildShopPrompt(said: string): string;
  parseJSON(text: string): unknown;
}

/** 지시문을 베껴 두면 원래 파일이 바뀔 때 어긋나므로 파일을 읽어서 쓴다. 밖으로 내보내지 않은 함수라 import는 안 된다 */
export function loadAnalyze(): Analyze {
  const src = readFileSync(new URL('../../api/analyze.mjs', import.meta.url), 'utf8').replace(/^import .*$/gm, '').replace(/^export (default )?/gm, '');
  return vm.runInNewContext(`${src}\n;({ buildPrompt, buildShopPrompt, parseJSON })`, { process: { env: {} } });
}

export async function askText(model: string, prompt: string, env: Record<string, string | undefined>, doFetch: typeof fetch): Promise<string> {
  const name = keyNameOf(model);
  const apiKey = env[name];
  if (!apiKey) throw new Error(`${name}가 없어요. backend/.env에 넣어 주세요.`);
  if (name === 'NVIDIA_API_KEY') {
    const r = await createNvidiaClient({ apiKey, model, fetch: doFetch }).beta.messages.create({ messages: [{ role: 'user', content: prompt }], max_tokens: 16000, temperature: 0.2 });
    return r.content.filter(b => b.type === 'text').map(b => b.text).join('');
  }
  const res = await doFetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.2 } }),
  });
  if (!res.ok) throw new Error(`Gemini 요청 실패 (HTTP ${res.status})`);
  const j: any = await res.json();
  return (j.candidates?.[0]?.content?.parts ?? []).filter((p: any) => !p.thought).map((p: any) => p.text ?? '').join('');
}
