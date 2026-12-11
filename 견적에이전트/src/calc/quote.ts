import type { Product } from '../types.ts';
import { lineAmount } from './amount.ts';

export interface Quote {
  needCm: number;       // 입력 그대로
  needMa: number;       // 여유분 포함(직접 입력이면 미포함), 소수 둘째 자리 반올림 (화면용)
  buyMa: number;        // 사야 하는 양
  belowMin: boolean;    // 판매 단위로 올린 값이 최소 판매 단위보다 작았는지
  leftoverMa: number;   // buyMa - 필요량, 소수 첫째 자리 반올림
  amount: number;       // buyMa × pricePerMa를 원 단위로 반올림(lineAmount)
  direct: boolean;      // 고객이 직접 입력한 양이면 true (여유분 없음)
  steps: string[];
}

export const CM_PER_MA = 90;

// 모든 나눗셈을 정수끼리 한다. 여유분 10%는 ×11/10 이므로 분자 needCm×11, 분모 900.
export function calcQuote(needCm: number, product: Product, opts: { direct?: boolean } = {}): Quote {
  if (!Number.isInteger(needCm) || needCm < 1) throw new RangeError(`필요한 길이는 양의 정수 cm여야 해요: ${needCm}`);
  const direct = opts.direct === true;
  const num = direct ? needCm * 10 : needCm * 11;        // 필요량(cm) × 10
  const perMa = CM_PER_MA * 10;                          // 1마(cm) × 10
  const units = Math.ceil(num / (perMa * product.sellUnitMa));
  const rounded = units * product.sellUnitMa;
  const belowMin = rounded < product.minMa;
  const buyMa = Math.max(rounded, product.minMa);
  const needMa = Math.round(num * 100 / perMa) / 100;
  const leftoverMa = Math.round((buyMa * perMa - num) * 10 / perMa) / 10;

  const steps = direct
    ? ['직접 입력한 양이에요. 여유분은 포함되지 않았어요', `1마 = 90cm 기준 ${needMa}마`]
    : [`여유분 10% 포함 ${num / 10}cm`, `1마 = 90cm 기준 ${needMa}마`];
  steps.push(`${product.sellUnitMa}마 단위 올림 ${rounded}마`);
  if (belowMin) steps.push(`최소 판매 단위 ${product.minMa}마 → ${buyMa}마`);

  return { needCm, needMa, buyMa, belowMin, leftoverMa, amount: lineAmount(buyMa, product.pricePerMa), direct, steps };
}
