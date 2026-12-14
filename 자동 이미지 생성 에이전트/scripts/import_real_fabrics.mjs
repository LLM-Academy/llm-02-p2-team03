// 실제 원단 데이터(research 가지 '원단 실제데이터/원단_목록.csv', SWATCHON 공개 카탈로그)를
// 배너 에이전트가 쓰는 data/fabrics.json 모양으로 바꾼다. (2026-12-12 사용자 결정: 가상 원단 대신 실제 원단 데이터)
//
// 실행: '자동 이미지 생성 에이전트' 폴더에서
//   npm run fabrics:real -- <원단_목록.csv 경로> [--per-tag 25] [--all]
//   (csv 는 30MB 라 저장소에 넣지 않는다. research 가지에서 받아 경로만 알려 준다)
//
// 바꾸는 방법 (작성자 판단, 팀 검토 필요):
//   - 원본은 영어 분류(원단종류·섬유구성·패턴·가공·추천용도). 배너 규칙표(rules/*.json)가 쓰는 한국어 소재 이름으로 옮긴다.
//     예) Brushed → 기모, Quilted → 누빔, Sherpa → 뽀글이, Cotton 95% 이상 → 순면, 체크 무늬 + 기모 → 체크 기모
//   - 두께는 중량(gsm)으로: 130 미만 얇음, 250 이하 중간, 그보다 무거우면 두꺼움.
//   - 가격·공급사 상세·사진 주소(URL)는 넣지 않는다(배너에 가격 금지, 사진은 바로 링크 금지 원칙).
//   - 원단 사진: research 가지 '원단 실제데이터/images/<원단코드>.jpg' 를 240px 로 줄여 data/fabric-photos/ 에 둔 것만 쓴다
//     (2026-12-12 사용자 요청: 배너의 원단 견본 동그라미를 실제 원단 사진으로). 파일이 있는 원단만 photo 를 채운다.
//   - 가게 칸에는 공급사 코드를 넣는다. 서문시장 가게가 아니므로 source: 'SWATCHON' 을 붙인다.
//   - '신규입고' 표시가 있는 원단만 수집일을 들어온 날(addedAt)로 둔다. 나머지는 날짜를 모르므로 비운다.
//   - 2만 개를 다 넣으면 웹사이트가 '더보기'마다 9MB 를 읽어야 해서, 소재 이름마다 --per-tag 개(기본 25)씩 골라 넣는다.
//     고르는 순서: 신규입고 → 국내 출고(KR) → 스와치 재고 있음 → 최근 등록(코드 번호 큰 것). --all 이면 전부.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from './lib.mjs';

export const COLLECTED_AT = '2026-12-11';

