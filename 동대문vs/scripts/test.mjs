// 네트워크 없는 검사. 실행: 동대문vs 폴더에서 `npm test`
import assert from 'node:assert/strict';
import { maskUrl, toCsv, parseCsv } from './lib.mjs';
import { parseStorePage, cleanStore, textileGroup, areaOf, compareAreas, mapHeader, rowFromFile } from './stores.mjs';
import { readCsvFile } from './csvstream.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let n = 0;
const t = (name, fn) => { fn(); n++; console.log(`ok - ${name}`); };
const tt = async (name, fn) => { await fn(); n++; console.log(`ok - ${name}`); };

t('maskUrl 은 서비스키를 가린다', () => {
  assert.equal(maskUrl('https://x/y?serviceKey=SECRET&pageNo=1'), 'https://x/y?serviceKey=***&pageNo=1');
  assert.equal(maskUrl('https://x/y?a=1&ServiceKey=S%2B'), 'https://x/y?a=1&ServiceKey=***');
});

t('CSV 왕복', () => {
  const rows = [{ a: '1', b: 'x,"y"' }, { a: '2', b: '줄\n바꿈' }];
  assert.deepEqual(parseCsv(toCsv(rows)), rows);
});

const sample = {
  header: { resultCode: '00', resultMsg: 'NORMAL SERVICE', stdrYm: '202609' },
  body: {
    totalCount: 3, numOfRows: 1000, pageNo: 1,
    items: [
      { bizesId: '1', bizesNm: '가게', indsMclsNm: '섬유·의복·신발 소매', indsSclsCd: 'G20906', indsSclsNm: '침구류/커튼 소매업',
        signguCd: '27110', adongNm: '대신동' },
      { bizesId: '2', indsSclsCd: 'G20909', indsSclsNm: '실/섬유제품 소매업', signguCd: '11110', adongNm: '종로5·6가동' },
      { bizesId: '3', indsSclsCd: 'I20101', indsSclsNm: '한식 일반 음식점업', signguCd: '11110', adongNm: '종로5·6가동' },
    ],
  },
};

t('응답 파싱 (body.items 모양)', () => {
  const p = parseStorePage(sample);
  assert.equal(p.items.length, 3);
  assert.equal(p.totalCount, 3);
  assert.equal(p.stdrYm, '202609');
});

t('응답 파싱 (response.body.items.item 모양)', () => {
  const p = parseStorePage({ response: { header: { resultCode: '00' }, body: { totalCount: 1, items: { item: { bizesId: '9' } } } } });
  assert.deepEqual(p.items, [{ bizesId: '9' }]);
});

t('API 오류 코드는 예외', () => {
  assert.throws(() => parseStorePage({ header: { resultCode: '30', resultMsg: 'SERVICE KEY IS NOT REGISTERED' } }), /30/);
});

t('정제 행에는 상호명이 없다', () => {
  const r = cleanStore(sample.body.items[0], '202609');
  assert.equal('bizesNm' in r, false);
  assert.equal(r.stdrYm, '202609');
});

t('섬유 그룹·지역 분류와 비교표', () => {
  const rows = sample.body.items.map((i) => cleanStore(i));
  assert.equal(textileGroup(rows[0]), '커튼·침구');
  assert.equal(textileGroup(rows[1]), '원단·직물');
  assert.equal(textileGroup(rows[2]), null);
  // 코드가 있으면 코드로만 분류: 중분류가 "섬유·의복·신발 소매"인 의류 점포가 원단으로 잡히면 안 된다.
  assert.equal(textileGroup({ indsSclsCd: 'G20902', indsSclsNm: '여성 의류 소매업', indsMclsNm: '섬유·의복·신발 소매' }), '의류(참고)');
  assert.equal(textileGroup({ indsSclsCd: 'G20909', indsSclsNm: '실/섬유제품 소매업' }), '원단·직물');
  assert.equal(textileGroup({ indsSclsCd: 'M11204', indsSclsNm: '패션/섬유/기타 전문 디자인업' }), null);
  // 파일의 "종로5.6가동" 표기도 같은 동으로 본다.
  assert.equal(areaOf({ signguCd: '11110', adongNm: '종로5.6가동' }), '동대문');
  assert.equal(areaOf({ signguCd: '11140', adongNm: '대신동' }), null);
  assert.equal(areaOf({ signguCd: '11110', adongNm: '종로1.2.3.4가동' }), '광장시장 일대');
  assert.equal(areaOf(rows[0]), '서문시장');
  const cmp = compareAreas(rows);
  const ddm = cmp.find((c) => c.area === '동대문');
  assert.equal(ddm.total_stores, 2);
  assert.equal(ddm.textile_stores, 1);
  assert.equal(ddm.textile_share_pct, 50);
});

// ---- 파일데이터 CSV 읽기 ----
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ddmvs-'));
const readAll = async (file) => {
  const out = [];
  const info = await readCsvFile(file, (cells, header) => out.push({ cells, header }));
  return { info, out };
};

await tt('CP949 쉼표 CSV (따옴표 안 쉼표)', async () => {
  // "시도코드,시군구코드,행정동명,상권업종소분류명\n11,11110,종로5·6가동,"원단, 소매"\n" 를 CP949로 만든 바이트
  const hex = 'bdc3b5b5c4dab5e52cbdc3b1bab1b8c4dab5e52cc7e0c1a4b5bfb8ed2cbbf3b1c7bef7c1bebcd2bad0b7f9b8ed0a31312c31313131302cc1beb7ce35a1a436b0a1b5bf2c22bff8b4dc2c20bcd2b8c5220a';
  const f = path.join(tmp, 'cp949.csv');
  fs.writeFileSync(f, Buffer.from(hex, 'hex'));
  const { info, out } = await readAll(f);
  assert.equal(info.encoding, 'euc-kr');
  assert.equal(info.delimiter, ',');
  assert.equal(out.length, 1);
  const r = rowFromFile(out[0].cells, mapHeader(out[0].header));
  assert.equal(r.signguCd, '11110');
  assert.equal(r.adongNm, '종로5·6가동');
  assert.equal(r.indsSclsNm, '원단, 소매');
});

await tt('UTF-8 BOM, 파이프 구분자, CRLF', async () => {
  const f = path.join(tmp, 'pipe.csv');
  fs.writeFileSync(f, '﻿상가업소번호|상호명|시군구코드|행정동명|상권업종소분류명\r\n1|가게|27110|대신동|커튼 소매업\r\n');
  const { info, out } = await readAll(f);
  assert.equal(info.encoding, 'utf-8');
  assert.equal(info.delimiter, '|');
  const r = rowFromFile(out[0].cells, mapHeader(out[0].header));
  assert.equal(r.bizesId, '1');
  assert.equal('bizesNm' in r, false);
  assert.equal(r.indsSclsNm, '커튼 소매업');
});

await tt('필수 열이 없으면 헤더를 보여주며 실패', async () => {
  assert.throws(() => mapHeader(['a', 'b']), /필요한 열을 못 찾음.*\n파일 헤더: a \| b/);
});

await tt('청크 경계에서 한글이 잘려도 깨지지 않음', async () => {
  const f = path.join(tmp, 'big.csv');
  const line = '1,11140,광희동,원단 소매업\n';
  fs.writeFileSync(f, '상가업소번호,시군구코드,행정동명,상권업종소분류명\n' + line.repeat(80000));
  const { out } = await readAll(f);
  assert.equal(out.length, 80000);
  assert.ok(out.every((o) => o.cells[2] === '광희동' && o.cells[3] === '원단 소매업'));
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${n}개 통과`);
