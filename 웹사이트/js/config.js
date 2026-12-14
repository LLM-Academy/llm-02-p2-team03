/*
 * 웹사이트 설정 — 배너 에이전트(GitHub main 브랜치의 '자동 이미지 생성 에이전트') 연결
 *
 * 배너 에이전트는 GitHub Actions 에서 돌고, 만든 배너를 Cloudflare Pages(keunjang-banner.pages.dev)에 올린다.
 * 웹사이트는 그 주소를 읽기만 하므로, 에이전트를 고쳐서 새 배너가 올라가면 웹사이트도 저절로 바뀐다.
 *
 * bannerSources: 배너 묶음 주소. 앞에서부터 차례로 시도해서 처음 되는 곳을 쓴다. 끝에 / 를 붙인다.
 *   1) 올려 둔 배너 (GitHub Actions → Cloudflare Pages)
 *   2) 'banner/' — 내 컴퓨터 미리보기(node 웹사이트/serve.mjs)에서 '자동 이미지 생성 에이전트/site' 폴더. 인터넷이 안 될 때 대신.
 * fabricsUrls: 관련 원단 목록(지금은 시연용 가상 원단 F-0001 같은 번호). 앞에서부터 시도. {base} 는 위에서 고른 배너 주소.
 *   1) 올린 배너 묶음의 fabrics.json (사람이 승인한 묶음에 같이 들어 있음)
 *   2) 묶음에 아직 없을 때만 GitHub main 의 원본 (12/14 회차를 승인해 올리면 1)이 생겨 더는 안 쓰인다)  3) 내 컴퓨터 미리보기
 * bannerRefreshMs: 페이지를 열어 둔 동안 새 배너가 올라왔는지 몇 ms 마다 확인할지 (0 이면 확인 안 함)
 *
 * 주소 끝에 ?banner=off 를 붙이면 배너 에이전트를 읽지 않고 기본 슬라이드만 보여 준다(비교할 때).
 */
window.KEUNJANG_CONFIG = {
  bannerSources: [
    'https://keunjang-banner.pages.dev/',
    'banner/',
  ],
  fabricsUrls: [
    '{base}fabrics.json',
    // 마지막 대안: 올린 배너 묶음에 fabrics.json 이 아직 없을 때(12/14 회차를 승인해 올리기 전까지)만 쓰인다
    'https://raw.githubusercontent.com/LLM-Academy/llm-02-p2-team03/main/%EC%9E%90%EB%8F%99%20%EC%9D%B4%EB%AF%B8%EC%A7%80%20%EC%83%9D%EC%84%B1%20%EC%97%90%EC%9D%B4%EC%A0%84%ED%8A%B8/data/fabrics.json',
    'banner/fabrics.json',
  ],
  // 배너 모양: 'editorial' = 사진 중심의 깔끔한 배너(2026-12-12 기본), 'collage' = 예전 잡지형 콜라주(banner-designs.js)
  bannerStyle: 'editorial',
  // 배너 배치: true(기본) = 한 회차 7장이 모두 다른 배치(회차마다 바뀜, 2026-12-13 밤). false = 예전처럼 한 가지 모양
  bannerLooks: true,
  // 칸마다 다른 모양: true(기본) = ①포스터 ②반반 판 ③패턴 종이 ④둥근 창 ⑤잡지 표지 ⑥순위표 ⑦입고 꼬리표 (2026-12-14). false = 위의 배치
  bannerShapes: true,
  bannerTimeoutMs: 5000,
  bannerIntervalMs: 3000,
  bannerRefreshMs: 5 * 60 * 1000,
};

// 시험용: 주소 끝에 ?banner=local 을 붙이면 올린 배너 대신 내 컴퓨터 미리보기 서버의 배너 묶음(banner/)만 읽는다.
//   (에이전트를 내 컴퓨터에서 돌려 본 결과를 올리기 전에 웹사이트에서 미리 볼 때)
if (new URLSearchParams(location.search).get('banner') === 'local') {
  window.KEUNJANG_CONFIG.bannerSources = ['banner/'];
  window.KEUNJANG_CONFIG.fabricsUrls = ['{base}fabrics.json'];
}
// 시험용: ?banner=preview 를 붙이면 승인 전 미리보기 주소(preview.keunjang-banner.pages.dev)의 새 배너로 본다 (2026-12-14)
if (new URLSearchParams(location.search).get('banner') === 'preview') {
  window.KEUNJANG_CONFIG.bannerSources = ['https://preview.keunjang-banner.pages.dev/'];
}
// 관리자 페이지 비교용: ?banner=previous 는 바뀌기 전 배너 (새 배너를 올릴 때 previous/ 로 같이 올림, 2026-12-14)
if (new URLSearchParams(location.search).get('banner') === 'previous') {
  window.KEUNJANG_CONFIG.bannerSources = ['https://keunjang-banner.pages.dev/previous/'];
  window.KEUNJANG_CONFIG.fabricsUrls = ['{base}fabrics.json', 'https://keunjang-banner.pages.dev/fabrics.json'];
}
// 관리자 페이지 비교용: ?slot=season 처럼 붙이면 그 칸 배너 하나만, 넘기지 않고, 배너만 보여 준다 (2026-12-14 사용자 요청: 사진 말고 실제 웹사이트 화면으로 비교)
//   방문자 수에도 세지 않는다. ?banner=preview 와 같이 쓰면 승인 전 새 배너.
{
  const slot = new URLSearchParams(location.search).get('slot');
  if (slot && /^[a-z]+$/.test(slot)) {
    window.KEUNJANG_CONFIG.frameSlot = slot;
    document.documentElement.classList.add('is-frame');
  }
}
