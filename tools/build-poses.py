"""Builds her pose drawings (assets/capri/pose-<name>.png) from generated pictures of her on a flat
key colour (any flat colour that isn't hers; yellow #FFFF00 works best).

The cut-out (capri-full.png) is rigged in the shader; a pose drawing isn't: it's a whole new
drawing swapped in for a while (hand on hip, lying on a ledge, the in-between as she lies down),
with only her mane moving. Each one is keyed and cropped, its reds and greens are brought to the
cut-out's (the shader grades them all the same way afterwards), and it's scaled into sprite space:
  - standing, so that her eyes are as high above her feet as the cut-out's face is, under it;
  - on a ledge, so that her eyes are as far apart as on `like` (the generator draws her head the
    same size from one picture to the next far more reliably than her body), resting on her seat;
    or, drawn from another ledge drawing as its in-between (`from`), at that one's scale exactly.
It's written at one texel per sprite pixel, like the cut-out: any finer and the line boil makes
its edges crawl at her usual size.

    python tools/build-poses.py hip=hip.png lie=lie.png lean=lean.png

prints each drawing's rect and face in sprite pixels. With --write it also puts them into
src/renderer/anim/rig.json (the file sprite.js reads), keeping each pose's mane and sway, which are
set by hand: a pose that is not in rig.json yet needs its mane and sway added there by hand.
Needs Pillow and numpy.
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / 'assets' / 'capri'
RIG_FILE = ROOT / 'src' / 'renderer' / 'anim' / 'rig.json'
RIG = json.loads(RIG_FILE.read_text())
CUTOUT = ASSETS / 'capri-cutout.png'
FEET = tuple(RIG['landmarks']['feet'])      # the cut-out's feet (SPRITE.feet)
FACE = tuple(RIG['poseBuild']['face'])      # about where the cut-out's face is
HIP = RIG['landmarks']['hip']               # where she sits on a ledge (SPRITE.hip)
D0, D1 = 70.0, 150.0  # distance from the key colour: below D0 it's background, above D1 it's her

# how each drawing sits in sprite space (see above); `mid` is where the middle of a ledge drawing goes
POSES = {
    'hip': {'kind': 'stand'},
    'lie': {'kind': 'ledge', 'like': 'hip', 'mid': 120},
    'lean': {'kind': 'ledge', 'from': 'lie', 'mid': 120},  # lying down: between sitting and 'lie'
}


def key(path):
    """Her, on transparency (straight alpha), cropped to her outline."""
    im = np.asarray(Image.open(path).convert('RGB')).astype(np.float32)
    border = np.concatenate([im[0], im[-1], im[:, 0], im[:, -1]])
    bg = np.median(border, axis=0)
    a = np.clip((np.linalg.norm(im - bg, axis=2) - D0) / (D1 - D0), 0, 1)
    # take the key colour out of the soft edge, so no fringe of it stays
    rgb = np.clip((im - (1 - a[..., None]) * bg) / np.maximum(a, 1e-3)[..., None], 0, 255)
    rgb[a == 0] = 0
    out = Image.fromarray(np.dstack([rgb, a * 255]).astype(np.uint8), 'RGBA')
    return out.crop(out.getbbox())


def classes(im):
    """HSV (0..1, hue unwrapped around red) and where her reds and greens are."""
    a = np.asarray(im)[..., 3]
    hsv = np.asarray(im.convert('RGB').convert('HSV')).astype(np.float32) / 255
    h = np.where(hsv[..., 0] < 0.5, hsv[..., 0] + 1, hsv[..., 0])
    s, v = hsv[..., 1], hsv[..., 2]
    lit = (a > 0) & (s > 0.3) & (v > 0.25)
    red = lit & ((h >= 0.8) & (h <= 1.06))
    green = lit & (h >= 1.22) & (h <= 1.5)
    return h, s, v, red, green


def recolour(im, ref):
    """Her reds and greens moved to the cut-out's: hue shifted, saturation and value scaled."""
    h, s, v, red, green = classes(im)
    rh, rs, rv, rred, rgreen = ref
    for mine, theirs in ((red, rred), (green, rgreen)):
        h[mine] += np.median(rh[theirs]) - np.median(h[mine])
        s[mine] *= np.median(rs[theirs]) / np.median(s[mine])
        v[mine] *= np.median(rv[theirs]) / np.median(v[mine])
    hsv = np.dstack([np.mod(h, 1), np.clip(s, 0, 1), np.clip(v, 0, 1)])
    rgb = Image.fromarray((hsv * 255).round().astype(np.uint8), 'HSV').convert('RGB')
    out = rgb.convert('RGBA')
    out.putalpha(im.getchannel('A'))
    return out


