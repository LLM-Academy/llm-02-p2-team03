// 칸마다 취소 (2026-12-15 사용자: 취소도 골라서): 취소한 칸은 지금 사이트 배너 그대로, 나머지 칸만 새 배너로 올린다
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-expect-error 타입 선언이 없는 .mjs
import { parseKeep, keepLive } from '../../자동 이미지 생성 에이전트/scripts/keep_live.mjs';
// @ts-expect-error 타입 선언이 없는 .mjs
import { cleanKeep } from '../../api/admin/decide.mjs';
// @ts-expect-error 타입 선언이 없는 .mjs
import { changedSlots } from '../../api/admin/status.mjs';

const root = new URL('../../', import.meta.url);
const SLOTS = ['holiday', 'season', 'diy', 'baby', 'trend', 'search', 'new'];
const banner = (week: string, slot: string, who: string, more: any = {}) => ({ slot, label: slot, title: `${who} ${slot}`, image: `${week}/images/${slot}.jpg`, images: null, photos: { a: `${week}/images/design/${slot}-a.jpg` }, ...more });
const site = (week: string, who: string, more: any = {}) => ({ week, searchWord: `${who}단어`, page: `${week}/banners.html`, updatedAt: `${who}-때`, banners: SLOTS.map((s) => banner(week, s, who, more[s])) });

/** 새 묶음 폴더와, 지금 사이트인 척하는 fetch */
function world(liveWeek = '2026-12-14') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kj-keep-'));
  const fresh = site('2026-12-14', '새', { new: { photoFabric: { id: 'N1', ad: 'S01' } }, diy: { photoFabric: { id: 'N2', ad: 'S02' } } });
  const live = site(liveWeek, '지금', { new: { photoFabric: { id: 'L1', ad: 'S05' } } });
  fs.writeFileSync(path.join(dir, 'current.json'), JSON.stringify(fresh));
  fs.writeFileSync(path.join(dir, 'history.json'), JSON.stringify([{ week: '2026-12-14', searchWord: '새단어', scenes: { new: '새장면', diy: '새장면' }, photoFabrics: ['N2', 'N1'], ads: { S01: 'new', S02: 'diy' } }, { week: '2026-12-11' }]));
  for (const s of SLOTS) for (const f of [`2026-12-14/images/${s}.jpg`, `2026-12-14/images/design/${s}-a.jpg`]) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), `새 ${f}`); }
  const asked: string[] = [];
  const fetchFn = async (u: string) => {
    const rel = new URL(u).pathname.slice(1); asked.push(rel);
    if (rel === 'current.json') return new Response(JSON.stringify(live));
    if (rel === 'history.json') return new Response(JSON.stringify([{ week: liveWeek, scenes: { new: '지금장면' } }]));
    return new Response(`지금 ${rel}`);
  };
  const read = (f: string) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  return { dir, live, asked, fetchFn, read };
}

test('고른 칸은 지금 배너의 글·사진 그대로, 나머지 칸은 새 배너. 같은 회차라 사진 이름이 같아도 섞이지 않는다', async () => {
  const w = world();
  await keepLive({ siteDir: w.dir, slots: ['new'], siteUrl: 'https://x.dev/', fetchFn: w.fetchFn as any, log: () => {} });
  const c = w.read('current.json'), by = (s: string) => c.banners.find((b: any) => b.slot === s);
  assert.deepEqual(c.banners.map((b: any) => b.slot), SLOTS, '칸 순서 그대로');
  assert.equal(by('new').title, '지금 new');
  assert.equal(by('diy').title, '새 diy');
  // 다음에 [다시 만들기]가 이 사진을 다시 묶을 때 쓰는 폴더는 images 와 images/design 뿐이다 (site.mjs buildSite)
  assert.match(by('new').image, /^2026-12-14\/images\/design\/[^/]+$/);
  assert.equal(fs.readFileSync(path.join(w.dir, by('new').image), 'utf8'), '지금 2026-12-14/images/new.jpg');
  assert.equal(fs.readFileSync(path.join(w.dir, by('new').photos.a), 'utf8'), '지금 2026-12-14/images/design/new-a.jpg');
  assert.equal(fs.readFileSync(path.join(w.dir, by('diy').image), 'utf8'), '새 2026-12-14/images/diy.jpg');
  assert.equal(c.searchWord, '새단어');
  assert.ok(!w.asked.some((x) => x.includes('diy')), '안 고른 칸 사진은 받지 않는다');
  fs.rmSync(w.dir, { recursive: true });
});

