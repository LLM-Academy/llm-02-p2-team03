// ⑤ 칸 재료: AI 가 웹 검색으로 요즘 트렌드 기사를 읽고 색 3·소재 3·무늬 3 과 출처 링크를 남긴다.
// 순서: ① AI 웹 검색 → ② 막히면 구글 뉴스 기사 제목(무료, 열쇠 없음)을 AI 가 읽고 고름 → ③ 그것도 안 되면 계절 기본값(fallback 표시).
// 기사 원문은 저장하지 않는다(팀 규칙). 실행: 배너에이전트 폴더에서 `npm run trend -- 2026-12-21`
import { pathToFileURL } from 'node:url';
import { askJson, makeAi, explainError } from './ai.mjs';
import { seasonFor, loadRules } from './calendar.mjs';
import { loadEnv, periodStart, todayKst } from './lib.mjs';
import { newsHeadlines } from './news.mjs';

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

/** 뉴스 검색어: 계절 패션·인테리어·손바느질 */
export const newsQueries = (season) => [`${season.name} 패션 트렌드 컬러`, `${season.name} 인테리어 트렌드`, `${season.name} 소재 유행 니트 코트`, '홈패션 핸드메이드 소잉 트렌드'];

const NEWS_SCHEMA = {
  ...TREND_SCHEMA,
  properties: { ...TREND_SCHEMA.properties, used: { type: 'array', items: { type: 'integer' } } },
  required: [...TREND_SCHEMA.required, 'used'],
};

// AI 없이 기사 제목에서 찾는 단어표 (작성자 판단). [찾을 말, 적을 이름]
const WORDS = {
  colors: [['버건디', '버건디'], ['와인', '버건디'], ['레드', '레드'], ['빨간', '레드'], ['그린', '그린'], ['초록', '그린'], ['네이비', '네이비'], ['블루', '블루'], ['블랙', '블랙'], ['검은', '블랙'], ['화이트', '화이트'], ['아이보리', '아이보리'], ['크림', '크림'], ['베이지', '베이지'], ['오트밀', '오트밀'], ['브라운', '브라운'], ['갈색', '브라운'], ['카멜', '카멜'], ['그레이', '그레이'], ['회색', '그레이'], ['차콜', '차콜'], ['골드', '골드'], ['실버', '실버'], ['퍼플', '퍼플'], ['보라', '퍼플'], ['핑크', '핑크'], ['옐로', '옐로'], ['머스타드', '머스타드'], ['카키', '카키'], ['올리브', '올리브'], ['민트', '민트']],
  materials: [['레더', '레더'], ['가죽', '레더'], ['벨벳', '벨벳'], ['코듀로이', '코듀로이'], ['골덴', '코듀로이'], ['캐시미어', '울'], ['울', '울'], ['니트', '니트'], ['플리스', '플리스'], ['기모', '기모'], ['극세사', '극세사'], ['뽀글이', '뽀글이'], ['부클', '부클'], ['시어링', '뽀글이'], ['누빔', '누빔'], ['퀼팅', '누빔'], ['데님', '데님'], ['청', '데님'], ['린넨', '린넨'], ['트위드', '트위드'], ['스웨이드', '스웨이드'], ['새틴', '새틴'], ['실크', '새틴'], ['퍼', '퍼']],
  patterns: [['체크', '체크'], ['타탄', '체크'], ['헤링본', '헤링본'], ['스트라이프', '스트라이프'], ['줄무늬', '스트라이프'], ['도트', '도트'], ['물방울', '도트'], ['플라워', '플라워'], ['플로럴', '플라워'], ['꽃무늬', '플라워'], ['레오파드', '레오파드'], ['호피', '레오파드'], ['아가일', '아가일'], ['페이즐리', '페이즐리']],
};
// 한 글자짜리처럼 다른 말에 섞이기 쉬운 단어는 앞뒤가 한글이 아닐 때만 센다 (예: '울' 이 '서울' 에서 잡히지 않게)
const SHORT = new Set(['울', '청', '퍼']);
const hasWord = (title, w) => SHORT.has(w)
  ? new RegExp(`(^|[^가-힣])${w}([^가-힣]|$)`).test(title)
  : title.includes(w);

/** ②-b AI 가 안 되는 날: 기사 제목에서 단어표의 말을 세어 많이 나온 순으로. 모자라면 계절 원단표로 채운다. */
export function trendsFromWords(heads, season) {
  const usedHeads = new Set();
  const pickField = (field, seasonList) => {
    const count = new Map();
    heads.forEach((h, i) => {
      const names = new Set(WORDS[field].filter(([w]) => hasWord(h.title, w)).map(([, name]) => name));
      for (const n of names) { count.set(n, (count.get(n) ?? 0) + 1); usedHeads.add(i); }
    });
    const found = [...count].sort((a, b) => b[1] - a[1]).map(([n]) => n).slice(0, 3);
    return { found, list: [...found, ...seasonList.filter((x) => !found.includes(x))].slice(0, 3) };
  };
  const c = pickField('colors', season.colors);
  const m = pickField('materials', season.materials);
  const p = pickField('patterns', season.patterns);
  const foundCount = c.found.length + m.found.length + p.found.length;
  if (foundCount < 2) throw new Error('기사 제목에서 색·소재·무늬 단어를 거의 못 찾았어요.');
  const words = [...c.found, ...m.found, ...p.found];
  return {
    colors: c.list, materials: m.list, patterns: p.list,
    summary: `최근 기사 제목에 ${words.join('·')} 이(가) 나왔어요. 나머지는 ${season.name} 기본값이에요.`,
    sources: [...usedHeads].slice(0, 8).map((i) => ({ title: `${heads[i].title} - ${heads[i].source}`, url: heads[i].url })),
    fallback: false,
    via: 'news-words',
  };
}

