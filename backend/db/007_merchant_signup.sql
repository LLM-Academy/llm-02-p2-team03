-- 큰장이음 ⑦ 상인 가입: 가입할 때 '상인'을 고르고 가게 이름을 적으면 새 가게와 상인 프로필을 함께 만든다.
-- Supabase SQL 편집기에 통째로 붙여 실행한다. 여러 번 실행해도 결과가 같다.
--
-- 가입 화면이 보내는 값(raw_user_meta_data): name, role('merchant'일 때만 상인), store_name.
-- 이 값은 가입하는 사람이 정하는 값이라 믿지 않는다:
--   · role 은 'merchant' 인지만 본다. 그 밖의 값(관리자 포함)은 모두 customer 가 된다.
--   · 상인은 언제나 '새 가게'의 상인이 된다. 이미 있는 가게에는 붙을 수 없다(남의 견적을 볼 수 없다).
--   · 가게 이름이 비어 있으면 customer 로 가입한다.

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := coalesce(nullif(trim(new.raw_user_meta_data->>'name'), ''), split_part(new.email, '@', 1));
  v_store_name text := left(nullif(trim(new.raw_user_meta_data->>'store_name'), ''), 40);
  v_store_id text;
begin
  if new.raw_user_meta_data->>'role' = 'merchant' and v_store_name is not null then
    v_store_id := 'U' || upper(substr(md5(new.id::text || clock_timestamp()::text), 1, 8));
    insert into public.stores (id, name, is_demo) values (v_store_id, v_store_name, false);
    insert into public.profiles (id, role, store_id, name)
    values (new.id, 'merchant', v_store_id, v_name)
    on conflict (id) do nothing;
  else
    insert into public.profiles (id, role, name)
    values (new.id, 'customer', v_name)
    on conflict (id) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
