# API 설명서

큰장이음 서버 함수의 경로 설명서예요. 모든 내용은 `src/routes/{quote,products,shop,shop-cart}.ts`와 `src/http/app.ts` 코드에서 가져왔어요.

- 응답 예시는 **"모양 예시"**예요. Supabase·토스·Gemini가 아직 연결되지 않아서 실제 응답을 받아 본 것이 아니에요. 칸 이름과 종류만 코드와 같아요.
- 오류 문구는 코드에 적힌 글자 그대로예요. 오류 응답은 항상 `{ "error": "문구" }` 모양이에요.
- 아직 연결해서 확인하지 못한 것의 목록은 [README.md](README.md)의 "아직 확인하지 못한 것"에 있어요.

## 1. 시작하기

### 주소

브라우저에서는 같은 사이트의 `/api` 아래 세 갈래로 불러요. 따로 주소를 설정하지 않아요.

| 앞부분 | 하는 일 | 서버 파일 |
|---|---|---|
| `/api/quote/…` | 대화, 견적 요청과 응답 | `src/routes/quote.ts` |
| `/api/products/…` | 상품 등록·수정 (상인) | `src/routes/products.ts` |
| `/api/shop/…` | 장바구니, 찜, 주문, 결제, 상인의 준비·품절 | `src/routes/shop.ts`, `src/routes/shop-cart.ts` |

`vercel.json`의 주소 규칙이 `/api/quote/:path*`를 `/api/quote?path=…`로 바꿔 줘요. 로컬 개발 서버(`npm run dev`, 4310번 포트)는 같은 경로를 직접 받아요. 아래 표의 경로는 앞부분을 뺀 모양(`/chat`)이 아니라 브라우저가 부르는 전체 경로(`/api/quote/chat`)로 적었어요.

### 로그인과 `KJ`

로그인은 **이메일과 비밀번호**만 있어요. 가입하면 항상 손님(`customer`)이고, 상인 계정(`s01`~`s05@keunjang.test`)은 `npm run db:seed`가 미리 만들어요. 로그인 화면은 `/login/`이에요.

화면에서는 `웹사이트/js/kj-client.js`가 만드는 전역 `KJ`를 써요. 페이지에 이 순서로 불러와요.

```html
<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>
<script src="/js/kj-config.js"></script>
<script src="/js/kj-client.js"></script>
```

| `KJ`의 것 | 하는 일 |
|---|---|
| `KJ.ready` | 설정이 있고 Supabase를 쓸 수 있으면 `true` |
| `KJ.sb` | supabase-js 클라이언트(설정이 없으면 `null`). 읽기 전용으로만 써요 |
| `await KJ.user()` | 로그인한 회원 `{ id, role, storeId, name }`, 로그인 전이면 `null` |
| `await KJ.requireLogin()` | 로그인 전이면 `/login/?next=…`로 보내요 |
| `await KJ.api(경로, 본문, 방식)` | 서버 함수를 불러요 (아래) |
| `KJ.onChange(표, 필터, 콜백, 상태콜백)` | 실시간 구독. 취소 함수를 돌려줘요 |
| `KJ.showSetupNotice(요소)` | "설정이 필요해요" 안내를 보여 줘요 |

`KJ.api(경로, 본문, 방식)`이 해 주는 일은 이래요.

- 로그인 토큰을 `Authorization: Bearer <토큰>` 머리말로 붙여요. 직접 붙이지 않아도 돼요.
- 방식을 안 주면 **본문이 있으면 `POST`, 없으면 `GET`**이에요. 그래서 본문이 필요 없는 `POST`는 `{}`를 넘겨요: `KJ.api('/api/shop/orders', {})`. `PUT`·`DELETE`는 세 번째 인자로 써요: `KJ.api(경로, undefined, 'DELETE')`.
- 경로는 `/`로 시작하는 같은 사이트 경로만 받아요(토큰이 다른 사이트로 가지 않게).
- 성공하면 응답 JSON을 돌려줘요. 실패하면 `Error`를 던지고 `err.message`가 서버의 `error` 문구, `err.status`가 HTTP 상태예요. 401이면 로그인 화면으로 보내고 던져요.
- 오류 응답의 `error` 말고 다른 칸(예: 장바구니 주문의 `problems`)은 `KJ.api`가 돌려주지 않아요. 그 칸이 필요하면 `fetch`로 직접 불러야 해요.

### 모든 경로에 같은 규칙

| 상태 | 문구 | 언제 |
|---|---|---|
| 401 | `로그인이 필요해요` | 토큰이 없거나 틀리거나 회원 정보가 없을 때 (`/health` 세 개만 빼고 모든 경로) |
| 403 | `상인만 쓸 수 있어요` | 상인 전용 경로를 손님이 불렀을 때 (또는 가게가 없는 상인) |
| 403 | `손님 계정으로 이용해 주세요` | 장바구니·찜·장바구니 주문을 상인이 불렀을 때 |
| 400 | `요청 내용을 다시 확인해 주세요: <틀린 칸>` | 본문 모양이 틀렸을 때. 칸 이름은 `qtyMa`처럼 점으로 이어요 |
| 400 | `주소 형식이 올바르지 않아요` | 주소의 `%` 인코딩이 깨졌을 때 |
| 400 | `요청이 너무 커요` / `JSON 형식이 아니에요` | 본문이 64KB를 넘거나 JSON이 아닐 때 |
| 404 | `없는 주소예요` | 없는 경로 (토큰 확인 전에 답해요) |
| 404 | (경로마다 다름) | 남의 것은 없는 것과 같게 404로 답해요 |
| 409 | `견적을 요청한 대화는 이어 쓸 수 없어요` | 견적을 낸 대화에 쓰려 하거나 같은 대화로 견적을 또 내려 할 때 |
| 500 | `서버에서 문제가 생겼어요` | 예상하지 못한 오류 (서버 로그에 `[app]`으로 남아요) |
| 503 | `서버 설정이 아직 끝나지 않았어요` | Supabase나 LLM 설정이 서버에 없을 때 |

로컬에서 `.env` 없이 서버를 켜면 `/health`와 없는 경로만 답하고, 로그인이 필요한 경로는 401이 아니라 503이에요(토큰을 확인할 Supabase가 없어서).

### 직접 부른 결과 (로컬 서버, Supabase 없음)

아래는 `npm run dev`로 켠 서버에 `curl`을 보낸 실제 결과예요. 이 다섯 줄만 실제로 확인했어요.

```text
GET  /api/quote/health     -> 200 {"ok":true,"app":"quote"}
GET  /api/products/health  -> 200 {"ok":true,"app":"products"}
GET  /api/shop/health      -> 200 {"ok":true,"app":"shop"}
GET  /api/quote/nothing    -> 404 {"error":"없는 주소예요"}
GET  /api/quote/quotes     -> 401 {"error":"로그인이 필요해요"}   (SUPABASE_URL·SUPABASE_SECRET_KEY에 가짜 값을 넣고 켰을 때, 토큰 없이)
```

## 2. 견적 대화와 견적 (`/api/quote`)

"누구"는 로그인한 사람이에요. **손님**은 로그인한 사람 누구나(상인 계정도 막지 않아요), **상인**은 가게가 있는 상인만이에요.

| 방식 | 경로 | 누가 | 하는 일 |
|---|---|---|---|
| GET | `/api/quote/health` | 누구나 | 살아 있는지 |
| POST | `/api/quote/chat` | 로그인 | 대화 한 번 |
| POST | `/api/quote/select` | 로그인 | 원단 고르기 |
| POST | `/api/quote/back` | 로그인 | 추천으로 돌아가기 |
| POST | `/api/quote/confirm` | 로그인 | 크기 확인 → 견적 카드 |
| POST | `/api/quote/quote-detail` | 로그인 | 원단 하나의 견적 카드 |
| POST | `/api/quote/quotes` | 로그인 | 견적 요청 만들기 |
| GET | `/api/quote/quotes` | 로그인 | 내 견적 요청 목록(상인은 가게 것) |
| GET | `/api/quote/quotes/:id` | 요청한 손님, 그 가게 상인 | 견적 요청 하나 |
| POST | `/api/quote/quotes/:id/merchant` | 상인 | 수락, 다시 제안, 불가 |
| POST | `/api/quote/quotes/:id/customer` | 요청한 손님 | 다시 제안 수락, 취소 |
| GET | `/api/quote/quotes/:id/explain` | 요청한 손님, 그 가게 상인 | 다시 제안을 쉬운 말로 |
| GET | `/api/quote/sessions` | 로그인 | 내 대화 목록 |
| GET | `/api/quote/sessions/:id` | 대화 주인 | 대화 하나 다시 열기 |

