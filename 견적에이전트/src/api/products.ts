import { nodeHandler } from '../http/node.ts';
import { createProductsApp } from '../apps/products.ts';
import { realDeps } from './deps.ts';

export const config = { maxDuration: 60 };
export default nodeHandler(createProductsApp(realDeps()), '/api/products');
