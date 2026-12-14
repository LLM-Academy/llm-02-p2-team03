// db/*.sql 글자 검사: 브라우저 역할(anon, authenticated)의 기본 권한을 먼저 모두 거두고, 읽기만 다시 준다 (DB가 없어도 돈다)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sql = (f: string) => readFileSync(new URL(`../db/${f}`, import.meta.url), 'utf8');
const TABLES: Record<string, string[]> = {
  '001_members_products.sql': ['stores', 'profiles', 'products'],
  '002_quote.sql': ['chat_sessions', 'quote_requests', 'search_logs'],
  '003_orders.sql': ['orders', 'order_items', 'payments'],
  '004_cart.sql': ['cart_items', 'likes'],
};

for (const [file, tables] of Object.entries(TABLES)) {
  test(`${file}: 표마다 anon·authenticated 권한을 거둔 뒤에 읽기 권한을 준다`, () => {
    const s = sql(file);
    const revoke = /revoke all on ([^;]+) from anon, authenticated;/.exec(s);
    assert.ok(revoke, '거두는 줄이 없어요');
    const revoked = revoke[1].split(',').map(x => x.trim().replace(/^public\./, ''));
    for (const t of tables) assert.ok(revoked.includes(t), `${t}를 거두지 않아요`);
    const firstGrant = s.search(/grant select on /);
    assert.ok(firstGrant > revoke.index, '읽기 권한을 거두기 전에 줘요');
    // 쓰기 권한(insert·update·delete·all)을 브라우저 역할에 주지 않는다
    assert.doesNotMatch(s, /grant (all|insert|update|delete)[^;]* to (anon|authenticated)/);
  });
}

test('001·002: 브라우저가 직접 읽는 표의 읽기 권한은 남아 있다', () => {
  const s1 = sql('001_members_products.sql');
  for (const t of ['stores', 'products', 'profiles']) assert.match(s1, new RegExp(`grant select on public\\.${t} to anon, authenticated;`));
  assert.match(sql('002_quote.sql'), /grant select on public\.quote_requests to authenticated;/);
});
