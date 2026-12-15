# -*- coding: utf-8 -*-
"""
원단 실제데이터 500개(SWATCHON, research 브랜치 '원단 실제데이터/')를 웹사이트용으로 바꾼다.

  - 영어로 된 원단 이름·종류·소재·무늬·용도·색 이름을 한국어로 바꾼다.
  - 가상 가게 5곳에 원단을 100개씩 나눈다 (가게마다 전문 분야에 맞는 원단부터).
  - 대표 사진을 400px 로 줄여 images/fabrics/<원단코드>.jpg 로 저장한다.
  - 결과: data/catalog.json

실행 (저장소 폴더에서):
  git archive research "원단 실제데이터/원단_목록.csv" "원단 실제데이터/원단_컬러.csv" "원단 실제데이터/images" | tar -x -C <임시 폴더>
  python 웹사이트/tools/build-catalog.py "<임시 폴더>/원단 실제데이터" 웹사이트

데이터베이스 기준 (2026-12-15 부터 이 방식을 쓴다):
  데이터베이스(Supabase products 표)에 들어 있는 원단(QL-로 시작하는 것)과 가게(stores 표)를 그대로 쓴다.
  가게·이름·가격·폭·최소 주문은 데이터베이스 값, 색·무늬·용도 같은 사양과 사진은 원단 실제데이터 원본에서 찾는다.
  첫 화면 장바구니·찜이 데이터베이스 상품 번호로 저장되기 때문에, 사이트와 데이터베이스가 같은 원단이어야 한다.
  python 웹사이트/tools/build-catalog.py "<원단 실제데이터 폴더(원단_목록.csv, 원단_컬러*.csv, images/)>" 웹사이트 --db
  (데이터베이스는 웹사이트/js/kj-config.js 의 공개 열쇠로 읽기만 한다)

필요: Python 3.10+, pandas, Pillow
"""
import json
import re
import sys
import urllib.request
from datetime import date
from pathlib import Path

import pandas as pd
from PIL import Image

SRC = Path(sys.argv[1])
OUT = Path(sys.argv[2])
DB_MODE = '--db' in sys.argv[3:]
PER_STORE = 100
IMG_SIZE = 400

# ── 한국어 사전 ─────────────────────────────────────────────
# 원단 조직(원단종류의 마지막 칸)
TYPE_KO = {
    'Vegan Leather': '비건 레더', 'Vegan Suede': '비건 스웨이드',
    'Crepe Knit': '크레이프 니트', 'Double Knit': '더블 니트', 'Flatback Rib': '플랫백 골지',
    'Pointelle': '포인텔', 'Ponte': '퐁데로마', 'Rib': '골지', 'Waffle': '와플',
    'Jacquard Knit': '자카드 니트', 'Crochet': '크로셰 레이스', 'Embellished Tulle': '장식 튤',
    'Lace': '레이스', 'Low Gauge Knit': '로게이지 니트', 'Mesh': '메쉬', 'Fleece': '플리스',
    'French Terry': '프렌치 테리', 'Loop Terry': '루프 테리', 'Polar Fleece': '폴라 플리스',
    'Sherpa': '뽀글이', 'Velvet': '벨벳', 'ITY Jersey': 'ITY 저지', 'Single Jersey': '다이마루',
    'Interlining': '심지', 'PVC': 'PVC', 'Tyvek': '타이벡',
    'Dobby': '도비', 'Double Weave': '이중직', 'Eyelet': '아일렛',
    'Clip Jacquard': '클립 자카드', 'Jacquard': '자카드',
    'Corduroy': '골덴', 'Velveteen': '벨베틴',
    'Canvas': '캔버스', 'Challis': '찰리스', 'Chambray': '샴브레이', 'Chiffon': '쉬폰',
    'Crepe': '크레이프', 'Gauze': '거즈', 'Georgette': '조젯', 'Memory': '메모리',
    'Organza': '오간자', 'Ottoman': '오토만', 'Oxford': '옥스포드', 'Plain Weave': '평직',
    'Poplin': '포플린', 'Seersucker': '시어서커', 'Taffeta': '타프타', 'Voile': '보일',
    'Ripstop': '립스탑', 'Charmeuse': '샤무즈', 'Crepe Satin': '크레이프 새틴', 'Satin': '새틴',
    'Denim': '데님', 'Flannel': '플란넬', 'Melton': '멜톤', 'Tweed': '트위드', 'Twill': '트윌',
}
TOP_KO = {'Woven': '직물', 'Knit': '니트', 'Animal Alternatives': '가죽 대체', 'Non-Woven': '부직포'}