def eyes(im):
    """Her two eyes (the blue irises), as (left, right) centres in picture pixels."""
    a = np.asarray(im).astype(int)
    blue = (a[..., 2] > 150) & (a[..., 0] < 90) & (a[..., 1] < 170) & (a[..., 3] > 200)
    ys, xs = np.nonzero(blue)
    keep = np.abs(ys - np.median(ys)) < 0.04 * im.height + 20  # stray blue elsewhere isn't an eye
    ys, xs = ys[keep], xs[keep]
    cut = np.median(xs)
    left = (xs[xs < cut].mean(), ys[xs < cut].mean())
    right = (xs[xs >= cut].mean(), ys[xs >= cut].mean())
    return left, right


def dump(value, indent=0):
    """rig.json's layout: objects one entry per line, lists of numbers on one line."""
    pad = '  ' * indent
    if isinstance(value, dict):
        rows = [f'{pad}  {json.dumps(k)}: {dump(v, indent + 1)}' for k, v in value.items()]
        return '{\n' + ',\n'.join(rows) + f'\n{pad}}}'
    if isinstance(value, list) and all(isinstance(v, (int, float)) for v in value):
        return '[' + ', '.join(json.dumps(v) for v in value) + ']'
    return json.dumps(value, ensure_ascii=False)


def update_rig(rig, built):
    """rig with each built pose's rect and face replaced (mane, sway and notes stay)."""
    poses = rig['poses']
    for name, found in built.items():
        poses[name] = {**{k: v for k, v in poses.get(name, {}).items() if k not in found}, **found}
        poses[name] = {k: poses[name][k] for k in ('note', 'rect', 'face', 'mane', 'sway') if k in poses[name]}
    return rig


def main():
    args = dict(a.split('=', 1) for a in sys.argv[1:] if '=' in a)
    built = {}
    ref = classes(Image.open(CUTOUT).convert('RGBA'))
    apart = {}  # her eyes apart, in sprite px
    scale = {}  # sprite px per picture px
    # standing ones first (the others take their head size), in-betweens last
    for name in sorted(args, key=lambda n: (POSES[n]['kind'] != 'stand', 'from' in POSES[n])):
        im, spec = key(args[name]), POSES[name]
        (lx, ly), (rx, ry) = eyes(im)
        ex, ey, span = (lx + rx) / 2, (ly + ry) / 2, np.hypot(rx - lx, ry - ly)
        if spec['kind'] == 'stand':
            k = (FEET[1] - FACE[1]) / (im.height - ey)
            x0, y0 = FACE[0] - ex * k, FEET[1] - im.height * k
        elif 'from' in spec:
            k = scale[spec['from']]
            x0, y0 = spec['mid'] - im.width * k / 2, HIP + 3 - im.height * k
        else:
            k = apart[spec['like']] / span
            x0, y0 = spec['mid'] - im.width * k / 2, HIP + 3 - im.height * k
        apart[name], scale[name] = span * k, k
        w, h = im.width * k, im.height * k
        im = recolour(im.resize((round(w), round(h)), Image.LANCZOS), ref)
        im.save(ASSETS / f'pose-{name}.png', optimize=True)
        built[name] = {'rect': [round(x0, 1), round(y0, 1), round(w, 1), round(h, 1)], 'face': [round(x0 + ex * k), round(y0 + ey * k)]}
        print(f"{name}: rect [{x0:.1f}, {y0:.1f}, {w:.1f}, {h:.1f}], face [{x0 + ex * k:.0f}, {y0 + ey * k:.0f}], eyes {span * k:.1f} apart")
    if '--write' in sys.argv:
        RIG_FILE.write_text(dump(update_rig(RIG, built)) + '\n')
        print(f'wrote {RIG_FILE}')


if __name__ == '__main__':
    main()