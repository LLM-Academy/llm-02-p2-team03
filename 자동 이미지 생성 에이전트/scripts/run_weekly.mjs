// 6단계: 한 주 배너를 한 번에 만든다.
//   1) 공휴일 확인(없으면 받기) → 2) 배너 글·더보기 원단(plan) → 3) 사진(images: Cloudflare 먼저, 안 되면 Pixabay) → 3-1) 웹사이트 디자인 사진 세트(design_photos) → 3-2) 사진 검수(review) → 4) 미리보기(render)
//   모든 단계가 성공했을 때만 out/current.json 을 이번 주로 바꾼다. 중간에 실패하면 지난주 배너가 그대로 걸려 있다.
// 실행: '자동 이미지 생성 에이전트' 폴더에서 `npm run weekly` (오늘이 든 3일 회차) 또는 `npm run weekly -- 2026-12-21`
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { ROOT, periodStart, todayKst } from './lib.mjs';
import { pullSite, buildSite } from './site.mjs';

/** 실제로 단계 하나를 실행한다: node scripts/<file> ...args. 성공이면 true */
function runNode(file, args) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', file), ...args], { cwd: ROOT, stdio: 'inherit' });
  return r.status === 0;
}

/**
 * steps 를 순서대로 부르고, 모두 성공하면 current.json 을 바꾼다.
 * run(file, args) -> boolean 은 시험할 때 바꿔 끼울 수 있다.
 */
// searchWord 를 주지 않으면 plan.mjs 가 고른다(다른 칸과 겹침·검색 자료가 오래됨까지 보고). 고른 단어는 plan.json 에 남는다
export function runWeekly({ week, searchWord, run = runNode, outDir = path.join(ROOT, 'out'), log = console.log, now = () => new Date() }) {
  const year = Number(week.slice(0, 4));
  const holidayFiles = [year, year + 1].filter((y) => !fs.existsSync(path.join(ROOT, 'rules', `holidays_${y}.json`)));
  const steps = [
    ...(holidayFiles.length ? [['공휴일 받기', 'holidays.mjs', holidayFiles.map(String)]] : []),
    ['배너 글과 더보기 원단', 'plan.mjs', searchWord ? [week, searchWord] : [week]],
    ['배너 사진', 'image.mjs', [week]],
    ['웹사이트 디자인 사진', 'design_photos.mjs', [week]], // 실패해도 멈추지 않음(웹사이트 기본 사진)
    ['사진 검수', 'review.mjs', [week]], // AI 가 사진을 보고 확인. 떨어지면 다시 그리기 → 그래도 안 되면 글만
    ['미리보기 만들기', 'render.mjs', [week]],
  ];
  log(`${week} 주 배너 만들기 시작${searchWord ? ` · ⑥칸 단어: ${searchWord}` : ''}`);
  for (const [i, [name, file, args]] of steps.entries()) {
    log(`\n[${i + 1}/${steps.length}] ${name}`);
    if (!run(file, args)) {
      log(`\n✗ '${name}' 에서 멈췄어요. 지금 걸려 있는 배너는 그대로예요.`);
      return { ok: false, failedAt: name };
    }
  }
  fs.mkdirSync(outDir, { recursive: true });
  // plan.mjs 가 다른 칸과 겹쳐 ⑥칸 단어를 바꿨을 수 있으니 plan.json 의 단어를 쓴다
  const planFile = path.join(outDir, week, 'plan.json');
  if (fs.existsSync(planFile)) searchWord = JSON.parse(fs.readFileSync(planFile, 'utf8')).searchWord ?? searchWord;
  searchWord ??= null;
  const current = { week, searchWord, page: `${week}/banners.html`, updatedAt: now().toISOString() };
  fs.writeFileSync(path.join(outDir, 'current.json'), `${JSON.stringify(current, null, 2)}\n`);
  log(`\n✓ 끝! 이번 주 배너: out/${current.page} (out/current.json 바꿈)`);
  return { ok: true, current };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // 날짜를 안 주면: 오늘(한국 시간) 다음 월요일 주. 월요일 새벽에 돌면 그날이 든 주.
  const arg = process.argv.slice(2).find((a) => !a.startsWith('--'));
  // 날짜를 안 주면 오늘이 든 회차(3일 단위). 매일 새벽에 불려도 이미 만든 회차는 건너뛴다.
  const week = periodStart(arg ?? todayKst());
  // 웹(GitHub Actions)에서 돌 때: SITE_URL 이 있으면 올려 둔 사이트에서 지난 정보를 먼저 받는다
  const siteUrl = process.env.SITE_URL?.trim();
  let pulled = true;
  if (siteUrl) {
    console.log('올려 둔 사이트에서 지난 정보 받기');
    try { await pullSite({ siteUrl }); } catch (err) { console.error(`✗ ${err.message}`); pulled = false; process.exitCode = 1; }
  }
  // 자동 실행은 매일 새벽부터 2시간마다 불린다(새 회차 첫날 + 제미나이 무료 양이 모자랄 때 대비). 이미 만든 회차는 건너뛴다.
  const cur = path.join(ROOT, 'out', 'current.json');
  if (!pulled) {
    // 지난 정보를 못 받으면 만들지 않는다 (웹 배너는 그대로, 2시간 뒤 다시)
  } else if (!arg && fs.existsSync(cur) && JSON.parse(fs.readFileSync(cur, 'utf8')).week === week) {
    console.log(`${week} 주 배너는 이미 만들었어요. 건너뜀`);
  } else {
    const { ok } = runWeekly({ week });
    process.exitCode = ok ? 0 : 1;
    // 성공하면 올릴 묶음(site/)을 만든다. site/ 가 생겼을 때만 GitHub Actions 가 Cloudflare Pages 로 올린다.
    if (ok && (siteUrl || process.argv.includes('--site'))) {
      const { siteDir } = buildSite({ week });
      console.log(`올릴 묶음: ${path.relative(ROOT, siteDir)}/`);
    }
  }
}