# 섬유 (혼용률 표시용 전체 이름)
FIBER_KO = {
    'Polyester': '폴리에스터', 'Cotton': '면', 'Spandex': '스판덱스', 'Nylon': '나일론',
    'Viscose Rayon': '레이온', 'Linen': '린넨', 'Silk': '실크', 'Wool': '울', 'Lyocell': '리오셀',
    'Acrylic': '아크릴', 'Metallic': '메탈사', 'Modal': '모달', 'Recycled Polyester': '리사이클 폴리에스터',
    'Recycled Nylon': '리사이클 나일론', 'Ramie': '라미', 'Thermoplastic Polyurethane': 'TPU',
    'Polyvinyl Chloride': 'PVC', 'Eethylene-vinyl Acetate': 'EVA', 'Organic Cotton': '오가닉 면',
    'Polyethylene': '폴리에틸렌', 'Cashmere': '캐시미어', 'Triacetate': '트리아세테이트',
    'Bamboo': '뱀부', 'Acetate': '아세테이트',
}
# 소재 필터에서 쓰는 큰 묶음
FIBER_GROUP = {
    '면': '면', '오가닉 면': '면', '폴리에스터': '폴리', '리사이클 폴리에스터': '폴리',
    '나일론': '나일론', '리사이클 나일론': '나일론', '레이온': '레이온·리오셀', '리오셀': '레이온·리오셀',
    '모달': '레이온·리오셀', '뱀부': '레이온·리오셀', '아세테이트': '레이온·리오셀', '트리아세테이트': '레이온·리오셀',
    '린넨': '린넨·라미', '라미': '린넨·라미', '실크': '실크', '울': '울·캐시미어', '캐시미어': '울·캐시미어',
    '아크릴': '기타', '메탈사': '기타', 'TPU': '기타', 'PVC': '기타', 'EVA': '기타', '폴리에틸렌': '기타',
    '스판덱스': '기타',
}
FIBER_ORDER = ['면', '린넨·라미', '레이온·리오셀', '실크', '울·캐시미어', '폴리', '나일론', '기타']

# 원단 이름(영문) 낱말 → 한국어. 긴 말부터 바꾼다.
NAME_KO = {
    'PU Coated (front)': 'PU코팅', 'PU Coated (back)': '뒷면 PU코팅',
    'Brushed (front)': '기모', 'Brushed (back)': '안기모', 'Brushed (doubled-sided)': '양면 기모',
    'Water Repellent': '발수', '4 Way Stretch': '4방 스판',
    'Tie Dyed Pattern': '타이다이', 'Animal Pattern': '애니멀', 'Other Checks': '체크',
    'Gingham Check': '깅엄 체크', 'Glen Check': '글렌 체크',
    'Yarn Dye': '선염', 'Cation Dye': '카치온', 'Pigment Dye': '피그먼트', 'Piece Dye': '후염',
    'Metallic Yarn': '메탈사', 'High Twist Yarn': '강연사', 'Fancy Yarn': '팬시사',
    'Woolen Yarn': '방모', 'Worsted Yarn': '소모', 'Dew Drop': '물방울',
    'Organic Cotton': '오가닉 면', 'Recycled Polyester': '리사이클 폴리', 'Recycled Nylon': '리사이클 나일론',
    'Recycled Polyester-blend': '리사이클 폴리혼방', 'Recycled Nylon-blend': '리사이클 나일론혼방',
    'Viscose Rayon-blend': '레이온혼방', 'Viscose Rayon': '레이온',
    **{k: v for k, v in TYPE_KO.items() if ' ' in k},
    'Polyester-blend': '폴리혼방', 'Cotton-blend': '면혼방', 'Nylon-blend': '나일론혼방',
    'Rayon-blend': '레이온혼방', 'Viscose-blend': '레이온혼방', 'Linen-blend': '린넨혼방',
    'Silk-blend': '실크혼방', 'Wool-blend': '울혼방', 'Lyocell-blend': '리오셀혼방', 'Modal-blend': '모달혼방',
    'Acrylic-blend': '아크릴혼방', 'Ramie-blend': '라미혼방', 'Cashmere-blend': '캐시미어혼방',
    'Triacetate-blend': '트리아세테이트혼방', 'Bamboo-blend': '뱀부혼방', 'Acetate-blend': '아세테이트혼방',
    'TPU-blend': 'TPU혼방', 'EVA-blend': 'EVA혼방',
    'Polyester': '폴리', 'Cotton': '면', 'Nylon': '나일론', 'Viscose': '레이온', 'Rayon': '레이온',
    'Linen': '린넨', 'Silk': '실크', 'Wool': '울', 'Acrylic': '아크릴', 'Polyethylene': '폴리에틸렌',
    'Recycled': '리사이클', 'Organic': '오가닉',
    'Stretch': '스판', 'Brushed': '기모', 'Enzyme': '바이오워싱', 'Washer': '워셔', 'Embroidery': '자수',
    'Metallic': '메탈릭', 'Foil': '포일', 'Sequin': '스팽글', 'Pleated': '플리츠', 'Embossed': '엠보',
    'Bonded': '본딩', 'Cire': '시레', 'Perforated': '펀칭', 'Crushed': '크러시', 'Burnout': '번아웃',
    'Laminated': '라미네이트', 'Milled': '축융', 'Slub': '슬럽', 'Boucle': '부클', 'Chenille': '셔닐',
    'Nap': '냅', 'Glitter': '글리터',
    'Stripes': '스트라이프', 'Floral': '꽃무늬', 'Plaid': '타탄 체크', 'Conversational': '그림 프린트',
    'Miscellaneous': '패턴', 'Geometric': '기하학', 'Dots': '도트', 'Diamond': '다이아', 'Check': '체크',
    'Herringbone': '헤링본', 'Abstract': '추상', 'Ethnical': '에스닉', 'Houndstooth': '하운드투스',
    'Chevron': '쉐브론', 'Wave': '웨이브', 'Paisley': '페이즐리', 'Damask': '다마스크', 'Ombre': '그라데이션',
    'Camouflage': '밀리터리', 'Cable': '케이블', 'Leaf': '나뭇잎', 'Splattered': '스플래터',
    **{k: v for k, v in TYPE_KO.items() if ' ' not in k},
    'Knit': '니트', 'Leather': '레더', 'Suede': '스웨이드', 'Vegan': '비건', 'Tulle': '튤',
    'Terry': '테리', 'Jersey': '저지',
}

