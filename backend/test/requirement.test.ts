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
