// 시연 데이터를 Supabase에 넣는다: npm run db:seed  (두 번 돌려도 같은 결과 — upsert)
// 가게 5곳, 상품 18개, 상인 계정 s01~s05@keunjang.test. 비밀번호는 환경 변수에서만 읽는다.
import { readFile } from 'node:fs/promises';
import { createClient } from '@supabase/supabase-js';
import { toRow } from '../src/repo/supabase.ts';
import type { ProductRow } from '../src/types.ts';

const need = ['SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'SEED_MERCHANT_PASSWORD'] as const;
const missing = need.filter(k => !process.env[k]);
if (missing.length) {
  console.error(`db:seed를 돌릴 수 없어요. .env에 ${missing.join(', ')} 값을 먼저 넣어 주세요.`);
  process.exit(1);
}

const sb = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const password = process.env.SEED_MERCHANT_PASSWORD!;
const read = async <T>(f: string): Promise<T> =>
  JSON.parse(await readFile(new URL(`../../웹사이트/data/${f}`, import.meta.url), 'utf8')) as T;
const ok = <T extends { error: { message: string } | null }>(what: string, r: T): T => {
  if (r.error) { console.error(`${what} 실패: ${r.error.message}`); process.exit(1); }
  return r;
};

const stores = await read<{ id: string; name: string; intro: string; mainMaterials: string[] }[]>('stores.json');
ok('가게 넣기', await sb.from('stores').upsert(
  stores.map(s => ({ id: s.id, name: s.name, intro: s.intro, main_materials: s.mainMaterials, is_demo: true })),
));

const products = await read<ProductRow[]>('products.json');
ok('상품 넣기', await sb.from('products').upsert(
  products.map(p => {
    const { createdAt: _c, ...rest } = toRow({ ...p, inStock: true, status: 'visible', isDemo: true });
    return rest;
  }),
));

// 상인 계정: 이미 있으면 비밀번호를 맞추고, 없으면 만든다. 그 뒤 profiles를 merchant + 가게 번호로 고친다.
const existing = new Map<string, string>();
for (let page = 1; ; page++) {
  const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 200 });
  if (error) { console.error(`회원 목록 읽기 실패: ${error.message}`); process.exit(1); }
  for (const u of data.users) if (u.email) existing.set(u.email, u.id);
  if (data.users.length < 200) break;
}
for (const s of stores) {
  const email = `${s.id.toLowerCase()}@keunjang.test`;
  let id = existing.get(email);
  if (id) {
    ok(`${email} 갱신`, await sb.auth.admin.updateUserById(id, { password, email_confirm: true }));
  } else {
    const r = ok(`${email} 만들기`, await sb.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name: s.name } }));
    id = r.data.user!.id;
  }
  ok(`${email} 프로필`, await sb.from('profiles').upsert({ id, role: 'merchant', store_id: s.id, name: s.name }));
}
console.log(`가게 ${stores.length}, 상품 ${products.length}, 상인 ${stores.length}명을 넣었어요.`);
