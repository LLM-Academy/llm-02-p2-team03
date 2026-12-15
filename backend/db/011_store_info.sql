-- 011: 가게 정보(위치·영업시간·휴무일·연락처·주력 품목·판매 방식)를 stores 표에 저장해요.
-- db/001~010을 적용한 뒤 Supabase SQL Editor에서 한 번 실행해요. 여러 번 실행해도 같아요.
--
-- 가게 이름과 한 줄 소개는 이미 있는 name, intro 칸을 그대로 써요.
-- 나머지는 info 칸(jsonb)에 한 덩어리로 넣어요:
--   { "zone": "2지구", "floor": "1", "ho": "23", "open": "09:00", "close": "18:00",
--     "days": ["일"], "closedEtc": "명절 당일", "tel": "053-000-0000",
--     "items": ["커튼"], "ways": ["택배 발송"] }
-- 쓰기는 서버 함수(PUT /api/products/store)만 해요. 브라우저 역할의 권한은 001 그대로(읽기만)예요.
-- 손님에게 보이는 가게 카드에 쓰는 정보라서 누구나 읽을 수 있어요.

alter table public.stores add column if not exists info jsonb not null default '{}'::jsonb;
