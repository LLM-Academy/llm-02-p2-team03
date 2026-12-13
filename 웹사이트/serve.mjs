// 미리보기 서버: 이 폴더를 http://localhost:4174 에서 보여 준다. 읽기만 한다.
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
  const file = urlPath && resolve(urlPath);
  if (!file) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('없어요');
    return;
  }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
}).listen(PORT, () => console.log(`웹사이트 미리보기: http://localhost:${PORT}/  (배너: /banner/current.json)`));