### 대화 번호(`sessionId`)

대화 번호는 **브라우저가 만든 UUID**예요(`crypto.randomUUID()`). `chat`, `select`, `confirm`을 처음 부를 때 서버가 그 번호로 대화를 만들어요. 다른 사람의 대화 번호를 보내면 404 `대화를 찾지 못했어요`예요. 견적을 요청한 대화는 읽기만 돼요(아래 "견적을 요청한 대화").

### `POST /api/quote/chat`

본문: `{ sessionId: UUID, text: 1~2000자 }`

```json
{ "sessionId": "6f1d6a7e-0c1b-4a56-9f64-0e4c1f0d9a11", "text": "아기 원피스 만들 원단 추천해 주세요" }
```

모양 예시 (응답):

```json
{ "text": "면 원단 두 가지를 찾았어요.", "cards": [ { "type": "recommend", "conditions": {}, "items": [ { "productId": "P001", "name": "20수 면 평직", "matched": ["면"], "differs": [] } ] } ] }
```

- `cards`의 `type`은 `recommend`(추천), `confirm`(크기 확인), `form`(더 물어볼 칸), `unsupported`(계산 못 하는 품목 안내), `quote`(견적)예요.
- LLM이 모두 실패하면 상태는 200이고 `{ "text": "잠시 후 다시 시도해 주세요", "cards": [], "failed": "api_error" }`처럼 `failed`가 붙어요(`api_error`, `refusal`, `too_many_steps`). 이때 대화는 저장하지 않아요.
- 오류: 400 본문, 404 `대화를 찾지 못했어요`, 409 `견적을 요청한 대화는 이어 쓸 수 없어요`, 503 `서버 설정이 아직 끝나지 않았어요`(LLM 열쇠가 없을 때).

### `POST /api/quote/select`

본문: `{ sessionId, productIds: [상품번호 1~3개] }` → `{ "ok": true, "hasConfirmedInputs": false }`

- 오류: 400 `없는 상품이에요: P999`(품절 상품도 같아요), 404, 409 읽기 전용.

### `POST /api/quote/back`

본문: `{ sessionId, productId, reason: "below_min" | "rejected", quoteId?: 견적번호 }` → `{ cards, hasConfirmedInputs }`

- `reason`이 `rejected`면 `quoteId`가 불가로 답한 내 견적이어야 해요. 아니면 400 `불가로 답한 견적 요청이 아니에요`.
- 오류: 400 `없는 상품이에요: <번호>`, 409 `아직 추천받은 원단이 없어요. 만들고 싶은 것을 먼저 말해 주세요.`, 409 읽기 전용.

### `POST /api/quote/confirm`

본문: `{ sessionId, inputs? }`. `inputs`를 빼면 앞서 확인한 값을 써요. `inputs`는 네 가지 중 하나예요 (`item`은 1~40자, 길이는 1~1000 정수 cm, `count`는 1~100).

| `type` | 칸 |
|---|---|
| `clothes` | `item`, `size`, `count` |
| `flat` | `item`, `widthCm`, `heightCm`, `count` |
| `curtain` | `item`, `windowWidthCm`, `windowHeightCm`, `pleat` (`보통` 또는 `풍성`) |
| `direct` | `item`, `needCm` (1~10000) |

→ `{ text, cards }`. 카드에 `type: "quote"`(견적) 또는 `unsupported`가 들어 있어요. 숫자는 코드가 계산한 값이에요.

- 오류: 400 `원단을 먼저 골라 주세요`, 400 `크기를 먼저 알려 주세요`, 409 읽기 전용.

### `POST /api/quote/quote-detail`

본문: `{ sessionId, productId }` → `quote` 또는 `unsupported` 카드 하나. 견적을 요청한 대화에서도 읽을 수 있어요.

- 오류: 409 `크기를 확인한 뒤에 볼 수 있어요`, 400 `고른 원단이 아니에요`.

### `POST /api/quote/quotes`

본문: `{ sessionId, productId }`. 대화 하나에 견적 요청은 하나예요. 성공하면 그 대화는 읽기 전용이 돼요. 응답은 만들어진 견적 요청(손님 보기)이에요.

모양 예시 (응답):

```json
{
  "id": "QK7M2P", "productId": "P001", "productName": "20수 면 평직", "customerName": "홍길동",
  "userId": "…", "storeId": "S01", "sessionId": "…",
  "itemText": "아기 원피스", "inputs": { "type": "clothes", "item": "아기 원피스", "size": 80, "count": 1 },
  "needMa": 1.5, "buyMa": 2, "pricePerMa": 5000, "amount": 10000, "belowMin": false, "direct": false,
  "status": "requested", "requestedAt": "2026-12-11T09:00:00.000Z"
}
```

- 견적에는 요청할 때의 상품 이름·단가·양·금액이 복사돼 들어가요. 나중에 상품이 바뀌어도 이 값은 그대로예요.
- 금액(`amount`, `final.amount`, 다시 제안 금액)은 모두 **원 단위 정수**예요. 양 × 단가를 원 단위로 반올림해요(`src/calc/amount.ts`의 `lineAmount`). 예: 1.5마 × 3,333원 = 4,999.5원 → `5000`. 손님 화면, 상인 화면, 결제 금액이 모두 이 값이에요.
- `merchant`(상인 응답)와 `final`(결제할 최종 값), `orderId`(결제 대기 주문)는 상인이 응답하면 생겨요.
- 오류: 409 `크기를 확인한 뒤에 견적을 요청할 수 있어요`, 400 `고른 원단이 아니에요`, 409 `견적을 요청한 대화는 이어 쓸 수 없어요`(이미 요청했거나 두 번 눌렀을 때).

### `GET /api/quote/quotes`, `GET /api/quote/quotes/:id`

- 손님은 자기 견적, 상인은 **자기 가게** 견적만 받아요. 상인에게 가는 견적에서는 `userId`와 `sessionId`가 빠져요(손님 이름만 보여요). 다만 상인이 공개 열쇠로 `quote_requests` 표를 직접 읽으면 이 두 칸도 보여요(README "한계").
- 상인에게 가는 견적이 `countered`(다시 제안) 상태면 `counterAmount`(다시 제안한 금액, 원 단위 정수)가 더해져요. 상인 화면은 이 값을 그대로 보여 주고 직접 곱하지 않아요.
- 한 개를 볼 때 남의 것이나 없는 번호는 404 `견적 요청을 찾지 못했어요`.

### `POST /api/quote/quotes/:id/merchant` (상인)

본문은 `kind`로 나뉘어요. 요청 상태가 `requested`일 때만 돼요.

| `kind` | 칸 |
|---|---|
| `accept` | `readyIn` (1~100자, 예: `내일 오후`) |
| `counter` | `reason`(1~100자), `readyIn`, 그리고 `buyMa`(0.5마 단위, 최대 1000) 또는 `pricePerMa`(양의 정수 원, 최대 10,000,000) 중 원래와 다른 것 하나 이상. `memo`(200자까지)는 선택 |
| `reject` | `reason`: `품절`, `소량 판매 안 함`, `기타` 중 하나 |

- 응답: 상인 보기의 견적. `accept`면 상태가 `awaiting_payment`이고 서버가 결제 대기 주문을 만들어 `orderId`에 넣어요. `final.amount`는 양 × 단가를 다시 계산한 정수예요. `counter`면 응답에 `counterAmount`가 있어요.
- 오류: 404 `견적 요청을 찾지 못했어요`(다른 가게 것 포함), 409 `지금 상태(<이름>)에서는 할 수 없어요`, 400 `응답 내용을 다시 확인해 주세요`, 400 `수량이나 단가 중 하나는 바꿔야 해요`, 409 `이미 처리된 요청이에요`(동시에 다른 요청이 먼저 바꿨을 때).

