# 큰장이음 주간 배너 에이전트 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**목표 (처음 계획):** 매주 월요일 05:00에 6가지 조건별 배너 6장과 배너마다 '더보기' 추천 원단을 만들어 `out/<주>/banners.json`에 저장하고, 시연 화면에 띄운다.

> **지금 상태 (2026-12-13)** — 아래 계획과 달라진 것. 자세한 것은 `상태판.md`.
> - 폴더 `자동 이미지 생성 에이전트/`(처음 이름 `배너에이전트/`), `main` 브랜치. GitHub Actions 가 **3일마다(2026-12-14 부터) 한국 시간 05:17** 에 배너 **7장**을 만들고, 사람이 승인하면 Cloudflare Pages 에 올린다. 결과는 `out/<회차>/plan.json`, 올리는 묶음은 `site/current.json`.
> - 칸 7개: ① 행사·기념일 ② 계절 원단 ③ DIY 추천 ④ 아기 엄마 ⑤ 패션 트렌드 ⑥ 손님이 많이 찾는 원단 ⑦ 새로 들어온 원단.
> - 배너 배치(2026-12-14 새벽): 사진 위에 글을 얹는 배치 9가지 중 한 회차 7장이 모두 다른 배치를 쓰고 회차마다 바뀐다(`scripts/text_room.mjs` assignLooks → current.json `look`). 사진 주문서에는 그 배치의 글 자리 문장을 넣는다. 웹사이트는 여기에 꾸밈(카드 모양·덮는 색·영어 제목·장식·버튼)을 더해 그리고, 사진이 없으면 배너 색으로 그린 원단 무늬를 쓴다.
> - '더보기'는 점수로 고르지 않고 **가장 잘 맞는 관련 원단 30개까지**: 소재·용도(⑤는 색·무늬도)가 맞는 원단, 잘 맞는 순서(묶음 → 맞은 조건 수 → 문구에 적힌 소재끼리 번갈아) → 가게를 돌아가며. 웹사이트는 가게별로 묶어 보여 준다. 4개보다 적으면 계절의 비슷한 원단으로 채우고, ④는 아기 피부에 거친 원단을 뺀다(`scripts/recommend.mjs`).
> - ⑤ 트렌드: AI 웹 검색(기사·패션위크·올해의 컬러) → 구글 뉴스 제목 → 서울패션위크 컬렉션 단어(`data/runway.json`, 사람이 시즌마다 채움)·올해의 컬러 → 빈 칸은 서문시장 입고 원단 → 원단 자료도 없을 때만 계절 기본값. 시장에 원단이 있는 단어만 쓴다(`scripts/trend.mjs`).
> - ⑥ 단어: 최근 검색량이 가장 많은 단어(같으면 많이 는 단어).
> - 배너 글씨: 큰 영어 제목(정해 둔 표에서만, `scripts/english.mjs`) + 한글 제목. 판촉 말(모음전·기획전·이벤트·한정·증정·무료·1+1 등)도 금지.
> - 사진: Cloudflare 그림 AI → 안 되면 Pixabay. 원단 무늬가 주인공인 카탈로그 연출, 사람이 나와도 됨(일그러진 손·얼굴은 검수에서 떨어뜨림). AI 가 사진을 보고 검수한다(`scripts/review.mjs`).

**구조:** 규칙(달력·추천 점수·검사)은 코드가, 말과 판단(트렌드 정리·문구·검수·추천 이유)은 글 쓰는 AI(기본 제미나이 무료 등급, Claude로 바꿔 끼울 수 있음)가, 사진은 이미지 생성 AI가 맡는다. 단계마다 파일 하나가 한 가지 일을 하고, `run_weekly.mjs`가 순서대로 부른다. 키가 없어도 `--offline`으로 끝까지 돌 수 있게, AI 부분은 저장해 둔 예시 응답으로 바꿔 끼울 수 있다.