PATTERN_KO = {
    'Solid': '무지', 'Stripes': '스트라이프', 'Floral': '꽃무늬', 'Other Checks': '체크', 'Plaid': '타탄 체크',
    'Conversational': '그림 프린트', 'Miscellaneous': '기타 무늬', 'Geometric': '기하학', 'Dots': '도트',
    'Animal Pattern': '애니멀', 'Diamond': '다이아', 'Gingham Check': '깅엄 체크', 'Herringbone': '헤링본',
    'Abstract': '추상', 'Ethnical': '에스닉', 'Houndstooth': '하운드투스', 'Chevron': '쉐브론',
    'Glen Check': '글렌 체크', 'Wave': '웨이브', 'Paisley': '페이즐리', 'Cable': '케이블',
    'Camouflage': '밀리터리', 'Damask': '다마스크', 'Leaf': '나뭇잎', 'Ombre': '그라데이션',
    'Splattered': '스플래터', 'Tie Dyed Pattern': '타이다이',
}
# 무늬 필터 묶음
PATTERN_GROUP = {
    '무지': '무지', '체크': '체크', '타탄 체크': '체크', '깅엄 체크': '체크', '글렌 체크': '체크',
    '하운드투스': '체크', '헤링본': '체크', '스트라이프': '스트라이프', '쉐브론': '스트라이프', '웨이브': '스트라이프',
    '꽃무늬': '꽃·자연', '나뭇잎': '꽃·자연', '페이즐리': '꽃·자연', '다마스크': '꽃·자연',
    '도트': '도트·기하학', '기하학': '도트·기하학', '다이아': '도트·기하학', '추상': '도트·기하학',
}
PATTERN_ORDER = ['무지', '체크', '스트라이프', '꽃·자연', '도트·기하학', '그림·기타']

USE_KO = {
    'Dresses': '원피스', 'Blouses': '블라우스', 'Shirts': '셔츠', 'Outer': '아우터', 'Partywear': '파티복',
    'Lining': '안감', 'Bridal': '웨딩', 'Suits': '정장', 'T-shirts': '티셔츠', 'Cargo Pants': '카고바지',
    'Trousers': '바지', 'Jeans': '청바지', 'Activewear': '운동복', 'Pajamas': '잠옷', 'Loungewear': '홈웨어',
    'Cardigans': '가디건', 'Nylon Shorts': '반바지', 'Windbreakers': '바람막이', 'Abaya': '롱 원피스',
    'Swimwear': '수영복', 'Sweatshirts': '맨투맨', 'Leggings': '레깅스', 'Raincoat': '우비', 'Coats': '코트',
    'Bomber Jacket': '항공 점퍼',
}
# 용도 필터 묶음
USE_GROUP = {
    '원피스': '원피스·블라우스', '블라우스': '원피스·블라우스', '롱 원피스': '원피스·블라우스',
    '셔츠': '셔츠·티셔츠', '티셔츠': '셔츠·티셔츠', '맨투맨': '셔츠·티셔츠', '가디건': '셔츠·티셔츠',
    '바지': '바지·청바지', '카고바지': '바지·청바지', '청바지': '바지·청바지', '반바지': '바지·청바지', '레깅스': '바지·청바지',
    '아우터': '아우터·코트', '코트': '아우터·코트', '바람막이': '아우터·코트', '항공 점퍼': '아우터·코트', '우비': '아우터·코트',
    '정장': '정장', '파티복': '파티·웨딩', '웨딩': '파티·웨딩',
    '운동복': '운동복·수영복', '수영복': '운동복·수영복', '잠옷': '잠옷·홈웨어', '홈웨어': '잠옷·홈웨어', '안감': '안감',
}
USE_ORDER = ['원피스·블라우스', '셔츠·티셔츠', '바지·청바지', '아우터·코트', '정장', '파티·웨딩', '운동복·수영복', '잠옷·홈웨어', '안감']

