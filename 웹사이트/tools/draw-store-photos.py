# 가게 기본 그림 그리기 (2026-12-15 사용자 요청: 사장님이 사진을 안 넣은 가게는 기본 원단 가게 그림)
#   선반·두루마리·걸어 둔 원단에 그 가게의 실제 원단 사진을 입힌다. 사람·글씨·상표 없음. AI 사진이 아님.
#   결과: images/stores/S01.jpg … S05.jpg, 그리고 목록에 없는 가게용 default.jpg (1200x750)
# 실행: 저장소 폴더에서 python 웹사이트/tools/draw-store-photos.py   (Pillow 와 윈도우 Edge 필요)
import colorsys
import json
import random
import subprocess
import tempfile
import time
from pathlib import Path
from PIL import Image, ImageOps

SITE = Path(__file__).resolve().parents[1]
OUT = SITE / 'images' / 'stores'
CLEAN = SITE.parent / '자동 이미지 생성 에이전트' / 'data' / 'photo-fabrics'  # 자·손이 안 보이게 잘라 둔 원단 조각
EDGE = next(p for p in (Path(r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'), Path(r'C:\Program Files\Microsoft\Edge\Application\msedge.exe')) if p.exists())
W, H = 1200, 750
# 가게마다 차양 색과 벽 색
LOOK = {
    'S01': ('#7fa3b5', '#f3ece0'), 'S02': ('#a08a5f', '#f1ebdd'), 'S03': ('#4b5a4a', '#ebe4d6'),
    'S04': ('#8b7a99', '#f2ecea'), 'S05': ('#a3483a', '#f3e9dc'), 'default': ('#b4552c', '#f4ecdf'),
}


def tone(f):
    r, g, b = Image.open(CLEAN / f'{f["id"]}.jpg').convert('RGB').resize((1, 1), Image.BOX).getpixel((0, 0))
    h, l, s = colorsys.rgb_to_hls(r / 255, g / 255, b / 255)
    return (round(h * 8) if s > .12 else -1, l)


def choose(fabrics, n, rnd):
    """색이 고루 섞이게: 색 묶음마다 하나씩 돌아가며"""
    groups = {}
    for f in fabrics:
        groups.setdefault(tone(f)[0], []).append(f)
    for g in groups.values():
        rnd.shuffle(g)
    out = []
    while len(out) < n:
        for g in list(groups.values()):
            if g and len(out) < n:
                out.append(g.pop())
    return out


def tile(f, tmp):
    """이어 붙여도 금이 안 보이게 거울처럼 뒤집어 네 장을 붙인다"""
    out = Path(tmp) / f'{f["id"]}.jpg'
    if not out.exists():
        a = Image.open(CLEAN / f'{f["id"]}.jpg').convert('RGB').resize((200, 200), Image.LANCZOS)
        im = Image.new('RGB', (400, 400))
        im.paste(a, (0, 0))
        im.paste(ImageOps.mirror(a), (200, 0))
        im.paste(ImageOps.flip(im.crop((0, 0, 400, 200))), (0, 200))
        im.save(out, quality=92)
    return out.as_uri()


def svg(fabrics, awning, wall, rnd, tmp):
    defs, body = [], []
    ids = iter(range(10_000))

    def tex(f, size):
        i = f't{next(ids)}'
        defs.append(f'<pattern id="{i}" width="{size}" height="{size}" patternUnits="userSpaceOnUse"><image href="{tile(f, tmp)}" width="{size}" height="{size}" preserveAspectRatio="xMidYMid slice"/></pattern>')
        return f'url(#{i})'

    it = iter(fabrics * 4)
    rect = lambda x, y, w, h, fill, r=0, extra='': f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}" rx="{r}" fill="{fill}" {extra}/>'
    body.append(rect(0, 0, W, H, wall) + rect(0, 0, W, H, 'url(#light)'))

    # 가운데 나무 선반 3칸 × 3줄, 개어 둔 원단
    x0, x1, y0, rows, rh = 318, 882, 176, 3, 132
    body.append(rect(x0 - 16, y0 - 16, x1 - x0 + 32, rows * rh + 32, 'url(#wood)', 4, 'filter="url(#drop)"'))
    cw = (x1 - x0 - 24) / 3
    for r in range(rows):
        for c in range(3):
            cx, cy = x0 + c * (cw + 12), y0 + r * rh
            body.append(rect(cx, cy, cw, rh - 12, '#5b4330') + rect(cx, cy, cw, rh - 12, 'url(#deep)'))
            n = rnd.choice([4, 5])
            fh = 21
            for k in range(n):
                fw = cw - 22 - rnd.randint(0, 10)
                fx, fy = cx + 10 + rnd.randint(0, 6), cy + rh - 12 - (k + 1) * fh
                body.append(rect(fx, fy, fw, fh - 1.5, tex(next(it), 120), 8) + rect(fx, fy, fw, fh - 1.5, 'url(#fold)', 8)
                            + f'<path d="M{fx + 12:.1f} {fy + fh / 2:.1f}H{fx + fw - 4:.1f}" stroke="#000" stroke-opacity=".2" stroke-width="1.2"/>')

    # 왼쪽: 세워 둔 원단 두루마리
    for k in range(6):
        bw, bh = 44, rnd.randint(292, 372)
        bx, by = 22 + k * 45, 596 - bh
        body.append(f'<g filter="url(#drop)">' + rect(bx, by, bw, bh, tex(next(it), 150), 7) + rect(bx, by, bw, bh, 'url(#roll)', 7)
                    + f'<ellipse cx="{bx + bw / 2}" cy="{by + 5}" rx="{bw / 2}" ry="9" fill="#efe5d5"/><ellipse cx="{bx + bw / 2}" cy="{by + 5}" rx="{bw / 2}" ry="9" fill="none" stroke="#000" stroke-opacity=".18"/>'
                    + f'<ellipse cx="{bx + bw / 2}" cy="{by + 5}" rx="8" ry="3.6" fill="#8a6a48"/></g>')

    # 오른쪽: 봉에 걸어 둔 원단
    body.append(rect(908, 178, 274, 9, '#7a5a3c', 4, 'filter="url(#drop)"'))
    for k in range(3):
        hx, hw, hb = 916 + k * 88, 82, rnd.randint(500, 560)
        p = f'M{hx} 184H{hx + hw}C{hx + hw - 5} 300 {hx + hw + 5} 420 {hx + hw} {hb}q{-hw / 8} 9 {-hw / 4} 0t{-hw / 4} 0t{-hw / 4} 0t{-hw / 4} 0C{hx - 5} 420 {hx + 5} 300 {hx} 184Z'
        body.append(f'<g filter="url(#drop)"><path d="{p}" fill="{tex(next(it), 170)}"/><path d="{p}" fill="url(#drape)"/></g>')

    # 앞 계산대와 그 위의 원단
    body.append(rect(0, 592, W, 26, '#c79a69') + rect(0, 592, W, 5, '#fff', 0, 'opacity=".3"') + rect(0, 618, W, 132, 'url(#counter)'))
    for x in range(0, W, 150):
        body.append(f'<path d="M{x} 618V750" stroke="#000" stroke-opacity=".13" stroke-width="2"/>')
    cloth = tex(next(it), 190)
    p = 'M430 584H770L796 602C792 640 800 662 790 690q-24 12 -48 0t-48 0t-48 0t-48 0t-48 0t-48 0t-48 0t-48 0C398 662 408 640 404 602Z'
    body.append(f'<g filter="url(#drop)"><path d="{p}" fill="{cloth}"/><path d="M404 602H796C792 640 800 662 790 690q-24 12 -48 0t-48 0t-48 0t-48 0t-48 0t-48 0t-48 0t-48 0C398 662 408 640 404 602Z" fill="url(#drape)"/><path d="M430 584H770L796 602H404Z" fill="#fff" opacity=".16"/></g>')
    # 작은 원단 더미와 실패
    for k in range(4):
        body.append(rect(908, 570 - k * 20, 136, 19, tex(next(it), 110), 8) + rect(908, 570 - k * 20, 136, 19, 'url(#fold)', 8))
    for k, col in enumerate(['#a3483a', '#e3c27c', '#5f7d73', '#efe5d5']):
        sx = 1068 + k * 30
        body.append(rect(sx, 560, 20, 5, '#8a6a48', 2) + rect(sx + 2, 565, 16, 22, col, 2) + rect(sx + 2, 565, 16, 22, 'url(#roll)', 2) + rect(sx, 587, 20, 5, '#8a6a48', 2))

    # 위 차양과 등
    sw = W / 16
    for k in range(16):
        col = awning if k % 2 == 0 else '#fbf6ee'
        body.append(f'<path d="M{k * sw:.1f} 0h{sw:.1f}v92a{sw / 2:.1f} 26 0 0 1 {-sw:.1f} 0Z" fill="{col}"/>')
    body.append(rect(0, 0, W, 120, 'url(#awn)'))
    for x in (318, 600, 882):
        body.append(f'<circle cx="{x}" cy="156" r="120" fill="url(#glow)"/><path d="M{x} 92V132" stroke="#4a3626" stroke-width="3"/><path d="M{x - 24} 152a24 22 0 0 1 48 0Z" fill="#4a3626"/><ellipse cx="{x}" cy="153" rx="13" ry="6" fill="#fff3cf"/>')
    body.append(rect(0, 0, W, H, 'url(#vig)'))
    g = lambda i, stops, d='x1="0" y1="0" x2="0" y2="1"': f'<linearGradient id="{i}" {d}>' + ''.join(f'<stop offset="{o}" stop-color="{c}" stop-opacity="{a}"/>' for o, c, a in stops) + '</linearGradient>'
    across = 'x1="0" y1="0" x2="1" y2="0"'
    waves = [(k / 8, '#000' if k % 2 == 0 else '#fff', .26 if k % 2 == 0 else .16) for k in range(9)]
    defs += [
        g('wood', [(0, '#a97c50', 1), (1, '#8a6240', 1)]), g('counter', [(0, '#a87a4e', 1), (1, '#7c573a', 1)]),
        g('deep', [(0, '#000', .45), (.5, '#000', .1), (1, '#000', 0)]), g('fold', [(0, '#fff', .28), (.45, '#fff', 0), (1, '#000', .36)]),
        g('roll', [(0, '#000', .38), (.3, '#fff', .2), (.55, '#fff', 0), (1, '#000', .42)], across), g('drape', waves, across),
        g('awn', [(0, '#000', .2), (.6, '#000', 0), (1, '#000', .12)]),
        '<radialGradient id="glow"><stop offset="0" stop-color="#ffe9b0" stop-opacity=".75"/><stop offset="1" stop-color="#ffe9b0" stop-opacity="0"/></radialGradient>',
        '<radialGradient id="light" cx=".5" cy=".25" r=".8"><stop offset="0" stop-color="#fff" stop-opacity=".5"/><stop offset="1" stop-color="#8a6a48" stop-opacity=".25"/></radialGradient>',
        '<radialGradient id="vig" cx=".5" cy=".5" r=".75"><stop offset=".6" stop-color="#3a2413" stop-opacity="0"/><stop offset="1" stop-color="#3a2413" stop-opacity=".28"/></radialGradient>',
        '<filter id="drop" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="5" stdDeviation="5" flood-color="#2b1a0c" flood-opacity=".35"/></filter>',
    ]
    return f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}"><defs>{"".join(defs)}</defs>{"".join(body)}</svg>'


def main():
    catalog = json.loads((SITE / 'data' / 'catalog.json').read_text(encoding='utf-8'))
    OUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        for sid, (awning, wall) in LOOK.items():
            rnd = random.Random(sid)
            mine = [f for f in catalog['fabrics'] if (sid == 'default' or f['storeId'] == sid) and (CLEAN / f'{f["id"]}.jpg').exists()]
            html = Path(tmp) / f'{sid}.html'
            html.write_text('<!doctype html><meta charset="utf-8"><style>body{margin:0}svg{display:block}</style>' + svg(choose(mine, 56, rnd), awning, wall, rnd, tmp), encoding='utf-8')
            png = Path(tmp) / f'{sid}.png'
            subprocess.run([str(EDGE), '--headless=new', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files', f'--user-data-dir={Path(tmp) / "edge"}', f'--window-size={W},{H}',
                            '--virtual-time-budget=8000', f'--screenshot={png}', html.as_uri()], check=True, capture_output=True, timeout=90)
            for _ in range(60):  # Edge 는 먼저 끝났다고 하고 조금 뒤에 그림을 쓴다
                if png.exists() and png.stat().st_size:
                    break
                time.sleep(.5)
            time.sleep(.5)
            Image.open(png).convert('RGB').crop((0, 0, W, H)).save(OUT / f'{sid}.jpg', quality=84)
            print(sid)


if __name__ == '__main__':
    main()
