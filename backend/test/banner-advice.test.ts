// 고칠 배너 추천 (2026-12-17): AI 가 본 것 + 화면이 잰 색 → 추천과 이유
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
// @ts-ignore 화면·서버 함수는 JS 파일
const K = createRequire(import.meta.url)('../../웹사이트/js/kj-admin-kwon.js');
// @ts-ignore
const { clean, makeAdvisor, shownPhotos } = await import('../../api/_banner_advice.mjs');

const seen = (o: object = {}) => ({ fabricLook: '짙은 회색 골지', photoLook: '밝은 회색 플리스', textThing: '담요', bigThing: '담요', color: 0, pattern: 0, thing: 0, odd: 0, box: [100, 100, 900, 900], ...o });
const same = { fabric: [150, 130, 110], photo: [152, 132, 112] };

test('크게 다르면 고치기 추천, 조금 다르면 한 번 봐 주세요, 같으면 괜찮다', () => {
  assert.equal(K.judge(seen(), '회색 니트', same).level, 'ok');
  const look = K.judge(seen({ thing: 1, bigThing: '조끼' }), '회색 니트', same);
  assert.equal(look.level, 'look');
  assert.match(look.why[0], /글: 담요 \/ 사진: 조끼/);
  assert.match(look.ask, /담요 전체가 보이게/);
  const fix = K.judge(seen({ pattern: 2 }), '회색 니트', same);
  assert.equal(fix.level, 'fix');
  assert.match(fix.why[0], /실제: 짙은 회색 골지/);
  assert.ok(fix.ask.length <= 200);
});
test('AI 가 놓쳐도 잰 색이 많이 다르면 알려 준다. 여러 색 무늬는 평균 색으로 견주지 않는다', () => {
  const bright = { fabric: [100, 90, 80], photo: [170, 160, 150] };
  assert.deepEqual(K.judge(seen(), '베이지 평직', bright).why, ['사진이 실제 원단보다 밝아요']);
  assert.equal(K.judge(seen(), '레드 체크 트윌', bright).level, 'ok');
  assert.equal(K.judge(seen({ color: 1 }), '베이지 평직', null).level, 'look'); // 못 재도 AI 가 본 것은 남는다
});
test('AI 가 못 본 칸은 괜찮다고 하지 않는다', () => {
  assert.equal(K.judge(null, '', null).level, 'unknown');
  const a = K.advise([{ slot: 'diy', level: 'unknown' }, { slot: 'baby', level: 'fix' }], (x: string) => x);
  assert.match(a.text, /아직 살펴보지 못했어요: diy/);
  assert.deepEqual(a.fix, ['baby']);
  assert.match(K.advise([{ slot: 'diy', level: 'unknown' }], (x: string) => x).title, /아직/);
});
test('AI 답에 값이 빠지면 버린다', () => {
  assert.equal(clean({ color: 1 }), null);
  assert.equal(clean(null), null);
  assert.equal(clean({ ...seen(), color: 9, box: [1, 2] }).color, 2);
  assert.equal(clean({ ...seen(), box: [1, 2] }).box, null);
});
test('손님 화면에 보이는 사진만 본다', () => {
  assert.deepEqual(shownPhotos({ slot: 'season', image: 'm', photos: { b: 'b', c: 'c' } }), ['b', 'c']);
  assert.deepEqual(shownPhotos({ slot: 'holiday', image: 'm', photos: { a: 'a' } }), ['m']);
  assert.deepEqual(shownPhotos({ slot: 'diy', image: 'm' }), ['m']);
});
test('한 번 본 배너는 다시 묻지 않고, AI 가 막힌 칸은 저장하지 않는다', async () => {
  const kv = new Map<string, string>();
  let asked = 0, blocked = true;
  const fetch = async (url: string) => {
    if (!String(url).includes('googleapis')) return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/jpeg' } });
    asked++;
    return blocked ? new Response('{}', { status: 429 }) : new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(seen({ color: 1 })) }] } }] }));
  };
  const redis = async (cs: string[][]) => cs.map(([c, k, v]) => (c === 'GET' ? kv.get(k) ?? null : (kv.set(k, v), 'OK')));
  const look = makeAdvisor({ env: { GEMINI_API_KEY: 'x' }, fetch, redis, site: 'https://s', preview: 'https://p' });
  const current = { banners: [{ slot: 'diy', title: '쿠션', desc: [], image: 'm.jpg', photoFabric: { id: 'QL-1', name: '베이지' } }] };
  assert.equal((await look(current))[0].seen, null);
  assert.equal(kv.size, 0);
  blocked = false; asked = 0;
  assert.equal((await look(current))[0].seen.color, 1);
  assert.equal((await look(current))[0].seen.color, 1);
  assert.equal(asked, 1);
  await assert.rejects(() => makeAdvisor({ env: {}, fetch, site: '', preview: '' })(current));
});
