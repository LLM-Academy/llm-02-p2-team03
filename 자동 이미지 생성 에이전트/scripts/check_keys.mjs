// 열쇠 5개가 맞는지 한 번씩 불러 본다. 열쇠 값은 절대 출력하지 않고 ✅/❌ 와 상태 번호만.
// 실행: `npm run check-keys` (내 컴퓨터는 .env, GitHub 에서는 Secrets 를 쓴다)
import { loadEnv } from './lib.mjs';

loadEnv();
const env = process.env;
const scrub = (s) => [env.GEMINI_API_KEY, env.DATA_GO_KR_KEY, env.PIXABAY_API_KEY, env.CLOUDFLARE_API_TOKEN]
  .filter(Boolean).reduce((t, k) => t.split(k).join('***'), String(s));

async function check(name, need, fn) {
  if (need.some((k) => !env[k])) return { name, ok: false, note: `${need.filter((k) => !env[k]).join(', ')} 가 비어 있어요` };
  try { return { name, ...(await fn()) }; } catch (err) { return { name, ok: false, note: scrub(err.message).slice(0, 120) }; }
}

const results = await Promise.all([
  check('GEMINI_API_KEY (배너 글)', ['GEMINI_API_KEY'], async () => {
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', { headers: { 'x-goog-api-key': env.GEMINI_API_KEY } });
    return { ok: r.ok, note: `상태 ${r.status}` };
  }),
  check('DATA_GO_KR_KEY (공휴일)', ['DATA_GO_KR_KEY'], async () => {
    const k = env.DATA_GO_KR_KEY.includes('%') ? env.DATA_GO_KR_KEY : encodeURIComponent(env.DATA_GO_KR_KEY);
    const r = await fetch(`https://apis.data.go.kr/B090041/openapi/service/SpcdeInfoService/getRestDeInfo?serviceKey=${k}&solYear=2027&solMonth=01&_type=json`);
    const text = await r.text();
    const code = text.match(/"resultCode"\s*:\s*"(\d+)"/)?.[1] ?? text.match(/<resultCode>(\d+)</)?.[1] ?? text.match(/<returnReasonCode>(\d+)</)?.[1];
    return { ok: r.ok && code === '00', note: `상태 ${r.status} · 결과 코드 ${code ?? '없음'}` };
  }),
  check('PIXABAY_API_KEY (차선책 사진)', ['PIXABAY_API_KEY'], async () => {
    const r = await fetch(`https://pixabay.com/api/?key=${encodeURIComponent(env.PIXABAY_API_KEY)}&q=fabric&per_page=3`);
    return { ok: r.ok, note: `상태 ${r.status}` };
  }),
  check('CLOUDFLARE 계정·열쇠 (그림 AI)', ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN'], async () => {
    const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/ai/models/search?per_page=1`, { headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` } });
    return { ok: r.ok, note: `상태 ${r.status}` };
  }),
  check('CLOUDFLARE 계정·열쇠 (웹 올리기 Pages)', ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN'], async () => {
    const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/pages/projects`, { headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` } });
    return { ok: r.ok, note: `상태 ${r.status}` };
  }),
]);

for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.name} — ${r.note}`);
// 값 대신 글자 수만 보여 준다 (계정 번호 32, Cloudflare 열쇠는 보통 40~53)
console.log(`\n글자 수 · 계정 번호 ${env.CLOUDFLARE_ACCOUNT_ID?.length ?? 0} · Cloudflare 열쇠 ${env.CLOUDFLARE_API_TOKEN?.length ?? 0}`);
const bad = results.filter((r) => !r.ok).length;
console.log(bad ? `\n${bad}개가 안 돼요.` : '\n모두 맞아요.');
process.exitCode = bad ? 1 : 0;
