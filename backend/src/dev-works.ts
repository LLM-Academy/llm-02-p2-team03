// 로컬 개발 서버의 하트·댓글(/api/hit?view=works). 규칙은 배포와 같은 api/_works.mjs 를 그대로 쓴다.
// Redis 설정이 없으면 메모리에 잠깐 저장한다(서버를 끄면 사라짐). 방문자 수는 로컬에서 세지 않는다.
// @ts-ignore 타입 선언이 없는 .mjs
import { handleWorks, supabaseUser } from '../../api/_works.mjs';
// @ts-ignore 타입 선언이 없는 .mjs
import { redis, hasRedis } from '../../api/_redis.mjs';
// @ts-ignore 타입 선언이 없는 .mjs
import { supabasePhotos } from '../../api/ads.mjs';

/** _works.mjs 가 쓰는 명령만 아는 작은 Redis */
export function memoryRedis() {
  const sets = new Map<string, Set<string>>();
  const hashes = new Map<string, Map<string, string>>();
  const nums = new Map<string, { n: number; until: number }>();
  const texts = new Map<string, string>();
  const S = (k: string) => sets.get(k) ?? sets.set(k, new Set()).get(k)!;
  const H = (k: string) => hashes.get(k) ?? hashes.set(k, new Map()).get(k)!;
  const run: Record<string, (...a: string[]) => unknown> = {
    ECHO: v => v,
    SADD: (k, v) => { const had = S(k).has(v); S(k).add(v); return had ? 0 : 1; },
    SREM: (k, v) => (S(k).delete(v) ? 1 : 0),
    SCARD: k => S(k).size,
    SISMEMBER: (k, v) => (S(k).has(v) ? 1 : 0),
    HSET: (k, f, v) => { const had = H(k).has(f); H(k).set(f, v); return had ? 0 : 1; },
    HINCRBY: (k, f, n) => { const v = Number(H(k).get(f) ?? 0) + Number(n); H(k).set(f, String(v)); return v; },
    EXPIRE: () => 1,
    HGET: (k, f) => H(k).get(f) ?? null,
    HDEL: (k, f) => (H(k).delete(f) ? 1 : 0),
    HLEN: k => H(k).size,
    HGETALL: k => [...H(k)].flat(),
    GET: k => texts.get(k) ?? null,
    DEL: k => [texts, sets, hashes, nums].map(m => m.delete(k)).some(Boolean) ? 1 : 0,
    // SET 키 값, 또는 SET 키 값 EX 초 NX 모양만
    SET: (k, v, ex, sec) => {
      if (!ex) { texts.set(k, v); return 'OK'; }
      const old = nums.get(k);
      if (old && old.until > Date.now()) return null;
      nums.set(k, { n: Number(v), until: Date.now() + Number(sec) * 1000 });
      return 'OK';
    },
    INCR: k => { const x = nums.get(k) ?? { n: 0, until: Infinity }; x.n += 1; nums.set(k, x); return x.n; },
  };
  return async (commands: string[][]) => commands.map(([name, ...args]) => run[name](...args));
}

const memory = memoryRedis();

export async function devHit(req: any, res: any) {
  if (req.query.view !== 'works') { res.status(204).end(); return; }
  res.setHeader('Cache-Control', 'no-store');
  try {
    const out = await handleWorks({ method: req.method, body: req.body, headers: req.headers }, { redis: hasRedis() ? redis : memory, user: supabaseUser, photos: supabasePhotos({ folder: 'works' }) });
    res.status(out.status).json(out.body);
  } catch { res.status(503).json({ error: '지금은 하트·댓글을 저장하지 못해요. 잠시 뒤 다시 해 주세요' }); }
}
