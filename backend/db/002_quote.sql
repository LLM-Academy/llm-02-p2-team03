-- 002: 대화·견적·검색 기록 표
--
-- 적용 방법: db/001을 적용한 뒤, Supabase 대시보드 > SQL Editor에 이 파일 내용을 붙여 넣고 Run 해요.
-- 같은 파일을 다시 돌려도 안전해요(여러 번 실행 가능).
-- 쓰기는 서버 함수(service_role 열쇠)만 해요. 브라우저에는 quote_requests 읽기만 열고, 쓰기 규칙은 만들지 않아요.

-- ───────── chat_sessions: 대화 세션 (한 줄에 통째로) ─────────
-- id·user_id·title·quote_request_id·updated_at은 목록을 JSON을 읽지 않고 거르고 정렬하려고 따로 둔 칸이에요.
-- 나머지(만들 것, 고른 원단, 제외 이유, 확인 전·후 입력값 등)는 state에, 대화 기록은 messages에 JSON으로 둬요.
-- quote_request_id에는 외래 키를 걸지 않아요. quote_requests.session_id가 이미 이 표를 가리켜서 서로 가리키면
-- 어느 쪽을 먼저 만들 수 없기 때문이에요. 값이 있으면 그 대화는 읽기만 돼요. 서버는 이 칸이 비었거나 같은 번호일 때만
-- 줄을 고쳐서(조건부 update), 낡은 사본이 번호를 지워 대화를 다시 여는 일을 막아요.

create table if not exists public.chat_sessions (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default '',
  state jsonb not null default '{}'::jsonb,
  messages jsonb not null default '[]'::jsonb,
  quote_request_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 대화 목록: 내 것만, 최근 것부터
create index if not exists chat_sessions_user_updated_idx
  on public.chat_sessions (user_id, updated_at desc, id desc);

-- ───────── quote_requests: 견적 요청 ─────────
-- customer_name, product_name, item_text, inputs, need_ma, buy_ma, price_per_ma, amount, below_min, direct는
-- 요청 당시의 복사값이에요. 상인이 나중에 단가를 바꿔도 이미 낸 견적은 바뀌지 않아요.
-- amount는 buy_ma(0.5마 단위) × 단가라서 정수가 아닐 수 있어 numeric이에요.
-- order_id에는 외래 키를 걸지 않아요(orders 표는 003에서 만들고, 그쪽이 이 표를 가리켜요).

create table if not exists public.quote_requests (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  store_id text not null references public.stores(id),
  product_id text not null references public.products(id),
  session_id uuid not null references public.chat_sessions(id) on delete cascade,
  customer_name text not null,
  product_name text not null,
  item_text text not null,
  inputs jsonb not null,
  need_ma numeric not null,
  buy_ma numeric not null,
  price_per_ma integer not null,
  amount numeric not null,
  below_min boolean not null,
  direct boolean not null,
  status text not null check (status in (
    'requested', 'countered', 'awaiting_payment', 'preparing', 'ready', 'rejected', 'cancelled'
  )),
  merchant_response jsonb,
  "final" jsonb,
  order_id text,
  requested_at timestamptz not null
);

-- 대화 하나에 견적 요청 하나. 동시에 두 번 요청해도 하나만 들어가요.
-- 서버(src/repo/supabase.ts)가 이 제약 이름으로 "같은 대화의 두 번째 견적"을 알아보므로 이름을 바꾸지 마세요.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'quote_requests_session_id_key' and conrelid = 'public.quote_requests'::regclass
  ) then
    alter table public.quote_requests add constraint quote_requests_session_id_key unique (session_id);
  end if;
end;
$$;

-- 내 견적 목록(손님)과 가게 견적 목록(상인): 최근 것부터
create index if not exists quote_requests_user_requested_idx
  on public.quote_requests (user_id, requested_at desc, id desc);
create index if not exists quote_requests_store_requested_idx
  on public.quote_requests (store_id, requested_at desc, id desc);

-- 실시간: replica identity는 기본값(primary key)으로 둬요.
-- Realtime은 새 줄(new record)로 필터(id, store_id)와 RLS를 평가해요. 이 표는 줄을 지우지 않고 상태만 바꾸므로
-- 이전 값(old record)이 필요한 일이 없어요. DELETE 이벤트의 필터는 어차피 primary key만 쓸 수 있어요.
-- full로 바꾸면 줄마다 쓰는 WAL이 늘어나기만 해서 설정하지 않아요.

-- ───────── search_logs: 검색 기록 ─────────
-- 조건 단어와 종류만 남겨요. 손님이 친 문장 원문과 회원 번호 칸은 일부러 없어요.

create table if not exists public.search_logs (
  id bigint generated always as identity primary key,
  word text not null,
  kind text not null check (kind in ('material', 'use')),
  searched_at timestamptz not null default now()
);

-- ───────── RLS ─────────

alter table public.chat_sessions enable row level security;
alter table public.quote_requests enable row level security;
alter table public.search_logs enable row level security;

-- 새 Supabase 표는 anon·authenticated에 기본 권한이 붙어 있어요. 쓰기가 RLS에만 기대지 않게 먼저 모두 거두고, 읽기만 다시 줘요.
revoke all on public.chat_sessions, public.quote_requests, public.search_logs from anon, authenticated;
revoke all on sequence public.search_logs_id_seq from anon, authenticated;

-- chat_sessions, search_logs: 규칙을 만들지 않아요. 브라우저 열쇠로는 한 줄도 안 보이고, 서버(service_role)만 읽고 써요.

-- quote_requests: 요청한 손님과 그 가게 상인만 읽어요. 손님은 store_id가 비어 my_store_id()가 null이라 두 번째 조건이 거짓이에요.
drop policy if exists quote_requests_read_own on public.quote_requests;
create policy quote_requests_read_own on public.quote_requests
  for select to authenticated
  using (user_id = (select auth.uid()) or store_id = public.my_store_id());

grant select on public.quote_requests to authenticated;
grant all on public.chat_sessions, public.quote_requests, public.search_logs to service_role;
grant usage, select on sequence public.search_logs_id_seq to service_role;

-- ───────── 실시간 ─────────
-- 읽기 규칙이 그대로 "누구에게 보낼지"가 돼요. 이미 넣어 둔 경우에는 건너뛰어요.

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'quote_requests'
  ) then
    alter publication supabase_realtime add table public.quote_requests;
  end if;
end;
$$;
