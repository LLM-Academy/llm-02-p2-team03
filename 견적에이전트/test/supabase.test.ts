import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { DuplicateQuoteForSession, SessionConflict } from '../src/repo/repo.ts';
import { supabaseRepo, toRow, fromRow, quoteToRow, quoteFromRow, sessionToRow, sessionFromRow } from '../src/repo/supabase.ts';
import { supabaseAuth } from '../src/auth/auth.ts';
import { realDeps } from '../src/api/deps.ts';
import { contractRow, contractQuote } from './repo.contract.ts';
import { newSession, type Session } from '../src/agent/session.ts';
import type { QuoteRequest } from '../src/quote/transitions.ts';

type Result = { data: unknown; error: { message: string; code?: string } | null };

/** select/eq/neq/is/or/order/insert/update/maybeSingle/single만 흉내 내는 손으로 쓴 가짜. 부른 순서를 calls에 남긴다. */
function stubClient(results: Result[]) {
  const calls: { table: string; ops: [string, unknown[]][] }[] = [];
  const sb = {
    from(table: string) {
      const rec = { table, ops: [] as [string, unknown[]][] };
      calls.push(rec);
      const q: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'neq', 'is', 'or', 'order', 'insert', 'update']) {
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

// ───────── 견적·세션·검색 기록 (Task 10) ─────────

const opsOf = (call: { ops: [string, unknown[]][] }) => call.ops.map(([m, a]) => [m, ...a.map(x => JSON.stringify(x))].join(':'));

const fullQuote = (): QuoteRequest => contractQuote('QAB234', {
  orderId: 'O1', merchant: { kind: 'counter', buyMa: 3, pricePerMa: 4500, reason: '재고 부족', memo: '내일', readyIn: '2일' },
  final: { buyMa: 3, pricePerMa: 4500, amount: 13500, readyIn: '2일' }, status: 'countered', direct: true, belowMin: true,
  inputs: { type: 'curtain', item: '커튼', windowWidthCm: 150, windowHeightCm: 200, pleat: '풍성' },
});

test('quoteToRow/quoteFromRow: 모두 채워도, 최소한이어도 왕복하면 같다 (빈 칸은 null이 아니라 undefined)', () => {
  const full = fullQuote();
  assert.deepEqual(quoteFromRow(quoteToRow(full)), full);
  const min = contractQuote('QMIN234');
  const row = quoteToRow(min);
  assert.equal(row.order_id, null);               // 갱신할 때 비워지도록 null을 보낸다
  assert.equal(row.merchant_response, null);
  assert.equal(row.final, null);
  const back = quoteFromRow(row);
  assert.deepEqual(back, min);
  for (const k of ['orderId', 'merchant', 'final']) assert.equal(k in back, false);
});
test('quoteToRow: DB 칸은 소문자와 밑줄이다', () => {
  const r = quoteToRow(fullQuote());
  assert.equal(r.price_per_ma, 5000);
  assert.equal(r.merchant_response !== null, true);
  assert.equal(r.requested_at, '2026-12-15T01:00:00.000Z');
  assert.equal('pricePerMa' in r, false);
});
test('quoteFromRow: DB가 돌려주는 시각(+00:00)도 ISO(Z)로 맞춘다', () => {
  const row = { ...quoteToRow(contractQuote('Q1')), requested_at: '2026-12-15T01:00:00+00:00' };
  assert.equal(quoteFromRow(row).requestedAt, '2026-12-15T01:00:00.000Z');
});

const fullSession = (): Session => ({
  ...newSession('11111111-1111-4111-8111-111111111111', 'u1', new Date('2026-12-11T00:00:00Z')),
  title: '아기 원피스', quoteRequestId: 'QAB234', itemText: '아기 원피스', selectedProductIds: ['P001', 'P002'], askedOnce: true,
  conditions: { materials: ['면'] } as Session['conditions'],
  excluded: { P003: '품절' },
  pendingInputs: { type: 'clothes', item: '아기 원피스' },
  confirmedInputs: { type: 'clothes', item: '아기 원피스', size: 90, count: 1 },
  messages: [{ role: 'user', content: '안녕' }, { role: 'assistant', content: [{ type: 'text', text: 'x' }] }],
});

test('sessionToRow/sessionFromRow: 모두 채워도, 최소한이어도 왕복하면 같다', () => {
  const full = fullSession();
  assert.deepEqual(sessionFromRow(sessionToRow(full)), full);
  const min = newSession('22222222-2222-4222-8222-222222222222', 'u1', new Date('2026-12-11T00:00:00Z'));
  const row = sessionToRow(min);
  assert.equal(row.quote_request_id, null);
  const back = sessionFromRow(row);
  assert.deepEqual(back, min);
  for (const k of ['quoteRequestId', 'itemText', 'conditions', 'pendingInputs', 'confirmedInputs']) assert.equal(k in back, false);
});
test('sessionToRow: 찾고 정렬하는 칸은 따로, 나머지는 state와 messages JSON에 둔다', () => {
  const r = sessionToRow(fullSession());
  assert.equal(r.user_id, 'u1');
  assert.equal(r.title, '아기 원피스');
  assert.equal(r.quote_request_id, 'QAB234');
  assert.equal(r.updated_at, '2026-12-11T00:00:00.000Z');
  assert.deepEqual(Object.keys(r.state as object).sort(), ['askedOnce', 'conditions', 'confirmedInputs', 'excluded', 'itemText', 'pendingInputs', 'selectedProductIds']);
  assert.equal((r.messages as unknown[]).length, 2);
});

test('insertQuote: quote_requests에 넣고, 대화별 중복이 아닌 오류(같은 id 23505 포함)는 그대로 던진다', async () => {
  const q = contractQuote('Q1');
  const ok = stubClient([{ data: null, error: null }]);
  await supabaseRepo(ok.sb).insertQuote(q);
  assert.equal(ok.calls[0].table, 'quote_requests');
  assert.deepEqual(ok.calls[0].ops[0], ['insert', [quoteToRow(q)]]);
  const pkey = { data: null, error: { message: 'duplicate key value violates unique constraint "quote_requests_pkey"', code: '23505' } };
  const idDup = stubClient([pkey]);
  await assert.rejects(supabaseRepo(idDup.sb).insertQuote(q), (e: unknown) => !(e instanceof DuplicateQuoteForSession) && /quote_requests_pkey/.test(String(e)));
  assert.equal(idDup.calls.length, 1);
  await assert.rejects(supabaseRepo(stubClient([{ data: null, error: { message: '망가짐' } }]).sb).insertQuote(q), /망가짐/);
});
test('insertQuote: 대화별 유일 제약(quote_requests_session_id_key)에 걸리면 DuplicateQuoteForSession', async () => {
  const q = contractQuote('Q1');
  const bySession = stubClient([{ data: null, error: { message: 'duplicate key value violates unique constraint "quote_requests_session_id_key"', code: '23505' } }]);
  await assert.rejects(supabaseRepo(bySession.sb).insertQuote(q), DuplicateQuoteForSession);
  assert.equal(bySession.calls.length, 1);
  // 제약 이름이 details에만 있어도 알아본다
  await assert.rejects(supabaseRepo(stubClient([{ data: null, error: { message: 'dup', details: 'Key (session_id)=(x) already exists. constraint quote_requests_session_id_key', code: '23505' } as never }]).sb).insertQuote(q), DuplicateQuoteForSession);
});
test('insertQuote: 23505인데 제약 이름이 없으면 대화 번호로 한 번 읽어서 가린다', async () => {
  const q = contractQuote('Q1', { sessionId: 'sess1' });
  const other = stubClient([{ data: null, error: { message: 'dup', code: '23505' } }, { data: [{ id: 'Q9' }], error: null }]);
  await assert.rejects(supabaseRepo(other.sb).insertQuote(q), DuplicateQuoteForSession);
  assert.deepEqual(opsOf(other.calls[1]), ['select:"id"', 'eq:"session_id":"sess1"', 'neq:"id":"Q1"']);
  const none = stubClient([{ data: null, error: { message: 'dup', code: '23505' } }, { data: [], error: null }]);
  await assert.rejects(supabaseRepo(none.sb).insertQuote(q), (e: unknown) => !(e instanceof DuplicateQuoteForSession) && /dup/.test(String(e)));
});
test('getQuote: id로 한 줄 읽고, 없으면 undefined, 오류는 던진다', async () => {
  const q = fullQuote();
  const hit = stubClient([{ data: quoteToRow(q), error: null }]);
  assert.deepEqual(await supabaseRepo(hit.sb).getQuote(q.id), q);
  assert.deepEqual(opsOf(hit.calls[0]), ['select:"*"', `eq:"id":"${q.id}"`]);
  assert.equal(await supabaseRepo(stubClient([{ data: null, error: null }]).sb).getQuote('Q404'), undefined);
  await assert.rejects(supabaseRepo(stubClient([{ data: null, error: { message: '망가짐' } }]).sb).getQuote('Q1'), /망가짐/);
});
test('listQuotes: undefined가 아닌 필터만 걸고, 요청 시각 내림차순 다음 id 내림차순으로 정렬한다', async () => {
  const none = stubClient([{ data: [], error: null }]);
  await supabaseRepo(none.sb).listQuotes({});
  assert.deepEqual(opsOf(none.calls[0]), ['select:"*"', 'order:"requested_at":{"ascending":false}', 'order:"id":{"ascending":false}']);
  const both = stubClient([{ data: [quoteToRow(contractQuote('Q1'))], error: null }]);
  const out = await supabaseRepo(both.sb).listQuotes({ userId: 'u1', storeId: 'S01' });
  assert.deepEqual(out.map(q => q.id), ['Q1']);
  assert.deepEqual(opsOf(both.calls[0]).slice(0, 3), ['select:"*"', 'eq:"user_id":"u1"', 'eq:"store_id":"S01"']);
  const one = stubClient([{ data: [], error: null }]);
  await supabaseRepo(one.sb).listQuotes({ userId: undefined, storeId: 'S02' });
  assert.deepEqual(opsOf(one.calls[0]).filter(o => o.startsWith('eq')), ['eq:"store_id":"S02"']);
  await assert.rejects(supabaseRepo(stubClient([{ data: null, error: { message: '망가짐' } }]).sb).listQuotes({}), /망가짐/);
});
test('updateQuote: id와 지금 상태로 거르고, 바뀐 줄이 정확히 하나일 때만 true', async () => {
  const next = contractQuote('Q1', { status: 'awaiting_payment' });
  const hit = stubClient([{ data: [{ id: 'Q1' }], error: null }]);
  assert.equal(await supabaseRepo(hit.sb).updateQuote('Q1', 'requested', next), true);
  assert.deepEqual(hit.calls[0].ops, [
    ['update', [quoteToRow(next)]], ['eq', ['id', 'Q1']], ['eq', ['status', 'requested']], ['select', ['id']],
  ]);
  assert.equal(await supabaseRepo(stubClient([{ data: [], error: null }]).sb).updateQuote('Q1', 'requested', next), false);
  assert.equal(await supabaseRepo(stubClient([{ data: null, error: null }]).sb).updateQuote('Q1', 'requested', next), false);
  await assert.rejects(supabaseRepo(stubClient([{ data: null, error: { message: '망가짐' } }]).sb).updateQuote('Q1', 'requested', next), /망가짐/);
});
test('updateQuote: next.id가 id와 다르면 DB를 부르기 전에 던진다', async () => {
  const { sb, calls } = stubClient([]);
  await assert.rejects(supabaseRepo(sb).updateQuote('Q1', 'requested', contractQuote('Q2')), /next\.id/);
  assert.equal(calls.length, 0);
});

test('getSession: id로만 읽고(주인 확인은 앱), 없으면 undefined', async () => {
  const s = fullSession();
  const hit = stubClient([{ data: { ...sessionToRow(s), created_at: 'x' }, error: null }]);
  assert.deepEqual(await supabaseRepo(hit.sb).getSession(s.id), s);
  assert.deepEqual(opsOf(hit.calls[0]), ['select:"*"', `eq:"id":"${s.id}"`]);
  assert.equal(await supabaseRepo(stubClient([{ data: null, error: null }]).sb).getSession(s.id), undefined);
  await assert.rejects(supabaseRepo(stubClient([{ data: null, error: { message: '망가짐' } }]).sb).getSession(s.id), /망가짐/);
});
test('saveSession: 내 줄이 있으면 user_id는 건드리지 않고, 같은 견적 번호이거나 아직 없는 줄만 고친다 (insert 없음)', async () => {
  const s = fullSession();   // quoteRequestId: QAB234
  const { sb, calls } = stubClient([{ data: [{ id: s.id }], error: null }]);
  await supabaseRepo(sb).saveSession(s);
  assert.equal(calls.length, 1);
  const { id: _i, user_id: _u, ...rest } = sessionToRow(s);
  assert.deepEqual(calls[0].ops, [
    ['update', [rest]], ['eq', ['id', s.id]], ['eq', ['user_id', 'u1']],
    ['or', ['quote_request_id.is.null,quote_request_id.eq.QAB234']], ['select', ['id']],
  ]);
});
test('saveSession: 견적 번호가 없는 세션은 DB에도 번호가 없는 줄만 고친다', async () => {
  const s = { ...fullSession(), quoteRequestId: undefined };
  delete s.quoteRequestId;
  const { sb, calls } = stubClient([{ data: [{ id: s.id }], error: null }]);
  await supabaseRepo(sb).saveSession(s);
  const { id: _i, user_id: _u, ...rest } = sessionToRow(s);
  assert.deepEqual(calls[0].ops, [
    ['update', [rest]], ['eq', ['id', s.id]], ['eq', ['user_id', 'u1']], ['is', ['quote_request_id', null]], ['select', ['id']],
  ]);
});
test('saveSession: 견적 번호에 PostgREST 필터 글자가 있으면 DB를 부르기 전에 던진다', async () => {
  const { sb, calls } = stubClient([]);
  await assert.rejects(supabaseRepo(sb).saveSession({ ...fullSession(), quoteRequestId: 'Q1,id.neq.x' }), /견적 번호/);
  assert.equal(calls.length, 0);
});
test('saveSession: 줄이 없으면 insert한다', async () => {
  const s = fullSession();
  const { sb, calls } = stubClient([{ data: [], error: null }, { data: null, error: null }]);
  await supabaseRepo(sb).saveSession(s);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].ops, [['insert', [sessionToRow(s)]]]);
});
const dup = { data: null, error: { message: 'dup', code: '23505' } };
test('saveSession: 다른 회원의 id면 던진다 (insert 중복 뒤 다시 고쳐도 없고, 읽어 보니 주인이 다를 때)', async () => {
  const s = fullSession();
  const { sb, calls } = stubClient([{ data: [], error: null }, dup, { data: [], error: null }, { data: { user_id: 'u2', quote_request_id: null }, error: null }]);
  await assert.rejects(supabaseRepo(sb).saveSession(s), (e: unknown) => !(e instanceof SessionConflict) && /다른 회원/.test(String(e)));
  assert.equal(calls.length, 4);
  assert.deepEqual(opsOf(calls[3]), ['select:"user_id,quote_request_id"', `eq:"id":"${s.id}"`]);
});
test('saveSession: 내 줄인데 다른 견적 번호가 이미 있으면 SessionConflict', async () => {
  const s = { ...fullSession() };
  delete s.quoteRequestId;
  const { sb, calls } = stubClient([{ data: [], error: null }, dup, { data: [], error: null }, { data: { user_id: 'u1', quote_request_id: 'QZZZZZZ' }, error: null }]);
  await assert.rejects(supabaseRepo(sb).saveSession(s), SessionConflict);
  assert.equal(calls.length, 4);
});
test('saveSession: 같은 회원이 동시에 처음 저장해 insert가 겹치면 한 번 더 고쳐서 끝낸다', async () => {
  const s = fullSession();
  const { sb, calls } = stubClient([{ data: [], error: null }, dup, { data: [{ id: s.id }], error: null }]);
  await supabaseRepo(sb).saveSession(s);
  assert.equal(calls.length, 3);
});
test('saveSession: 중복이 아닌 오류는 그대로 던진다', async () => {
  const s = fullSession();
  await assert.rejects(supabaseRepo(stubClient([{ data: null, error: { message: '망가짐' } }]).sb).saveSession(s), /망가짐/);
  await assert.rejects(supabaseRepo(stubClient([{ data: [], error: null }, { data: null, error: { message: '권한 없음', code: '42501' } }]).sb).saveSession(s), /권한 없음/);
  await assert.rejects(supabaseRepo(stubClient([{ data: [], error: null }, dup, { data: [], error: null }, { data: null, error: { message: '읽기 망가짐' } }]).sb).saveSession(s), /읽기 망가짐/);
});

