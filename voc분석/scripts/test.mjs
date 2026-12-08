// 네트워크 없는 검사. 실행: `npm test`
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseCsv, toCsv, rowText, vocId, mergeVoc, stratifiedSample, agreement, validName, sourceType } from './core.mjs';

let n = 0;
const t = (name, fn) => { fn(); n++; console.log(`ok - ${name}`); };

t('CSV 왕복과 BOM', () => {
  const rows = [{ a: '1', b: 'x,"y"\n줄' }];
  assert.deepEqual(parseCsv('﻿' + toCsv(rows, ['a', 'b'])), rows);
});

t('원문 합치기: 빈 값과 "-" 는 건너뜀', () => {
  assert.equal(rowText({ '글 제목': '제목', '의견 요약': '요약', '긍정적 시각': '-' }), '제목 / [의견 요약] 요약');
  assert.equal(rowText({ title: '', content: '좋아요' }), '좋아요');
});

t('출처 종류', () => {
  assert.equal(sourceType('원단앱리뷰_키위_리뷰.csv'), '앱리뷰');
  assert.equal(sourceType('서문시장_원단_티스토리_의견.csv'), '티스토리');
  assert.equal(sourceType('네이버 블로그 원단 3년치.csv'), '네이버블로그');
});

t('합치기: 날짜+원문이 같으면 한 번, 날짜가 다르면 따로, 작성자 열은 없음', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voc-'));
  const h = 'review_no,reviewer_id,date_kst,rating,content\n';
  fs.writeFileSync(path.join(dir, '원단앱리뷰_00_전체.csv'), h + '1,U1,2026-01-01 10:00:00,5,좋아요\n2,U2,2026-01-02 10:00:00,5,좋아요\n');
  fs.writeFileSync(path.join(dir, '원단앱리뷰_키위.csv'), h + '1,U1,2026-01-01 10:00:00,5,좋아요\n');
  const { rows, report } = mergeVoc(dir);
  assert.equal(rows.length, 2);
  assert.equal(report[1].중복, 1);
  assert.equal('reviewer_id' in rows[0], false);
  assert.equal(rows[0].날짜, '2026-01-01');
  fs.rmSync(dir, { recursive: true, force: true });
});

t('원문 열이 없는 파일은 열 목록을 보여주며 실패', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'voc-'));
  fs.writeFileSync(path.join(dir, 'x.csv'), 'a,b\n1,2\n');
  assert.throws(() => mergeVoc(dir), /원문 열을 못 찾음[\s\S]*a \| b/);
  fs.rmSync(dir, { recursive: true, force: true });
});

t('표본: 같은 seed면 같은 결과, 파일마다 고르게', () => {
  const rows = [];
  for (const f of ['a', 'b']) for (let i = 0; i < 30; i++) rows.push({ voc_id: vocId(f + i), 원본파일: f, 원문: 'x'.repeat(30) });
  const s1 = stratifiedSample(rows, 10, 7, 20).map((r) => r.voc_id);
  assert.deepEqual(s1, stratifiedSample(rows, 10, 7, 20).map((r) => r.voc_id));
  assert.equal(stratifiedSample(rows, 10, 7, 20).filter((r) => r.원본파일 === 'a').length, 5);
  assert.equal(stratifiedSample(rows, 10, 7, 50).length, 0);
});

t('일치율: 사람끼리 · AI↔사람, 제외 판정은 다른 축에서 빠짐', () => {
  const L = (id, 관련성, 유형) => ({ voc_id: id, 라운드: '1차', 관련성, 단계: '', 유형, 강도: '', 원인: '', 품목: '' });
  const people = { A: [L('v1', '분석', '불만'), L('v2', '분석', '칭찬')], B: [L('v1', '분석', '요청'), L('v2', '제외-무관', '')] };
  const ai = [L('v1', '분석', '불만'), L('v2', '분석', '칭찬')];
  const r = agreement(people, ai, '1차', ['v1', 'v2']);
  assert.equal(r.축.관련성.사람끼리, 50);
  assert.equal(r.축.유형.사람끼리, 0);       // v1 불만 vs 요청 (v2 는 B가 제외라 비교 안 함)
  assert.equal(r.축.유형.사람끼리_비교수, 1);
  assert.equal(r.축.유형.AI_사람, 67);       // A v1 일치, B v1 불일치, A v2 일치 = 2/3
  assert.deepEqual(r.건별[0].갈린축, ['유형']);
  assert.deepEqual(r.완료, { A: 2, B: 2 });
});

t('이름 검사: 경로 문자와 AI 는 거부', () => {
  assert.ok(validName('서영'));
  assert.ok(validName('kim_01'));
  assert.equal(validName('../x'), false);
  assert.equal(validName('AI'), false);
  assert.equal(validName(''), false);
});

console.log(`\n${n}개 통과`);
