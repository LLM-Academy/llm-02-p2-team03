/**
 * 줄 금액(원): 수량 × 단가를 원 단위로 반올림한다. 금액은 src/calc에서만 만든다(constraints).
 * 장바구니 화면(GET /cart)과 장바구니 주문(orderFromCart)이 이 함수 하나만 쓴다.
 * 곱셈의 부동소수점 꼬리(1.005 × 1000 = 1004.9999…)는 소수 6자리에서 먼저 정리한 뒤 반올림한다.
 */
export function lineAmount(qtyMa: number, pricePerMa: number): number {
  return Math.round(Number((qtyMa * pricePerMa).toFixed(6)));
}
