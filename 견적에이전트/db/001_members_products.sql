-- 001: 회원·가게·상품 표
--
-- 적용 방법: Supabase 대시보드 > SQL Editor에 이 파일 내용을 붙여 넣고 Run 해요.
-- db/ 폴더의 파일은 번호 순서(001 → 004)대로 한 번씩 적용해요. 같은 파일을 다시 돌려도 안전해요(여러 번 실행 가능).
-- 쓰기는 서버 함수(service_role 열쇠)만 해요. 브라우저에는 읽기 권한만 주고, 쓰기 규칙은 만들지 않아요.

-- ───────── 표 ─────────

create table if not exists public.stores (
  id text primary key,
  name text not null,
  intro text not null default '',
  main_materials text[] not null default '{}',
  is_demo boolean not null default false
);

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'customer' check (role in ('customer', 'merchant')),
  store_id text references public.stores(id),
  name text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.products (
  id text primary key,
  store_id text not null references public.stores(id),
  name text not null,
  width_cm numeric not null,
  sell_unit_ma numeric not null,
  min_ma numeric not null,
  price_per_ma integer not null,
  material text not null,
  thickness text not null check (thickness in ('얇음', '보통', '두꺼움')),
  color text not null,
  uses text[] not null default '{}',
  pattern text,
  touch text,
  sheer text,
  stretch text,
  blend text,
  fireproof boolean,
  wash text,
  yarn text,
  intro text,
  tags text[],
  sources jsonb,
  in_stock boolean not null default true,
  status text not null default 'visible' check (status in ('visible', 'hidden')),
  thumb_path text,
  is_demo boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists products_store_id_idx on public.products (store_id);

-- ───────── 가입하면 profiles 줄을 만든다 (항상 customer) ─────────

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, role, name)
  values (
    new.id,
    'customer',
    coalesce(nullif(new.raw_user_meta_data->>'name', ''), split_part(new.email, '@', 1))
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 지금 로그인한 회원의 가게 번호 (RLS 규칙 안에서 profiles를 다시 읽다가 꼬이지 않게 security definer)
create or replace function public.my_store_id()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select store_id from public.profiles where id = auth.uid()
$$;

-- ───────── RLS: 읽기만 열고, 쓰기 규칙은 만들지 않는다 ─────────

alter table public.stores enable row level security;
alter table public.profiles enable row level security;
alter table public.products enable row level security;

-- 새 Supabase 표는 anon·authenticated에 기본 권한이 붙어 있어요. 쓰기가 RLS에만 기대지 않게 먼저 모두 거두고, 읽기만 다시 줘요.
revoke all on public.stores, public.profiles, public.products from anon, authenticated;

drop policy if exists stores_read_all on public.stores;
create policy stores_read_all on public.stores
  for select to anon, authenticated using (true);

drop policy if exists products_read_visible on public.products;
create policy products_read_visible on public.products
  for select to anon, authenticated
  using (status = 'visible' or store_id = public.my_store_id());

drop policy if exists profiles_read_own on public.profiles;
create policy profiles_read_own on public.profiles
  for select to authenticated using (id = auth.uid());

-- 새 Supabase 프로젝트는 표 권한을 직접 줘야 해요
grant select on public.stores to anon, authenticated;
grant select on public.products to anon, authenticated;
grant select on public.profiles to anon, authenticated;
grant all on public.stores, public.profiles, public.products to service_role;
grant execute on function public.my_store_id() to anon, authenticated, service_role;

-- ───────── 저장소 버킷: 상품 사진 (공개 읽기) ─────────

insert into storage.buckets (id, name, public)
values ('thumbs', 'thumbs', true)
on conflict (id) do update set public = true;
