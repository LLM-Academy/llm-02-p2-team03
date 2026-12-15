// ⑤ 칸 재료: AI 가 웹 검색으로 요즘 트렌드(기사·패션위크·올해의 컬러)를 읽고 색·소재·무늬를 3개까지와 출처 링크를 남긴다.
// 순서: ① AI 웹 검색 → ② 막히면 구글 뉴스 기사 제목(무료, 열쇠 없음)을 AI 가 읽고 고름(AI 도 안 되면 단어표)
//   → ③ 서울패션위크 컬렉션 단어·올해의 컬러(data/runway.json)를 언제나 더함 → ④ 빈 칸은 서문시장 입고 원단으로
//   → ⑤ 원단 자료까지 없을 때만 계절 기본값(fallback 표시). 2026-12-13 사용자 결정: 트렌드에 계절 기본값은 되도록 안 넣기
// 기사 원문은 저장하지 않는다(팀 규칙). 실행: '자동 이미지 생성 에이전트' 폴더에서 `npm run trend -- 2026-12-21`
import fs from 'node:fs';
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

// 2026-12-13: 뉴스만이 아니라 패션위크 런웨이·올해의 컬러·공공기관 발표도 함께 본다
const SEARCH_SYSTEM = '너는 원단 시장 손님에게 맞는 패션·인테리어·핸드메이드 트렌드를 찾는 조사원이다. 1) 공공기관·공식 발표(서울시 서울패션위크 보도자료, 산업통상부·섬유 관련 기관 발표), 2) 패션위크 런웨이(서울·파리·밀라노·런던·뉴욕 컬렉션 리뷰), 3) 올해의 컬러(팬톤 Color of the Year 등 공식 발표), 4) 한국 기사 순으로 근거를 찾는다. 쇼핑몰 상품 페이지와 판매·할인 기사는 근거로 쓰지 않는다.';
const SUMMARY_SYSTEM = '너는 조사 내용을 원단 고르기에 쓸 짧은 키워드로 정리한다. 조사 내용에 없는 것은 지어내지 않는다.';

/** 검색·뉴스를 다 못 한 주의 표시. summarizeTrends 가 서울패션위크·시장 입고로 바꾸고, 그것도 없을 때만 이 계절 원단표가 남는다 */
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
export const newsQueries = (season) => [`${season.name} 패션 트렌드 컬러`, `${season.name} 인테리어 트렌드`, `${season.name} 소재 유행 니트 코트`, '홈패션 핸드메이드 소잉 트렌드', '패션위크 런웨이 트렌드 컬러 소재', '서울패션위크 컬렉션', '올해의 컬러 팬톤'];

const NEWS_SCHEMA = {
  ...TREND_SCHEMA,
  properties: { ...TREND_SCHEMA.properties, used: { type: 'array', items: { type: 'integer' } } },
  required: [...TREND_SCHEMA.required, 'used'],
};

/**
 * 트렌드 답 검사: 칸마다 3개까지, 근거가 없으면 비워도 된다(2026-12-13: 지시는 '비워 두라'인데 검사는 '정확히 3개'라
 * AI 가 지시대로 비우면 두 번 다 떨어져 좋은 검색 결과를 버리던 것). 셋 다 비우거나 빈 단어는 안 된다.
 */
export const checkTrendWords = (d) => [
  ...['colors', 'materials', 'patterns'].filter((k) => (d[k] ?? []).length > 3).map((k) => `${k} 는 3개까지만 적어 주세요`),
  ...['colors', 'materials', 'patterns'].filter((k) => (d[k] ?? []).some((w) => !String(w ?? '').trim())).map((k) => `${k} 에 빈 단어가 있어요`),
  ...(['colors', 'materials', 'patterns'].every((k) => !(d[k] ?? []).length) ? ['색·소재·무늬 중 하나 이상은 근거에서 찾아 적어 주세요'] : []),
];

