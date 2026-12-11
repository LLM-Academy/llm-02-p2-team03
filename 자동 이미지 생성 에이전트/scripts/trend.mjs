// ⑤ 칸 재료: AI 가 웹 검색으로 요즘 트렌드 기사를 읽고 색 3·소재 3·무늬 3 과 출처 링크를 남긴다.
// 검색을 못 하면(무료 등급에서 막힘, 출처 없음 등) 계절 기본값으로 대신하고 fallback 표시를 남긴다.
// 기사 원문은 저장하지 않는다(팀 규칙). 실행: 배너에이전트 폴더에서 `npm run trend -- 2026-12-21`
import { pathToFileURL } from 'node:url';
import { askJson, makeAi, explainError } from './ai.mjs';
import { seasonFor, loadRules } from './calendar.mjs';
import { loadEnv, periodStart, todayKst } from './lib.mjs';

const three = { type: 'array', items: { type: 'string' } };
export const TREND_SCHEMA = {
  type: 'object',
  properties: { colors: three, materials: three, patterns: three, summary: { type: 'string' } },
  required: ['colors', 'materials', 'patterns', 'summary'],
  additionalProperties: false,
};

const SEARCH_SYSTEM = '너는 원단 시장 손님에게 맞는 패션·인테리어·핸드메이드 트렌드를 찾는 조사원이다. 한국 기사와 공식 발표를 우선 읽는다. 쇼핑몰 상품 페이지는 근거로 쓰지 않는다.';
const SUMMARY_SYSTEM = '너는 조사 내용을 원단 고르기에 쓸 짧은 키워드로 정리한다. 조사 내용에 없는 것은 지어내지 않는다.';

/** 검색을 못 한 주: 계절 원단표의 색·소재·무늬 */
export function seasonFallback(season, reason) {
  return {
    colors: season.colors.slice(0, 3),
    materials: season.materials.slice(0, 3),
    patterns: season.patterns.slice(0, 3),
    summary: `트렌드 검색을 못 해서 ${season.name} 기본값을 썼어요.`,
    sources: [],
    fallback: true,
    searchError: reason,
  };
}

export async function summarizeTrends({ ai, week, season }) {
  let found;
  try {
    found = await ai.search({
      system: SEARCH_SYSTEM,
      prompt: `${week} 주 기준, 최근 1~2달 한국의 ${season.name} 패션·인테리어·소잉(옷·소품 만들기) 트렌드를 찾아 주세요.
원단을 사서 직접 만드는 손님(아기 엄마, 소잉 취미층)에게 의미 있는 색, 소재, 무늬를 알려 주세요. 기사 몇 건만 읽으면 됩니다.`,
    });
  } catch (err) {
    return seasonFallback(season, explainError(err));
  }
  if (!found.sources.length || !found.text.trim()) return seasonFallback(season, '검색 출처가 없는 답이라 쓰지 않았어요.');
  const data = await askJson({
    ai,
    system: SUMMARY_SYSTEM,
    prompt: `아래 조사 내용에서 색 3개, 소재 3개, 무늬 3개를 골라 한국어 단어로 적고, summary 에 한 문장으로 요약해 주세요.
소재는 가능하면 이번 계절(${season.name}) 원단표 단어와 겹치는 것을 고르세요: ${season.materials.join(', ')}

[조사 내용]
${found.text}`,
    schema: TREND_SCHEMA,
    validate: (d) => ['colors', 'materials', 'patterns'].filter((k) => d[k].length !== 3).map((k) => `${k} 는 정확히 3개여야 해요`),
  });
  return { ...data, sources: found.sources.slice(0, 8), fallback: false };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const week = periodStart(process.argv[2] ?? todayKst());
  try {
    loadEnv();
    const ai = makeAi({ log: (m) => console.log(`⚠ ${m}`) });
    console.log(`${week} 주 트렌드 · ${ai.name} ${ai.model}`);
    const t = await summarizeTrends({ ai, week, season: seasonFor(week, loadRules().season) });
    if (t.fallback) console.log(`⚠ 검색 못 함 → 계절 기본값 사용\n  이유: ${t.searchError}`);
    console.log(`색: ${t.colors.join(', ')}\n소재: ${t.materials.join(', ')}\n무늬: ${t.patterns.join(', ')}\n요약: ${t.summary}`);
    if (t.sources.length) console.log('출처:');
    t.sources.forEach((s) => console.log(`- ${s.title} ${s.url}`));
  } catch (err) {
    console.error(explainError(err));
    process.exitCode = 1;
  }
}
