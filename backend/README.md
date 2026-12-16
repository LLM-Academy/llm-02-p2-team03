# 큰장이음 백엔드 (견적 에이전트와 주문·결제 서버)

원단 시장 온라인 서비스의 서버 쪽이에요. 이 폴더(`backend/`)에 들어 있는 것은 이래요.

- 견적 대화: 손님이 만들 것을 말하면 맞는 원단을 찾아 주고, 정해진 계산 규칙으로 필요한 양·사야 하는 양·예상 금액을 알려 줘요.
- 견적 요청: 상인이 수락, 다시 제안, 불가로 응답하고, 수락하면 결제 대기 주문이 만들어져요.
- 상품 등록, 장바구니, 찜, 주문, 토스 결제(테스트 모드), 품절 환불이에요.
- 회원, 상품, 견적, 주문은 Supabase(Postgres)에 저장해요. 로그인은 이메일과 비밀번호만 있어요.

상품과 가격은 모두 **시연용 가상 데이터**예요. 경로 하나하나의 설명은 [API.md](API.md), 설계는 [docs/2026-12-11-DB-백엔드-API-설계.md](docs/2026-12-11-DB-백엔드-API-설계.md), 구현 계획은 [docs/2026-12-11-DB-백엔드-API-구현계획.md](docs/2026-12-11-DB-백엔드-API-구현계획.md)에 있어요.

**지금 상태:** 코드, SQL, 화면은 모두 써 뒀고 메모리 판 시험은 통과해요. 하지만 Supabase 프로젝트, 토스 키, Vercel 배포가 아직 연결되지 않아서 **서비스에 붙여서는 한 번도 돌려 보지 못했어요.** 연결한 뒤에 확인할 것은 아래 "아직 확인하지 못한 것"에 모아 뒀어요.

## 준비물

| 준비물 | 어디서 | 메모 |
|---|---|---|
| Node.js 24 이상 | nodejs.org | TypeScript를 빌드 없이 바로 실행해요. `package.json`에 `engines`는 적혀 있지 않아요. 묶음 파일은 Node 22 기준으로 만들어요 |
| Supabase 프로젝트 | supabase.com | 사람이 직접 만들어요. 아직 만들지 않았어요 |
| Gemini 무료 키 | Google AI Studio | 대화에 필요해요 |
| 토스페이먼츠 **테스트** 키 2개 | 토스페이먼츠 개발자센터 | 비밀 키(`test_sk_…`)와 클라이언트 키(`test_ck_…`). 실제 결제 키(`live_…`)는 코드가 거절해요 |

키 값은 코드, 문서, 커밋, 채팅 어디에도 쓰지 않아요. 서버가 쓰는 값은 `.env`에만, 브라우저가 쓰는 공개 값은 `웹사이트/js/kj-config.js`에만 적어요.

## 처음 한 번 하는 일

1. **Supabase 프로젝트를 만들어요.** 프로젝트 주소(`https://….supabase.co`), 공개 키(publishable key), 비밀 키(secret key)를 적어 둬요.
2. **SQL을 번호 순서대로 한 번씩 돌려요.** Supabase 대시보드 > SQL Editor에 `db/`의 파일 내용을 붙여 넣고 Run 해요. 같은 파일을 다시 돌려도 오류 없이 끝나도록 썼어요. 다만 **실제 Supabase에서 확인하지 못한 내용**이에요(아래 "아직 확인하지 못한 것"의 "SQL 적용과 다시 적용").

   | 순서 | 파일 | 만드는 것 |
   |---|---|---|
   | 1 | `db/001_members_products.sql` | 가게, 회원(`profiles`), 상품, 회원가입 트리거, 사진 저장 칸(`thumbs`) |
   | 2 | `db/002_quote.sql` | 대화, 견적 요청, 검색 기록, 견적 실시간 |
   | 3 | `db/003_orders.sql` | 주문, 주문 줄, 결제, 주문 줄 실시간, 서버 함수 2개 |
   | 4 | `db/004_cart.sql` | 장바구니, 찜 |
   | 5 | `db/005_cart_orders.sql` | 주문 줄 순서(`line_no`), 손님마다 결제 대기 장바구니 주문 하나 |
   | 6 | `db/006_admin.sql` | 관리자 역할(`admin`). 관리자 계정 `admin@admin.test`는 `.env`의 `SEED_ADMIN_PASSWORD`를 채우고 `npm run db:seed`로 만들어요 |

   **`003`을 다시 돌렸다면 반드시 `005`도 다시 돌려요.** `005`가 `003`의 `insert_order` 함수를 새 모양으로 다시 만들어서, `003`만 다시 돌리면 옛 모양으로 되돌아가요.
