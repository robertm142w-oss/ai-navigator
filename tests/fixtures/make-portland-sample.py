#!/usr/bin/env python3
"""Writes portland-downtown-sample.osm: SYNTHETIC test data shaped like downtown Portland.

Street names and rough positions follow the real grid, but the geometry is a simplified
lattice made for tests. It is not surveyed map data and must not be used for real walks.
"""
from pathlib import Path

AVES = [("SW Broadway", -122.6802), ("SW 6th Ave", -122.6789), ("SW 5th Ave", -122.6777), ("SW 4th Ave", -122.6764)]
STREETS = [("SW Washington St", 45.5205), ("SW Alder St", 45.5198), ("SW Morrison St", 45.5191),
           ("SW Yamhill St", 45.5184), ("SW Taylor St", 45.5177), ("SW Salmon St", 45.5170)]
nodes, ways, nid, wid = [], [], 1, 1
grid = {}
def node(lat, lon, tags=None):
    global nid
    nodes.append((nid, lat, lon, tags or {})); nid += 1
    return nid - 1
def way(refs, tags):
    global wid
    ways.append((wid, refs, tags)); wid += 1
for si, (_, lat) in enumerate(STREETS):
    for ai, (_, lon) in enumerate(AVES):
        grid[si, ai] = node(lat, lon)
for ai, (name, _) in enumerate(AVES):
    way([grid[si, ai] for si in range(len(STREETS))], {"highway": "tertiary", "name": name, "sidewalk": "both"})
for si, (name, _) in enumerate(STREETS):
    way([grid[si, ai] for ai in range(len(AVES))], {"highway": "residential", "name": name})
# Diagonal walkway across the square (Broadway & Morrison -> 6th & Yamhill)
mid = node(45.51875, -122.67955)
way([grid[2, 0], mid, grid[3, 1]], {"highway": "footway"})
# Excluded: freeway and a no-foot path
a, b = node(45.5170, -122.6840), node(45.5205, -122.6840)
way([a, b], {"highway": "motorway", "name": "I-405"})
way([grid[0, 3], grid[5, 0]], {"highway": "footway", "foot": "no", "name": "Closed Shortcut"})
# Disconnected island inside the coverage box
i1, i2 = node(45.5300, -122.6600), node(45.5300, -122.6590)
way([i1, i2], {"highway": "residential", "name": "NE Island Ct"})
# Places and addresses
node(45.51875, -122.67955, {"name": "Pioneer Courthouse Square", "leisure": "park"})
node(45.5193, -122.6779, {"name": "Morrison Market", "shop": "convenience"})
node(45.51795, -122.6766, {"addr:housenumber": "820", "addr:street": "SW 4th Ave"})
node(45.5201, -122.6803, {"addr:housenumber": "1000", "addr:street": "SW Broadway"})
node(45.5300, -122.6595, {"addr:housenumber": "5", "addr:street": "NE Island Ct"})
out = ['<?xml version="1.0" encoding="UTF-8"?>', '<osm version="0.6" generator="make-portland-sample (synthetic)">']
for i, lat, lon, tags in nodes:
    if tags:
        out.append(f'  <node id="{i}" lat="{lat}" lon="{lon}">')
        out += [f'    <tag k="{k}" v="{v}"/>' for k, v in tags.items()]
        out.append('  </node>')
    else:
        out.append(f'  <node id="{i}" lat="{lat}" lon="{lon}"/>')
for i, refs, tags in ways:
    out.append(f'  <way id="{i}">')
    out += [f'    <nd ref="{r}"/>' for r in refs]
    out += [f'    <tag k="{k}" v="{v}"/>' for k, v in tags.items()]
    out.append('  </way>')
out.append('</osm>')
Path(__file__).with_name("portland-downtown-sample.osm").write_text("\n".join(out) + "\n")