### `POST /api/quote/quotes/:id/customer` (요청한 손님)

본문: `{ decision: "accept" | "cancel" }`

- `accept`는 `countered`(다시 제안)일 때만 돼요. 상태가 `awaiting_payment`로 바뀌고 결제 대기 주문이 만들어져요.
- `cancel`은 `requested` 또는 `countered`일 때 돼요.
- 오류: 404 `견적 요청을 찾지 못했어요`, 409 `지금 상태(<이름>)에서는 할 수 없어요`, 409 `이미 처리된 요청이에요`.

### `GET /api/quote/quotes/:id/explain`

`countered` 상태일 때만 돼요. → `{ "text": "쉬운 말 설명", "diff": { "deltaMa": 0.5, "deltaAmount": 2500, "newAmount": 12500 } }`. LLM이 안 되면 설명 대신 안내 글이 와요. 오류: 404, 409 `다시 제안을 받은 요청이 아니에요`.

### `GET /api/quote/sessions`, `GET /api/quote/sessions/:id`

- 목록: `[ { "id", "title", "updatedAt", "quoteRequestId"? } ]` (내 것만, 견적을 요청한 대화에는 `quoteRequestId`가 있어요)
- 하나: `{ "id", "title", "quoteRequestId"?, "messages": [ { "role": "user" | "assistant", "text": "…" } ] }`. 글자만 돌려줘요(카드는 다시 그리지 않아요). 남의 것이나 없는 것은 404 `대화를 찾지 못했어요`, UUID 모양이 아닌 번호는 400이에요.

### 견적을 요청한 대화

`quoteRequestId`가 있는 대화에는 `chat`, `select`, `confirm`, `back`, `quotes`가 모두 409 `견적을 요청한 대화는 이어 쓸 수 없어요`예요. `quote-detail`과 `GET /sessions/:id`는 읽기라서 돼요.

## 3. 상품 (`/api/products`)

**읽기는 서버 함수가 아니라 Supabase를 직접 읽어요.** `KJ.sb.from('products').select()`로 누구나(로그인 전에도) 보이는 상품을 읽어요. 숨긴 상품은 그 가게 상인에게만 보여요. 칸 이름은 DB 이름(`price_per_ma`, `store_id`, `thumb_path`, `in_stock`)이에요. 아래 서버 함수는 **쓰기**뿐이에요.

| 방식 | 경로 | 누가 | 하는 일 |
|---|---|---|---|
| GET | `/api/products/health` | 누구나 | 살아 있는지 |
| POST | `/api/products` | 상인 | 상품 등록 |
| GET | `/api/products/mine` | 상인 | 내 가게 상품 전체(숨긴 것 포함) |
| PATCH | `/api/products/:id` | 상인 | 상품 수정 (재고 있음/없음 포함) |
| POST | `/api/products/:id/hide` | 상인 | 숨기기 / 다시 보이기 |
| POST | `/api/products/thumb-url` | 상인 | 대표 사진을 올릴 주소 받기 |
| GET | `/api/products/store` | 상인 | 내 가게 정보 읽기 (이름·소개·위치·영업시간·휴무일·연락처·주력 품목·판매 방식) |
| PUT | `/api/products/store` | 상인 | 내 가게 정보 저장 (통째로 바꿈). `db/011_store_info.sql`을 실행하기 전에는 503 |

상인이 아니거나 가게가 없는 계정이면 모두 403 `상인만 쓸 수 있어요`예요. 본문의 `id`, `storeId`는 무시돼요(가게는 로그인한 상인의 가게로 정해요).

### `POST /api/products`

| 칸 | 종류와 한도 | 필수 |
|---|---|---|
| `name`, `material`, `color` | 글자 1자 이상 | 예 |
| `widthCm` | 양의 정수 | 예 |
| `sellUnitMa` | 양수, 0.5의 배수 | 예 |
| `minMa` | 양수 | 예 |
| `pricePerMa` | 양의 정수(원) | 예 |
| `thickness` | `얇음` / `보통` / `두꺼움` | 예 |
| `uses` | 글자 배열, 1개 이상 | 예 |
| `pattern`, `touch`, `sheer`, `stretch`, `blend`, `wash`, `yarn`, `intro` | 글자 100자까지 | 아니요 |
| `fireproof`, `inStock` | true / false (`inStock`을 빼면 `true`) | 아니요 |
| `tags` | 글자(100자까지) 배열, 10개까지 | 아니요 |
| `sources` | `{ 칸이름: "말" \| "영상" \| "추정" \| "직접 확인" }` | 아니요 |
| `thumbPath` | `<내 가게 번호>/<이름>.jpg\|png\|webp` 모양. `thumb-url`이 준 `path` | 아니요 |

응답은 만들어진 상품(`ProductRow`)이에요. 새 상품은 `status: "visible"`, `isDemo: false`예요.

모양 예시 (응답, 일부 칸):

```json
{ "id": "P0123", "storeId": "S01", "name": "새 원단", "widthCm": 110, "sellUnitMa": 1, "minMa": 1, "pricePerMa": 6000, "material": "면", "thickness": "보통", "color": "흰색", "uses": ["소품"], "inStock": true, "status": "visible", "isDemo": false, "createdAt": "2026-12-11T09:00:00+00:00" }
```

### `PATCH /api/products/:id`

`POST`와 같은 칸을 모두 선택으로 받아요(`status`는 못 바꿔요. 숨기기는 `hide`). 보낼 칸이 하나도 없으면 400 `고칠 내용이 없어요`. 다른 가게 상품이거나 없으면 404 `상품을 찾지 못했어요`. 응답은 고친 상품이에요.

### `POST /api/products/:id/hide`

본문: `{ hidden: true | false }` → 고친 상품. 404 `상품을 찾지 못했어요`.

### `POST /api/products/thumb-url`

본문: `{ ext: "jpg" | "png" | "webp" }` → `{ "path": "S01/<무작위>.jpg", "uploadUrl": "…", "token": "…" }`

`uploadUrl`과 `token`은 Supabase 저장소(`thumbs` 칸)에 올릴 때 한 번 쓰는 서명 값이에요. 올린 뒤 상품에는 `thumbPath: path`를 보내요. 올리는 코드는 "화면을 붙이는 법"에 있어요.

## 4. 장바구니와 찜 (`/api/shop`)

모두 **손님**만 불러요. 로그인 전은 401, 상인 계정은 403 `손님 계정으로 이용해 주세요`예요.

| 방식 | 경로 | 하는 일 |
|---|---|---|
| GET | `/api/shop/cart` | 장바구니 보기 |
| PUT | `/api/shop/cart/:productId` | 담기 또는 수량 바꾸기 |
| DELETE | `/api/shop/cart/:productId` | 빼기 |
| GET | `/api/shop/likes` | 찜 목록 |
| PUT | `/api/shop/likes/:productId` | 찜하기 |
| DELETE | `/api/shop/likes/:productId` | 찜 풀기 |

### 장바구니

`GET`, `PUT`, `DELETE`가 모두 같은 모양으로 답해요.

모양 예시 (응답):

```json
{
  "items": [
    { "product": { "id": "P002", "storeId": "S02", "name": "60수 면 아사", "sellUnitMa": 0.5, "minMa": 2, "pricePerMa": 7000, "inStock": true, "status": "visible" },
      "qtyMa": 2.5, "amount": 17500, "problem": null }
  ],
  "total": 17500
}
```

- `items`는 담은 순서예요(수량을 바꿔도 자리를 지켜요).
- `problem`은 그 줄을 지금 결제할 수 없는 이유예요: `지금은 살 수 없어요`(숨김) > `품절이에요` > 수량 문구 > `null`. `total`은 `problem`이 `null`인 줄만 더해요.
- 숨긴 상품 줄의 `product`는 `id, storeId, name, sellUnitMa, minMa, pricePerMa, thumbPath, inStock, status`만 와요.
- 없어진 상품 줄은 응답에서 빼고 저장소에서도 지워요.

