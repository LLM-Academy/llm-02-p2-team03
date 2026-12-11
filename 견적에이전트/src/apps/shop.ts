import { route, type App, type Deps } from '../http/app.ts';

export function createShopApp(deps: Deps): App {
  return route(deps.auth, {
    'GET /health': () => ({ ok: true, app: 'shop' }),
  }, { public: ['GET /health'] });
}
