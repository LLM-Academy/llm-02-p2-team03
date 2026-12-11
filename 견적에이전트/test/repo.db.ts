// 실제 Supabase 프로젝트에 계약 테스트를 돌린다: npm run test:db  (.env에 SUPABASE_* 필요, db/001 적용과 db:seed 이후)
// npm test에는 들어가지 않는다(파일 이름이 .test.ts가 아니다).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { supabaseRepo } from '../src/repo/supabase.ts';
import { repoContract, contractRow } from './repo.contract.ts';
import { toRow } from '../src/repo/supabase.ts';

const need = ['SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'SUPABASE_PUBLISHABLE_KEY'] as const;
const missing = need.filter(k => !process.env[k]);
if (missing.length) {
  console.error(`test:db를 돌리려면 .env에 ${missing.join(', ')} 값이 있어야 해요.`);
  process.exit(1);
}
const url = process.env.SUPABASE_URL!;
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, process.env.SUPABASE_SECRET_KEY!, opts);

// 시연 데이터(S01~S05, P001~P018)와 겹치지 않는 번호. 테스트가 만든 줄은 매번 지운다.
const STORES = { a: 'ZT1', b: 'ZT2', none: 'ZT9' };
const IDS = { visible1: 'P9001', hidden1: 'P9002', visible2: 'P9003' };

async function cleanup(): Promise<void> {
  const stores = Object.values(STORES);
  const del = await admin.from('products').delete().in('store_id', stores);
  if (del.error) throw new Error(del.error.message);
  const del2 = await admin.from('stores').delete().in('id', stores);
  if (del2.error) throw new Error(del2.error.message);
}

// 계약 상태: 가게 a(보임 P9001, 숨김 P9002), 가게 b(보임 P9003). maxId는 P9003.
repoContract('supabase', async () => {
  await cleanup();
  const s = await admin.from('stores').insert([STORES.a, STORES.b, STORES.none].map(id => ({ id, name: id + ' (시험)', is_demo: true })));
  if (s.error) throw new Error(s.error.message);
  const p = await admin.from('products').insert([
    toRow(contractRow(IDS.visible1, STORES.a, { isDemo: true })),
    toRow(contractRow(IDS.hidden1, STORES.a, { status: 'hidden', isDemo: true })),
    toRow(contractRow(IDS.visible2, STORES.b, { isDemo: true })),
  ]);
  if (p.error) throw new Error(p.error.message);
  return { repo: supabaseRepo(admin), ids: IDS, maxId: 'P9003', stores: STORES, done: cleanup };
});

after(cleanup);

// 공개 열쇠: 상품은 읽히고 profiles는 비어 있어야 한다 (RLS)
test('supabase: 공개 열쇠로 시연 상품 18개가 읽히고 profiles는 0줄이다', async () => {
  const anon = createClient(url, process.env.SUPABASE_PUBLISHABLE_KEY!, opts);
  const prods = await anon.from('products').select('id').eq('is_demo', true).like('id', 'P0%');
  assert.equal(prods.error, null);
  assert.equal(prods.data?.length, 18);
  const prof = await anon.from('profiles').select('id');
  assert.equal(prof.error, null);
  assert.equal(prof.data?.length, 0);
  const write = await anon.from('products').update({ name: 'x' }).eq('id', 'P001').select();
  assert.equal(write.data?.length ?? 0, 0); // 쓰기 규칙이 없다
});
