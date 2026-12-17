"""Download downtown Houston tunnel, building, street and underground-place data
from OpenStreetMap (Overpass API) and save it as raw JSON in data/raw/.

Run:  python tools/fetch_osm.py
Then: python tools/build_data.py

Data (c) OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright).
"""
import json
import pathlib
import time
import urllib.parse
import urllib.request

try:  # use the operating system's certificate store (Python's own bundle can be out of date)
    import truststore

    truststore.inject_into_ssl()
except ImportError:
    pass

ROOT = pathlib.Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
ENDPOINT = "https://overpass-api.de/api/interpreter"
UA = "houston-tunnel-pilot/0.1 (personal project)"

# south, west, north, east: downtown Houston, a little wider than the tunnel network
BBOX = "29.745,-95.378,29.768,-95.352"

QUERIES = {
    # Walkways that are underground or indoor corridors, with node ids so we can build a graph.
    "tunnels": f"""
        [out:json][timeout:90];
        (
          way["highway"]["tunnel"]({BBOX});
          way["indoor"="corridor"]({BBOX});
          way["highway"]["level"~"^-"]({BBOX});
          way["highway"="steps"]["level"]({BBOX});
          way["highway"="elevator"]({BBOX});
          node["highway"="elevator"]({BBOX});
        );
        out body;
        >;
        out skel qt;
    """,
    # Building footprints, so the map can show where you are and the picker can list buildings.
    "buildings": f"""
        [out:json][timeout:90];
        (
          way["building"]({BBOX});
          relation["building"]({BBOX});
        );
        out geom tags;
    """,
    # Street centre lines with names, for orientation on the map.
    "streets": f"""
        [out:json][timeout:90];
        way["highway"~"^(primary|secondary|tertiary|residential|unclassified|living_street|pedestrian)$"]["name"]({BBOX});
        out geom tags;
    """,
    # Shops, food and services tagged as underground.
    "places": f"""
        [out:json][timeout:90];
        (
          nwr["level"~"^-"]["amenity"]({BBOX});
          nwr["level"~"^-"]["shop"]({BBOX});
          nwr["level"~"^-"]["office"]({BBOX});
          nwr["level"~"^-"]["craft"]({BBOX});
          nwr["level"~"^-"]["leisure"]({BBOX});
          nwr["level"~"^-"]["healthcare"]({BBOX});
          nwr["entrance"]({BBOX});
        );
        out center tags;
    """,
    # METRORail platforms, the named spots where trains stop, and the routes that say which line stops where.
    "rail": f"""
        [out:json][timeout:90];
        way["railway"="platform"]["light_rail"="yes"]({BBOX});
        out center tags;
        node["public_transport"="stop_position"]["light_rail"="yes"]["name"]({BBOX});
        out body;
        rel["type"="route"]["route"="light_rail"]({BBOX});
        out body;
    """,
}


MIRRORS = [
    ENDPOINT,
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]


def fetch(name: str, query: str) -> None:
    body = urllib.parse.urlencode({"data": query}).encode()
    data, last_error = None, None
    for attempt in range(6):  # public Overpass servers are busy: retry, then try a mirror
        url = MIRRORS[attempt % len(MIRRORS)]
        try:
            req = urllib.request.Request(url, data=body, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=120) as resp:
                data = json.load(resp)
            break
        except Exception as e:  # noqa: BLE001 - report and retry
            last_error = e
            print(f"  {name}: {url} failed ({e}); retrying")
            time.sleep(5 * (attempt + 1))
    if data is None:
        raise SystemExit(f"{name}: all Overpass servers failed: {last_error}")
    out = RAW / f"{name}.json"
    out.write_text(json.dumps(data), encoding="utf-8")
    print(f"{name}: {len(data.get('elements', []))} elements -> {out.relative_to(ROOT)}")


def main() -> None:
    import sys

    RAW.mkdir(parents=True, exist_ok=True)
    refresh = "--refresh" in sys.argv
    for name, query in QUERIES.items():
        if not refresh and (RAW / f"{name}.json").exists():
            print(f"{name}: already downloaded (use --refresh to fetch again)")
            continue
        fetch(name, query)
        time.sleep(2)  # be polite to the public Overpass servers


if __name__ == "__main__":
    main()
