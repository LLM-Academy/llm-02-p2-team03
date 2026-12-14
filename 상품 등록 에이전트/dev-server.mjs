// 상품 등록 에이전트 로컬 미리보기: 웹사이트 폴더 전체 + /api/analyze (Gemini) + /api/transcribe (Deepgram 음성 인식)
// 실행: 저장소 폴더에서  node "상품 등록 에이전트/dev-server.mjs"   →  http://localhost:4191/seller/
// 키: 이 폴더의 .env.local 에 GEMINI_API_KEY=..., DEEPGRAM_API_KEY=... (커밋 안 됨). 버셀에서는 프로젝트 환경변수에 같은 이름으로.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const SITE = path.join(REPO, '웹사이트');
const envFile = path.join(HERE, '.env.local');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
const load = f => import(new URL('file:///' + path.join(REPO, 'api', f).replace(/\\/g, '/')).href).then(m => m.default);
const API = { '/api/analyze': await load('analyze.mjs'), '/api/transcribe': await load('transcribe.mjs') };
const PORT = Number(process.argv[2] || 4191);
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.mov': 'video/quicktime' };

http.createServer(async (req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const fn = API[url];
  if (fn) {
    res.status = c => { res.statusCode = c; return res; };
    res.json = o => { res.setHeader('content-type', 'application/json; charset=utf-8'); res.end(JSON.stringify(o)); };
    let raw = '';
    for await (const c of req) { raw += c; if (raw.length > 8_000_000) { res.status(413).json({ error: 'too_big' }); return; } }
    try { req.body = raw ? JSON.parse(raw) : {}; } catch { req.body = {}; }
    try { await fn(req, res); } catch (e) { res.status(500).json({ error: 'server', message: e.message }); }
    return;
  }
  let rel = url.replace(/^\/+/, '');
  if (rel === '' || rel.endsWith('/')) rel += 'index.html';
  const file = path.resolve(SITE, rel);
  if (!file.startsWith(SITE) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    const idx = path.join(file, 'index.html');
    if (file.startsWith(SITE) && fs.existsSync(idx)) { res.writeHead(301, { location: url + '/' }); res.end(); return; }
    res.writeHead(404); res.end('not found'); return;
  }
  res.setHeader('content-type', TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
}).listen(PORT, '127.0.0.1', () => console.log(`http://localhost:${PORT}/seller/  (Gemini 키: ${process.env.GEMINI_API_KEY ? '있음' : '없음'}, Deepgram 키: ${process.env.DEEPGRAM_API_KEY ? '있음' : '없음'})`));
