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

/**
 * 여유분 = 재단 여유 + 세탁 수축. 세탁 수축은 원단에 따라 다르다.
 * - 재단 여유 5%: 시접 오차·재단 실수 대비. 출처가 없는 팀 기본값이다.
 * - 세탁 수축: 물세탁하지 않는 원단(드라이클리닝만, 물세탁 금지)과 합성섬유는 0%,
 *   레이온 계열은 10%, 그 밖(면·린넨·라미·울, 모르는 소재)은 5%.
 *   봉제 실무 자료의 범위(폴리에스터 0%, 면·린넨 직물 2~7%, 레이온 5~10%) 안에서 팀이 고른 값이다. 표준 수치가 아니다.
 * 혼방은 대표 소재(material)로 본다.
 */
export const CUT_ALLOWANCE_PCT = 5;
const NO_SHRINK = ['폴리에스터', '폴리에스테르', '나일론', '아크릴', '폴리에틸렌', '폴리프로필렌', '폴리우레탄', '스판덱스', 'TPU', 'PVC', 'EVA'];
const HIGH_SHRINK = ['레이온', '리오셀', '비스코스', '모달', '텐셀', '인견', '큐프라'];
// "드라이클리닝 금지"는 물세탁하는 원단이라 여기에 걸리면 안 된다
const noWaterWash = (wash: string | undefined) =>
  wash !== undefined && (wash.trim() === '드라이' || wash.includes('드라이클리닝만') || wash.includes('물세탁 금지'));

export interface Allowance { cutPct: number; shrinkPct: number; totalPct: number; note: string }

export function allowanceOf(product: Product & { wash?: string }): Allowance {
  const cutPct = CUT_ALLOWANCE_PCT;
  const material = product.material;
  const shrinkPct = noWaterWash(product.wash) || NO_SHRINK.includes(material) ? 0 : HIGH_SHRINK.includes(material) ? 10 : 5;
  const note = shrinkPct > 0
    ? `재단 여유 ${cutPct}% + 세탁 수축 ${shrinkPct}%: ${material}`
    : `재단 여유 ${cutPct}%, 세탁 수축 없음: ${noWaterWash(product.wash) ? '물세탁하지 않는 원단' : material}`;
  return { cutPct, shrinkPct, totalPct: cutPct + shrinkPct, note };
}

// 모든 나눗셈을 정수끼리 한다. 여유분 p%는 ×(100+p)/100 이므로 분자 needCm×(100+p), 분모 9000.
export function calcQuote(needCm: number, product: Product & { wash?: string }, opts: { direct?: boolean } = {}): Quote {
  if (!Number.isInteger(needCm) || needCm < 1) throw new RangeError(`필요한 길이는 양의 정수 cm여야 해요: ${needCm}`);
  const direct = opts.direct === true;
  const allowance = allowanceOf(product);
  const num = needCm * (direct ? 100 : 100 + allowance.totalPct);   // 필요량(cm) × 100
  const perMa = CM_PER_MA * 100;                                    // 1마(cm) × 100
  const units = Math.ceil(num / (perMa * product.sellUnitMa));
  const rounded = units * product.sellUnitMa;
  const belowMin = rounded < product.minMa;
  const buyMa = Math.max(rounded, product.minMa);
  const needMa = Math.round(num * 100 / perMa) / 100;
  const leftoverMa = Math.round((buyMa * perMa - num) * 10 / perMa) / 10;

  const steps = direct
    ? ['직접 입력한 양이에요. 여유분은 포함되지 않았어요', `1마 = 90cm 기준 ${needMa}마`]
    : [`여유분 ${allowance.totalPct}% 포함 ${num / 100}cm (${allowance.note})`, `1마 = 90cm 기준 ${needMa}마`];
  steps.push(`${product.sellUnitMa}마 단위 올림 ${rounded}마`);
  if (belowMin) steps.push(`최소 판매 단위 ${product.minMa}마 → ${buyMa}마`);

  return { needCm, needMa, buyMa, belowMin, leftoverMa, amount: lineAmount(buyMa, product.pricePerMa), direct, steps };
}
