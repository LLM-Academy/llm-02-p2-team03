import type { IncomingMessage, ServerResponse } from 'node:http';
import { HttpError, type App } from './app.ts';

const MAX_BODY_BYTES = 64 * 1024;

async function readJson(req: IncomingMessage): Promise<unknown> {
  const pre = (req as IncomingMessage & { body?: unknown }).body;
  if (pre !== undefined && pre !== null && typeof pre === 'object') return pre;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new HttpError(400, '요청이 너무 커요');
    chunks.push(chunk as Buffer);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'JSON 형식이 아니에요');
  }
}

function pathOf(url: URL, prefix: string): string {
  const q = url.searchParams.get('path');
  // searchParams가 이미 한 번 풀었으니, 앱이 한 번만 풀도록 칸마다 다시 인코딩한다
  if (q !== null) return '/' + q.replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/');
  let p = url.pathname;
  if (p === prefix || p.startsWith(prefix + '/')) p = p.slice(prefix.length);
  return p === '' ? '/' : p;
}

function send(res: ServerResponse, status: number, json: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(json));
}

export function nodeHandler(app: App, prefix: string): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  return async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const method = req.method ?? 'GET';
      const body = method === 'GET' || method === 'HEAD' ? undefined : await readJson(req);
      const auth = req.headers.authorization;
      const token = auth?.match(/^Bearer\s+(.+)$/i)?.[1];
      const out = await app({ method, path: pathOf(url, prefix), body, token });
      send(res, out.status, out.json);
    } catch (e) {
      if (res.headersSent) { res.end(); return; }
      if (e instanceof HttpError) { send(res, e.status, { error: e.message }); return; }
      console.error('[node]', e);
      send(res, 500, { error: '서버에서 문제가 생겼어요' });
    }
  };
}
