"""Draws the app icon (car + rising sales arrow) -> web/icon.ico and web/icon.png.

    .venv\\Scripts\\python tools\\make_icon.py
"""
import os

from PIL import Image, ImageDraw

S = 1024  # draw big, then downscale for smooth edges
OUT = os.path.join(os.path.dirname(__file__), '..', 'web')


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def draw():
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))

    # rounded tile with a vertical blue gradient
    grad = Image.new('RGBA', (S, S))
    gd = ImageDraw.Draw(grad)
    top, bottom = (56, 146, 240), (17, 72, 160)
    for y in range(S):
        gd.line([(0, y), (S, y)], fill=lerp(top, bottom, y / S) + (255,))
    mask = Image.new('L', (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle([24, 24, S - 24, S - 24], radius=210, fill=255)
    img.paste(grad, (0, 0), mask)
    d = ImageDraw.Draw(img)

    white = (255, 255, 255, 255)
    dark = (17, 52, 112, 255)

    # rising sales arrow (green), top right
    green = (34, 211, 94, 255)
    pts = [(210, 430), (390, 300), (500, 370), (720, 190)]
    d.line(pts, fill=green, width=58, joint='curve')
    for x, y in pts[:-1]:
        d.ellipse([x - 29, y - 29, x + 29, y + 29], fill=green)
    # arrow head pointing up-right
    d.polygon([(800, 120), (640, 160), (760, 280)], fill=green)

    # car body
    body_top, body_bottom = 560, 760
    d.rounded_rectangle([130, body_top, 894, body_bottom], radius=70, fill=white)
    # cabin (trapezoid with rounded feel)
    d.polygon([(300, body_top + 10), (390, 450), (650, 450), (760, body_top + 10)], fill=white)
    d.rounded_rectangle([380, 440, 660, 500], radius=30, fill=white)
    # windows
    d.polygon([(345, body_top - 4), (415, 485), (505, 485), (505, body_top - 4)], fill=dark)
    d.polygon([(535, body_top - 4), (535, 485), (630, 485), (710, body_top - 4)], fill=dark)
    # head / tail lights
    d.rounded_rectangle([830, 610, 894, 650], radius=16, fill=(251, 179, 21, 255))
    d.rounded_rectangle([130, 610, 180, 650], radius=16, fill=(236, 70, 71, 255))
    # wheels
    for cx in (310, 714):
        cy = body_bottom
        d.ellipse([cx - 108, cy - 108, cx + 108, cy + 108], fill=dark)
        d.ellipse([cx - 80, cy - 80, cx + 80, cy + 80], fill=(30, 41, 59, 255))
        d.ellipse([cx - 38, cy - 38, cx + 38, cy + 38], fill=(203, 213, 225, 255))
    return img


def maskable(art):
    """Android adaptive icon: full-bleed background, artwork inside the safe zone (80%)."""
    bg = Image.new('RGBA', (S, S))
    gd = ImageDraw.Draw(bg)
    for y in range(S):
        gd.line([(0, y), (S, y)], fill=lerp((56, 146, 240), (17, 72, 160), y / S) + (255,))
    inner = int(S * 0.8)
    small = art.resize((inner, inner), Image.LANCZOS)
    off = (S - inner) // 2
    bg.alpha_composite(small, (off, off))
    return bg


def main():
    big = draw()
    big.resize((512, 512), Image.LANCZOS).save(os.path.join(OUT, 'icon.png'))
    big.resize((512, 512), Image.LANCZOS).save(os.path.join(OUT, 'icon-512.png'))
    big.resize((192, 192), Image.LANCZOS).save(os.path.join(OUT, 'icon-192.png'))
    maskable(big).resize((512, 512), Image.LANCZOS).save(os.path.join(OUT, 'icon-maskable-512.png'))
    sizes = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
    big.resize((256, 256), Image.LANCZOS).save(os.path.join(OUT, 'icon.ico'), sizes=sizes)
    print('web/icon.ico, web/icon.png')


if __name__ == '__main__':
    main()
