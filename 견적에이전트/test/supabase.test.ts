import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseRepo, toRow, fromRow } from '../src/repo/supabase.ts';
import { supabaseAuth } from '../src/auth/auth.ts';
import { realDeps } from '../src/api/deps.ts';
import { contractRow } from './repo.contract.ts';

type Result = { data: unknown; error: { message: string; code?: string } | null };

/** select/eq/order/insert/update/maybeSingle/single만 흉내 내는 손으로 쓴 가짜. 부른 순서를 calls에 남긴다. */
function stubClient(results: Result[]) {
  const calls: { table: string; ops: [string, unknown[]][] }[] = [];
  const sb = {
    from(table: string) {
      const rec = { table, ops: [] as [string, unknown[]][] };
      calls.push(rec);
      const q: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'order', 'insert', 'update']) {
        q[m] = (...a: unknown[]) => { rec.ops.push([m, a]); return q; };
      }
      const finish = async () => results.shift() ?? { data: null, error: { message: '결과 없음' } };
      q.maybeSingle = finish; q.single = finish;
      q.then = (res: (r: Result) => unknown, rej: (e: unknown) => unknown) => finish().then(res, rej);
      return q;
    },
  };
  return { sb: sb as unknown as SupabaseClient, calls };
}

test('toRow/fromRow는 왕복해도 같고, DB 칸은 소문자와 밑줄이다', () => {
  const p = contractRow('P001', 'S01', {
    uses: ['옷'], pattern: '무지', fireproof: false, tags: ['a'], sources: { widthCm: '말' }, thumbPath: 't/x.png', isDemo: true,
  });
  const r = toRow(p);
  assert.equal(r.price_per_ma, 1000);
  assert.equal(r.store_id, 'S01');
  assert.equal(r.thumb_path, 't/x.png');
  assert.equal('pricePerMa' in r, false);
  assert.deepEqual(fromRow(r), p);
});
test('toRow는 없는 칸을 넣지 않고, fromRow는 null을 뺀다', () => {
  assert.deepEqual(toRow({ name: 'a' }), { name: 'a' });
  const back = fromRow({ ...toRow(contractRow('P001', 'S01')), pattern: null, uses: null });
  assert.equal('pattern' in back, false);
  assert.deepEqual(back.uses, []);
});

test('listProducts: 기본은 visible만, 가게로 거른다', async () => {
  const { sb, calls } = stubClient([{ data: [toRow(contractRow('P001', 'S01'))], error: null }]);
  const out = await supabaseRepo(sb).listProducts({ storeId: 'S01' });
  assert.deepEqual(out.map(p => p.id), ['P001']);
  const ops = calls[0].ops.map(([m, a]) => [m, ...a].join(':'));
  assert.ok(ops.includes('eq:status:visible'));
  assert.ok(ops.includes('eq:store_id:S01'));
});
test('listProducts: includeHidden이면 status로 거르지 않는다', async () => {
  const { sb, calls } = stubClient([{ data: [], error: null }]);
  await supabaseRepo(sb).listProducts({ includeHidden: true });
  assert.ok(!calls[0].ops.some(([m, a]) => m === 'eq' && a[0] === 'status'));
});
test('getProduct: 없으면 undefined, 오류는 던진다', async () => {
  assert.equal(await supabaseRepo(stubClient([{ data: null, error: null }]).sb).getProduct('P1'), undefined);
  await assert.rejects(supabaseRepo(stubClient([{ data: null, error: { message: '망가짐' } }]).sb).getProduct('P1'), /망가짐/);
});
test('insertProduct: 가장 큰 번호 다음 id로 넣는다', async () => {
  const { id: _i, createdAt: _c, ...draft } = contractRow('x', 'S01');
  const { sb, calls } = stubClient([
    { data: [{ id: 'P003' }, { id: 'P018' }, { id: 'P009' }], error: null },
    { data: toRow(contractRow('P019', 'S01')), error: null },
  ]);
  const p = await supabaseRepo(sb).insertProduct(draft);
  assert.equal(p.id, 'P019');
  const ins = calls[1].ops.find(([m]) => m === 'insert')!;
  assert.equal((ins[1][0] as { id: string }).id, 'P019');
  assert.equal('created_at' in (ins[1][0] as object), false);
});
test('insertProduct: 번호 충돌이면 다시 읽어 3번까지 시도하고, 그 밖의 오류는 바로 던진다', async () => {
  const { id: _i, createdAt: _c, ...draft } = contractRow('x', 'S01');
  const dup = { data: null, error: { message: 'dup', code: '23505' } };
  const ids = { data: [{ id: 'P001' }], error: null };
  const okRow = { data: toRow(contractRow('P002', 'S01')), error: null };
  assert.equal((await supabaseRepo(stubClient([ids, dup, ids, okRow]).sb).insertProduct(draft)).id, 'P002');
  await assert.rejects(supabaseRepo(stubClient([ids, dup, ids, dup, ids, dup]).sb).insertProduct(draft), /dup/);
  await assert.rejects(supabaseRepo(stubClient([ids, { data: null, error: { message: '권한 없음', code: '42501' } }]).sb).insertProduct(draft), /권한 없음/);
});
test('updateProduct: id와 store_id 둘 다로 거르고, 안 맞으면 undefined', async () => {
  const { sb, calls } = stubClient([{ data: null, error: null }]);
  assert.equal(await supabaseRepo(sb).updateProduct('P001', 'S99', { name: 'x', id: 'P777', storeId: 'S01' }), undefined);
  const ops = calls[0].ops;
  assert.ok(ops.some(([m, a]) => m === 'eq' && a[0] === 'id' && a[1] === 'P001'));
  assert.ok(ops.some(([m, a]) => m === 'eq' && a[0] === 'store_id' && a[1] === 'S99'));
  const upd = ops.find(([m]) => m === 'update')![1][0] as Record<string, unknown>;
  assert.deepEqual(upd, { name: 'x' }); // id·가게는 못 바꾼다
});
test('updateProduct: 고친 줄을 돌려주고, 오류는 던진다', async () => {
  const hit = stubClient([{ data: toRow(contractRow('P001', 'S01', { name: '새' })), error: null }]);
  assert.equal((await supabaseRepo(hit.sb).updateProduct('P001', 'S01', { name: '새' }))?.name, '새');
  await assert.rejects(supabaseRepo(stubClient([{ data: null, error: { message: '망가짐' } }]).sb).updateProduct('P001', 'S01', { name: 'x' }), /망가짐/);
});

