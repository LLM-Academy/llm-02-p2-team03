import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LISTING_CASES, checkListing } from '../eval/listing-cases.ts';
import { askText, loadAnalyze } from '../eval/listing-ask.ts';

const one = LISTING_CASES[0];
const good = { material: '면', yarn: '20수', widthCm: 150, pricePerMa: '15000', sellUnitMa: 1, blend: null, fireproof: null, wash: null };

test('상품 등록 채점: 맞는 답, 틀린 값, 지어낸 값', () => {
  assert.equal(checkListing(one, { v: good }), null);
  assert.match(checkListing(one, { v: { ...good, widthCm: 105 } })!, /widthCm: 150 → 105/);
  assert.match(checkListing(one, { v: { ...good, blend: '면 100%' } })!, /blend: 말하지 않았는데 "면 100%"/);
  assert.match(checkListing(one, { v: { ...good, fireproof: false } })!, /fireproof: 말하지 않았는데 false/);
  assert.ok(checkListing(one, {}));
});

test('상품 등록 문제: 채점하는 칸은 실제 지시문의 JSON에 있는 칸이다', () => {
  const a = loadAnalyze();
  for (const c of LISTING_CASES) {
    const p = c.mode === 'shop' ? a.buildShopPrompt(c.said) : a.buildPrompt(c.said, 0);
    assert.ok(p.includes(c.said));
    for (const k of [...Object.keys(c.want), ...c.blank]) assert.ok(p.includes(`"${k}":`), `${c.id}번 ${k}`);
  }
  assert.deepEqual({ ...(a.parseJSON('답: {"a":1} 끝') as object) }, { a: 1 });
});

test('상품 등록 묻기: Gemini에는 사이트와 같은 설정으로 보낸다', async () => {
  let sent: any;
  const text = await askText('gemini-a', '질문', { GEMINI_API_KEY: 'k' }, (async (_u: string, i: any) => { sent = JSON.parse(i.body); return Response.json({ candidates: [{ content: { parts: [{ text: '{}' }] } }] }); }) as any);
  assert.equal(text, '{}');
  assert.deepEqual(sent.generationConfig, { responseMimeType: 'application/json', temperature: 0.2 });
});
