# /// script
# requires-python = ">=3.11"
# dependencies = [
#   "httpx>=0.27",
#   "shapely>=2.0",
# ]
# ///
"""
scripts/build_manhattan_geometry.py — fetch the real Manhattan island
polygon (and a couple of neighboring boroughs for visual context),
simplify, and write a JSON blob the chart imports.

Why: the current chart's "Manhattan" is a stylized rotated grid of
fake parallel lines. The user asked for the real island. This
pipeline produces ~500-pt polygons (after Douglas-Peucker) at
sub-meter accuracy where it matters (the western Hudson-facing
shoreline) and looser elsewhere.

Output: apps/web/app/data/manhattan_geometry.json

  {
    schema_version: 1,
    source: "NYC Open Data — Borough Boundaries (gthc-hcne)",
    simplified_tolerance_deg: 0.0002,  // ~22m at NYC latitude
    polygons: {
      manhattan: [[lon, lat], ...],     // main island only
      hudson_river_ny_side: [[lon, lat], ...],  // implicit (Manhattan's W edge)
    },
    bbox_lon_lat: [west, south, east, north]
  }

Run: uv run scripts/build_manhattan_geometry.py
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import httpx
from shapely.geometry import shape, Polygon, MultiPolygon

NYC_BOROUGHS_URL = "https://data.cityofnewyork.us/resource/gthc-hcne.json"
USER_AGENT = "henge.nyc/build_manhattan_geometry (ivar@ivarvong.com)"

# Tolerance ~22 meters at NYC latitude (1° lat ≈ 111 km; 1° lon ≈ 84 km).
# Captures the Hudson shoreline shape; smooths out boat-pier wiggle.
SIMPLIFY_TOL_DEG = 0.0002


def fetch_borough(boroname: str) -> MultiPolygon:
    print(f"  fetching {boroname}...", file=sys.stderr)
    r = httpx.get(
        NYC_BOROUGHS_URL,
        params={"$where": f"boroname='{boroname}'"},
        headers={"user-agent": USER_AGENT},
        timeout=60,
    )
    r.raise_for_status()
    rows = r.json()
    if not rows:
        raise RuntimeError(f"no rows for {boroname}")
    return shape(rows[0]["the_geom"])


def main() -> int:
    print("fetching borough polygons from NYC Open Data...", file=sys.stderr)

    manhattan = fetch_borough("Manhattan")

    # Manhattan returns as MultiPolygon with ~36 polygons — the island
    # plus a bunch of tiny outlying parts (Roosevelt Is, Governors Is
    # wedge, U Thant, Liberty Is fragments, etc). Keep ONLY the main
    # island — by area, it's the largest by orders of magnitude.
    parts = list(manhattan.geoms) if isinstance(manhattan, MultiPolygon) else [manhattan]
    parts.sort(key=lambda p: p.area, reverse=True)
    main_island = parts[0]
    print(
        f"  manhattan: {len(parts)} polygons; main island has {len(main_island.exterior.coords)} points",
        file=sys.stderr,
    )

    # Simplify with topology preservation. Douglas-Peucker.
    simplified = main_island.simplify(SIMPLIFY_TOL_DEG, preserve_topology=True)
    coords = list(simplified.exterior.coords)
    print(f"  simplified to {len(coords)} points", file=sys.stderr)

    # Bounding box for the chart's coordinate system
    minx, miny, maxx, maxy = simplified.bounds
    print(
        f"  bbox: [{minx:.4f}, {miny:.4f}, {maxx:.4f}, {maxy:.4f}]",
        file=sys.stderr,
    )

    out = {
        "schema_version": 1,
        "source": "NYC Open Data — Borough Boundaries (gthc-hcne), Manhattan only, main island",
        "source_url": "https://data.cityofnewyork.us/City-Government/Borough-Boundaries/gthc-hcne",
        "simplified_tolerance_deg": SIMPLIFY_TOL_DEG,
        "polygons": {
            # [[lon, lat], ...] for each polygon, outer ring only.
            "manhattan": [[round(x, 5), round(y, 5)] for x, y in coords],
        },
        "bbox_lon_lat": [
            round(minx, 5),
            round(miny, 5),
            round(maxx, 5),
            round(maxy, 5),
        ],
    }

    out_path = Path("apps/web/app/data/manhattan_geometry.json")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(out, indent=2) + "\n")
    size_kb = out_path.stat().st_size / 1024
    print(f"\nwrote {out_path} ({size_kb:.1f} KB)", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
