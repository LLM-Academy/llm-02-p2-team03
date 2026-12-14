-- 003: 주문·결제 표
--
-- 적용 방법: db/001, db/002를 적용한 뒤, Supabase 대시보드 > SQL Editor에 이 파일 내용을 붙여 넣고 Run 해요.
-- 같은 파일을 다시 돌려도 안전해요(여러 번 실행 가능).
-- 쓰기는 서버 함수(service_role 열쇠)만 해요. 브라우저에는 읽기만 열고, 쓰기 규칙은 만들지 않아요.

-- ───────── orders: 주문 ─────────
-- quote_request_id에는 외래 키를 걸지 않아요. 아래에서 quote_requests.order_id가 이 표를 가리키게 하는데,
-- 서로 가리키면 어느 쪽도 먼저 지울 수 없어서(시험 정리, 회원 삭제) 한쪽만 걸어요.
-- 총액은 줄 금액의 합이고 0보다 커야 해요(금액은 모두 원 단위 정수).

create table if not exists public.orders (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  source text not null check (source in ('quote', 'cart')),
  quote_request_id text,
  total_amount integer not null check (total_amount > 0),
  status text not null check (status in ('pending_payment', 'paid', 'cancelled')),
  created_at timestamptz not null default now()
);

-- 내 주문 목록(손님): 최근 것부터
create index if not exists orders_user_created_idx
  on public.orders (user_id, created_at desc, id desc);

-- ───────── order_items: 주문 줄 (원단 하나에 한 줄) ─────────
-- product_name, qty_ma, price_per_ma, amount는 주문 당시의 복사값이에요.
-- prep_status에는 설계(5.3)에 없는 pending(결제 전)을 더했어요. 결제 전 줄이 상인에게 보이지 않게 하려는 것이에요.
-- 줄 순서는 db/005_cart_orders.sql이 더한 line_no 칸에 저장해요. 서버는 line_no, id 순으로 읽어요.

create table if not exists public.order_items (
  id text primary key,
  order_id text not null references public.orders(id) on delete cascade,
  product_id text not null references public.products(id),
  store_id text not null references public.stores(id),
  product_name text not null,
  qty_ma numeric not null check (qty_ma > 0),
  price_per_ma integer not null check (price_per_ma >= 0),
  amount integer not null check (amount > 0),
  prep_status text not null check (prep_status in ('pending', 'preparing', 'ready', 'cancelled')),
  ready_in text
);

-- 주문 하나의 줄(주문을 읽을 때), 가게의 줄(상인 목록·실시간 필터)
create index if not exists order_items_order_idx on public.order_items (order_id);
create index if not exists order_items_store_order_idx on public.order_items (store_id, order_id);

-- ───────── payments: 결제 (주문 하나에 결제 하나) ─────────
-- order_id의 unique가 "같은 주문의 두 번째 결제"를 막아요. 서버(src/repo/supabase.ts)가 이 제약 이름으로 알아보므로
-- 이름을 바꾸지 마세요. payment_key도 unique라서 다른 주문에 같은 결제 열쇠가 들어가면 오류가 나요(그건 false가 아니라 오류예요).
-- 설계(5.3)와 다른 점: 결제 번호 칸(id)을 두지 않았어요(주문 번호가 곧 결제의 열쇠예요).
-- payments.order_id에는 on delete 동작을 일부러 주지 않아요(orders.user_id는 회원 삭제 때 따라 지워지는 cascade인데도).
-- 그래서 결제 기록이 있는 회원을 auth.users에서 지우면 orders 삭제가 막혀 회원 삭제가 실패해요. 의도한 동작이에요:
-- 결제 기록이 회원 삭제에 딸려 조용히 사라지지 않게 하려는 것이에요. 지우려면 사람이 payments를 먼저 정리해야 해요
-- (순서: payments → orders → 회원). 시험 정리(test/repo.db.ts)도 이 순서를 따라요.
-- refunded_amount는 환불한 누적 금액이고 0 이상 결제 금액 이하예요. raw는 토스 응답 원문이에요.

create table if not exists public.payments (
  order_id text not null references public.orders(id),
  payment_key text not null,
  amount integer not null check (amount > 0),
  refunded_amount integer not null default 0,
  status text not null check (status in ('done', 'partial_cancelled', 'cancelled')),
  method text not null,
  approved_at timestamptz not null,
  raw jsonb,
  constraint payments_order_id_key unique (order_id),
  constraint payments_payment_key_key unique (payment_key),
  constraint payments_refunded_range check (refunded_amount between 0 and amount)
);

-- ───────── quote_requests.order_id → orders(id) ─────────
-- 견적 앱(src/routes/quote.ts)은 주문을 먼저 넣고(insertOrder) 그 번호를 견적의 order_id에 넣어요(updateQuote).
-- 그래서 이 외래 키는 쓰는 순서를 깨지 않아요. 주문을 지우는 일은 앱에 없고(취소만 해요), 시험 정리도 견적을 먼저 지워요.
-- (같은 이유로 반대쪽, orders.quote_request_id에는 걸지 않아요.)

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'quote_requests_order_id_fkey' and conrelid = 'public.quote_requests'::regclass
  ) then
    alter table public.quote_requests
      add constraint quote_requests_order_id_fkey foreign key (order_id) references public.orders(id);
  end if;
