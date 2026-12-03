#!/usr/bin/env python3
"""Build an offline walking package for The Word from an OpenStreetMap XML extract.

Usage:
  python3 scripts/build-walk-region.py INPUT.osm OUTPUT.json \
      --id portland --name Portland --bbox 45.43,-122.84,45.65,-122.47 --declination 14.6

Standard library only, so it runs on any GitHub runner. The input is plain OSM XML;
the Portland workflow makes it with osmium-tool from the Geofabrik Oregon extract.

Output format word-walk-graph/1 (read by src/walk-core.js loadRegion):
  nodes:     flat [lat, lon, lat, lon, ...] for every node used by a walkable way
  edges:     flat [nodeA, nodeB, nameIndex, ...]; every edge is walkable both ways
  names:     street/path names referenced by edges ("" = unnamed)
  addresses: [label, lat, lon] from addr:housenumber + addr:street
  places:    [label, lat, lon] for named shops, amenities, landmarks and parks
Map data (c) OpenStreetMap contributors, ODbL 1.0.
"""
import argparse
import json
import sys
import xml.etree.ElementTree as ET

WALKABLE = {
    "footway", "path", "pedestrian", "steps", "living_street", "residential", "service",
    "unclassified", "tertiary", "tertiary_link", "secondary", "secondary_link", "primary",
    "primary_link", "trunk", "trunk_link", "track", "cycleway", "corridor", "road", "bridleway",
}
NEVER = {"motorway", "motorway_link", "construction", "proposed", "abandoned", "platform", "raceway"}
FOOT_OK = {"yes", "designated", "permissive", "destination"}
NO = {"no", "private"}
GENERIC = {"footway": "walkway", "path": "path", "pedestrian": "pedestrian way", "steps": "stairs",
           "corridor": "walkway", "track": "path", "cycleway": "path", "service": "service road", "bridleway": "path"}
PLACE_KEYS = ("amenity", "shop", "tourism", "leisure", "historic", "office", "public_transport", "railway", "building")


def walkable(tags):
    hw = tags.get("highway")
    if not hw or hw in NEVER or hw not in WALKABLE:
        return False
    foot = tags.get("foot")
    if foot in NO:
        return False
    if tags.get("access") in NO and foot not in FOOT_OK:
        return False
    if hw in ("trunk", "trunk_link") and tags.get("sidewalk") in ("no", "none") and foot not in FOOT_OK:
        return False
    return tags.get("area") != "yes" or hw == "pedestrian"


def way_name(tags):
    name = tags.get("name") or tags.get("ref")
    if name:
        return name
    if tags.get("footway") == "sidewalk":
        return "sidewalk"
    if tags.get("footway") == "crossing":
        return "crossing"
    return GENERIC.get(tags.get("highway"), "")


def address_label(tags):
    num, street = tags.get("addr:housenumber"), tags.get("addr:street")
    if not (num and street):
        return None
    unit = tags.get("addr:unit")
    return f"{num} {street}" + (f" #{unit}" if unit else "")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("input")
    ap.add_argument("output")
    ap.add_argument("--id", required=True)
    ap.add_argument("--name", required=True)
    ap.add_argument("--bbox", required=True, help="minLat,minLon,maxLat,maxLon")
    ap.add_argument("--declination", type=float, default=0.0, help="magnetic declination, degrees east positive")
    args = ap.parse_args()
    bbox = [float(v) for v in args.bbox.split(",")]

    coords = {}
    ways = []
    point_tags = []
    area_tags = []
    root = None
    for event, el in ET.iterparse(args.input, events=("start", "end")):
        if event == "start":
            if root is None:
                root = el
            continue
        if el.tag in ("node", "way", "relation") and root is not None:
            root.clear()  # keep memory flat on city-sized extracts
        if el.tag == "node":
            nid = int(el.get("id"))
            lat, lon = float(el.get("lat")), float(el.get("lon"))
            coords[nid] = (lat, lon)
            tags = {t.get("k"): t.get("v") for t in el.findall("tag")}
            if tags:
                point_tags.append(((lat, lon), tags))
            el.clear()
        elif el.tag == "way":
            tags = {t.get("k"): t.get("v") for t in el.findall("tag")}
            refs = [int(n.get("ref")) for n in el.findall("nd")]
            if walkable(tags):
                ways.append((refs, way_name(tags)))
            elif address_label(tags) or (tags.get("name") and any(k in tags for k in PLACE_KEYS)):
                area_tags.append((refs, tags))
            el.clear()
        elif el.tag == "relation":
            el.clear()

    index, nodes, edges, names, name_ix = {}, [], [], [""], {"": 0}
    for refs, name in ways:
        if name not in name_ix:
            name_ix[name] = len(names)
            names.append(name)
        prev = None
        for ref in refs:
            if ref not in coords:
                prev = None
                continue
            if ref not in index:
                index[ref] = len(nodes) // 2
                nodes.extend((round(coords[ref][0], 7), round(coords[ref][1], 7)))
            cur = index[ref]
            if prev is not None and prev != cur:
                edges.extend((prev, cur, name_ix[name]))
            prev = cur

    def inside(lat, lon):
        return bbox[0] <= lat <= bbox[2] and bbox[1] <= lon <= bbox[3]

    addresses, places, seen = [], [], set()

    def add(where, label, lat, lon):
        key = (label, round(lat, 4), round(lon, 4))
        if label and inside(lat, lon) and key not in seen:
            seen.add(key)
            where.append([label, round(lat, 7), round(lon, 7)])

    for (lat, lon), tags in point_tags:
        add(addresses, address_label(tags), lat, lon)
        if tags.get("name") and any(k in tags for k in PLACE_KEYS):
            add(places, tags["name"], lat, lon)
    for refs, tags in area_tags:
        pts = [coords[r] for r in refs if r in coords]
        if not pts:
            continue
        lat = sum(p[0] for p in pts) / len(pts)
        lon = sum(p[1] for p in pts) / len(pts)
        add(addresses, address_label(tags), lat, lon)
        if tags.get("name") and any(k in tags for k in PLACE_KEYS):
            add(places, tags["name"], lat, lon)

    out = {
        "format": "word-walk-graph/1",
        "region": {"id": args.id, "name": args.name, "bbox": bbox, "declination": args.declination},
        "attribution": "Map data © OpenStreetMap contributors, ODbL 1.0 (openstreetmap.org/copyright)",
        "nodes": nodes, "edges": edges, "names": names, "addresses": addresses, "places": places,
    }
    with open(args.output, "w", encoding="utf-8") as fh:
        json.dump(out, fh, separators=(",", ":"), ensure_ascii=False)
    print(json.dumps({"region": args.id, "nodes": len(nodes) // 2, "edges": len(edges) // 3,
                      "names": len(names), "addresses": len(addresses), "places": len(places)}), file=sys.stderr)


if __name__ == "__main__":
    main()