`PUT` 본문: `{ qtyMa: 숫자 }`

- 수량은 최소 판매 단위 이상이고 판매 단위의 배수여야 해요. 맞지 않으면 400과 함께 `수량을 다시 확인해 주세요`, `최소 2마부터 살 수 있어요`, `0.5마 단위로 살 수 있어요` 같은 문구가 와요.
- 없는 상품, 숨긴 상품, 모양이 틀린 번호는 모두 409 `지금은 살 수 없어요`. 품절이면 409 `품절이에요`.
- 51번째 상품은 400 `장바구니에는 50개까지 담을 수 있어요`.
- 담은 상품에 다시 `PUT`하면 수량만 바뀌어요.

### 찜

`GET`, `PUT`, `DELETE`가 모두 `{ "productIds": ["P001", "P003"] }`(최근 찜한 것이 먼저)로 답해요.

- 찜 목록에는 숨긴 상품이 남아요(화면이 흐리게 보여 줄 수 있게). 없어진 상품은 빠져요.
- `PUT`: 없는 상품이나 숨긴 상품은 404 `상품을 찾지 못했어요`. 이미 찜한 것을 또 찜해도 같은 답이에요. 201번째는 400 `찜은 200개까지 할 수 있어요`.
- `DELETE`: 없는 것을 풀어도 200이에요. 숨긴 상품도 풀 수 있어요.

## 5. 주문과 결제 (`/api/shop`)

| 방식 | 경로 | 누가 | 하는 일 |
|---|---|---|---|
| GET | `/api/shop/health` | 누구나 | 살아 있는지 |
| POST | `/api/shop/orders` | 손님 | 장바구니 전체로 결제 대기 주문 만들기 |
| GET | `/api/shop/orders` | 손님 / 상인 | 손님은 내 주문, 상인은 내 가게의 결제된 주문 줄 |
| POST | `/api/shop/orders/:id/cancel` | 주문한 손님 | 결제 전 주문 취소 |
| POST | `/api/shop/payments/confirm` | 주문한 손님 | 결제 승인 |
| POST | `/api/shop/order-items/:id/ready` | 그 가게 상인 | 준비 완료 |
| POST | `/api/shop/order-items/:id/soldout` | 그 가게 상인 | 품절로 취소하고 그 줄 금액 환불 |

견적에서 온 주문은 서버가 상인 수락(또는 손님의 다시 제안 수락) 때 자동으로 만들어요. 그 주문은 `GET /orders`에서 찾아 결제해요.

### `POST /api/shop/orders` (손님)

본문은 `{}` 또는 `{ "colors": { "<상품 번호>": "네이비" } }`예요. `colors`는 손님이 고른 색이고(한글·영문·숫자·`/` 등 20자까지), 주문 줄의 `productName` 뒤에 ` (색: 네이비)`로 붙어요. 장바구니에 없는 번호는 무시하고, 색 이름 모양이 아니면 400이에요. 금액·수량·상품은 **서버에 저장된 장바구니와 상품**으로만 정해요.

모양 예시 (응답):

```json
{
  "id": "O7K2M9QX4A1B", "userId": "…", "source": "cart", "totalAmount": 24500, "status": "pending_payment", "createdAt": "2026-12-11T09:00:00.000Z",
  "items": [
    { "id": "I3F8N2WK6D9P", "orderId": "O7K2M9QX4A1B", "productId": "P002", "storeId": "S02", "productName": "60수 면 아사", "qtyMa": 2.5, "pricePerMa": 7000, "amount": 17500, "prepStatus": "pending" }
  ]
}
```

- 줄마다 주문할 때의 상품 이름·단가·양·금액이 복사돼요.
- 오류와 문구:

| 상태 | 문구 | 언제 |
|---|---|---|
| 400 | `장바구니가 비어 있어요` | 담은 것이 없을 때 |
| 409 | `장바구니를 다시 확인해 주세요` | 숨김·품절·수량 문제가 있는 줄이 있을 때. 응답에 `problems: [{ productId, problem }]`도 와요 |
| 400 | `결제할 수 없는 금액이에요` | 합계가 100원 미만이거나 5천만 원 초과일 때 |
| 409 | `결제가 진행 중이에요. 잠시 뒤 다시 확인해 주세요` | 결제 승인이 끝나지 않은 주문이 있거나, 다른 탭이 동시에 주문을 만들었을 때 |
| 409 | `이미 결제된 주문이 있어요. 주문 내역을 확인해 주세요` | 앞선 결제가 사실은 끝나 있었을 때(서버가 마무리하고 알려 줘요) |

- 손님마다 결제 대기 장바구니 주문은 하나만 있어요. "결제하기"를 다시 누르면 결제 줄이 없는 앞 주문은 취소하고 새로 만들어요.

### `GET /api/shop/orders`

- **손님**: 내 주문 전체. 주문 칸에 `refundedAmount`(환불한 금액, 결제 전이면 0)가 더해져요.
- **상인**: 결제된 주문만, **자기 가게 줄만**. `{ id, source, quoteRequestId?, status, createdAt, items }` 모양이고 손님 번호와 주문 총액은 빠져요. 결제 전 줄(`pending`)만 있는 주문은 안 보여요. 결제 뒤에 품절로 취소된 줄(`cancelled`)은 남아요.

### `POST /api/shop/orders/:id/cancel` (주문한 손님)

본문 `{}`. 결제 전(`pending_payment`)이고 결제 기록이 없을 때만 돼요. 견적 주문이면 견적도 `cancelled`가 돼요. → `{ "ok": true, "order": { … } }`

- 오류: 404 `주문을 찾지 못했어요`, 409 `이미 결제됐거나 취소된 주문이에요`.

### `POST /api/shop/payments/confirm`

결제창이 끝나고 `pay/success.html`로 돌아왔을 때 `pay/pay.js`가 불러요. 본문은 토스가 주소에 붙여 준 값 세 개예요.

```json
{ "paymentKey": "토스가 준 값", "orderId": "O7K2M9QX4A1B", "amount": 24500 }
```

- `paymentKey`: 영문·숫자·`_`·`-` 1~200자. `orderId`: 같은 글자 6~64자. `amount`: 양의 정수(원).
- **금액은 비교에만 써요.** 서버는 DB의 주문 금액(`totalAmount`)만 토스에 보내요. 다르면 400 `결제 금액이 주문과 달라요`.
- 성공 응답: `{ "ok": true, "order": { …결제된 주문… } }`
- 이미 결제된 주문에 같은 `paymentKey`가 다시 오면(결제 완료 화면 새로고침) 토스를 부르지 않고 같은 성공으로 답해요. 다른 `paymentKey`가 오면 409 `이미 결제된 주문이에요`.
- **결제 기록 없이 취소된 주문**에 승인이 오면(앞선 승인이 돈을 받고 저장하지 못한 채 주문이 취소됐을 수 있어요) 주인 확인(404)과 금액 확인(400)을 한 뒤, 견적·장바구니 재확인은 건너뛰고 같은 멱등 키로 토스에 승인을 요청해요. 토스가 승인하면 결제 기록을 남기고 곧바로 전액 취소한 뒤 409 `주문이 이미 취소됐어요. 결제는 취소했어요`로 답해요. 토스가 승인하지 않으면 409 `이미 결제됐거나 취소된 주문이에요`(그 결제창에서는 돈이 움직이지 않았어요). 토스가 paymentKey·주문 번호·금액을 함께 묶어 보기 때문에 남의 결제를 이 길로 취소할 수는 없어요.

