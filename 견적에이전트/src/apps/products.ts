import { route, type App, type Deps } from '../http/app.ts';

export function createProductsApp(deps: Deps): App {
  return route(deps.auth, {
    'GET /health': () => ({ ok: true, app: 'products' }),
  }, { public: ['GET /health'] });
}