// AI 없이 기사 제목에서 찾는 단어표 (작성자 판단). [찾을 말, 적을 이름]
const WORDS = {
  colors: [['버건디', '버건디'], ['와인', '버건디'], ['레드', '레드'], ['빨간', '레드'], ['그린', '그린'], ['초록', '그린'], ['네이비', '네이비'], ['블루', '블루'], ['블랙', '블랙'], ['검은', '블랙'], ['화이트', '화이트'], ['아이보리', '아이보리'], ['크림', '크림'], ['베이지', '베이지'], ['오트밀', '오트밀'], ['브라운', '브라운'], ['갈색', '브라운'], ['카멜', '카멜'], ['그레이', '그레이'], ['회색', '그레이'], ['차콜', '차콜'], ['골드', '골드'], ['실버', '실버'], ['퍼플', '퍼플'], ['보라', '퍼플'], ['핑크', '핑크'], ['옐로', '옐로'], ['머스타드', '머스타드'], ['카키', '카키'], ['올리브', '올리브'], ['민트', '민트'], ['아쿠아', '민트'], ['터콰이즈', '민트'], ['청록', '민트'], ['라벤더', '퍼플'], ['테라코타', '브라운'], ['모카', '브라운'], ['초콜릿', '브라운'], ['오커', '머스타드'], ['버터', '옐로'], ['보틀 그린', '그린'], ['스칼렛', '레드'], ['차트루즈', '옐로']],
  materials: [['레더', '레더'], ['가죽', '레더'], ['벨벳', '벨벳'], ['코듀로이', '코듀로이'], ['골덴', '코듀로이'], ['캐시미어', '울'], ['울', '울'], ['니트', '니트'], ['플리스', '플리스'], ['기모', '기모'], ['극세사', '극세사'], ['뽀글이', '뽀글이'], ['부클', '부클'], ['시어링', '뽀글이'], ['누빔', '누빔'], ['퀼팅', '누빔'], ['데님', '데님'], ['청', '데님'], ['린넨', '린넨'], ['트위드', '트위드'], ['스웨이드', '스웨이드'], ['새틴', '새틴'], ['실크', '새틴'], ['퍼', '퍼']],
  patterns: [['체크', '체크'], ['타탄', '체크'], ['헤링본', '헤링본'], ['스트라이프', '스트라이프'], ['줄무늬', '스트라이프'], ['도트', '도트'], ['물방울', '도트'], ['플라워', '플라워'], ['플로럴', '플라워'], ['꽃무늬', '플라워'], ['레오파드', '레오파드'], ['호피', '레오파드'], ['아가일', '아가일'], ['페이즐리', '페이즐리'], ['플래드', '체크'], ['노르딕', '노르딕'], ['애니멀', '레오파드'], ['자카드', '자카드']],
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
    return { found, list: found }; // 계절 기본값으로 채우지 않음 (2026-12-13 사용자 결정). 빈 칸은 서울패션위크·시장 입고로
  };
  const c = pickField('colors', season.colors);
  const m = pickField('materials', season.materials);
  const p = pickField('patterns', season.patterns);
  const foundCount = c.found.length + m.found.length + p.found.length;
  if (foundCount < 2) throw new Error('기사 제목에서 색·소재·무늬 단어를 거의 못 찾았어요.');
  const words = [...c.found, ...m.found, ...p.found];
  return {
    colors: c.list, materials: m.list, patterns: p.list,
    summary: `최근 기사 제목에 ${words.join('·')} 이(가) 나왔어요.`,
    sources: [...usedHeads].slice(0, 8).map((i) => ({ title: `${heads[i].title} - ${heads[i].source}`, url: heads[i].url })),
    fallback: false,
    via: 'news-words',
  };
}