| 상태 | 문구 | 언제 |
|---|---|---|
| 404 | `주문을 찾지 못했어요` | 없거나 남의 주문 (취소된 주문도 같아요. 토스를 부르지 않아요) |
| 400 | `결제 금액이 주문과 달라요` | 금액이 다름 (취소된 주문도 같아요. 토스를 부르지 않아요) |
| 409 | `이미 결제됐거나 취소된 주문이에요` | 결제 대기가 아님(결제 기록이 있는 취소 주문 포함), 견적이 결제 대기가 아님, 또는 결제 기록 없이 취소된 주문인데 토스가 승인하지 않음 |
| 409 | `장바구니를 다시 확인해 주세요` + `problems` | 결제 대기 장바구니 주문인데 그 사이 상품이 숨김·품절이 됨. 토스는 부르지 않고 주문은 그대로 둬요 |
| 402 | 토스의 안내 문구, 또는 `결제 서버에 연결하지 못했어요` / `결제 서버 응답을 읽지 못했어요` | 토스 승인 실패. 연결·응답 문제(결과를 모름)는 취소된 주문에서도 402예요 |
| 500 | `결제는 됐지만 저장하지 못했어요. 결제 완료 화면에서 다시 시도해 주세요` | 승인 뒤 결제 기록 저장 실패. 다시 승인하면 이어서 마쳐요(주문이 그 사이 취소됐으면 환불해요) |
| 409 | `주문이 이미 취소됐어요. 결제는 취소했어요` | 서버가 결제를 전액 취소함: ① 승인 도중 손님이 주문을 취소했거나, ② 결제 기록 없이 취소된 주문을 다시 승인했는데 토스가 승인함(앞선 승인이 돈을 받아 둔 경우) |
| 409 | `주문이 이미 취소됐어요` | 취소된 주문의 승인이 겹쳐, 같은 결제 번호의 다른 요청이 먼저 결제 기록을 넣음. 환불은 그 요청이 해요 |
| 500 | `결제는 됐지만 주문을 마치지 못했어요. 가게에 문의해 주세요` | 위 ①·②의 전액 취소까지 실패함(손으로 환불해야 해요. 9장) |
| 503 | `서버 설정이 아직 끝나지 않았어요` | 토스 비밀 열쇠가 없거나 `test_`로 시작하지 않음 |

성공하면 주문은 `paid`, 줄은 `preparing`이 돼요. 견적 주문이면 견적도 `preparing`이 되고, 장바구니 주문이면 **주문한 상품만** 장바구니에서 빠져요(그 뒤에 담은 상품은 남아요).

### `POST /api/shop/order-items/:id/ready` (상인)

본문 `{}`. `preparing`인 줄을 `ready`로 바꿔요. 견적 주문이면 견적도 `ready`예요. → `{ "ok": true, "order": { …상인 보기… } }`

- 오류: 404 `주문 줄을 찾지 못했어요`(다른 가게 줄 포함), 409 `이미 처리된 요청이에요`.

### `POST /api/shop/order-items/:id/soldout` (상인)

본문 `{}`. 그 줄 금액만 토스에 부분 취소를 요청하고, 줄을 `cancelled`로, 상품을 재고 없음으로 바꿔요. 견적 주문이면 견적은 `rejected`(사유 `품절`)가 돼요. 모든 줄이 환불돼 결제가 전액 취소되면 주문도 `cancelled`가 돼요. → `{ "ok": true, "order": { …상인 보기… } }`

| 상태 | 문구 | 언제 |
|---|---|---|
| 404 | `주문 줄을 찾지 못했어요` | 없거나 다른 가게 줄 |
| 409 | `이미 처리된 요청이에요` | 준비 중이 아님(이미 준비 완료·취소) |
| 502 | 토스의 안내 문구 | 토스가 취소를 거절함. 줄은 `preparing`으로 되돌려요 |
| 500 | `품절 취소를 마치지 못했어요. 가게 기록을 확인해 주세요` | 줄을 되돌리지 못했거나 결제 기록이 없음(손으로 확인. 9장) |
| 500 | `환불은 됐지만 기록을 마치지 못했어요. 가게 기록을 확인해 주세요` | 환불은 됐는데 기록 단계가 실패함(손으로 확인. 9장) |
| 503 | `서버 설정이 아직 끝나지 않았어요` | 토스 설정 없음 |

## 6. 실시간

쓰기는 서버 함수만 해요. 화면은 DB가 바뀌었다는 **알림만** 실시간으로 받고, 새 내용은 다시 API로 읽어요. 실시간으로 켠 표는 두 개예요.

| 표 | 누가 받나 | 지금 화면이 쓰는 필터 |
|---|---|---|
| `quote_requests` | 요청한 손님, 그 가게 상인 | 손님 화면(`quote/customer.js`): `id=eq.<견적번호>`. 상인 화면(`quote/merchant.js`): `store_id=eq.<내 가게>` |
| `order_items` | 주문한 손님, 그 가게 상인 (상인은 결제 전 `pending` 줄을 못 받아요) | 상인 화면: `store_id=eq.<내 가게>`. (손님용 `order_id=eq.<주문>` 필터도 권한은 열려 있지만 지금 화면은 안 써요) |

`orders`, `payments`, `cart_items`, `likes`, `profiles`, `products`, `stores`는 실시간이 꺼져 있어요.

```js
var stop = KJ.onChange('quote_requests', 'store_id=eq.S01', function (change) {
  // change.new 에 바뀐 줄이 와요 (DB 칸 이름). 목록은 KJ.api로 다시 읽는 편이 안전해요.
  reload();
}, function (status) { /* 'SUBSCRIBED' | 'CLOSED' | 'CHANNEL_ERROR' | 'TIMED_OUT' */ });
// 화면을 떠날 때: stop();
```

- 필터 값은 글자·숫자·`-`·`_`만 쓰게 `quote/common.js`의 `Q.filterSafe`로 거른 뒤 넣어요.
- 두 화면 모두 구독이 안 되면 주기적으로 API를 다시 읽는 방식(`Q.startWatch`의 `poll`)으로 돌아가요.
- 실시간이 실제로 오는지는 아직 확인하지 못했어요(README "아직 확인하지 못한 것").

## 7. 상태 흐름

### 견적 요청 (`quote_requests.status`)

| 상태 | 화면 글자 | 다음으로 가는 길 |
|---|---|---|
| `requested` | 요청 | 상인 수락 → `awaiting_payment` / 상인 다시 제안 → `countered` / 상인 불가 → `rejected` / 손님 취소 → `cancelled` |
| `countered` | 상인 확인 (다시 제안) | 손님 수락 → `awaiting_payment` / 손님 취소 → `cancelled` |
| `awaiting_payment` | 결제 대기 | 결제 승인 → `preparing` / 결제 전 주문 취소 → `cancelled` |
| `preparing` | 준비 중 | 상인 준비 완료 → `ready` / 상인 품절 취소 → `rejected`(사유 `품절`) |
| `ready` | 준비 완료 | (끝) |
| `rejected` | 불가 | (끝) |
| `cancelled` | 취소 | (끝) |

`awaiting_payment`가 되는 순간(수락)에 서버가 `final` 값으로 결제 대기 주문과 줄 1개를 만들어요.

### 주문, 주문 줄, 결제

| 이름 | 값 | 뜻 |
|---|---|---|
| 주문 `status` | `pending_payment` | 결제 전 |
| | `paid` | 결제됨 |
| | `cancelled` | 결제 전에 취소했거나, 결제 뒤 모든 줄이 환불돼 전액 취소됨 |
| 줄 `prepStatus` | `pending` | 결제 전 (상인에게 안 보여요) |
| | `preparing` | 결제됨, 준비 중 |
| | `ready` | 준비 완료 |
| | `cancelled` | 품절로 취소하고 환불함 |
| 결제 `status` | `done` | 환불 없음 |
| | `partial_cancelled` | 일부 환불 (`refundedAmount`가 결제 금액보다 작음) |
| | `cancelled` | 전액 환불 |

## 8. 결제 흐름

토스페이먼츠 **테스트 모드**만 써요. 서버는 `test_`로 시작하는 비밀 열쇠만 받고, 브라우저 설정의 클라이언트 열쇠도 `test_`로 시작하는 것만 받아요(`live_`는 거절). 테스트 모드라 실제 돈은 움직이지 않아요. 열쇠 값은 이 저장소 어디에도 쓰지 않아요.