3. **`.env`를 만들어요.** `.env.example`을 `.env`로 복사하고 Supabase 주소·비밀 키·공개 키, `SEED_MERCHANT_PASSWORD`(상인 시연 계정 비밀번호, 직접 정해요), 토스 테스트 비밀 키, LLM 키를 채워요. 어떤 값이 비밀인지는 `.env.example`의 주석에 적어 뒀어요.
4. **`웹사이트/js/kj-config.js`를 채워요.** `supabaseUrl`(프로젝트 주소), `supabaseKey`(**공개 키만**), `tossClientKey`(`test_ck_`로 시작하는 클라이언트 키). 비밀 키는 절대 넣지 않아요. 이 파일은 브라우저로 내려가요.
5. **시연 데이터를 넣어요.** `npm install` 다음에 `npm run db:seed`. 가게 5곳, 상품 18개, 상인 계정 `s01`~`s05@keunjang.test`를 넣어요. 두 번 돌려도 같은 결과가 되도록 썼어요(있으면 덮어쓰기). 실제로 두 번 돌려 본 적은 없어서 **확인하지 못한 내용**이에요. 상인 계정이나 시연 상품(값, 재고, 숨김)을 직접 고쳤다면 시드 값으로 덮어써져요.
6. Vercel에 올릴 때는 프로젝트 설정의 환경 변수에 `.env`의 서버용 값(`SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `TOSS_SECRET_KEY`, LLM 값)을 넣어요. `kj-config.js`는 저장소에 들어 있어서 따로 넣을 것이 없어요.

## 실행

```
npm install
npm run dev
```

`웹사이트/` 폴더의 정적 파일과 `/api/quote`, `/api/products`, `/api/shop`, `/api/analyze`를 http://localhost:4310 에서 같이 열어요. 포트는 `.env`의 `PORT`로 바꿔요.

- 손님 대화: http://localhost:4310/quote/
- 상인 견적·주문: http://localhost:4310/quote/merchant.html
- 로그인: http://localhost:4310/login/
- 장바구니·찜·주문 내역: http://localhost:4310/cart/

Supabase를 연결하기 전에는 `/health` 경로와 정적 페이지만 돼요. 로그인이 필요한 API는 `서버 설정이 아직 끝나지 않았어요`(503)로 답하고, 화면에는 "설정이 필요해요" 안내가 떠요. 대화는 LLM 설정도 있어야 해요. 없으면 대화만 503이고 나머지는 그대로 돌아요.

### LLM (Gemini)

대화는 Gemini로 해요. `.env`에 `GEMINI_API_KEY=…`만 넣으면 돼요.

- 모델은 `GEMINI_MODEL`(하나) 또는 `GEMINI_MODELS`(쉼표로 여러 개, 앞에서부터 시도)로 바꿔요. 한도에 걸리거나(429) 서버가 바쁘면(503) 기다리지 않고 다음 모델을 시도하고, 모두 실패하면 `잠시 후 다시 시도해 주세요`로 답해요.

## 테스트 3가지

| 명령 | 하는 일 | 필요한 것 | 비용 |
|---|---|---|---|
| `npm test` | 계산, 상태 전이, 서버 경로, 화면 코드, 묶음이 최신인지를 메모리 저장소와 가짜 LLM·가짜 토스로 확인해요 | 없음 | 없음 |
| `npm run test:db` | 같은 저장소 계약과 권한(RLS: 표의 줄마다 누가 읽을 수 있는지 정하는 DB 규칙)을 **진짜 Supabase**에 확인해요. 시험용 회원·줄을 만들고 끝나면 지워요 | `.env`의 `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `SUPABASE_PUBLISHABLE_KEY`, SQL 001~005 적용, `db:seed` | 없음 |
| `npm run eval` | 실제 LLM(Gemini)에 기획서의 문장 22개를 물어 답이 맞는지 확인해요. `npm run eval -- 19 22`처럼 번호를 주면 그 줄만 돌려요 | LLM 키 | **API 사용량 발생** (Claude는 비용, Gemini 무료 등급은 한도) |
| `npm run eval -- --compare` | 같은 문장을 모델 4개(Gemini, Nemotron, Qwen, MiniMax)에 물어 비교해요. 결과와 비교표는 `eval/results/`에 문제마다 저장돼요. `--repeat 3`(3번씩), `--models 이름,이름`(고른 모델만), `--resume`(멈춘 곳부터 이어서) | `GEMINI_API_KEY`, `NVIDIA_API_KEY` (없는 쪽 모델은 빠져요) | **API 사용량 발생** |
| `npm run eval:listing -- --compare` | 상품 등록 에이전트의 '말로 등록'(`api/analyze.mjs`) 10문제를 같은 방식으로 비교해요. 결과는 `eval/results/listing/` | 위와 같음 | **API 사용량 발생** |

`npm run typecheck`(타입 검사)도 커밋 전에 돌려요. `test:db`는 `npm test`에 들어 있지 않아요(파일 이름이 `.test.ts`가 아니에요).

## 커밋 전에 `npm run build:api`

Vercel은 설치도 빌드도 하지 않아요(`vercel.json`의 `installCommand`는 `echo skip`). 그래서 서버 함수를 **미리 한 파일로 묶어서** 저장소에 올려 둬요.

- `npm run build:api`가 `src/entry/{quote,products,shop}.ts`를 의존성까지 묶어 `../api/quote.mjs`, `../api/products.mjs`, `../api/shop.mjs`로 만들어요(기존 `api/analyze.mjs`와 같은 모양이에요).
- **`backend/src/` 아래 파일이나 `data/rules.json`(묶음에 들어가요)을 고쳤다면** 반드시 `npm run build:api`를 돌리고, 바뀐 `api/*.mjs`도 같이 커밋해요. 묶음을 안 올리면 배포된 서버는 옛 코드로 돌아요. `db/`의 SQL, `test/`, `웹사이트/`만 고쳤다면 필요 없어요.
- `test/bundle.test.ts`가 지금 코드로 묶은 결과와 커밋된 묶음을 비교해요. 묶음이 낡았으면 `npm test`가 실패해요.
- 확인 순서: `npm test && npm run typecheck && npm run build:api && git status --short ../api/` 를 돌려서 마지막 줄에 아무것도 안 나오면 묶음이 최신이에요.

## 폴더 구조

```
backend/
  API.md                 경로 설명서 (화면 담당자가 읽는 것)
  .env.example           서버 환경 변수 목록 (빈 값)
  db/                    SQL 001~005, seed.ts (시연 데이터 넣기)
  src/
    routes/               경로별 서버 코드: quote, products, shop(+shop-cart)
    entry/               Vercel 진입점(quote.ts, products.ts, shop.ts)과 deps.ts(진짜 재료 연결)
    http/                경로 찾기·로그인 확인(app.ts), Node 연결(node.ts)
    repo/                저장소: repo.ts(약속), memory.ts(시험용), supabase.ts(진짜)
    auth/                로그인 토큰 확인
    agent/               대화 세션, LLM 도구 3개, 프롬프트, 도구 루프, Gemini 어댑터
    calc/                필요량·견적·금액 계산 (순수 함수, 숫자는 여기서만 만들어요)
    quote/               견적 요청 상태 전이
    shop/                주문 만들기 규칙, 토스 호출
    catalog/             상품 조회·원단 찾기
    dev.ts               로컬 개발 서버
  data/                  시연용 상품 3개(시험용), 계산 규칙과 출처
  test/                  작업별 테스트, test:db용 repo.db.ts
  eval/                  실제 LLM으로 돌리는 확인
  docs/                  설계 문서와 구현 계획
../api/                  묶어서 올리는 서버 함수 (quote.mjs, products.mjs, shop.mjs, analyze.mjs)
../웹사이트/             정적 화면: login, quote, cart, pay, js/kj-*.js
../vercel.json           주소 규칙(rewrites)
```

숫자(필요한 양, 사야 하는 양, 금액)는 모두 `src/calc`의 코드가 만들어요. LLM은 손님의 말을 알아듣고 도구를 부르고 결과를 풀어 말하는 일만 해요. 결제 금액은 DB의 주문 금액만 쓰고, 브라우저가 보낸 금액은 비교에만 써요.

## 품목을 바꾸려면

`data/rules.json`에 행을 추가해요(그 뒤 `npm run build:api`). 옷은 `clothes`에 사이즈·원단 폭별 필요 길이 표를, 평면 소품은 `flat`에 시접과 조각 수를, 커튼은 `curtain`에 주름 배수와 단 여유를 넣어요. 코드를 고칠 필요가 없어요.
상품은 DB의 `products` 표에 있어요(시연 상품 원본은 `웹사이트/data/products.json`이고 `db:seed`가 넣어요). 용도는 `src/catalog/products.ts`의 `USES` 목록에 있는 값을 써요.

## 한계

설계 문서 14장의 한계에서 지금도 맞는 것과, 만들면서 알게 된 빈틈이에요.

**서비스 범위**

- 상인 계정은 팀이 미리 만든 5개(`s01`~`s05@keunjang.test`)뿐이에요. 가게 주인인지 확인하는 절차가 없어요. 가입하면 항상 손님이에요.
- 로그인은 이메일과 비밀번호만 있어요. 이메일은 형식만 검사해요. 남의 이메일로도 가입할 수 있어요.
- 결제는 토스 테스트 모드예요. 가게별 정산이 없어요. 수령은 가게 방문뿐이에요.
- 재고는 있음/없음만 있어요. 결제 뒤에 품절인 것을 알게 되면 상인이 "품절로 취소"를 눌러 환불해요.
- 손님이 결제 **뒤에** 스스로 취소·환불할 수 없어요.
- Gemini 무료 한도를 모든 손님이 같이 써요. 한도에 걸리면 대화가 잠시 막혀요.
- Supabase 프로젝트가 한 사람 계정에 있어요. 그 계정이 없어지면 서비스가 멈춰요.

**계산과 대화**

- 필요한 양을 계산하는 제품은 아기 원피스(사이즈 80·90·100), 파우치, 창문 커튼 3개예요. 그 밖의 제품은 손님이 필요한 양을 직접 입력해요.
- 겉감과 안감을 따로 계산하지 않아요. 무늬 맞춤, 식서 방향도 보지 않아요.
- 커튼은 인터뷰에서 방문 실측이 일반적이라고 했어요. 창 크기만으로 바로 견적을 내는 이 흐름은 그 현실과 달라요.
- 출처를 다시 확인해야 하는 값: 파우치 시접 1cm, 커튼 주름 배수(1.5배, 2배)와 위아래 단 여유 20cm. 아기 원피스 표는 해외 패턴 1종 기준이에요. 1마 = 90cm는 국내 관행 값이고 공식 표준으로 확인된 값이 아니에요.
- 용도 목록(아기 옷, 옷, 소품, 가방, 커튼, 침구)은 임시예요. 상품 등록 쪽과 맞춰야 해요.
- 색은 글자가 같을 때만 같은 색으로 봐요. "하늘색"과 "연한 파랑"은 다른 색이에요.
- `npm run eval`은 Gemini(`gemini-3.5-flash-lite`)로만 돌려 봤어요(2026-12-10, 22문장 통과). 그 뒤 코드가 많이 바뀌었으니 다시 돌려야 해요.
- 지난 대화를 다시 열면 글자만 돌아오고 추천 카드와 고른 원단 표시는 없어요. 견적을 요청한 대화는 읽기만 돼요.

**다른 담당자가 걸릴 수 있는 곳**

- 상인 계정도 손님용 견적 경로(`/api/quote/chat` 등)를 쓸 수 있어요. 장바구니·찜·장바구니 주문만 손님 전용(403)이에요.
- 돈이 움직이는 길(결제 승인, 품절 환불)은 토스와 DB가 따로라서, 중간에 서버가 죽으면 사람이 맞춰야 하는 상태가 남을 수 있어요. 어떤 때 어떻게 맞추는지는 [API.md](API.md) 9장에 있어요.
- 견적 요청은 저장됐는데 대화를 읽기 전용으로 저장하는 것이 실패하면, 그 대화로는 견적을 다시 요청할 수 없어요(409). DB에서 손으로 맞춰야 해요.
- 장바구니 50개·찜 200개 한도는 동시에 요청하면 조금 넘을 수 있어요.
- `GET /api/shop/orders`(손님)는 주문마다 결제를 한 번씩 읽어서 주문이 아주 많아지면 느려질 수 있어요.
- `api/quote.mjs`, `products.mjs`, `shop.mjs`가 각각 3MB가 넘어요(세 앱이 같은 재료 묶음을 써서 LLM SDK까지 들어가요).
- 토스가 같은 `orderId`에 다른 `paymentKey`의 두 번째 승인을 거절하는지, 같은 멱등 키(같은 요청을 여러 번 보내도 한 번만 처리해 달라고 붙이는 이름표)로 다시 보낸 승인에 처음 결과를 돌려주는지, 일시적인 오류를 그 키로 기억해 다시 돌려주는지는 확인하지 못했어요. 두 번째 결제가 승인되면 서버는 환불하지 않고 로그만 남겨요.
- 결제 최소 금액 100원은 기억에 기댄 값이에요(토스 문서로 확인하지 못했어요). 한도는 `src/routes/shop.ts`의 `MIN_TOTAL`이에요.
- `db:seed`를 다시 돌리면 상인 계정의 이름과, 상인이 고친 시연 상품(P001~P018의 값·재고·숨김)을 시드 값으로 덮어써요.
- 로그인 토큰 확인(`getUser`)이 네트워크 때문에 실패해도 401로 답해요(만료와 구분하지 않아요).
- 저장소의 시각이 `+00:00` 모양이고 서버가 만든 시각은 `Z` 모양이라 섞여 있어요.
- `웹사이트/js/main.js`, `웹사이트/seller/index.html`은 담당자와 합의하기 전이라 고치지 않았어요. 붙이는 법은 [API.md](API.md) 10장에 있어요.
- 새 화면(대화, 견적, 장바구니, 결제)에 "시연용 가상 데이터" 표시와 다크 모드가 아직 없어요.
- 화면이 supabase-js를 CDN(`cdn.jsdelivr.net/npm/@supabase/supabase-js@2`)에서 큰 판 번호(2)만 정해 불러요. 실제로 쓰기 전에 정확한 판(예: `@2.x.y`)으로 고정해야 해요. 고정하지 않으면 새 판이 나올 때 말없이 바뀌어요.
- 사진 저장 칸(`thumbs`)에 파일 크기와 종류 제한이 없어요. 서명 주소를 받은 상인은 아무 파일이나 큰 파일도 올릴 수 있어요.
- 상인은 API로는 손님 이름만 보지만, 공개 열쇠로 `quote_requests` 표를 직접 읽으면 자기 가게 견적의 `user_id`(회원 번호)와 `session_id`(대화 번호)도 보여요. 읽기 규칙이 줄 단위라서 칸을 가리지 못해요.
- 장바구니 결제에서 앞선 승인이 돈을 받고 저장하지 못한 채 주문이 취소되면, 손님이 옛 결제 완료 화면을 다시 열 때만 서버가 그 돈을 찾아 환불해요. 손님이 돌아오지 않으면 토스 대시보드에서 손으로 환불해야 해요([API.md](API.md) 9장).

## 아직 확인하지 못한 것

이 저장소를 만든 환경에는 Supabase 프로젝트, 토스 키, Vercel 배포 권한이 없었어요. 그래서 아래는 **한 번도 실행해 보지 못했고, 동작한다고 말할 수 없어요.** 서비스를 연결한 사람이 위에서부터 차례로 확인해요.

먼저 "처음 한 번 하는 일" 1~5번(프로젝트, SQL 001~005, `.env`, `kj-config.js`, `db:seed`)을 마친 상태에서 시작해요.

### 가. Supabase SQL, 권한, 실시간

1. **SQL 적용과 다시 적용.** 001 → 002 → 003 → 004 → 005를 SQL Editor에서 돌려요. 오류 없이 끝나는지 보고, 002와 003을 **한 번 더** 돌려도 오류가 없는지, 003을 다시 돌린 뒤 005를 다시 돌려도 되는지 확인해요. 확인: Table Editor에 `stores`, `profiles`, `products`, `chat_sessions`, `quote_requests`, `search_logs`, `orders`, `order_items`, `payments`, `cart_items`, `likes`가 있고, `order_items`에 `line_no` 칸이 있어요.
2. **`005`의 부분 유일 인덱스(조건에 맞는 줄끼리만 겹치지 않게 막는 규칙).** 같은 손님의 결제 대기 장바구니 주문이 이미 둘 이상 있으면 인덱스를 만들지 못해요(새 프로젝트면 해당 없어요). 확인: SQL Editor에서 `select indexname from pg_indexes where indexname = 'orders_one_pending_cart';`가 한 줄을 돌려줘요.
3. **시연 데이터.** `npm run db:seed`가 오류 없이 끝나고, `select count(*) from products;`가 18, 가게가 5, 상인 계정 5개가 Authentication > Users에 보여요.
4. **`test:db`가 시작되는지.** `test/repo.db.ts`는 파일 맨 위에서 `await`를 써요(최상위 await). 이 모양이 `node --test`에서 시험을 시작하는지 확인하지 못했어요. `.env`에 Supabase 값 하나를 일부러 비우고 `npm run test:db`를 돌리면 `test:db를 돌리려면 .env에 … 값이 있어야 해요`가 나오고, 값을 채우면 시험 이름이 하나씩 찍히기 시작해야 해요. 시험이 하나도 돌지 않고 끝나거나 문법 오류가 나면 그 파일부터 고쳐요.
5. **계약 시험.** `npm run test:db`. 전부 통과해야 해요. 이 시험이 저장소 계약(`test/repo.contract.ts`)을 진짜 DB에 돌리고, 읽기 권한(RLS)을 따로 확인해요: 공개 열쇠로 상품 18개가 읽히고 `profiles`는 0줄, 견적은 손님과 그 가게 상인에게만, 주문·결제는 주문한 손님에게만, 장바구니·찜은 본인에게만 보이고 브라우저 열쇠로는 쓸 수 없는지요. 계약 안에는 상품 사진 서명 주소 발급, `or/is` 필터, 대화별 견적 하나 제약의 오류 문구, `order_items!inner` 필터, 결제 중복 제약 이름(23505), 장바구니·찜의 `upsert`가 `added_at`·`created_at`을 지키는지, `listQuotes({})`(빈 `quote_requests` 전제), id 정렬이 들어 있어요. 실패한 시험 이름이 곧 확인하지 못했던 항목이에요.
6. **실시간 발행.** Database > Publications > `supabase_realtime`에 `quote_requests`와 `order_items` 두 표가 들어 있어요. 확인은 SQL로: `select tablename from pg_publication_tables where pubname = 'supabase_realtime';`
7. **실시간 전달.** `store_id=eq.<가게>` 필터로 `quote_requests`와 `order_items`의 변경이 상인 화면에 오는지, 손님은 `id=eq.<견적번호>` 필터로 자기 견적 변경만 받는지, 다른 가게 상인에게는 안 오는지 "마. 브라우저 화면"의 25~28번 시연에서 함께 봐요. 결제로 줄이 `pending`에서 `preparing`으로 바뀔 때 상인이 그 UPDATE를 새 주문으로 받아야 해요.

### 나. 로그인

8. **가입, 로그인, 로그아웃.** `npm run dev`로 http://localhost:4310/login/ 에서 새 이메일(8자 이상 비밀번호)로 가입하고, 로그아웃했다가 다시 로그인해요. Supabase의 이메일 확인 설정(Confirm email)이 켜져 있으면 확인 메일을 받아야 로그인된다고 알고 있어요. 그 설정의 이름과 메뉴 위치, 기본값은 **확인하지 못한 내용**이에요. 시연이면 끄고 확인해요. `select role from profiles order by created_at desc limit 1;`가 `customer`예요.
9. **틀린 비밀번호 문구와 `next` 처리.** 틀린 비밀번호로 로그인해서 문구가 해요체로 나오는지, `/login/?next=/cart/`로 들어가 로그인하면 `/cart/`로 돌아오는지, `?next=//example.com`은 `/`로 가는지 봐요.
10. **상인 시연 계정.** `s01@keunjang.test`와 `SEED_MERCHANT_PASSWORD`로 로그인하면 `/quote/merchant.html`로 가요.
11. **토큰이 서버에 닿는지.** 로그인한 브라우저 콘솔에서 `await KJ.api('/api/quote/sessions')`가 `[]`을 돌려주고, 로그아웃한 상태에서는 `/login/`으로 보내요. `KJ.user()`가 `{ id, role, storeId, name }`을 돌려줘요.
12. **CDN과 설정 안내.** supabase-js CDN(`cdn.jsdelivr.net`)이 로드돼서 `KJ.ready`가 `true`예요. `kj-config.js`를 비워 두면 각 화면에 "설정이 필요해요" 안내가 떠요.

### 다. 토스 결제

토스 **테스트** 키만 써요. 시험 카드로 결제해요(토스 개발자센터의 테스트 안내를 따라요).

13. **결제창과 승인.** 견적 수락 → 결제하기, 그리고 장바구니 → 결제하기 둘 다 결제창이 뜨고, 결제하면 `/pay/success.html`에서 승인되고 주문이 `paid`, 줄이 `preparing`으로 바뀌어요. 결제창 이름이 `<첫 상품> 외 N건`인지, 창을 닫으면 `/pay/fail.html`로 가는지 봐요.
14. **토스 최소 금액.** 서버는 합계가 100원 미만이면 `결제할 수 없는 금액이에요`로 막아요. 합계 정확히 100원인 주문을 결제해 봐요. 토스가 거절하면 토스의 실제 최소 금액이 더 큰 것이니 `src/routes/shop.ts`의 `MIN_TOTAL`을 고치고 `npm run build:api`를 돌려요.
15. **금액 변조 거절.** 결제 완료 주소의 `amount=`를 `amount=1`로 바꿔 열면 `결제 금액이 주문과 달라요`가 나오고 토스는 불리지 않아요.
16. **멱등 승인.** 결제 완료 화면을 새로고침해도 같은 성공이 나오고 결제 줄이 하나인지(`select count(*) from payments where order_id = '<주문>';`가 1), 토스 대시보드에 결제가 한 건인지 봐요. `Idempotency-Key`를 토스가 실제로 받아 처음 결과를 돌려주는지가 이 확인이에요.
17. **F1 훈련: 돈을 받고 저장하지 못한 채 취소된 주문.** 결제 승인 직후 저장이 실패하는 상황을 일부러 만들어요. 예: 로컬에서 `npm run dev`를 켜고, 토스 결제창에서 결제를 마친 뒤 `/pay/success.html`이 승인을 보내기 전에 Supabase의 `payments` 표 쓰기를 잠시 막거나 서버를 끊어 500 또는 402가 나오게 해요(방법은 환경에 맞게 골라요). 그다음 ① 장바구니에서 "결제하기"를 다시 눌러 앞 주문이 `cancelled`가 되는지 보고, ② 막은 것을 풀고 **옛 결제 완료 화면 주소를 그대로 다시 열어요.** 화면에 `주문이 이미 취소됐어요. 결제는 취소했어요`가 나오고, `payments`에 그 주문 줄이 생기며 `refunded_amount`가 결제 금액과 같고 `status`가 `cancelled`, 토스 대시보드에서 그 결제가 전액 취소, 주문 내역(`/cart/#orders`)에 그 주문이 환불 금액과 함께 보여야 해요. 토스가 이 다시 보낸 승인을 받지 않으면(409 `이미 결제됐거나 취소된 주문이에요`) 자동 복구가 안 되는 것이니 토스 대시보드에서 손으로 취소하고 [API.md](API.md) 9장을 고쳐요.
18. **같은 주문에 다른 결제 번호.** 결제 대기 주문 하나에 결제창을 두 탭에서 열어 둘 다 결제한 뒤(둘 다 `/pay/success.html`로 돌아와요) 두 승인을 차례로 보내 봐요. 토스가 두 번째를 거절하는지 봐요. 승인해 버린다면 서버는 환불하지 않고 로그만 남기니(API.md 9장) 토스 대시보드에서 직접 취소해요.
19. **품절 부분 환불.** 상인으로 두 줄짜리 주문의 한 줄에서 "품절로 취소"를 눌러요. 그 줄 금액만 환불되고(`select refunded_amount, status from payments …`이 `partial_cancelled`), 줄이 `cancelled`, 상품이 `in_stock = false`, 손님 화면에 `품절로 취소되어 환불됐어요`가 보여요. 마지막 줄까지 취소하면 결제가 `cancelled`, 주문이 `cancelled`예요. 토스의 일시적 5xx를 멱등 키로 기억해 다시 돌려주면 그 줄을 취소하지 못할 수 있으니 한 번 확인해요.
20. **토스 실패 주소의 `orderId`.** 결제창을 닫아 `/pay/fail.html`로 갔을 때 주소에 `orderId`가 붙는지 봐요. 붙으면 장바구니 주문이 `/cart/`로 돌아가는 링크가 나오고, 안 붙으면 `/quote/`로 가요.

### 라. Vercel 배포

21. **미리보기 배포의 함수 경로.** 배포 주소에서 `/api/quote/health`, `/api/products/health`, `/api/shop/health`가 `{"ok":true,"app":"…"}`를 돌려주고, `/api/quote/quotes/abc/merchant`는 HTML이 아니라 JSON 404 또는 401을 돌려줘요. `curl -i https://<배포 주소>/api/quote/health`
22. **본문 없는 PUT·DELETE.** 배포 환경에서 장바구니 `PUT /api/shop/cart/:id`(본문 있음), 찜 `PUT`·`DELETE /api/shop/likes/:id`(본문 없음), `DELETE /api/shop/cart/:id`가 모두 200이에요. 이 경로들이 Vercel 함수에 본문 없이도 닿는지 이 확인이에요.
23. **환경 변수.** Vercel 환경 변수에 `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `TOSS_SECRET_KEY`, LLM 값이 있어야 해요. 없으면 해당 경로가 503이에요. 배포 로그에 `[llm]`·`[toss]`로 시작하는 줄이 없는지 봐요.
24. **묶음이 최신인지.** 배포 전에 `npm run build:api` 뒤 `git status --short ../api/`가 비어 있어요(위 "커밋 전에" 참고).

### 마. 브라우저 화면

실제 브라우저에서 눈으로 봐요. 지금까지는 가짜 DOM으로 코드만 시험했어요.

25. **두 브라우저 견적 시연.** 브라우저 A는 손님, B는 `s01` 상인으로 로그인해요. 손님이 `/quote/`에서 "아기 원피스 만들 원단"을 묻고 → 원단을 고르고 → 크기를 확인하고 → 견적을 요청해요. 상인 화면에 **새로고침 없이** 새 요청이 뜨는지, 상인이 수락하면 손님 화면이 `결제 대기`로 바뀌는지 봐요. 다시 제안과 불가도 한 번씩 해요. 다시 제안은 **홀수 단가 × 반 마**로도 해요(예: 판매 단위 0.5마 상품에서 1.5마, 1마 3,333원). 상인 화면, 손님 설명, 결제창, 주문 금액이 모두 `5,000원`(원 단위 반올림)으로 같은지 봐요.
26. **다른 가게 상인에게 안 보임.** 가게 `S02` 상품으로 요청한 견적이 `s01` 상인 화면에는 안 뜨는지 봐요.
27. **견적 대화 다시 열기와 읽기 전용.** 견적을 요청한 대화를 목록에서 다시 열면 글자만 보이고 입력이 막혀 있는지, 직접 `POST /api/quote/chat`을 보내면 409인지 봐요.
28. **결제 이어지는 흐름.** 위 25번에서 수락한 견적을 손님이 결제하고(13번), 상인 화면 "결제된 주문"에 줄이 새로고침 없이 뜨는지, "준비 완료"를 누르면 손님 화면이 `준비 완료`로 바뀌는지 봐요.
29. **장바구니·찜·주문 내역 화면.** `/cart/`에서 담기, 수량 +/−(판매 단위 0.5마 상품), 빼기, 찜 탭, 주문 내역 탭(`/cart/#orders`)이 동작하는지, `/cart/?add=P002` 링크로 담기는지 봐요. 찜 탭이 키보드(화살표·Home·End)로 열리는지, 장바구니 결제 뒤 주문한 상품만 장바구니에서 빠지는지도 봐요.
30. **360px 폭과 접근성.** 브라우저 폭을 360px로 줄여 첫 화면의 견적 창(`/?quote=1`), `/quote/merchant.html`, `/cart/`, `/pay/success.html`이 깨지지 않는지 봐요. 키보드만으로 단추를 누를 수 있는지도 봐요.
31. **상인 사진 올리기.** (API.md 10장) `KJ.sb.storage.from('thumbs').uploadToSignedUrl(path, token, file)`로 올린 사진이 `getPublicUrl`로 보이는지 봐요. 이 호출은 문서의 예시일 뿐 이 저장소에서 실행해 본 적이 없어요.

### 바. 그 밖에

32. **LLM으로 대화.** `.env`에 LLM 키를 넣고 `npm run eval`이 통과하는지, 시연에 쓸 모델로도 돌려요.
33. **시연 상품 18개가 대화에 나오는지.** 대화에서 "면 원단 추천해 주세요"를 보내면 DB의 상품이 추천에 나와요(품절 상품은 빠져요).
