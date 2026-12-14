// 지난 회차 사진 장면 읽기.
// 2026-12-11 사용자 요청: 사진 장면은 제미나이가 그 칸에 가장 잘 어울리게 정하되, 저번 디자인과 다르게.
// '저번' = 지금 웹에 걸려 있는 회차(out/current.json 의 week).
//   1) 이 컴퓨터에 그 회차 plan.json 이 있으면 거기서 큰 사진·웹사이트 디자인 사진 주문서를 읽는다
//   2) 없으면(GitHub 에서 돌 때) 올려 둔 사이트에서 받은 history.json 의 scenes 를 읽는다
//   3) 장면이 기록되지 않은 회차는 PR #6 전(코드가 장면을 고정하던 때)에 만든 것이라, 그때 장면을 알려 준다
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib.mjs';
import { SLOTS } from './calendar.mjs';

/** PR #6 전까지 코드가 모든 큰 사진에 붙이던 장면. 주문서에 넣지 않고, '지난번 장면이니 피하라'고 알려 주는 데만 쓴다 */
export const LEGACY_SCENE = 'cream-colored room with soft window light, props on a wooden table on the left, right half left empty';
const MAX = 240; // 칸마다 지난 주문서는 이만큼만 (제미나이에 보내는 글이 너무 길지 않게)
const clip = (s) => { const t = String(s ?? '').trim(); return t.length > MAX ? `${t.slice(0, MAX)}…` : t; };
const readIf = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

/** plan.json 의 banners → { slot: { image, design[] } } */
export function scenesOf(banners = []) {
  return Object.fromEntries((banners ?? []).filter((b) => b?.slot && b.imagePrompt)
    .map((b) => [b.slot, { image: clip(b.imagePrompt), design: (b.designPrompts ?? []).map(clip) }]));
}

/**
 * 지금 웹에 걸려 있는 회차의 사진 장면. 걸린 회차가 없거나 같은 회차를 다시 만들 때는 null.
 * @returns {{ week: string, legacy: boolean, scenes: Record<string, { image: string, design: string[] }> } | null}
 */
export function previousScenes(week, outDir = path.join(ROOT, 'out')) {
  const prev = readIf(path.join(outDir, 'current.json'))?.week;
  if (!prev || prev >= week) return null;
  const plan = readIf(path.join(outDir, prev, 'plan.json'));
  if (plan?.freeScene) return { week: prev, legacy: false, scenes: scenesOf(plan.banners) };
  const h = (readIf(path.join(outDir, 'history.json')) ?? []).find((x) => x?.week === prev);
  if (h?.scenes) return { week: prev, legacy: false, scenes: h.scenes };
  return { week: prev, legacy: true, scenes: plan ? scenesOf(plan.banners) : {} };
}

/** 제미나이에게 보낼 '지난 회차 사진' 글. 없으면 빈 글 */
export function describePrevious(previous) {
  if (!previous) return '';
  const lines = [`[지난 회차(${previous.week}) 사진: 이번에는 칸마다 장소·빛·구도·소품 배치를 이것과 다르게]`];
  if (previous.legacy) lines.push(`- 모든 칸 큰 사진 장면: ${LEGACY_SCENE}`);
  for (const { slot, label } of SLOTS) {
    const s = previous.scenes?.[slot];
    if (!s?.image) continue;
    lines.push(`- ${label} 큰 사진: ${s.image}`);
    if (s.design?.length) lines.push(`  ${label} 웹사이트 사진: ${s.design.join(' / ')}`);
  }
  return lines.length > 1 ? `\n\n${lines.join('\n')}` : '';
}