1. 손님이 "결제하기"를 눌러요. 견적 주문은 `GET /orders`에서 그 주문을 찾고, 장바구니 주문은 `POST /orders`로 만들어요.
2. 브라우저가 서버가 준 **주문의 금액과 주문 번호**로 토스 결제창을 열어요(`웹사이트/js/kj-pay.js`의 `KJToss.open`). 금액은 브라우저가 정하지 않아요.
3. 결제가 끝나면 토스가 `pay/success.html?paymentKey=…&orderId=…&amount=…`로 돌려보내요. 실패하거나 창을 닫으면 `pay/fail.html`이에요.
4. 성공 화면(`pay/pay.js`)이 `POST /api/shop/payments/confirm`을 불러요. 서버는 주문이 결제 대기인지, DB 주문 금액과 같은지 확인한 뒤 토스에 승인을 요청해요.
5. 승인되면 결제를 저장하고 주문을 `paid`, 줄을 `preparing`으로 바꿔요. 견적 주문이면 견적도 `preparing`으로 바꿔요.

**같은 결제를 두 번 승인하면(설계 의도, 토스에서 확인하지 못함).** 서버는 토스에 멱등 키(같은 요청을 여러 번 보내도 한 번만 처리해 달라고 붙이는 이름표)를 `confirm-<주문번호>-<paymentKey>`로 보내요. 같은 결제의 재시도에는 토스가 처음 결과를 다시 돌려줄 것으로 **보고** 만들었어요. 토스가 실제로 그렇게 하는지는 확인하지 못했어요(README "아직 확인하지 못한 것"의 "멱등 승인" 항목). 이미 결제 기록이 저장된 주문이면 서버가 토스를 부르지 않고 성공으로 답하니 결제 완료 화면을 새로고침해도 돼요. 카드가 거절된 뒤 새 결제창에서 결제하면 `paymentKey`가 달라 새로 승인해요.

**품절 환불.** 상인이 준비 중인 줄에서 "품절로 취소"를 누르면 서버가 먼저 그 줄을 `cancelled`로 차지한 뒤(다른 요청과 겹치지 않게) 토스에 그 줄 금액만 부분 취소를 요청해요(멱등 키 `soldout-<줄번호>`. 같은 키로 다시 보내면 토스가 한 번만 환불할 것이라는 설계 의도이고, 확인하지 못했어요). 토스가 거절하거나 결과를 모르면 줄을 `preparing`으로 되돌리고 502로 답해요. 결과를 모를 때(연결 끊김·응답을 못 읽음)는 로그를 한 줄 남겨요. 환불되면 결제의 환불 금액을 더하고, 상품을 재고 없음으로 바꿔요.

**손님에게 보이는 것.** 결제가 끝나면 결제 완료 화면, 상인이 품절 취소를 하면 환불된 금액과 `품절로 취소되어 환불됐어요` 문구가 주문 내역(견적 화면, `/cart/#orders`)에 나와요. 결제 전에 닫은 주문은 `결제를 기다리고 있어요`로 남고 취소 단추가 있어요. 손님이 **결제 뒤에** 스스로 취소하거나 환불받는 길은 없어요(한계).

## 9. 실패하면 남는 상태

돈이 움직이는 길은 한 거래로 묶을 수 없어서(토스와 DB가 따로예요), 중간에 멈추면 사람이 맞춰야 하는 상태가 남을 수 있어요. 서버는 그런 때 **로그에 주문 번호와 함께 한 줄**을 남겨요. 로그는 로컬에서는 `npm run dev`를 켠 터미널에 나와요. 배포 뒤에는 Vercel 대시보드의 함수 로그에서 본다고 알고 있지만, 정확한 메뉴 위치는 **확인하지 못한 내용**이에요. 열쇠와 결제 번호 전체는 로그에 남기지 않아요(결제 번호는 끝 6자만).

아래 표는 코드가 바뀐 뒤의 모습이에요. 앞선 작업 보고서와 다르면 코드를 따랐어요. "같은 결제 번호로 다시 승인하면 토스가 처음 결과를 줘요"라는 말은 모두 **설계 의도**예요. 토스에서 확인하지 못했어요(README "아직 확인하지 못한 것"의 "멱등 승인" 항목). 토스가 다르게 답하면 아래 "할 일"의 자동 복구가 되지 않고, 그때는 토스 대시보드에서 손으로 맞춰야 해요.

### 결제 승인 (`POST /payments/confirm`)

| 무슨 일이 있었나 | 돈 | 남는 상태와 응답 | 알아채는 법 | 할 일 |
|---|---|---|---|---|
| 카드 거절 등 토스가 승인을 거절 | 안 움직임 | 주문 `pending_payment` 그대로, 402 | 화면에 토스 문구 | 손님이 다시 결제 |
| 네트워크가 끊겼거나 10초가 지났거나 응답을 못 읽음 | 움직였을 수 있음 | 주문 그대로, 결제 줄 없음, 402 | 로그 `[shop] 승인 결과를 알 수 없어요 <주문번호> NETWORK` (또는 `BAD_RESPONSE`) | 손님이 결제 완료 화면을 새로고침하면 같은 결제 번호로 다시 승인해 마쳐요(설계 의도). 그 전에 주문이 취소되면 아래 "결제 줄 없이 취소된 주문" 줄을 봐요 |
| 승인은 됐는데 결제 기록을 저장하지 못함 | 움직임 | 주문 `pending_payment`, 결제 줄 없음, 500 `결제는 됐지만 저장하지 못했어요…` | 로그 `[shop] 승인된 결제를 저장하지 못했어요: <주문번호> …<끝6자>` | 결제 완료 화면 새로고침(다시 승인). 그 전에 주문이 취소되면 아래 줄을 봐요 |
| 위 두 줄처럼 돈이 움직였을 수 있는데 결제 줄이 없는 채로 **주문이 취소됨**: 장바구니에서 "결제하기"를 다시 눌러 앞 주문이 취소됐거나, 손님이 주문 내역에서 "주문 취소"를 누름(견적 주문도 같아요) | 움직였을 수 있음 | 주문 `cancelled`, 결제 줄 없음. 장바구니면 새 결제 대기 주문이 생겨요 | 위 두 로그 가운데 하나가 남은 주문 번호가 지금 `cancelled`이고 `payments`에 줄이 없어요 | **자동:** 손님이 그 주문의 옛 결제 완료 화면을 다시 열면(새로고침) 서버가 같은 멱등 키로 승인해 보고, 토스가 승인하면 결제 기록을 남기고 전액 취소해 409 `주문이 이미 취소됐어요. 결제는 취소했어요`로 답해요. 주문 내역(`/cart/#orders`)에 그 주문이 환불 금액과 함께 보여요. 토스가 승인하지 않으면 409 `이미 결제됐거나 취소된 주문이에요`이고 돈은 안 움직인 것이에요. **손으로:** 손님이 옛 결제 완료 화면으로 돌아오지 않으면 서버는 다시 알 길이 없어요(토스가 승인을 다시 보내 주지 않아요). 로그의 주문 번호로 토스 대시보드에서 결제를 찾아, 있으면 전액 취소해요 |
| 결제 기록은 저장됐는데 그 뒤 단계(주문 `paid`, 줄 `preparing`, 견적 `preparing`)가 중간에 실패 | 움직임 | 일부만 바뀐 상태, 500 | 상인 목록에 그 주문이 안 뜸 | 결제 완료 화면 새로고침. 같은 결제 번호로 다시 승인하면 이어서 마쳐요 |
| 승인되는 사이 손님이 주문을 취소했거나, 결제 줄 없이 취소된 주문을 다시 승인했는데 토스가 승인했고, 서버가 환불하려 했지만 실패 | **움직임, 환불 안 됨** | 주문 `cancelled`, 결제 `done`, 환불 0, 500 `결제는 됐지만 주문을 마치지 못했어요. 가게에 문의해 주세요` | 로그 `[shop] 결제는 됐는데 주문이 취소됐고, 결제 취소도 실패했어요. 손으로 환불해야 해요: <주문번호> …` | **토스 대시보드에서 그 결제를 전액 취소**하고, DB의 `payments.refunded_amount`와 `status`를 맞춰요 |
| 위(주문 취소 뒤 전액 취소)에서 토스 환불은 됐는데 환불 기록(`add_refund`)이 실패 | 환불됨 | 결제 줄의 환불 금액이 0으로 남음, 500 일반 문구 | 로그 없음(500만 남음). 취소된 주문인데 결제 `done`이면 의심 | 결제 줄의 환불 금액과 상태를 손으로 맞춰요 |
| 저장된 결제와 다른 결제 번호로 두 번째 승인이 들어옴 | 두 번째가 움직였을 수 있음 | 첫 결제만 저장, 409 `이미 결제된 주문이에요` | 로그 `[shop] 승인된 결제와 저장된 결제의 키가 달라요. 확인이 필요해요: <주문번호>` | 토스 대시보드에서 그 주문 번호의 결제가 둘이면 두 번째를 취소해요 |
| 장바구니 주문인데 승인 전 재확인에서 상품이 숨김·품절로 바뀐 것을 발견 | 안 움직임(앞선 시도가 돈을 받았을 수는 있음) | 주문 `pending_payment` 그대로(취소하지 않아요), 409 `장바구니를 다시 확인해 주세요` + `problems` | 로그 `[shop] 결제 전 확인에서 막힘 <주문번호>` | 손님이 장바구니를 고치고 다시 "결제하기". 이때 앞 주문이 취소되니, **앞선 승인이 위의 402(네트워크)나 저장 실패 500으로 끝났다면** 위 "주문이 취소됨" 줄과 같아요(옛 결제 완료 화면을 다시 열면 자동 환불, 아니면 토스 대시보드에서 손으로) |
| 결제는 끝났는데 주문한 상품을 장바구니에서 빼지 못함 | 정상 | 결제·주문은 끝, 장바구니에 상품이 남음, 200 | 로그 `[shop] 결제는 됐지만 주문한 상품을 장바구니에서 빼지 못했어요: <주문번호> …` | 손님이 직접 빼요(다시 승인해도 빼지 않아요) |
| 결제 줄이 있는 결제 대기 주문을 `POST /orders`가 마치지 못함 | 움직임 | 주문 `pending_payment` + 결제 줄, 409 | 로그 `[shop] 결제 줄이 있는 결제 대기 주문을 마치지 못했어요: <주문번호> …` | 결제 완료 화면 새로고침 또는 다음 "결제하기"가 다시 마무리해요(결제 줄이 있으면 앞 주문을 취소하지 않아요) |

