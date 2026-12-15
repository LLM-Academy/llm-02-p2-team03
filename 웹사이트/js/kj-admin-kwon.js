/* 큰장이음 — 관리자 화면의 디자이너 권 (2026-12-15 사용자): 지금 관리자가 할 일을 말해 준다.
 *   - 새 배너 승인, 들어온 광고 신청, 연장 신청이 있으면 깜짝 놀라 뛰어와서 알려 주고 그 칸으로 데려간다.
 *   - 할 일이 없으면 다음 배너가 언제 만들어지는지 말한다. 승인한 바로 뒤에는 기뻐한다 (admin/index.html 이 부른다).
 * 브라우저에서는 window.KJAdminKwon, 시험(node)에서는 module.exports.
 */
(function (root) {
  'use strict';

  var FACES = {
    basic: { src: '/images/kwon/kwon.webp', alt: '디자이너 권' },
    alert: { src: '/images/kwon/kwon-alert.webp', alt: '깜짝 놀라 뛰어오는 디자이너 권' },
    thanks: { src: '/images/kwon/kwon-thanks.webp', alt: '두 팔을 들고 기뻐하는 디자이너 권' }
  };
  var md = function (d) { return Number(String(d).slice(5, 7)) + '월 ' + Number(String(d).slice(8, 10)) + '일'; };
  function from(names) {
    var first = String(names[0]).replace(/\s*\(가상\)\s*$/, '');
    return names.length > 1 ? first + ' 외 ' + (names.length - 1) + '곳에서' : first + '에서';
  }

  /** s = { banner: 배너 상태(못 읽었으면 null), requests: 신청한 가게 이름들(못 읽었으면 null), extend: 연장 신청한 가게 이름들 }
   *  → { mood, title, text, links: [{ label, href }] } */
  function say(s) {
    var b = s.banner, todo = [], links = [];
    var add = function (text, label, href) {
      todo.push(text);
      if (!links.some(function (l) { return l.href === href; })) links.push({ label: label, href: href });
    };
    if (b && b.waiting) add(md(b.waiting.week) + ' 회차 새 배너가 승인을 기다려요.', '새 배너 보러 가기', '#wait-card');
    else if (b && b.missing && !b.making) add(md(b.period) + ' 회차 배너가 아직 없어요.', '새로 만들러 가기', '#wait-card');
    if (s.requests && s.requests.length) add(from(s.requests) + ' 광고를 신청했어요.', '신청 보러 가기', '#ads-card');
    if (s.extend && s.extend.length) add(from(s.extend) + ' 광고 연장을 신청했어요.', '연장 신청 보러 가기', '#ads-card');
    if (todo.length) return { mood: 'alert', title: '관리자님, 할 일이 ' + todo.length + '가지 있어요!', text: todo.join(' '), links: links };
    if (!b || !s.requests) return { mood: 'basic', title: '안녕하세요, 관리자님!', text: '지금 ' + (!b ? '배너' : '광고 신청') + ' 상태를 읽지 못했어요. 읽히는 대로 여기서 알려 드릴게요.', links: [] };
    return { mood: 'basic', title: '관리자님, 지금은 할 일이 없어요.', text: (b.making ? '새 배너를 만들고 있어요. 다 되면' : b.nextPeriod ? '다음 배너는 ' + md(b.nextPeriod) + ' 새벽에 만들어요. 새 배너나 광고 신청이 오면' : '새 배너나 광고 신청이 오면') + ' 제가 여기서 알려 드릴게요.', links: [] };
  }

  var KJAdminKwon = { FACES: FACES, say: say };
  if (typeof module !== 'undefined' && module.exports) module.exports = KJAdminKwon;
  else root.KJAdminKwon = KJAdminKwon;
})(typeof window !== 'undefined' ? window : globalThis);
