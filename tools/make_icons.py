"""Draw the app icons (icons/icon-192.png, icons/icon-512.png): a tunnel arch on a dark tile.
Run: python tools/make_icons.py   (needs Pillow: pip install pillow)
"""
import pathlib

from PIL import Image, ImageDraw

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "icons"


def draw(size: int) -> Image.Image:
    s = size / 512
    img = Image.new("RGB", (size, size), (20, 24, 31))
    d = ImageDraw.Draw(img)
    # arch (tunnel mouth)
    d.pieslice([96 * s, 120 * s, 416 * s, 440 * s], 180, 360, fill=(255, 181, 71))
    d.rectangle([96 * s, 280 * s, 416 * s, 400 * s], fill=(255, 181, 71))
    d.pieslice([166 * s, 190 * s, 346 * s, 370 * s], 180, 360, fill=(20, 24, 31))
    d.rectangle([166 * s, 280 * s, 346 * s, 400 * s], fill=(20, 24, 31))
    # walkway
    d.polygon([(226 * s, 400 * s), (286 * s, 400 * s), (330 * s, 452 * s), (182 * s, 452 * s)], fill=(255, 181, 71))
    return img


def main() -> None:
    OUT.mkdir(exist_ok=True)
    for size in (192, 512):
        draw(size).save(OUT / f"icon-{size}.png")
        print(f"icons/icon-{size}.png")


if __name__ == "__main__":
    main()
