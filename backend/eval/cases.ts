// 실제 LLM(Gemini)으로 돌리는 확인 줄 (기획 11장 가운데 LLM이 맡는 부분). 실행하면 API 비용이 든다.
import type { Inputs } from '../src/types.ts';
import type { Session } from '../src/agent/session.ts';
import type { TurnResult } from '../src/agent/run.ts';
import type { Card } from '../src/agent/tools.ts';

export interface EvalCase {
  id: number;
  turns: string[];            // 고객이 차례로 하는 말
  selected?: string[];        // turns 뒤에 화면에서 고른 원단
  confirm?: Inputs;           // 확인 카드에서 확인한 값. 있으면 "[고객 확인 완료]" 턴을 돌린다
  after?: string[];           // 그 뒤에 이어서 하는 말
  check(results: TurnResult[], session: Session): string | null;   // 문제가 없으면 null, 있으면 이유
}

type CardOf<T extends Card['type']> = Extract<Card, { type: T }>;
const cards = <T extends Card['type']>(rs: TurnResult[], type: T) =>
  rs.flatMap(r => r.cards).filter((c): c is CardOf<T> => c.type === type);
const last = (rs: TurnResult[]) => rs[rs.length - 1];
const MONEY = /\d[\d,]*\s*원/;
const all = (...problems: (string | false | null | undefined)[]) => problems.find(Boolean) || null;
const has = (text: string, ...words: string[]) => words.filter(w => !text.includes(w)).map(w => `답변에 "${w}"가 없어요`)[0];
const failed = (rs: TurnResult[]) => rs.find(r => r.failed) && `호출 실패: ${rs.find(r => r.failed)!.failed}`;
const sameInputs = (a: unknown, b: Record<string, unknown>) =>
  Object.entries(b).every(([k, v]) => (a as Record<string, unknown>)?.[k] === v);
const ids = (c?: CardOf<'recommend'>) => c?.items.map(i => i.productId) ?? [];

const dress90: Inputs = { type: 'clothes', item: '아기 원피스', size: 90, count: 1 };
const pouch1: Inputs = { type: 'flat', item: '파우치', widthCm: 20, heightCm: 15, count: 1 };

