// 관리자 페이지 한 화면에 필요한 것: 승인 기다리는 배너, 웹에 올라간 회차, 배너 만들기 실행 기록, 방문자 수
import { requireAdmin } from '../_admin_auth.mjs';
import { gh, REPO, hasToken } from '../_github.mjs';
import { redis } from '../_redis.mjs';
import state from '../_banner_state.cjs';
import { makeAdvisor } from '../_banner_advice.mjs';

export const config = { maxDuration: 30 };

const SITE = () => (process.env.BANNER_SITE_URL || 'https://keunjang-banner.pages.dev').replace(/\/+$/, '');
const PREVIEW = () => (process.env.BANNER_PREVIEW_URL || 'https://preview.keunjang-banner.pages.dev').replace(/\/+$/, '');

async function readJson(url) {
  const r = await fetch(`${url}?t=${Date.now()}`);
  if (!r.ok) throw new Error(`${r.status}`);
  return r.json();
}

/** 칸마다 사이트에 크게 보이는 사진 주소. 관리자 화면에서 지금·새 배너를 나란히 비교 (2026-12-14)
 *  웹사이트(main.js shapePicHTML)와 같은 규칙: 행사 칸(포스터)은 넓은 사진, 나머지 칸은 디자인 사진(a·b·c) 먼저 */
export const pictureOf = (b, base) => {
  const set = ['a', 'b', 'c'].map((k) => b.photos?.[k]).filter(Boolean);
  const rel = (b.slot === 'holiday' ? b.image : set[0]) || b.image || b.images?.left || set[0] || null;
  return rel ? `${base}/${String(rel).replace(/^\/+/, '')}` : null;
};
const brief = (c, base) => c && ({ week: c.week, updatedAt: c.updatedAt, banners: (c.banners || []).map((b) => ({ slot: b.slot, label: b.label, title: b.title, en: b.en?.title || '', image: pictureOf(b, base) })) });

/** 같은 회차의 자동 검사 결과만 붙인다 */
export const withAuto = (p, auto) => (p && auto && auto.week === p.week ? { ...p, auto: { ok: Boolean(auto.ok), problems: (auto.problems || []).slice(0, 12), notes: (auto.notes || []).slice(0, 12) } } : p);

/** 지금 사이트와 새 배너에서 정말 다른 칸만 (2026-12-15 사용자: 비교 칸이 서로 구분되게). 글이 같으면 사진 내용(ETag)까지 본다.
 *  한 칸만 다시 만들면 나머지 칸은 똑같아서, 화면이 '바뀜'과 '그대로'를 나눠 보여 준다. 못 읽으면 null (표시를 안 함) */
