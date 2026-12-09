// 로컬 검수 대시보드. 실행: voc분석 폴더에서 `npm run review -- 내이름`
// 내 판정은 labels/내이름.csv 에만 저장된다. 다른 사람 파일은 건드리지 않는다.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {
  ROOT, DATA_DIR, readJson, readCsv, readLabels, writeLabels, allLabels, agreement, validName, AXES, isExcluded, promoSignals,
} from './core.mjs';

const args = process.argv.slice(2);
const name = args.find((a) => !a.startsWith('--'));
if (!validName(name)) {
  console.log('이름을 붙여 실행하세요. 예: npm run review -- 서영\n(한글·영문·숫자·_- 20자 이내, "AI" 는 쓸 수 없음)');
  process.exit(1);
}
const cfg = readJson('설정.json');
const port = Number(args.find((a) => a.startsWith('--port='))?.split('=')[1] ?? cfg.포트);
const ROUND = cfg.현재_라운드 ?? '1차';
const SAMPLE = path.join(DATA_DIR, `${ROUND}_표본.csv`);
if (!fs.existsSync(SAMPLE)) {
  console.log(`data/${ROUND}_표본.csv 가 없습니다. git pull 했는지 확인하세요.`);
  process.exit(1);
}

const items = () => readCsv(SAMPLE);
const aiRows = () => readCsv(path.join(DATA_DIR, `ai_${ROUND}.csv`));
const myDone = () => {
  const ids = new Set(items().map((r) => r.voc_id));
  return readLabels(name).filter((r) => r.라운드 === ROUND && ids.has(r.voc_id)).length;
};

function send(res, code, body, type = 'application/json; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let s = '';
    req.on('data', (c) => { s += c; if (s.length > 1e6) reject(new Error('too big')); });
    req.on('end', () => { try { resolve(JSON.parse(s || '{}')); } catch (e) { reject(e); } });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (req.method === 'GET' && url.pathname === '/') {
      return send(res, 200, fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8'), 'text/html; charset=utf-8');
    }
    if (req.method === 'GET' && url.pathname === '/api/init') {
      const opts = readJson('기준값.json');
      const mine = Object.fromEntries(readLabels(name).filter((r) => r.라운드 === ROUND).map((r) => [r.voc_id, r]));
      const rules = opts.홍보광고_신호;
      return send(res, 200, { name, round: ROUND, items: items().map((it) => ({ ...it, 신호: promoSignals(it.원문, rules) })), mine, options: opts.축, 기준표_버전: opts.기준표_버전, 원인_직접입력: !!opts.원인_직접입력, 칭찬_자동: opts.칭찬_자동 ?? { 강도: '-' } });
    }
    if (req.method === 'GET' && url.pathname === '/api/codebook') {
      const f = path.resolve(ROOT, readJson('기준값.json').기준표);
      return send(res, 200, fs.readFileSync(f, 'utf8'), 'text/plain; charset=utf-8');
    }
    if (req.method === 'POST' && url.pathname === '/api/label') {
      const b = await readBody(req);
      const ids = new Set(items().map((r) => r.voc_id));
      if (!ids.has(b.voc_id)) return send(res, 400, { error: '표본에 없는 voc_id' });
      const row = { voc_id: b.voc_id, 라운드: ROUND, 검토: b.검토 ? 'Y' : '', 메모: String(b.메모 ?? '').slice(0, 500), 저장시각: new Date().toISOString() };
      const opts = readJson('기준값.json');
      for (const a of AXES) row[a] = String(b[a] ?? '').slice(0, 50);
      if (!row.관련성) return send(res, 400, { error: '관련성은 꼭 골라야 합니다' });
      if (isExcluded(row)) for (const a of AXES.slice(1)) row[a] = '';
      else {
        // 칭찬은 기준값.json 의 칭찬_자동 값(강도·단계·원인)으로 고정한다.
        if (row.유형 === '칭찬') Object.assign(row, opts.칭찬_자동 ?? { 강도: '-' });
        // 원인은 목록에 맞는 게 없으면 비울 수 있다. 대신 검토를 체크하고 메모를 남긴다.
        const miss = AXES.filter((a) => !row[a] && !(a === '원인' && row.검토 === 'Y' && row.메모.trim()));
        if (miss.length) {
          const hint = miss.includes('원인') ? ' (원인이 목록에 없으면 검토 체크 + 메모)' : '';
          return send(res, 400, { error: `빈 칸: ${miss.join(', ')}${hint}` });
        }
        const bad = AXES.filter((a) => row[a] && !opts.축[a].includes(row[a]) && !(a === '원인' && opts.원인_직접입력));
        if (bad.length) return send(res, 400, { error: `목록에 없는 값: ${bad.map((a) => `${a}=${row[a]}`).join(', ')}` });
      }
      const rows = readLabels(name).filter((r) => !(r.라운드 === ROUND && r.voc_id === b.voc_id));
      rows.push(row);
      writeLabels(name, rows);
      return send(res, 200, { ok: true, done: myDone(), total: ids.size });
    }
    if (req.method === 'GET' && url.pathname === '/api/result') {
      const total = items().length;
      if (myDone() < total) return send(res, 403, { error: `내 판정 ${myDone()}/${total}. 20건을 모두 마친 뒤에 결과를 볼 수 있습니다.` });
      const ids = items().map((r) => r.voc_id);
      return send(res, 200, { ...agreement(allLabels(), aiRows(), ROUND, ids), 완료_기준: cfg.완료_기준_평균 ?? 85, AI_완료_기준: cfg.AI_완료_기준_평균 ?? 85 });
    }
    send(res, 404, { error: 'not found' });
  } catch (e) {
    send(res, 500, { error: String(e.message ?? e) });
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`${ROUND} 검수 · 검수자: ${name}  →  http://localhost:${port}`);
  console.log(`저장 위치: labels/${name}.csv  (끄려면 Ctrl+C)`);
});
