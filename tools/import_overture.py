"""Find businesses in the tunnel buildings that data/places.json doesn't have yet.

    pip install duckdb
    python tools/import_overture.py            # download this month's release, write the review list
    python tools/import_overture.py --cached   # reuse the last download

Source: Overture Maps "places" (https://docs.overturemaps.org/guides/places), an open dataset that
combines Meta, Microsoft, Foursquare, AllThePlaces and others. CDLA-Permissive-2.0; its Foursquare
records are Apache-2.0. It holds no OpenStreetMap data, so its terms are separate from the map's.

This only writes data/raw/directory-review.json (not in git). It never touches places.json: someone
reads the list first. Three things it can't be trusted on, learned from the December 2026 release:
- "open" means little. dressbarn was marked open on a 2019 record. Age and number of sources say more.
- A pin inside a building's outline isn't proof: places all over Houston are pinned to City Hall.
  So a place counts only when its street address is the building's.
- It has no floor. A suite number can say "tunnel", but the letter differs by building (SUITES).
"""
import json
import pathlib
import re
import sys
from collections import Counter

ROOT = pathlib.Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
CACHE, REVIEW = RAW / "overture-places.json", RAW / "directory-review.json"
STAC = "https://stac.overturemaps.org/catalog.json"
BOX = (-95.3740, -95.3570, 29.7510, 29.7640)  # west, east, south, north

# Street address -> building, named as places.json names it (an address where the map has no name).
BUILDINGS = {
    "1000 main": "1000 Main", "1001 fannin": "First City Tower", "1001 louisiana": "Kinder Morgan Building",
    "1000 louisiana": "Wells Fargo Plaza", "1100 louisiana": "Enterprise Plaza", "1111 louisiana": "CenterPoint Energy Tower (1111 Louisiana)",
    "1200 louisiana": "Hyatt Regency Houston", "1201 louisiana": "Total Plaza", "1200 mckinney": "The Shops at Houston Center",
    "1201 lamar": "The Shops at Houston Center", "500 dallas": "One Allen Center", "711 louisiana": "Pennzoil Place",
    "700 milam": "Pennzoil Place", "910 louisiana": "One Shell Plaza", "811 louisiana": "811 Louisiana",
    "777 walker": "811 Louisiana", "815 walker": "Mellie Esperson Building", "805 walker": "Mellie Esperson Building",
    "808 travis": "Niels Esperson Building", "807 milam": "Niels Esperson Building", "800 capitol": "Bank of America Tower",
    "600 travis": "JPMorgan Chase Tower", "601 travis": "JPMorgan Chase Center", "610 main": "JPMorgan Chase Center",
    "609 main": "609 Main", "700 louisiana": "TC Energy Center", "717 texas": "Calpine Center", "811 main": "811 Main",
    "820 main": "Walker @ Main", "806 main": "JW Marriott Houston Downtown", "914 main": "Commerce Towers",
    "930 main": "McKinney Place", "945 mckinney": "McKinney Place", "955 mckinney": "McKinney Place", "975 mckinney": "McKinney Place",
    "919 milam": "919 Milam", "801 travis": "801 Travis", "801 louisiana": "801 Louisiana",
    "1001 mckinney": "1001 McKinney", "917 main": "917 Main St", "1021 main": "One City Centre", "1010 lamar": "Younan Square",
    "1111 fannin": "Howell Building", "1111 travis": "Hilcorp Energy Tower", "1110 main": "Hilcorp Energy Tower",
    "909 fannin": "2 Houston Center", "1415 louisiana": "Wedge International Tower", "1400 smith": "1400 Smith Street",
    "611 walker": "Bob Lanier Public Works Building", "500 texas": "Bayou Place", "520 texas": "Bayou Place",
    "530 texas": "Bayou Place", "540 texas": "Bayou Place", "550 texas": "Bayou Place", "560 texas": "Bayou Place",
    "845 texas": "845 Texas Ave",
}

# Suite letters that mean "tunnel level" in one building, each backed by a listing that says so.
SUITES = {
    "One Allen Center": "T", "1000 Main": "T", "McKinney Place": "T", "919 Milam": "T", "Mellie Esperson Building": "T",
    "Niels Esperson Building": "T", "Bank of America Tower": "T",
    "First City Tower": "M",           # "Tunnel Level Barbershop, 1001 Fannin St #M170"
    "One Shell Plaza": "MB",           # "First Service Credit Union - Tunnels", Ste M100
    "811 Louisiana": "M",           # Comerica Bank, on Downtown Houston+'s tunnel list, is Ste M220
    "Pennzoil Place": "R",             # Which Wich, on the tunnel list, is Unit R213
    "Enterprise Plaza": "A",           # "1100 Louisiana Tunnel #86 Level A"
    "Total Plaza": "B",                # Copy Con, A-2 on the tunnel directory sign, is Ste B203
    "Kinder Morgan Building": "B", "CenterPoint Energy Tower (1111 Louisiana)": "B",
}

# Kinds of place someone would walk to. Overture's basic_category, December 2026.
KINDS = [
    ("Coffee", r"coffee|cafe|smoothie|non_alcoholic"),
    ("Food", r"restaurant|eatery|food|bar$|lounge|nightlife|winery"),
    ("Shop", r"store$|^shopping$|^market$"),
    ("Service", r"bank_or|personal_or_beauty|dental|vision|clinic|outpatient|pharmacy|gym|fitness|laundry|printing|"
                r"shipping|complementary|physical_medicine|wellness_service|sport_or"),
]
UPSTAIRS = re.compile(r"\b(?:ste|suite|unit|fl|floor|#|pmb)\W*(?:no\W*)?(?:[5-9]\d\d|\d{4,5})\b|\bPMB\b|\b\d+(?:st|nd|rd|th) floor", re.I)
PERSON = re.compile(r"\b(md|dds|do|od|o\.d|aprn|dc|pc|p\.c|pllc|lp|llc|inc|ltd|dba)\b\.?|company inc", re.I)


