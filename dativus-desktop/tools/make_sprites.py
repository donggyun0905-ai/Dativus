"""초록 배경 캐릭터 그림들을 앱용 스프라이트로 만든다.

    python tools/make_sprites.py <원본폴더> public/character

원본폴더에 필요한 파일 (모두 초록 #00FF00 배경):
  {Dati,Sadness,Yandere}-{default,blink,held,pat,hairmask}.png, quills.png
하는 일: 크로마키로 배경 제거, blink는 눈 부분만 default에 합성(어긋남 방지),
같은 크기/발 위치로 맞춰 360x640 WebP 저장, 머리카락 마스크로 흔들림 가중치(hair.png) 생성.
필요: pip install pillow numpy scipy
"""
import numpy as np, sys, os
from PIL import Image, ImageFilter
SRC, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)
W, H = 360, 640          # 2x of the 180x320 on-screen size

def load(p): return np.array(Image.open(p).convert('RGB')).astype(np.float32)

def key(rgb):
    r, g, b = rgb[...,0], rgb[...,1], rgb[...,2]
    spill = g - np.maximum(r, b)
    a = np.clip(1 - (spill - 25) / 70, 0, 1)
    out = rgb.copy()
    out[...,1] = np.where(spill > 0, np.maximum(r, b), g)  # 초록 번짐 제거
    rgba = np.dstack([out, a * 255]).clip(0, 255).astype(np.uint8)
    im = Image.fromarray(rgba, 'RGBA')
    # shrink alpha 1px to kill green fringe
    al = im.split()[3].filter(ImageFilter.MinFilter(3)).filter(ImageFilter.GaussianBlur(0.6))
    im.putalpha(al)
    return im

def blink_composite(dflt, blink):
    d = np.abs(dflt - blink).sum(2)
    h = dflt.shape[0]
    band = np.zeros_like(d, bool); band[int(h*0.05):int(h*0.30)] = True
    m = (d > 60) & band
    ys, xs = np.nonzero(m)
    # take the densest region: rows/cols percentiles to ignore stray hair noise
    y0, y1 = np.percentile(ys, [3, 97]).astype(int); x0, x1 = np.percentile(xs, [3, 97]).astype(int)
    pad = 12
    mask = np.zeros(d.shape, np.float32); mask[y0-pad:y1+pad, x0-pad:x1+pad] = 1
    mask = np.array(Image.fromarray((mask*255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(10))) / 255.0
    print('  blink box', (x0, y0, x1, y1))
    return dflt * (1 - mask[..., None]) + blink * mask[..., None]

def place(im, scale):
    bb = im.split()[3].point(lambda v: 255 if v > 20 else 0).getbbox()
    c = im.crop(bb)
    c = c.resize((max(1, round(c.width*scale)), max(1, round(c.height*scale))), Image.LANCZOS)
    canvas = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    x = (W - c.width) // 2; y = H - c.height - 4
    canvas.alpha_composite(c, (max(x, 0), max(y, 0)))
    return canvas

for p, tone in [('Dati', 'default'), ('Sadness', 'sad'), ('Yandere', 'yandere')]:
    print(p)
    d = load(f'{SRC}/{p}-default.png')
    frames = {'idle': d, 'blink': blink_composite(d, load(f'{SRC}/{p}-blink.png')),
              'held': load(f'{SRC}/{p}-held.png'), 'petted': load(f'{SRC}/{p}-pat.png')}
    keyed = {k: key(v) for k, v in frames.items()}
    bb = keyed['idle'].split()[3].point(lambda v: 255 if v > 20 else 0).getbbox()
    scale = min((H - 8) / (bb[3] - bb[1]), (W - 8) / (bb[2] - bb[0]))
    os.makedirs(f'{OUT}/{tone}', exist_ok=True)
    for k, im in keyed.items():
        place(im, scale).save(f'{OUT}/{tone}/{k}.webp', 'WEBP', quality=88, method=6)

# quills: three side by side
q = key(load(f'{SRC}/quills.png'))
a = np.array(q.split()[3]) > 20
cols = a.any(0); runs = []; s = None
for x, v in enumerate(cols):
    if v and s is None: s = x
    if not v and s is not None:
        if x - s > 40: runs.append((s, x))
        s = None
for (x0, x1), tone in zip(runs, ['default', 'sad', 'yandere']):
    c = q.crop((x0, 0, x1, q.height)); c = c.crop(c.split()[3].point(lambda v: 255 if v > 20 else 0).getbbox())
    c.thumbnail((200, 240), Image.LANCZOS); c.save(f'{OUT}/{tone}/pet.webp', 'WEBP', quality=88, method=6)
print('quills', len(runs))

# ── 머리카락 흔들림 가중치 ────────────────────────────────────────────
from scipy import ndimage
for p, tone in [('Dati', 'default'), ('Sadness', 'sad'), ('Yandere', 'yandere')]:
    m = np.array(Image.open(f'{SRC}/{p}-hairmask.png').convert('L')) > 128
    lab, n = ndimage.label(m)
    h = m.shape[0]
    keep = np.zeros_like(m)
    for i in range(1, n + 1):
        comp = lab == i
        if comp.sum() < 400: continue
        if np.nonzero(comp)[0].mean() > h * 0.55: continue    # stray bits on shoes/legs
        keep |= comp
    ys = np.nonzero(keep)[0]; top, bot = ys.min(), ys.max()
    root = top + (bot - top) * 0.25
    yy = np.arange(h)[:, None].astype(np.float32)
    grad = np.clip((yy - root) / max(bot - root, 1), 0, 1) ** 0.8
    soft = ndimage.grey_dilation(keep.astype(np.float32), size=(25, 25))
    soft = ndimage.gaussian_filter(soft, 14)
    weight = np.clip(soft * grad, 0, 1)
    # same crop/scale as the idle sprite, then down to 1x
    idle = key(load(f'{SRC}/{p}-default.png'))
    bb = idle.split()[3].point(lambda v: 255 if v > 20 else 0).getbbox()
    scale = min((H - 8) / (bb[3] - bb[1]), (W - 8) / (bb[2] - bb[0]))
    wim = Image.fromarray((weight * 255).astype(np.uint8), 'L').convert('RGBA')
    wim.putalpha(idle.split()[3].point(lambda v: 255))  # carry full alpha so place() uses idle bbox
    c = wim.crop(bb); c = c.resize((round(c.width*scale), round(c.height*scale)), Image.LANCZOS)
    canvas = Image.new('L', (W, H), 0)
    canvas.paste(c.convert('L'), ((W - c.width) // 2, H - c.height - 4))
    canvas.resize((W // 2, H // 2), Image.LANCZOS).save(f'{OUT}/{tone}/hair.png', optimize=True)
    print('hair', tone, n)
