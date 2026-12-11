# 상품 등록 에이전트 · 큰장이음

상인이 원단을 15초 안팎 영상으로 찍어 올리고 설명을 적으면, 영상에서 장면 4장을 뽑아 Gemini가 상품 정보 칸을 채우고, 상인이 확인해서 등록하는 화면이에요. 글을 치기 어려운 상인을 위해 **말로 등록**도 돼요: 🎙 버튼으로 말하면 Deepgram이 글로 바꾸고, 영상 없이 "말로만 등록하기"로도 칸이 채워져요. 기획: research 브랜치 `기획/상품등록_에이전트_기획.md`, 입력 기준: `기획/상품등록_입력기준.md`.

## 파일

| 파일 | 하는 일 |
| --- | --- |
| `웹사이트/seller/index.html` | 상인 화면 (상품 등록 · 내 상품 · 견적·주문 · 가게 정보). 배포 주소 `/seller/` |
| `api/analyze.mjs` | 버셀 서버 함수 `/api/analyze`. 장면 4장 + 설명 → Gemini → 상품 정보 JSON. 지시문은 서버에서 만들어요 |
| `api/transcribe.mjs` | 버셀 서버 함수 `/api/transcribe`. 녹음 → Deepgram 음성 인식(Nova-3, 한국어, 원단 용어 힌트) → 글. Deepgram 공식 speech-to-text 스킬(github.com/deepgram/skills) 방식대로 만들었어요 |
| `상품 등록 에이전트/dev-server.mjs` | 로컬 미리보기 (웹사이트 폴더 전체 + `/api/analyze` + `/api/transcribe`) |
| `상품 등록 에이전트/.env.example` | 키 양식. `.env.local`로 복사해서 키를 넣어요 (커밋 안 됨) |

## 실행

```
node "상품 등록 에이전트/dev-server.mjs"
```

http://localhost:4191/seller/ 를 열어요. Gemini 키가 없으면 예시 결과로 동작하고, Deepgram 키가 없으면 🎙 버튼이 숨어요 (직접 적기만 돼요).

## 버셀

- 기존 배포 설정(`vercel.json`, 출력 폴더 `웹사이트`)을 그대로 써요. 상인 화면은 `/seller/`, 서버 함수는 `/api/analyze`로 함께 올라가요.
- AI 분석을 켜려면 버셀 프로젝트 **Settings → Environment Variables**에 `GEMINI_API_KEY`를 넣고 다시 배포해요. 모델은 `GEMINI_MODEL`(기본 `gemini-3.6-flash`, 실패하면 `gemini-3.5-flash-lite`).
- 말로 등록을 켜려면 `DEEPGRAM_API_KEY`도 넣어요 (console.deepgram.com → API Keys). `/api/transcribe`를 열면 `hasKey`로 확인할 수 있어요.
- 키가 없으면 화면 위에 "Gemini 키가 없어서 예시 결과로 보여 줘요"가 나와요. `/api/analyze`를 열면 `hasKey`로 확인할 수 있어요.

## 칸 이름

상품 칸 이름은 `시연데이터/products.json` 기준이에요: `name`, `widthCm`, `sellUnitMa`, `minMa`, `pricePerMa`, `material`, `thickness`, `uses`, `color`, `pattern`, `touch`, `sheer`, `stretch`, `blend`. 추가로 `fireproof`, `inStock`, `wash`, `yarn`, `intro`, `tags`, `sources`(칸마다 말/영상/추정/직접 확인).

## 아직 없는 것

- 저장: 영상·상품·가게 정보 저장소가 없어서 새로고침하면 사라져요.
- 로그인, 손님 화면 연결, 견적·주문 실제 데이터 (지금은 시연용 예시).
- 말로 등록 1번 = Deepgram 1번(녹음 1분까지) + 분석할 때 Gemini 1번.
- 분석 1번 = Gemini 호출 1번. 무료 키는 모델당 하루 20회예요. 링크만 있으면 누구나 누를 수 있어요.