FINISH_KO = {
    'Enzyme': '바이오워싱', 'Brushed (front)': '기모', 'PU Coated (front)': 'PU코팅', 'Washer': '워셔',
    'Embroidery': '자수', 'Foil': '포일', 'Sequin': '스팽글', 'Milled': '축융', 'Pleated': '플리츠',
    'Embossed': '엠보', 'Water Repellent': '발수', 'Bonded': '본딩', 'Brushed (back)': '안기모',
    'Brushed (doubled-sided)': '양면 기모', 'Cire': '시레', 'Perforated': '펀칭', 'Crushed': '크러시',
    'Burnout': '번아웃', 'PU Coated (back)': '뒷면 PU코팅', 'Laminated': '라미네이트',
}
FUNC_KO = {
    'Quick Dry': '빨리 마름', 'Anti-Static': '정전기 방지', 'Water Repellent (Life)': '생활 발수',
    'UV Protection': '자외선 차단', 'Mechanical Stretch': '조직 신축', 'Windproof': '바람 막음',
    'Cool Touch': '냉감', 'Grin-through Reduction': '비침 줄임', 'Water Resistant': '생활 방수',
    '4 Way Stretch': '4방 스판',
}
EXTRA_KO = {  # 염색/기타특성
    'Crinkled': '구김 효과', 'Puckered': '오글오글한 표면', 'Ruffled': '러플', 'Scalloped': '물결 가장자리',
    'Cation Dye': '카치온 염색', 'Piece Dye': '후염', 'Pigment Dye': '피그먼트 염색', 'Printed': '날염',
    'Yarn Dye': '선염', 'Boucle': '부클사', 'Chenille': '셔닐사', 'Fancy Yarn': '팬시사', 'High Twist Yarn': '강연사',
    'Metallic Yarn': '메탈사', 'Nap': '냅(잔털)', 'Slub': '슬럽사', 'Woolen Yarn': '방모사', 'Worsted Yarn': '소모사',
}
CARE_KO = {
    'Machine wash cold': '찬물 세탁기', 'Gentle': '약하게', 'Wash with similar colors': '비슷한 색끼리',
    'Wash separately': '따로 세탁', 'Hand wash only': '손세탁만', 'Dry clean only': '드라이클리닝만',
    'Do not wash': '물세탁 안 됨', 'Spot clean only': '부분 세탁만', 'Turn inside out before washing': '뒤집어 세탁',
    'Do not wring': '비틀어 짜지 않기', 'Do not rub': '문지르지 않기', 'Do not bleach': '표백제 안 됨',
    'Non-chlorine bleach when needed': '산소계 표백제만', 'for whites only': '흰색만',
    'Tumble dry normal low heat': '건조기 약하게', 'Do not tumble dry': '건조기 안 됨',
    'Line dry': '걸어서 말리기', 'Flat dry': '뉘어서 말리기',
    'Iron on low heat on reverse side if needed': '다림질은 뒷면 낮은 온도', 'Do not iron': '다림질 안 됨',
    'Do not dry clean': '드라이클리닝 안 됨',
}
COLOR_KO = {
    'Beige': '베이지', 'Black': '블랙', 'Blue': '블루', 'Brick': '벽돌색', 'Brown': '브라운', 'Camel': '카멜',
    'Charcoal': '차콜', 'Cyan': '하늘색', 'Deep Green': '딥그린', 'Dusty Pink': '인디핑크', 'Gold': '골드',
    'Gray': '그레이', 'Green': '그린', 'Ivory': '아이보리', 'Lavender': '라벤더', 'Magenta': '마젠타',
    'Navy': '네이비', 'Orange': '오렌지', 'Pale Blue': '연블루', 'Pale Green': '연그린', 'Pale Orange': '살구색',
    'Pale Pink': '연핑크', 'Pink': '핑크', 'Purple': '퍼플', 'Red': '레드', 'Silver': '실버',
    'Transparent': '투명', 'Turquoise': '터키블루', 'White': '화이트', 'Wine': '와인', 'Yellow': '옐로',
}

# 첫 화면 종류 칩 (한 원단은 한 종류에만)
CATEGORIES = [
    ('cotton', '면·데님'),
    ('natural', '린넨·레이온·울'),
    ('synthetic', '폴리·나일론'),
    ('knit', '니트·다이마루'),
    ('sheer', '레이스·쉬폰'),
    ('special', '가죽·코팅'),
]
SHEER_TYPES = {'Lace', 'Embellished Tulle', 'Crochet', 'Organza', 'Chiffon', 'Voile', 'Georgette', 'Eyelet'}
NATURAL = {'린넨', '라미', '레이온', '리오셀', '모달', '실크', '울', '캐시미어', '뱀부', '아세테이트', '트리아세테이트'}

