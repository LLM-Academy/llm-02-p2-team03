import { readFileSync } from 'node:fs';
import { z } from 'zod';
import rulesJson from '../data/rules.json' with { type: 'json' };
import type { Product, Rules } from './types.ts';

export const productSchema = z.object({
  id: z.string().min(1), storeId: z.string().min(1), name: z.string().min(1),
  widthCm: z.number().int().positive(),
  sellUnitMa: z.number().positive().refine(v => Number.isInteger(v * 2), '판매 단위는 0.5마의 배수여야 해요'),
  minMa: z.number().positive(),
  pricePerMa: z.number().int().positive(),
  material: z.string().min(1),
  thickness: z.enum(['얇음', '보통', '두꺼움']),
  color: z.string().min(1),
  uses: z.array(z.string().min(1)).min(1),
});

const rulesSchema = z.object({
  clothes: z.record(z.string(), z.object({
    table: z.record(z.string(), z.record(z.string(), z.number().int().positive())),
    source: z.string(),
  })),
  flat: z.record(z.string(), z.object({
    seamCm: z.number().int().nonnegative(), piecesPerItem: z.number().int().positive(), canTurn: z.boolean().optional(), source: z.string(),
  })),
  curtain: z.record(z.string(), z.object({
    pleat10: z.object({ 보통: z.number().int().positive(), 풍성: z.number().int().positive() }),
    topCm: z.number().int().nonnegative(), bottomCm: z.number().int().nonnegative(), source: z.string(),
  })),
});

const read = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../data/${name}`, import.meta.url), 'utf8'));

export function loadProducts(): Product[] {
  return z.array(productSchema).parse(read('products.json'));
}

export function loadRules(): Rules {
  return rulesSchema.parse(rulesJson);
}
