"""Import the tunnel business list published by Downtown Houston+ into data/places.json.

    python tools/import_directory.py            # download the page and import
    python tools/import_directory.py --dry-run  # show matches, change nothing

Source: https://downtownhouston.org/experience/downtown-tunnels (business name + street address,
grouped by tunnel). Names and addresses are facts; we credit the source and mark every entry
"not confirmed" until someone checks it on a walk. Each address is matched to a tunnel building
using OpenStreetMap address tags (data/raw/buildings.json). Addresses we can't match are kept with
the address as their building, so they show as "not on the map yet" instead of being guessed.
"""
import html
import json
import pathlib
import re
import sys
import urllib.request

try:
    import truststore

    truststore.inject_into_ssl()
except ImportError:
    pass

ROOT = pathlib.Path(__file__).resolve().parent.parent
URL = "https://downtownhouston.org/experience/downtown-tunnels"
CACHE = ROOT / "data" / "raw" / "downtown-directory.html"
SOURCE = "Downtown Houston+ tunnel directory"

# Well-known downtown addresses that OpenStreetMap has no address tag for. Only add an address
# here when you're sure which building it is. Buildings the map draws without a name are in "outlines" in signs.json.
KNOWN_ADDRESSES = {
    "711 louisiana": "Pennzoil Place",
    "1100 louisiana": "Enterprise Plaza",
    "808 travis": "Niels Esperson Building",
    "815 walker": "Mellie Esperson Building",
}

CATEGORIES = [
    ("Coffee", r"coffee|starbucks|boba|\btea\b|kopi|roasters|smoothie"),
    ("Shop", r"gift|sundries|newstand|newsstand|clothier|jewel|cards|variety"),
    ("Service", r"bank|credit union|dental|dentist|clinic|eye care|vision|chiropract|barber|hair|salon|fitness|"
                r"cleaners|printing|parking|airrosti|offices|beauty|hines|adair"),
    ("Food", r"."),  # everything else on this list is a restaurant
]


def norm_street(s: str) -> str:
    s = s.lower().replace(".", "")
    return re.sub(r"\b(street|st|avenue|ave)\b", "", s).split()[0] if s.strip() else ""


def load_lines() -> list[str]:
    if "--cached" not in sys.argv or not CACHE.exists():
        req = urllib.request.Request(URL, headers={"User-Agent": "Mozilla/5.0 (tunnel-guide importer)"})
        CACHE.parent.mkdir(parents=True, exist_ok=True)
        CACHE.write_bytes(urllib.request.urlopen(req, timeout=60).read())
    t = CACHE.read_text(encoding="utf-8", errors="ignore")
    t = re.sub(r"<script.*?</script>|<style.*?</style>", " ", t, flags=re.S)
    t = html.unescape(re.sub(r"<[^>]+>", "\n", t))
    return [l.strip() for l in t.split("\n") if l.strip()]


def parse(lines: list[str]) -> list[dict]:
    start = next(i for i, l in enumerate(lines) if l.startswith("Download Downtown Field Guide")) + 1
    end = next(i for i, l in enumerate(lines) if i > start and l == "Main Office")
    # a street address ("910 Louisiana St , Suite M100"), not a business that starts with a number ("811 Fitness")
    addr = re.compile(r"^\d+\s+[A-Za-z. ]+?\s(St|Street|Ave|Avenue|Blvd|Dr|Pkwy)\b", re.I)
    heading = re.compile(r"(Tunnel|Loop)$")
    out, segment, i = [], None, start
    while i < end:
        line = lines[i]
        nxt = lines[i + 1] if i + 1 < end else ""
        if heading.search(line) and not addr.match(nxt):
            segment = line  # a tunnel heading like "W. Walker Tunnel"
            i += 1
        elif addr.match(nxt):
            out.append({"segment": segment, "name": line, "address": re.sub(r"\s*,.*$", "", nxt)})
            i += 2
        else:
            print(f"  skipped unexpected line: {line!r}")
            i += 1
    return out


def main() -> None:
    dry = "--dry-run" in sys.argv
    entries = parse(load_lines())

    signs = json.loads((ROOT / "data" / "signs.json").read_text(encoding="utf-8"))
    rename = signs.get("buildingNames", {})
    houston = json.loads((ROOT / "data" / "houston.json").read_text(encoding="utf-8"))
    tunnel_names = {rename.get(b["name"], b["name"]) for b in houston["tunnelBuildings"]}

    # address -> building label, from OSM tags
    by_addr = {}
    for e in json.loads((ROOT / "data" / "raw" / "buildings.json").read_text(encoding="utf-8"))["elements"]:
        t = e.get("tags", {})
        hn, street = t.get("addr:housenumber"), t.get("addr:street", "")
        if not hn or not street:
            continue
        label = t.get("name") or f"{hn} {street}"
        label = rename.get(label, label)
        for n in re.split(r"[;,-]", hn):  # "1000;1010" or ranges
            by_addr.setdefault((n.strip(), norm_street(street)), set()).add(label)

    known_addresses = dict(KNOWN_ADDRESSES)
    named = {s["id"]: s.get("name") for s in houston["buildings"]}
    for bid, link in signs.get("outlines", {}).items():
        for a in link["addresses"]:
            number, street = a.split(" ", 1)
            known_addresses[f"{number} {norm_street(street)}"] = rename.get(named.get(bid), named.get(bid))

    places_file = ROOT / "data" / "places.json"
    places = json.loads(places_file.read_text(encoding="utf-8"))
    have = {(n.lower(), p["building"]) for p in places["places"] for n in (p["name"], p.get("formerly")) if n}
    added, unmatched, matched = 0, [], {}
    for e in entries:
        m = re.match(r"(\d+)\s+(.*)", e["address"])
        key = (m.group(1), norm_street(m.group(2))) if m else None
        labels = by_addr.get(key, set()) if key else set()
        on_map = sorted(l for l in labels if l in tunnel_names)
        known = known_addresses.get(f"{key[0]} {key[1]}") if key else None
        if not on_map and known in tunnel_names:
            on_map = [known]
        building = on_map[0] if on_map else e["address"]
        if on_map:
            matched.setdefault(e["address"], building)
        if not on_map:
            unmatched.append(f'{e["name"]} @ {e["address"]} (OSM: {", ".join(sorted(labels)) or "no building with this address"})')
        category = next(c for c, rx in CATEGORIES if re.search(rx, e["name"], re.I))
        if (e["name"].lower(), building) in have:
            continue
        slug = re.sub(r"[^a-z0-9]+", "-", f'{e["name"]}-{e["address"]}'.lower()).strip("-")
        places["places"].append({
            "id": f"dh-{slug}", "name": e["name"], "category": category, "building": building,
            "address": e["address"], "tunnel": e["segment"], "hours": None,
            "source": SOURCE, "checked": None,
        })
        have.add((e["name"].lower(), building))
        added += 1

    print(f"parsed {len(entries)} listings; matched to a tunnel building: {len(entries) - len(unmatched)}; new places: {added}")
    print("address -> building:")
    for a, b in sorted(matched.items()):
        print(f"  {a:22} -> {b}")
    if unmatched:
        print("not matched (kept with their street address):")
        for u in unmatched:
            print("  -", u)
    if not dry:
        places_file.write_text(json.dumps(places, indent=2, ensure_ascii=False), encoding="utf-8")
        print(f"wrote {places_file.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
