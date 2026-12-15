import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const SRC = readFileSync(new URL('../../웹사이트/js/banner-agent.js', import.meta.url), 'utf8');
const ctx: any = vm.createContext({ window: {}, location: { href: 'https://x.test/' }, URL, console });
vm.runInContext(SRC, ctx);
const { blankEdges } = ctx.window.BannerAgent;

/** 줄마다 밝기를 주면 그 그림의 RGBA 값 (폭 10) */
const image = (rows: number[]) => Uint8ClampedArray.from(rows.flatMap(v => Array.from({ length: 10 }, () => [v, v, v, 255]).flat()));
const edges = (rows: number[]) => { const e = blankEdges(image(rows), 10, rows.length); return [e.top, e.bottom]; };
const fill = (n: number, v: number) => Array(n).fill(v) as number[];

test('배너 사진의 흰 띠: 아래·위에 뚜렷하게 잘린 흰 띠만 찾는다', () => {
  assert.deepEqual(edges([...fill(90, 120), ...fill(10, 255)]), [0, 10]);
  assert.deepEqual(edges([...fill(8, 255), ...fill(92, 80)]), [8, 0]);
  assert.deepEqual(edges([...fill(90, 120), 200, ...fill(9, 255)]), [0, 9], '경계 줄이 섞인 색이어도 찾는다');
});

test('배너 사진의 흰 띠: 흰 벽이나 흰 천이 있는 사진은 자르지 않는다', () => {
  assert.deepEqual(edges(fill(100, 255)), [0, 0], '온통 흰 사진');
  assert.deepEqual(edges([...fill(40, 255), ...fill(60, 120)]), [0, 0], '위쪽 절반이 흰 벽');
  assert.deepEqual(edges([...fill(99, 120), 255]), [0, 0], '한 줄은 띠가 아니다');
  const wall = image([...fill(10, 255), ...fill(90, 245)]); // 안쪽도 하얀 벽이 이어짐
  assert.deepEqual([blankEdges(wall, 10, 100).top], [0]);
});