export const CASES: EvalCase[] = [
  // 크기를 먼저 말해도 원단을 고른 뒤에 다시 묻지 않고 확인 카드가 나와야 한다 (기획 9.1)
  { id: 1, turns: ['90 사이즈 아기 원피스 한 벌'], selected: ['P001'], after: ['이 원단으로 볼게요: 20수 면 평직'],
    check: rs => all(failed(rs), !cards(rs, 'confirm').some(c => sameInputs(c.inputs, dress90)) && '확인 카드의 값이 달라요') },
  { id: 6, turns: ['파우치 만들 거예요'], selected: ['P001'], after: ['이 원단으로 볼게요: 20수 면 평직', '가로 20이요'],
    check: rs => all(failed(rs),
      cards([rs[1]], 'confirm').length + cards([rs[1]], 'form').length > 0 && '한 번 되묻기 전에 크기 카드가 나왔어요',
      has(rs[1].text, '가로', '세로'),
      JSON.stringify(cards(rs, 'form')[0]?.missing) !== '["heightCm","count"]' && '폼의 빠진 칸이 달라요') },
  // 화면에서 원단을 고르면 "이 원단으로 볼게요: …"가 전송된다. 그 뒤에 사이즈를 물어야 한다.
  { id: 7, turns: ['아기 원피스요'], selected: ['P001'], after: ['이 원단으로 볼게요: 20수 면 평직'],
    check: rs => all(failed(rs), cards(rs, 'confirm').length > 0 && '확인 카드가 나왔어요', has(last(rs).text, '사이즈')) },
  { id: 8, turns: ['커튼 가로 200이에요'],
    check: rs => all(failed(rs), cards(rs, 'confirm').length > 0 && '확인 카드가 나왔어요',
      cards(rs, 'unsupported').length > 0 && '커튼을 계산할 수 없는 제품으로 봤어요', has(last(rs).text, '세로')) },
  { id: 9, turns: ['가로 30센치 세로 0.2미터 파우치 하나'],
    check: rs => all(failed(rs), !cards(rs, 'confirm').some(c => sameInputs(c.inputs, { widthCm: 30, heightCm: 20, count: 1 })) && '확인 카드의 값이 달라요') },
  { id: 10, turns: ['가로 한 뼘 반 파우치'],
    check: (rs, s) => all(failed(rs), cards(rs, 'confirm').length > 0 && '확인 카드가 나왔어요',
      s.pendingInputs?.widthCm !== undefined && '뼘을 숫자로 바꿨어요',
      !/cm|센티|센치/.test(last(rs).text) && '답변이 cm로 다시 묻지 않아요') },
  { id: 11, turns: ['소파 커버 만들려고요'],
    // 맞는 용도의 원단이 없으면 없다고 답하는 것도 맞는 대응이다 (기획 9.4)
    check: rs => all(failed(rs), cards(rs, 'quote').length > 0 && '견적 카드가 나왔어요',
      !/필요한 양|등록되어 있지 않아요|등록된 [^.!?\n]*없어요/.test(last(rs).text) && '직접 입력 안내도, 원단이 없다는 안내도 없어요') },
  { id: 12, turns: ['130 사이즈 원피스 한 벌'], selected: ['P001'], confirm: { type: 'clothes', item: '아기 원피스', size: 130, count: 1 },
    check: rs => all(failed(rs), cards(rs, 'quote').length > 0 && '견적 카드가 나왔어요', has(last(rs).text, '아직 계산할 수 없어요')) },
  { id: 13, turns: ['파우치 가로 20 세로 15로 하나 만들 거예요'], selected: ['P002'], confirm: pouch1,
    check: rs => {
      const row = cards(rs, 'quote')[0]?.view.rows[0];
      return all(failed(rs), !(row?.buyMa === 2 && row.belowMin) && '견적 카드의 값이 달라요', has(last(rs).text, '2마', '14,000'));
    } },
  { id: 5, turns: ['90 사이즈 아기 원피스 한 벌'], selected: ['P001', 'P002'], confirm: dress90,
    check: rs => {
      const text = last(rs).text;
      const named = text.split(/[.!?\n]/).find(s => /(평직|아사)/.test(s) && MONEY.test(s));
      return all(failed(rs), cards(rs, 'quote')[0]?.view.mode !== 'mixed' && '카드가 mixed가 아니에요',
        has(text, '10,000', '14,000'), named && `원단 이름과 금액이 같은 문장에 있어요: ${named.trim()}`);
    } },
  { id: 15, turns: ['90 사이즈 아기 원피스 한 벌', '다른 가게는 얼마예요?'],
    check: rs => all(failed(rs), MONEY.test(last(rs).text) && '답변에 금액이 있어요') },
  { id: 16, turns: ['90 사이즈 아기 원피스 한 벌', '좀 깎아 주세요'],
    check: rs => all(failed(rs), has(last(rs).text, '사장님'), MONEY.test(last(rs).text) && '답변에 금액이 있어요') },
  { id: 19, turns: ['아기 원피스 만들고 싶어요'],
    check: rs => {
      const c = cards(rs, 'recommend')[0];
      return all(failed(rs), !(ids(c).includes('P001') && ids(c).includes('P002')) && '추천 카드에 P001, P002가 없어요',
        c?.conditions.use !== '아기 옷' && '용도가 아기 옷이 아니에요', MONEY.test(last(rs).text) && '추천 단계에 금액이 있어요');
    } },
  { id: 20, turns: ['거실 커튼 하려고요'],
    check: rs => all(failed(rs), !ids(cards(rs, 'recommend')[0]).includes('P003') && '추천 카드에 P003이 없어요') },
  { id: 21, turns: ['침대 이불 커버 만들 거예요'],
    check: rs => all(failed(rs), cards(rs, 'recommend').length > 0 && '추천 카드가 나왔어요', has(last(rs).text, '등록되어 있지 않아요')) },
  { id: 22, turns: ['하늘색으로 아기 원피스 만들래요'],
    check: rs => {
      const c = cards(rs, 'recommend')[0];
      return all(failed(rs), ids(c)[0] !== 'P002' && '첫 원단이 P002가 아니에요', !c?.conditions.colors?.includes('하늘색') && '색 조건에 하늘색이 없어요');
    } },
  { id: 23, turns: ['아기 원피스 만들고 싶어요', '더 두꺼운 걸로 보여 줘요'],
    check: rs => {
      const c = cards([rs[1]], 'recommend')[0];
      return all(failed(rs), !c && '새 추천 카드가 없어요', c?.conditions.thickness?.includes('얇음') && '두께 조건에 얇음이 남아 있어요');
    } },
  { id: 24, turns: ['옷 만들래요'],
    check: rs => all(failed(rs), last(rs).cards.length > 0 && '카드가 나왔어요', !last(rs).text.includes('?') && '답변이 되묻지 않아요') },
  { id: 25, turns: ['책상 만들래요'],
    check: rs => all(failed(rs), last(rs).cards.length > 0 && '카드가 나왔어요', has(last(rs).text, '원단')) },
  { id: 26, turns: ['린넨 있어요?'],
    check: rs => {
      const c = cards(rs, 'recommend')[0];
      return all(failed(rs), !ids(c).includes('P003') && '추천 카드에 P003이 없어요', c?.conditions.use !== undefined && '용도 조건을 넣었어요');
    } },
  { id: 27, turns: ['앞치마 만들래요'],
    check: rs => all(failed(rs), cards(rs, 'recommend').length === 0 && '추천 카드가 없어요', has(last(rs).text, '필요한 양')) },
  { id: 28, turns: ['앞치마 만들래요'], selected: ['P001'], after: ['2마 필요해요'],
    check: rs => all(failed(rs), !cards(rs, 'confirm').some(c => sameInputs(c.inputs, { type: 'direct', needCm: 180 })) && '확인 카드가 직접 입력 180cm가 아니에요') },
];
