-- 010: 광고 신청서 (2026-12-15 사용자 결정: 상인이 가게 이름·전화번호를 적어 보내면 관리자 화면 '광고 가게' 칸에 접수)
-- 읽기·쓰기는 서버(api/ads.mjs, service_role 비밀 열쇠)만. 전화번호가 들어 있어서 브라우저에는 열지 않는다.
-- 적용: Supabase SQL Editor 에서 이 파일을 한 번 실행 (여러 번 실행해도 됨).

create table if not exists public.store_ad_requests (
  id bigint generated always as identity primary key,
  store_id text not null references public.stores(id) on delete cascade,
  store_name text not null check (char_length(store_name) between 1 and 60), -- 사장님이 적은 가게 이름
  phone text not null check (char_length(phone) between 9 and 20),
  created_at timestamptz not null default now(),
  done_at timestamptz                                            -- 관리자가 [처리 완료]를 누르거나 그 가게 광고를 넣은 때
);
-- 기다리는 신청서는 가게마다 하나만 (두 번 눌러도 한 건)
create unique index if not exists store_ad_requests_open_idx on public.store_ad_requests (store_id) where done_at is null;

alter table public.store_ad_requests enable row level security;
revoke all on public.store_ad_requests from anon, authenticated;
revoke all on sequence public.store_ad_requests_id_seq from anon, authenticated;
grant all on public.store_ad_requests to service_role;
grant usage, select on sequence public.store_ad_requests_id_seq to service_role;