end;
$$;

-- ───────── RLS ─────────

alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.payments enable row level security;

-- 새 Supabase 표는 anon·authenticated에 기본 권한이 붙어 있어요. 쓰기가 RLS에만 기대지 않게 먼저 모두 거두고, 읽기만 다시 줘요.
revoke all on public.orders, public.order_items, public.payments from anon, authenticated;

-- orders, payments: 주문한 손님만 읽어요. 상인은 읽지 못해요(상인에게는 서버가 줄만 보여 줘요).
drop policy if exists orders_read_own on public.orders;
create policy orders_read_own on public.orders
  for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists payments_read_own on public.payments;
create policy payments_read_own on public.payments
  for select to authenticated
  using (exists (
    select 1 from public.orders o
    where o.id = payments.order_id and o.user_id = (select auth.uid())
  ));

-- order_items: 주문한 손님, 또는 그 줄의 가게 상인(결제 전 pending 줄은 빼고).
--  · 손님의 구독(filter order_id=eq.<주문>): 위 orders 규칙으로 "내 주문의 줄"만 통과해요.
--  · 상인의 구독(filter store_id=eq.<내 가게>): store_id = my_store_id() 이고 pending이 아닌 줄만 통과해요.
--    결제되면 줄이 pending → preparing으로 바뀌는데, Realtime은 바뀐 뒤의 줄(new record)로 필터와 이 규칙을 평가하므로
--    상인은 그 UPDATE를 새 주문으로 받아요. 이전 값이 필요 없어서 replica identity는 기본값으로 둬요.
-- 손님은 store_id가 비어 my_store_id()가 null이라 두 번째 조건이 거짓이에요.
drop policy if exists order_items_read on public.order_items;
create policy order_items_read on public.order_items
  for select to authenticated
  using (
    (store_id = public.my_store_id() and prep_status <> 'pending')
    or exists (
      select 1 from public.orders o
      where o.id = order_items.order_id and o.user_id = (select auth.uid())
    )
  );

grant select on public.orders, public.order_items, public.payments to authenticated;
grant all on public.orders, public.order_items, public.payments to service_role;

-- ───────── 서버 함수 ─────────
-- 둘 다 service_role만 부를 수 있어요(security invoker라 호출한 쪽의 권한으로 돌고, 브라우저 열쇠는 부르지도 못해요).

-- 주의: db/005_cart_orders.sql이 insert_order를 line_no까지 넣도록 다시 만들어요.
--       005를 적용한 뒤에 이 파일(003)을 다시 돌렸다면, 반드시 005도 다시 돌려 주세요.
-- insert_order: 주문과 줄을 한 번에 넣어요. 한 함수는 한 거래라서 줄 넣기가 실패하면 주문도 들어가지 않아요.
-- p_order는 orders 칸 이름(소문자·밑줄)의 JSON 객체, p_items는 order_items 칸 이름의 JSON 배열이에요.
create or replace function public.insert_order(p_order jsonb, p_items jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  if jsonb_typeof(p_order) is distinct from 'object' then
    raise exception '주문은 JSON 객체여야 해요';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception '주문 줄이 하나 이상 있어야 해요';
  end if;
  if exists (
    select 1 from jsonb_populate_recordset(null::public.order_items, p_items) i
    where i.order_id is distinct from (p_order ->> 'id')
  ) then
    raise exception '줄의 order_id가 주문과 달라요';
  end if;
  insert into public.orders select * from jsonb_populate_record(null::public.orders, p_order);
  insert into public.order_items select * from jsonb_populate_recordset(null::public.order_items, p_items);
end;
$$;

-- add_refund: 환불 누적 금액을 한 문장으로 올리고 상태를 맞춰요. 결제 금액을 넘기는 환불이거나 결제가 없으면
-- 한 줄도 바뀌지 않으므로 오류를 내요. 읽고 나서 쓰는 틈이 없어서 동시에 불러도 한도를 넘지 않아요.
create or replace function public.add_refund(p_order_id text, p_amount integer)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  n integer;
begin
  if p_amount is null or p_amount <= 0 then
    raise exception '환불 금액은 양의 정수여야 해요';
  end if;
  update public.payments
  set refunded_amount = refunded_amount + p_amount,
      status = case when refunded_amount + p_amount >= amount then 'cancelled' else 'partial_cancelled' end
  where order_id = p_order_id and refunded_amount + p_amount <= amount;
  get diagnostics n = row_count;
  if n = 0 then
    raise exception '환불할 수 없어요(결제가 없거나 결제 금액보다 많아요): %', p_order_id;
  end if;
end;
$$;

revoke execute on function public.insert_order(jsonb, jsonb) from public, anon, authenticated;
revoke execute on function public.add_refund(text, integer) from public, anon, authenticated;
grant execute on function public.insert_order(jsonb, jsonb) to service_role;
grant execute on function public.add_refund(text, integer) to service_role;

-- ───────── 실시간 ─────────
-- order_items만 켜요(상인은 새 주문 줄을, 손님은 상태 변화를 받아요). 이미 넣어 둔 경우에는 건너뛰어요.

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'order_items'
  ) then
    alter publication supabase_realtime add table public.order_items;
  end if;
end;
$$;
