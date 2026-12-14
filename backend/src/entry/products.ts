import { nodeHandler } from '../http/node.ts';
import { createProductsApp } from '../routes/products.ts';
import { realDeps } from './deps.ts';

export const config = { maxDuration: 60 };
export default nodeHandler(createProductsApp(realDeps()), '/api/products');
