// 2단계: 한국천문연구원 특일 정보 API(공공데이터포털 15012690)에서 공휴일을 받아 rules/holidays_<해>.json 에 저장한다.
// 실행: '자동 이미지 생성 에이전트' 폴더에서 `npm run holidays -- 2026 2027`
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, loadEnv, readJson } from './lib.mjs';

const ENDPOINT = 'https://apis.data.go.kr/B090041/openapi/service/SpcdeInfoService/getRestDeInfo';
export const SOURCE = '한국천문연구원 특일 정보 (공공데이터포털 15012690)';

/** 주소나 오류 글에 들어간 키를 *** 로 가린다 */
export const maskKey = (text) => String(text).replace(/((?:service|Service)Key=)[^&\s"<]+/g, '$1***');

/** API 응답(JSON)에서 쉬는 날만 [{ date, name }] 으로 꺼낸다. item 이 배열·객체 하나·빈 값 모두 받는다. */
export function parseHolidayItems(json) {
  const header = json?.response?.header;
  if (header && header.resultCode !== '00') {
    throw new Error(`특일 정보 API 오류: ${header.resultCode} ${header.resultMsg ?? ''}`.trim());
  }
  const raw = json?.response?.body?.items?.item;
  const list = raw == null || raw === '' ? [] : Array.isArray(raw) ? raw : [raw];
  return list
    .filter((it) => it.isHoliday === 'Y')
    .map((it) => {
      const d = String(it.locdate);
      return { date: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`, name: String(it.dateName).trim() };
    });
}

async function fetchMonth(year, month, key, fetchFn) {
  const encodedKey = key.includes('%') ? key : encodeURIComponent(key); // Encoding 키·Decoding 키 모두 받는다
  const url = `${ENDPOINT}?serviceKey=${encodedKey}&solYear=${year}&solMonth=${String(month).padStart(2, '0')}&_type=json&numOfRows=50`;
  let res;
  try {
    res = await fetchFn(url);
  } catch (err) {
    throw new Error(maskKey(`특일 정보 API에 연결하지 못했습니다: ${err.message}`));
  }
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    // 키가 틀리거나 활용신청 전이면 JSON 대신 XML 오류가 온다
    const msg = text.match(/<returnAuthMsg>([^<]*)/)?.[1] ?? text.match(/<resultMsg>([^<]*)/)?.[1] ?? text.slice(0, 200);
    const hint = /SERVICE_KEY|SERVICE KEY/i.test(msg)
      ? ' → data.go.kr 에서 "한국천문연구원_특일 정보" 활용신청이 됐는지 확인하세요. 신청 직후에는 잠시 걸릴 수 있습니다.'
      : '';
    throw new Error(maskKey(`특일 정보 API 응답 오류 (HTTP ${res.status}): ${msg}${hint}`));
  }
  return parseHolidayItems(json);
}

/** 한 해의 공휴일을 1~12월 12번 나눠 받는다. 같은 날·같은 이름은 하나로 합친다. */
export async function fetchHolidayYear(year, { key, fetchFn = fetch }) {
  if (!key) throw new Error('.env 에 DATA_GO_KR_KEY 가 없습니다. .env.example 을 보고 넣어 주세요.');
  if (!/^\d{4}$/.test(String(year))) throw new Error(`해는 2027 처럼 네 자리로 넣어 주세요: ${year}`);
  const all = [];
  for (let month = 1; month <= 12; month++) all.push(...(await fetchMonth(year, month, key, fetchFn)));
  const seen = new Set();
  return all
    .filter((h) => (seen.has(h.date + h.name) ? false : seen.add(h.date + h.name)))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** 행사표(kasiNames)에도, 건너뛰는 목록에도 없는 이름 */
export function unknownNames(items, eventRules) {
  const known = new Set(eventRules.events.flatMap((e) => e.kasiNames));
  const skipped = ['1월1일', '부처님오신날', '석가탄신일', '개천절', '한글날', '노동절', '제헌절', '선거', '대체공휴일', '임시공휴일'];
  return [...new Set(items.map((h) => h.name))].filter((n) => !known.has(n) && !skipped.some((s) => n.includes(s)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  loadEnv();
  const now = new Date().getFullYear();
  const years = process.argv.slice(2).length ? process.argv.slice(2) : [now, now + 1];
  const events = readJson('rules/events.json');
  try {
    for (const year of years) {
      const items = await fetchHolidayYear(year, { key: process.env.DATA_GO_KR_KEY });
      const file = path.join(ROOT, 'rules', `holidays_${year}.json`);
      fs.writeFileSync(file, `${JSON.stringify({ year: Number(year), source: SOURCE, fetchedAt: new Date().toISOString(), items }, null, 2)}\n`);
      console.log(`${year}년: 공휴일 ${items.length}일 → rules/holidays_${year}.json`);
      console.log(`  ${items.map((h) => `${h.date.slice(5)} ${h.name}`).join(', ')}`);
      const unknown = unknownNames(items, events);
      if (unknown.length) console.log(`  ※ 행사표에 없는 이름: ${unknown.join(', ')} (rules/events.json 의 kasiNames 확인)`);
    }
  } catch (err) {
    console.error(maskKey(err.message));
    process.exitCode = 1;
  }
}
