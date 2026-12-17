// 상인 견적·주문 화면: 한 건은 한 곳에만 보인다 (2026-12-16 사용자: 결제된 견적이 왼쪽 카드와 오른쪽 주문에 두 번 나와 헷갈림)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { flush, fakeDom, textOf, findAll, button, click } from './fake-dom.ts';

const read = (f: string) => readFileSync(new URL(`../../웹사이트/quote/${f}`, import.meta.url), 'utf8');
const quote = (id: string, status: string, o: object = {}) => ({ id, customerName: '시험손님', productName: '리넨', itemText: '앞치마', needMa: 1.4, buyMa: 2, pricePerMa: 5000, amount: 10000, belowMin: false, direct: false, status, requestedAt: '2026-12-16T01:00:00Z', storeId: 's01', final: { buyMa: 2, pricePerMa: 5000, amount: 10000, readyIn: '내일' }, ...o });
const order = (id: string, quoteRequestId: string | undefined, prepStatus: string) => ({ id, source: quoteRequestId ? 'quote' : 'cart', quoteRequestId, status: 'paid', createdAt: '2026-12-16T02:00:00Z', items: [{ id: 'I' + id, orderId: id, productName: '리넨', qtyMa: 2, amount: 10000, prepStatus }] });

async function page(data: { quotes: any[]; orders: any[] | Error }) {
  const { document } = fakeDom();
  const subs: Record<string, () => void> = {}, me = { role: 'merchant', storeId: 's01' };
  const KJ = { ready: true, user: async () => me, requireLogin: async () => me, onChange: (t: string, _f: string, cb: () => void) => { subs[t] = cb; return () => {}; },
    api: async (path: string, body?: unknown) => { if (body !== undefined) return { ok: true }; if (path !== '/api/shop/orders') return data.quotes; if (data.orders instanceof Error) throw data.orders; return data.orders; } };
  const location = { pathname: '/quote/merchant.html', search: '', href: '', origin: 'https://shop.test' };
  const ctx = vm.createContext({ window: { KJ, location, confirm: () => true }, document, location, console, setTimeout, clearTimeout, setInterval, clearInterval });
  vm.runInContext(read('common.js'), ctx); vm.runInContext(read('merchant.js'), ctx);
  await flush();
  const cards = (id: string) => findAll(document.getElementById(id), (e: any) => e.tagName === 'ARTICLE').map(textOf);
  return { $: (id: string) => document.getElementById(id), subs, left: () => cards('list'), right: () => cards('orderList') };
}

test('결제된 견적은 결제된 주문에만 보이고, 손님·만들 제품·준비 예상도 그쪽에 있다', async () => {
  const p = await page({ quotes: [quote('Q1', 'requested'), quote('Q2', 'awaiting_payment'), quote('Q3', 'preparing'), quote('Q4', 'ready')], orders: [order('O3', 'Q3', 'preparing'), order('O4', 'Q4', 'ready'), order('O5', undefined, 'preparing')] });
  assert.deepEqual(p.left().map((t) => /Q\d/.exec(t)![0]), ['Q1', 'Q2']);
  assert.equal(p.right().length, 3);
  for (const w of ['견적 번호Q3', '시험손님', '앞치마', '내일']) assert.ok(p.right()[0].includes(w), w);
  assert.ok(!p.right()[2].includes('만들 제품')); // 장바구니 주문에는 견적 정보가 없다
});

test('결제 전 주문이나 주문을 읽지 못했을 때는 견적을 감추지 않는다', async () => {
  assert.equal((await page({ quotes: [quote('Q2', 'awaiting_payment')], orders: [order('O2', 'Q2', 'pending')] })).left().length, 1);
  assert.equal((await page({ quotes: [quote('Q3', 'preparing')], orders: new Error('끊김') })).left().length, 1);
});

test('보고 있는 동안 손님이 결제하면 왼쪽에서 오른쪽으로 옮겨 가고, 적던 다시 제안은 그대로 남는다', async () => {
  const data = { quotes: [quote('Q1', 'requested'), quote('Q2', 'awaiting_payment')], orders: [] as any[] };
  const p = await page(data);
  assert.equal(p.left().length, 2);
  click(button(p.$('list'), '다시 제안'));
  const typing = findAll(p.$('list'), (e: any) => e.tagName === 'INPUT')[0];
  data.quotes = [data.quotes[0], quote('Q2', 'preparing')]; data.orders = [order('O2', 'Q2', 'preparing')];
  p.subs.order_items(); await flush(); p.subs.quote_requests(); await flush();
  assert.equal(p.left().length, 1);
  assert.ok(p.right()[0].includes('견적 번호Q2') && p.right()[0].includes('앞치마'));
  assert.equal(findAll(p.$('list'), (e: any) => e.tagName === 'INPUT')[0], typing);
});

test('모두 결제됐으면 어디로 갔는지 알려 준다', async () => {
  const p = await page({ quotes: [quote('Q3', 'preparing')], orders: [order('O3', 'Q3', 'preparing')] });
  assert.equal(p.$('emptyNote').hidden, false);
  assert.match(p.$('emptyNote').textContent, /결제된 주문에 있어요/);
  assert.match(read('merchant.html'), /견적 요청 <small>결제 전이에요/);
});
