"""Turn the raw OpenStreetMap downloads in data/raw/ into the compact file the app loads:
data/houston.json  (tunnel network graph, tunnel-connected buildings, base map shapes).

Run:  python tools/build_data.py

What it does
- keeps only pedestrian tunnel / indoor walkways (no road or garage tunnels)
- builds a walking graph (nodes + edges with lengths)
- joins dead ends that stop within SNAP_METERS of another piece of tunnel; those joins are
  marked "unverified" so the field walk can confirm or remove them
- finds which buildings sit over each tunnel point, so the app can say "under Wells Fargo Plaza"
  and offer a "start from my building" list; "outlines" in data/signs.json names the ones OpenStreetMap
  leaves blank

Data (c) OpenStreetMap contributors, ODbL 1.0.
"""
import json
import math
import pathlib
import re
from collections import defaultdict

ROOT = pathlib.Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
OUT = ROOT / "data" / "houston.json"
SIGNS = ROOT / "data" / "signs.json"

PED = {"footway", "corridor", "pedestrian", "path", "steps", "elevator"}
SNAP_METERS = 25
NEAR_BUILDING_METERS = 12
R = 6371000.0


def meters(a, b):
    """Distance in meters between two (lat, lon) points."""
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * R * math.asin(math.sqrt(h))


def is_tunnel_walkway(tags):
    if tags.get("highway") not in PED:
        return False
    if tags.get("tunnel") == "building_passage":
        return str(tags.get("level", "0")).startswith("-")
    return (
        tags.get("tunnel") == "yes"
        or "indoor" in tags
        or str(tags.get("level", "0")).startswith("-")
        or str(tags.get("layer", "0")).startswith("-")
    )


def point_in_polygon(pt, poly):
    """Ray casting; pt and poly vertices are (lat, lon)."""
    y, x = pt
    inside = False
    j = len(poly) - 1
    for i in range(len(poly)):
        yi, xi = poly[i]
        yj, xj = poly[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi + 1e-15) + xi:
            inside = not inside
        j = i
    return inside


def dist_to_segment(p, a, b):
    """Approximate distance in meters from point p to segment a-b (small area, flat-earth)."""
    k = math.cos(math.radians(p[0]))
    ax, ay = (a[1] - p[1]) * k, a[0] - p[0]
    bx, by = (b[1] - p[1]) * k, b[0] - p[0]
    dx, dy = bx - ax, by - ay
    t = 0.0 if dx == dy == 0 else max(0.0, min(1.0, -(ax * dx + ay * dy) / (dx * dx + dy * dy)))
    cx, cy = ax + t * dx, ay + t * dy
    return math.hypot(cx, cy) * 111320.0


def r5(v):
    return round(v, 6)


def building_label(tags):
    name = tags.get("name")
    addr = " ".join(x for x in (tags.get("addr:housenumber"), tags.get("addr:street")) if x)
    return name or addr or None


def rail_stops(tunnel_points):
    """METRORail stations near the tunnels: [{name, lines, at: [[lat, lon], ...]}], one "at" per platform.

    Positions come from the platforms, named after the closest stop. (OSM also has a "station" point per
    stop, but some sit blocks away: Bell's was 200 m off on 12/17.)"""
    raw = json.loads((RAW / "rail.json").read_text(encoding="utf-8"))["elements"]
    lines = defaultdict(set)  # node id -> line names
    for e in raw:
        if e["type"] == "relation" and e.get("tags", {}).get("ref"):
            for m in e.get("members", []):
                if m["type"] == "node":
                    lines[m["ref"]].add(e["tags"]["ref"])
    halts = []
    for e in raw:
        if e["type"] == "node":
            name = re.sub(r"\s*\((north|south|east|west)bound\)$", "", e["tags"]["name"])
            halts.append((name, lines[e["id"]], (e["lat"], e["lon"])))
    stops = {}
    for e in raw:
        if e["type"] != "way" or "center" not in e:
            continue
        at = (e["center"]["lat"], e["center"]["lon"])
        near = min(halts, key=lambda h: meters(at, h[2]), default=None)
        if not near or meters(at, near[2]) > 100 or min(meters(at, p) for p in tunnel_points) > 500:
            continue
        s = stops.setdefault(near[0], {"name": near[0], "lines": set(), "at": []})
        s["lines"] |= near[1]
        s["at"].append([r5(at[0]), r5(at[1])])
    order = ["Red", "Green", "Purple"]
    rank = lambda x: (order.index(x) if x in order else len(order), x)
    return [{"name": s["name"], "lines": sorted(s["lines"], key=rank), "at": sorted(s["at"])} for _, s in sorted(stops.items()) if s["lines"]]


