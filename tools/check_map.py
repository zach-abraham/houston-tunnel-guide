"""Check a rebuilt data/houston.json against the last committed one before it ships.

Run after `python tools/build_data.py`:  python tools/check_map.py
Exit codes: 0 = no map change, 1 = changed and safe, 2 = changed but something would break.
Prints a Markdown summary (used as the body of the weekly map-refresh pull request).

It fails when a refresh would strand app data: a business whose building is no longer a tunnel
building, a step photo or landmark whose tunnel point vanished, or a sign color keyed to a tunnel
name that's gone. Those need a look before merging.
"""
import json
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent


def load(path):
    return json.loads((ROOT / path).read_text(encoding="utf-8"))


def committed(path):
    try:
        return json.loads(subprocess.run(["git", "show", f"HEAD:{path}"], cwd=ROOT, capture_output=True, check=True).stdout)
    except subprocess.CalledProcessError:
        return None


def main():
    sys.stdout.reconfigure(encoding="utf-8")  # the summary has arrows; Windows consoles default to cp1252
    new, old = load("data/houston.json"), committed("data/houston.json")
    signs, places, photos = load("data/signs.json"), load("data/places.json"), load("data/photos.json")
    strip = lambda d: {k: v for k, v in (d or {}).items() if k != "built"}
    if old is not None and strip(new) == strip(old):
        print("No change in the OpenStreetMap data since the last build.")
        return 0

    rename = signs.get("buildingNames", {})
    names = lambda d: {rename.get(b["name"], b["name"]) for b in (d or {}).get("tunnelBuildings", [])}
    nb, ob = names(new), names(old)
    nodes = set(new["nodes"])
    ways = {w["name"] for w in new["ways"] if w.get("name")}
    problems = []

    for p in places["places"]:
        if p["building"] in ob and p["building"] not in nb:
            problems.append(f"Place **{p['name']}** is in {p['building']}, which is no longer a tunnel building.")
    for key in photos.get("photos", {}):
        if key.split(":")[0] not in nodes:
            problems.append(f"Step photo `{key}` points at a tunnel point that's gone.")
    for lm in signs.get("landmarks", []):
        for n in lm.get("nodes", []):
            if str(n) not in nodes:
                problems.append(f"Landmark **{lm['name']}** uses tunnel point {n}, which is gone.")
    for seg in signs.get("segments", {}):
        if seg not in ways:
            problems.append(f"Sign color for **{seg}** no longer matches any tunnel name.")

    built = {b["id"]: b for b in new["buildings"]}
    for bid, link in signs.get("outlines", {}).items():
        if not built.get(bid, {}).get("tunnel"):
            problems.append(f"The outline linked to **{link['addresses'][0]}** (`{bid}`) is gone or no longer over a tunnel.")

    stops = lambda d: {s["name"] for s in (d or {}).get("rail", [])}
    if len(stops(new)) < len(stops(old)):
        problems.append(f"METRORail stops went missing: {', '.join(sorted(stops(old) - stops(new)))}.")

    def miles(d):
        return sum(e[2] for e in (d or {}).get("edges", [])) / 1609.34

    lines = ["## Weekly OpenStreetMap refresh", ""]
    lines.append(f"- Mapped tunnels: {miles(old):.2f} → {miles(new):.2f} miles")
    lines.append(f"- Tunnel points: {len((old or {}).get('nodes', {}))} → {len(nodes)}; links: {len((old or {}).get('edges', []))} → {len(new['edges'])}")
    lines.append(f"- Tunnel buildings: {len(ob)} → {len(nb)}")
    for label, group in (("Added", sorted(nb - ob)), ("Removed", sorted(ob - nb))):
        if group:
            lines.append(f"- {label}: {', '.join(group)}")
    if stops(new) != stops(old):
        lines.append(f"- METRORail stops: {', '.join(sorted(stops(new)))}")
    lines.append("")
    if problems:
        lines += ["### Needs a look before merging", ""] + [f"- {p}" for p in problems]
    else:
        lines.append("Places, step photos, landmarks and sign colors all still line up.")
    lines += ["", "Map data © OpenStreetMap contributors (ODbL)."]
    print("\n".join(lines))
    return 2 if problems else 1


if __name__ == "__main__":
    sys.exit(main())
