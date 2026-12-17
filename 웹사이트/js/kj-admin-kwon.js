/* 큰장이음 — 관리자 화면의 디자이너 권 (2026-12-15 사용자): 지금 관리자가 할 일을 말해 준다.
 *   - 새 배너 승인, 들어온 광고 신청, 연장 신청이 있으면 깜짝 놀라 뛰어와서 알려 주고 그 칸으로 데려간다.
 *   - 할 일이 없으면 다음 배너가 언제 만들어지는지 말한다. 승인한 바로 뒤에는 기뻐한다 (admin/index.html 이 부른다).
 *   - 배너를 바꾸다가 문제가 생기면(어느 단계가 멈춤, 승인 뒤 올리기 실패, 승인 열쇠 없음) 비상 얼굴로 무엇이 문제고 어떻게 풀지 먼저 말한다
 *     (2026-12-16 사용자). 규칙은 아래 '에이전트는 이렇게 움직여요' 칸의 빨간 상자와 같다 (hint · publishOf · trouble).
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
    run: { src: '/images/kwon/kwon-run.webp', alt: '열심히 뛰어가는 디자이너 권' },
    work: { src: '/images/kwon/kwon-work.webp', alt: '작업대에서 줄자로 원단을 재는 디자이너 권' } // 새 배너를 만드는 동안 (2026-12-16 사용자가 보낸 그림)
  };
  var md = function (d) { return Number(String(d).slice(5, 7)) + '월 ' + Number(String(d).slice(8, 10)) + '일'; };
  function from(names) {
    var first = String(names[0]).replace(/\s*\(가상\)\s*$/, '');
    return names.length > 1 ? first + ' 외 ' + (names.length - 1) + '곳에서' : first + '에서';
  }

  // ── 배너를 바꾸다 생긴 문제 ─────────────────────────────
  /** 멈춘 단계 이름 → [무엇이 문제인지, 어떻게 풀지] */
  function hint(n) {
    n = n || '';
    if (n.indexOf('자동 검사') === 0) return ['자동 검사에서 문제를 찾았어요 (글 길이·판촉 말·연락처, 깨진 사진, 빠진 칸 중 하나)', '승인 전에 위 비교표에서 오른쪽 배너를 꼭 확인하고, 이상한 칸은 [다시 만들기] 해 주세요'];
    if (n === '승인 뒤 올리기') return ['승인했는데 사이트 서버(Cloudflare)에 올리다 실패했어요. 사이트는 그대로예요', '잠시 뒤 위에서 다시 [승인]을 눌러 주세요. 계속 실패하면 배너 담당에게 알려 주세요'];
    if (n.indexOf('배너 만들기') === 0) return ['배너 글이나 사진을 만들다 멈췄어요. 대부분 제미나이·사진 AI 무료 양이 잠깐 모자라거나 인터넷이 끊긴 거예요', '무료 양이 바닥났으면 오전 9시(사진)·오후 4~5시(제미나이)에 다시 채워져요'];
    if (n.indexOf('미리보기') === 0 || n.indexOf('자동으로 웹에 올리기') === 0) return ['배너는 다 만들었는데 사이트 서버(Cloudflare)에 올리다 멈췄어요', '보통 다음 번에 풀려요'];
    if (/^(준비|새로 만들어도|Set up|Run actions)/.test(n)) return ['시작 준비(프로그램 받기)에서 멈췄어요. 배너를 만드는 자동 서버가 잠깐 느린 거예요', '보통 다음 번에 풀려요'];
    return ["'" + (n || '알 수 없는 단계') + "' 에서 멈췄어요", '계속 멈추면 배너 담당에게 실행 번호를 알려 주세요'];
  }
  /** 가장 최근 실행 뒤에 관리자가 승인해서 돈 '배너 올리기' (없으면 null) */
  function publishOf(b) {
    var p = b && b.progress, pub = b && b.lastPublish;
    return pub && p && Date.parse(pub.createdAt) >= Date.parse(p.createdAt) - 60000 && /^배너 승인/.test(pub.title) ? pub : null;
  }
  /** b = 배너 상태(못 읽었으면 null), canAct = 승인 열쇠가 있는지 → 문제 { step, why, how, retry, href } | null */
  function trouble(b, canAct) {
    if (canAct === false) return { step: '승인 열쇠', why: '승인·다시 만들기에 쓰는 열쇠(BANNER_ADMIN_TOKEN)가 아직 없어요. 지금은 눌러도 사이트 배너가 바뀌지 않아요', how: '배포 담당에게 Vercel 에 열쇠를 넣어 달라고 해 주세요', retry: false, href: '#wait-card' };
    if (!b) return null;
    var bad = ((b.progress && b.progress.steps) || []).filter(function (x) { return x.conclusion === 'failure'; })[0];
    var pub = publishOf(b), pubFailed = pub && pub.status === 'completed' && pub.conclusion !== 'success';
    if (!bad && !pubFailed) return null;
    var name = bad ? bad.name : '승인 뒤 올리기', h = hint(name);
    return { step: name, why: h[0], how: h[1], retry: Boolean(bad) && name.indexOf('자동 검사') !== 0, href: '#flow-card' };
  }

  /** s = { banner: 배너 상태(못 읽었으면 null), requests: 신청한 가게 이름들(못 읽었으면 null), extend: 연장 신청한 가게 이름들, works: 확인을 기다리는 손님 작품 수, fix: 새 배너 중 고치기를 추천한 칸 수,
   *        trouble: 배너를 바꾸다 생긴 문제(trouble() 의 결과, 없으면 null) }
   *  → { mood, title, text, links: [{ label, href }] } */
  function say(s) {
    var b = s.banner, todo = [], links = [];
    var add = function (text, label, href) {
      todo.push(text);
      if (!links.some(function (l) { return l.href === href; })) links.push({ label: label, href: href });
    };
    if (b && b.waiting) add(md(b.waiting.week) + ' 회차 새 배너가 승인을 기다려요.' + (s.fix ? ' 그중 ' + s.fix + '칸은 고치는 게 좋아 보여요.' : ''), '새 배너 보러 가기', '#wait-card');
    else if (b && b.missing && !b.making) add(md(b.period) + ' 회차 배너가 아직 없어요.', '새로 만들러 가기', '#wait-card');
    if (s.requests && s.requests.length) add(from(s.requests) + ' 광고를 신청했어요.', '신청 보러 가기', '#ads-card');
    if (s.extend && s.extend.length) add(from(s.extend) + ' 광고 연장을 신청했어요.', '연장 신청 보러 가기', '#ads-card');
    if (s.works) add('손님 작품 ' + s.works + '개가 확인을 기다려요.', '작품 보러 가기', '#works-card');
    var tr = s.trouble;
    if (tr) {
      var end = /[.!?]$/.test(tr.how) ? '' : '.';
      return {
        mood: 'alert',
        title: '비상, 비상! 배너를 바꾸다가 문제가 생겼어요.',
        text: tr.why + '. 이렇게 풀어 주세요: ' + tr.how + end + (tr.retry ? ' 30분 뒤에는 제가 자동으로 다시 해 볼게요.' : '') + (todo.length ? ' 할 일도 ' + todo.length + '가지 더 있어요.' : ''),
        links: [{ label: '문제 난 곳 보러 가기', href: tr.href }].concat(links.filter(function (l) { return l.href !== tr.href; }))
      };
    }
    if (todo.length) return { mood: 'alert', title: '관리자님, 할 일이 ' + todo.length + '가지 있어요!', text: todo.join(' '), links: links };
    if (!b || !s.requests) return { mood: 'basic', title: '안녕하세요, 관리자님!', text: '지금 ' + (!b ? '배너' : '광고 신청') + ' 상태를 읽지 못했어요. 읽히는 대로 여기서 알려 드릴게요.', links: [] };
    return { mood: b.making ? 'work' : 'basic', title: '관리자님, 지금은 할 일이 없어요.', text: (b.making ? '새 배너를 만들고 있어요. 다 되면' : b.nextPeriod ? '다음 배너는 ' + md(b.nextPeriod) + ' 새벽에 만들어요. 새 배너나 광고 신청이 오면' : '새 배너나 광고 신청이 오면') + ' 제가 여기서 알려 드릴게요.', links: [] };
  }

  // ── 고칠 배너 추천 (2026-12-17) ─────────────────────────
  /** 두 색 [r,g,b] → { light: 사진이 얼마나 밝은지, tint: 색 기운이 얼마나 다른지 } | null (Lab 으로 견준다) */
  function colorGap(a, b) {
    if (!a || !b) return null;
    var lab = function (c) {
      var v = c.map(function (x) { x /= 255; return x > 0.04045 ? Math.pow((x + 0.055) / 1.055, 2.4) : x / 12.92; });
      var f = function (t) { return t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116; };
      var x = f((0.4124 * v[0] + 0.3576 * v[1] + 0.1805 * v[2]) / 0.95047), y = f(0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]), z = f((0.0193 * v[0] + 0.1192 * v[1] + 0.9505 * v[2]) / 1.08883);
      return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
    };
    var p = lab(a), q = lab(b);
    return { light: q[0] - p[0], tint: Math.sqrt(Math.pow(q[1] - p[1], 2) + Math.pow(q[2] - p[2], 2)) };
  }
  var MIXED = /체크|꽃|플라워|플로럴|프린트|도트|무지개|페이즐리|자카드|카모/; // 여러 색이 섞인 원단은 평균 색으로 견주지 않는다
  /** d = AI 가 본 것(api/_banner_advice.mjs), colors = 화면이 잰 { fabric, photo } [r,g,b] (못 쟀으면 null)
   *  → { level: 'fix'(고치기 추천) | 'look'(한 번 봐 주세요) | 'ok' | 'unknown', why: [이유…], ask: 다시 만들 때 줄 부탁 } */
  function judge(d, name, colors) {
    if (!d) return { level: 'unknown', why: [], ask: '' };
    var p = { color: d.color, pattern: d.pattern, thing: d.thing, odd: d.odd };
    var c = colors && !MIXED.test((name || '') + ' ' + d.fabricLook) ? colorGap(colors.fabric, colors.photo) : null;
    var light = c && Math.abs(c.light) >= 14 ? c.light : 0;
    if (c) p.color = Math.max(p.color, light || c.tint >= 10 ? 1 : 0);
    if (!d.textThing || d.bigThing.indexOf(d.textThing) >= 0 || /원단/.test(d.bigThing)) p.thing = 0; // 원단만 찍은 사진은 어느 물건에나 어울린다
    var keys = Object.keys(p).filter(function (k) { return p[k]; }).sort(function (a, b) { return p[b] - p[a]; });
    if (!keys.length) return { level: 'ok', why: [], ask: '' };
    var WHY = {
      color: light ? '사진이 실제 원단보다 ' + (light > 0 ? '밝아요' : '어두워요') : '사진 속 색이 실제 원단과 조금 달라요',
      pattern: '사진 속 결·무늬가 실제 원단과 달라요 (실제: ' + d.fabricLook + ' / 사진: ' + d.photoLook + ')',
      thing: '글과 큰 사진의 물건이 달라요 (글: ' + d.textThing + ' / 사진: ' + d.bigThing + ')',
      odd: '사진에 이상한 모양이나 글씨가 있을 수 있어요'
    };
    var ASK = {
      color: light ? '원단을 실제처럼 더 ' + (light > 0 ? '어둡게' : '밝게') : '색을 실제 원단과 똑같이',
      pattern: '결과 무늬를 실제 원단과 똑같이 (' + d.fabricLook + ')',
      thing: '큰 사진에 ' + d.textThing + ' 전체가 보이게',
      odd: '이상한 모양과 글씨가 없게'
    };
    return { level: p[keys[0]] === 2 ? 'fix' : 'look', why: keys.map(function (k) { return WHY[k]; }), ask: (keys.map(function (k) { return ASK[k]; }).join(', ') + ' 그려 주세요').slice(0, 200) };
  }
  /** list = [{ slot, level, why, ask }] (judge 의 결과), name(slot) → 칸 이름
   *  → { title, text, fix: [칸…], look: [칸…], unknown: [칸…] } */
  function advise(list, name) {
    var of = function (lv) { return list.filter(function (x) { return x.level === lv; }).map(function (x) { return x.slot; }); };
    var fix = of('fix'), look = of('look'), unknown = of('unknown'), names = function (a) { return a.map(name).join(', '); };
    var text = [];
    if (look.length) text.push('한 번 봐 주세요: ' + names(look) + '.');
    if (unknown.length) text.push('아직 살펴보지 못했어요: ' + names(unknown) + '. 직접 봐 주세요.');
    return {
      title: fix.length ? '고치는 게 좋아 보여요: ' + names(fix) : unknown.length === list.length ? '새 배너를 아직 살펴보지 못했어요' : '꼭 고쳐야 할 칸은 못 찾았어요',
      text: text.join(' '), fix: fix, look: look, unknown: unknown
    };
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

  /** 비교표 오른쪽(새 배너)에 보여 줄 것 → { data, mode, redoing: [만드는 중인 칸…] } | null(보여 줄 새 배너 없음).
   *  몇 칸만 다시 만드는 동안에는 그 칸만 비우고 나머지는 계속 보여 준다. 전에는 7칸이 모두 비어 사라진 것처럼 보였다 (2026-12-17) */
  function newSide(b) {
    var of = function (data, week, mode, redoing) { return data && data.week === week ? { data: data, mode: mode, redoing: redoing } : null; };
    if (b.waiting) return of(b.preview, b.waiting.week, 'preview', []);
    var r = b.making && b.making.redo;
    return r ? of(r.from === 'live' ? b.live : b.preview, b.period, r.from, r.slots) : null;
  }

  /** [취소]를 누를 때 묻는 말. 자동 실행 규칙은 api/_banner_state.cjs 의 skipReason 과 같다 */
  function cancelText(b) {
    var next = !b || !b.live ? '' : b.live.week === b.period ? ' 다음 새 배너는 ' + md(b.nextPeriod) + ' 새벽에 만들어요.' : ' 새 배너는 내일 새벽에 다시 만들어요.';
    return '새 배너를 취소할까요? 사이트 배너는 지금 그대로예요.' + next + '\n취소한 배너는 다시 승인할 수 없어요.';
  }

  var KJAdminKwon = { FACES: FACES, hint: hint, publishOf: publishOf, trouble: trouble, say: say, advise: advise, judge: judge, colorGap: colorGap, cancelText: cancelText, newSide: newSide, start: start, step: step, show: show };
  if (typeof module !== 'undefined' && module.exports) module.exports = KJAdminKwon;
  else root.KJAdminKwon = KJAdminKwon;
})(typeof window !== 'undefined' ? window : globalThis);
