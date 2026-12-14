import { nodeHandler } from '../http/node.ts';
import { createQuoteApp } from '../routes/quote.ts';
import { realDeps } from './deps.ts';

export const config = { maxDuration: 60 };
export default nodeHandler(createQuoteApp(realDeps()), '/api/quote');