function storageStub(result: Result) {
  const seen: string[] = [];
  const sb = { storage: { from: (bucket: string) => ({ createSignedUploadUrl: async (path: string) => { seen.push(bucket, path); return result; } }) } };
  return { sb: sb as unknown as SupabaseClient, seen };
}
test('thumbUploadUrl: thumbs 통에서 서명 주소를 만들어 돌려준다', async () => {
  const { sb, seen } = storageStub({ data: { signedUrl: 'https://x/u', token: 'tk', path: 'S01/a.png' }, error: null });
  assert.deepEqual(await supabaseRepo(sb).thumbUploadUrl('S01/a.png'), { uploadUrl: 'https://x/u', token: 'tk' });
  assert.deepEqual(seen, ['thumbs', 'S01/a.png']);
});
test('thumbUploadUrl: 저장소 오류는 던진다', async () => {
  await assert.rejects(supabaseRepo(storageStub({ data: null, error: { message: '통 없음' } }).sb).thumbUploadUrl('S01/a.png'), /통 없음/);
});

function authStub(getUser: Result, profile: Result) {
  const seen: string[] = [];
  const sb = {
    auth: { getUser: async (t: string) => { seen.push(t); return getUser; } },
    from: (table: string) => {
      assert.equal(table, 'profiles');
      const q: Record<string, unknown> = {};
      q.select = () => q; q.eq = () => q; q.maybeSingle = async () => profile;
      return q;
    },
  };
  return { sb: sb as unknown as SupabaseClient, seen };
}
test('supabaseAuth: 확인된 회원은 profiles의 역할·가게·이름으로 돌려준다', async () => {
  const { sb, seen } = authStub(
    { data: { user: { id: 'u1' } }, error: null },
    { data: { role: 'merchant', store_id: 'S01', name: '한올' }, error: null });
  assert.deepEqual(await supabaseAuth(sb).verify('tok'), { id: 'u1', role: 'merchant', storeId: 'S01', name: '한올' });
  assert.deepEqual(seen, ['tok']);
});
test('supabaseAuth: 손님은 storeId가 없다', async () => {
  const { sb } = authStub({ data: { user: { id: 'u2' } }, error: null }, { data: { role: 'customer', store_id: null, name: '민' }, error: null });
  assert.deepEqual(await supabaseAuth(sb).verify('tok'), { id: 'u2', role: 'customer', name: '민' });
});
test('supabaseAuth: 토큰 없음·확인 오류·회원 없음·profiles 없음은 모두 null', async () => {
  const noProfile: Result = { data: null, error: null };
  assert.equal(await supabaseAuth(authStub({ data: { user: { id: 'u' } }, error: null }, noProfile).sb).verify(undefined), null);
  assert.equal(await supabaseAuth(authStub({ data: { user: null }, error: { message: 'bad jwt' } }, noProfile).sb).verify('t'), null);
  assert.equal(await supabaseAuth(authStub({ data: { user: null }, error: null }, noProfile).sb).verify('t'), null);
  assert.equal(await supabaseAuth(authStub({ data: { user: { id: 'u' } }, error: null }, noProfile).sb).verify('t'), null);
});
test('supabaseAuth: profiles를 읽다 난 오류는 삼키지 않고 던진다', async () => {
  const { sb } = authStub({ data: { user: { id: 'u' } }, error: null }, { data: null, error: { message: 'db 죽음' } });
  await assert.rejects(supabaseAuth(sb).verify('t'), /db 죽음/);
});

test('realDeps: SUPABASE_URL과 SUPABASE_SECRET_KEY가 둘 다 있을 때만 Supabase 판을 쓴다', () => {
  const env = { SUPABASE_URL: 'http://localhost:54321', SUPABASE_SECRET_KEY: 'dummy-key' };
  const real = realDeps(env);
  assert.doesNotThrow(() => { void real.repo.listProducts; void real.auth.verify; });
  for (const partial of [{}, { SUPABASE_URL: env.SUPABASE_URL }, { SUPABASE_SECRET_KEY: env.SUPABASE_SECRET_KEY }]) {
    const d = realDeps(partial);
    assert.throws(() => d.repo.listProducts, /서버 설정/);
    assert.throws(() => d.auth.verify, /서버 설정/);
  }
});
