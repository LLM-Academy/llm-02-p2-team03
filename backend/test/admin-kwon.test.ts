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
  assert.match(html, /<main id="app" hidden>\s*<section class="stage" id="kwon"/);
  assert.match(html, /<script src="\/js\/kj-admin-kwon\.js"><\/script>/);
  for (const m of ['basic', 'alert', 'thanks']) assert.ok(existsSync(new URL('.' + K.FACES[m].src, root)), m);
  assert.match(html, /main\[hidden\]/, '로그인 화면 아래에 빈 관리자 칸이 비치지 않게');
});

// ── 다시 만들기·승인이 도는 동안 그 칸 안에서 뛰고, 끝나면 기뻐한다 (2026-12-15 사용자) ──
const T = 1_000_000;
const MIN = 60_000;
const made = (runId: number, decision: any = null) => ({ runId, week: '2026-12-17', decision });
const bs = (o: any = {}) => ({ waiting: null, making: null, items: [], runs: [], ...o });
const none = { redo: null, approve: null };

test('다시 만들기: 누르면 바로 뛰고, 새 배너가 나와야 기뻐한다 (아직 옛 배너만 보이면 계속 뛴다)', () => {
  const before = bs({ waiting: made(2), items: [made(2), made(1)] });
  let j: any = { ...none, redo: K.start('redo', before, T) };
  assert.deepEqual([K.show('redo', j.redo).mood, K.show('redo', j.redo).busy], ['run', true]);
  j = K.step(j, before, T + 5000);
  assert.equal(j.redo.phase, 'run', '깃허브에 아직 안 뜬 동안');
  j = K.step(j, bs({ waiting: made(1), items: [made(2, { action: 'reject', id: 9, status: 'completed', conclusion: 'success' }), made(1)] }), T + 10_000);
  assert.equal(j.redo.phase, 'run', '앞서 만든 배너가 다시 보여도 새 배너가 아니다');
  j = K.step(j, bs({ making: { id: 3 } }), T + 20_000);
  assert.equal(j.redo.phase, 'run');
  j = K.step(j, bs({ waiting: made(3), items: [made(3), made(2), made(1)], runs: [{ id: 3, status: 'completed', conclusion: 'success' }] }), T + 2 * MIN);
  assert.equal(j.redo.phase, 'done');
  assert.deepEqual([K.show('redo', j.redo).mood, K.show('redo', j.redo).busy], ['thanks', false]);
  assert.equal(j.approve, null);
});

test('다시 만들기가 실패하면 기뻐하지 않고, 10분 동안 소식이 없으면 멈춘다 (만드는 중이면 오래 걸려도 계속)', () => {
  const start = { ...none, redo: K.start('redo', bs(), T) };
  const making = K.step(start, bs({ making: { id: 3 } }), T + MIN);
  const failed = K.step(making, bs({ runs: [{ id: 3, status: 'completed', conclusion: 'failure' }] }), T + 2 * MIN);
  assert.equal(failed.redo.phase, 'fail');
  assert.notEqual(K.show('redo', failed.redo).mood, 'thanks');
  assert.equal(K.step(start, bs(), T + 11 * MIN).redo.phase, 'late');
  assert.equal(K.show('redo', { phase: 'late' }).busy, false);
  assert.equal(K.step(making, bs({ making: { id: 3 } }), T + 30 * MIN).redo.phase, 'run');
});

test('누르지 않았어도 만드는 중이면 뛰고, 자동 실행이 쉬고 끝나면 조용히 사라진다', () => {
  const b = { waiting: made(2), items: [made(2)] };
  const j = K.step(none, bs({ ...b, making: { id: 5 } }), T);
  assert.equal(j.redo.phase, 'run');
  assert.equal(K.step(j, bs({ ...b, runs: [{ id: 5, status: 'completed', conclusion: 'success' }] }), T + MIN).redo, null);
  assert.equal(K.step(j, bs({ waiting: made(5), items: [made(5), made(2)] }), T + MIN).redo.phase, 'done');
});

test('승인: 사이트에 다 올라가야 기뻐하고, 앞서 실패한 승인 기록 때문에 바로 실패로 보이지 않는다', () => {
  const old = { action: 'approve', id: 7, status: 'completed', conclusion: 'failure' };
  const before = bs({ waiting: made(2, old), items: [made(2, old)] });
  let j: any = { ...none, approve: K.start('approve', before, T, 2) };
  j = K.step(j, before, T + 5000);
  assert.equal(j.approve.phase, 'run');
  const now = (d: any) => bs({ items: [made(2, { action: 'approve', id: 8, ...d })] });
  j = K.step(j, now({ status: 'in_progress', conclusion: null }), T + 20_000);
  assert.equal(j.approve.phase, 'run');
  assert.equal(K.step(j, now({ status: 'completed', conclusion: 'success' }), T + MIN).approve.phase, 'done');
  const f = K.step(j, now({ status: 'completed', conclusion: 'failure' }), T + MIN).approve;
  assert.equal(f.phase, 'fail');
  assert.match(K.show('approve', f).text, /사이트는 그대로/);
  assert.equal(K.step(none, now({ status: 'queued', conclusion: null }), T).approve.phase, 'run', '화면을 새로 열어도 이어서 뛴다');
});

