# Нарезка Codex-спрайта прелоадера: 6 кадров «кот гонится за клубком» + полоса земли.
# Кадры выравниваются по клубку (он катится на месте), белый фон → прозрачность (flood fill от краёв,
# поэтому белая грудка кота остаётся непрозрачной).
import sys, numpy as np
from PIL import Image
from scipy import ndimage as nd

src, ground_src, out_sprite, out_ground = sys.argv[1:5]
im = np.asarray(Image.open(src).convert('RGB')).astype(np.int16)
H, W, _ = im.shape
mn = im.min(2)

def bg_mask(mn, thr=228):
    light = mn > thr
    lab, _ = nd.label(light)
    border = set(np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))) - {0}
    return np.isin(lab, list(border))

bg = bg_mask(mn)
fg = ~bg
r, g, b = im[..., 0], im[..., 1], im[..., 2]
red = (r > 120) & (r - g > 70) & (r - b > 60) & (g < 130)
# 6 клубков — самые крупные «толстые» красные пятна (нитка тонкая и после открытия исчезает)
balls_m = nd.binary_opening(nd.binary_fill_holes(nd.binary_closing(red, iterations=4)), iterations=8)
lab, n = nd.label(balls_m)
sizes = nd.sum(balls_m, lab, range(1, n + 1))
ids = np.argsort(sizes)[::-1][:6] + 1
balls = []
for i in ids:
    by, bx = np.where(lab == i)
    balls.append((bx.min(), bx.max(), by.max()))
balls.sort()
print('balls', balls)
# каждая связная часть рисунка — к первому клубку справа от её центра
clab, cn = nd.label(fg, structure=np.ones((3, 3)))
cent = nd.center_of_mass(fg, clab, range(1, cn + 1))
owner = np.zeros(cn + 1, np.int16) - 1
for k, (cy, cx) in enumerate(cent, 1):
    for j, (bx0, bx1, _) in enumerate(balls):
        if cx <= bx1 + 4: owner[k] = j; break
frames = []
for j, (bx0, bx1, bby) in enumerate(balls):
    m = owner[clab] == j
    ys, xs = np.where(m)
    frames.append(dict(mask=m, x0=xs.min(), x1=xs.max() + 1, y0=ys.min(), y1=ys.max() + 1, ax=(bx0 + bx1) / 2 + 0.0, ay=bby + 0.0))
    print('frame', j, frames[-1]['x0'], frames[-1]['x1'], 'ball r', (bx1 - bx0) / 2)
L = max(f['ax'] - f['x0'] for f in frames) + 6
R = max(f['x1'] - f['ax'] for f in frames) + 6
U = max(f['ay'] - f['y0'] for f in frames) + 6
D = max(f['y1'] - f['ay'] for f in frames) + 6
fw, fh = int(L + R), int(U + D)

# альфа: фон → 0, мягкий край по светлоте
alpha = np.where(bg, np.clip((250 - mn) / 22, 0, 1), 1.0)
alpha = np.maximum(alpha, nd.binary_erosion(fg) * 1.0)
rgba = np.dstack([im.clip(0, 255), (alpha * 255)]).astype(np.uint8)
whole = Image.fromarray(rgba, 'RGBA')

scale = 200 / fh
ow, oh = round(fw * scale), 200
sheet = Image.new('RGBA', (ow * 6, oh), (0, 0, 0, 0))
for i, f in enumerate(frames):
    canvas = Image.new('RGBA', (fw, fh), (0, 0, 0, 0))
    own = np.asarray(whole).copy(); own[..., 3] = (own[..., 3] * nd.binary_dilation(f['mask'], iterations=3)).astype(np.uint8)
    crop = Image.fromarray(own, 'RGBA').crop((f['x0'], f['y0'], f['x1'], f['y1']))
    # только своё содержимое (обрезаем по маске группы — соседние кадры не залезают)
    canvas.paste(crop, (int(round(L - (f['ax'] - f['x0']))), int(round(U - (f['ay'] - f['y0'])))), crop)
    sheet.paste(canvas.resize((ow, oh), Image.LANCZOS), (i * ow, 0))
sheet.save(out_sprite, 'WEBP', quality=88, method=6)
print('sprite', sheet.size, 'frame', ow, oh, 'anchor x frac', L / fw, 'ball-bottom y frac', U / fh)

# земля: полоса вокруг линии, белый → прозрачный
gi = np.asarray(Image.open(ground_src).convert('RGB')).astype(np.int16)
gmn = gi.min(2)
rows = np.where((gmn < 200).any(1))[0]
gy0, gy1 = rows[0] - 4, rows[-1] + 5
gi = gi[gy0:gy1]; gmn = gmn[gy0:gy1]
gbg = bg_mask(gmn, 232)
ga = np.where(gbg, np.clip((250 - gmn) / 22, 0, 1), 1.0)
gimg = Image.fromarray(np.dstack([gi.clip(0, 255), ga * 255]).astype(np.uint8), 'RGBA')
gs = 60 / gimg.height
gimg = gimg.resize((round(gimg.width * gs), 60), Image.LANCZOS)
gimg.save(out_ground, 'WEBP', quality=88, method=6)
print('ground', gimg.size, 'line row in strip', (np.where((gmn < 120).sum(1) > gi.shape[1] * 0.5)[0]))
