// 관리자 화면의 디자이너 권 (웹사이트/js/kj-admin-kwon.js): 지금 할 일을 말해 준다. 2026-12-15 사용자 요청
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
const K = createRequire(import.meta.url)('../../웹사이트/js/kj-admin-kwon.js');
const root = new URL('../../웹사이트/', import.meta.url);
const idle = { banner: { waiting: null, missing: false, nextPeriod: '2026-12-17' }, requests: [], extend: [] };
const hrefs = (t: any) => t.links.map((l: any) => l.href);

test('할 일이 없으면 기본 권이 다음 배너 날짜를 알려 준다', () => {
  const t = K.say(idle);
  assert.equal(t.mood, 'basic');
  assert.match(t.text, /12월 17일/);
  assert.deepEqual(t.links, []);
});

test('광고 신청이 들어오면 비상 권이 어느 가게인지 말하고 신청 칸으로 데려간다', () => {
  const t = K.say({ ...idle, requests: ['한올상회 (가상)'] });
  assert.equal(t.mood, 'alert');
  assert.match(t.text, /한올상회에서 광고를 신청했어요/);
  assert.doesNotMatch(t.text, /가상/);
  assert.deepEqual(hrefs(t), ['#ads-card']);
  assert.match(K.say({ ...idle, requests: ['가', '나', '다'] }).text, /가 외 2곳에서 광고를 신청했어요/);
});

test('새 배너가 승인을 기다리면 비교하러 데려가고, 할 일이 여럿이면 모두 말한다', () => {
  const waiting = { ...idle.banner, waiting: { week: '2026-12-17' } };
  const one = K.say({ ...idle, banner: waiting });
  assert.match(one.text, /12월 17일 회차 새 배너가 승인을 기다려요/);
  assert.deepEqual(hrefs(one), ['#wait-card']);
  const many = K.say({ banner: waiting, requests: ['가'], extend: ['나'] });
  assert.match(many.title, /3가지/);
  assert.match(many.text, /나에서 광고 연장을 신청했어요/);
  assert.deepEqual(hrefs(many), ['#wait-card', '#ads-card'], '같은 칸으로 가는 버튼은 하나만');
  assert.match(K.say({ ...idle, banner: { ...idle.banner, missing: true, period: '2026-12-14' } }).text, /12월 14일 회차 배너가 아직 없어요/);
});

test('상태를 못 읽었으면 할 일이 없다고 말하지 않는다', () => {
  for (const s of [{ ...idle, banner: null }, { ...idle, requests: null }]) assert.doesNotMatch(K.say(s).title + K.say(s).text, /할 일이 없어요/);
});

test('관리자 화면: 권이 맨 위에 있고 그림 파일이 모두 있다', () => {
  const html = readFileSync(new URL('admin/index.html', root), 'utf8');
  assert.match(html, /<main id="app" hidden>\s*<section class="kwon" id="kwon"/);
  assert.match(html, /<script src="\/js\/kj-admin-kwon\.js"><\/script>/);
  for (const m of ['basic', 'alert', 'thanks']) assert.ok(existsSync(new URL('.' + K.FACES[m].src, root)), m);
  assert.match(html, /main\[hidden\]/, '로그인 화면 아래에 빈 관리자 칸이 비치지 않게');
});
