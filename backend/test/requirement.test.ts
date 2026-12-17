import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadRules } from '../src/data.ts';
import { calcRequirement, type Requirement } from '../src/calc/requirement.ts';
import type { Inputs } from '../src/types.ts';

const rules = loadRules();
const need = (i: Inputs, w: number) => calcRequirement(i, w, rules);
const cm = (r: Requirement) => (r.ok ? r.needCm : r.reason);

test('아기 원피스: 표에서 찾기', () => {
  assert.equal(cm(need({ type: 'clothes', item: '아기 원피스', size: 90, count: 1 }, 110)), 110);
  assert.equal(cm(need({ type: 'clothes', item: '아기 원피스', size: 100, count: 2 }, 110)), 280);
  assert.equal(cm(need({ type: 'clothes', item: '아기 원피스', size: 90, count: 1 }, 150)), 90);
});
test('파우치: 공식', () => {
  assert.equal(cm(need({ type: 'flat', item: '파우치', widthCm: 20, heightCm: 15, count: 10 }, 110)), 68);
  assert.equal(cm(need({ type: 'flat', item: '파우치', widthCm: 20, heightCm: 15, count: 1 }, 150)), 17);
  assert.equal(cm(need({ type: 'flat', item: '파우치', widthCm: 30, heightCm: 20, count: 1 }, 110)), 22);
});
test('식탁보·손수건·무릎담요: 한 장 공식 (2026-12-17 사용자)', () => {
  const one = (item: string, widthCm: number, heightCm: number, count: number, w: number) => need({ type: 'flat', item, widthCm, heightCm, count }, w);
  assert.equal(cm(one('식탁보', 140, 100, 1, 150)), 106);
  assert.equal(cm(one('손수건', 40, 40, 4, 150)), 88); // 조각 44cm, 한 줄에 3장, 2줄
  assert.equal(cm(one('무릎담요', 100, 70, 1, 150)), 76);
  // 가로만 폭보다 길면 돌려서 재단한다. 두 쪽 다 길면 계산하지 않는다
  const turned = one('식탁보', 180, 120, 1, 150);
  assert.equal(cm(turned), 186);
  assert.ok(turned.ok && turned.steps[0]!.includes('돌려서'));
  assert.equal(cm(one('식탁보', 180, 160, 1, 150)), 'piece_wider_than_fabric');
});
test('창문 커튼: 공식', () => {
  assert.equal(cm(need({ type: 'curtain', item: '창문 커튼', windowWidthCm: 200, windowHeightCm: 220, pleat: '보통' }, 150)), 520);
  assert.equal(cm(need({ type: 'curtain', item: '창문 커튼', windowWidthCm: 200, windowHeightCm: 220, pleat: '풍성' }, 150)), 780);
});
test('지원하지 않는 품목과 사이즈', () => {
  assert.equal(cm(need({ type: 'clothes', item: '아기 원피스', size: 130, count: 1 }, 110)), 'unsupported_size');
  assert.equal(cm(need({ type: 'flat', item: '소파 커버', widthCm: 20, heightCm: 15, count: 1 }, 110)), 'unsupported_item');
  assert.equal(cm(need({ type: 'flat', item: '파우치', widthCm: 120, heightCm: 15, count: 1 }, 110)), 'piece_wider_than_fabric');
});
test('잘못된 입력은 계산하지 않는다', () => {
  for (const bad of [0, -5, 20.5, 100000]) {
    assert.equal(cm(need({ type: 'flat', item: '파우치', widthCm: bad, heightCm: 15, count: 1 }, 110)), 'invalid_input');
  }
  assert.equal(cm(need({ type: 'clothes', item: '아기 원피스', size: 90, count: 0 }, 110)), 'invalid_input');
  assert.equal(cm(need({ type: 'curtain', item: '창문 커튼', windowWidthCm: 200, windowHeightCm: 220, pleat: '아주 많이' as never }, 150)), 'invalid_input');
});
test('직접 입력한 양은 그대로', () => {
  assert.equal(cm(need({ type: 'direct', item: '에코백', needCm: 180 }, 110)), 180);
  assert.equal(cm(need({ type: 'direct', item: '에코백', needCm: 0 }, 110)), 'invalid_input');
  assert.equal(cm(need({ type: 'direct', item: '에코백', needCm: 20000 }, 110)), 'invalid_input');
});
test('실패 문구와 계산 과정', () => {
  const fail = need({ type: 'clothes', item: '아기 원피스', size: 130, count: 1 }, 110);
  assert.ok(!fail.ok && fail.message.startsWith('아직 계산할 수 없어요'));
  const ok = need({ type: 'flat', item: '파우치', widthCm: 20, heightCm: 15, count: 1 }, 110);
  assert.ok(ok.ok && ok.steps.length >= 2 && ok.source.includes('시연용'));
});

test('아기 원피스: 원문 표의 132cm 칸도 쓴다', () => {
  const dress = (size: number, w: number) => cm(need({ type: 'clothes', item: '아기 원피스', size, count: 1 }, w));
  assert.deepEqual([dress(80, 132), dress(90, 132), dress(100, 132)], [100, 110, 120]);
});

test('아기 원피스: 원단 폭이 표의 폭과 딱 같지 않아도 맞는 칸을 고른다', () => {
  const dress = (w: number) => cm(need({ type: 'clothes', item: '아기 원피스', size: 100, count: 1 }, w));
  // 넓지 않은 칸 가운데 가장 넓은 칸. 3cm까지 좁은 원단은 같은 칸(58~60인치 묶음)
  assert.equal(dress(280), 100);
  assert.equal(dress(152), 100);
  assert.equal(dress(147), 100);
  assert.equal(dress(146), 120);
  assert.equal(dress(145), 120);
  assert.equal(dress(142), 120);
  assert.equal(dress(137), 120);
  assert.equal(dress(129), 120);
  assert.equal(dress(128), 140);
  assert.equal(dress(127), 140);
  assert.equal(dress(112), 140);
  assert.equal(dress(107), 140);
  // 표의 가장 좁은 폭보다 3cm 넘게 좁으면 계산하지 않는다
  assert.equal(dress(106), 'unsupported_size');
  assert.equal(dress(91), 'unsupported_size');
});

test('아기 원피스: 다른 칸을 썼으면 계산 과정에 어느 칸을 썼는지 적는다', () => {
  const steps = (w: number) => { const r = need({ type: 'clothes', item: '아기 원피스', size: 90, count: 1 }, w); return r.ok ? r.steps[0] : ''; };
  assert.equal(steps(150), '사이즈 90, 원단 폭 150cm → 한 벌에 90cm');
  assert.equal(steps(147), '사이즈 90, 원단 폭 147cm(표의 150cm 폭 기준) → 한 벌에 90cm');
  assert.equal(steps(142), '사이즈 90, 원단 폭 142cm(표의 132cm 폭 기준) → 한 벌에 110cm');
});