def norm(s: str) -> str:
    s = (s or "").lower().replace("’", "'").replace("&", " and ").replace("é", "e").replace("ē", "e")
    s = re.sub(r"\b(the|restaurant|cafe|houston|downtown|tunnels?|express|and|bbq|barbeque|bar b que?|co|company)\b|\(.*?\)|'s\b", " ", s)
    return re.sub(r"[^a-z0-9]", "", s)


def same(a: str, b: str) -> bool:
    """Same business under two spellings: "Otto's BBQ" and "Otto's Barbeque"."""
    a, b = norm(a), norm(b)
    return bool(a and b) and (a == b or (min(len(a), len(b)) >= 5 and (a.startswith(b[:9]) or b.startswith(a[:9]))))


def address_key(addr: str) -> str | None:
    m = re.search(r"\b(\d{3,4})\s+(mc ?kinney|[a-z]+)", (addr or "").lower())
    return f"{m[1]} {m[2].replace(' ', '')}" if m else None


def download() -> dict:
    import urllib.request

    import duckdb

    try:
        import truststore

        truststore.inject_into_ssl()
    except ImportError:
        pass
    release = json.load(urllib.request.urlopen(STAC, timeout=60))["latest"]
    con = duckdb.connect()
    con.execute("INSTALL spatial; LOAD spatial; INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2'")
    w, e, s, n = BOX
    cur = con.execute(f"""
        SELECT id, names.primary AS name, basic_category AS cat, addresses[1].freeform AS addr, operating_status AS status,
               websites[1] AS web, sources, ST_Y(geometry) AS lat, ST_X(geometry) AS lng
        FROM read_parquet('s3://overturemaps-us-west-2/release/{release}/theme=places/type=place/*', hive_partitioning=1)
        WHERE bbox.xmin BETWEEN {w} AND {e} AND bbox.ymin BETWEEN {s} AND {n}""")
    cols = [c[0] for c in cur.description]
    data = {"release": release, "places": [dict(zip(cols, row)) for row in cur.fetchall()]}
    RAW.mkdir(parents=True, exist_ok=True)
    CACHE.write_text(json.dumps(data, default=str), encoding="utf-8")
    return data


def level(building: str, addr: str, name: str) -> str | None:
    if re.search(r"tunnel", f"{addr} {name}", re.I):
        return "tunnel"
    m = re.search(r"(?:ste|suite|unit|#|no)\W*([A-Z])\W{0,2}\d|\b([A-Z])-?\d{2,}", addr or "", re.I)
    letter = m and (m[1] or m[2]).upper()
    return "tunnel" if letter and letter in SUITES.get(building, "") else None


def main() -> None:
    data = json.loads(CACHE.read_text(encoding="utf-8")) if "--cached" in sys.argv and CACHE.exists() else download()
    places = json.loads((ROOT / "data" / "places.json").read_text(encoding="utf-8"))["places"]
    groups, skipped = [], Counter()
    for p in data["places"]:
        building = BUILDINGS.get(address_key(p["addr"]))
        if not building or not p["name"]:
            continue
        kind = next((k for k, rx in KINDS if re.search(rx, p["cat"] or "")), None)
        floor = level(building, p["addr"], p["name"])
        if not kind:
            skipped["not a shop, food or service"] += 1
            continue
        if p["status"] == "permanently_closed":
            skipped["marked closed"] += 1
            continue
        if UPSTAIRS.search(p["addr"]) and not floor:
            skipped["office upstairs or a mailbox"] += 1
            continue
        if PERSON.search(p["name"]):
            skipped["a person or a holding company"] += 1
            continue
        src = [{"from": s["dataset"], "date": (s["update_time"] or "")[:10], "score": s["confidence"]}
               for s in p["sources"] if not s["property"]]
        g = next((g for g in groups if g["building"] == building and any(same(n, p["name"]) for n in g["names"])), None)
        if not g:
            g = {"building": building, "names": [], "kind": kind, "addresses": [], "level": None, "web": None, "sources": []}
            groups.append(g)
        g["names"].append(p["name"])
        g["addresses"].append(p["addr"])
        g["level"] = g["level"] or floor
        g["web"] = g["web"] or p["web"]
        g["sources"] += src
    for g in groups:
        have = next((q for q in places if q["building"] == g["building"] and any(same(q["name"], n) for n in g["names"])), None)
        g["have"] = have and have["id"]
    groups.sort(key=lambda g: (g["building"], g["names"][0]))
    REVIEW.write_text(json.dumps({"release": data["release"], "groups": groups}, indent=1, ensure_ascii=False), encoding="utf-8")
    print(f"Overture {data['release']}: {len(data['places'])} places downtown")
    print("left out:", dict(skipped))
    print(f"{len(groups)} businesses in tunnel buildings: {sum(1 for g in groups if g['have'])} already in places.json, "
          f"{sum(1 for g in groups if not g['have'])} to review")
    print("wrote", REVIEW.relative_to(ROOT))


if __name__ == "__main__":
    main()
