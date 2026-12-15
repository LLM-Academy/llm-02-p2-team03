// 로그인 화면: 비밀번호 바꾸기(메일 링크), 약관 동의. 약관·개인정보 화면이 실제로 있는지도 본다 (2026-12-15)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const SITE = path.resolve(import.meta.dirname, '..', '..', '웹사이트');
const read = (f: string) => fs.readFileSync(path.join(SITE, f), 'utf8');
function client() {
  const win: any = { location: { pathname: '/', search: '', hash: '' } };
  vm.runInNewContext(read('js/kj-client.js'), { window: win, document: { readyState: 'complete' }, URLSearchParams, console });
  return win.KJ;
}

test('비밀번호 바꾸기 링크를 알아본다: 새로 온 링크, 오래된 링크, 그냥 들어온 것', () => {
  const KJ = client();
  assert.equal(KJ.recoveryState('#access_token=abc&refresh_token=r&type=recovery'), 'recovery');
  assert.equal(KJ.recoveryState('#error=access_denied&error_code=otp_expired&error_description=x'), 'expired');
  for (const h of ['', '#signup', '#type=recovery', '#access_token=abc&type=signup', null, undefined]) assert.equal(KJ.recoveryState(h), null, String(h));
});

test('비밀번호 바꾸기 링크가 첫 화면으로 떨어지면 로그인 화면으로 넘기고, 보통 때는 그대로', () => {
  const win: any = { location: { hash: '' } };
  vm.runInNewContext(read('js/kj-nav.js'), { window: win, document: { readyState: 'loading', addEventListener() {} }, console });
  assert.equal(win.KJNav.recoveryTarget('#access_token=a&type=recovery'), '/login/#access_token=a&type=recovery');
  assert.equal(win.KJNav.recoveryTarget('#error=access_denied&error_code=otp_expired'), '/login/#error=access_denied&error_code=otp_expired');
  for (const h of ['', '#fabrics', '#fabric-QL-000001']) assert.equal(win.KJNav.recoveryTarget(h), null);
});

test('로그인 화면: # 뒤를 Supabase 보다 먼저 남겨 두고, 링크로 온 사람은 자동으로 보내지 않는다', () => {
  const html = read('login/index.html');
  assert.ok(html.indexOf('window.KJ_HASH = location.hash') > 0 && html.indexOf('window.KJ_HASH = location.hash') < html.indexOf('supabase-js@2'));
  assert.match(html, /if \(KJ\.ready && !recovery\)/);
  assert.match(html, /resetPasswordForEmail\(email/); assert.match(html, /updateUser\(\{ password/);
});

test('약관·개인정보처리방침: 첫 화면과 가입 화면의 링크가 실제 화면으로 가고, 시연용 초안이라고 밝힌다', () => {
  for (const f of ['terms', 'privacy']) {
    const html = read(`${f}/index.html`);
    assert.match(html, /시연용 사이트의 초안/); assert.match(html, /아직 정하지 않은 것/);
    assert.ok(read('index.html').includes(`href="/${f}/"`)); assert.ok(read('login/index.html').includes(`href="/${f}/"`));
    for (const [, u] of html.matchAll(/(?:src|href)="(\/[^"#]*)"/g)) assert.ok(fs.existsSync(path.join(SITE, u.endsWith('/') ? `${u}index.html` : u)), u);
  }
});

test('결제 실패 화면: 주소에 적힌 글을 그대로 보여 주지 않는다 (남이 만든 안내 글이 뜰 수 있음)', () => {
  const js = read('pay/pay.js');
  assert.ok(!/showAlert\(f\.message/.test(js)); assert.match(js, /showAlert\(failText\(f\.code\)\)/);
});
