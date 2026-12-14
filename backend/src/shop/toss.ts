// 토스페이먼츠 결제 승인·취소. 이 프로젝트는 테스트 열쇠만 쓴다(설계 9장).

export type TossResult<T> = ({ ok: true } & T) | { ok: false; code: string; message: string };

export interface Toss {
  /** idempotencyKey를 주면 Idempotency-Key 헤더로 보낸다. 같은 키로 다시 보내면 토스는 처음 결과를 돌려준다 */
  confirm(a: { paymentKey: string; orderId: string; amount: number; idempotencyKey?: string }): Promise<TossResult<{ method: string; approvedAt: string; raw: unknown }>>;
  cancel(a: { paymentKey: string; cancelAmount: number; cancelReason: string; idempotencyKey?: string }): Promise<TossResult<{ raw: unknown }>>;
}

const BASE = 'https://api.tosspayments.com/v1/payments';
const TIMEOUT_MS = 10_000;

const NETWORK = { ok: false as const, code: 'NETWORK', message: '결제 서버에 연결하지 못했어요' };
const BAD_RESPONSE = { ok: false as const, code: 'BAD_RESPONSE', message: '결제 서버 응답을 읽지 못했어요' };

type Body = Record<string, unknown>;

/**
 * 테스트 열쇠(test_로 시작)만 받는다. 빈 열쇠, 실제 결제 열쇠(live_), 그 밖의 값은 만들 때 던진다.
 * 오류와 로그에 열쇠를 담지 않는다.
 */
export function createToss(a: { secretKey: string; fetch?: typeof fetch }): Toss {
  if (!a.secretKey) throw new Error('토스 비밀 열쇠가 없어요');
  if (!a.secretKey.startsWith('test_')) throw new Error('토스 테스트 열쇠(test_로 시작)만 쓸 수 있어요');
  const authorization = 'Basic ' + Buffer.from(a.secretKey + ':').toString('base64');
  const doFetch = a.fetch ?? fetch;

  /** 2xx면 응답 본문(JSON 객체), 아니면 ok:false */
  const post = async (url: string, body: Body, idempotencyKey?: string): Promise<{ ok: true; raw: Body } | { ok: false; code: string; message: string }> => {
    const headers: Record<string, string> = { Authorization: authorization, 'Content-Type': 'application/json' };
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    let status: number;
    let text: string;
    try {
      const res = await doFetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) });
      status = res.status;
      text = await res.text();
    } catch {
      return NETWORK;
    }
    let raw: unknown;
    try { raw = JSON.parse(text); } catch { return BAD_RESPONSE; }
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return BAD_RESPONSE;
    const r = raw as Body;
    if (status < 200 || status >= 300) {
      return {
        ok: false,
        code: typeof r.code === 'string' ? r.code : `HTTP_${status}`,
        message: typeof r.message === 'string' ? r.message : '결제 서버에서 문제가 생겼어요',
      };
    }
    return { ok: true, raw: r };
  };

  return {
    async confirm({ paymentKey, orderId, amount, idempotencyKey }) {
      const r = await post(`${BASE}/confirm`, { paymentKey, orderId, amount }, idempotencyKey);
      if (!r.ok) return r;
      return {
        ok: true,
        method: typeof r.raw.method === 'string' ? r.raw.method : '',
        // 승인 응답에는 늘 있다. 없으면 받은 시각으로 둔다(돈은 이미 움직였으니 실패로 보지 않는다)
        approvedAt: typeof r.raw.approvedAt === 'string' ? r.raw.approvedAt : new Date().toISOString(),
        raw: r.raw,
      };
    },
    async cancel({ paymentKey, cancelAmount, cancelReason, idempotencyKey }) {
      const r = await post(`${BASE}/${encodeURIComponent(paymentKey)}/cancel`, { cancelAmount, cancelReason }, idempotencyKey);
      return r.ok ? { ok: true, raw: r.raw } : r;
    },
  };
}