### 결제 전 취소와 준비 완료

| 무슨 일이 있었나 | 남는 상태 | 할 일 |
|---|---|---|
| 주문을 `cancelled`로 바꾼 뒤 견적 상태 갱신이 실패 | 주문은 취소, 견적은 `awaiting_payment`로 남음. 다시 취소하면 409 | DB에서 견적 상태를 `cancelled`로 맞춰요 |
| 줄을 `ready`로 바꾼 뒤 견적 상태 갱신이 실패 | 줄은 `ready`, 견적은 `preparing`으로 남음. 다시 누르면 409 | DB에서 견적 상태를 `ready`로 맞춰요 |
| 다른 요청이 먼저 견적을 바꿔서 갱신이 거절됨 | 로그만 남음 `[shop] 견적 상태를 바꾸지 못했어요(다른 요청이 먼저 바꿈): <견적번호> …` | 견적 상태가 주문과 맞는지 확인 |

### 품절 취소 (`POST /order-items/:id/soldout`)

| 무슨 일이 있었나 | 돈 | 남는 상태와 응답 | 알아채는 법 | 할 일 |
|---|---|---|---|---|
| 토스가 취소를 거절함(결과가 분명한 실패), 되돌리기 성공 | 안 움직임 | 줄 `preparing`, 502 | 화면에 토스 문구 | 원인을 보고 상인이 다시 눌러요 |
| 연결이 끊겼거나 응답을 못 읽음(결과를 모름), 되돌리기 성공 | 움직였을 수 있음 | 줄 `preparing`, 환불 기록 없음, 502 | 로그 `[shop] 품절 환불 결과를 알 수 없어요 주문 <번호> 줄 <번호> 금액 <원> NETWORK` (또는 `BAD_RESPONSE`) | **상인이 "품절로 취소"를 다시 눌러요.** 같은 멱등 키(`soldout-<줄번호>`)로 보내니 토스는 한 번만 환불할 것으로 보고 만들었어요(설계 의도, 확인하지 못함). **다시 누르기 전에 준비 완료를 누르면** 환불된 줄이 `ready`로 남아 손님이 환불도 받고 물건도 받을 수 있어요. 그랬다면 이 로그의 줄 번호로 토스 대시보드를 확인해 맞춰요 |
| 토스 취소 코드가 예상하지 못한 오류를 던짐, 되돌리기 성공 | 알 수 없음 | 줄 `preparing`, 500 `서버에서 문제가 생겼어요` | 로그 `[app] …` | 위 "결과를 모름" 줄과 같이 다시 누르기 전에 토스 대시보드를 확인해요 |
| 토스 취소가 실패했고 줄을 되돌리지도 못함 | 안 움직임(결과를 모르면 움직였을 수 있음) | 줄 `cancelled`, 환불 기록 없음, 500 `품절 취소를 마치지 못했어요. 가게 기록을 확인해 주세요` | 로그 `[shop] 품절 취소를 되돌리지 못했어요. 줄은 취소, 환불은 안 됐어요: 주문 <번호> 줄 <번호> 금액 <원> …`. 결과를 모를 때는 앞에 `품절 환불 결과를 알 수 없어요` 줄이 하나 더 있고, 이 줄은 `환불 결과는 몰라요`로 끝나요 | 토스 대시보드에서 그 금액이 환불됐는지 보고, 안 됐으면 부분 취소해요. DB의 `payments.refunded_amount`를 맞추고 상품을 재고 없음으로 바꿔요 |
| 줄을 `cancelled`로 차지한 뒤 서버가 토스를 부르기 전에 죽음 | 안 움직임 | 줄 `cancelled`, 환불 없음, 상품 재고 있음, **로그 없음**. 다시 눌러도 409 | 아래 "찾는 쿼리"로만 찾을 수 있어요 | 위 줄과 같이 손으로 환불·기록 |
| 결제 기록이 없는 준비 중 줄 | – | 500 `품절 취소를 마치지 못했어요. 가게 기록을 확인해 주세요` | 로그 `[shop] 결제 없는 준비 중 줄이에요: 주문 <번호> 줄 <번호> 금액 <원>` | 그 주문의 결제 기록을 확인 |
| 환불은 됐는데 `add_refund`가 실패 | 환불됨 | 줄 `cancelled`, 환불 금액 그대로, 상품 재고 있음, 500 `환불은 됐지만 기록을 마치지 못했어요…`. 다시 눌러도 409 | 로그 `[shop] 품절 환불은 됐지만 기록을 마치지 못했어요: 주문 <번호> 줄 <번호> 금액 <원> …` | `payments.refunded_amount`·`status`를 맞추고, 상품을 재고 없음으로 바꿔요(`PATCH /api/products/:id`에 `{ "inStock": false }`), 주문·견적 상태도 확인 |
| 환불과 환불 기록은 됐는데 상품 재고 변경이 실패 | 환불됨 | 줄 `cancelled`, 환불 기록됨, 상품 재고 있음, 주문·견적 그대로, 500 (같은 로그) | 같은 로그 | 상인이 상품을 재고 없음으로 바꾸고, 주문(`paid`)·견적(`preparing`)을 손으로 맞춰요 |
| 전액 환불됐는데 주문을 `cancelled`로 바꾸지 못함 | 환불됨 | 결제 `cancelled`인데 주문 `paid`. 던지면 500, 거절이면 200 | 로그 `[shop] 전액 환불됐는데 주문을 취소로 바꾸지 못했어요: <주문번호>` | DB에서 주문 상태를 `cancelled`로 |

