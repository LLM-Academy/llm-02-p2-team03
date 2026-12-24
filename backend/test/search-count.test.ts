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
test('로그인한 계정만, 찾을 때마다 센다. 적은 글은 저장하지 않는다', async () => {
  const sent: string[] = [], mem = memoryRedis();
  const redis = async (c: any) => { sent.push(JSON.stringify(c)); return mem(c); };
  const now = () => new Date('2026-12-17T03:00:00Z');
  const who = async (h: any) => (h.authorization ? { id: h.authorization } : null); // 로그인 흉내
  const post = (id: string, q: string) => handleSearch({ method: 'POST', body: { q }, headers: id ? { authorization: id } : {} }, { redis, who, now });
  await post('aaaaaaaa1', '홍길동 데님'); await post('aaaaaaaa1', '데님'); await post('bbbbbbbb2', '청지');
  assert.equal((await post('', '데님')).status, 401); // 로그인 안 한 사람의 검색은 세지 않는다
  const call = async () => [{ word: '울', searched_at: '2026-12-16T20:00:00Z' }, { word: '아우터', searched_at: '2026-12-16T20:00:00Z' }];
  const out = await handleSearch({ method: 'GET', headers: {} }, { redis, call, now });
  assert.deepEqual(out.body, { weeks: ['2026-12-11'], rows: [{ word: '데님', counts: [3] }, { word: '울', counts: [1] }] });
  assert.ok(!sent.join('').includes('홍길동'));
  const mine = (id: string, chat?: any) => handleSearch({ method: 'GET', url: '/api/hit?view=search&me=1', headers: id ? { authorization: id } : {} }, { redis, who, now, call: chat });
  await post('aaaaaaaa1', '린넨');
  assert.deepEqual((await mine('aaaaaaaa1')).body, { mine: [{ word: '데님', count: 2 }, { word: '린넨', count: 1 }], topics: [] });
  assert.deepEqual((await mine('bbbbbbbb2')).body, { mine: [{ word: '데님', count: 1 }], topics: [] }); // 남의 검색은 안 섞인다
  assert.equal((await mine('')).status, 401);
  const chats = async (path: string) => { assert.match(path, /user_id=eq\.ccc/); return [{ updated_at: '2026-12-16T00:00:00Z', messages: [{ role: 'user', content: '린넨 커튼' }, { role: 'user', content: '린넨 얇은 거' }, { role: 'user', content: '이 원단으로 볼게요: 블랙 데님' }, { role: 'assistant', content: '벨벳' }, { role: 'user', content: [{ type: 'tool_result' }] }] }]; };
  assert.deepEqual((await mine('ccc', chats)).body, { mine: [{ word: '린넨', count: 2 }], topics: [] });
  // 주문한 원단도 센다 (2026-12-24). 취소한 주문은 읽지 않고, 소재는 상품 표에서. 주문으로 센 횟수는 ordered 로
  const shop = async (path: string) => {
    if (path.startsWith('/rest/v1/chat_sessions')) return [];
    if (path.startsWith('/rest/v1/orders')) {
      assert.match(path, /user_id=eq\.eee/); assert.match(path, /status=neq\.cancelled/);
      return [{ created_at: '2026-12-16T00:00:00Z', order_items: [{ product_id: 'p1', product_name: '워싱 데님 11온스' }, { product_id: 'p2', product_name: '무지 소창' }] },
        { created_at: '2026-12-10T00:00:00Z', order_items: [{ product_id: 'p3', product_name: '아기 속싸개 원단' }] }];
    }
    if (path.startsWith('/rest/v1/products')) return [{ id: 'p1', material: '데님' }, { id: 'p2', material: '면' }, { id: 'p3', material: '이중거즈' }];
    throw new Error(path);
  };
  await post('eee', '데님'); await post('eee', '데님');
  assert.deepEqual((await mine('eee', shop)).body, {
    mine: [{ word: '데님', count: 3, ordered: 1 }, { word: '면', count: 1, ordered: 1 }, { word: '이중거즈', count: 1, ordered: 1 }],
    topics: [{ slot: 'baby', word: '아기', count: 1, ordered: 1 }],
  });
  // 주문 표를 못 읽어도 검색한 것은 준다
  const noOrders = async (path: string) => { if (path.startsWith('/rest/v1/orders')) throw new Error('표'); return []; };
  assert.deepEqual((await mine('eee', noOrders)).body, { mine: [{ word: '데님', count: 2 }], topics: [] });
  // '아기 이불'처럼 원단 이름이 없어도 주제 말은 내 것으로 센다 (배너 순서). 모두의 검색 수에는 넣지 않는다
  const before = JSON.stringify((await handleSearch({ method: 'GET', url: '/api/hit?view=search', headers: {} }, { redis, who, now })).body);
  await post('ddd', '아기 이불'); await post('ddd', '신생아 옷'); await post('ddd', '크리스마스 테이블보');
  assert.deepEqual((await mine('ddd')).body, { mine: [], topics: [{ slot: 'baby', word: '아기', count: 2 }, { slot: 'holiday', word: '크리스마스', count: 1 }] });
  assert.equal(JSON.stringify((await handleSearch({ method: 'GET', url: '/api/hit?view=search', headers: {} }, { redis, who, now })).body), before);
  const broken = await handleSearch({ method: 'GET', headers: {} }, { redis, call: async () => { throw new Error('표'); }, now });
  assert.equal(broken.body.rows[0].word, '데님');
});
test('7일씩 묶고, 세기 전의 빈 주는 뺀다', () => {
  assert.deepEqual(weekly({ '2026-12-10': { 울: 3 }, '2026-12-17': { 울: 1, 면: 2 } }, '2026-12-17'), { weeks: ['2026-12-04', '2026-12-11'], rows: [{ word: '면', counts: [0, 2] }, { word: '울', counts: [3, 1] }] });
  assert.deepEqual(weekly({}, '2026-12-17'), { weeks: [], rows: [] });
});