test('다 된 뒤: 새로 만든 배너를 승인하면 확인해 달라는 말이, 다음 새 배너가 오면 올렸다는 말이 사라진다', () => {
  const redo = { ...K.start('redo', bs(), T), phase: 'done' }, approve = { ...K.start('approve', bs(), T, 2), phase: 'done' };
  const j = K.step({ redo, approve }, bs({ items: [made(3)] }), T);
  assert.equal(j.redo, null);
  assert.equal(j.approve.phase, 'done');
  assert.equal(K.step({ redo, approve }, bs({ waiting: made(4), items: [made(4)] }), T).approve, null);
});

test('상태를 못 읽으면 하던 대로, 아무 일도 없으면 권이 없다', () => {
  const j = { ...none, redo: K.start('redo', null, T) };
  assert.equal(K.step(j, null, T + MIN), j);
  assert.equal(K.show('redo', null), null);
  assert.deepEqual(K.step(none, bs({ waiting: made(1), items: [made(1)] }), T), none);
});

test('관리자 화면: 뛰는 권은 두 칸 안에만 있고 칸 밖으로 나가지 않는다', () => {
  const html = readFileSync(new URL('admin/index.html', root), 'utf8');
  assert.match(html, /data-track="redo"/);
  assert.match(html, /data-track="approve"/);
  assert.match(html, /\.track\{[^}]*overflow:hidden/);
  assert.match(html, /prefers-reduced-motion/);
  assert.ok(existsSync(new URL('.' + K.FACES.run.src, root)));
});

test('취소: 승인하기 싫으면 새 배너를 닫는다. 사이트는 그대로이고, 되돌릴 수 없다고 먼저 알린다 (2026-12-15 사용자)', () => {
  const now = K.cancelText({ period: '2026-12-14', nextPeriod: '2026-12-17', live: { week: '2026-12-14' } });
  assert.match(now, /사이트 배너는 지금 그대로/);
  assert.match(now, /12월 17일 새벽/);
  assert.match(now, /다시 승인할 수 없어요/);
  assert.match(K.cancelText({ period: '2026-12-17', nextPeriod: '2026-12-20', live: { week: '2026-12-14' } }), /내일 새벽/, '사이트가 지난 회차면 내일 새벽에 새로 만든다');
  assert.match(K.cancelText(null), /다시 승인할 수 없어요/);
  const html = readFileSync(new URL('admin/index.html', root), 'utf8');
  assert.match(html, /data-act="reject">모두 취소/);
});

test('관리자 화면: 로그아웃 버튼은 로그아웃이라고 쓴다 (2026-12-16 검토)', () => {
  const html = readFileSync(new URL('admin/index.html', root), 'utf8');
  assert.match(html, /<button id="logout" type="button" hidden>로그아웃<\/button>/);
  assert.doesNotMatch(html, />나가기</, '로그아웃인데 나가기라고 쓰지 않는다');
  assert.match(html, /\$\('#logout'\)\.addEventListener\('click', \(\) => signOutAndGo\(\)\)/, '누르면 로그아웃하고 로그인 화면으로');
});

