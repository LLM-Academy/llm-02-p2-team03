// 배너 에이전트가 쓰는 원단 = 웹사이트에 올라가 있는 실제 원단 500개 (2026-12-15 사용자: "무조건 실제 데이터 기반으로").
//   - 예전에는 시연용 가상 원단 72개(data/fabrics.json)를 ⑦ 새 원단 칸·트렌드 거르기·'더보기'에 썼다. 이제 웹사이트/data/catalog.json 만 쓴다.
//   - 못 읽으면 가상 원단으로 대신하지 않고 멈춘다 (걸려 있는 배너는 그대로).
//   - 입고 날짜는 자료에 없어서 addedAt 은 비워 둔다. 날짜가 없으면 ⑦ 칸은 '새로 들어온'이라고 하지 않는다 (calendar.mjs pickNewTheme).
import fs from 'node:fs';
import { CATALOG, toPhotoFabric } from './photo_fabric.mjs';

const SITE = 'https://axaa-three.vercel.app/';

/** { note, source, items } — 올린 묶음의 fabrics.json 과 같은 모양 */
export function siteFabrics({ catalogFile = CATALOG } = {}) {
  let data;
  try { data = JSON.parse(fs.readFileSync(catalogFile, 'utf8')); } catch { data = null; }
  if (!data?.fabrics?.length) throw new Error('실제 원단 자료(웹사이트/data/catalog.json)를 못 읽었어요. 가상 원단으로는 만들지 않아요.');
  const stores = Object.fromEntries((data.stores ?? []).map((s) => [s.id, s.name]));
  const items = data.fabrics.map((f) => {
    const p = toPhotoFabric(f, stores);
    return {
      id: p.id, name: p.name, kind: '원단', materials: p.materials, colors: p.colors, thickness: p.thickness, patterns: p.patterns, uses: p.uses,
      widthCm: f.widthCm ?? null, store: p.store, storeId: p.storeId, floor: '', photo: f.image ? new URL(f.image, SITE).href : null,
      soldOut: Boolean(f.soldOut), hidden: false, addedAt: f.addedAt ?? null, isNew: p.isNew, demo: false,
    };
  });
  return { note: '웹사이트에 올라가 있는 실제 원단 (웹사이트/data/catalog.json)', source: data.source ?? '', items };
}