# 가상 가게 5곳 (서문시장 2지구·4지구에 있다고 가정한 시연용 가게)
STORES = [
    {'id': 'K1', 'name': '결고운니트', 'place': '서문시장 2지구 1층', 'specialty': '니트·다이마루',
     'intro': '다이마루·골지·쭈리부터 뽀글이까지, 티셔츠와 겨울 옷 니트 원단'},
    {'id': 'K2', 'name': '은사레이스', 'place': '서문시장 4지구 2층', 'specialty': '레이스·드레스 원단',
     'intro': '레이스·튤·오간자·새틴, 파티복과 웨딩 드레스용 하늘하늘한 원단'},
    {'id': 'K3', 'name': '무명상회', 'place': '서문시장 2지구 지하 1층', 'specialty': '면·린넨 자연 소재',
     'intro': '면 평직·트윌·데님·골덴과 린넨·레이온, 셔츠와 원피스용 자연 소재'},
    {'id': 'K4', 'name': '바람결텍스', 'place': '서문시장 4지구 1층', 'specialty': '기능성·아웃도어',
     'intro': '나일론·폴리 립스탑과 코팅·비건 레더, 바람막이와 가방용 기능성 원단'},
    {'id': 'K5', 'name': '모직당', 'place': '서문시장 2지구 2층', 'specialty': '정장·코트지',
     'intro': '자카드·도비·트위드·체크, 정장과 코트·바지용 도톰한 원단'},
]


def split_list(v, sep=','):
    if pd.isna(v) or str(v).strip() == '':
        return []
    return [x.strip() for x in str(v).split(sep) if x.strip()]


def parse_fibers(v):
    out = []
    for part in split_list(v):
        m = re.match(r'(.+?)\s+(\d+(?:\.\d+)?)%', part)
        if m:
            out.append((m.group(1).strip(), float(m.group(2))))
    return out


def ko_name(en):
    s = en
    leftover = []
    for k in sorted(NAME_KO, key=len, reverse=True):
        s = re.sub(r'(?<![A-Za-z])' + re.escape(k) + r'(?![A-Za-z])', '\0' + NAME_KO[k] + '\0', s)
    s = s.replace('\0', ' ')
    for w in re.findall(r'[A-Za-z][A-Za-z\-]*', s):
        if w not in ('PU', 'PVC', 'ITY', 'TPU', 'EVA'):
            leftover.append(w)
    return re.sub(r'\s+', ' ', s).strip(), leftover


def color_ko(name):
    if pd.isna(name):
        return ''
    return '/'.join(COLOR_KO.get(x.strip(), x.strip()) for x in str(name).split('/'))


def thickness_of(gsm):
    if gsm < 120:
        return '얇음'
    if gsm <= 250:
        return '보통'
    return '두꺼움'


def category_of(top, typ, fibers, finishes):
    if typ in SHEER_TYPES:
        return 'sheer'
    if top in ('Animal Alternatives', 'Non-Woven') or any('Coated' in f or 'Laminated' in f for f in finishes):
        return 'special'
    if top == 'Knit':
        return 'knit'
    main = FIBER_KO.get(fibers[0][0], '') if fibers else ''
    if main in ('면', '오가닉 면'):
        return 'cotton'
    if main in NATURAL:
        return 'natural'
    return 'synthetic'


