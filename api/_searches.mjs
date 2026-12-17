// 손님이 검색한 원단 세기 (2026-12-17 사용자: "손님이 검색하는 걸 보고 6번 배너를"). api/hit.mjs 가 ?view=search 로 부른다.
// 가입한 계정으로 로그인한 사람의 검색만 센다 (2026-12-17 사용자). 견적 도우미도 로그인해야 쓸 수 있어 기준이 같다.
//   POST { q }  (로그인 열쇠와 함께) 사이트 검색창에서 찾은 말 → 아래 원단 이름에 있는 말만 센다
//   GET              최근 5주 원단별 검색 수 { weeks, rows } → 배너 에이전트(scripts/search_live.mjs)가 ⑥칸 단어를 고를 때 읽는다
// 적은 글은 남기지 않는다: 이름·전화번호를 잘못 적어도 저장되지 않게 원단 이름만 센다.
// 같은 사람이 같은 날 같은 원단을 여러 번 찾아도 한 번. 그걸 알아보려고 누구인지 알 수 없게 섞은 값만 이틀 둔다.
// 견적 도우미에서 찾은 소재(search_logs 표, 여기도 단어뿐)도 더한다. 표를 못 읽으면 검색창 것만.
import { createHash } from 'node:crypto';
import state from './_banner_state.cjs';

const WEEKS = 5, KEEP = 60 * 86400;
/** 세는 원단 이름. [이름, 같은 뜻의 다른 말…] — 긴 말부터 찾는다 */
const WORDS = [
  ['이중거즈'], ['울 혼방', '울혼방'], ['인조가죽', '비건레더', '레더'], ['시어서커'], ['코듀로이', '골덴', '코르덴'], ['옥스포드', '옥스퍼드'], ['샴브레이'], ['스웨이드'],
  ['플리스', '후리스'], ['플란넬'], ['뽀글이', '양털'], ['극세사'], ['캔버스'], ['레이온', '인견'], ['자카드'], ['아일렛'], ['방수천', '방수'], ['레이스'], ['트위드'],
  ['기모'], ['누빔', '누비', '퀼팅'], ['린넨', '리넨', '린낸'], ['거즈'], ['데님', '청지'], ['벨벳', '벨로아'], ['시폰', '쉬폰'], ['멜톤'], ['펠트'], ['노방', '오간자'], ['니트'],
  ['체크'], ['울', '모직'], ['면', '순면', '코튼'],
];
const PAIRS = WORDS.flatMap(([name, ...same]) => [name, ...same].map((w) => [w, name])).sort((a, b) => b[0].length - a[0].length);

/** 찾은 말 → 그 안의 원단 이름들 (최대 3개). 한 글자 이름은 낱말 전체가 같을 때만 */
export function fabricWords(text) {
  let rest = ` ${String(text ?? '').slice(0, 60).replace(/[^0-9A-Za-z가-힣 ]+/g, ' ').replace(/울 혼방/g, '울혼방')} `;
  const out = [];
  for (const [w, name] of PAIRS) {
    const hit = w.length > 1 ? rest.includes(w) : new RegExp(` ${w}(원단|천|감)? `).test(rest);
    if (!hit) continue;
    rest = w.length > 1 ? rest.split(w).join(' ') : rest;
    if (!out.includes(name)) out.push(name);
  }
  return out.slice(0, 3);
}

/** 오늘까지 7일씩 5묶음. 세기 시작하기 전의 빈 주는 뺀다(0번이라고 하지 않게) → { weeks: [첫날…], rows: [{ word, counts }] } */
export function weekly(byDay, today) {
  const weeks = Array.from({ length: WEEKS }, (_, i) => state.addDays(today, -7 * (WEEKS - i) + 1));
  const words = new Map();
  for (const [day, counts] of Object.entries(byDay)) {
    if (day > today) continue;
    const at = weeks.findLastIndex((w) => w <= day);
    if (at < 0) continue;
    for (const [word, n] of Object.entries(counts)) {
      if (!words.has(word)) words.set(word, Array(WEEKS).fill(0));
      words.get(word)[at] += Number(n) || 0;
    }
  }
  const rows = [...words].map(([word, counts]) => ({ word, counts }));
  const first = weeks.findIndex((_, i) => rows.some((r) => r.counts[i]));
  if (first < 0) return { weeks: [], rows: [] };
  return { weeks: weeks.slice(first), rows: rows.map((r) => ({ word: r.word, counts: r.counts.slice(first) })).sort((a, b) => b.counts.at(-1) - a.counts.at(-1)) };
}

/** deps = { redis, who(로그인 열쇠 → 사람 또는 null), call(Supabase 읽기), now } → { status, body } */
export async function handleSearch(input, { redis, who, call = null, now = () => new Date() }) {
  const today = state.kstDay(now());
  if (input.method === 'POST') {
    let b = input.body;
    if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = null; } }
    const me = await who(input.headers);
    if (!me) return { status: 401, body: { error: '로그인한 계정의 검색만 세요' } };
    const words = /bot|crawl|spider|headless|lighthouse/i.test(input.headers?.['user-agent'] || '') ? [] : fabricWords(b?.q);
    if (words.length) {
      const seen = `squs:${today}`, day = `squ:${today}`;
      const mark = (w) => createHash('sha256').update(`${today}|${me.id}|${w}`).digest('hex').slice(0, 20);
      const fresh = await redis([...words.map((w) => ['SADD', seen, mark(w)]), ['EXPIRE', seen, 2 * 86400]]);
      const add = words.filter((_, i) => Number(fresh[i]) === 1);
      if (add.length) await redis([...add.map((w) => ['HINCRBY', day, w, 1]), ['EXPIRE', day, KEEP]]);
    }
    return { status: 200, body: { ok: true } };
  }
  if (input.method !== 'GET') return { status: 405, body: { error: 'method' } };
  const days = Array.from({ length: WEEKS * 7 }, (_, i) => state.addDays(today, -i));
  const raw = await redis(days.map((d) => ['HGETALL', `squ:${d}`]));
  const byDay = {};
  const add = (day, word, n) => { const o = (byDay[day] ??= {}); o[word] = (o[word] || 0) + n; };
  raw.forEach((r, i) => { const a = Array.isArray(r) ? r : Object.entries(r || {}).flat(); for (let k = 0; k < a.length; k += 2) add(days[i], a[k], Number(a[k + 1]) || 0); });
  try {
    const logs = call ? await call(`/rest/v1/search_logs?kind=eq.material&searched_at=gte.${days.at(-1)}&select=word,searched_at&order=searched_at.desc&limit=1000`) : [];
    for (const l of logs || []) for (const w of fabricWords(l.word)) add(state.kstDay(l.searched_at), w, 1);
  } catch { /* 견적 도우미 기록을 못 읽어도 검색창 것은 준다 */ }
  return { status: 200, body: weekly(byDay, today) };
}
