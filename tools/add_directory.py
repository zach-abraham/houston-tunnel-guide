"""Put the reviewed businesses in tools/directory-picks.json into the app.

    python tools/add_directory.py                      # add the "add" list
    python tools/add_directory.py --fixes              # also apply the changes to out-of-date places
    python tools/add_directory.py --maybe              # also add the maybes
    python tools/add_directory.py --skip "Wisp" "GNC"  # leave some out (exact names)
    python tools/add_directory.py --dry-run            # say what would happen, change nothing

Everything goes in as "not confirmed". Running it twice adds nothing twice. It bumps VERSION in sw.js
so phones pick the list up; run the tests and push as usual afterwards.
"""
import argparse
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
KEEP = ("name", "category", "building", "level", "suite", "hours", "source", "hoursPosted", "hoursSource", "hoursSeen", "note", "noteEs")


def main() -> int:
    ap = argparse.ArgumentParser(description="Add the reviewed businesses to data/places.json.")
    ap.add_argument("--maybe", action="store_true")
    ap.add_argument("--fixes", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--skip", nargs="*", default=[])
    args = ap.parse_args()
    sys.stdout.reconfigure(encoding="utf-8")

    picks = json.loads((ROOT / "tools" / "directory-picks.json").read_text(encoding="utf-8"))
    signs = json.loads((ROOT / "data" / "signs.json").read_text(encoding="utf-8")).get("buildingNames", {})
    houston = json.loads((ROOT / "data" / "houston.json").read_text(encoding="utf-8"))
    buildings = {signs.get(b["name"], b["name"]) for b in houston["tunnelBuildings"]}
    file = ROOT / "data" / "places.json"
    data = json.loads(file.read_text(encoding="utf-8"))
    places = data["places"]
    chosen = picks["add"] + (picks["maybe"] if args.maybe else [])
    unknown = set(args.skip) - {p["name"] for p in chosen}
    if unknown:
        print("Not on the list, so nothing was changed:", ", ".join(sorted(unknown)))
        return 1

    have = {(p["name"].lower(), p["building"]) for p in places}
    ids = {p["id"] for p in places}
    added = 0
    for p in chosen:
        if p["name"] in args.skip or (p["name"].lower(), p["building"]) in have:
            continue
        if p["building"] not in buildings:
            print(f"Skipped {p['name']}: {p['building']} isn't a building on the map.")
            continue
        pid = "ov-" + re.sub(r"[^a-z0-9]+", "-", f"{p['name']} {p['building']}".lower()).strip("-")
        assert pid not in ids, pid
        entry = {"id": pid, **{k: p[k] for k in KEEP if p.get(k) is not None}, "checked": None}
        entry.setdefault("hours", None)
        places.append(entry)
        ids.add(pid)
        have.add((p["name"].lower(), p["building"]))
        added += 1
    fixed = 0
    for f in picks["fix"] if args.fixes else []:
        p = next((x for x in places if x["id"] == f["id"]), None)
        if not p or (f["do"] == "change" and all(p.get(k) == v for k, v in f["set"].items())):
            continue
        if f["do"] == "remove":
            places.remove(p)
        else:
            p.update(f["set"])
        fixed += 1
        print(f"{f['do']}: {f['name']} ({f['building']})")

    print(f"{added} added, {fixed} fixed, {len(places)} businesses in all")
    if args.dry_run or not (added or fixed):
        return 0
    file.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
    sw = ROOT / "sw.js"
    text, n = re.subn(r'(VERSION = "tg-pilot-)(\d+)"', lambda m: f'{m[1]}{int(m[2]) + 1}"', sw.read_text(encoding="utf-8"), count=1)
    assert n == 1, "VERSION not found in sw.js"
    sw.write_text(text, encoding="utf-8")
    print("sw.js is now", re.search(r"tg-pilot-\d+", text)[0])
    return 0


if __name__ == "__main__":
    sys.exit(main())