def store_scores(r):
    """원단이 가게마다 얼마나 어울리는지 (높을수록 그 가게 원단)"""
    top, typ = r['top'], r['typeEn']
    fib = [FIBER_KO.get(n, n) for n, _ in r['fibersEn']]
    main = fib[0] if fib else ''
    uses = set(r['usesEn'])
    fin = ' '.join(r['finishesEn'])
    pat = set(r['patternsEn'])
    s = {k: 0.0 for k in ('K1', 'K2', 'K3', 'K4', 'K5')}
    # K1 니트
    if top == 'Knit' and typ not in SHEER_TYPES:
        s['K1'] += 10
    if uses & {'T-shirts', 'Sweatshirts', 'Cardigans', 'Leggings', 'Loungewear', 'Pajamas'}:
        s['K1'] += 2
    # K2 레이스·드레스
    if typ in SHEER_TYPES:
        s['K2'] += 10
    if typ in ('Satin', 'Charmeuse', 'Crepe Satin', 'Taffeta', 'Crepe', 'Velvet', 'Velveteen'):
        s['K2'] += 7
    if any(x in fin for x in ('Sequin', 'Embroidery', 'Foil')):
        s['K2'] += 4
    if uses & {'Bridal', 'Partywear'}:
        s['K2'] += 3
    if main in ('실크', '아세테이트', '트리아세테이트'):
        s['K2'] += 3
    # K3 면·자연 소재
    if top == 'Woven' and main in ('면', '오가닉 면', '린넨', '라미'):
        s['K3'] += 10
    elif top == 'Woven' and main in ('레이온', '리오셀', '모달', '뱀부'):
        s['K3'] += 6
    if typ in ('Denim', 'Corduroy', 'Gauze', 'Seersucker', 'Poplin', 'Oxford', 'Canvas', 'Chambray', 'Challis'):
        s['K3'] += 3
    if 'Enzyme' in fin:
        s['K3'] += 1
    # K4 기능성·아웃도어
    if main in ('나일론', '리사이클 나일론'):
        s['K4'] += 8
    if typ in ('Ripstop', 'Memory', 'Vegan Leather', 'Vegan Suede', 'PVC', 'Tyvek', 'Interlining') or top in ('Non-Woven', 'Animal Alternatives'):
        s['K4'] += 10
    if any(x in fin for x in ('Coated', 'Laminated', 'Water Repellent', 'Cire', 'Bonded')):
        s['K4'] += 5
    if uses & {'Windbreakers', 'Activewear', 'Cargo Pants', 'Raincoat', 'Nylon Shorts', 'Swimwear', 'Bomber Jacket'}:
        s['K4'] += 3
    if r['functionsEn']:
        s['K4'] += 3
    if top == 'Woven' and main in ('폴리에스터', '리사이클 폴리에스터') and typ in ('Plain Weave', 'Twill'):
        s['K4'] += 3
    # K5 정장·코트지
    if typ in ('Jacquard', 'Clip Jacquard', 'Dobby', 'Tweed', 'Flannel', 'Melton', 'Double Weave', 'Ottoman'):
        s['K5'] += 9
    if typ == 'Twill' and main not in ('면', '오가닉 면'):
        s['K5'] += 5
    if main in ('울', '캐시미어', '아크릴'):
        s['K5'] += 5
    if uses & {'Suits', 'Trousers', 'Coats'}:
        s['K5'] += 3
    if pat & {'Plaid', 'Other Checks', 'Glen Check', 'Houndstooth', 'Herringbone', 'Gingham Check'}:
        s['K5'] += 3
    if 'Milled' in fin:
        s['K5'] += 2
    return s


def read_db():
    """데이터베이스의 보이는 원단(QL-)과 가게. 공개 열쇠로 읽기만 한다"""
    conf = (OUT / 'js' / 'kj-config.js').read_text(encoding='utf-8')
    url = re.search(r"supabaseUrl:\s*'([^']+)'", conf).group(1).rstrip('/')
    key = re.search(r"supabaseKey:\s*'([^']+)'", conf).group(1)

    def get(path):
        req = urllib.request.Request(f'{url}/rest/v1/{path}', headers={'apikey': key, 'Authorization': f'Bearer {key}'})
        with urllib.request.urlopen(req, timeout=60) as res:
            return json.loads(res.read().decode('utf-8'))

    products = [r for r in get('products?select=*&status=eq.visible&limit=5000') if str(r['id']).startswith('QL-')]
    stores = get('stores?select=*&order=id')
    return products, stores


def db_stores(stores, products):
    """데이터베이스 가게를 사이트 가게 칸 모양으로. 위치는 데이터베이스에 없어 '서문시장'만 쓴다"""
    used = {r['store_id'] for r in products}
    return [{'id': s['id'], 'name': s['name'], 'place': '서문시장', 'specialty': s.get('intro') or '',
             'intro': ''} for s in stores if s['id'] in used]