**"환불이 안 된 취소 줄"을 찾는 쿼리** (Supabase SQL 편집기. 아직 실행해 보지 못했어요). 취소된 줄의 금액 합과 결제의 환불 금액이 다른 주문을 보여 줘요.

```sql
select i.order_id,
       sum(i.amount) filter (where i.prep_status = 'cancelled') as cancelled_amount,
       max(p.refunded_amount) as refunded_amount
from public.order_items i
join public.payments p on p.order_id = i.order_id
group by i.order_id
having coalesce(sum(i.amount) filter (where i.prep_status = 'cancelled'), 0) <> max(p.refunded_amount);
```

### 견적 요청과 주문 만들기

| 무슨 일이 있었나 | 남는 상태 | 할 일 |
|---|---|---|
| 견적 요청은 저장됐는데 대화를 읽기 전용으로 저장하는 것이 실패 | 500. 견적은 남고, 같은 대화로 다시 요청하면 409 | 손님은 견적 목록에서 그 견적을 봐요. 대화의 `quote_request_id`를 DB에서 채워 줘요 |
| 상인 수락으로 만든 결제 대기 주문을 견적 갱신이 실패한 뒤 취소하지 못함 | 쓰지 않는 결제 대기 주문이 남음. 견적이 그 주문을 가리키지 않아 결제되지는 않아요 | 로그 `[quote] 쓰지 않을 주문을 취소하지 못했어요: <주문번호> …`. 그 주문을 `cancelled`로 바꿔요 |
| 두 탭에서 동시에 "결제하기" | DB의 부분 유일 인덱스(조건에 맞는 줄끼리만 겹치지 않게 막는 규칙. 여기서는 "손님마다 결제 대기 장바구니 주문 하나". `orders_one_pending_cart`, `db/005`)가 둘째를 막아 409 `결제가 진행 중이에요…` | 없음. **`db/005`를 적용하지 않으면 막히지 않아요** |
| 검색 기록 저장 실패 | 대화 응답은 정상 | 로그 `[quote] 검색 기록 저장 실패: …`. 무시해도 돼요 |
| LLM 클라이언트를 만들지 못함 | `chat`이 503 | 로그 `[llm] 클라이언트를 만들지 못했어요: …`. `.env`의 `GEMINI_API_KEY`를 확인 |
| 토스 클라이언트를 만들지 못함 | 결제 관련 경로가 503 | 로그 `[toss] 결제 클라이언트를 만들지 못했어요: …`. `TOSS_SECRET_KEY`가 `test_`로 시작하는지 확인 |

## 10. 화면을 붙이는 법

### 가. `웹사이트/seller/index.html` 담당 (상품 등록)

이 파일은 이 작업에서 고치지 않았어요. 붙일 곳은 두 군데예요.

**1) 페이지에서 `KJ`를 불러와요** (1장의 `<script>` 세 줄), 그리고 상인 로그인을 확인해요.

```js
var me = await KJ.requireLogin();            // 로그인 전이면 /login/ 으로 보내요
if (me && me.role !== 'merchant') { /* 상인이 아니에요: 안내를 보여 줘요 */ }
```

**2) 등록 버튼**: 대표 사진을 먼저 올리고, 받은 `path`를 `thumbPath`로 보내요.

```js
async function register(product, file) {          // product: 위 "상품 등록" 표의 칸들
  if (file) {
    var ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
    var t = await KJ.api('/api/products/thumb-url', { ext: ext });      // { path, uploadUrl, token }
    var up = await KJ.sb.storage.from('thumbs').uploadToSignedUrl(t.path, t.token, file);
    if (up.error) throw up.error;
    product.thumbPath = t.path;
  }
  return KJ.api('/api/products', product);       // 등록된 상품이 돌아와요
}
```

- 오류는 `catch (e)`에서 `e.message`를 그대로 화면에 보여 주면 돼요. 400이면 틀린 칸 이름이 문구 끝에 있어요.
- 사진 올리기(`uploadToSignedUrl`)는 supabase-js의 함수예요. 이 저장소에서는 실제로 불러 본 적이 없어요.
- 수정, 재고, 숨기기: `KJ.api('/api/products/' + id, { inStock: false }, 'PATCH')`, `KJ.api('/api/products/' + id + '/hide', { hidden: true })`. 내 상품 목록은 `KJ.api('/api/products/mine')`.

**3) "견적·주문" 탭**은 새로 만들지 않고 `웹사이트/quote/merchant.html`·`merchant.js`가 쓰는 것을 그대로 써요.

| 하는 일 | 부르는 것 |
|---|---|
| 견적 목록 | `KJ.api('/api/quote/quotes')` |
| 견적 응답 | `KJ.api('/api/quote/quotes/' + id + '/merchant', 본문)` |
| 결제된 주문 줄 | `KJ.api('/api/shop/orders')` |
| 준비 완료 | `KJ.api('/api/shop/order-items/' + 줄번호 + '/ready', {})` |
| 품절로 취소 | `KJ.api('/api/shop/order-items/' + 줄번호 + '/soldout', {})` (취소 전에 `window.confirm`으로 환불된다고 알려 줘요) |
| 실시간 | `KJ.onChange('quote_requests', 'store_id=eq.' + me.storeId, reload)` 와 `KJ.onChange('order_items', 'store_id=eq.' + me.storeId, reloadOrders)` |

`me.storeId`는 `KJ.user()`가 돌려줘요. 가게 번호를 필터에 넣기 전에 글자·숫자·`-`·`_`만 있는지 확인해요(`merchant.js`는 `Q.filterSafe`로 거르고, 안 되면 주기적으로 다시 읽어요).

### 나. `웹사이트/js/main.js` 담당 (메인 화면)

이 파일도 이 작업에서 고치지 않았어요.

```js
// 상품 목록: 서버 함수가 아니라 Supabase를 직접 읽어요 (누구나, 로그인 전에도). 칸 이름은 DB 이름이에요.
var r = await KJ.sb.from('products').select('*').eq('status', 'visible').order('id');
if (r.error) throw r.error;
var products = r.data;          // price_per_ma, store_id, thumb_path, in_stock, sell_unit_ma, min_ma …

// 대표 사진 주소
var url = KJ.sb.storage.from('thumbs').getPublicUrl(p.thumb_path).data.publicUrl;

// 장바구니 담기 (로그인한 손님만). 수량은 판매 단위의 배수, 최소 수량 이상
await KJ.api('/api/shop/cart/' + encodeURIComponent(p.id), { qtyMa: p.min_ma }, 'PUT');
// 또는 링크로 보내도 돼요. 장바구니 화면이 로그인 확인 뒤 담아 줘요 (이미 담겨 있으면 수량은 그대로)
//   <a href="/cart/?add=P002">장바구니 담기</a>

// 찜 / 찜 풀기
await KJ.api('/api/shop/likes/' + encodeURIComponent(p.id), undefined, 'PUT');
await KJ.api('/api/shop/likes/' + encodeURIComponent(p.id), undefined, 'DELETE');
```

- 로그인·회원가입 링크는 `/login/`이에요. 돌아올 곳은 `/login/?next=/경로`로 줘요(같은 사이트의 `/`로 시작하는 경로만 받아요).
- 상인 계정으로 로그인하면 메인 화면의 장바구니·찜 경로는 403이에요. 상인은 `KJ.homeFor(role)`이 알려 주는 `/quote/merchant.html`로 가요.
- 로그인 전에 `KJ.api`를 부르면 로그인 화면으로 보내고 `로그인이 필요해요` 오류를 던져요. 상품 목록 읽기(`KJ.sb.from('products')`)는 로그인이 필요 없어요.
- `KJ.ready`가 `false`(설정 전)면 `KJ.sb`가 `null`이에요. 읽기 전에 `KJ.ready`를 확인하고, 아니면 기존 `data/products.json` 쪽으로 돌아가는 길을 남겨 둬요.
- 손님이 "견적 받기"로 가는 길은 `/quote/`(대화), 장바구니는 `/cart/`, 결제 결과는 `/pay/success.html`·`/pay/fail.html`(토스가 돌려보내는 곳)이에요.
