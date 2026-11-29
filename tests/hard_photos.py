"""Harder test photos for the cover detector: (a) busy checkered bedspread + strong tilt (should NOT guess),
(b) cover filling the frame with stripes near its edges, (c) dark cover on a dark table."""
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
def coeffs(dst, srcpts):
    A, B = [], []
    for (x, y), (X, Y) in zip(dst, srcpts):
        A.append([x, y, 1, 0, 0, 0, -X * x, -X * y]); B.append(X)
        A.append([0, 0, 0, x, y, 1, -Y * x, -Y * y]); B.append(Y)
    return np.linalg.solve(np.array(A, float), np.array(B, float)).tolist()
def cover(dark=False):
    c = Image.new('RGB', (1000, 1000), (35, 30, 40) if dark else (240, 200, 40))
    d = ImageDraw.Draw(c)
    if dark:
        d.ellipse((200, 200, 800, 800), outline=(90, 80, 100), width=30); d.text((380, 880), 'BAND', fill=(120, 110, 130))
    else:
        for i in range(0, 1000, 125): d.rectangle((i, 0, i + 60, 1000), fill=(30, 140, 90))
        d.rectangle((100, 380, 900, 620), fill=(250, 250, 245))
    return c
def scene(bg, quad, cov, path):
    W, H = bg.size
    warped = cov.transform((W, H), Image.PERSPECTIVE, coeffs(quad, [(0, 0), (1000, 0), (1000, 1000), (0, 1000)]), Image.BICUBIC)
    m = Image.new('L', (W, H), 0); ImageDraw.Draw(m).polygon(quad, fill=255)
    bg = bg.copy(); bg.paste(warped, (0, 0), m)
    bg = bg.filter(ImageFilter.GaussianBlur(0.8))
    a = np.asarray(bg).astype(float) + np.random.normal(0, 5, (H, W, 3))
    Image.fromarray(np.clip(a, 0, 255).astype('uint8')).save(path, quality=88)
# (a) patterned bedspread, cover tilted ~25° with perspective
W, H = 1600, 1200
bed = Image.new('RGB', (W, H), (70, 90, 150)); d = ImageDraw.Draw(bed)
for y in range(0, H, 80):
    for x in range(0, W, 80):
        if (x // 80 + y // 80) % 2: d.rectangle((x, y, x + 79, y + 79), fill=(200, 205, 225))
for i in range(0, W + H, 60): d.line((i, 0, i - H, H), fill=(150, 60, 70), width=6)

def make_hard_photos():
    """Writes the photos to /tmp and returns {path: true corners or None}."""
    np.random.seed(5)
    A = [(520, 120), (1300, 330), (1100, 1120), (330, 900)]
    scene(bed, A, cover(), '/tmp/hard-a.jpg')
    # (b) cover nearly fills the frame
    B = [(60, 70), (1510, 40), (1540, 1150), (90, 1170)]
    scene(Image.new('RGB', (W, H), (120, 110, 100)), B, cover(), '/tmp/hard-b.jpg')
    # (c) dark cover on a dark wood table
    tbl = Image.new('RGB', (W, H), (60, 42, 30)); d = ImageDraw.Draw(tbl)
    for y in range(0, H, 14): d.line((0, y + (y % 5), W, y), fill=(52, 36, 25), width=5)
    C = [(400, 200), (1200, 180), (1230, 1000), (380, 1020)]
    scene(tbl, C, cover(dark=True), '/tmp/hard-c.jpg')
    return {'/tmp/hard-a.jpg': None, '/tmp/hard-b.jpg': B, '/tmp/hard-c.jpg': C}
