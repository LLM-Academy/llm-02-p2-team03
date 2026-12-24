// 손님이 검색한 원단 세기 (2026-12-17 사용자: "손님이 검색하는 걸 보고 6번 배너를"). api/hit.mjs 가 ?view=search 로 부른다.
// 가입한 계정으로 로그인한 사람의 검색만 센다 (2026-12-17 사용자). 견적 도우미도 로그인해야 쓸 수 있어 기준이 같다.
//   POST { q }  (로그인 열쇠와 함께) 사이트 검색창에서 찾은 말 → 아래 원단 이름에 있는 말만 센다
//   GET              최근 5주 원단별 검색 수 { weeks, rows } → 배너 에이전트(scripts/search_live.mjs)가 ⑥칸 단어를 고를 때 읽는다
// 적은 글은 남기지 않는다: 이름·전화번호를 잘못 적어도 저장되지 않게 원단 이름만 센다.
// 같은 사람이 같은 원단을 여러 번 찾으면 찾을 때마다 센다 (2026-12-17 사용자. 견적 도우미도 물어볼 때마다 센다).
//   GET &me=1 (로그인 열쇠와 함께)  내가 많이 찾은 원단 { mine: [{ word, count }] } → 첫 화면 ⑥칸을 사람마다 다르게 (2026-12-17 사용자)
//     topics: [{ slot, word, count }] 은 '아기'·'크리스마스' 같은 주제 말 → 내 배너 순서
//     계정마다 원단 이름·주제 말과 횟수만 60일 둔다(squme:{계정}). 견적 도우미에서 물은 것은 내 대화(chat_sessions)에서 그때그때 센다.
//     최근 60일 내 주문(orders·order_items, 취소 빼고)의 원단도 더한다 (2026-12-24). 주문으로 센 횟수는 ordered 로 따로 알려 준다.
// 견적 도우미에서 찾은 소재(search_logs 표, 여기도 단어뿐)도 더한다. 표를 못 읽으면 검색창 것만.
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

/** 배너 주제 말 (2026-12-17 사용자: "아기 관련 원단을 많이 찾으면 아기 배너가 앞으로"). [배너 칸, 이름, 찾는 말] — 내 배너 순서에만 쓴다 */
const TOPICS = [
  ['baby', '아기', /아기|아가|신생아|유아|베이비|배냇|기저귀|속싸개|겉싸개|턱받이|출산|임산부/],
  ['diy', '만들기', /diy|만들기|파우치|에코백|퀼트|소품|미싱|재봉|바느질/i],
  ['trend', '트렌드', /트렌드|유행|패션|코디/],
  ['new', '새 원단', /신상|신제품|새 ?원단|새로 들어온|새로 나온|입고/],
  ['season', '겨울', /겨울|방한/], ['season', '봄', /(^|[^가-힣])봄/], ['season', '여름', /여름/], ['season', '가을', /가을/],
  ['holiday', '크리스마스', /크리스마스|성탄/], ['holiday', '설날', /설날|(^|[^가-힣])설빔/], ['holiday', '추석', /추석|한가위/], ['holiday', '할로윈', /할로윈|핼러윈/],
  ['holiday', '발렌타인', /발렌타인|밸런타인/], ['holiday', '졸업', /졸업/], ['holiday', '입학', /입학/], ['holiday', '어린이날', /어린이날/], ['holiday', '어버이날', /어버이날/],
];
const topicWords = (text) => { const t = String(text ?? '').slice(0, 60); return TOPICS.filter(([, , re]) => re.test(t)).map(([, word]) => word); };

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

const mineKey = (id) => `squme:${id}`;
const obj = (r) => (Array.isArray(r) ? Object.fromEntries(r.flatMap((k, i) => (i % 2 ? [] : [[k, r[i + 1]]]))) : r || {});