test('관리자 화면: 배너 실행 기록은 번호만 글로 보여 주고 깃허브로 보내지 않는다 (2026-12-16 검토)', () => {
  const html = readFileSync(new URL('admin/index.html', root), 'utf8');
  assert.doesNotMatch(html, /github\.com/i);
  assert.doesNotMatch(html, /href="\$\{[^}"]*\burl\b/, '실행 주소(api/admin/status.mjs 의 html_url)를 링크로 걸지 않는다');
  assert.doesNotMatch(html, /올리기 기록<\/a>/);
  assert.match(html, /const at = `실행 #\$\{esc\(p\.number\)\} · /, '흐름 맨 위 실행 번호는 글로');
  assert.match(html, /<td>#\$\{esc\(r\.number\)\}<\/td>/, '최근 실행 표');
  assert.match(html, /<td>#\$\{esc\(m\.number\)\}<\/td>/, '만든 배너 표');
  assert.match(html, /schedule: '자동\(예약\)'/);
  // 운영자가 보는 글에는 깃허브라는 말을 쓰지 않는다 (주석과 배포자에게 전할 열쇠 안내만 남는다)
  const shown = html.split(/\r?\n/).filter((l) => /깃허브/.test(l) && !/^\s*\/\/|BANNER_ADMIN_TOKEN|let canAct/.test(l));
  assert.deepEqual(shown, []);
});

// 2026-12-16 사용자: 배너를 바꾸다가 문제가 생기면 디자이너 권이 '비상비상' 얼굴로 무엇이 문제고 어떻게 풀지 말해 준다
const run = (steps: any[], extra: any = {}) => ({ ...idle.banner, progress: { number: 41, createdAt: '2026-12-16T00:00:00Z', status: 'completed', conclusion: 'failure', steps }, ...extra });
test('배너를 만들다 멈춘 단계가 있으면 비상 권이 문제와 푸는 법을 말하고 그 칸으로 데려간다', () => {
  const tr = K.trouble(run([{ name: '준비', conclusion: 'success' }, { name: '배너 만들기 (글·사진)', conclusion: 'failure' }]), true);
  assert.equal(tr.step, '배너 만들기 (글·사진)');
  assert.equal(tr.retry, true);
  const t = K.say({ ...idle, trouble: tr });
  assert.equal(t.mood, 'alert');
  assert.equal(K.FACES[t.mood].src, '/images/kwon/kwon-alert.webp');
  assert.match(t.title, /^비상, 비상! 배너를 바꾸다가 문제가 생겼어요/);
  assert.match(t.text, /무료 양이 잠깐 모자라거나[^]*이렇게 풀어 주세요: 무료 양이 바닥났으면[^]*채워져요\. 30분 뒤에는 제가 자동으로 다시 해 볼게요\./);
  assert.deepEqual(hrefs(t), ['#flow-card']);
});

test('승인 뒤 올리기가 실패해도 비상, 할 일이 같이 있으면 그 칸 링크도 같이 준다', () => {
  const b = run([{ name: '자동으로 웹에 올리기', conclusion: 'skipped' }], { progress: { number: 41, createdAt: '2026-12-16T00:00:00Z', status: 'completed', conclusion: 'success', steps: [] }, lastPublish: { title: '배너 승인 #41', createdAt: '2026-12-16T01:00:00Z', status: 'completed', conclusion: 'failure' } });
  const tr = K.trouble(b, true);
  assert.equal(tr.step, '승인 뒤 올리기');
  assert.equal(tr.retry, false);
  const t = K.say({ ...idle, banner: b, requests: ['한올상회 (가상)'], trouble: tr });
  assert.match(t.text, /사이트는 그대로예요\. 이렇게 풀어 주세요: 잠시 뒤 위에서 다시 \[승인\]을 눌러 주세요[^]* 할 일도 1가지 더 있어요\.$/);
  assert.deepEqual(hrefs(t), ['#flow-card', '#ads-card']);
});

test('문제가 없으면 비상이 아니고, 승인 열쇠가 없으면 그것부터 알린다', () => {
  assert.equal(K.trouble(run([{ name: '배너 만들기', conclusion: 'success' }]), true), null);
  assert.equal(K.trouble(null, true), null);
  assert.equal(K.trouble({ ...idle.banner, progress: { createdAt: '2026-12-16T00:00:00Z', steps: [] }, lastPublish: { title: '배너 승인 #1', createdAt: '2026-12-10T00:00:00Z', status: 'completed', conclusion: 'failure' } }, true), null); // 지난 실행의 올리기 실패는 지나간 일
  const key = K.trouble(null, false);
  assert.equal(key.href, '#wait-card');
  assert.match(K.say({ ...idle, trouble: key }).text, /배포 담당에게/);
  assert.equal(K.say(idle).mood, 'basic');
});

test('관리자 화면: 빨간 상자와 권이 같은 규칙을 쓰고, 문제를 찾으면 권에게 알린다', () => {
  const html = readFileSync(new URL('admin/index.html', root), 'utf8');
  assert.match(html, /function fixHint\(n = ''\) \{ return KJAdminKwon\.hint\(n\); \}/);
  assert.match(html, /const pub = KJAdminKwon\.publishOf\(b\);/);
  assert.match(html, /kwonKnows\.trouble = KJAdminKwon\.trouble\(kwonKnows\.banner, s\.canAct !== false\);/);
  assert.match(html, /id="flow-card"/);
  assert.match(html, /<img class="fix-kwon" src="\$\{KJAdminKwon\.FACES\.alert\.src\}"/);
  assert.match(html, /\$\('#kwon'\)\.dataset\.mood = t\.mood;/);
});
