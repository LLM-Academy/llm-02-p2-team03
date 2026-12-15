-- 010: 광고 신청과 결제 (2026-12-15 사용자 결정: 상인이 가게 이름·전화번호를 적고 결제하면 관리자 화면 '광고 가게' 칸에 접수)
-- 읽기·쓰기는 서버(api/ads.mjs, service_role 비밀 열쇠)만. 전화번호가 들어 있어서 브라우저에는 열지 않는다.
-- 적용: Supabase SQL Editor 에서 이 파일을 한 번 실행 (여러 번 실행해도 되고, 결제 칸이 없던 앞 판을 실행했어도 그대로 실행하면 된다).

create table if not exists public.store_ad_requests (
  id bigint generated always as identity primary key,
  store_id text not null references public.stores(id) on delete cascade,
  store_name text not null check (char_length(store_name) between 1 and 60), -- 사장님이 적은 가게 이름
  phone text not null check (char_length(phone) between 9 and 20),
  created_at timestamptz not null default now(),
  done_at timestamptz                                            -- 관리자가 [처리 완료]를 누르거나 그 가게 광고를 넣은 때
);
alter table public.store_ad_requests add column if not exists order_id text;     -- 토스 주문 번호 (ad-…)
alter table public.store_ad_requests add column if not exists amount integer;    -- 서버가 정한 결제 금액(원, 부가세 포함)
alter table public.store_ad_requests add column if not exists paid_at timestamptz; -- 비어 있으면 아직 결제 전 → 관리자 화면에 안 나온다
alter table public.store_ad_requests add column if not exists payment_key text;  -- 토스 결제 번호 (환불할 때 찾는 값)

-- 기다리는 신청은 가게마다 하나만 (두 번 눌러도 한 건)
create unique index if not exists store_ad_requests_open_idx on public.store_ad_requests (store_id) where done_at is null;

alter table public.store_ad_requests enable row level security;
revoke all on public.store_ad_requests from anon, authenticated;
revoke all on sequence public.store_ad_requests_id_seq from anon, authenticated;
grant all on public.store_ad_requests to service_role;
grant usage, select on sequence public.store_ad_requests_id_seq to service_role;
notify pgrst, 'reload schema'; -- 새 표·칸을 서버가 바로 알아보게
