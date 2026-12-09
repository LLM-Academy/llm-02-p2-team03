// VOC 정리: 산업 분석·광고 글을 거르고, 블로그·인스타 게시물은 키워드 문장(+앞뒤 1문장)만 남긴다.
// 실행: voc분석 폴더에서 `npm run organize`
// 결과: data/voc_정리.csv (분석 대상), data/voc_제외.csv (거른 것과 이유), data/정리_보고.md
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { ROOT, DATA_DIR, readJson, readCsv, toCsv } from './core.mjs';

const REPO = path.resolve(ROOT, '..');
const cfg = readJson('정리_설정.json');

// ---------- 텍스트 다듬기 ----------
const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const isEmpty = (v) => !norm(v) || norm(v) === '-';

/** HTML 찌꺼기, 해시태그, 계정(@), 전화번호를 지운다. */
export function clean(s) {
  return norm(String(s ?? '')
    .replace(/<[^>]*>?/g, ' ')
    .replace(/[\w-]*(se-|class=|div)[\w-]*"?>?/g, ' ')
    .replace(/#[^\s#]+/g, ' ')
    .replace(/@[\w.]+/g, '@계정')
    .replace(/☎\s*[\d.\-\s]{6,}/g, '[전화번호]')
    .replace(/(?<!\d)0\d{1,3}[-. )]\s?\d{3,4}[-. ]\d{4}(?!\d)/g, '[전화번호]'));
}

/** 문장으로 나눈다. "1) 2) 3)" 번호, 줄바꿈, 문장부호 기준. 너무 긴 문장은 공백에서 자른다. */
export function sentences(text) {
  const parts = String(text ?? '')
    .split(/\n+|(?:^|\s)\d\)\s+|(?<=[.!?。…~])\s+|(?<=[다요죠]\.?)\s+(?=[가-힣A-Za-z])/)
    .map(norm)
    .filter((s) => s.length > 1);
  const out = [];
  for (const p of parts) {
    if (p.length <= 220) { out.push(p); continue; }
    let rest = p;
    while (rest.length > 220) {
      const cut = rest.lastIndexOf(' ', 180);
      out.push(rest.slice(0, cut > 60 ? cut : 180));
      rest = rest.slice(cut > 60 ? cut + 1 : 180);
    }
    if (rest) out.push(rest);
  }
  return out;
}

const KW = Object.fromEntries(Object.entries(cfg.키워드).map(([k, list]) => [k, list.map((p) => new RegExp(p))]));
const CATS = Object.keys(KW);

/** 문장에 걸린 키워드(카테고리별 실제로 맞은 글자). */
export function matchKeywords(s) {
  const hit = {};
  for (const c of CATS) {
    const m = KW[c].map((re) => s.match(re)?.[0]).filter(Boolean);
    if (m.length) hit[c] = [...new Set(m)];
  }
  return hit;
}

/** 키워드가 있는 문장과 앞뒤 1문장만 남긴다. 떨어진 묶음은 " … " 로 잇는다. */
export function extract(text) {
  const ss = sentences(text);
  const keep = new Set();
  const all = Object.fromEntries(CATS.map((c) => [c, new Set()]));
  ss.forEach((s, i) => {
    const hit = matchKeywords(s);
    if (!Object.keys(hit).length) return;
    for (const [c, ws] of Object.entries(hit)) ws.forEach((w) => all[c].add(w));
    for (const j of [i - 1, i, i + 1]) if (j >= 0 && j < ss.length) keep.add(j);
  });
  const idx = [...keep].sort((a, b) => a - b);
  let out = '';
  idx.forEach((j, k) => { out += (k === 0 ? '' : j === idx[k - 1] + 1 ? ' ' : ' … ') + ss[j]; });
  return { text: out, keywords: Object.fromEntries(CATS.map((c) => [c, [...all[c]]])), 문장수: ss.length, 남긴문장: idx.length };
}

/**
 * 미리보기와 3줄요약이 같은 문장을 다르게 잘라 겹친다.
 * 새 문장의 8글자 조각 중 60% 이상이 이미 남긴 문장들에 있으면 뺀다.
 */
