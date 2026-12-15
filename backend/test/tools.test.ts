import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS, recommend, type ToolContext } from '../src/agent/tools.ts';
import { newSession } from '../src/agent/session.ts';
import { createProductStore } from '../src/catalog/products.ts';
import type { Inputs } from '../src/types.ts';
import { P, products, rules } from './helpers.ts';

const store = createProductStore(products);
const confirmed90: Inputs = { type: 'clothes', item: '아기 원피스', size: 90, count: 1 };
const mkCtx = (confirmed?: Inputs): ToolContext => {
  const session = newSession('t', 'U1', new Date('2026-12-11T00:00:00Z'));
  if (confirmed) session.confirmedInputs = confirmed;
  return { session, products: store, rules, cards: [], searches: [] };
};
const run = (name: string, input: unknown, ctx: ToolContext) => TOOLS.find(t => t.name === name)!.run(input, ctx);

test('find_fabrics: 추천 카드를 내고 금액을 내보내지 않는다', () => {
  const ctx = mkCtx();
  const r = run('find_fabrics', { use: '아기 옷' }, ctx);
  assert.deepEqual(ctx.cards[0], { type: 'recommend', conditions: { use: '아기 옷' }, items: [
    { productId: 'P001', name: '20수 면 평직', matched: ['용도: 아기 옷'], differs: [] },
    { productId: 'P002', name: '60수 면 아사', matched: ['용도: 아기 옷'], differs: [] } ] });
  assert.deepEqual(ctx.session.conditions, { use: '아기 옷' });
  assert.ok(!/5000|7000|pricePerMa/.test(r.content));
});
test('find_fabrics: 없으면 없다고 한다', () => {
  const ctx = mkCtx();
  const r = run('find_fabrics', { use: '침구' }, ctx).content;
  assert.ok(r.includes('맞는 원단이 아직 등록되어 있지 않아요') && r.includes('커튼'));
  assert.equal(ctx.cards.length, 0);
});
test('find_fabrics: 목록에 없는 용도나 모양이 틀린 입력은 오류 결과', () => {
  assert.ok(run('find_fabrics', { use: '우주복' }, mkCtx()).isError);
  assert.ok(run('find_fabrics', { materials: '면' }, mkCtx()).isError);
  assert.ok(run('find_fabrics', null, mkCtx()).isError);
});
test('30번: 안 된 원단에는 이유가 붙는다', () => {
  const ctx = mkCtx();
  ctx.session.excluded['P002'] = '최소 2마부터';
  recommend(ctx, { use: '아기 옷' });
  assert.deepEqual((ctx.cards[0] as any).items.map((i: any) => i.note), [undefined, '최소 2마부터']);
});
test('check_inputs: 한 번 되묻고, 그래도 비면 폼', () => {
  const ctx = mkCtx();
  assert.equal(JSON.parse(run('check_inputs', { type: 'flat', item: '파우치' }, ctx).content).status, 'ask');
  assert.equal(ctx.cards.length, 0);
  const second = JSON.parse(run('check_inputs', { type: 'flat', item: '파우치', widthCm: 20 }, ctx).content);
  assert.equal(second.status, 'form');
  assert.deepEqual(second.missing, ['heightCm', 'count']);
  assert.equal(ctx.cards[0].type, 'form');
});
test('check_inputs: 앞에서 받은 값을 기억한다', () => {
  const ctx = mkCtx();
  run('check_inputs', { type: 'flat', item: '파우치', widthCm: 20 }, ctx);
  run('check_inputs', { type: 'flat', item: '파우치', heightCm: 15, count: 1 }, ctx);
  assert.deepEqual((ctx.cards[0] as any).inputs, { type: 'flat', item: '파우치', widthCm: 20, heightCm: 15, count: 1 });
});
test('check_inputs: 다 차면 확인 카드만 내고 확인 처리는 하지 않는다', () => {
  const ctx = mkCtx();
  run('check_inputs', { type: 'clothes', item: '아기 원피스', size: 90, count: 1 }, ctx);
  assert.equal(ctx.cards[0].type, 'confirm');
  assert.equal(ctx.session.confirmedInputs, undefined);
});
test('check_inputs: 계산 규칙이 없는 품목', () => {
  const ctx = mkCtx();
  assert.equal(JSON.parse(run('check_inputs', { type: 'flat', item: '에코백' }, ctx).content).status, 'no_rule');
  assert.deepEqual((ctx.cards[0] as any).supported, ['아기 원피스', '파우치', '창문 커튼']);
  assert.ok((ctx.cards[0] as any).message.includes('필요한 양 계산이 아직 안 돼요'));
});
test('check_inputs: 직접 입력한 양', () => {
  const ctx = mkCtx();
  run('check_inputs', { type: 'direct', item: '에코백', amount: 2, unit: '마' }, ctx);
  assert.deepEqual((ctx.cards[0] as any).inputs, { type: 'direct', item: '에코백', needCm: 180 });
  const ctx2 = mkCtx();
  assert.equal(JSON.parse(run('check_inputs', { type: 'direct', item: '에코백' }, ctx2).content).status, 'ask');
  assert.ok(run('check_inputs', { type: 'direct', item: '에코백', amount: -1, unit: '마' }, mkCtx()).isError);
  const ctx3 = mkCtx();
  run('check_inputs', { type: 'direct', item: '에코백', amount: 150, unit: 'cm' }, ctx3);
  assert.equal((ctx3.cards[0] as any).inputs.needCm, 150);
});
test('check_inputs: 소수나 음수 치수는 오류 결과', () => {
  assert.ok(run('check_inputs', { type: 'flat', item: '파우치', widthCm: -3 }, mkCtx()).isError);
  assert.ok(run('check_inputs', { type: 'flat', item: '파우치', widthCm: '한 뼘' }, mkCtx()).isError);
});
test('quote: 직접 입력한 양은 여유분 없이 계산한다', () => {
  const ctx = mkCtx({ type: 'direct', item: '에코백', needCm: 180 });
  run('quote', { productIds: ['P001'] }, ctx);
  assert.deepEqual([(ctx.cards[0] as any).view.rows[0].buyMa, (ctx.cards[0] as any).view.rows[0].amount], [2, 10000]);
});
test('quote: 고객 확인 전에는 계산하지 않는다', () => {
  const r = run('quote', { productIds: ['P001'] }, mkCtx());
  assert.ok(r.isError && r.content.includes('확인하기 전'));
});
test('quote: 없는 상품 ID와 잘못된 입력은 오류 결과', () => {
  const ctx = mkCtx(confirmed90);
  const none = run('quote', { productIds: ['P999'] }, ctx);
  assert.ok(none.isError && none.content.includes('없는 상품이에요: P999'));
  assert.ok(run('quote', { productIds: 'P001' }, ctx).isError);
  assert.ok(run('quote', {}, ctx).isError);
  assert.equal(ctx.cards.length, 0);
});
test('quote: 가게가 섞이면 도구 결과에도 원단별 금액이 없다', () => {
  const ctx = mkCtx(confirmed90);
  const r = run('quote', { productIds: ['P001', 'P002'] }, ctx);
  assert.ok(r.content.includes('10000') && r.content.includes('14000') && !r.content.includes('"amount"'));
  assert.equal((ctx.cards[0] as any).view.mode, 'mixed');
  assert.ok((ctx.cards[0] as any).steps.P001.join(' ').includes('여유분 10% 포함'));
});
test('quote: 표에 없는 사이즈', () => {
  const ctx = mkCtx({ type: 'clothes', item: '아기 원피스', size: 130, count: 1 });
  assert.ok(run('quote', { productIds: ['P001'] }, ctx).content.includes('아직 계산할 수 없어요'));
  assert.equal(ctx.cards[0].type, 'unsupported');
});

