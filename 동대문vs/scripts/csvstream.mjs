// 큰 CSV 파일을 한 줄씩 읽는다 (인코딩 자동 감지, 구분자 자동 감지). 외부 패키지 없음.
import fs from 'node:fs';

/** 앞부분 바이트로 인코딩을 고른다: UTF-8로 깨지지 않으면 utf-8, 아니면 euc-kr(CP949). */
export function detectEncoding(buf) {
  // stream:true 면 끝에서 잘린 다중바이트 문자는 오류로 보지 않는다.
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buf, { stream: true });
    return 'utf-8';
  } catch {
    return 'euc-kr';
  }
}

/** 헤더 줄에서 가장 많이 나오는 구분자. */
export function detectDelimiter(headerLine) {
  const cands = [',', '|', '\t', ';'];
  return cands.map((d) => [d, headerLine.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
}

/** 조각난 텍스트를 받아 완성된 행(문자열 배열)을 돌려주는 상태 기계. 따옴표 안 줄바꿈 지원. */
export function createRowParser(delim) {
  let row = [], cell = '', q = false, pendingQuote = false;
  return {
    push(text, onRow) {
      for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (pendingQuote) {
          pendingQuote = false;
          if (ch === '"') { cell += '"'; continue; }
          q = false;
        }
        if (q) {
          if (ch === '"') pendingQuote = true;
          else cell += ch;
        } else if (ch === '"' && cell === '') q = true;
        else if (ch === delim) { row.push(cell); cell = ''; }
        else if (ch === '\n') { row.push(cell.replace(/\r$/, '')); onRow(row); row = []; cell = ''; }
        else cell += ch;
      }
    },
    end(onRow) {
      if (pendingQuote) { pendingQuote = false; q = false; }
      if (cell !== '' || row.length) { row.push(cell.replace(/\r$/, '')); onRow(row); }
      row = []; cell = '';
    },
  };
}

/**
 * 파일을 스트리밍으로 읽어 행마다 onRow(row: string[], header: string[]) 를 부른다.
 * 반환: { encoding, delimiter, header, rows }
 */
export async function readCsvFile(file, onRow) {
  const fd = fs.openSync(file, 'r');
  const probe = Buffer.alloc(64 * 1024);
  const n = fs.readSync(fd, probe, 0, probe.length, 0);
  fs.closeSync(fd);
  const encoding = detectEncoding(probe.subarray(0, n));
  const decoder = new TextDecoder(encoding);

  let header = null, delimiter = null, parser = null, count = 0, lead = '';
  const handle = (row) => {
    if (!header) { header = row.map((h) => h.replace(/^﻿/, '').trim()); return; }
    if (row.length === 1 && row[0] === '') return;
    count++;
    onRow(row, header);
  };

  for await (const chunk of fs.createReadStream(file, { highWaterMark: 1 << 20 })) {
    let text = decoder.decode(chunk, { stream: true });
    if (!parser) {
      lead += text;
      const nl = lead.indexOf('\n');
      if (nl === -1) continue;
      delimiter = detectDelimiter(lead.slice(0, nl));
      parser = createRowParser(delimiter);
      text = lead;
    }
    parser.push(text, handle);
  }
  if (!parser) { delimiter = detectDelimiter(lead); parser = createRowParser(delimiter); parser.push(lead, handle); }
  parser.push(decoder.decode(), handle);
  parser.end(handle);
  return { encoding, delimiter, header, rows: count };
}
