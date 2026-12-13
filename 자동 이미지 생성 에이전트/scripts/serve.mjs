// 미리보기 서버: out/ 폴더의 결과물을 http://localhost:4173 에서 보여 준다. 읽기만 한다.
// 실행: '자동 이미지 생성 에이전트' 폴더에서 `npm run serve` → http://localhost:4173/2026-12-21/banners.html
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib.mjs';

const OUT = path.join(ROOT, 'out');
const PORT = Number(process.env.PORT) || 4173;
const TYPES = { '.html': 'text/html; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp' };

http.createServer((req, res) => {
  let url;
  try { url = decodeURIComponent(new URL(req.url, 'http://x').pathname); }
  catch { // '%' 가 잘못 들어간 주소: 서버가 꺼지지 않게 400 으로 답한다 (2026-12-11 점검)
    res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('주소가 잘못됐어요.');
    return;
  }
  if (url === '/current') { // 지금 걸려 있는 배너로 바로 가기 (out/current.json)
    const cur = path.join(OUT, 'current.json');
    const page = fs.existsSync(cur) ? JSON.parse(fs.readFileSync(cur, 'utf8')).page : null;
    res.writeHead(page ? 302 : 404, page ? { location: `/${page}` } : { 'content-type': 'text/plain; charset=utf-8' });
    res.end(page ? '' : '아직 걸린 배너가 없어요. npm run weekly 를 먼저 해 주세요.');
    return;
  }
  if (url === '/') {
    const weeks = fs.existsSync(OUT) ? fs.readdirSync(OUT).filter((d) => fs.existsSync(path.join(OUT, d, 'banners.html'))).sort().reverse() : [];
    res.writeHead(200, { 'content-type': TYPES['.html'] });
    res.end(`<meta charset="utf-8"><h3>배너 미리보기</h3><p><a href="/current">지금 걸려 있는 배너 보기</a></p><ul>${weeks.map((w) => `<li><a href="/${w}/banners.html">${w} 주</a></li>`).join('') || '<li>아직 없어요. npm run plan 과 npm run render 를 먼저 해 주세요.</li>'}</ul>`);
    return;
  }
  const file = path.resolve(OUT, `.${url}`);
  if (!file.startsWith(OUT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('없어요');
    return;
  }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}).listen(PORT, () => console.log(`미리보기: http://localhost:${PORT}/`));
