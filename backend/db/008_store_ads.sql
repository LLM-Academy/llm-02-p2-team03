-- 008: 광고 가게 (2026-12-15 사용자 결정: 관리자 화면에서 광고 가게를 넣으면 첫 화면 배너·작품 게시판·상인 알림에 바로)
-- 읽기·쓰기는 서버(api/ads.mjs, service_role 비밀 열쇠)만. 브라우저는 /api/ads 로만 본다.
-- 규칙(자리 6개, 3일마다 배너 돌기, 끝나면 빠지기, 7일 전 상인 알림)은 api/_ads.mjs.
-- 적용: Supabase SQL Editor 에서 이 파일을 한 번 실행 (여러 번 실행해도 됨).

create table if not exists public.store_ads (
  id bigint generated always as identity primary key,
  store_id text not null references public.stores(id) on delete cascade,
  seat smallint not null check (seat between 1 and 6),          -- 광고 자리 (배너 ①②③④⑤⑦, 회차마다 돌아감)
  starts_on date not null,                                      -- 한국 날짜, 그날 포함
  ends_on date not null,
  note text not null default '' check (char_length(note) <= 200),
  ended_at timestamptz,                                         -- [광고 끝내기]를 누른 때 (누르면 바로 내려감)
  extend_asked_at timestamptz,                                  -- 상인이 [연장 문의하기]를 누른 때
  notice_dismissed_at timestamptz,                              -- 상인이 [이번엔 괜찮아요]를 누른 때
  created_at timestamptz not null default now(),
  check (ends_on >= starts_on)
);
create index if not exists store_ads_store_idx on public.store_ads (store_id);
create index if not exists store_ads_dates_idx on public.store_ads (starts_on, ends_on);

alter table public.store_ads enable row level security;
revoke all on public.store_ads from anon, authenticated;
revoke all on sequence public.store_ads_id_seq from anon, authenticated;
grant all on public.store_ads to service_role;
grant usage, select on sequence public.store_ads_id_seq to service_role;