/** 따옴표·줄바꿈이 든 칸까지 읽는 작은 CSV 읽기 (외부 패키지 없음) */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows;
  return body.filter((r) => r.length > 1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

const list = (v, sep = ',') => String(v ?? '').split(sep).map((x) => x.trim()).filter(Boolean);
const leaf = (v) => String(v ?? '').split('>').pop().trim();

/** "Polyester 95%, Spandex 5%" → { Polyester: 95, Spandex: 5 } */
export function fibersOf(text) {
  const out = {};
  for (const part of list(text)) {
    const m = part.match(/^(.*?)\s+(\d+(?:\.\d+)?)%$/);
    if (m) out[m[1].trim()] = (out[m[1].trim()] ?? 0) + Number(m[2]);
  }
  return out;
}

const sumOf = (fibers, names) => names.reduce((n, k) => n + (fibers[k] ?? 0), 0);
const COTTON = ['Cotton', 'Supima Cotton', 'Pima Cotton', 'Organic Cotton', 'Recycled Cotton'];
const WOOL = ['Wool', 'Cashmere', 'Alpaca', 'Suri Alpaca', 'Angora', 'Mohair', 'Camel'];
const RAYON = ['Viscose Rayon', 'Modal', 'Lyocell', 'Cupro'];
const CHECKS = ['Plaid', 'Gingham Check', 'Glen Check', 'Other Checks', 'Houndstooth'];

// 원단종류의 마지막 이름 → 소재 이름 (rules/*.json 이 쓰는 말을 우선)
const TYPE_TAG = {
  Gauze: '거즈', Seersucker: '시어서커', Oxford: '옥스포드', Canvas: '캔버스', Flannel: '플란넬',
  Corduroy: '코듀로이', Velveteen: '코듀로이', Velvet: '벨벳', Velour: '벨벳', Satin: '새틴', Charmeuse: '새틴', 'Crepe Satin': '새틴',
  Chiffon: '시폰', Georgette: '시폰', Organza: '노방', Tulle: '튤', 'Embellished Tulle': '튤', Lace: '레이스', Crochet: '레이스',
  Denim: '데님', Chambray: '데님', Tweed: '트위드', Fleece: '플리스', Sherpa: '뽀글이', 'Vegan Fur': '뽀글이', 'Quilted Knit': '누빔',
  'French Terry': '테리', 'Loop Terry': '테리', 'Vegan Leather': '인조가죽', 'Vegan Suede': '인조 스웨이드', Poplin: '포플린',
  Voile: '보일', Taffeta: '태피터', Ripstop: '립스탑', Jacquard: '자카드', 'Clip Jacquard': '자카드', Melton: '멜톤', Mesh: '메쉬',
  Twill: '트윌', Dobby: '도비', Crepe: '크레이프', Waffle: '와플', Pique: '피케',
};
// 이름에 쓰는 원단 종류 (한국어)
const TYPE_NAME = {
  ...TYPE_TAG, 'Plain Weave': '평직', 'Single Jersey': '싱글저지', 'ITY Jersey': '저지', Rib: '골지 니트', 'Flatback Rib': '골지 니트',
  'Double Knit': '더블 니트', Ponte: '폰테 니트', Pointelle: '포인텔 니트', Scuba: '스쿠바', 'Jacquard Knit': '자카드 니트',
  'Low Gauge Knit': '니트', Tricot: '트리코트', Eyelet: '아일렛', 'Double Weave': '이중직', Ottoman: '오토만', Challis: '챌리',
  Memory: '메모리', PVC: 'PVC',
};

const PATTERN = {
  Solid: '무지', Stripes: '스트라이프', Floral: '플라워', Plaid: '체크', 'Gingham Check': '체크', 'Glen Check': '체크', 'Other Checks': '체크',
  Houndstooth: '하운드투스', Dots: '도트', Herringbone: '헤링본', Leaf: '잎사귀', Conversational: '프린트', Geometric: '기하학',
  Abstract: '추상', 'Animal Pattern': '애니멀', Diamond: '다이아', Ethnical: '에스닉', Chevron: '셰브론', Wave: '웨이브', Paisley: '페이즐리',
  'Tie Dyed Pattern': '타이다이', Camouflage: '카모', Splattered: '스플래터', Cable: '케이블', Ombre: '옴브레', Damask: '다마스크',
  Tropical: '트로피컬', Argyle: '아가일',
};

// 색 이름 → 웹사이트 견본 색표(웹사이트/js/banner-agent.js COLOR_HEX)와 계절표가 쓰는 말
const COLOR = {
  Beige: '베이지', Brown: '브라운', 'Deep Green': '그린', Green: '그린', Gray: '그레이', Navy: '네이비', Black: '블랙', Blue: '블루',
  Ivory: '아이보리', 'Pale Blue': '파스텔', 'Pale Green': '연두', 'Pale Pink': '파스텔', 'Pale Orange': '파스텔', Lavender: '파스텔',
  Yellow: '머스타드', Charcoal: '차콜', White: '화이트', Red: '레드', Brick: '레드', Camel: '베이지', 'Dusty Pink': '핑크', Pink: '핑크',
  Magenta: '핑크', Turquoise: '민트', Cyan: '블루', Purple: '버건디', Wine: '버건디', Orange: '머스타드', Silver: '그레이', Gold: '머스타드',
  Khaki: '카키', Olive: '카키', Cream: '크림',
};

const USE = {
  Dresses: '원피스', Blouses: '블라우스', Shirts: '셔츠', Outer: '아우터', Partywear: '파티복', Suits: '정장', Lining: '안감',
  Trousers: '바지', 'Cargo Pants': '바지', 'T-shirts': '티셔츠', Bridal: '웨딩', Activewear: '운동복', Jeans: '바지',
  Loungewear: '홈웨어', Cardigans: '카디건', Pajamas: '잠옷', Windbreakers: '바람막이', 'Nylon Shorts': '반바지', Swimwear: '수영복',
  Sweatshirts: '맨투맨', Leggings: '레깅스', Raincoat: '우비', Coats: '코트', 'Bomber Jacket': '점퍼', Puffer: '패딩',
};

export function thicknessOf(gsm) {
  const g = Number(gsm);
  if (!g) return '중간';
  return g < 130 ? '얇음' : g <= 250 ? '중간' : '두꺼움';
}

/** 원본 한 줄 → 소재 이름들 (규칙표 말과 맞춤) */
export function materialsOf(r) {
  const tags = [];
  const add = (...t) => { for (const x of t) if (x && !tags.includes(x)) tags.push(x); };
  const f = fibersOf(r['섬유구성']);
  const type = leaf(r['원단종류']);
  const finishes = list(r['가공/후가공']).map(leaf);
  const functions = list(r['기능']);
  const patterns = list(r['패턴']);
  const uses = list(r['추천용도']);
  const gsm = Number(r['중량(gsm)']) || 0;
  const knit = String(r['원단종류']).startsWith('Knit');

  const cotton = sumOf(f, COTTON);
  if (f['Organic Cotton']) add('오가닉 면');
  if (cotton >= 95) add('순면');
  if (cotton >= 50) add('면');
  if (sumOf(f, ['Linen', 'Ramie', 'Hemp']) >= 30) add('린넨');
  const wool = sumOf(f, WOOL);
  if (wool >= 70) add('울'); else if (wool >= 20) add('울 혼방');
  if (sumOf(f, RAYON) >= 50) add('레이온');
  if ((f.Silk ?? 0) >= 50) add('실크');
  if (sumOf(f, ['Polyester', 'Recycled Polyester']) >= 50) add('폴리에스터');
  if (sumOf(f, ['Nylon', 'Recycled Nylon']) >= 50) add('나일론');

  if (type === 'Gauze') add(/double/i.test(r['원단명(영문)']) ? '이중거즈' : null, '거즈');
  if (TYPE_TAG[type]) add(TYPE_TAG[type]);
  // 트렌드 검색이 자주 내놓는 말도 붙인다 (예: '레더', '퍼')
  if (type === 'Vegan Leather') add('레더');
  if (type === 'Vegan Fur') add('퍼');
  if (type === 'Organza' && (f.Silk ?? 0) >= 50) add('한복 원단');
  if (/Jacquard/.test(type) && !knit && ((f.Silk ?? 0) >= 30 || f.Metallic)) add('양단', '한복 원단');
  if (knit && !['Lace', 'Crochet', 'Embellished Tulle', 'Tulle', 'Mesh', 'Fleece', 'Sherpa', 'Velvet', 'Velour', 'Quilted Knit'].includes(type)) {
    add(gsm && gsm < 200 ? '얇은 니트' : null, '니트');
  }
  // 털이 짧고 부드러운 폴리 원단 → 극세사 (작성자 판단)
  if (['Velour', 'Fleece', 'Vegan Fur'].includes(type) && sumOf(f, ['Polyester', 'Recycled Polyester']) >= 90) add('극세사');
  if (finishes.includes('Quilted')) add('누빔');
  const brushed = finishes.some((x) => x.startsWith('Brushed'));
  if (brushed) add('기모');
  const check = patterns.some((p) => CHECKS.includes(p));
  if (check) add(brushed || type === 'Flannel' ? '체크 기모' : null, cotton >= 50 ? '면 체크' : null, '체크');
  if (patterns.includes('Conversational') && cotton >= 50) add('캐릭터 면');
  if (finishes.some((x) => /Water Repellent|PU Coated|Waxed|Laminated/.test(x)) || functions.some((x) => /Water/.test(x))
    || type === 'PVC' || uses.includes('Raincoat')) add('방수천');
  return tags;
}

export function colorsOf(text, max = 8) {
  const out = [];
  for (const part of list(text, ';')) {
    const name = part.replace(/^#\d+\s*/, '').split('/')[0].trim();
    const ko = COLOR[name];
    if (ko && !out.includes(ko)) out.push(ko);
    if (out.length >= max) break;
  }
  return out;
}

/** 원본 한 줄 → fabrics.json 원단 하나. 소재를 하나도 못 옮기면 null */
export function toFabric(r) {
  const materials = materialsOf(r);
  if (!materials.length) return null;
  const type = leaf(r['원단종류']);
  const patterns = [...new Set(list(r['패턴']).map((p) => PATTERN[p]).filter(Boolean))];
  const main = materials.find((m) => ['순면', '면', '린넨', '울', '울 혼방', '레이온', '실크', '폴리에스터', '나일론'].includes(m));
  const typeName = TYPE_NAME[type] ?? type;
  const pattern = patterns.find((p) => p !== '무지' && p !== '체크');
  const check = patterns.includes('체크') && !typeName.includes('체크') ? '체크' : null;
  // 누빔·기모처럼 가공으로 붙은 소재는 이름에도 보이게 (원단종류만으로는 안 드러남)
  const finish = ['누빔', '기모', '방수천'].filter((m) => materials.includes(m) && !typeName.includes(m)).map((m) => (m === '방수천' ? '방수' : m));
  const name = [main, ...finish, pattern, check, typeName].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(' ');
  const inch = Number(r['폭(inch)']);
  const isNew = r['신규입고'] === 'True';
  return {
    id: r['원단코드'],
    name: `${name} (${r['원단코드']})`,
    nameEn: r['원단명(영문)'],
    kind: '원단',
    materials,
    colors: colorsOf(r['컬러 목록']),
    thickness: thicknessOf(r['중량(gsm)']),
    patterns: patterns.length ? patterns : ['무지'],
    uses: [...new Set(list(r['추천용도']).map((u) => USE[u]).filter(Boolean))],
    widthCm: inch ? Math.round(inch * 2.54) : null,
    gsm: Number(r['중량(gsm)']) || null,
    store: `공급사 ${r['공급사코드'] || '미상'}`,
    floor: '',
    photo: null,
    soldOut: false,
    hidden: r['상태'] !== 'published',
    addedAt: isNew ? COLLECTED_AT : null,
    origin: r['출고국가'] || null,
    swatch: r['스와치 재고'] === 'True',
    source: 'SWATCHON',
    sourceUrl: r['상세페이지 URL'] || null,
    demo: false,
  };
}

const rank = (f) => [f.addedAt ? 0 : 1, f.origin === 'KR' ? 0 : 1, f.swatch ? 0 : 1, -Number(String(f.id).replace(/\D/g, ''))];
const byRank = (a, b) => { const x = rank(a); const y = rank(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };

/** 소재 이름마다 perTag 개씩 골라 합친다 (같은 원단은 한 번만) */
export function pickSubset(fabrics, perTag = 25) {
  const sorted = [...fabrics].sort(byRank);
  const chosen = new Map();
  const count = new Map();
  for (const f of sorted) {
    const need = f.materials.filter((m) => (count.get(m) ?? 0) < perTag);
    if (!need.length) continue;
    chosen.set(f.id, f);
    for (const m of f.materials) count.set(m, (count.get(m) ?? 0) + 1);
  }
  return [...chosen.values()].sort((a, b) => a.id.localeCompare(b.id));
}

export const PHOTO_DIR = 'fabric-photos';

export function convert(rows, { perTag = 25, all = false, hasPhoto = () => false } = {}) {
  const fabrics = rows.map(toFabric).filter(Boolean);
  const items = all ? fabrics.sort((a, b) => a.id.localeCompare(b.id)) : pickSubset(fabrics, perTag);
  for (const f of items) if (hasPhoto(f.id)) f.photo = `${PHOTO_DIR}/${f.id}.jpg`;
  return {
    note: `실제 원단 데이터 (SWATCHON 공개 카탈로그, 수집 ${COLLECTED_AT}). 서문시장 가게 재고가 아니다. 가격·사진 주소는 넣지 않았다. 사진은 data/${PHOTO_DIR}/ 의 줄인 사진. scripts/import_real_fabrics.mjs 로 만듦.`,
    source: { name: 'SWATCHON', url: 'https://www.swatchon.com/fabric', collectedAt: COLLECTED_AT, total: rows.length, converted: fabrics.length, picked: items.length, perTag: all ? null : perTag },
    items,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith('--') && !/^\d+$/.test(a));
  if (!file) {
    console.log('원단_목록.csv 경로를 알려 주세요. 예) npm run fabrics:real -- ../../원단\\ 실제데이터/원단_목록.csv');
    process.exit(1);
  }
  const i = args.indexOf('--per-tag');
  const perTag = i >= 0 ? Number(args[i + 1]) : 25;
  const photoDir = path.join(ROOT, 'data', PHOTO_DIR);
  const hasPhoto = (id) => fs.existsSync(path.join(photoDir, `${id}.jpg`));
  const data = convert(parseCsv(fs.readFileSync(file, 'utf8')), { perTag, all: args.includes('--all'), hasPhoto });
  const out = path.join(ROOT, 'data', 'fabrics.json');
  fs.writeFileSync(out, `${JSON.stringify(data, null, 1)}\n`);
  const tags = new Map();
  for (const f of data.items) for (const m of f.materials) tags.set(m, (tags.get(m) ?? 0) + 1);
  console.log(`원단 ${data.source.total}개 중 ${data.source.converted}개를 옮기고 ${data.items.length}개를 data/fabrics.json 에 넣었어요 (사진 있는 원단 ${data.items.filter((f) => f.photo).length}개)`);
  console.log(`소재: ${[...tags].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ')}`);
}
