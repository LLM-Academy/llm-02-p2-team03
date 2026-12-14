/*
 * 브라우저 설정 — 큰장이음 로그인·실시간·결제에 쓰는 공개 값
 *
 * 아래 세 값을 채워요. 비어 있으면 화면에 "설정이 필요해요" 안내가 떠요.
 *   supabaseUrl    Supabase 프로젝트 주소 (예: https://abcd1234.supabase.co)
 *   supabaseKey    Supabase의 publishable(공개) 열쇠. secret(비밀) 열쇠는 절대 넣지 않아요.
 *   tossClientKey  토스페이먼츠 테스트 클라이언트 열쇠 (test_ck_ 로 시작)
 *
 * publishable 열쇠와 클라이언트 열쇠는 브라우저에 공개돼도 안전하게 만들어진 값이에요.
 * (쓰기 권한은 서버 함수만 갖고, 브라우저는 RLS 규칙 안에서 읽기만 해요.)
 */
window.KJ_CONFIG = {
  supabaseUrl: 'https://thnmoblpsndkdbekniiz.supabase.co',
  supabaseKey: 'sb_publishable_D5x50xYc-GVJaQ3omt1O_w_-C4elIDe',
  tossClientKey: 'test_ck_c19EHA3sEeAn0UXAjmMri5Eerv4XVLbhKL',
};
