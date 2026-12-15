// 실제 원단 500개를 Supabase에 넣는다. 가게 5곳(S01~S05)에 100개씩, 대표 사진은 thumbs 버킷에.
//
//   미리 보기(아무것도 쓰지 않음):  npm run db:fabrics -- "<원단 실제데이터 폴더>"
//   실제로 넣기:                    npm run db:fabrics -- "<원단 실제데이터 폴더>" --upload
//
// 폴더에는 원단_목록.csv, 원단_컬러*.csv, images/<원단코드>.jpg 가 있어야 한다.
//   - 전체 원본(23,209개, research 기록의 dc227bf4 커밋)을 주면 가게 성격에 맞춰 500개를 고른다.
//     고른 번호만 보려면 --ids. 사진은 고른 500장만 images/에 있으면 된다.
//   - 500개 이하 폴더를 주면 그대로 다 넣는다(가게는 어울리는 순서로 나눈다).
// 두 번 돌려도 같은 결과다(같은 번호는 덮어쓴다). 가게 5곳은 db:seed로 먼저 넣어 둔다.
import { readFile, readdir, access } from 'node:fs/promises';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { toRow } from '../src/repo/supabase.ts';
import { productSchema } from '../src/data.ts';
import { convert, parseCsv, STORE_IDS, type Fabric } from './fabrics.ts';

const args = process.argv.slice(2);
const upload = args.includes('--upload');
const dir = args.find(a => !a.startsWith('--'));
if (!dir) {
  console.error('원단 실제데이터 폴더를 알려 주세요.  예) npm run db:fabrics -- "../../research/원단 실제데이터"');
  process.exit(1);
}

const csv = async (name: string) => parseCsv(await readFile(path.join(dir, name), 'utf8'));
// 컬러 목록은 전체 원본에서는 원단_컬러_1~3.csv로 나뉘어 있다. 필요한 칸만 남겨 메모리를 아낀다
const colorRows = [];
for (const name of (await readdir(dir)).filter(f => /^원단_컬러.*\.csv$/.test(f)).sort()) {
  for (const c of await csv(name)) colorRows.push({ 원단코드: c['원단코드'] ?? '', 상품유형: c['상품유형'] ?? '', 컬러명: c['컬러명'] ?? '' });
}
const products: Fabric[] = convert(await csv('원단_목록.csv'), colorRows);
if (args.includes('--ids')) { console.log(products.map(p => p.id).join('\n')); process.exit(0); }

// 서버가 상품에 거는 규칙(productSchema)과 사진 파일이 있는지 먼저 본다
const problems: string[] = [];
for (const p of products) {
  const r = productSchema.safeParse(p);
  if (!r.success) problems.push(`${p.id}: ${r.error.issues.map(i => `${i.path.join('.')} ${i.message}`).join(', ')}`);
  await access(path.join(dir, 'images', `${p.id}.jpg`)).catch(() => problems.push(`${p.id}: 사진 파일이 없어요`));
}
if (new Set(products.map(p => p.id)).size !== products.length) problems.push('원단코드가 겹쳐요');

const tally = (pick: (p: Fabric) => string | string[]) => {
  const m = new Map<string, number>();
  for (const p of products) for (const k of [pick(p)].flat()) m.set(k, (m.get(k) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ');
};
console.log(`원단 ${products.length}개를 바꿨어요.`);
console.log(`가게: ${tally(p => p.storeId)}`);
console.log(`소재: ${tally(p => p.material)}`);
console.log(`두께: ${tally(p => p.thickness)}`);
console.log(`용도: ${tally(p => p.uses)}`);
const prices = products.map(p => p.pricePerMa).sort((a, b) => a - b);
console.log(`1마 값: ${prices[0]}원 ~ ${prices.at(-1)}원 (가운데 ${prices[Math.floor(prices.length / 2)]}원)`);
if (args.includes('--json')) console.log(JSON.stringify(products, null, 1));

if (problems.length) {
  console.error(`\n넣을 수 없는 줄이 ${problems.length}개 있어요:\n${problems.slice(0, 20).join('\n')}`);
  process.exit(1);
}
if (!upload) {
  console.log('\n미리 보기라서 아무것도 쓰지 않았어요. 실제로 넣으려면 끝에 --upload 를 붙여 주세요.');
  process.exit(0);
}

const need = ['SUPABASE_URL', 'SUPABASE_SECRET_KEY'] as const;
const missing = need.filter(k => !process.env[k]);
if (missing.length) {
  console.error(`넣을 수 없어요. .env에 ${missing.join(', ')} 값을 먼저 넣어 주세요.`);
  process.exit(1);
}
const sb = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const fail = (what: string, message: string): never => { console.error(`${what} 실패: ${message}`); process.exit(1); };

const stores = await sb.from('stores').select('id').in('id', [...STORE_IDS]);
if (stores.error) fail('가게 읽기', stores.error.message);
const lacking = STORE_IDS.filter(id => !stores.data!.some(s => s.id === id));
if (lacking.length) fail('가게 확인', `${lacking.join(', ')} 가게가 없어요. npm run db:seed 를 먼저 돌려 주세요.`);

// 사진을 먼저 올린다(줄이 먼저 들어가면 사진 없는 상품이 잠깐 보인다). 한 번에 5장씩.
let done = 0;
const queue = [...products];
await Promise.all(Array.from({ length: 5 }, async () => {
  for (let p = queue.shift(); p; p = queue.shift()) {
    const file = await readFile(path.join(dir, 'images', `${p.id}.jpg`));
    const r = await sb.storage.from('thumbs').upload(p.thumbPath!, file, { contentType: 'image/jpeg', upsert: true });
    if (r.error) fail(`${p.thumbPath} 사진 올리기`, r.error.message);
    if (++done % 100 === 0) console.log(`사진 ${done}/${products.length}`);
  }
}));

for (let i = 0; i < products.length; i += 100) {
  const r = await sb.from('products').upsert(products.slice(i, i + 100).map(p => toRow(p)));
  if (r.error) fail('상품 넣기', r.error.message);
}
console.log(`사진 ${done}장과 상품 ${products.length}개를 넣었어요.`);
