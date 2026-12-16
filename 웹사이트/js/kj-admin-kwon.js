/* 큰장이음 — 관리자 화면의 디자이너 권 (2026-12-15 사용자): 지금 관리자가 할 일을 말해 준다.
 *   - 새 배너 승인, 들어온 광고 신청, 연장 신청이 있으면 깜짝 놀라 뛰어와서 알려 주고 그 칸으로 데려간다.
 *   - 할 일이 없으면 다음 배너가 언제 만들어지는지 말한다. 승인한 바로 뒤에는 기뻐한다 (admin/index.html 이 부른다).
 *   - '고른 칸 다시 만들기'와 '승인'이 도는 동안에는 그 칸 안에서 뛰고, 정말 끝난 것을 확인하면 기뻐한다 (start · step · show).
 *     누른 것만으로는 끝났다고 하지 않는다: 다시 만들기는 새 배너가 보일 때, 승인은 올리기 실행이 성공했을 때.
 * 브라우저에서는 window.KJAdminKwon, 시험(node)에서는 module.exports.
 */
(function (root) {
  'use strict';

  var FACES = {
    basic: { src: '/images/kwon/kwon.webp', alt: '디자이너 권' },
    alert: { src: '/images/kwon/kwon-alert.webp', alt: '깜짝 놀라 뛰어오는 디자이너 권' },
    thanks: { src: '/images/kwon/kwon-thanks.webp', alt: '두 팔을 들고 기뻐하는 디자이너 권' },
    run: { src: '/images/kwon/kwon-run.webp', alt: '열심히 뛰어가는 디자이너 권' }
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

  // ── 도는 일 ──────────────────────────────────────────────
  var LATE = 10 * 60000; // 이만큼 아무 소식이 없으면 그만 뛴다
  var BROKEN = ['failure', 'timed_out', 'startup_failure'];
  var list = function (b, key) { return (b && b[key]) || []; };
  var ids = function (b) { return list(b, 'items').map(function (m) { return m.runId; }); };
  var find = function (arr, key, id) { return arr.filter(function (x) { return x[key] === id; })[0] || null; };

  /** 버튼을 누른 순간. kind: 'redo'(고른 칸 다시 만들기) | 'make'(모두 새로 만들기) | 'approve' (runId = 승인한 배너) */
  function start(kind, b, now, runId) {
    var item = kind === 'approve' ? find(list(b, 'items'), 'runId', runId) : null;
    return { phase: 'run', kind: kind, clicked: true, seen: now, run: kind === 'approve' ? runId : null, known: ids(b), was: item && item.decision ? item.decision.id : null };
  }
  function set(job, o) { var n = {}; for (var k in job) n[k] = job[k]; for (k in o) n[k] = o[k]; return n; }

  function stepRedo(j, b, now) {
    if (b.making) return j && j.phase === 'run' ? set(j, { run: b.making.id, seen: now }) : { phase: 'run', kind: 'make', clicked: false, seen: now, run: b.making.id, known: ids(b), was: null };
    if (j && j.phase === 'done' && !b.waiting) return null; // 그 배너를 승인했다 → '확인해 주세요'를 치운다
    if (!j || j.phase !== 'run') return j;
    // 새 배너: 시작할 때 없던 배너가 만들어졌다
    if (ids(b).some(function (id) { return j.known.indexOf(id) < 0; })) return set(j, { phase: 'done' });
    var run = find(list(b, 'runs'), 'id', j.run);
    if (run && run.status === 'completed' && BROKEN.indexOf(run.conclusion) >= 0) return set(j, { phase: 'fail' });
    if (!j.clicked) return null; // 이미 만든 회차라 쉬고 끝난 자동 실행
    return now - j.seen > LATE ? set(j, { phase: 'late' }) : j;
  }
  function stepApprove(j, b, now) {
    var going = list(b, 'items').filter(function (m) { return m.decision && m.decision.action === 'approve' && m.decision.status !== 'completed'; })[0];
    if (j && j.phase === 'done' && b.waiting) j = null; // 다음 새 배너가 왔다
    if (!j || j.phase !== 'run') return going ? { phase: 'run', kind: 'approve', clicked: false, seen: now, run: going.runId, known: [], was: null } : j;
    var m = find(list(b, 'items'), 'runId', j.run), d = m && m.decision;
    if (d && d.action === 'approve' && d.id !== j.was) {
      if (d.status === 'completed') return set(j, { phase: d.conclusion === 'success' ? 'done' : 'fail' });
      return set(j, { seen: now });
    }
    return now - j.seen > LATE ? set(j, { phase: 'late' }) : j;
  }
  /** 상태를 새로 읽을 때마다. b = 배너 상태 (못 읽었으면 null → 하던 대로) */
  function step(jobs, b, now) {
    return b ? { redo: stepRedo(jobs.redo, b, now), approve: stepApprove(jobs.approve, b, now) } : jobs;
  }

  var WORDS = {
    redo: { run: '고른 칸을 다시 만들고 있어요. 보통 1~3분 걸려요.', done: '다 만들었어요! 배너 비교에서 새 배너를 확인해 주세요.' },
    make: { run: '새 배너를 만들고 있어요. 다 되면 배너 비교에 나와요.', done: '다 만들었어요! 배너 비교에서 새 배너를 확인해 주세요.' },
    approve: { run: '새 배너를 사이트에 올리고 있어요. 보통 1~2분 걸려요.', done: '사이트에 올렸어요! 손님 화면에도 새 배너가 보여요.' }
  };
  /** 칸에 보여 줄 권 → { mood, text, busy } | null. busy 면 뛰는 중 */
  function show(box, j) {
    if (!j) return null;
    var w = WORDS[j.kind] || WORDS[box];
    if (j.phase === 'run') return { mood: 'run', text: w.run, busy: true };
    if (j.phase === 'done') return { mood: 'thanks', text: w.done, busy: false };
    if (j.phase === 'late') return { mood: 'basic', text: '아직 소식이 없어요. 화면을 새로 고침해 주세요.', busy: false };
    return { mood: 'alert', text: box === 'approve' ? '올리다가 멈췄어요. 사이트는 그대로예요. 잠시 뒤 다시 승인해 주세요.' : "만들다가 멈췄어요. 아래 '에이전트는 이렇게 움직여요'의 빨간 칸에 이유가 있어요.", busy: false };
  }

  /** [취소]를 누를 때 묻는 말. 자동 실행 규칙은 api/_banner_state.cjs 의 skipReason 과 같다 */
  function cancelText(b) {
    var next = !b || !b.live ? '' : b.live.week === b.period ? ' 다음 새 배너는 ' + md(b.nextPeriod) + ' 새벽에 만들어요.' : ' 새 배너는 내일 새벽에 다시 만들어요.';
    return '새 배너를 취소할까요? 사이트 배너는 지금 그대로예요.' + next + '\n취소한 배너는 다시 승인할 수 없어요.';
  }

  var KJAdminKwon = { FACES: FACES, say: say, cancelText: cancelText, start: start, step: step, show: show };
  if (typeof module !== 'undefined' && module.exports) module.exports = KJAdminKwon;
  else root.KJAdminKwon = KJAdminKwon;
})(typeof window !== 'undefined' ? window : globalThis);
