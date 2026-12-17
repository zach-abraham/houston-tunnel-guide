"""Bring a survey export from your phone into the app's data.

On the phone: Menu > Export my reports, photos and places  ->  tunnel-survey-YYYY-MM-DD.json
Then run:     python tools/import_survey.py path/to/tunnel-survey-YYYY-MM-DD.json

- photos go into photos/<node>-<facing>.jpg and are listed in data/photos.json
- places you added go into data/places.json (marked checked on the day you saved them)
- "Still here" taps set the checked date, and "Gone" taps hide the place (kept in the file with the date,
  so the directory import doesn't bring it back)
- tunnel-door hours go into data/doors.json. Photos of the door signs go into data/raw/doors/, which never
  leaves this PC (they can show faces or badge readers): read the hours off them into doors.json, with the
  photo's date as "checked", then delete them. Only signs that aren't in doors.json yet are saved
- reports are printed so you can act on them
"""
import base64
import json
import pathlib
import re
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

    doors = survey.get("doors", [])
    if doors:
        doors_file = ROOT / "data" / "doors.json"
        known_doors = json.loads(doors_file.read_text(encoding="utf-8")) if doors_file.exists() else {"doors": {}}
        for d in doors:
            name, seen, pictured = d["building"], d.get("on") or "", d.get("photoOn") or ""
            known = known_doors["doors"].get(name, {})
            # A photo whose hours are already in the file isn't needed again.
            if d.get("dataURL") and pictured > max(known.get("checked", ""), seen):
                header, b64 = d["dataURL"].split(",", 1)
                if "image/jpeg" in header:
                    pics = ROOT / "data" / "raw" / "doors"
                    pics.mkdir(parents=True, exist_ok=True)
                    pic = pics / f"{re.sub(r'[^a-z0-9]+', '-', name.lower()).strip('-')}-{pictured}.jpg"
                    pic.write_bytes(base64.b64decode(b64))
                    print(f"READ THE HOURS OFF THIS SIGN: {name}, photographed {pictured} -> {pic.relative_to(ROOT).as_posix()}")
            if not d.get("hours") and not d.get("none"):
                continue  # only a photo so far
            found = {"hours": d.get("hours"), "note": d.get("note") or "", "checked": seen}
            if seen <= known.get("checked", ""):
                if found != known:
                    print(f"kept the door hours already in doors.json for {name} ({known['checked']}); the phone has {found}")
                continue
            known_doors["doors"][name] = found
            print(f"door hours: {name}, {d['hours'] if d.get('hours') else 'none posted'}")
        known_doors["doors"] = dict(sorted(known_doors["doors"].items()))
        doors_file.write_text(json.dumps(known_doors, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    for r in survey.get("reports", []):
        print(f"REPORT [{r['type']}] {r.get('text','')}  ({r.get('context','')}, {r.get('at','')})")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    main(sys.argv[1])
