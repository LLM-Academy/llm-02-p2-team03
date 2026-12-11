// '더보기' 원단 고르기: 규칙으로 추린 후보 중 AI 가 6개를 고르고 이유를 한 줄씩 쓴다.
import { askJson } from './ai.mjs';
import { bannedWords } from './plan.mjs';

const PICK_SYSTEM = `너는 원단 가게 손님에게 배너에 맞는 원단을 골라 주는 도우미다.
- 후보 목록에 있는 원단만 고른다. 최대 6개, 여러 가게가 고르게 나오게 한다.
- 이유는 해요체 한 줄(40자 이하)로, 후보 정보 칸(소재·두께·색·무늬·용도)에 있는 사실만 쓴다.
- 가격, 할인, 재고, 다른 가게와 비교하는 말은 쓰지 않는다.`;

export async function pickRecommendations({ ai, banner, candidates }) {
  if (!candidates.length) return [];
  const ids = candidates.map((c) => c.fabric.id);
  const schema = {
    type: 'object',
    properties: {
      picks: {
        type: 'array',
        items: {
          type: 'object',
          properties: { fabricId: { type: 'string', enum: ids }, reason: { type: 'string' } },
          required: ['fabricId', 'reason'],
          additionalProperties: false,
        },
      },
    },
    required: ['picks'],
    additionalProperties: false,
  };
  const list = candidates.map(({ fabric: f }) => ({
    id: f.id, name: f.name, materials: f.materials, thickness: f.thickness, colors: f.colors, patterns: f.patterns, uses: f.uses, store: f.store,
  }));
  const data = await askJson({
    ai,
    system: PICK_SYSTEM,
    prompt: `배너: ${banner.title} (${banner.theme})\n원단 조건: ${JSON.stringify(banner.fabricQuery)}\n\n후보:\n${list.map((x) => JSON.stringify(x)).join('\n')}`,
    schema,
    validate: (d) => [
      ...(d.picks.length > 6 ? ['6개까지만 골라 주세요'] : []),
      ...d.picks.filter((p) => [...p.reason].length > 40).map((p) => `${p.fabricId} 이유가 40자를 넘어요`),
      ...d.picks.flatMap((p) => bannedWords(p.reason).map((w) => `${p.fabricId} 이유에 '${w}'를 쓸 수 없어요`)),
    ],
  });
  return data.picks.slice(0, 6).map((p) => ({ fabricId: p.fabricId, reason: p.reason.trim() }));
}