/** 내가 많이 찾은 원단: 검색창(Redis) + 견적 도우미에서 내가 쓴 말. 많이 찾은 것부터, 같으면 최근에 찾은 것부터 */
export async function myWords(me, { redis, call = null, since }) {
  const saved = obj((await redis([['HGETALL', mineKey(me.id)]]))[0]);
  const all = new Map();
  const add = (word, n, at) => { const x = all.get(word) ?? { word, count: 0, at: 0 }; x.count += n; x.at = Math.max(x.at, at || 0); all.set(word, x); };
  for (const [k, v] of Object.entries(saved)) if (!k.startsWith('@')) add(k, Number(v) || 0, Number(saved[`@${k}`])); // 주제 말은 앞에 # 이 붙어 있다
  try {
    const chats = call ? await call(`/rest/v1/chat_sessions?user_id=eq.${encodeURIComponent(me.id)}&updated_at=gte.${since}&select=messages,updated_at&order=updated_at.desc&limit=30`) : [];
    for (const c of chats || []) for (const m of Array.isArray(c.messages) ? c.messages : []) {
      if (m?.role !== 'user' || typeof m.content !== 'string') continue;
      const said = m.content.replace(/^이 원단으로 볼게요: [^.]*\.?/, ''); // 단추로 고른 원단 이름은 찾은 말이 아니다
      for (const w of [...fabricWords(said), ...topicWords(said).map((t) => `#${t}`)]) add(w, 1, Date.parse(c.updated_at));
    }
  } catch { /* 대화를 못 읽어도 검색창 것은 준다 */ }
  // 내가 주문한 원단도 센다 (2026-12-24 사용자: "주문기록도 쓰게 만들어줘"). 취소한 주문은 빼고, 주문 줄 하나를 한 번으로.
  // 원단 이름은 주문 줄의 상품 이름과 그 상품의 소재에서 뽑는다. 못 읽으면 검색한 것만.
  const ordered = new Map(); // 원단 이름·주제 말 → 주문 횟수 (이유 칸에 '3번 찾고 1번 주문'으로 보여 준다)
  try {
    const orders = call ? await call(`/rest/v1/orders?user_id=eq.${encodeURIComponent(me.id)}&status=neq.cancelled&created_at=gte.${since}&select=created_at,order_items(product_id,product_name)&order=created_at.desc&limit=30`) : [];
    const lines = (orders || []).flatMap((o) => (Array.isArray(o?.order_items) ? o.order_items.map((it) => ({ ...it, at: Date.parse(o.created_at) })) : []));
    const ids = [...new Set(lines.map((l) => l.product_id).filter((id) => typeof id === 'string' && id))];
    let material = {};
    if (ids.length) {
      try {
        const rows = await call(`/rest/v1/products?id=in.(${ids.map((id) => `"${encodeURIComponent(id)}"`).join(',')})&select=id,material`);
        material = Object.fromEntries((rows || []).map((r) => [r.id, r.material || '']));
      } catch { /* 소재를 못 읽으면 상품 이름만 */ }
    }
    for (const l of lines) {
      const text = `${l.product_name || ''} ${material[l.product_id] || ''}`;
      for (const w of [...fabricWords(text), ...topicWords(l.product_name).map((t) => `#${t}`)]) {
        add(w, 1, l.at);
        ordered.set(w, (ordered.get(w) || 0) + 1);
      }
    }
  } catch { /* 주문을 못 읽어도 검색한 것은 준다 */ }
  const top = [...all.values()].filter((x) => x.count > 0).sort((a, b) => b.count - a.count || b.at - a.at);
  const withOrders = (x, out) => (ordered.get(x.word) ? { ...out, ordered: ordered.get(x.word) } : out);
  return {
    mine: top.filter((x) => !x.word.startsWith('#')).slice(0, 5).map((x) => withOrders(x, { word: x.word, count: x.count })),
    topics: top.filter((x) => x.word.startsWith('#')).slice(0, 5).map((x) => withOrders(x, { slot: (TOPICS.find(([, n]) => n === x.word.slice(1)) || [])[0], word: x.word.slice(1), count: x.count })),
  };
}
/** 탈퇴할 때 */
export const forgetSearches = (me, { redis }) => redis([['DEL', mineKey(me.id)]]);

/** deps = { redis, who(로그인 열쇠 → 사람 또는 null), call(Supabase 읽기), now } → { status, body } */
export async function handleSearch(input, { redis, who, call = null, now = () => new Date() }) {
  const today = state.kstDay(now());
  if (input.method === 'POST') {
    let b = input.body;
    if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = null; } }
    const me = await who(input.headers);
    if (!me) return { status: 401, body: { error: '로그인한 계정의 검색만 세요' } };
    const words = /bot|crawl|spider|headless|lighthouse/i.test(input.headers?.['user-agent'] || '') ? [] : fabricWords(b?.q);
    const topics = /bot|crawl|spider|headless|lighthouse/i.test(input.headers?.['user-agent'] || '') ? [] : topicWords(b?.q);
    if (words.length || topics.length) {
      const day = `squ:${today}`, mine = mineKey(me.id);
      await redis([...words.map((w) => ['HINCRBY', day, w, 1]), ...[...words, ...topics.map((t) => `#${t}`)].flatMap((w) => [['HINCRBY', mine, w, 1], ['HSET', mine, `@${w}`, String(now().getTime())]]), ['EXPIRE', day, KEEP], ['EXPIRE', mine, KEEP]]);
    }
    return { status: 200, body: { ok: true } };
  }
  if (input.method !== 'GET') return { status: 405, body: { error: 'method' } };
  if (new URL(input.url || '/', 'http://x').searchParams.get('me')) {
    const me = await who(input.headers);
    if (!me) return { status: 401, body: { error: '로그인이 필요해요' } };
    return { status: 200, body: await myWords(me, { redis, call, since: state.addDays(today, -60) }) };
  }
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
