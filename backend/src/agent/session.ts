import type { Inputs } from '../types.ts';
import type { FabricConditions } from '../catalog/products.ts';

/** 저장할 수 있는 대화 블록. SDK 타입과 따로 둔다 */
export type ChatBlock =
  // _part: 제공자(Gemini)가 돌려받아야 하는 원래 조각. 우리 코드는 내용을 모르고 그대로 저장만 한다
  | { type: 'text'; text: string; _part?: unknown }
  | { type: 'tool_use'; id: string; name: string; input: unknown; _part?: unknown }
  | { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean };
export interface ChatMessage { role: 'user' | 'assistant'; content: string | ChatBlock[] }

export interface Session {
  id: string;
  userId: string;
  title: string;                     // 처음엔 ''. 저장하는 쪽이 채운다
  quoteRequestId?: string;           // 견적을 요청한 세션이면 그 요청 번호 (읽기만 된다)
  updatedAt: string;                 // ISO
  itemText?: string;                 // 고객이 말한 만들 제품
  selectedProductIds: string[];      // 고객이 화면에서 고른 원단
  askedOnce: boolean;                // 빠진 값을 이미 한 번 되물었는지
  conditions?: FabricConditions;     // 마지막으로 찾은 원단 조건 (추천으로 돌아갈 때 다시 씀)
  excluded: Record<string, string>;  // 상품 ID → 안 된 이유 ("최소 2마부터", "품절")
  pendingInputs?: Partial<Record<string, unknown>> & { type?: string; item?: string };
  confirmedInputs?: Inputs;          // 고객이 확인 카드에서 확인한 값. 서버만 채운다
  messages: ChatMessage[];           // 대화 기록
}

export function newSession(id: string, userId: string, now: Date): Session {
  return { id, userId, title: '', updatedAt: now.toISOString(), selectedProductIds: [], askedOnce: false, excluded: {}, messages: [] };
}