test('listSessions: 내 것 중 제목이 있는 것만, updated_at 내림차순 다음 id 내림차순, 네 칸만', async () => {
  const { sb, calls } = stubClient([{ data: [
    { id: 'b', title: '최근', updated_at: '2026-12-11T03:00:00+00:00', quote_request_id: 'Q1' },
    { id: 'a', title: '오래된', updated_at: '2026-12-11T01:00:00+00:00', quote_request_id: null },
  ], error: null }]);
  assert.deepEqual(await supabaseRepo(sb).listSessions('u1'), [
    { id: 'b', title: '최근', updatedAt: '2026-12-11T03:00:00.000Z', quoteRequestId: 'Q1' },
    { id: 'a', title: '오래된', updatedAt: '2026-12-11T01:00:00.000Z' },
  ]);
  assert.equal(calls[0].table, 'chat_sessions');
  assert.deepEqual(opsOf(calls[0]), [
    'select:"id,title,updated_at,quote_request_id"', 'eq:"user_id":"u1"', 'neq:"title":""',
    'order:"updated_at":{"ascending":false}', 'order:"id":{"ascending":false}',
  ]);
  await assert.rejects(supabaseRepo(stubClient([{ data: null, error: { message: '망가짐' } }]).sb).listSessions('u1'), /망가짐/);
});

test('logSearch: 빈 목록이면 요청을 보내지 않고, 아니면 단어·종류·시각만 한 번에 넣는다', async () => {
  const empty = stubClient([]);
  await supabaseRepo(empty.sb).logSearch([], new Date('2026-12-11T00:00:00Z'));
  assert.equal(empty.calls.length, 0);
  const { sb, calls } = stubClient([{ data: null, error: null }]);
  await supabaseRepo(sb).logSearch([{ word: '면', kind: 'material' }, { word: '아기 옷', kind: 'use' }], new Date('2026-12-11T00:00:00Z'));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].table, 'search_logs');
  assert.deepEqual(calls[0].ops, [['insert', [[
    { word: '면', kind: 'material', searched_at: '2026-12-11T00:00:00.000Z' },
    { word: '아기 옷', kind: 'use', searched_at: '2026-12-11T00:00:00.000Z' },
  ]]]]);
  await assert.rejects(supabaseRepo(stubClient([{ data: null, error: { message: '망가짐' } }]).sb).logSearch([{ word: '면', kind: 'material' }], new Date()), /망가짐/);
});
