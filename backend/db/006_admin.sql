-- 006: 관리자 역할
-- profiles.role 에 'admin' 을 허용해요. 관리자는 관리자 화면(/admin/)만 쓰고, 손님·상인용 API는 서버가 막아요.
-- 관리자 계정은 가입으로 만들 수 없어요(가입하면 늘 customer). npm run db:seed 가 하나 만들어요.
-- 두 번 돌려도 같은 결과예요.

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('customer', 'merchant', 'admin'));