test('find_fabrics: 계산 규칙이 없는 제품이면 카드와 결과에 안내가 붙는다', () => {
  const ctx = mkCtx();
  const r = JSON.parse(run('find_fabrics', { use: '옷', item: '앞치마' }, ctx).content);
  assert.ok(r.notice.includes('이 제품은 필요한 양 계산이 아직 안 돼요'));
  assert.equal((ctx.cards[0] as any).notice, r.notice);
  const ctx2 = mkCtx();
  const ok = JSON.parse(run('find_fabrics', { use: '아기 옷', item: '아기 원피스' }, ctx2).content);
  assert.equal(ok.notice, undefined);
  assert.ok(!('notice' in ctx2.cards[0]));
});
test('quote: 도구 결과에 쉼표가 들어간 금액 글자가 있다', () => {
  const single = mkCtx(confirmed90);
  assert.ok(run('quote', { productIds: ['P002'] }, single).content.includes('"amountText":"14,000원"'));
  assert.ok(!JSON.stringify(single.cards[0]).includes('amountText'));
  const mixed = mkCtx(confirmed90);
  const r = run('quote', { productIds: ['P001', 'P002'] }, mixed).content;
  assert.ok(r.includes('"amountRangeText":"10,000원 ~ 14,000원"') && !r.includes('amountText'));
});
test('find_fabrics는 searches에 단어를 넣고 recommend 직접 호출은 넣지 않는다', () => {
  const ctx = mkCtx();
  run('find_fabrics', { use: '아기 옷', materials: ['면', '면', ' 린넨 '] }, ctx);
  assert.deepEqual(ctx.searches, [{ word: '아기 옷', kind: 'use' }, { word: '면', kind: 'material' }, { word: '린넨', kind: 'material' }]);
  const other = mkCtx();
  recommend(other, { use: '아기 옷' });
  assert.deepEqual(other.searches, []);
});
test('quote: 고른 원단 가운데 계산할 수 없는 것만 빼고 나머지는 보여 준다', () => {
  const narrow = { ...P('P002'), id: 'P777', name: '폭 좁은 원단', widthCm: 60 };
  const ctx = mkCtx(confirmed90);
  ctx.products = createProductStore([...products, narrow]);
  const r = JSON.parse(run('quote', { productIds: ['P001', 'P777'] }, ctx).content);
  assert.deepEqual(r.rows.map((x: any) => x.productId), ['P001']);
  assert.equal(r.skipped[0].productId, 'P777');
  const card = ctx.cards[0] as any;
  assert.equal(card.type, 'quote');
  assert.deepEqual([card.skipped.length, card.skipped[0].name, card.view.mode], [1, '폭 좁은 원단', 'single']);
  const none = mkCtx(confirmed90);
  none.products = ctx.products;
  run('quote', { productIds: ['P777'] }, none);
  assert.equal((none.cards[0] as any).type, 'unsupported', '하나도 안 되면 예전처럼 안내');
});
test('searches에는 등록된 소재만 남기고 고객 문장 조각은 버린다', () => {
  const ctx = mkCtx();
  run('find_fabrics', { materials: ['면', '김철수 010-1234'] }, ctx);
  assert.deepEqual(ctx.searches, [{ word: '면', kind: 'material' }]);
});

test('check_inputs: 되물을 때(ask) 빠진 값마다 설명과 예시(hints)를 준다. 옷 사이즈는 규칙 표의 값만', () => {
  const ctx = mkCtx();
  const r = JSON.parse(run('check_inputs', { type: 'clothes', item: '아기 원피스' }, ctx).content);
  assert.equal(r.status, 'ask');
  assert.deepEqual(Object.keys(r.hints), ['size', 'count']);
  assert.match(r.hints.size, /80, 90, 100/);
  const ctx2 = mkCtx();
  const c = JSON.parse(run('check_inputs', { type: 'curtain', item: '창문 커튼', windowWidthCm: 200 }, ctx2).content);
  assert.deepEqual(Object.keys(c.hints), ['windowHeightCm', 'pleat']);
  assert.match(c.hints.pleat, /보통 또는 풍성/);
});
