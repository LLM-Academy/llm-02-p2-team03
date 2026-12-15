// Gemini generateContent(REST)를 LlmClient 모양으로 감싼다.
// runTurn은 메시지·tool_use·tool_result 형식(Anthropic Messages 모양)으로 말하고, 이 파일이 Gemini 형식으로 바꿔 보낸 뒤 응답을 되돌려 바꾼다.
import type { LlmClient } from './run.ts';

export const DEFAULT_GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash'];
const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
const NEXT_MODEL_STATUS = [429, 503];   // 한도·과부하면 기다리지 않고 다음 모델로 간다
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
  apiKey: string; models: string[]; fetch?: typeof fetch;
}): LlmClient {
  const doFetch = a.fetch ?? fetch;
  const models = a.models.length > 0 ? a.models : DEFAULT_GEMINI_MODELS;
  let callSeq = 0;

  async function create(params: any): Promise<{ stop_reason: string | null; content: any[] }> {
    // gemini 이름을 넘기면 그 모델만 쓰고, 그 밖의 값('auto')이면 목록을 앞에서부터 쓴다
    const order = typeof params.model === 'string' && params.model.startsWith('gemini') ? [params.model] : models;
    const body: Record<string, unknown> = { contents: toContents(params.messages ?? []) };
    if (params.system) body.systemInstruction = { parts: [{ text: String(params.system) }] };
    if (Array.isArray(params.tools) && params.tools.length > 0) {
      body.tools = [{ functionDeclarations: params.tools.map((t: any) => ({ name: t.name, description: t.description, parameters: toGeminiSchema(t.input_schema) })) }];
    }
    if (params.max_tokens) body.generationConfig = { maxOutputTokens: params.max_tokens };

    // 모델을 차례로 시도한다. 429·503이면 바로 다음 모델로, 다른 오류는 바로 던진다(잘못된 키로 목록을 다 돌지 않게)
    let json: any;
    let lastError: Error | undefined;
    for (const model of order) {
      const res = await doFetch(`${BASE_URL}/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': a.apiKey },   // 키는 주소가 아니라 헤더에 넣는다
        body: JSON.stringify(body),
      });
      const data: any = await res.json().catch(() => ({}));
      if (res.ok) { json = data; break; }
      const detail = String(data?.error?.message ?? '').split(a.apiKey).join('***').slice(0, 300);
      lastError = new Error(`Gemini 요청 실패 (HTTP ${res.status}) ${detail}`.trim());
      if (!NEXT_MODEL_STATUS.includes(res.status)) throw lastError;
    }
    if (json === undefined) throw lastError ?? new Error('Gemini 요청 실패');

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