/** ② 뉴스 기사 제목에서 색·소재·무늬를 고른다. 제목에 근거가 없는 칸은 계절 원단표로 채운다. */
export async function trendsFromNews({ ai, week, season, fetchFn = fetch, now, log = () => {} }) {
  const heads = await newsHeadlines({ queries: newsQueries(season), fetchFn, ...(now ? { now } : {}) });
  if (heads.length < 3) throw new Error(`최근 기사 제목이 ${heads.length}건뿐이에요.`);
  const list = heads.map((h, i) => `${i + 1}. ${h.title} (${h.source})`).join('\n');
  let data;
  try { data = await askJson({
    ai,
    system: SUMMARY_SYSTEM,
    prompt: `${week} 기준 최근 한국 기사 제목들입니다. 원단을 사서 옷·소품을 만드는 손님에게 의미 있는 색 3개, 소재 3개, 무늬 3개를 한국어 단어로 고르세요.
- 제목에 나온 것을 먼저 고릅니다. 제목에 근거가 모자라면 이번 계절(${season.name}) 원단표에서 채웁니다: 색 ${season.colors.join(', ')} / 소재 ${season.materials.join(', ')} / 무늬 ${season.patterns.join(', ')}
- 소재는 원단 이름으로 적습니다 (예: 부츠·바지 같은 옷 이름은 안 됨).
- used 에는 근거로 쓴 기사 번호를 적습니다. summary 는 한 문장.

[기사 제목]
${list}`,
    schema: NEWS_SCHEMA,
    validate: (d) => [
      ...['colors', 'materials', 'patterns'].filter((k) => d[k].length !== 3).map((k) => `${k} 는 정확히 3개여야 해요`),
      ...(d.used.some((n) => !heads[n - 1]) ? ['used 에 없는 기사 번호가 있어요'] : []),
    ],
  }); } catch (err) {
    log(`AI 가 기사 제목을 못 읽어서(${explainError(err)}) 단어표로 골라요`);
    return trendsFromWords(heads, season);
  }
  const used = [...new Set(data.used)].map((n) => heads[n - 1]).filter(Boolean);
  if (!used.length) throw new Error('근거로 쓴 기사가 없어요.');
  const { used: _u, ...rest } = data;
  return { ...rest, sources: used.slice(0, 8).map((h) => ({ title: `${h.title} - ${h.source}`, url: h.url })), fallback: false, via: 'news' };
}

export async function summarizeTrends({ ai, week, season, fetchFn = fetch, now, log = () => {} }) {
  let found;
  const viaNews = async (why) => {
    log(`AI 웹 검색으로 못 찾아서(${why}) 뉴스 기사 제목으로 찾아요`);
    try { return await trendsFromNews({ ai, week, season, fetchFn, now, log }); } catch (err) {
      return seasonFallback(season, `${why} / 뉴스로도 못 찾음: ${explainError(err)}`);
    }
  };
  try {
    found = await ai.search({
      system: SEARCH_SYSTEM,
      prompt: `${week} 주 기준, 최근 1~2달 한국의 ${season.name} 패션·인테리어·소잉(옷·소품 만들기) 트렌드를 찾아 주세요.
원단을 사서 직접 만드는 손님(아기 엄마, 소잉 취미층)에게 의미 있는 색, 소재, 무늬를 알려 주세요. 기사 몇 건만 읽으면 됩니다.`,
    });
  } catch (err) {
    return viaNews(explainError(err));
  }
  if (!found.sources.length || !found.text.trim()) return viaNews('검색 출처가 없는 답');
  // 검색은 됐는데 정리가 안 되면(무료 양 끝 등) 멈추지 않고 뉴스 → 계절 기본값으로 (2026-12-11 점검에서 찾음)
  let data;
  try { data = await askJson({
    ai,
    system: SUMMARY_SYSTEM,
    prompt: `아래 조사 내용에서 색 3개, 소재 3개, 무늬 3개를 골라 한국어 단어로 적고, summary 에 한 문장으로 요약해 주세요.
소재는 가능하면 이번 계절(${season.name}) 원단표 단어와 겹치는 것을 고르세요: ${season.materials.join(', ')}

[조사 내용]
${found.text}`,
    schema: TREND_SCHEMA,
    validate: (d) => ['colors', 'materials', 'patterns'].filter((k) => d[k].length !== 3).map((k) => `${k} 는 정확히 3개여야 해요`),
  }); } catch (err) {
    return viaNews(`검색 내용을 정리하지 못함: ${explainError(err).split('\n')[0]}`);
  }
  return { ...data, sources: found.sources.slice(0, 8), fallback: false, via: 'search' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const week = periodStart(process.argv[2] ?? todayKst());
  try {
    loadEnv();
    const ai = makeAi({ log: (m) => console.log(`⚠ ${m}`) });
    console.log(`${week} 주 트렌드 · ${ai.name} ${ai.model}`);
    const t = await summarizeTrends({ ai, week, season: seasonFor(week, loadRules().season), log: (m) => console.log(`⚠ ${m}`) });
    if (t.fallback) console.log(`⚠ 검색 못 함 → 계절 기본값 사용\n  이유: ${t.searchError}`);
    console.log(`색: ${t.colors.join(', ')}\n소재: ${t.materials.join(', ')}\n무늬: ${t.patterns.join(', ')}\n요약: ${t.summary}`);
    if (t.sources.length) console.log('출처:');
    t.sources.forEach((s) => console.log(`- ${s.title} ${s.url}`));
  } catch (err) {
    console.error(explainError(err));
    process.exitCode = 1;
  }
}
