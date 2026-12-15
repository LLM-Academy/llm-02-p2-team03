// 광고비 결제 확인 (2026-12-15 사용자 결정: 신청하기 → 가게 이름·전화번호 → 결제하기 → 관리자 화면 접수)
// 토스페이먼츠 승인만 한다. backend/src/shop/toss.ts 와 같은 규칙: 시험 열쇠(test_)만, 오류·로그에 열쇠를 담지 않는다.
const BASE = 'https://api.tosspayments.com/v1/payments';

/** env.TOSS_SECRET_KEY 가 없거나 시험 열쇠가 아니면 null (그러면 신청 때 미리 막는다: 결제만 되고 접수가 안 되는 일이 없게) */
export function tossPay({ env = process.env, fetch: fetchFn = fetch } = {}) {
  const key = (env.TOSS_SECRET_KEY || '').trim();
  if (!key.startsWith('test_')) return null;
  const Authorization = 'Basic ' + Buffer.from(key + ':').toString('base64');
  const call = async (path, init = {}) => {
    try {
      const r = await fetchFn(BASE + path, { ...init, headers: { Authorization, 'Content-Type': 'application/json', ...init.headers }, signal: AbortSignal.timeout(10_000) });
      const d = await r.json();
      return r.ok ? { ok: true, d } : { ok: false, code: String((d && d.code) || `HTTP_${r.status}`), down: r.status >= 500 };
    } catch { return { ok: false, code: 'NETWORK', down: true }; }
  };
  return {
    /** → { ok:true } | { ok:false, code, down }. down 이면 결제가 됐는지 모르는 상태라 다시 확인해야 한다 */
    async confirm({ paymentKey, orderId, amount }) {
      const r = await call('/confirm', { method: 'POST', headers: { 'Idempotency-Key': `ad-${orderId}` }, body: JSON.stringify({ paymentKey, orderId, amount }) });
      if (r.ok || r.code !== 'ALREADY_PROCESSED_PAYMENT') return r.ok ? { ok: true } : r;
      // 이미 승인된 결제: 정말 이 주문의 돈인지 토스에 물어본다
      const p = await call('/' + encodeURIComponent(paymentKey));
      if (!p.ok) return p;
      return p.d.orderId === orderId && p.d.totalAmount === amount && p.d.status === 'DONE' ? { ok: true } : r;
    },
  };
}