def main():
    tunnels = json.loads((RAW / "tunnels.json").read_text(encoding="utf-8"))["elements"]
    coords = {e["id"]: (e["lat"], e["lon"]) for e in tunnels if e["type"] == "node"}
    ways = [e for e in tunnels if e["type"] == "way" and is_tunnel_walkway(e.get("tags", {}))]

    # ---- graph -------------------------------------------------------------------------
    way_info, edges, adj = [], [], defaultdict(set)
    for w in ways:
        t = w.get("tags", {})
        wi = len(way_info)
        way_info.append({
            "osm": w["id"],
            "name": t.get("name") or "",
            "kind": "stairs" if t.get("highway") == "steps" else ("elevator" if t.get("highway") == "elevator" else "walk"),
        })
        ns = [n for n in w["nodes"] if n in coords]
        for a, b in zip(ns, ns[1:]):
            if a == b or b in adj[a]:
                continue
            edges.append([a, b, round(meters(coords[a], coords[b]), 1), wi, 1])
            adj[a].add(b)
            adj[b].add(a)

    def components():
        comp, cid = {}, 0
        for n in adj:
            if n in comp:
                continue
            stack = [n]
            comp[n] = cid
            while stack:
                x = stack.pop()
                for y in adj[x]:
                    if y not in comp:
                        comp[y] = cid
                        stack.append(y)
            cid += 1
        return comp

    # join dead ends to nearby tunnel pieces (unverified)
    comp = components()
    gap_way = len(way_info)
    way_info.append({"osm": None, "name": "", "kind": "gap"})
    joins = 0
    for n in [n for n in adj if len(adj[n]) == 1]:
        best, bd = None, SNAP_METERS
        for m in adj:
            if comp[m] == comp[n]:
                continue
            d = meters(coords[n], coords[m])
            if d < bd:
                best, bd = m, d
        if best is not None and best not in adj[n]:
            edges.append([n, best, round(bd, 1), gap_way, 0])
            adj[n].add(best)
            adj[best].add(n)
            joins += 1
    comp = components()
    sizes = defaultdict(int)
    for c in comp.values():
        sizes[c] += 1

    # ---- buildings ---------------------------------------------------------------------
    braw = json.loads((RAW / "buildings.json").read_text(encoding="utf-8"))["elements"]
    outlines = json.loads(SIGNS.read_text(encoding="utf-8")).get("outlines", {})
    shapes, tunnel_buildings = [], []
    node_building = {}
    for e in braw:
        if e["type"] == "way" and e.get("geometry"):
            poly = [(g["lat"], g["lon"]) for g in e["geometry"]]
        elif e["type"] == "relation":
            outer = [m for m in e.get("members", []) if m.get("role") == "outer" and m.get("geometry")]
            if not outer:
                continue
            poly = [(g["lat"], g["lon"]) for g in outer[0]["geometry"]]
        else:
            continue
        if len(poly) < 4:
            continue
        tags = e.get("tags", {})
        bid = f"{e['type'][0]}{e['id']}"
        linked = outlines.get(bid, {})
        label = building_label(tags) or linked.get("name")
        entries = []
        for n in adj:
            p = coords[n]
            if point_in_polygon(p, poly) or min(dist_to_segment(p, a, b) for a, b in zip(poly, poly[1:])) < NEAR_BUILDING_METERS:
                entries.append(n)
                if point_in_polygon(p, poly) and label:
                    node_building.setdefault(n, bid)
        entries += [n for n in linked.get("nodes", []) if n in adj and n not in entries]
        shape = {"id": bid, "poly": [[r5(a), r5(b)] for a, b in poly]}
        if label:
            shape["name"] = label
        if entries:
            shape["tunnel"] = 1
            if label:
                # pick the entry nearest the middle of the building as the "go down here" point
                cy = sum(p[0] for p in poly) / len(poly)
                cx = sum(p[1] for p in poly) / len(poly)
                entries.sort(key=lambda n: meters(coords[n], (cy, cx)))
                tunnel_buildings.append({
                    "id": bid,
                    "name": label,
                    "address": " ".join(x for x in (tags.get("addr:housenumber"), tags.get("addr:street")) if x) or linked.get("addresses", [""])[0],
                    "entry": entries[0],
                    "nodes": entries,
                })
        shapes.append(shape)

    # one entry per building name (OSM sometimes splits a tower into several outlines)
    merged = {}
    for b in tunnel_buildings:
        m = merged.get(b["name"])
        if m is None:
            merged[b["name"]] = b
            continue
        m["nodes"] = list(dict.fromkeys(m["nodes"] + b["nodes"]))
        m["address"] = m["address"] or b["address"]
        for bid in (b["id"],):
            for n, owner in list(node_building.items()):
                if owner == bid:
                    node_building[n] = m["id"]
    tunnel_buildings = sorted(merged.values(), key=lambda b: b["name"].lower())
    for b in tunnel_buildings:
        b["piece"] = comp.get(b["entry"])
    main_piece = max(sizes, key=sizes.get)
    for b in tunnel_buildings:
        b["main"] = 1 if b["piece"] == main_piece else 0
        del b["piece"]

    # ---- streets -----------------------------------------------------------------------
    sraw = json.loads((RAW / "streets.json").read_text(encoding="utf-8"))["elements"]
    streets = []
    for e in sraw:
        if e["type"] != "way" or not e.get("geometry"):
            continue
        t = e.get("tags", {})
        if t.get("tunnel") == "yes" or t.get("layer", "0").startswith("-"):
            continue
        streets.append({"name": t.get("name", ""), "line": [[r5(g["lat"]), r5(g["lon"])] for g in e["geometry"]]})

    used = {n for e in edges for n in e[:2]}
    data = {
        "attribution": "Map data © OpenStreetMap contributors (ODbL)",
        "built": __import__("datetime").date.today().isoformat(),
        "nodes": {str(n): [r5(coords[n][0]), r5(coords[n][1])] for n in sorted(used)},
        "nodeBuilding": {str(n): b for n, b in node_building.items() if n in used},
        "ways": way_info,
        "edges": edges,
        "tunnelBuildings": tunnel_buildings,
        "buildings": shapes,
        "streets": streets,
        "rail": rail_stops([coords[n] for n in used]),
    }
    OUT.write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")

    total = sum(e[2] for e in edges if e[4])
    print(f"walkways: {len(ways)}  graph nodes: {len(used)}  edges: {len(edges)}  unverified joins: {joins}")
    print(f"mapped tunnel length: {total/1609.34:.2f} miles")
    print(f"connected pieces (node counts): {sorted(sizes.values(), reverse=True)}")
    print(f"tunnel-connected named buildings: {len(tunnel_buildings)}")
    print(", ".join(b["name"] for b in tunnel_buildings))
    print("METRORail: " + ", ".join(f"{s['name']} ({'/'.join(s['lines'])})" for s in data["rail"]))
    print(f"wrote {OUT.relative_to(ROOT)} ({OUT.stat().st_size/1024:.0f} KB)")


if __name__ == "__main__":
    main()