export async function changedSlots(live, preview, liveBase, previewBase, fetchFn = fetch) {
  if (!live?.banners || !preview?.banners) return null;
  const words = ({ image, images, photos, ...b }) => JSON.stringify(Object.entries(b).sort(([a], [z]) => (a < z ? -1 : 1)));
  const pics = (b) => Object.entries({ main: b.image, left: b.images?.left, right: b.images?.right, ...(b.photos || {}) }).filter(([, v]) => v).sort(([a], [z]) => (a < z ? -1 : 1));
  const tag = async (base, rel) => {
    const r = await fetchFn(`${base}/${String(rel).replace(/^\/+/, '')}`, { method: 'HEAD', signal: AbortSignal.timeout(5000) });
    const t = r.ok && r.headers.get('etag');
    if (!t) throw new Error(`사진을 확인하지 못했어요: ${rel}`);
    return t.replace(/^W\//, '');
  };
  try {
    const out = await Promise.all(preview.banners.map(async (n) => {
      const o = live.banners.find((x) => x.slot === n.slot);
      const a = o && pics(o), b = pics(n);
      if (!o || words(o) !== words(n) || a.map(([k]) => k).join() !== b.map(([k]) => k).join()) return n.slot;
      const same = await Promise.all(b.map(async ([, rel], i) => (await tag(liveBase, a[i][1])) === (await tag(previewBase, rel))));
      return same.every(Boolean) ? null : n.slot;
    }));
    return out.filter(Boolean);
  } catch { return null; }
}

/** 따로따로 실패해도 나머지는 보이게 */
const safe = (p) => p.then((data) => ({ ok: true, data }), (err) => ({ ok: false, message: err.message }));

export async function visitors(days = 7, now = new Date()) {
  const list = Array.from({ length: days }, (_, i) => state.addDays(state.kstDay(now), i - days + 1));
  const out = await redis(list.flatMap((d) => [['GET', `pv:${d}`], ['PFCOUNT', `uv:${d}`]]));
  return list.map((day, i) => ({ day, views: Number(out[i * 2] || 0), visitors: Number(out[i * 2 + 1] || 0) }));
}

export async function bannerStatus(now = new Date()) {
  // 서로 기다릴 필요가 없는 것은 한꺼번에 읽는다. 하나씩 읽어서 관리자 화면이 늦게 떴다 (2026-12-15 점검)
  const [live, preview, previous, gathered, recent, auto] = await Promise.all([
    readJson(`${SITE()}/current.json`).catch(() => null),
    readJson(`${PREVIEW()}/current.json`).catch(() => null),
    readJson(`${SITE()}/previous/current.json`).then((c) => brief(c, `${SITE()}/previous`)).catch(() => null),
    state.gather((p) => gh(p), { repo: REPO, now }),
    gh(`/repos/${REPO}/actions/workflows/banner-weekly.yml/runs?per_page=10`),
    readJson(`${PREVIEW()}/auto.json`).catch(() => null), // 에이전트 자동 검사 결과: 사람이 꼭 볼 것만 (2026-12-15)
  ]);
  const { made, publishRuns } = gathered;
  const items = state.classify({ made, publishRuns, liveWeek: live?.week ?? null, now });
  const runs = recent.workflow_runs || [];
  const today = state.kstDay(now);
  const period = state.periodStart(today);
  // 지금 만드는 중인 실행 (예전 방식으로 깃허브 승인을 기다리는 실행 waiting 은 만들기가 끝난 것이라 뺀다)
  const making = runs.find((r) => ['queued', 'in_progress', 'pending', 'requested'].includes(r.status)) || null;
  const busy = items.some((m) => m.week === period && ['waiting', 'approved'].includes(m.state));
  // 에이전트 흐름 그림용: 가장 최근 실행이 어느 단계까지 왔는지 (2026-12-14 사용자 요청: 어떻게 굴러가는지 한눈에)
  let progress = null;
  // 승인을 기다리는 배너가 있으면 그 배너를 만든 실행을 보여 준다(그 뒤에 쉬고 끝난 자동 실행 말고). 검사에서 걸린 것도 그대로 보인다 (2026-12-15 점검)
  const held = !making && items.find((m) => m.state === 'waiting');
  const heldRun = held && (runs.find((r) => r.id === held.runId) || await gh(`/repos/${REPO}/actions/runs/${held.runId}`).catch(() => null));
  const last = making || heldRun || runs.find((r) => r.status === 'completed' && r.conclusion !== 'skipped') || runs[0];
  if (last) {
    try {
      const jobs = (await gh(`/repos/${REPO}/actions/runs/${last.id}/jobs?per_page=5`)).jobs || [];
      progress = { id: last.id, number: last.run_number, status: last.status, conclusion: last.conclusion, createdAt: last.created_at, url: last.html_url,
        steps: jobs.flatMap((j) => (j.steps || []).map((x) => ({ name: x.name, status: x.status, conclusion: x.conclusion }))) };
    } catch { progress = { id: last.id, number: last.run_number, status: last.status, conclusion: last.conclusion, createdAt: last.created_at, url: last.html_url, steps: [] }; }
  }
  const waiting = items.find((m) => m.state === 'waiting') || null;
  return {
    progress,
    changed: waiting && preview?.week === waiting.week ? await changedSlots(live, preview, SITE(), PREVIEW()) : null, // 새 배너에서 정말 바뀐 칸
    today,
    period,
    nextPeriod: state.nextPeriod(today),
    live: brief(live, SITE()),
    previous,
    preview: preview ? { ...withAuto(brief(preview, PREVIEW()), auto), url: PREVIEW(), page: preview.page ? `${PREVIEW()}/${preview.page}` : null } : null,
    siteUrl: SITE(),
    items: items.slice(0, 8),
    waiting,
    making: making && { id: making.id, number: making.run_number, createdAt: making.created_at, url: making.html_url, redo: state.parseRedoTitle(making.display_title) }, // redo: 몇 칸만 다시 만드는 중이면 그 칸들
    redoFrom: state.redoSource({ period, waiting, live, preview }), // 지금 몇 칸만 다시 만들면 나머지 칸을 가져올 곳 (null = 7칸 모두 새로)
    // 이번 회차 배너가 웹에도 없고, 승인 대기·만드는 중도 아님 → 예약이 빠졌을 수 있다 (관리자 페이지에 [지금 새로 만들기])
    missing: live?.week !== period && !busy && !making,
    runs: runs.map((r) => ({ id: r.id, number: r.run_number, event: r.event, status: r.status, conclusion: r.conclusion, createdAt: r.created_at, url: r.html_url })),
    lastPublish: publishRuns[0] ? { title: publishRuns[0].display_title, status: publishRuns[0].status, conclusion: publishRuns[0].conclusion, createdAt: publishRuns[0].created_at, url: publishRuns[0].html_url } : null,
    publishes: publishRuns.slice(0, 8).map((r) => ({ title: r.display_title, status: r.status, conclusion: r.conclusion, createdAt: r.created_at, url: r.html_url })),
  };
}

/** 깃허브를 못 읽을 때도 비교는 보이게: 사이트·미리보기·바뀌기 전 배너만 */
export async function sitesOnly() {
  const [live, preview, previous] = await Promise.all([readJson(`${SITE()}/current.json`).catch(() => null), readJson(`${PREVIEW()}/current.json`).catch(() => null), readJson(`${SITE()}/previous/current.json`).catch(() => null)]);
  return { live: brief(live, SITE()), preview: preview && brief(preview, PREVIEW()), previous: previous && brief(previous, `${SITE()}/previous`) };
}

export default async function handler(req, res) {
  const who = await requireAdmin(req, res);
  if (!who) return;
  if (req.method !== 'GET') { res.status(405).json({ error: 'method' }); return; }
  // 고칠 배너 추천 (2026-12-17). AI 가 사진을 보느라 몇 초 걸려서 화면이 따로 부른다
  if (req.query?.view === 'advice') {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const current = await readJson(`${PREVIEW()}/current.json`);
      const slots = String(req.query.slots || '').split(',').filter((x) => /^[a-z]{2,10}$/.test(x));
      const advise = makeAdvisor({ redis, preview: PREVIEW(), site: (process.env.SITE_URL || 'https://axaa-three.vercel.app').replace(/\/+$/, '') });
      res.status(200).json({ updatedAt: current.updatedAt, advice: await advise(current, slots.length ? slots : null) });
    } catch (err) { res.status(err.status || 502).json({ error: 'advice', message: '새 배너를 살펴보지 못했어요' }); }
    return;
  }
  const [banner, visits] = await Promise.all([safe(bannerStatus()), safe(visitors())]);
  if (!banner.ok) banner.sites = await sitesOnly().catch(() => null);
  res.setHeader('Cache-Control', 'no-store');
  // canAct: 승인·다시 만들기에 쓰는 깃허브 열쇠(BANNER_ADMIN_TOKEN)가 있는지. 없으면 화면이 미리 빨갛게 알려 준다 (값은 보내지 않음)
  res.status(200).json({ banner, visits, canAct: hasToken() });
}
