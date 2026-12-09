// VOC 합치기 · 표본 뽑기 · 일치율 계산 (네트워크 없음, 외부 패키지 없음)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const VOC_DIR = path.resolve(ROOT, '..', 'voc');
export const DATA_DIR = path.join(ROOT, 'data');
export const LABEL_DIR = path.join(ROOT, 'labels');
export const readJson = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));

// ---------- CSV ----------
const cell = (v) => {
  const s = v == null ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export function toCsv(rows, cols) {
  return [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n') + '\n';
}
export function parseCsv(text) {
  text = text.replace(/^﻿/, '');
  const rows = [];
  let row = [], c = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { c += '"'; i++; }
      else if (ch === '"') q = false;
      else c += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(c); c = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(c); rows.push(row); row = []; c = '';
    } else c += ch;
  }
  if (c !== '' || row.length) { row.push(c); rows.push(row); }
  const [head, ...body] = rows.filter((r) => r.length > 1 || r[0] !== '');
  if (!head) return [];
  const h = head.map((x) => x.trim());
  return body.map((r) => Object.fromEntries(h.map((k, i) => [k, r[i] ?? ''])));
}
export const readCsv = (file) => (fs.existsSync(file) ? parseCsv(fs.readFileSync(file, 'utf8')) : []);

// ---------- 합치기 ----------
// 원문으로 이어 붙일 열 (있는 것만, 이 순서로). 열 이름이 다른 파일이 오면 여기에 추가한다.
export const TEXT_COLUMNS = [
  'title', 'content', '제목', '글 제목', '요약', '3줄요약', '본문발췌', '의견 요약',
  '좋았던 점', '아쉬운 점', '긍정적 시각', '우려·문제점',
];
const DATE_COLUMNS = ['date_kst', '작성일', '날짜'];
const RATING_COLUMNS = ['rating', '별점'];
// 개인을 알아볼 수 있는 열(작성자 ID, 블로그명, URL)은 합친 파일에 넣지 않는다.

export const MERGED_COLUMNS = ['voc_id', '출처종류', '원본파일', '원본행', '날짜', '별점', '원문'];

/** 파일 이름으로 출처 종류를 정한다. */
export function sourceType(file) {
  file = path.basename(file);
  if (file.startsWith('원단앱리뷰')) return '앱리뷰';
  if (file.includes('티스토리')) return '티스토리';
  if (file.includes('블로그')) return '네이버블로그';
  return '기타';
}

const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const isEmpty = (v) => !norm(v) || norm(v) === '-';

export function rowText(r) {
  const parts = [];
  for (const k of TEXT_COLUMNS) {
    if (!(k in r) || isEmpty(r[k])) continue;
    parts.push(['title', 'content', '제목', '글 제목', '요약', '3줄요약', '본문발췌'].includes(k) ? norm(r[k]) : `[${k}] ${norm(r[k])}`);
  }
  return parts.join(' / ');
}

export const vocId = (text) => 'V' + crypto.createHash('sha1').update(norm(text)).digest('hex').slice(0, 8);

