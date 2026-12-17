"""Bring a survey export from your phone into the app's data.

On the phone: Menu > Export my reports, photos and places  ->  tunnel-survey-YYYY-MM-DD.json
Then run:     python tools/import_survey.py path/to/tunnel-survey-YYYY-MM-DD.json

- photos go into photos/<node>-<facing>.jpg and are listed in data/photos.json
- places you added go into data/places.json (marked checked on the day you saved them)
- "Still here" taps set the checked date, and "Gone" taps hide the place (kept in the file with the date,
  so the directory import doesn't bring it back)
- reports are printed so you can act on them
"""
import base64
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent


def main(path: str) -> None:
    survey = json.loads(pathlib.Path(path).read_text(encoding="utf-8"))

    photos_file = ROOT / "data" / "photos.json"
    photos = json.loads(photos_file.read_text(encoding="utf-8"))
    (ROOT / "photos").mkdir(exist_ok=True)
    for p in survey.get("photos", []):
        header, b64 = p["dataURL"].split(",", 1)
        if "image/jpeg" not in header:
            print(f"skipped {p['id']}: not a JPEG")
            continue
        name = f"{p['node']}-{p['facing']}.jpg"
        (ROOT / "photos" / name).write_bytes(base64.b64decode(b64))
        photos["photos"][p["id"]] = name
        print(f"photo {p['id']} -> photos/{name}")
    photos_file.write_text(json.dumps(photos, indent=2), encoding="utf-8")

    places_file = ROOT / "data" / "places.json"
    places = json.loads(places_file.read_text(encoding="utf-8"))
    known = {p["id"] for p in places["places"]}
    for p in survey.get("places", []):
        if p["id"] in known:
            continue
        places["places"].append({k: p.get(k) for k in ("id", "name", "category", "building", "hours", "hoursText", "checked", "node")} | {"source": "survey"})
        print(f"place {p['name']} ({p['building']})")
    by_id = {p["id"]: p for p in places["places"]}
    for c in survey.get("checks", []):
        p = by_id.get(c["id"])
        if not p:
            print(f"skipped a check of {c['id']}: no such place")
            continue
        p["checked"] = max(p.get("checked") or "", c["on"])
        if c["gone"]:
            p["gone"] = c["on"]
        else:
            p.pop("gone", None)
        print(f"{'gone' if c['gone'] else 'still here'}: {p['name']} ({p['building']}), {c['on']}")
    places_file.write_text(json.dumps(places, indent=2), encoding="utf-8")

    for r in survey.get("reports", []):
        print(f"REPORT [{r['type']}] {r.get('text','')}  ({r.get('context','')}, {r.get('at','')})")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    main(sys.argv[1])