**기술:** Node 24, ESM `.mjs`, 내장 `fetch`·`node:http`·`node:assert`. 제미나이는 REST를 `fetch`로 부른다. 외부 패키지는 Claude로 바꿔 끼울 때 쓰는 공식 SDK `@anthropic-ai/sdk` 하나.

**기획서:** [큰장이음 주간 배너 자동 생성 에이전트 기획서](https://claude.ai/artifact/Xt6cQapaBP69u93Nn8422X), 사본 `큰장이음_주간배너_자동생성_에이전트_기획서.pdf`

## 전체 제약

- 폴더: 저장소 루트의 `자동 이미지 생성 에이전트/`(처음 이름 `배너에이전트/`). 실행은 이 폴더에서 `npm test`, `npm run …`.
- 칸 순서와 id는 고정(처음 6칸): `holiday` 공휴일·기념일, `season` 계절 원단, `school` 졸업·입학, `baby` 아기 엄마, `trend` 패션 트렌드, `search` 손님이 많이 찾는 원단. → 2026-12-11 부터 7칸 `holiday` 행사·기념일(졸업·입학은 ① 칸에 합침), `season`, `diy`, `baby`, `trend`, `search`, `new`.
- 날짜는 `'YYYY-MM-DD'` 문자열. 날짜 계산은 UTC 자정 기준으로 해서 시간대 때문에 하루 밀리지 않게 한다. 한 주는 월요일 날짜로 부른다(2026-12-14 부터는 3일 단위 회차, 회차 첫날 날짜로 부른다).
- 크롤링 금지. 데이터는 공식 API, 팀 규칙표(`rules/*.json`), 우리 사이트 기록에서만 받는다.
- 문구에 가격·할인을 넣지 않는다. 금지: `가격`, `할인`, `최저가`, `세일`, `특가`, `%`, 숫자+`원`(예: `9,900원`). 2026-12-12 부터 판촉 말(`모음전`, `기획전`, `이벤트`, `한정`, `증정`, `무료`, `1+1`, `사은품`, `쿠폰`)도 금지하고, 사진 주문서에서도 뺀다.
- 글자 수: 작은 문구 16자, 제목 12자, 설명 2줄 각 20자 이하(띄어쓰기 포함).
- 상자 배경과 글자의 대비는 4.5:1 이상.
- 가상 가게·원단에는 `"시연용 가상 데이터"`를 붙인다. AI 사진에는 `'AI 생성 이미지'`를 표시한다.
- 키는 `배너에이전트/.env`에만 둔다. `.env.example`에는 이름만 적는다. 로그에 키를 찍지 않는다.
- 글 쓰는 AI는 `.env`의 `AI_PROVIDER`로 고른다(비우면 열쇠가 있는 쪽, 둘 다 있으면 제미나이). 2026-12-10 사용자 결정: 무료인 제미나이를 쓴다.
- 제미나이 모델 기본값은 `gemini-3.8-flash`(`GEMINI_MODEL`로 바꿈). 무료 등급은 구글 검색 연결이 막혀 있을 수 있어, 트렌드 검색이 안 되면 계절 원단표의 색·소재·무늬로 대신하고 `fallback: true`를 남긴다. (2026-12-13 바뀜: 검색이 안 되면 뉴스 → 서울패션위크 → 서문시장 입고 순서로 대신하고, 계절 기본값은 원단 자료도 없을 때만 쓴다)
- Claude를 쓸 때 모델 기본값은 `claude-opus-5-5`(`CLAUDE_MODEL`로 바꿈). 거절 대비로 서버 쪽 `fallbacks: "default"`를 켠다.
- 커밋은 사용자가 요청할 때만 한다.

## 검토할 곳 (테스트가 따로 지키는 것)

1. 특일 정보 API의 공휴일 이름이 행사표 이름과 다를 수 있다(예: `기독탄신일`). 행사표에 API 이름 목록(`kasiNames`)을 두고, 2단계에서 실제 응답 이름과 대조한다.
2. 6주 안에 판매 행사도, 시즌 행사도 없는 주도 ① 칸이 비면 안 된다. 가장 가까운 다음 판매 행사를 "미리 준비"로 건다. (1단계 테스트)
3. 관리자가 수요일에 '지금 만들기'를 눌러도 그 주 월요일 묶음이 나와야 한다. (1단계 테스트)
4. 12월 말 주는 다음 해 공휴일이 있어야 설날을 본다. 달력 판단은 두 해 공휴일을 합쳐 받는다. (1단계 테스트)
5. 맞는 원단이 3개보다 적어도 빈 화면 대신 있는 것과 '비슷한 원단 더 찾기'가 나와야 한다. (3단계 테스트)

---

### 1단계: 뼈대, 규칙표, 달력 판단

**파일:**
- 만들기: `배너에이전트/package.json`, `.env.example`
- 만들기: `배너에이전트/rules/season.json`, `rules/events.json`, `rules/school.json`
- 만들기: `배너에이전트/scripts/lib.mjs`, `scripts/calendar.mjs`
- 테스트: `배너에이전트/scripts/test.mjs` (팀의 다른 폴더처럼 `t(이름, 함수)` 모양)

**주고받는 것:**
- 만든다: `weekStart(date) -> string`, `addDays(date, n) -> string`, `daysBetween(a, b) -> number`, `loadEnv()`, `readJson(상대경로)`
- 만든다: `pickCalendarThemes(week, holidays, rules) -> { holiday, season, school, baby }`
  - `holidays`: `[{ date, name }]` (두 해치를 합친 배열)
  - `rules`: `{ season, events, school }` (rules 폴더의 세 파일)
  - 각 값은 `Theme`: `{ slot, label, theme, scene, fabrics, colors?, thickness?, daysLeft?, early, memorial, showMore, source }`

**규칙표에 넣을 값 (기획서 표 그대로, 작성자 판단 표시):**
- 계절: 봄 3~5월, 여름 6~8월, 가을 9~11월, 겨울 12~2월. 실행 날짜 + 14일이 든 달의 계절을 쓴다(2주 전부터 다음 계절).
- 행사: 설날, 3·1절(기리는 날), 어린이날·어버이날, 현충일(기리는 날), 광복절(기리는 날), 추석, 크리스마스·연말.
- 시즌 행사: 봄맞이 집 꾸미기 02-10~04-10, 가정의 달 05-01~05-31, 장마 06-07~07-20, 여름휴가 07-21~08-31, 가을 나들이·캠핑 09-16~11-14. 기획서에는 장마("6월 말~7월")와 여름휴가("7~8월")만 있었다. 1년을 돌려 보니 5월에 '크리스마스 미리 준비'가 나와 세 개를 더하고 기간을 나눴다(작성자 판단, 팀 검토 필요).
- 학교: 졸업 12-21~01-31, 입학 준비 02-01~03-14, 소풍·현장체험 04-01~05-31, 여름방학 07-01~08-31, 학예회 10-01~11-30. 어디에도 안 들면 가장 가까운 다음 행사를 `early: true`로 쓴다.

**① 칸 고르는 순서:** 이번 주(월~일)에 기리는 날이 있으면 기념 배너(`showMore: false`) → 28일 안의 판매 행사 중 가장 가까운 것 → 42일 안이면 `early: true` → 이번 주가 든 시즌 행사 → 가장 가까운 다음 판매 행사(`early: true`, `source: 'nearest'`). 표에 없는 공휴일(신정, 부처님오신날, 개천절, 한글날, 대체공휴일)은 건너뛴다.

- [ ] **테스트 쓰기:** `test.mjs`에 아래를 넣는다.
  - `weekStart('2026-12-23') === '2026-12-21'`, 일요일 `'2026-12-27'`도 `'2026-12-21'`
  - 2026-12-21 주, 공휴일 `[{2026-12-25 기독탄신일}]` → ① `크리스마스·연말`, `daysLeft 4`, `early false`, ② `겨울`, ③ `졸업`, ④ 원단에 `누빔`
  - 2027-01-25 주, 설날 2/6~2/8 → ① `설날`, `daysLeft 12`
  - 2027-03-01 주, `삼일절` → ① `memorial true`, `showMore false`, ② `봄`, ③ `입학 준비`
  - 2027-07-05 주, 광복절·추석만 있음 → ① `장마`(`source 'season-event'`), ③ `여름방학`
  - 2027-10-04 주, 추석이 지남 → ① `가을 나들이·캠핑`, 2027-05-10 주 → ① `가정의 달`, 2027-03-08 주 → ① `봄맞이 집 꾸미기`
  - 시즌 행사를 뺀 규칙으로 2027-03-08 주 → ① `어린이날·어버이날`, `early true`, `source 'nearest'`
  - 2026-12-28 주, 2027 설날 2/6 → ① `설날`, `early true`
  - 2027-08-09 주, 광복절 8/15·추석 9/15 → ① 광복절 기념 배너
  - 2027-02-15 주 → ② `봄`, 2027-02-08 주 → ② `겨울`
  - 2026-12-07 주 → ③ `졸업`, `early true`
- [ ] **실패 확인:** `npm test` → `calendar.mjs`가 없어 실패
- [ ] **만들기:** `lib.mjs`, `calendar.mjs`, 규칙표 세 개
- [ ] **통과 확인:** `npm test` → 모든 줄 `ok -`
- [ ] **사용자 확인:** `npm run themes -- 2026-12-21`로 그 주의 ①~④ 주제를 표로 본다

### 2단계: 특일 정보 API 연결

**파일:** 만들기 `scripts/holidays.mjs`, 결과 `rules/holidays_2026.json`, `rules/holidays_2027.json`. 테스트는 `test.mjs`에 더한다.

**주고받는 것:**
- 만든다: `parseHolidayItems(json) -> [{ date, name }]`, `fetchHolidayYear(year, { key, fetchFn }) -> [{ date, name }]`
- 쓴다: 1단계 `loadEnv()`
- 파일 모양: `{ year, source: '한국천문연구원 특일 정보 (공공데이터포털 15012690)', fetchedAt, items: [{ date, name }] }`

- [ ] **테스트:** 응답의 `item`이 배열일 때, 하나라서 객체일 때, 비어 있을 때 모두 파싱한다. `locdate 20270207 → '2027-02-07'`. `isHoliday`가 `'Y'`인 것만 남긴다. 오류 메시지에서 `serviceKey=***`로 가린다.
- [ ] **만들기:** `getRestDeInfo`를 1~12월 12번 부른다(`solYear`, `solMonth`, `_type=json`, `numOfRows=50`). 키는 `.env`의 `DATA_GO_KR_KEY`.
- [ ] **실제 호출:** `npm run holidays -- 2027` → `rules/holidays_2027.json`. 설날 2/6~2/8, 추석 9/14~9/16 근처가 들어 있는지, 이름이 `events.json`의 `kasiNames`와 맞는지 본다. 다르면 `kasiNames`를 고친다.
- [ ] **사용자 확인:** 2027 설날·추석 날짜를 우주항공청 월력요항 보도와 대조

### 3단계: 시연용 원단 데이터와 추천 점수

**파일:** 만들기 `scripts/make_demo_fabrics.mjs`, 결과 `data/fabrics.json`, 만들기 `scripts/recommend.mjs`

**주고받는 것:**
- 원단 모양: `{ id: 'F-0001', name, kind, materials[], colors[], thickness, patterns[], uses[], widthCm, store, floor, photo, soldOut, hidden, demo: true }`
- 조건 모양(`fabricQuery`): `{ materials[], thickness, colors[], patterns[], uses[], avoid[] }`
- 만든다: `scoreFabric(fabric, query) -> { score, matched }`, `shortlist(fabrics, query, { limit: 20, perStore: 2, minScore: 3 }) -> [{ fabric, score, matched }]`, `finalizeRecommendations(picks, candidates) -> { items: [{ fabricId, reason, score }], needsHelper }`

- [ ] **테스트:** 점수는 소재 3, 용도 2, 색 2, 두께 1, 무늬 1(칸마다 하나라도 맞으면 그 점수). 3점 미만·품절·숨김은 빠진다. 한 가게 2개까지. 20개까지, 점수 높은 순, 같으면 id 순. `finalizeRecommendations`는 후보에 없는 id를 버리고 6개까지 채우며, 2개만 맞으면 `needsHelper: true`.
- [ ] **만들기:** 가상 가게 12곳, 원단 72개(6칸 × 12). 파일 맨 위 `note: "시연용 가상 데이터"`.
- [ ] **사용자 확인:** `npm run recommend -- 2026-12-21 baby`로 겨울 아기 원단 후보 20개를 본다

### 4단계: 글 쓰는 AI 연결 (제미나이 키 필요)

**파일:** 만들기 `scripts/ai.mjs`, `scripts/providers/gemini.mjs`, `scripts/providers/claude.mjs`, `scripts/trend.mjs`, `scripts/plan.mjs`, `scripts/review.mjs`, `scripts/pick.mjs`, 예시 응답 `data/examples/*.json`

**주고받는 것:**
- 만든다: `makeAi({ env }) -> ai`. `ai`는 `{ name, model, json({ system, prompt, schema }) -> string, search({ system, prompt }) -> { text, sources[] } }` 모양으로 제미나이·Claude가 같다
- 만든다: `askJson({ ai, system, prompt, schema, validate? }) -> object` (거절이면 오류, 모양이 틀리면 한 번 다시 요청)
- 만든다: `summarizeTrends({ ai, week, season }) -> { colors[3], materials[3], patterns[3], summary, sources[], fallback }` (제미나이는 `googleSearch` 도구, Claude는 `web_search_20260318` 최대 5번) — 2026-12-13 바뀜: 칸마다 3개까지(근거 없으면 비움), `fabrics` 를 주면 빈 칸을 서문시장 입고로 채우고 `via`(search·news·news-words·runway·market)를 남긴다
- 만든다: `planBanners({ ai, week, themes, trends, searchWord, rules }) -> Draft[6]`, `checkDraft(draft, rules) -> { errors[], textColor }`, `contrastRatio(hexA, hexB) -> number`
- 만든다: `pickRecommendations({ ai, banner, candidates }) -> [{ fabricId, reason }]`
- `reviewImage({ client, image, draft }) -> { passed, problems[] }`는 사진이 생기는 5단계로 옮겼다
- 트렌드는 '웹 검색 → JSON 정리' 두 번으로 나눈다(구조화 출력과 검색 출처 표시가 부딪칠 수 있어서)
- 테스트용: 제미나이는 가짜 `fetch`, Claude는 가짜 `client`, 나머지는 가짜 `ai`를 넣는다

- [ ] **테스트:** `checkDraft`가 13자 제목, `9,900원`, 8월 묶음의 `기모`를 잡는다. `contrastRatio('#FFFFFF', '#000000') === 21`. 가짜 AI로 `planBanners`가 6칸을 순서대로 돌려준다. 제미나이 열쇠는 주소가 아니라 머리글로만 보낸다. 검색이 막히면 계절 기본값으로 대신한다(2026-12-13 바뀜: 서울패션위크·서문시장 입고로 대신).
- [ ] **만들기:** 시작 전에 SDK 문서에서 구조화 출력과 웹 검색을 같은 요청에 쓸 수 있는지 확인한다. 안 되면 트렌드는 검색 요청 뒤에 정리 요청을 한 번 더 한다.
- [ ] **실제 호출:** `npm run trend -- 2026-12-21` 한 번. 출처 링크를 사람이 연다.

### 5단계: 배너 디자인과 사진

**2026-12-11 사용자 결정:** 배너는 **넓은 사진 한 장(16:5)이 배너 전체**를 채우고, **글은 사진 위 오른쪽**에 반투명 크림색 막을 깔고 왼쪽 정렬로 얹는다(작은 한 줄 → 큰 제목(포인트 색) → 설명 2줄 → 원단 더보기). 글씨체 Pretendard·Noto Serif KR(SIL OFL). 2026-12-13 사용자 요청(천가게 배너 글씨 참고): 작은 영어 줄(Lato) + 큰 영어 제목(Cormorant Garamond, 첫 단어 기울임)을 한글 제목 위에 더했다. 영어 제목은 `scripts/english.mjs` 표에서만 고른다(AI 가 쓰지 않음).

**2026-12-11 사용자 정정:** 사진 장면 조건(크림색 방·창가 빛, 왼쪽 나무 탁자에 소품, 오른쪽 절반은 글 자리로 비우기, 글씨·사람·손·로고 없음)은 사용자가 정한 적이 없다. 작성자가 예시 사진을 보고 붙인 것이라 주문서에서 뺐다. 장면(장소·빛·구도)은 제미나이가 칸마다 정한다. 이어서 사용자 요청("제미나이가 생각해서 하도록"): 웹사이트 디자인 사진 15장도 코드가 정해 둔 장면(호두나무 탁자·나무 의자 등)과 글씨·사람 금지를 지우고, 제미나이가 자리 크기(세로로 긴·정사각형·가로로 긴)에 맞춰 장면을 쓴다(designPrompts). 묘사가 빠진 자리는 큰 사진 묘사를 쓴다. 이어서 사용자 요청: 칸마다 가장 잘 어울리는 장면을 고르되 **저번 회차 사진과 다르게**. 회차마다 사진 주문서를 `history.json`의 `scenes`에 남기고, 다음 회차에 제미나이에게 "같은 칸의 지난 사진과 장소·빛·구도·소품 배치를 다르게"라며 함께 보낸다(`scripts/scenes.mjs`). 장면이 기록되지 않은 회차(12/14 전, 고정 장면 시절)는 그때 장면을 '피할 장면'으로만 알려 준다(주문서에는 넣지 않음).

**사진 순서 (사용자 결정: Cloudflare 먼저, 안 되면 Pixabay):**
1. Cloudflare Workers AI `@cf/black-forest-labs/flux-2-klein-4b`로 1600×512 넓은 사진 한 장을 새로 그린다. 한 장 약 100 뉴런(무료 하루 10,000). 주문서 = AI(제미나이)가 쓴 사진 묘사(원단·만든 물건·소품 + 장소·빛·구도) 그대로. 코드는 장면 조건을 덧붙이지 않는다. (2026-12-13 사용자 요청: '원단 무늬가 주인공인 카탈로그 연출'을 AI 에게 지시하고, 그 한 문장이 빠진 주문서에만 코드가 붙인다. 사람이 나와도 된다)
2. Cloudflare가 실패한 칸은 Pixabay 무료 사진 후보(원단·바느질 태그만, 사람·음식·자동차 제외)를 모아 **제미나이가 직접 보고** 왼쪽·오른쪽 두 장을 고른다. 출처를 화면에 표시(API 규칙).
- 확인한 것: 제미나이 무료는 그림 한도 0, Hugging Face는 무료 크레딧 없음, Pollinations는 열쇠 필요·워터마크, Pexels는 새 열쇠 발급 멈춤(2026-12-11).

**파일:** `scripts/image.mjs`(Cloudflare·Pixabay·Pexels, AI 사진 고르기), `scripts/render.mjs`, `scripts/serve.mjs`

### 6단계: 한 번에 돌리기 — 완료

**칸 (2026-12-11 사용자 요청으로 7칸):** ① 행사·기념일(크리스마스·설날·추석·3·1절·할로윈·졸업·입학, 2026-12-13 '행사·이벤트'에서 이름 바꿈) ② 계절 원단 ③ DIY 추천(`rules/diy.json`, 주마다 바뀜, 기간 있는 만들기는 그 기간만) ④ 아기 엄마 ⑤ 패션 트렌드 ⑥ 손님이 많이 찾는 원단 ⑦ 새로 들어온 원단(작성자 추가, 4주 안에 들어온 원단)

- `npm run weekly [-- 날짜]` = `scripts/run_weekly.mjs`: 공휴일 → 글·더보기 → 사진 → 미리보기. 모두 성공해야 `out/current.json`을 바꾼다(실패하면 지난주 배너 그대로).
- ⑥칸 단어: `scripts/search_rank.mjs` — 최근 검색량(가장 최근 주)이 가장 많은 단어, 같으면 4주 동안 많이 는 단어(2026-12-13 바뀜, 처음에는 증가가 가장 큰 단어). 지난 2회차에 쓴 단어 제외. 데이터 `data/search_counts.json`(시연용 가상).
- 제미나이 무료 양이 끝나 원단 고르기가 실패해도 규칙 점수 순으로 채워 배너는 저장한다. (2026-12-11 부터 '더보기'는 점수 없이 관련 원단(잘 맞는 30개까지)이라 AI 원단 고르기를 하지 않는다)
- 미리보기: `npm run serve` → http://localhost:4173/current

### 7단계: 매주 자동 실행 — 등록함

- 2026-12-11 사용자 허락으로 Windows 작업 스케줄러에 "서문시장 주간 배너" 등록: 매주 월요일 05:00, 꺼져 있었으면 다음에 켤 때 실행. `scripts/weekly.cmd` → `out/weekly.log`. (지금 웹 배너는 아래 GitHub Actions 가 3일마다 만든다. Windows 작업은 내 컴퓨터용 예전 방식이라 지울 예정 — 상태판 참고)
- 지우기: `powershell -ExecutionPolicy Bypass -File scripts\schedule.ps1 -Remove`
- 남은 것: 품절 원단 매일 빼기(`refresh_daily`)는 실제 가게 데이터가 생기면 한다(시연 데이터는 재고가 바뀌지 않음).
- 2026-12-11 사용자 결정 바꿈: 확인 없이 올리던 것을 **사람이 승인해야 웹 배너가 바뀌게** 했다(`.github/workflows/banner-weekly.yml`).
  1) 만들기: 새 배너를 Cloudflare Pages 미리보기 주소(`https://preview.<프로젝트>.pages.dev`)에 올린다. 웹 배너는 그대로.
  2) 올리기: 깃허브 환경 `banner-approval`의 승인자(Required reviewers)가 Actions 화면에서 Approve 를 누르면 진짜 주소에 올린다. Reject 하면 그대로 두고 다음 자동 실행이 새로 만든다. 승인이 늦어 회차가 지났으면 올리지 않는다.

## 필요한 API와 준비물

| 무엇 | 언제 | 어디서 | 상태 |
|---|---|---|---|
| Gemini API (무료 등급) | 4단계 | aistudio.google.com → Get API key | 사용자 준비 |
| Claude API (선택, 유료) | 4단계 | platform.claude.com (Console 계정, 크레딧 필요) | 쓰지 않음 |
| 공공데이터포털 특일 정보 | 2단계 | data.go.kr 15012690 활용 신청 (B 담당 계정의 기존 키) | 사용자 준비 |
| 이미지 생성 API | 5단계 | Cloudflare Workers AI(flux, 무료 하루 양) → 안 되면 Pixabay 무료 사진 | 사용 중 (GitHub Secrets) |
| 네이버 데이터랩 검색어 트렌드 | 6단계, 선택 | NAVER API HUB, C 담당과 협의 | 없으면 시연용 검색 데이터 |
| 기본 배너 6장 | 6단계 | 팀이 직접 만듦 | 없으면 자리 그림 |
