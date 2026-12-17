<p align="center"><img src="assets/logo.png" alt="큰장이음 로고" width="480"></p>

# 큰장이음

서문시장 원단을 온라인에서 찾고, 견적을 받고, 주문하는 웹사이트예요. LLM Academy 2기 프로젝트 2, 3팀이 만들어요.

**사이트:** https://axaa-three.vercel.app

> 시연용 서비스예요. 가게 5곳과 가격은 가상이고, 결제는 토스페이먼츠 테스트 모드라 실제 돈이 나가지 않아요.

## 할 수 있는 일

| 누가 | 기능 |
|---|---|
| 손님 | 원단 검색, AI와 대화하며 원단 추천·필요한 양·예상 금액 확인, 견적 요청, 장바구니·찜·주문·결제, 가게에 문의·견본 신청, 만든 작품 올리기 |
| 상인 | 영상이나 말로 상품 등록(AI가 상품 정보를 채움), 견적 응답, 주문 처리, 문의 답변, 광고 신청 |
| 관리자 | AI가 만든 배너 승인·거절·다시 만들기, 광고와 손님 작품 확인 |

### AI를 쓰는 곳

| 에이전트 | 하는 일 | 쓰는 모델 |
|---|---|---|
| 견적 도우미 | 손님의 말을 알아듣고 원단을 찾아요. 필요한 양과 금액은 AI가 아니라 코드가 계산해요 | Gemini |
| 상품 등록 | 영상 장면과 설명에서 상품 정보를 뽑고, 녹음을 글로 바꿔요 | Gemini, Deepgram |
| 배너 만들기 | 3일마다 행사·계절·트렌드에 맞춰 배너 글과 사진을 만들어요. 관리자가 승인해야 사이트에 올라가요 | Gemini, Cloudflare Workers AI |

## 구조

```
브라우저 ── Vercel ─┬─ 웹사이트/   정적 화면 (빌드 없는 HTML·CSS·JS)
                    └─ api/        서버 함수 ── Supabase (회원·상품·견적·주문)
                                             ├─ Upstash Redis (문의·알림·작품·방문자)
                                             └─ Gemini · Deepgram · 토스페이먼츠

GitHub Actions ── 자동 이미지 생성 에이전트/ ── 관리자 승인 ── Cloudflare Pages (배너)
```

| 폴더 | 내용 | 설명서 |
|---|---|---|
| `웹사이트/` | 손님·상인·관리자 화면 | [README](웹사이트/README.md) |
| `api/` | Vercel 서버 함수. `quote.mjs`, `products.mjs`, `shop.mjs`는 `backend/`에서 자동으로 만든 파일이라 직접 고치지 않아요 | |
| `backend/` | 견적·상품·주문 서버 코드, DB SQL, 테스트 | [README](backend/README.md) · [API 설명서](backend/API.md) |
| `상품 등록 에이전트/` | 상품 등록 설명서와 로컬 미리보기 서버 | [README](<상품 등록 에이전트/README.md>) |
| `자동 이미지 생성 에이전트/` | 배너를 만드는 코드와 규칙 | [상태판](<자동 이미지 생성 에이전트/상태판.md>) |
| `배너 관리자 화면/` | 관리자 화면의 복사본과 설명. 실제로 쓰는 코드는 `웹사이트/admin/`과 `api/`에 있어요 | [README](<배너 관리자 화면/README.md>) |
| `.github/workflows/` | 배너 만들기·올리기, 열쇠 확인 자동 실행 | |

기획과 조사 자료는 [`research`](https://github.com/LLM-Academy/llm-02-p2-team03/tree/research) 브랜치에 있어요.

## 내 컴퓨터에서 실행

Node.js 24 이상이 필요해요.

```
cd backend
npm install
npm run dev
```

http://localhost:4310 을 열면 화면과 API가 함께 떠요. 로그인·견적·주문까지 쓰려면 먼저 `backend/.env.example`을 `backend/.env`로 복사해 값을 채워요. DB 준비 순서는 [backend/README.md](backend/README.md)에 있어요.

| 화면 | 주소 |
|---|---|
| 첫 화면·견적 도우미 | `/` |
| 장바구니·찜·주문 내역 | `/cart/` |
| 상인 | `/seller/` |
| 관리자 | `/admin/` |

## 환경 변수

배포한 사이트의 값은 Vercel 프로젝트 설정에 넣어요.

| 이름 | 쓰는 곳 |
|---|---|
| `SUPABASE_URL`, `SUPABASE_SECRET_KEY` | 로그인 확인, DB |
| `GEMINI_API_KEY` | 견적 도우미, 상품 등록 |
| `DEEPGRAM_API_KEY` | 말로 상품 등록 |
| `TOSS_SECRET_KEY` | 결제 (`test_`로 시작하는 열쇠만 받아요) |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | 문의·알림·작품·방문자 저장 (Upstash Redis) |
| `BANNER_ADMIN_TOKEN` | 관리자 화면에서 배너 승인·다시 만들기 |
| `CRON_SECRET` | 배너 예약 실행 보호 (선택) |
| `BREVO_API_KEY`, `MAIL_FROM` | 알림 메일 (선택) |

배너 에이전트의 열쇠는 GitHub Secrets에 넣어요. 목록은 [banner-weekly.yml](.github/workflows/banner-weekly.yml) 위쪽에 있어요.

비밀 열쇠는 코드, 문서, 커밋에 적지 않아요. `웹사이트/js/kj-config.js`는 브라우저로 내려가는 파일이라 공개 열쇠만 넣어요.

## 고치고 올리기

1. `backend/src/`나 `backend/data/rules.json`을 고쳤다면 `backend/`에서 `npm run build:api`를 돌리고, 바뀐 `api/*.mjs`도 함께 커밋해요. Vercel은 빌드를 하지 않아서, 빠뜨리면 옛 코드가 배포돼요.
2. `backend/`에서 `npm test`와 `npm run typecheck`를 돌려요. 둘 다 열쇠 없이 돌고, `npm test`는 1번을 빠뜨린 것도 잡아 줘요.
3. `main`에 올리면 Vercel이 사이트를 배포해요.