export function dedupeSentences(list) {
  const key = (s) => s.replace(/[\s.…,!?~"'()]/g, '');
  const grams = (k) => { const g = []; for (let i = 0; i + 8 <= k.length; i++) g.push(k.slice(i, i + 8)); return g.length ? g : [k]; };
  const seen = new Set();
  const kept = [];
  for (const s of list) {
    const k = key(s);
    if (k.length < 2) continue;
    const g = grams(k);
    if (g.filter((x) => seen.has(x)).length / g.length >= 0.6) continue;
    g.forEach((x) => seen.add(x));
    // 새 문장이 앞서 남긴 짧은 문장을 통째로 품으면 앞의 것을 뺀다.
    for (let i = kept.length - 1; i >= 0; i--) if (kept[i].k.length >= 10 && k.includes(kept[i].k)) kept.splice(i, 1);
    kept.push({ s, k });
  }
  return kept.map((x) => x.s);
}

const hash = (s) => 'V' + crypto.createHash('sha1').update(s).digest('hex').slice(0, 8);
const has = (list, v) => list.some((x) => String(v ?? '').includes(x));
const adRe = new RegExp(cfg.광고표시.join('|'));

// ---------- 출처별 읽기 ----------
// 각 출처는 { 출처종류, 원본파일, 원본행, 날짜, 원본분류, 제목, 본문, key, 제외사유 } 를 만든다.
function* appReviews() {
  const f = 'voc/원단앱리뷰_00_전체_통합_리뷰.csv'; // 앱별 파일은 이 통합 파일과 같은 내용
  for (const [i, r] of readCsv(path.join(REPO, f)).entries()) {
    yield { 출처종류: '앱리뷰', 원본파일: f, 원본행: i + 1, 날짜: r.date_kst, 원본분류: r.service_name, 제목: norm(r.title), 본문: norm(r.content),
      key: `${r.date_kst}|${r.title}|${r.content}`, 제외사유: isEmpty(r.content) && isEmpty(r.title) ? '내용 없음' : '' };
  }
}

function* tistory() {
  for (const f of ['voc/서문시장_원단_티스토리_의견.csv', 'voc/서문시장_섬유시장_티스토리_의견.csv']) {
    for (const [i, r] of readCsv(path.join(REPO, f)).entries()) {
      const 유형 = r['글 유형'] ?? '';
      const keep = has(cfg.티스토리_남길글유형, 유형) && !has(cfg.티스토리_제외글유형, 유형);
      const body = ['의견 요약', '좋았던 점', '아쉬운 점', '긍정적 시각', '우려·문제점']
        .filter((k) => !isEmpty(r[k])).map((k) => (k === '의견 요약' ? norm(r[k]) : `[${k}] ${norm(r[k])}`)).join(' / ');
      yield { 출처종류: '티스토리', 원본파일: f, 원본행: i + 1, 날짜: r['작성일'], 원본분류: 유형, 제목: norm(r['글 제목']), 본문: body,
        key: r.URL || `${r['작성일']}|${r['글 제목']}`, 제외사유: keep ? '' : `글 유형: ${유형}` };
    }
  }
}

function* naverBlogs() {
  const pairs = [
    ['네이버 블로그 서문시장 원단 섬유 3년치', '블로그-서문시장'],
    ['네이버 블로그 원단 관련 3년치', '블로그-원단'],
    ['네이버 블로그 원단 섬유 국내앱 후기 3년치', '블로그-앱후기'],
  ];
  for (const [name, type] of pairs) {
    const fo = `리뷰 총모음/${name}.csv`;
    const fs3 = `voc/3줄요약/${name} (3줄요약).csv`;
    const orig = readCsv(path.join(REPO, fo));
    const summ = new Map(readCsv(path.join(REPO, fs3)).map((r) => [r.URL, r['3줄요약']]));
    for (const [i, r] of orig.entries()) {
      const 분류 = r['분류'] ?? r['후기유형'] ?? '';
      // 원문 미리보기 + 본문발췌 + 3줄요약을 모두 합친다. 같은 문장은 extract 전에 한 번만.
      const pieces = [r['요약'], r['본문발췌'], r['검색요약'], summ.get(r.URL)].filter((x) => !isEmpty(x)).map(clean);
      const body = dedupeSentences(pieces.flatMap(sentences)).join('\n');
      let 제외사유 = '';
      if (cfg.블로그_제외분류.includes(분류)) 제외사유 = `분류: ${분류}`;
      else if (cfg.앱후기_제외유형.includes(분류)) 제외사유 = `후기유형: ${분류}`;
      else if (adRe.test(body)) 제외사유 = `광고 표시: ${body.match(adRe)[0]}`;
      yield { 출처종류: type, 원본파일: fo, 원본행: i + 1, 날짜: r['작성일'], 원본분류: r['앱'] ? `${분류} · ${r['앱']}` : 분류,
        제목: clean(r['제목']), 본문: body, key: r.URL, 제외사유, 추출: true };
    }
  }
}

function* instaPosts() {
  const f = '리뷰 총모음/인스타그램 원단 섬유 최근1년 게시물.csv';
  for (const [i, r] of readCsv(path.join(REPO, f)).entries()) {
    const body = clean(r['본문전체'] || r['본문첫줄']);
    let 제외사유 = '';
    if (cfg.인스타게시물_제외분류.includes(r['게시물분류'])) 제외사유 = `게시물분류: ${r['게시물분류']}`;
    else if (r['댓글이벤트여부'] === 'Y') 제외사유 = '댓글 이벤트 게시물';
    else if (adRe.test(body)) 제외사유 = `광고 표시: ${body.match(adRe)[0]}`;
    else if (isEmpty(body)) 제외사유 = '내용 없음';
    yield { 출처종류: '인스타게시물', 원본파일: f, 원본행: i + 1, 날짜: r['게시일'], 원본분류: r['게시물분류'], 제목: '', 본문: body,
      key: r.URL, 제외사유, 추출: true };
  }
}

function* instaComments() {
  const f = '리뷰 총모음/인스타그램 원단 섬유 최근1년 댓글.csv';
  for (const [i, r] of readCsv(path.join(REPO, f)).entries()) {
    let 제외사유 = '';
    if (r['댓글이벤트게시물'] === 'Y') 제외사유 = '이벤트 게시물 댓글';
    else if (!cfg.인스타댓글_포함유형.includes(r['댓글유형'])) 제외사유 = `댓글유형: ${r['댓글유형']}`;
    yield { 출처종류: '인스타댓글', 원본파일: f, 원본행: i + 1, 날짜: r['댓글작성일'], 원본분류: `${r['댓글유형']} · 게시물 ${r['게시물분류']}`,
      제목: '', 본문: clean(r['댓글내용']), key: `${r['게시물URL']}|${r['댓글작성일']}|${r['댓글내용']}`, 제외사유 };
  }
}

// ---------- 실행 ----------
export const OUT_COLUMNS = ['voc_id', '출처종류', '원본파일', '원본행', '날짜', '원본분류', '제목', '원문', '불만키워드', '질문키워드', '칭찬키워드', '정보키워드', '키워드없음', '추출여부'];
const EX_COLUMNS = ['voc_id', '출처종류', '원본파일', '원본행', '날짜', '원본분류', '제외사유', '앞부분'];

export function organize() {
  const kept = [], excluded = [], seen = new Set();
  for (const gen of [appReviews, tistory, naverBlogs, instaPosts, instaComments]) {
    for (const x of gen()) {
      // 블로그는 세 파일에 같은 글(URL)이 들어 있을 수 있어 출처종류 없이 URL로만 묶는다.
      const id = hash(x.출처종류.startsWith('블로그') ? `블로그|${x.key}` : `${x.출처종류}|${x.key}`);
      const full = [x.제목, x.본문].filter(Boolean).join(' / ');
      if (!x.제외사유 && seen.has(id)) x.제외사유 = '중복';
      seen.add(id);
      const base = { voc_id: id, 출처종류: x.출처종류, 원본파일: x.원본파일, 원본행: x.원본행, 날짜: norm(x.날짜).slice(0, 10), 원본분류: x.원본분류 };
      if (x.제외사유) { excluded.push({ ...base, 제외사유: x.제외사유, 앞부분: norm(full).slice(0, 80) }); continue; }
      let 원문, kw, 추출여부;
      if (x.추출 && !cfg.추출_안하는_출처.includes(x.출처종류)) {
        const e = extract(x.본문);
        kw = e.keywords;
        // 제목의 키워드도 센다. 제목은 항상 앞에 붙인다.
        const tk = matchKeywords(x.제목);
        for (const [c, ws] of Object.entries(tk)) kw[c] = [...new Set([...kw[c], ...ws])];
        원문 = [x.제목, e.text || norm(x.본문).slice(0, cfg.키워드없을때_남길글자수)].filter(Boolean).join(' / ');
        추출여부 = e.text ? `${e.남긴문장}/${e.문장수}문장` : '키워드 없어 앞부분';
      } else {
        원문 = norm(full);
        kw = Object.fromEntries(CATS.map((c) => [c, []]));
        for (const s of sentences(full)) for (const [c, ws] of Object.entries(matchKeywords(s))) kw[c].push(...ws);
        for (const c of CATS) kw[c] = [...new Set(kw[c])];
        추출여부 = '전체';
      }
      const none = CATS.every((c) => !kw[c].length);
      kept.push({ ...base, 제목: x.제목, 원문, 불만키워드: kw.불만.join(', '), 질문키워드: kw.질문.join(', '), 칭찬키워드: kw.칭찬.join(', '), 정보키워드: kw.정보.join(', '),
        키워드없음: none ? 'Y' : '', 추출여부 });
    }
  }
  return { kept, excluded };
}

function report(kept, excluded) {
  const types = [...new Set([...kept, ...excluded].map((r) => r.출처종류))];
  const n = (arr, t, f = () => true) => arr.filter((r) => r.출처종류 === t && f(r)).length;
  const rows = types.map((t) => `| ${t} | ${n(kept, t) + n(excluded, t)} | ${n(excluded, t)} | **${n(kept, t)}** | ${n(kept, t, (r) => r.불만키워드)} | ${n(kept, t, (r) => r.질문키워드)} | ${n(kept, t, (r) => r.칭찬키워드)} | ${n(kept, t, (r) => r.키워드없음)} |`);
  const sum = (f) => kept.filter(f).length;
  const reasons = Object.entries(excluded.reduce((m, r) => {
    const k = `${r.출처종류} · ${r.제외사유.replace(/: .*/, (m2) => (m2.length > 30 ? m2.slice(0, 30) + '…' : m2))}`;
    m[k] = (m[k] ?? 0) + 1;
    return m;
  }, {})).sort((a, b) => b[1] - a[1]);
  return `# VOC 정리 보고

> \`npm run organize\` 로 만든 파일. 직접 고치지 말고 \`정리_설정.json\` 을 고친 뒤 다시 실행한다.
> 만든 날: ${new Date().toISOString().slice(0, 10)}

## 출처별 건수

| 출처 | 전체 | 제외 | 남김 | 불만 키워드 | 질문 키워드 | 칭찬 키워드 | 키워드 없음 |
|---|---|---|---|---|---|---|---|
${rows.join('\n')}
| **합계** | ${kept.length + excluded.length} | ${excluded.length} | **${kept.length}** | ${sum((r) => r.불만키워드)} | ${sum((r) => r.질문키워드)} | ${sum((r) => r.칭찬키워드)} | ${sum((r) => r.키워드없음)} |

- 키워드 건수는 "그 키워드가 한 번이라도 나온 VOC 수"이다. 한 VOC가 여러 칸에 들어갈 수 있다.
- 키워드는 판정이 아니라 **찾기용 표시**이다. "안 되"가 나와도 불만이 아닐 수 있다. 실제 유형은 검수에서 정한다.

## 제외 이유

| 이유 | 건수 |
|---|---|
${reasons.map(([k, v]) => `| ${k} | ${v} |`).join('\n')}

## 정리 규칙

- **거르기**: 블로그는 \`분류\`·\`후기유형\` 열, 인스타 게시물은 \`게시물분류\`, 티스토리는 \`글 유형\`으로 산업 분석·광고 글을 뺀다. 본문에 광고 표시(원고료, 협찬, 체험단 등)가 있어도 뺀다.
- **인스타 댓글**: 이벤트 게시물 댓글, 이모지, 친구 태그, 게시자 본인 댓글은 뺀다. 질문·불만·의견·구매의사·칭찬을 남긴다.
- **추출** (블로그, 인스타 게시물): 원문 미리보기 + 본문발췌 + 3줄요약을 합친 뒤, 키워드가 있는 문장과 앞뒤 1문장만 남긴다. 제목은 항상 붙인다. 키워드가 없으면 앞 ${cfg.키워드없을때_남길글자수}자를 남기고 \`키워드없음=Y\`.
- **그대로** (앱 리뷰, 티스토리, 인스타 댓글): 짧아서 전체를 쓴다.
- **칭찬도 남긴다.** 페인포인트를 도출할 때 불만 위주로 고르고, 칭찬은 강점 참고로 쓴다.
- **지운 것**: 블로그명, 인스타 계정, 댓글 작성자, URL은 넣지 않는다. 본문의 @계정은 \`@계정\`, 전화번호는 \`[전화번호]\`로 바꾼다. 해시태그와 HTML 찌꺼기는 지운다.
- **추적**: \`원본파일\` + \`원본행\`으로 원래 행을 찾을 수 있다.
`;
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const { kept, excluded } = organize();
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(path.join(DATA_DIR, 'voc_정리.csv'), toCsv(kept, OUT_COLUMNS));
  fs.writeFileSync(path.join(DATA_DIR, 'voc_제외.csv'), toCsv(excluded, EX_COLUMNS));
  fs.writeFileSync(path.join(DATA_DIR, '정리_보고.md'), report(kept, excluded));
  console.log(`남김 ${kept.length}건, 제외 ${excluded.length}건 → data/voc_정리.csv, data/voc_제외.csv, data/정리_보고.md`);
}
