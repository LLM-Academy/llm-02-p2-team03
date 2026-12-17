// 손님이 검색한 원단 세기 (2026-12-17) → 배너 ⑥칸
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memoryRedis } from '../src/dev-works.ts';
// @ts-ignore 서버 함수는 JS 파일
const { fabricWords, weekly, handleSearch } = await import('../../api/_searches.mjs');

test('찾은 말에서 원단 이름만 뽑는다. 이름·전화번호는 세지 않는다', () => {
  assert.deepEqual(fabricWords('리넨 원단'), ['린넨']);
  assert.deepEqual(fabricWords('두꺼운 후리스'), ['플리스']);
  assert.deepEqual(fabricWords('이중거즈'), ['이중거즈']);
  assert.deepEqual(fabricWords('울 혼방'), ['울 혼방']);
  assert.deepEqual(fabricWords('체크 기모'), ['기모', '체크']);
  assert.deepEqual(fabricWords('면 원단'), ['면']);
  assert.deepEqual(fabricWords('겨울 화면 면접'), []);
  assert.deepEqual(fabricWords('홍길동 010-1234-5678'), []);
  assert.deepEqual(fabricWords(null), []);
});
test('로그인한 계정만 센다. 같은 사람이 같은 날 같은 원단을 찾으면 한 번, 적은 글은 저장하지 않는다', async () => {
  const sent: string[] = [], mem = memoryRedis();
  const redis = async (c: any) => { sent.push(JSON.stringify(c)); return mem(c); };
  const now = () => new Date('2026-12-17T03:00:00Z');
  const who = async (h: any) => (h.authorization ? { id: h.authorization } : null); // 로그인 흉내
  const post = (id: string, q: string) => handleSearch({ method: 'POST', body: { q }, headers: id ? { authorization: id } : {} }, { redis, who, now });
  await post('aaaaaaaa1', '홍길동 데님'); await post('aaaaaaaa1', '데님'); await post('bbbbbbbb2', '청지');
  assert.equal((await post('', '데님')).status, 401); // 로그인 안 한 사람의 검색은 세지 않는다
  const call = async () => [{ word: '울', searched_at: '2026-12-16T20:00:00Z' }, { word: '아우터', searched_at: '2026-12-16T20:00:00Z' }];
  const out = await handleSearch({ method: 'GET', headers: {} }, { redis, call, now });
  assert.deepEqual(out.body, { weeks: ['2026-12-11'], rows: [{ word: '데님', counts: [2] }, { word: '울', counts: [1] }] });
  assert.ok(!sent.join('').includes('홍길동') && !sent.join('').includes('aaaaaaaa1'));
  const broken = await handleSearch({ method: 'GET', headers: {} }, { redis, call: async () => { throw new Error('표'); }, now });
  assert.equal(broken.body.rows[0].word, '데님');
});
test('7일씩 묶고, 세기 전의 빈 주는 뺀다', () => {
  assert.deepEqual(weekly({ '2026-12-10': { 울: 3 }, '2026-12-17': { 울: 1, 면: 2 } }, '2026-12-17'), { weeks: ['2026-12-04', '2026-12-11'], rows: [{ word: '면', counts: [0, 2] }, { word: '울', counts: [3, 1] }] });
  assert.deepEqual(weekly({}, '2026-12-17'), { weeks: [], rows: [] });
});
