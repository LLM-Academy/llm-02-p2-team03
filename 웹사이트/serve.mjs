// 미리보기 서버: 이 폴더를 http://localhost:4174 에서 보여 준다. 파일은 읽기만 한다.
// /api/ 아래(장바구니·주문·결제 확인·견적·상품 분석 서버 기능)는 벌셀에서만 돌기 때문에, 실제 사이트로 넘겨서 받아 온다.
//   2026-12-14: 미리보기 장바구니·마이페이지가 /api/shop/cart 404 로 '요청에 실패했어요'를 띄우던 것을 고침.
//   --api=<주소> 로 다른 배포(벌셀 미리보기 주소 등)를 쓰고, --api=off 면 넘기지 않는다(예전처럼 404).
//   방문자 세기(/api/hit)와 정해진 시각 작업(/api/cron)은 넘기지 않는다: 미리보기 방문이 실제 방문자 수에 섞이지 않게.
// 실행: 저장소 폴더에서 node 웹사이트/serve.mjs   (index.html 을 그냥 더블클릭해서 열어도 되지만, 그때는 배너 에이전트를 못 읽는다)
//
// /banner/ 아래는 배너 에이전트가 만든 묶음('자동 이미지 생성 에이전트/site')을 그대로 보여 준다.
//   → js/config.js 의 bannerSources 'banner/' 가 이것을 읽는다. Cloudflare Pages 에 올린 것과 같은 모양.
//   site 에 fabrics.json 이 없으면 '자동 이미지 생성 에이전트/data/fabrics.json' 을 대신 보여 준다(관련 원단 이름·색).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
// 에이전트 폴더: 지금 이름 '자동 이미지 생성 에이전트' (예전 이름 '배너에이전트'도 남아 있으면 그쪽, 2026-12-13 고침: 예전 이름만 찾아서 배너를 못 읽던 것)
const AGENT = ['자동 이미지 생성 에이전트', '배너에이전트'].map((n) => path.resolve(ROOT, '..', n)).find((d) => fs.existsSync(d)) ?? path.resolve(ROOT, '..', '자동 이미지 생성 에이전트');
// 시험용 옵션: --banner=<배너 묶음 폴더>  --port=<번호>
//   예) node 웹사이트/serve.mjs --banner="C:/.../자동 이미지 생성 에이전트/site" --port=4175
const arg = (name) => (process.argv.find((a) => a.startsWith(`--${name}=`)) || '').slice(name.length + 3) || null;
const BANNER_SITE = path.resolve(arg('banner') || path.join(AGENT, 'site'));
const BANNER_FABRICS = [path.join(BANNER_SITE, '..', 'data', 'fabrics.json'), path.join(AGENT, 'data', 'fabrics.json')].find((f) => fs.existsSync(f));
const MOUNTS = [
  ['/banner/', BANNER_SITE, BANNER_FABRICS ? { 'fabrics.json': BANNER_FABRICS } : {}],
  ['/', ROOT, {}],
];
const PORT = Number(arg('port')) || Number(process.env.PORT) || 4174;
const API_ARG = arg('api') || process.env.KJ_API_ORIGIN || 'https://axaa-three.vercel.app';
const API_ORIGIN = API_ARG === 'off' ? null : API_ARG.replace(/\/+$/, '');
const NOT_FORWARDED = /^\/api\/(hit|cron)(\/|$)/;
const SKIP_REQ = new Set(['host', 'connection', 'content-length', 'accept-encoding', 'transfer-encoding', 'origin', 'referer', 'cookie']);
const SKIP_RES = new Set(['content-encoding', 'content-length', 'transfer-encoding', 'connection', 'set-cookie']);

/** /api/... 를 실제 사이트로 보내고 답을 그대로 돌려준다 (로그인 열쇠 Authorization 은 그대로 넘김) */
async function forwardApi(req, res) {
  try {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const headers = {};
    for (const [k, v] of Object.entries(req.headers)) if (!SKIP_REQ.has(k) && typeof v === 'string') headers[k] = v;
    const hasBody = !['GET', 'HEAD'].includes(req.method) && chunks.length > 0;
    const r = await fetch(API_ORIGIN + req.url, { method: req.method, headers, body: hasBody ? Buffer.concat(chunks) : undefined, redirect: 'manual', signal: AbortSignal.timeout(60000) });
    const out = {};
    r.headers.forEach((v, k) => { if (!SKIP_RES.has(k)) out[k] = v; });
    const body = Buffer.from(await r.arrayBuffer());
    res.writeHead(r.status, out);
    res.end(body);
  } catch (e) {
    res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: `실제 사이트 서버(${API_ORIGIN})에 닿지 못했어요. 인터넷 연결을 확인해 주세요` }));
  }
}
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

function resolve(urlPath) {
  for (const [prefix, dir, fallbacks] of MOUNTS) {
    if (!urlPath.startsWith(prefix)) continue;
    let rel = urlPath.slice(prefix.length);
    if (rel === '' || rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(dir, rel);
    if (!file.startsWith(dir + path.sep)) return null; // 폴더 밖은 안 보여 줌
    if (fs.existsSync(file) && fs.statSync(file).isFile()) return file;
    if (fallbacks[rel] && fs.existsSync(fallbacks[rel])) return fallbacks[rel];
    return null;
  }
  return null;
}

http.createServer((req, res) => {
  let urlPath;
  try { urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { urlPath = ''; }
  if (urlPath.startsWith('/api/')) {
    if (API_ORIGIN && !NOT_FORWARDED.test(urlPath)) { forwardApi(req, res); return; }
    if (NOT_FORWARDED.test(urlPath)) { res.writeHead(204); res.end(); return; } // 미리보기 방문은 세지 않는다
  }
  const file = urlPath && resolve(urlPath);
  if (!file) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('없어요');
    return;
  }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
}).listen(PORT, () => console.log(`웹사이트 미리보기: http://localhost:${PORT}/  (배너: /banner/current.json, 서버 기능 /api/: ${API_ORIGIN ?? '끔'})`));