def main():
    db_rows = {}
    if DB_MODE:
        db_products, db_store_rows = read_db()
        db_rows = {r['id']: r for r in db_products}
        STORES[:] = db_stores(db_store_rows, db_products)
    df = pd.read_csv(SRC / '원단_목록.csv', encoding='utf-8-sig')
    color_files = sorted(SRC.glob('원단_컬러*.csv'))
    colors = pd.concat([pd.read_csv(f, encoding='utf-8-sig', usecols=['원단코드', '컬러번호', '컬러명', 'HEX', '상품유형'])
                        for f in color_files])
    colors = colors[colors['상품유형'] == 'actual_color']  # 가짜 줄(맞춤 염색·립 짝 등)은 뺀다
    if DB_MODE:
        df = df[df['원단코드'].isin(db_rows)]
        colors = colors[colors['원단코드'].isin(db_rows)]
        assert len(df) == len(db_rows), (len(df), len(db_rows))
    else:
        assert len(df) == 500, len(df)

    rows = []
    leftovers = set()
    palette = {}  # 색 이름 → HEX (같은 이름은 늘 같은 HEX)
    for _, r in df.iterrows():
        code = r['원단코드']
        top, *rest = str(r['원단종류']).split(' > ')
        typ = rest[-1] if rest else top
        fibers = parse_fibers(r['섬유구성'])
        nm, left = ko_name(str(r['원단명(영문)']))
        leftovers.update(left)
        cs = colors[colors['원단코드'] == code].sort_values('컬러번호')
        clist = []
        for _, c in cs.iterrows():
            hx = str(c['HEX']).split('/')[0] if not pd.isna(c['HEX']) else ''
            clist.append(color_ko(c['컬러명']))
            palette.setdefault(color_ko(c['컬러명']), hx)
        rows.append({
            'code': code, 'nameEn': r['원단명(영문)'], 'nameKo': nm, 'top': top, 'typeEn': typ,
            'fibersEn': fibers, 'patternsEn': split_list(r['패턴']), 'usesEn': split_list(r['추천용도']),
            'finishesEn': [x.split(' > ')[-1] for x in split_list(r['가공/후가공'])],
            'functionsEn': split_list(r['기능']), 'extrasEn': [x.split(' > ')[-1] for x in split_list(r['염색/기타특성'])],
            'careEn': [p.strip() for s in split_list(r['세탁 및 취급'], '/') for p in s.split(',') if p.strip()],
            'gsm': int(r['중량(gsm)']), 'widthIn': int(r['폭(inch)']),
            'thicknessMm': None if pd.isna(r['두께(mm)']) else float(r['두께(mm)']),
            'stretch': r['신축성'] == 'stretchable' or any(n == 'Spandex' for n, _ in fibers),
            'price': int(r['최저가(KRW/yd)']), 'swatch': bool(r['스와치 제공']), 'isNew': bool(r['신규입고']),
            'origin': r['출고국가'], 'colors': clist, 'colorCount': int(r['컬러 수']),
            'url': r['상세페이지 URL'],
        })
    if leftovers:
        print('번역 못 한 낱말:', sorted(leftovers))

    if DB_MODE:
        # ── 데이터베이스 가게 그대로 ──
        owner = {i: db_rows[r['code']]['store_id'] for i, r in enumerate(rows)}
    else:
        # ── 가게 5곳에 100개씩: 가장 잘 맞는 짝부터 채운다 ──
        pairs = []
        for i, r in enumerate(rows):
            for sid, sc in store_scores(r).items():
                pairs.append((sc, i, sid))
        pairs.sort(key=lambda x: (-x[0], x[1], x[2]))
        room = {s['id']: PER_STORE for s in STORES}
        owner = {}
        for sc, i, sid in pairs:
            if i in owner or room[sid] == 0:
                continue
            owner[i] = sid
            room[sid] -= 1
        assert len(owner) == 500 and all(v == 0 for v in room.values()), room

    # ── 사진 줄이기 ──
    img_dir = OUT / 'images' / 'fabrics'
    img_dir.mkdir(parents=True, exist_ok=True)
    if DB_MODE:
        keep = {f"{r['code']}.jpg" for r in rows}
        for old in img_dir.glob('*.jpg'):
            if old.name not in keep:
                old.unlink()
    for r in rows:
        src = SRC / 'images' / f"{r['code']}.jpg"
        dst = img_dir / f"{r['code']}.jpg"
        im = Image.open(src).convert('RGB')
        im.thumbnail((IMG_SIZE, IMG_SIZE), Image.LANCZOS)
        im.save(dst, 'JPEG', quality=70, optimize=True, progressive=True)

    # ── 웹사이트 자료 ──
    fabrics = []
    per_store_seq = {s['id']: 0 for s in STORES}
    for i, r in enumerate(rows):
        sid = owner[i]
        per_store_seq[sid] += 1
        fib_ko = [(FIBER_KO.get(n, n), p) for n, p in r['fibersEn']]
        blend = ' · '.join(f"{n} {p:g}%" for n, p in fib_ko)
        fiber_groups = []
        for n, p in fib_ko:
            g = FIBER_GROUP.get(n, '기타')
            if g == '기타' and n == '스판덱스':
                continue
            if g not in fiber_groups:
                fiber_groups.append(g)
        patterns = [PATTERN_KO.get(p, p) for p in r['patternsEn']]
        pattern_groups = []
        for p in patterns or ['무지']:
            g = PATTERN_GROUP.get(p, '그림·기타')
            if g not in pattern_groups:
                pattern_groups.append(g)
        uses = [USE_KO.get(u, u) for u in r['usesEn']]
        use_groups = []
        for u in uses:
            g = USE_GROUP.get(u)
            if g and g not in use_groups:
                use_groups.append(g)
        width_cm = round(r['widthIn'] * 2.54)
        type_ko = TYPE_KO.get(r['typeEn'], r['typeEn'])
        n_colors = len(r['colors']) or r['colorCount']
        name = r['nameKo'] + (f' {n_colors}색' if n_colors > 1 else '')
        db = db_rows.get(r['code'])
        if db:
            # 장바구니·주문에 나오는 이름·가격과 같게 데이터베이스 값을 쓴다
            name = db['name']
            r['price'] = int(float(db['price_per_ma']))
            width_cm = int(float(db['width_cm'])) if db.get('width_cm') else width_cm
        first_colors = ', '.join(dict.fromkeys(c for c in r['colors'][:3] if c))
        fabrics.append({
            'id': r['code'],
            'storeId': sid,
            'category': category_of(r['top'], r['typeEn'], r['fibersEn'], r['finishesEn']),
            'name': name,
            'nameEn': r['nameEn'],
            'kind': f"{TOP_KO.get(r['top'], r['top'])} · {type_ko}",
            'blend': blend,
            'fibers': fiber_groups,
            'widthCm': width_cm,
            'gsm': r['gsm'],
            'thicknessMm': r['thicknessMm'],
            'thickness': thickness_of(r['gsm']),
            'stretch': r['stretch'],
            'patterns': patterns or ['무지'],
            'patternGroups': pattern_groups,
            'uses': uses,
            'useGroups': use_groups,
            'finishes': [FINISH_KO.get(x, x) for x in r['finishesEn']],
            'functions': [FUNC_KO.get(x, x) for x in r['functionsEn']],
            'features': [EXTRA_KO.get(x, x) for x in r['extrasEn'] if x != 'Piece Dye'],
            'care': list(dict.fromkeys(CARE_KO.get(x, x) for x in r['careEn'])),
            'price': r['price'],
            'swatch': r['swatch'],
            'isNew': r['isNew'],
            'origin': '국내 생산' if r['origin'] == 'KR' else '중국 생산',
            'colors': r['colors'],
            'image': f"images/fabrics/{r['code']}.jpg",
            'alt': f"{type_ko} 원단 사진" + (f" ({first_colors} 등)" if first_colors else ''),
            'sourceUrl': r['url'],
            **({'dbColor': db.get('color') or '', 'minMa': float(db['min_ma']), 'sellUnitMa': float(db['sell_unit_ma'])} if db else {}),
        })

    # 추천순: 가게를 번갈아 가며 (한 가게 원단만 몰려 보이지 않게)
    by_store = {s['id']: [f for f in fabrics if f['storeId'] == s['id']] for s in STORES}
    order = []
    for k in range(max(len(v) for v in by_store.values())):
        for s in STORES:
            if k < len(by_store[s['id']]):
                order.append(by_store[s['id']][k])
    for rank, f in enumerate(order):
        f['rank'] = rank

    cats = [{'id': 'all', 'label': '전체 원단', 'count': len(order)}]
    for cid, label in CATEGORIES:
        cats.append({'id': cid, 'label': label, 'count': sum(f['category'] == cid for f in order)})

    def facet(key, order_list):
        seen = {}
        for f in order:
            for v in f[key]:
                seen[v] = seen.get(v, 0) + 1
        return [{'value': v, 'count': seen[v]} for v in order_list if v in seen]

    stores = []
    for s in STORES:
        fs = by_store[s['id']]
        intro = s['intro']
        if DB_MODE and not intro:
            kinds = {}
            for f in fs:
                k = f['kind'].split(' · ')[-1]
                kinds[k] = kinds.get(k, 0) + 1
            top = [k for k, _ in sorted(kinds.items(), key=lambda x: -x[1])[:4]]
            intro = '·'.join(top) + ' 등' if top else ''
        stores.append({**s, 'intro': intro, 'count': len(fs), 'minPrice': min(f['price'] for f in fs),
                       'cover': [f['image'] for f in fs[:4]]})

    out = {
        'about': (('데이터베이스(Supabase products 표)에 들어 있는 원단 %d개와 가게를 그대로 쓴 자료. '
                   '가게·이름·가격·폭·최소 주문은 데이터베이스 값(장바구니·주문과 같음), 색·무늬·용도 같은 사양과 사진은 '
                   '원단 실제데이터(SWATCHON 공개 카탈로그, 2026-12-11 수집). 가게는 시연용 가상 가게.') % len(order)
                  if DB_MODE else
                  ('원단 실제데이터 500개(SWATCHON 공개 카탈로그에서 무작위로 뽑음, 2026-12-11 수집)를 '
                   '가상 가게 5곳에 100개씩 나눈 시연용 자료. 원단 사양·색·가격(야드당 최저가 = 1마 가격으로 표시)은 실제 값, '
                   '가게 이름·위치는 가상.')),
        'source': 'SWATCHON (https://www.swatchon.com/fabric)',
        'builtAt': date.today().isoformat(),
        'categories': cats,
        'facets': {
            'fibers': facet('fibers', FIBER_ORDER),
            'patternGroups': facet('patternGroups', PATTERN_ORDER),
            'useGroups': facet('useGroups', USE_ORDER),
        },
        'stores': stores,
        'palette': palette,
        'fabrics': order,
    }
    (OUT / 'data').mkdir(exist_ok=True)
    path = OUT / 'data' / 'catalog.json'
    path.write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print('저장:', path, f'{path.stat().st_size / 1024:.0f}KB')
    print('가게별:', {s['id']: s['count'] for s in stores})
    print('종류별:', {c['id']: c['count'] for c in cats})
    for s in STORES:
        fs = by_store[s['id']]
        kinds = {}
        for f in fs:
            kinds[f['category']] = kinds.get(f['category'], 0) + 1
        print(s['name'], kinds)


if __name__ == '__main__':
    main()
