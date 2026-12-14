import type { Inputs, Rules } from '../types.ts';

export type FailReason = 'unsupported_item' | 'unsupported_size' | 'piece_wider_than_fabric' | 'invalid_input';
export type Requirement =
  | { ok: true; needCm: number; steps: string[]; source: string }
  | { ok: false; reason: FailReason; message: string };

const MAX_LENGTH_CM = 1000;
const MAX_DIRECT_CM = 10000;
const MAX_COUNT = 100;

const FAIL_TEXT: Record<FailReason, string> = {
  unsupported_item: '이 제품은 계산 규칙이 아직 없어요.',
  unsupported_size: '이 사이즈와 원단 폭은 표에 없어요.',
  piece_wider_than_fabric: '조각이 원단 폭보다 커요.',
  invalid_input: '크기와 개수를 다시 확인해 주세요.',
};

const fail = (reason: FailReason): Requirement =>
  ({ ok: false, reason, message: `아직 계산할 수 없어요. ${FAIL_TEXT[reason]}` });

const intIn = (v: unknown, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= max;

export function calcRequirement(inputs: Inputs, fabricWidthCm: number, rules: Rules): Requirement {
  if (inputs.type === 'direct') {
    if (!intIn(inputs.needCm, MAX_DIRECT_CM)) return fail('invalid_input');
    return { ok: true, needCm: inputs.needCm, steps: [`직접 입력한 양 ${inputs.needCm}cm`], source: '고객이 직접 입력한 양' };
  }
  if (!intIn(fabricWidthCm, MAX_LENGTH_CM)) return fail('invalid_input');

  if (inputs.type === 'clothes') {
    const rule = rules.clothes[inputs.item];
    if (!rule) return fail('unsupported_item');
    if (!intIn(inputs.count, MAX_COUNT) || !intIn(inputs.size, MAX_LENGTH_CM)) return fail('invalid_input');
    const perItem = rule.table[String(inputs.size)]?.[String(fabricWidthCm)];
    if (perItem === undefined) return fail('unsupported_size');
    const needCm = perItem * inputs.count;
    return {
      ok: true, needCm, source: rule.source,
      steps: [`사이즈 ${inputs.size}, 원단 폭 ${fabricWidthCm}cm → 한 벌에 ${perItem}cm`, `${inputs.count}벌 → 필요한 길이 ${needCm}cm`],
    };
  }

  if (inputs.type === 'flat') {
    const rule = rules.flat[inputs.item];
    if (!rule) return fail('unsupported_item');
    if (!intIn(inputs.widthCm, MAX_LENGTH_CM) || !intIn(inputs.heightCm, MAX_LENGTH_CM) || !intIn(inputs.count, MAX_COUNT)) return fail('invalid_input');
    const pieceW = inputs.widthCm + rule.seamCm * 2;
    const pieceH = inputs.heightCm + rule.seamCm * 2;
    const pieces = inputs.count * rule.piecesPerItem;
    const perRow = Math.floor(fabricWidthCm / pieceW);
    if (perRow < 1) return fail('piece_wider_than_fabric');
    const rows = Math.ceil(pieces / perRow);
    const needCm = rows * pieceH;
    return {
      ok: true, needCm, source: rule.source,
      steps: [`조각 크기 ${pieceW}×${pieceH}cm × ${pieces}장 (시접 ${rule.seamCm}cm 포함)`, `한 줄에 ${perRow}장, ${rows}줄`, `필요한 길이 ${needCm}cm`],
    };
  }

  const rule = rules.curtain[inputs.item];
  if (!rule) return fail('unsupported_item');
  const pleat10 = rule.pleat10[inputs.pleat];
  if (!intIn(inputs.windowWidthCm, MAX_LENGTH_CM) || !intIn(inputs.windowHeightCm, MAX_LENGTH_CM) || pleat10 === undefined) return fail('invalid_input');
  const totalWidth = Math.ceil(inputs.windowWidthCm * pleat10 / 10);
  const widths = Math.ceil(totalWidth / fabricWidthCm);
  const cutLength = inputs.windowHeightCm + rule.topCm + rule.bottomCm;
  const needCm = widths * cutLength;
  return {
    ok: true, needCm, source: rule.source,
    steps: [
      `창 가로 ${inputs.windowWidthCm}cm × 주름 ${pleat10 / 10}배 = ${totalWidth}cm`,
      `원단 폭 ${fabricWidthCm}cm → ${widths}폭`,
      `재단 길이 ${cutLength}cm (위아래 단 여유 포함) × ${widths}폭 = ${needCm}cm`,
    ],
  };
}
