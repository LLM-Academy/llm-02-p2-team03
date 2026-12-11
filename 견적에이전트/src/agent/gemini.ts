// Gemini generateContent(REST)를 LlmClient 모양으로 감싼다.
// runTurn은 Claude 형식(메시지, tool_use, tool_result)으로 말하고, 이 파일이 Gemini 형식으로 바꿔 보낸 뒤 응답을 되돌려 바꾼다.
import type { LlmClient } from './run.ts';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
const RETRY_STATUS = [429, 503];
const RETRY_WAITS_MS = [5000, 15000, 30000];   // 무료 등급의 분당 한도에 걸렸을 때 기다리는 시간
const REFUSAL_REASONS = ['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII'];

type Part = Record<string, any>;
type Block = Record<string, any>;

// Gemini의 parameters는 OpenAPI 스키마의 일부만 받는다. additionalProperties는 목록에 없어서 뺀다.
function toGeminiSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(toGeminiSchema);
  if (schema === null || typeof schema !== 'object') return schema;
  return Object.fromEntries(Object.entries(schema).filter(([k]) => k !== 'additionalProperties').map(([k, v]) => [k, toGeminiSchema(v)]));
}

// 도구 결과는 객체여야 한다. JSON 객체면 그대로, 아니면 result나 error로 싼다.
function toResponseObject(content: unknown, isError: boolean): Record<string, unknown> {
  const text = typeof content === 'string' ? content : JSON.stringify(content);
  if (isError) return { error: text };
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
  } catch { /* 글로 된 결과 */ }
  return { result: text };
}

function toContents(messages: { role: string; content: unknown }[]): { role: string; parts: Part[] }[] {
  const calls = new Map<string, { name: string; id?: string }>();   // tool_use_id → 함수 이름과 Gemini가 준 id
  return messages.map(m => {
    if (typeof m.content === 'string') return { role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] };
    const blocks = m.content as Block[];
    if (m.role === 'assistant') {
      const parts = blocks.map(b => {
        if (b.type === 'tool_use') calls.set(b.id, { name: b.name, id: b._part?.functionCall?.id });
        // 받은 조각을 그대로 돌려보낸다. thoughtSignature가 빠지면 Gemini가 요청을 거절한다.
        if (b._part) return b._part as Part;
        return b.type === 'tool_use' ? { functionCall: { name: b.name, args: b.input ?? {} } } : { text: String(b.text ?? '') };
      });
      return { role: 'model', parts };
    }
    const parts = blocks.map(b => {
      if (b.type !== 'tool_result') return { text: String(b.text ?? '') };
      const call = calls.get(b.tool_use_id);
      return { functionResponse: { ...(call?.id ? { id: call.id } : {}), name: call?.name ?? 'unknown', response: toResponseObject(b.content, b.is_error === true) } };
    });
    return { role: 'user', parts };
  });
}

export function createGeminiClient(a: {
  apiKey: string; model?: string; fetch?: typeof fetch; sleep?: (ms: number) => Promise<void>;
}): LlmClient {
  const doFetch = a.fetch ?? fetch;
  const sleep = a.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  let callSeq = 0;

  async function create(params: any): Promise<{ stop_reason: string | null; content: any[] }> {
    // runTurn이 Claude 모델 이름을 넘기면 Gemini 기본 모델을 쓴다
    const model = typeof params.model === 'string' && params.model.startsWith('gemini') ? params.model : (a.model || DEFAULT_GEMINI_MODEL);
    const body: Record<string, unknown> = { contents: toContents(params.messages ?? []) };
    if (params.system) body.systemInstruction = { parts: [{ text: String(params.system) }] };
    if (Array.isArray(params.tools) && params.tools.length > 0) {
      body.tools = [{ functionDeclarations: params.tools.map((t: any) => ({ name: t.name, description: t.description, parameters: toGeminiSchema(t.input_schema) })) }];
    }
    if (params.max_tokens) body.generationConfig = { maxOutputTokens: params.max_tokens };

    let res: Response;
    for (let attempt = 0; ; attempt++) {
      res = await doFetch(`${BASE_URL}/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': a.apiKey },   // 키는 주소가 아니라 헤더에 넣는다
        body: JSON.stringify(body),
      });
      if (!RETRY_STATUS.includes(res.status) || attempt >= RETRY_WAITS_MS.length) break;
      await sleep(RETRY_WAITS_MS[attempt]);
    }
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      const detail = String(json?.error?.message ?? '').split(a.apiKey).join('***').slice(0, 300);
      throw new Error(`Gemini 요청 실패 (HTTP ${res.status}) ${detail}`.trim());
    }

    if (json.promptFeedback?.blockReason) return { stop_reason: 'refusal', content: [] };
    const candidate = json.candidates?.[0];
    const reason: string = candidate?.finishReason ?? 'FINISH_REASON_UNSPECIFIED';
    if (REFUSAL_REASONS.includes(reason)) return { stop_reason: 'refusal', content: [] };

    const parts: Part[] = candidate?.content?.parts ?? [];
    const content: Block[] = parts.map(part => {
      if (part.functionCall) {
        return { type: 'tool_use', id: part.functionCall.id ?? `gemini-call-${++callSeq}`, name: part.functionCall.name, input: part.functionCall.args ?? {}, _part: part };
      }
      if (part.thought === true) return { type: 'gemini_thought', _part: part };
      if (typeof part.text === 'string') return { type: 'text', text: part.text, ...(part.thoughtSignature ? { _part: part } : {}) };
      return { type: 'gemini_other', _part: part };
    });

    if (reason === 'MAX_TOKENS') return { stop_reason: 'max_tokens', content };
    if (reason !== 'STOP') throw new Error(`Gemini가 응답을 끝내지 못했어요 (finishReason: ${reason})`);
    return { stop_reason: content.some(b => b.type === 'tool_use') ? 'tool_use' : 'end_turn', content };
  }

  return { beta: { messages: { create } } };
}
