-- 005: 장바구니 주문 — 주문 줄 순서(line_no)와 "손님마다 결제 대기 장바구니 주문 하나"
--
-- 적용 방법: db/001~004를 적용한 뒤, Supabase 대시보드 > SQL Editor에 이 파일 내용을 붙여 넣고 Run 해요.
-- 같은 파일을 다시 돌려도 안전해요(여러 번 실행 가능).
--
-- 장바구니 주문은 줄이 여러 개예요. 줄 번호(id)는 무작위라 id 순으로 읽으면 장바구니 순서와 달라져요.
-- 그래서 줄마다 주문 안의 자리(0부터)를 line_no에 저장하고, 서버(src/repo/supabase.ts)는 line_no, id 순으로 읽어요.
-- 이미 있는 줄(견적 주문은 줄이 하나예요)은 기본값 0이 들어가고, 같은 주문 안에서는 id 순이 돼요.

alter table public.order_items add column if not exists line_no integer not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'order_items_line_no_check' and conrelid = 'public.order_items'::regclass
  ) then
    alter table public.order_items add constraint order_items_line_no_check check (line_no >= 0);
  end if;
end;
$$;

-- insert_order를 다시 만들어요. 넣을 칸을 이름으로 적어서 표의 칸 순서에 기대지 않고,
-- p_items에 line_no가 없으면(옛 서버) null이 아니라 0을 넣어요(jsonb_populate_recordset은 없는 칸을 null로 채워요).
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
  insert into public.orders (id, user_id, source, quote_request_id, total_amount, status, created_at)
  select id, user_id, source, quote_request_id, total_amount, status, created_at
  from jsonb_populate_record(null::public.orders, p_order);
  insert into public.order_items (id, order_id, product_id, store_id, product_name, qty_ma, price_per_ma, amount, prep_status, ready_in, line_no)
  select id, order_id, product_id, store_id, product_name, qty_ma, price_per_ma, amount, prep_status, ready_in, coalesce(line_no, 0)
  from jsonb_populate_recordset(null::public.order_items, p_items);
end;
$$;

-- create or replace는 권한을 그대로 두지만, 이 파일만 돌려도 맞도록 다시 적어요.
revoke execute on function public.insert_order(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.insert_order(jsonb, jsonb) to service_role;

-- 손님마다 결제 대기(pending_payment) 장바구니 주문은 하나만 둘 수 있어요.
-- 두 탭에서 동시에 "결제하기"를 눌러도 결제할 수 있는 장바구니 주문이 둘 생기지 않게 저장소에서 막아요.
-- 서버(src/repo/supabase.ts)는 이 이름(orders_one_pending_cart)의 23505를 "결제가 진행 중이에요"(409)로 바꿔요.
-- 앞 주문을 취소(cancelled)한 뒤 새 주문을 넣는 흐름은 앞 주문이 이 조건에서 빠진 뒤라 걸리지 않아요.
-- 이미 같은 손님의 결제 대기 장바구니 주문이 둘 이상 있으면 인덱스를 만들지 못해요: 오래된 것을 cancelled로 바꾼 뒤 다시 돌려요.
create unique index if not exists orders_one_pending_cart
  on public.orders (user_id)
  where source = 'cart' and status = 'pending_payment';
