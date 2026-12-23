# Replaces Capacitor's default launcher icons and splash images with TimeVault's.
# Usage: python3 android_res.py <android res folder>
import glob, os, sys
from PIL import Image, ImageDraw

SKY = [(0, (14, 63, 96)), (0.45, (66, 122, 138)), (0.72, (255, 179, 119)), (1, (255, 213, 146))]
SUN = (255, 224, 164); LIT = (245, 154, 92); SHADE = (99, 52, 47); DEEP = (44, 25, 38); NIGHT = (14, 63, 96, 255)


def art(S, zoom=1, layer='all'):  # the app in one picture: the sun over a dune, one side lit and one in shade
    im = Image.new('RGBA', (S, S), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    p = lambda x, y: (S * (0.5 + (x - 0.5) * zoom), S * (0.5 + (y - 0.5) * zoom))
    if layer != 'front':
        for y in range(S):
            t = 0.5 + (y / S - 0.5) / zoom; t = min(1, max(0, t / 0.78))
            a, b = next((a, b) for a, b in zip(SKY, SKY[1:]) if t <= b[0]); k = (t - a[0]) / (b[0] - a[0])
            d.line([(0, y), (S, y)], fill=tuple(round(m + (n - m) * k) for m, n in zip(a[1], b[1])) + (255,))
    if layer == 'back': return im
    curve = lambda a, b, c, e: [p(*(sum(w * q[i] for w, q in zip(((1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3), (a, b, c, e))) for i in (0, 1))) for t in (n / 60 for n in range(61))]
    (cx, cy), r = p(0.67, 0.31), S * 0.115 * zoom
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=SUN + (255,))
    top, end = (0.40, 0.42), (0.60, 1.6)
    right = curve(top, (0.56, 0.56), (0.80, 0.70), (1.5, 0.78)); left = curve((-0.5, 0.80), (0.05, 0.74), (0.25, 0.60), top)
    crest = curve(top, (0.50, 0.62), (0.34, 0.74), (0.62, 1.0))
    d.polygon(right + [p(1.5, 1.7), p(*end)] + crest[::-1], fill=LIT + (255,))
    d.polygon(left + crest + [p(*end), p(-0.5, 1.7)], fill=SHADE + (255,))
    d.polygon(curve((-0.5, 0.80), (0.2, 0.80), (0.55, 0.98), (1.5, 0.86)) + [p(1.5, 1.7), p(-0.5, 1.7)], fill=DEEP + (255,))
    return im


def legacy(size, round_=False):
    s = 4; S = size * s; im = art(S); mask = Image.new('L', (S, S), 0); d = ImageDraw.Draw(mask); pad = int(S * 0.04)
    if round_: d.ellipse([pad, pad, S - pad, S - pad], fill=255)
    else: d.rounded_rectangle([pad, pad, S - pad, S - pad], radius=int(S * 0.22), fill=255)
    im.putalpha(mask)
    return im.resize((size, size), Image.LANCZOS)


def foreground(size):  # adaptive icon layer: the whole picture, kept inside the part every phone shows
    return art(size * 4, 0.68).resize((size, size), Image.LANCZOS)


def splash(w, h):
    im = Image.new('RGBA', (w, h), NIGHT); m = min(w, h); size = max(48, int(m * 0.28))
    ic = legacy(size); im.paste(ic, ((w - size) // 2, (h - size) // 2), ic)
    return im


def main(res):
    assert os.path.isdir(res), res
    dens = {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}
    n = 0
    for name, px in dens.items():
        folder = os.path.join(res, 'mipmap-' + name); os.makedirs(folder, exist_ok=True)
        legacy(px).save(os.path.join(folder, 'ic_launcher.png'))
        legacy(px, True).save(os.path.join(folder, 'ic_launcher_round.png'))
        foreground(px * 108 // 48).save(os.path.join(folder, 'ic_launcher_foreground.png')); n += 3
    vals = os.path.join(res, 'values'); os.makedirs(vals, exist_ok=True)
    open(os.path.join(vals, 'ic_launcher_background.xml'), 'w').write(
        '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#0E3F60</color>\n</resources>\n')
    for f in glob.glob(os.path.join(res, 'drawable*', 'splash.png')):
        w, h = Image.open(f).size; splash(w, h).save(f); n += 1
    print('android resources written:', n, 'images')


if __name__ == '__main__':
    main(sys.argv[1])
