// NVIDIA API(OpenAI chat/completions 모양)를 LlmClient 모양으로 감싼다. 모델 비교(eval)에서만 쓰고 사이트는 쓰지 않는다.
// 네모트론뿐 아니라 NVIDIA가 같은 주소로 제공하는 다른 모델(Qwen, MiniMax …)도 이름만 바꿔 쓴다.
import type { LlmClient } from '../src/agent/run.ts';

const URL = 'https://integrate.api.nvidia.com/v1/chat/completions';
type Block = Record<string, any>;

function toMessages(system: unknown, messages: { role: string; content: unknown }[]): Block[] {
  const out: Block[] = system ? [{ role: 'system', content: String(system) }] : [];
  for (const m of messages) {
    if (typeof m.content === 'string') { out.push({ role: m.role, content: m.content }); continue; }
    const blocks = m.content as Block[];
    const text = blocks.filter(b => b.type === 'text').map(b => b.text).join('');
    if (m.role === 'assistant') {
      const calls = blocks.filter(b => b.type === 'tool_use')
        .map(b => ({ id: b.id, type: 'function', function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) } }));
      out.push({ role: 'assistant', content: text, ...(calls.length ? { tool_calls: calls } : {}) });
      continue;
    }
    for (const b of blocks) if (b.type === 'tool_result') out.push({ role: 'tool', tool_call_id: b.tool_use_id, content: String(b.content) });
    if (text) out.push({ role: 'user', content: text });
  }
  return out;
}

const parseArgs = (s: unknown): unknown => {
  if (typeof s !== 'string') return s ?? {};
  try { return JSON.parse(s); } catch { return {}; }   // 깨진 값은 빈 값으로. 도구가 알아서 거절하고 그 문제는 틀린 것으로 남는다
};

export function createNvidiaClient(a: { apiKey: string; model: string; fetch?: typeof fetch }): LlmClient {
  const doFetch = a.fetch ?? fetch;
  let callSeq = 0;

  async function create(params: any): Promise<{ stop_reason: string | null; content: any[] }> {
    const body: Block = { model: a.model, messages: toMessages(params.system, params.messages ?? []), stream: false };
    if (params.max_tokens) body.max_tokens = params.max_tokens;
    if (params.temperature !== undefined) body.temperature = params.temperature;
    if (Array.isArray(params.tools) && params.tools.length > 0) {
      body.tools = params.tools.map((t: any) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } }));
    }
    const res = await doFetch(URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${a.apiKey}` },
      body: JSON.stringify(body),
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      const detail = String(data?.error?.message ?? data?.detail ?? '').split(a.apiKey).join('***').slice(0, 300);
      throw new Error(`NVIDIA 요청 실패 (HTTP ${res.status}) ${detail}`.trim());
    }
    const choice = data.choices?.[0];
    if (choice?.finish_reason === 'content_filter') return { stop_reason: 'refusal', content: [] };

    // 생각 과정(reasoning_content, <think>)은 손님에게 보이는 답이 아니라서 뺀다
    const text = String(choice?.message?.content ?? '').replace(/^\s*<think>[\s\S]*?<\/think>\s*/, '');
    const content: Block[] = text.trim() ? [{ type: 'text', text }] : [];
    for (const c of choice?.message?.tool_calls ?? []) {
      content.push({ type: 'tool_use', id: c.id || `nvidia-call-${++callSeq}`, name: c.function?.name, input: parseArgs(c.function?.arguments) });
    }
    if (choice?.finish_reason === 'length') return { stop_reason: 'max_tokens', content };
    return { stop_reason: content.some(b => b.type === 'tool_use') ? 'tool_use' : 'end_turn', content };
  }

  return { beta: { messages: { create } } };
}
