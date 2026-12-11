import { route, type App, type Deps } from '../http/app.ts';

export function createQuoteApp(deps: Deps): App {
  return route(deps.auth, {
    'GET /health': () => ({ ok: true, app: 'quote' }),
  }, { public: ['GET /health'] });
}
