import type Anthropic from '@anthropic-ai/sdk';
import type { Inputs } from '../types.ts';
import type { FabricConditions } from '../store/products.ts';

export interface Session {
  id: string;
  itemText?: string;                 // 고객이 말한 만들 제품
  selectedProductIds: string[];      // 고객이 화면에서 고른 원단
  askedOnce: boolean;                // 빠진 값을 이미 한 번 되물었는지
  conditions?: FabricConditions;     // 마지막으로 찾은 원단 조건 (추천으로 돌아갈 때 다시 씀)
  excluded: Record<string, string>;  // 상품 ID → 안 된 이유 ("최소 2마부터", "품절")
  pendingInputs?: Partial<Record<string, unknown>> & { type?: string; item?: string };
  confirmedInputs?: Inputs;          // 고객이 확인 카드에서 확인한 값. 서버만 채운다
  messages: Anthropic.Beta.BetaMessageParam[];   // Claude 대화 기록
}

export function newSession(id: string): Session {
  return { id, selectedProductIds: [], askedOnce: false, excluded: {}, messages: [] };
}