/** ② 뉴스 기사 제목에서 색·소재·무늬를 고른다. 제목에 근거가 없는 칸은 비워 둔다(summarizeTrends 가 서울패션위크·시장 입고로 채움). */
export async function trendsFromNews({ ai, week, season, fetchFn = fetch, now, log = () => {} }) {
  const heads = await newsHeadlines({ queries: newsQueries(season), fetchFn, ...(now ? { now } : {}) });
  if (heads.length < 3) throw new Error(`최근 기사 제목이 ${heads.length}건뿐이에요.`);
  const list = heads.map((h, i) => `${i + 1}. ${h.title} (${h.source})`).join('\n');
  let data;
  try { data = await askJson({
    ai,
    system: SUMMARY_SYSTEM,
    prompt: `${week} 기준 최근 한국 기사 제목들입니다. 원단을 사서 옷·소품을 만드는 손님에게 의미 있는 색, 소재, 무늬를 각각 3개까지 한국어 단어로 고르세요.
- 제목에 나온 것만 고릅니다. 근거가 없으면 지어내거나 계절 기본값으로 채우지 말고 그 칸을 비워 둡니다(코드가 서울패션위크·시장 입고 자료로 채움).
- 소재는 원단 이름으로 적습니다 (예: 부츠·바지 같은 옷 이름은 안 됨).
- used 에는 근거로 쓴 기사 번호를 적습니다. summary 는 한 문장.

[기사 제목]
${list}`,
    schema: NEWS_SCHEMA,
    validate: (d) => [
      ...checkTrendWords(d),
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

/**
 * 서울패션위크 컬렉션(사람이 보고 적은 단어, data/runway.json)과 올해의 컬러 (2026-12-13)
 * 그 주가 속한 시즌 항목이 비어 있으면 null.
 */
export function runwayFor(week, runway = readRunway()) {
  if (!runway) return null;
  const s = (runway.seasons ?? []).find((x) => x.validFrom && x.validTo && week >= x.validFrom && week <= x.validTo && [...(x.colors ?? []), ...(x.materials ?? []), ...(x.patterns ?? [])].length);
  const coy = (runway.colorOfYear ?? []).filter((c) => week >= c.from && String(week).slice(0, 4) === String(c.year));
  if (!s && !coy.length) return null;
  return {
    colors: [...(s?.colors ?? []), ...coy.map((c) => c.color)],
    materials: [...(s?.materials ?? [])],
    patterns: [...(s?.patterns ?? [])],
    name: [s?.name, ...coy.map((c) => `올해의 컬러 ${c.name}`)].filter(Boolean).join(' · '),
    sources: [...(s ? [s.source] : []), ...coy.map((c) => c.source)],
    seen: String(s?.seen ?? ''), // 사람이 컬렉션을 보고 적은 글 (웹사이트 트렌드 근거 칸에 보여 줌, 2026-12-14)
  };
}
function readRunway() {
  try { return JSON.parse(fs.readFileSync(new URL('../data/runway.json', import.meta.url), 'utf8')); } catch { return null; }
}
/** 찾은 트렌드에 서울패션위크 단어를 더한다. 검색·뉴스가 다 막힌 날은 서울패션위크 단어로 (계절 기본값보다 먼저) */
export function withRunway(trends, rw) {
  if (!rw) return trends;
  const join = (a, b) => [...new Set([...(a ?? []), ...(b ?? [])])];
  if (trends.fallback) {
    return { colors: rw.colors, materials: rw.materials, patterns: rw.patterns, summary: `${rw.name} 컬렉션에서 본 색·소재·무늬예요.`, sources: rw.sources, fallback: false, via: 'runway', runway: rw.name, runwaySeen: rw.seen ?? '', searchError: trends.searchError };
  }
  return { ...trends, colors: join(trends.colors, rw.colors), materials: join(trends.materials, rw.materials), patterns: join(trends.patterns, rw.patterns),
    summary: `${trends.summary} (${rw.name} 참고)`, sources: [...(trends.sources ?? []), ...rw.sources], runway: rw.name, runwaySeen: rw.seen ?? '' };
}

/**
 * 서문시장 입고 트렌드: 최근 4주 안에 상인들이 새로 들인 원단의 색·소재·무늬를 많은 순으로 (2026-12-13)
 * 시장이 요즘 들이는 것 자체가 근거. 4주 안이 3개보다 적으면 가장 최근 12개.
 */
export function marketTrend(week, fabrics = [], days = 28) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(week))) return null;
  const end = new Date(Date.parse(`${week}T00:00:00Z`) + 2 * 86400_000).toISOString().slice(0, 10);
  const start = new Date(Date.parse(`${week}T00:00:00Z`) - days * 86400_000).toISOString().slice(0, 10);
  const ok = fabrics.filter((f) => f.addedAt && f.addedAt <= end && !f.soldOut && !f.hidden);
  let list = ok.filter((f) => f.addedAt >= start);
  if (list.length < 3) list = ok.sort((a, b) => b.addedAt.localeCompare(a.addedAt)).slice(0, 12);
  if (!list.length) return null;
  const top = (field) => {
    const n = new Map();
    for (const f of list) for (const v of new Set(f[field] ?? [])) if (!['무지', '솔리드', '민무늬'].includes(String(v).replace(/\s+/g, ''))) n.set(v, (n.get(v) ?? 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).map(([v]) => v).slice(0, 3);
  };
  return { colors: top('colors'), materials: top('materials'), patterns: top('patterns'), count: list.length };
}

/** 빈 칸(색·소재·무늬)을 시장 입고 트렌드로 채운다. 모두 비어 있던 날은 시장 입고만으로 */
export function withMarket(trends, mk) {
  if (!mk) return trends;
  const empty = (k) => !(trends[k] ?? []).length;
  if (trends.fallback) {
    return { colors: mk.colors, materials: mk.materials, patterns: mk.patterns, summary: `최근 서문시장에 새로 들어온 원단 ${mk.count}개에서 많이 보인 색·소재·무늬예요.`, sources: [], fallback: false, via: 'market', searchError: trends.searchError };
  }
  if (!['colors', 'materials', 'patterns'].some(empty)) return trends;
  return { ...trends, colors: empty('colors') ? mk.colors : trends.colors, materials: empty('materials') ? mk.materials : trends.materials, patterns: empty('patterns') ? mk.patterns : trends.patterns, market: true };
}

/**
 * 트렌드 찾기: AI 웹 검색 → 뉴스 → 서울패션위크·올해의 컬러(언제나 더함) → 빈 칸은 서문시장 입고 → 그래도 없을 때만 계절 기본값
 * (2026-12-13 사용자: 트렌드 배너에 계절 기본값은 되도록 안 넣기)
 */
export async function summarizeTrends(opts) {
  const t = await searchOrNews(opts);
  const rw = withRunway(t, opts.runway === undefined ? runwayFor(opts.week) : (opts.runway && runwayFor(opts.week, opts.runway)));
  return withMarket(rw, opts.fabrics?.length ? marketTrend(opts.week, opts.fabrics) : null);
}

async function searchOrNews({ ai, week, season, fetchFn = fetch, now, log = () => {} }) {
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
원단을 사서 직접 만드는 손님(아기 엄마, 소잉 취미층)에게 의미 있는 색, 소재, 무늬를 알려 주세요.
최근 패션위크 런웨이(서울패션위크 포함)에 많이 나온 색·소재·무늬와 올해의 컬러 발표도 함께 확인해 주세요. 지금 계절(${season.name})에 원단으로 쓰기 어려운 것은 빼 주세요. 기사·발표 몇 건만 읽으면 됩니다.`,
    });
  } catch (err) {
    return viaNews(explainError(err));
  }
  if (!found.sources.length || !found.text.trim()) return viaNews('검색 출처가 없는 답');
  // 검색은 됐는데 정리가 안 되면(무료 양 끝 등) 멈추지 않고 뉴스로 (2026-12-11 점검에서 찾음)
  let data;
  try { data = await askJson({
    ai,
    system: SUMMARY_SYSTEM,
    prompt: `아래 조사 내용에서 색, 소재, 무늬를 각각 3개까지 골라 한국어 단어로 적고, summary 에 한 문장으로 요약해 주세요.
조사 내용에 나온 것만 고르고, 없으면 비워 두세요(계절 기본값으로 채우지 않음). 소재는 원단 이름으로 적습니다.

[조사 내용]
${found.text}`,
    schema: TREND_SCHEMA,
    validate: checkTrendWords,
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
    if (t.via === 'runway') console.log(`⚠ 검색·뉴스 못 함 → 서울패션위크 컬렉션 단어 사용 (${t.searchError})`);
    if (t.via === 'market') console.log(`⚠ 검색·뉴스 못 함 → 서문시장 입고 원단에서 고름 (${t.searchError})`);
    console.log(`색: ${t.colors.join(', ')}\n소재: ${t.materials.join(', ')}\n무늬: ${t.patterns.join(', ')}\n요약: ${t.summary}`);
    if (t.sources.length) console.log('출처:');
    t.sources.forEach((s) => console.log(`- ${s.title} ${s.url}`));
  } catch (err) {
    console.error(explainError(err));
    process.exitCode = 1;
  }
}
