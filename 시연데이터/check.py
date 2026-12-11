"""시연 데이터 점검과 예시 견적 계산.

실행: python3 시연데이터/check.py
- 칸·값 형식을 점검하고, 견적 에이전트 기획 6장 계산 규칙으로 시연 시나리오 견적을 계산해 보여 준다.
- 모든 값은 시연용 가상 데이터다.
"""
import json
import math
from pathlib import Path

D = Path(__file__).parent
products = json.loads((D / "products.json").read_text())
stores = json.loads((D / "stores.json").read_text())
rules = json.loads((D / "rules.json").read_text())
banner = json.loads((D / "banner_conditions.json").read_text())

MARGIN, CM_PER_MA = 0.10, 90
THICK = {"얇음", "보통", "두꺼움"}
USES = {"아기 옷", "옷", "소품", "가방", "커튼", "침구"}

# ---------- 점검 ----------
errors = []
store_ids = {s["id"] for s in stores}
seen = set()
for p in products:
    pid = p["id"]
    if pid in seen:
        errors.append(f"{pid}: id 중복")
    seen.add(pid)
    if p["storeId"] not in store_ids:
        errors.append(f"{pid}: 없는 가게 {p['storeId']}")
    if p["thickness"] not in THICK:
        errors.append(f"{pid}: 두께 값 {p['thickness']}")
    if not set(p["uses"]) <= USES:
        errors.append(f"{pid}: 모르는 용도 {set(p['uses']) - USES}")
    if (p["sellUnitMa"] * 2) % 1:
        errors.append(f"{pid}: 판매 단위는 0.5마 단위여야 함")
    if p["minMa"] < p["sellUnitMa"]:
        errors.append(f"{pid}: 최소 판매 단위가 판매 단위보다 작음")
    if not all(isinstance(p[k], (int, float)) and p[k] > 0 for k in ("widthCm", "sellUnitMa", "minMa", "pricePerMa")):
        errors.append(f"{pid}: 숫자 칸 오류")

print(f"가게 {len(stores)}곳, 상품 {len(products)}개, 오류 {len(errors)}개")
for e in errors:
    print("  ✗", e)


# ---------- 계산 (기획 6장) ----------
def need_cm(item_type, item, p, **x):
    if item_type == "clothes":
        row = rules["clothes"][item]["table"].get(str(x["size"]), {})
        cm = row.get(str(p["widthCm"]))
        return None if cm is None else cm * x["count"]
    if item_type == "flat":
        r = rules["flat"][item]
        w, h = x["w"] + r["seamCm"] * 2, x["h"] + r["seamCm"] * 2
        pieces = x["count"] * r["piecesPerItem"]
        per_row = p["widthCm"] // w
        if per_row == 0:
            return None
        return math.ceil(pieces / per_row) * h
    if item_type == "curtain":
        r = rules["curtain"][item]
        total_w = x["w"] * r["pleat10"][x["pleat"]] / 10
        panels = math.ceil(total_w / p["widthCm"])
        return panels * (x["h"] + r["topCm"] + r["bottomCm"])


def quote(item_type, item, pid, **x):
    p = next(q for q in products if q["id"] == pid)
    cm = need_cm(item_type, item, p, **x)
    if cm is None:
        return f"{pid} {p['name']}: 아직 계산할 수 없어요 (표에 없는 폭·사이즈)"
    need_ma = cm * (1 + MARGIN) / CM_PER_MA
    unit = p["sellUnitMa"]
    buy = math.ceil(round(need_ma / unit, 6)) * unit
    note = ""
    if buy < p["minMa"]:
        note = f" → 최소 {p['minMa']}마라 {p['minMa'] - buy:g}마 남아요"
        buy = p["minMa"]
    return (f"{pid} {p['name']} (폭 {p['widthCm']}cm): 필요 {cm:g}cm → 여유 포함 {need_ma:.2f}마"
            f" → 사야 할 양 {buy:g}마{note} → 예상 {buy * p['pricePerMa']:,.0f}원")


print("\n[시나리오 1] 90 사이즈 아기 원피스 1벌")
for pid in ("P001", "P002", "P004", "P005"):
    print("  ", quote("clothes", "아기 원피스", pid, size=90, count=1))
print("\n[시나리오 2] 완성 20×15cm 파우치 3개")
for pid in ("P007", "P008", "P009"):
    print("  ", quote("flat", "파우치", pid, w=20, h=15, count=3))
print("\n[시나리오 3] 창 가로 150 × 세로 200cm 커튼, 보통 주름")
for pid in ("P003", "P012", "P013"):
    print("  ", quote("curtain", "창문 커튼", pid, w=150, h=200, pleat="보통"))

# ---------- 원단 찾기 예시 (기획 8.5, 금액 없이) ----------
def find(material=None, thickness=None, use=None):
    return [p["id"] + " " + p["name"] for p in products
            if (material is None or p["material"] == material)
            and (thickness is None or p["thickness"] == thickness)
            and (use is None or use in p["uses"])]

print("\n[원단 찾기] 아기 옷 + 면 + 얇음 :", find("면", "얇음", "아기 옷"))
print("[원단 찾기] 커튼                 :", find(use="커튼"))

n = sum(len(v) for v in banner.values())
print(f"\n배너 조건 데이터 {n}건 (공휴일·계절·졸업입학·고정 주제·트렌드·많이 찾는 것)")
