-- 004: 장바구니·찜 표
--
-- 적용 방법: db/001~003을 적용한 뒤, Supabase 대시보드 > SQL Editor에 이 파일 내용을 붙여 넣고 Run 해요.
-- 같은 파일을 다시 돌려도 안전해요(여러 번 실행 가능).
-- 쓰기는 서버 함수(service_role 열쇠)만 해요. 브라우저에는 본인 줄 읽기만 열고, 쓰기 규칙은 만들지 않아요. 실시간은 켜지 않아요.

-- ───────── cart_items: 장바구니 (손님·상품 하나에 한 줄) ─────────
-- qty_ma는 마 단위 수량이에요. 최소 수량과 판매 단위의 배수인지는 서버(src/shop/rules.ts)가 보고, 여기서는 범위만 막아요.
-- added_at은 처음 담은 시각이에요. 수량을 바꿔도 그대로여서, 장바구니는 담은 순서대로 보여요.
-- 회원이나 상품이 지워지면 줄도 같이 지워져요.

create table if not exists public.cart_items (
  user_id uuid not null references auth.users(id) on delete cascade,
  product_id text not null references public.products(id) on delete cascade,
  qty_ma numeric not null check (qty_ma > 0 and qty_ma <= 1000),
  added_at timestamptz not null default now(),
  primary key (user_id, product_id)
);

-- ───────── likes: 찜 ─────────

create table if not exists public.likes (
  user_id uuid not null references auth.users(id) on delete cascade,
  product_id text not null references public.products(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, product_id)
);

-- ───────── RLS ─────────

alter table public.cart_items enable row level security;
alter table public.likes enable row level security;

-- 새 Supabase 표는 anon·authenticated에 기본 권한이 붙어 있어요. 쓰기가 RLS에만 기대지 않게 먼저 모두 거두고, 읽기만 다시 줘요.
revoke all on public.cart_items, public.likes from anon, authenticated;

-- 본인 줄만 읽어요. 쓰기 규칙은 만들지 않아요.
drop policy if exists cart_items_read_own on public.cart_items;
create policy cart_items_read_own on public.cart_items
  for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists likes_read_own on public.likes;
create policy likes_read_own on public.likes
  for select to authenticated
  using (user_id = (select auth.uid()));

grant select on public.cart_items, public.likes to authenticated;
grant all on public.cart_items, public.likes to service_role;
