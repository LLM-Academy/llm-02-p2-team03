// fetch를 감싸 걸린 시간·토큰을 재고, 호출 한도(429)나 과부하(5xx)면 기다렸다 다시 부른다.
// 기다린 시간은 모델의 속도가 아니므로 ms에 넣지 않는다.
export interface Usage { calls: number; ms: number; inputTokens: number; outputTokens: number }

const WAITS = [10, 20, 40, 60];   // 초
const TIMEOUT_MS = 180_000;
const retryable = (status: number) => status === 429 || status >= 500;

export function createMeter(a: { fetch?: typeof fetch; sleep?: (ms: number) => Promise<void>; now?: () => number } = {}) {
  const doFetch = a.fetch ?? fetch;
  const sleep = a.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)));
  const now = a.now ?? Date.now;
  let usage: Usage = { calls: 0, ms: 0, inputTokens: 0, outputTokens: 0 };
  let failure: string | null = null;

  const metered = async (url: any, init: any): Promise<Response> => {
    for (let i = 0; ; i++) {
      const start = now();
      let res: Response | undefined, reason = '';
      try {
        res = await doFetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
        if (res.ok) {
          const data: any = await res.clone().json().catch(() => ({}));
          const g = data.usageMetadata, o = data.usage;   // Gemini, OpenAI 모양
          usage.calls++;
          usage.ms += now() - start;
          usage.inputTokens += g?.promptTokenCount ?? o?.prompt_tokens ?? 0;
          usage.outputTokens += g ? (g.candidatesTokenCount ?? 0) + (g.thoughtsTokenCount ?? 0) : o?.completion_tokens ?? 0;
          return res;
        }
        reason = `HTTP ${res.status}`;
      } catch (e) {
        reason = e instanceof Error && e.name === 'TimeoutError' ? '3분 안에 답이 없음' : '연결 실패';
      }
      if (i >= WAITS.length || (res && !retryable(res.status))) {
        failure = reason;
        if (res) return res;
        throw new Error(reason);
      }
      const asked = Number(res?.headers.get('retry-after'));
      await sleep((asked > 0 ? Math.min(asked, 120) : WAITS[i]) * 1000);
    }
  };

  return {
    fetch: metered as typeof fetch,
    /** 지금까지 잰 값을 돌려주고 0으로 되돌린다. failure가 있으면 모델이 틀린 게 아니라 호출이 안 된 것이다 */
    take() {
      const r = { usage, failure };
      usage = { calls: 0, ms: 0, inputTokens: 0, outputTokens: 0 };
      failure = null;
      return r;
    },
  };
}
