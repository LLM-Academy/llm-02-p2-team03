-- 008: 상품 영상 (상인이 등록할 때 찍은 영상을 줄여서 저장)
--
-- 적용 방법: db/001~007을 적용한 뒤, Supabase 대시보드 > SQL Editor에 이 파일 내용을 붙여 넣고 Run 해요.
-- 같은 파일을 다시 돌려도 안전해요(여러 번 실행 가능).
--
-- 영상은 브라우저가 올리기 전에 줄여요(앞 30초, 세로 480 이하, 약 0.9Mbps → 한 편에 3~4MB).
-- 통에도 크기와 종류 제한을 걸어, 줄이지 않은 원본이 올라오지 못하게 해요.
-- 올리기는 서버가 내준 서명 주소로만 해요(상인 본인 가게 폴더). 읽기는 누구나(공개 통).

alter table public.products add column if not exists video_path text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('videos', 'videos', true, 10485760, array['video/mp4', 'video/webm'])
on conflict (id) do update
  set public = true, file_size_limit = 10485760, allowed_mime_types = array['video/mp4', 'video/webm'];