test('다음 회차가 읽는 기록도 실제로 올라간 배너대로 (사진 원단·광고 가게 칸·장면·찾는 단어)', async () => {
  const w = world('2026-12-11');
  await keepLive({ siteDir: w.dir, slots: ['new', 'search'], siteUrl: 'https://x.dev', fetchFn: w.fetchFn as any, log: () => {} });
  const [h, older] = w.read('history.json');
  assert.deepEqual(h.photoFabrics.sort(), ['L1', 'N2']);
  assert.deepEqual(h.ads, { S02: 'diy', S05: 'new' });
  assert.deepEqual(h.scenes, { new: '지금장면', diy: '새장면' });
  assert.equal(h.searchWord, '지금단어');
  assert.equal(w.read('current.json').searchWord, '지금단어');
  assert.deepEqual(older, { week: '2026-12-11' });
  fs.rmSync(w.dir, { recursive: true });
});

test('지금 배너를 못 받으면 멈추고 묶음을 건드리지 않는다 (취소한 칸이 새 배너로 올라가면 안 된다)', async () => {
  const w = world(), before = fs.readFileSync(path.join(w.dir, 'current.json'), 'utf8');
  const broken = (bad: string) => async (u: string) => (u.includes(bad) ? new Response('', { status: 500 }) : w.fetchFn(u));
  for (const bad of ['current.json', 'images/new.jpg']) await assert.rejects(keepLive({ siteDir: w.dir, slots: ['new'], siteUrl: 'https://x.dev', fetchFn: broken(bad) as any, log: () => {} }), /지금 배너/);
  w.live.banners = w.live.banners.filter((b: any) => b.slot !== 'new');
  await assert.rejects(keepLive({ siteDir: w.dir, slots: ['new'], siteUrl: 'https://x.dev', fetchFn: w.fetchFn as any, log: () => {} }), /지금 배너/);
  assert.equal(fs.readFileSync(path.join(w.dir, 'current.json'), 'utf8'), before);
  fs.rmSync(w.dir, { recursive: true });
});

test('고른 칸 목록: 없는 칸·7칸 모두는 받지 않는다', () => {
  assert.deepEqual(parseKeep('new, diy,new'), ['new', 'diy']);
  assert.deepEqual(parseKeep(''), []);
  assert.throws(() => parseKeep('../x'), /없는 칸/);
  assert.throws(() => parseKeep(SLOTS.join(',')), /모두/);
  assert.deepEqual(cleanKeep(undefined), { keep: [] });
  assert.deepEqual(cleanKeep(['new', 'new']), { keep: ['new'] });
  assert.match(cleanKeep(['hack']).error!, /없는 칸/);
  assert.match(cleanKeep('new').error!, /./);
  assert.match(cleanKeep(SLOTS).error!, /모두 취소/);
});

test('올리기 실행과 관리자 화면이 이어져 있다', () => {
  const yml = fs.readFileSync(new URL('.github/workflows/banner-publish.yml', root), 'utf8');
  assert.match(yml, /keep:\r?\n\s+description/);
  assert.match(yml, /KEEP: \$\{\{ inputs\.keep \}\}/);
  assert.ok(yml.indexOf('keep_live.mjs site') > yml.indexOf('download-artifact') && yml.indexOf('keep_live.mjs site') < yml.indexOf('name: 웹에 올리기'), '묶음을 받은 뒤, 올리기 전에');
  const html = fs.readFileSync(new URL('웹사이트/admin/index.html', root), 'utf8');
  assert.match(html, /data-drop="/);
  assert.match(html, /keep: /);
});

test('바뀐 칸 가리기: 글이 다르거나, 글이 같아도 사진 내용이 다르면 바뀐 칸. 사진을 못 읽으면 모른다고 한다', async () => {
  const live = site('2026-12-14', '지금'), preview = site('2026-12-14', '지금', { new: { title: '새 제목' } });
  const tags: Record<string, string> = { 'https://b/2026-12-14/images/design/diy-a.jpg': '"other"' };
  const head = async (u: string) => new Response(null, { headers: { etag: tags[u] ?? `"${new URL(u).pathname}"` } });
  assert.deepEqual(await changedSlots(live, preview, 'https://a', 'https://b', head as any), ['diy', 'new']);
  assert.equal(await changedSlots(live, preview, 'https://a', 'https://b', (async () => new Response(null, { status: 500 })) as any), null);
  assert.equal(await changedSlots(null, preview, 'https://a', 'https://b', head as any), null);
  const moved = site('2026-12-14', '지금'); // 사진 이름만 다르고 내용이 같으면 그대로
  moved.banners[0].image = '2026-12-14/images/design/kept-holiday-main.jpg';
  tags['https://b/2026-12-14/images/design/kept-holiday-main.jpg'] = '"/2026-12-14/images/holiday.jpg"'; tags['https://b/2026-12-14/images/design/diy-a.jpg'] = '"/2026-12-14/images/design/diy-a.jpg"';
  assert.deepEqual(await changedSlots(live, moved, 'https://a', 'https://b', head as any), []);
});