/** dir 아래(하위 폴더 포함)의 CSV 경로를 dir 기준 상대 경로로. */
function listCsv(dir, sub = '') {
  const out = [];
  for (const e of fs.readdirSync(path.join(dir, sub), { withFileTypes: true })) {
    const rel = sub ? `${sub}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...listCsv(dir, rel));
    else if (e.name.toLowerCase().endsWith('.csv')) out.push(rel);
  }
  return out;
}

/** voc/ 의 CSV(하위 폴더 포함)를 모두 읽어 하나로 합친다. 날짜와 원문이 같은 행은 한 번만 남긴다 (앱별 파일 = 통합 파일 중복). */
export function mergeVoc(dir = VOC_DIR) {
  // 앱 리뷰 통합 파일이 앱별 파일보다 먼저 읽히도록 파일 이름 기준으로 정렬한다.
  const files = listCsv(dir).sort((a, b) => path.basename(a).localeCompare(path.basename(b)) || a.localeCompare(b));
  const seen = new Set();
  const out = [];
  const report = [];
  for (const f of files) {
    const rows = readCsv(path.join(dir, f));
    let kept = 0, dup = 0, empty = 0;
    const cols = Object.keys(rows[0] ?? {});
    if (rows.length && !TEXT_COLUMNS.some((c) => cols.includes(c))) {
      throw new Error(`${f}: 원문 열을 못 찾음. scripts/core.mjs 의 TEXT_COLUMNS 에 열 이름을 추가하세요.\n열: ${cols.join(' | ')}`);
    }
    rows.forEach((r, i) => {
      const text = rowText(r);
      if (!text) { empty++; return; }
      const fullDate = norm(DATE_COLUMNS.map((c) => r[c]).find((v) => !isEmpty(v)) ?? '');
      // 날짜(앱 리뷰는 초 단위)까지 넣어야 서로 다른 사람의 같은 문장("좋아요")이 합쳐지지 않는다.
      const id = vocId(`${fullDate}|${text}`);
      if (seen.has(id)) { dup++; return; }
      seen.add(id);
      kept++;
      out.push({
        voc_id: id,
        출처종류: sourceType(f),
        원본파일: f,
        원본행: i + 1,
        날짜: fullDate.slice(0, 10),
        별점: norm(RATING_COLUMNS.map((c) => r[c]).find((v) => !isEmpty(v)) ?? ''),
        원문: text,
      });
    });
    report.push({ 파일: f, 행: rows.length, 남김: kept, 중복: dup, 빈칸: empty });
  }
  return { rows: out, report };
}

// ---------- 표본 ----------
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 원본 파일마다 고르게(층화) n건을 뽑는다. 같은 입력과 seed면 항상 같은 결과. */
export function stratifiedSample(rows, n, seed, minLen = 0, groupKey = '원본파일') {
  const rand = rng(seed);
  const groups = new Map();
  for (const r of rows) {
    if (r.원문.length < minLen) continue;
    const g = r[groupKey];
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(r);
  }
  const keys = [...groups.keys()].sort();
  for (const k of keys) {
    const g = groups.get(k).sort((a, b) => a.voc_id.localeCompare(b.voc_id));
    for (let i = g.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [g[i], g[j]] = [g[j], g[i]];
    }
  }
  const picked = [];
  for (let round = 0; picked.length < n; round++) {
    let added = false;
    for (const k of keys) {
      const g = groups.get(k);
      if (round < g.length && picked.length < n) { picked.push(g[round]); added = true; }
    }
    if (!added) break;
  }
  return picked;
}

// ---------- 판정 파일 ----------
export const AXES = ['관련성', '단계', '유형', '강도', '원인', '품목'];
export const LABEL_COLUMNS = ['voc_id', '라운드', ...AXES, '검토', '메모', '저장시각'];

export const validName = (s) => typeof s === 'string' && /^[\p{L}\p{N}_-]{1,20}$/u.test(s) && s !== 'AI';

export const labelFile = (name) => path.join(LABEL_DIR, `${name}.csv`);

export function readLabels(name) {
  return readCsv(labelFile(name));
}

export function writeLabels(name, rows) {
  fs.mkdirSync(LABEL_DIR, { recursive: true });
  const sorted = [...rows].sort((a, b) => a.라운드.localeCompare(b.라운드) || a.voc_id.localeCompare(b.voc_id));
  fs.writeFileSync(labelFile(name), toCsv(sorted, LABEL_COLUMNS));
}

/** labels/ 의 모든 사람 판정. { 이름: [행...] } */
export function allLabels() {
  if (!fs.existsSync(LABEL_DIR)) return {};
  const out = {};
  for (const f of fs.readdirSync(LABEL_DIR).filter((f) => f.endsWith('.csv'))) {
    out[f.replace(/\.csv$/, '')] = readCsv(path.join(LABEL_DIR, f));
  }
  return out;
}

// 제외 판정(1차: 제외-…, 2차부터: X)이면 나머지 축은 비교하지 않는다.
export const isExcluded = (r) => { const v = String(r?.관련성 ?? ''); return v.startsWith('제외') || v === 'X'; };
// 관련성 O인데 원인을 비운 판정(목록에 맞는 원인 없음)은 '(없음)'이라는 값으로 비교한다.
// 기준표에서 합친 값(예: 단계 '계속 이용' → '단계불명')은 예전 판정도 새 값으로 읽는다.
let MERGED;
const merged = () => (MERGED ??= (() => { try { return readJson('기준값.json').합친_값 ?? {}; } catch { return {}; } })());
const val = (r, axis) => {
  if (!r || (axis !== '관련성' && isExcluded(r))) return null;
  let v = norm(r[axis] ?? '');
  v = merged()[axis]?.[v] ?? v;
  return !v && axis === '원인' && r.관련성 ? '(없음)' : v;
};

/**
 * 한 라운드의 일치율.
 * people: { 이름: 행[] } (사람), ai: 행[] (없으면 빈 배열)
 * 반환: 축별 사람끼리 일치율, 축별 AI-사람 일치율, 건별 판정 표
 */
export function agreement(people, ai, round, itemIds) {
  const names = Object.keys(people).sort();
  const pick = (rows) => new Map(rows.filter((r) => r.라운드 === round).map((r) => [r.voc_id, r]));
  const byPerson = Object.fromEntries(names.map((n) => [n, pick(people[n])]));
  const aiMap = pick(ai);
  const axes = {};
  for (const axis of AXES) {
    let hp = 0, hm = 0, ap = 0, am = 0;
    for (const id of itemIds) {
      const vals = names.map((n) => val(byPerson[n].get(id), axis)).filter((v) => v);
      for (let i = 0; i < vals.length; i++) for (let j = i + 1; j < vals.length; j++) { hp++; if (vals[i] === vals[j]) hm++; }
      const a = val(aiMap.get(id), axis);
      if (a) for (const v of vals) { ap++; if (v === a) am++; }
    }
    axes[axis] = {
      사람끼리: hp ? Math.round((hm / hp) * 100) : null, 사람끼리_비교수: hp,
      AI_사람: ap ? Math.round((am / ap) * 100) : null, AI_사람_비교수: ap,
    };
  }
  const items = itemIds.map((id) => {
    const judges = Object.fromEntries(names.map((n) => [n, byPerson[n].get(id) ?? null]));
    const diff = AXES.filter((axis) => new Set([...names.map((n) => val(judges[n], axis)), val(aiMap.get(id), axis)].filter((v) => v)).size > 1);
    return { voc_id: id, 사람: judges, AI: aiMap.get(id) ?? null, 갈린축: diff };
  });
  const done = Object.fromEntries(names.map((n) => [n, itemIds.filter((id) => byPerson[n].has(id)).length]));
  const avg = (k) => { const xs = AXES.map((a) => axes[a][k]).filter((v) => v != null); return xs.length ? Math.round(xs.reduce((x, y) => x + y, 0) / xs.length) : null; };
  return { 검수자: names, 완료: done, AI있음: aiMap.size > 0, 축: axes, 평균: { 사람끼리: avg('사람끼리'), AI_사람: avg('AI_사람') }, 건별: items };
}

/**
 * 홍보·광고 신호: 원문에서 기준값.json 의 홍보광고_신호 표현을 찾는다.
 * 반환: { 광고: [찾은 표현], 홍보: [찾은 표현] }. 판정이 아니라 검수자에게 보여 주는 단서다.
 */
export function promoSignals(text, rules) {
  const out = { 광고: [], 홍보: [] };
  for (const kind of ['광고', '홍보']) for (const p of rules?.[kind] ?? []) {
    const m = String(text ?? '').match(new RegExp(p));
    if (m && !out[kind].includes(m[0])) out[kind].push(m[0]);
  }
  return out;
}
