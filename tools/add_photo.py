"""Add one turn photo to the app.

    python tools/add_photo.py PHOTO KEY [--crop x0,y0,x1,y1]

KEY is the tunnel point and facing, like 1409290825:NE. In the app, open a route with survey
mode on and the key is shown on each step, or see data/field-notes.md.
--crop takes fractions of the width/height (0-1), e.g. 0,0,1,0.6 keeps the top 60%.
Use it to keep people's faces, security desks and badge readers out of the picture.

The photo is shrunk to 1280 px, re-encoded (which drops all metadata, including GPS),
saved as photos/<node>-<facing>.jpg and listed in data/photos.json.
"""
import argparse
import json
import pathlib

from PIL import Image, ImageOps

ROOT = pathlib.Path(__file__).resolve().parent.parent


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("photo")
    ap.add_argument("key")
    ap.add_argument("--crop", default="0,0,1,1")
    a = ap.parse_args()

    node, facing = a.key.split(":")
    x0, y0, x1, y1 = (float(v) for v in a.crop.split(","))
    img = ImageOps.exif_transpose(Image.open(a.photo)).convert("RGB")
    w, h = img.size
    img = img.crop((round(x0 * w), round(y0 * h), round(x1 * w), round(y1 * h)))
    img.thumbnail((1280, 1280))
    name = f"{node}-{facing}.jpg"
    (ROOT / "photos").mkdir(exist_ok=True)
    img.save(ROOT / "photos" / name, "JPEG", quality=82, optimize=True)  # no exif= argument: metadata is dropped

    pf = ROOT / "data" / "photos.json"
    data = json.loads(pf.read_text(encoding="utf-8"))
    data["photos"][a.key] = name
    pf.write_text(json.dumps(data, indent=2), encoding="utf-8")
    print(f"{a.key} -> photos/{name} ({img.size[0]}x{img.size[1]})")


if __name__ == "__main__":
    main()
