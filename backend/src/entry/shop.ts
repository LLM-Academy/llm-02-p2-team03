import { nodeHandler } from '../http/node.ts';
import { createShopApp } from '../routes/shop.ts';
import { realDeps } from './deps.ts';

export const config = { maxDuration: 60 };
export default nodeHandler(createShopApp(realDeps()), '/api/shop');
