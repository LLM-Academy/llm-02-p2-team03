// 공통 도구: .env 읽기, 키 가리기, API 호출, raw/clean 저장. 외부 패키지 없음.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PROJECT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = path.join(PROJECT_DIR, 'data');

/** 동대문vs/.env 를 읽어 process.env 에 넣는다 (이미 있는 값은 덮지 않음). */
export function loadEnv(file = path.join(PROJECT_DIR, '.env')) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    const val = m[2].replace(/^["']|["']$/g, '');
    if (process.env[m[1]] === undefined) process.env[m[1]] = val;
  }
}

/** URL 안의 서비스키를 가린다. 로그와 메타데이터에는 항상 이걸 거친 URL만 남긴다. */
export function maskUrl(url) {
  return String(url).replace(/([?&](?:serviceKey|ServiceKey|servicekey|crtfc_key|apiKey)=)[^&]*/g, '$1***');
}

/** 오늘 날짜 YYYYMMDD (로컬 시간). */
export function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}

/** GET 후 JSON 파싱. 실패하면 잠깐 쉬고 재시도한다. 에러 메시지에도 키가 찍히지 않게 한다. */
export async function fetchJson(url, { retries = 3, waitMs = 1000 } = {}) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fetch(url);
      const text = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
      try {
        return JSON.parse(text);
      } catch {
        // 키 오류 등은 JSON이 아니라 XML로 오는 경우가 있다.
        throw new Error(`JSON 아님: ${text.slice(0, 300)}`);
      }
    } catch (err) {
      lastErr = err;
      if (i < retries) await new Promise((r) => setTimeout(r, waitMs * (i + 1)));
    }
  }
  throw new Error(`${maskUrl(url)} 호출 실패: ${maskUrl(lastErr?.message ?? lastErr)}`);
}

export function saveRaw(name, obj) {
  const file = path.join(DATA_DIR, 'raw', name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj, null, 2));
  return file;
}

function csvCell(v) {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows, columns) {
  const cols = columns ?? Object.keys(rows[0] ?? {});
  return [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\n') + '\n';
}

/** 아주 단순한 CSV 파서 (따옴표 지원). 우리가 toCsv로 쓴 파일을 다시 읽는 용도. */
export function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows.filter((r) => r.length > 1 || r[0] !== '');
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

/**
 * 정제 CSV와 같은 이름의 .meta.json 을 함께 저장한다.
 * meta 필수: source_url(키 가린 것), table_id, license, is_preliminary
 */
export function saveClean(name, rows, meta, columns) {
  for (const k of ['source_url', 'table_id', 'license', 'is_preliminary']) {
    if (!(k in meta)) throw new Error(`meta.${k} 가 없습니다`);
  }
  const file = path.join(DATA_DIR, 'clean', name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, toCsv(rows, columns));
  const fullMeta = {
    ...meta,
    source_url: maskUrl(meta.source_url),
    collected_at: meta.collected_at ?? new Date().toISOString(),
    row_count: rows.length,
  };
  fs.writeFileSync(file.replace(/\.csv$/, '.meta.json'), JSON.stringify(fullMeta, null, 2) + '\n');
  return file;
}
