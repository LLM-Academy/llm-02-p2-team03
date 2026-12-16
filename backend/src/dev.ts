// 로컬 개발 서버: 웹사이트 정적 파일 + /api/* 를 http://localhost:4310 에서 같이 연다.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nodeHandler } from './http/node.ts';
import { createQuoteApp } from './routes/quote.ts';
import { createProductsApp } from './routes/products.ts';
import { createShopApp } from './routes/shop.ts';
import { realDeps } from './entry/deps.ts';
// @ts-ignore 타입 선언이 없는 .mjs
import analyze from '../../api/analyze.mjs';
// @ts-ignore 타입 선언이 없는 .mjs
import transcribe from '../../api/transcribe.mjs';
// @ts-ignore 타입 선언이 없는 .mjs
import adminStatus from '../../api/admin/status.mjs';
// @ts-ignore 타입 선언이 없는 .mjs
import adminDecide from '../../api/admin/decide.mjs';
// @ts-ignore 타입 선언이 없는 .mjs
import adminMake from '../../api/admin/make.mjs';
// @ts-ignore 타입 선언이 없는 .mjs
import adminRedo from '../../api/admin/redo.mjs';
// @ts-ignore 타입 선언이 없는 .mjs
import ads from '../../api/ads.mjs';
import { devHit } from './dev-works.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '웹사이트');
const PORT = Number(process.env.PORT) || 4310;
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png',
  '.webp': 'image/webp', '.svg': 'image/svg+xml',
};

/** 웹사이트 폴더 안의 파일만 돌려준다. 밖으로 나가는 경로는 null. */
export function resolveStatic(urlPath: string, root = ROOT): string | null {
  let rel = urlPath.replace(/^\/+/, '');
  if (rel === '' || rel.endsWith('/')) rel += 'index.html';
  const file = path.resolve(root, rel);
  if (!file.startsWith(root + path.sep)) return null;
  return fs.existsSync(file) && fs.statSync(file).isFile() ? file : null;
}

/**
 * Vercel 모양 서버 함수(req.body·req.query, res.status().json())를 로컬에서도 돌린다.
 * 관리자 함수(api/admin/*)와 상품 등록 함수(api/analyze, api/transcribe)가 이 모양이다.
 */
export function vercelHandler(fn: (req: any, res: any) => unknown) {
  return async (req: http.IncomingMessage, res: http.ServerResponse) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks).toString('utf8');
    let body: unknown = raw;
    if (raw && String(req.headers['content-type'] ?? '').includes('application/json')) {
      try { body = JSON.parse(raw); } catch { body = raw; }
    }
    const url = new URL(req.url ?? '/', 'http://localhost');
    const vres = Object.assign(res, {
      status(code: number) { res.statusCode = code; return vres; },
      json(data: unknown) { res.setHeader('content-type', 'application/json; charset=utf-8'); res.end(JSON.stringify(data)); return vres; },
    });
    try {
      await fn(Object.assign(req, { body: raw ? body : undefined, query: Object.fromEntries(url.searchParams) }), vres);
    } catch (e) {
      console.error('[dev]', e);
      if (!res.headersSent) { res.statusCode = 500; res.end('{"error":"서버에서 문제가 생겼어요"}'); }
    }
  };
}

const deps = realDeps();
const apis: [string, (req: http.IncomingMessage, res: http.ServerResponse) => unknown][] = [
  ['/api/quote', nodeHandler(createQuoteApp(deps), '/api/quote')],
  ['/api/products', nodeHandler(createProductsApp(deps), '/api/products')],
  ['/api/shop', nodeHandler(createShopApp(deps), '/api/shop')],
  ['/api/analyze', vercelHandler(analyze)],
  ['/api/transcribe', vercelHandler(transcribe)],
  ['/api/admin/status', vercelHandler(adminStatus)],
  ['/api/admin/decide', vercelHandler(adminDecide)],
  ['/api/admin/make', vercelHandler(adminMake)],
  ['/api/admin/redo', vercelHandler(adminRedo)],
  ['/api/ads', vercelHandler(ads)],
  ['/api/hit', vercelHandler(devHit)],
];

export const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const api = apis.find(([p]) => url.pathname === p || url.pathname.startsWith(p + '/'));
  if (api) { api[1](req, res); return; }
  let urlPath = '';
  try { urlPath = decodeURIComponent(url.pathname); } catch { /* 잘못된 인코딩은 404 */ }
  const file = urlPath.includes('\0') ? null : resolveStatic(urlPath);
  if (!file) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('없어요');
    return;
  }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
});

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  server.listen(PORT, () => console.log(`개발 서버: http://localhost:${PORT}/`));
}
