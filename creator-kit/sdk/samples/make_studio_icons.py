"""Icons for the Windows shortcuts of Kei Studio (scripts/shortcuts.ps1): Kei's logo on a white tile, with the tool's letter.

    python make_studio_icons.py <app/assets>
writes <app/assets>/icons/kei-desktop.ico, kei-studio.ico, kei-model.ico, kei-scene.ico, kei-render.ico (and .png previews)
"""
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ASSETS = Path(sys.argv[1]).resolve()
OUT = ASSETS / "icons"
OUT.mkdir(exist_ok=True)
logo = Image.open(ASSETS / "kei-logo.png").convert("RGBA")
font_path = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
ACCENT = (210, 69, 42, 255)


def tile(letter, size=256):
    s = size
    im = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    g = ImageDraw.Draw(im)
    g.rounded_rectangle((8, 8, s - 8, s - 8), radius=s // 5, fill=(250, 249, 246, 255), outline=(220, 217, 210, 255), width=3)
    l = logo.resize((int(s * 0.66), int(s * 0.66)), Image.LANCZOS)
    im.alpha_composite(l, ((s - l.width) // 2, (s - l.height) // 2 - (8 if letter else 0)))
    if letter:
        r = int(s * 0.21)
        cx, cy = s - r - 14, s - r - 14
        g.ellipse((cx - r, cy - r, cx + r, cy + r), fill=ACCENT, outline=(255, 255, 255, 255), width=6)
        f = ImageFont.truetype(font_path, int(r * 1.15))
        w = g.textlength(letter, font=f)
        g.text((cx - w / 2, cy - r * 0.72), letter, font=f, fill=(255, 255, 255, 255))
    return im


# Kei Desktop itself: the round logo alone.
desk = logo.resize((256, 256), Image.LANCZOS)
desk.save(OUT / "kei-desktop.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
for name, letter in (("kei-studio", ""), ("kei-model", "M"), ("kei-scene", "S"), ("kei-render", "R")):
    im = tile(letter)
    im.save(OUT / f"{name}.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    im.save(OUT / f"{name}.png")
    print(name, (OUT / f"{name}.ico").stat().st_size)
