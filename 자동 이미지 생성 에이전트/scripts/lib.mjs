// 공통 도구: .env 읽기, JSON 읽기, 날짜 계산. 외부 패키지 없음.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** 에이전트 폴더 ('자동 이미지 생성 에이전트', 처음 이름 '배너에이전트') */
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 에이전트 폴더의 .env 를 읽어 process.env 에 넣는다. 이미 있는 값과 빈 값은 건드리지 않는다. */
/** 열쇠·설정값 앞뒤의 빈칸·줄바꿈을 지운다 (붙여 넣기로 GitHub Secrets 에 줄바꿈이 섞여 들어간 일이 있었음, 2026-12-11) */
export function cleanEnv(env = process.env) {
  for (const k of Object.keys(env)) {
    if (/(_KEY|_TOKEN|_ACCOUNT_ID|SITE_URL|_PROJECT|_PROVIDER|_MODEL)$/.test(k) && typeof env[k] === 'string') env[k] = env[k].trim();
  }
}

export function loadEnv(file = path.join(ROOT, '.env')) {
  cleanEnv();
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    let val = m[2];
    if (/^(['"]).*\1$/.test(val)) val = val.slice(1, -1);
    if (val === '') continue;
    if (process.env[m[1]] === undefined) process.env[m[1]] = val;
  }
}

/** 에이전트 폴더 기준 상대 경로의 JSON 을 읽는다. */
export function readJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
}

// ── 날짜: 'YYYY-MM-DD' 문자열을 UTC 자정으로 계산해 시간대 때문에 하루 밀리지 않게 한다 ──
const DAY = 86_400_000;

function toTime(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error(`날짜는 YYYY-MM-DD 모양이어야 합니다: ${date}`);
  }
  const time = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(time) || fromTime(time) !== date) throw new Error(`없는 날짜입니다: ${date}`);
  return time;
}

const fromTime = (time) => new Date(time).toISOString().slice(0, 10);

export const addDays = (date, n) => fromTime(toTime(date) + n * DAY);

/** a 에서 b 까지 며칠 (b 가 뒤면 양수) */
export const daysBetween = (a, b) => Math.round((toTime(b) - toTime(a)) / DAY);

/** 그 날짜가 든 주의 월요일 */
export function weekStart(date) {
  const dayOfWeek = new Date(toTime(date)).getUTCDay(); // 0 일요일 ~ 6 토요일
  return addDays(date, -((dayOfWeek + 6) % 7));
}

/**
 * 배너를 바꾸는 주기 (2026-12-11 사용자 요청: 일주일에 한 번 → 3일에 한 번).
 * 첫 회차는 자동 실행을 처음 켜는 2026-12-14(월). 이후 3일마다 새 회차.
 */
export const CYCLE_DAYS = 3;
export const CYCLE_ANCHOR = '2026-12-14';

/** 그 날짜가 든 회차의 첫날 (out/ 폴더 이름, 배너 주제 기준일) */
export function periodStart(date) {
  const d = daysBetween(CYCLE_ANCHOR, date);
  return addDays(CYCLE_ANCHOR, Math.floor(d / CYCLE_DAYS) * CYCLE_DAYS);
}

/** 'MM-DD' */
export const monthDay = (date) => (toTime(date), date.slice(5));

/** 'MM-DD' 가 from~to 안인지. from 이 to 보다 뒤면 해를 넘는 기간(예: 12-21~01-31)으로 본다. */
export const inMonthDayRange = (md, from, to) => (from <= to ? md >= from && md <= to : md >= from || md <= to);

/** 오늘 날짜 (한국 시간) */
export const todayKst = () => fromTime(Date.now() + 9 * 3_600_000);
