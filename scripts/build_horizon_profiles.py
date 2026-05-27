# /// script
# requires-python = ">=3.11"
# dependencies = [
#   "httpx>=0.27",
#   "shapely>=2.0",
#   "pyproj>=3.6",
# ]
# ///
"""
scripts/build_horizon_profiles.py — compute real per-vantage horizon
altitudes from NYC Open Data building footprints.

For each AMNH-canonical Manhattanhenge vantage, cast a ray westward at
the cross-street bearing (299.1°). Walk all buildings whose footprint
lies within a narrow corridor along that ray. For each, compute the
apparent altitude its roof would have from the observer's eye height
at the vantage. Report the maximum — that's the effective horizon
altitude the sun must clear before "Half Sun on the Grid" can happen.

This replaces AMNH's single published 0.5° altitude constant (which is
calibrated for 42nd Street) with a *computed* per-vantage value, so
shorter cross-streets (14th, 23rd) get their own correct alignment
times instead of inheriting 42nd's.

Data source:
  NYC Open Data — Building Footprints
  https://data.cityofnewyork.us/Housing-Development/Building-Footprints/nqwf-w8eh
  Queried via Socrata OData with a per-vantage bbox filter.

Methodology (deliberately simple V1):
  - Sightline corridor: 30 m perpendicular half-width along the ray.
  - Ray extent: 5 km from vantage westward (clears all relevant
    Manhattan buildings before the Hudson).
  - Building height: `height_roof` field (feet ASL) minus
    `ground_elevation_m` (estimated; NYC is near sea level so we use
    the building dataset's own `groundelev` field where present).
  - Observer eye height: 1.7 m above ground (standard pedestrian).
  - Apparent altitude: atan2(building_top - observer_eye, distance_m).
  - Output: per-vantage `horizon_alt_deg` (max apparent altitude found).

Output JSON written to packages/physics/src/horizon_profiles.json
and consumed by the runtime engine.

Run: uv run scripts/build_horizon_profiles.py
"""

from __future__ import annotations

import json
import math
import sys
from dataclasses import dataclass, asdict
from pathlib import Path
from typing import Iterable

import httpx
from pyproj import Geod, Transformer
from shapely.geometry import Polygon, Point, LineString
from shapely.ops import transform as shp_transform, nearest_points

# ---------- vantages (must match apps/web/app/components/vantages.tsx)

@dataclass(frozen=True)
class Vantage:
    id: str
    label: str
    lat: float
    lon: float
    bearing_deg: float  # outbound azimuth (west along the street)

# Per-street OSM-derived bearings. The cross-streets aren't perfectly
# parallel — the "Manhattan grid" is an idealization. Using the actual
# street bearing keeps the ray on the street's centerline instead of
# drifting into adjacent buildings at long distances.
#   W 42nd  : 298.995° (matches AMNH-published 298.9°)
#   W 57th  : 299.188°
#   W 14th  : 298.160°
#   W 23rd  : 299.100° (default; not measured)
VANTAGES: tuple[Vantage, ...] = (
    Vantage("w42-5av", "42nd Street @ 5th Avenue", 40.75343, -73.98075, 298.995),
    Vantage("w57-park", "57th Street @ Park Avenue", 40.76153, -73.97055, 299.188),
    Vantage("w23-1av", "23rd Street @ 1st Avenue", 40.73683, -73.97839, 299.100),
    Vantage("w14-1av", "14th Street @ 1st Avenue", 40.73129, -73.98242, 298.160),
)

OBSERVER_EYE_M = 1.7  # standard pedestrian eye height
RAY_LENGTH_M = 5_000  # clears all Manhattan buildings west of any vantage
CORRIDOR_HALF_WIDTH_M = 30  # ~one building parcel either side of the centerline
FEET_PER_M = 3.28084

NYC_OPEN_DATA = "https://data.cityofnewyork.us/resource/5zhs-2jue.json"
# 5zhs-2jue is "BUILDING" (Planimetric Building footprints). Fields:
#   the_geom (MULTIPOLYGON, EPSG:4326)
#   height_roof (feet, roof above ground)
#   ground_elevation (feet, ground above sea level)
#   bin (building identification number)
#   construction_year, feature_code, ...

# Use a local-area equidistant projection for accurate distances:
# UTM zone 18N (covers NYC) gives meter coordinates within sub-meter
# accuracy for distances < tens of km.
WGS84 = "EPSG:4326"
UTM18N = "EPSG:32618"
to_utm = Transformer.from_crs(WGS84, UTM18N, always_xy=True).transform
geod = Geod(ellps="WGS84")


# ---------- ray + corridor construction (in UTM, meters)

def build_corridor(vantage: Vantage) -> tuple[Point, LineString, Polygon]:
    """Build the vantage point, ray, and corridor polygon — all in UTM meters."""
    v_lon_lat = (vantage.lon, vantage.lat)
    v_utm = Point(to_utm(*v_lon_lat))
    # Bearing → unit vector in UTM. Azimuth 0=N, 90=E, 180=S, 270=W.
    az_rad = math.radians(vantage.bearing_deg)
    dx, dy = math.sin(az_rad), math.cos(az_rad)
    # Endpoint of the ray
    end = (v_utm.x + dx * RAY_LENGTH_M, v_utm.y + dy * RAY_LENGTH_M)
    ray = LineString([(v_utm.x, v_utm.y), end])
    # Corridor: buffer the ray by the half-width. Returns a rectangle
    # plus rounded caps; we only care about the rectangle.
    corridor = ray.buffer(CORRIDOR_HALF_WIDTH_M, cap_style=2)
    return v_utm, ray, corridor


def vantage_bbox_wgs84(vantage: Vantage) -> tuple[float, float, float, float]:
    """A WGS84 bbox covering the corridor, with some pad for safety."""
    # Compute the endpoint via geod (for accuracy)
    end_lon, end_lat, _ = geod.fwd(vantage.lon, vantage.lat, vantage.bearing_deg, RAY_LENGTH_M)
    min_lon = min(vantage.lon, end_lon) - 0.003
    max_lon = max(vantage.lon, end_lon) + 0.003
    min_lat = min(vantage.lat, end_lat) - 0.003
    max_lat = max(vantage.lat, end_lat) + 0.003
    return (min_lon, min_lat, max_lon, max_lat)


# ---------- NYC Open Data query

def fetch_buildings_in_bbox(bbox: tuple[float, float, float, float]) -> list[dict]:
    """Fetch building footprints whose centroid lies within the bbox.

    We over-fetch (the corridor is a thin strip inside the bbox) and
    filter precisely in Python with the corridor polygon.
    """
    min_lon, min_lat, max_lon, max_lat = bbox
    # SoQL: intersects with the bbox polygon
    where = (
        f"intersects(the_geom, "
        f"'POLYGON(({min_lon} {min_lat}, {max_lon} {min_lat}, "
        f"{max_lon} {max_lat}, {min_lon} {max_lat}, {min_lon} {min_lat}))')"
    )
    params = {
        "$where": where,
        "$select": "the_geom, height_roof, ground_elevation, bin",
        "$limit": "50000",
    }
    headers = {
        "user-agent": "henge.nyc/build_horizon_profiles (ivar@ivarvong.com)",
    }
    print(f"  fetching buildings in {bbox} ...", file=sys.stderr)
    r = httpx.get(NYC_OPEN_DATA, params=params, headers=headers, timeout=60)
    r.raise_for_status()
    rows = r.json()
    print(f"  fetched {len(rows)} buildings", file=sys.stderr)
    return rows


def parse_geom(geom: dict) -> Polygon | None:
    """Parse a GeoJSON MultiPolygon from Socrata into a unioned Polygon."""
    if geom is None:
        return None
    if geom.get("type") == "MultiPolygon":
        # Take the union of all polygons in the multipolygon
        from shapely.geometry import shape
        try:
            mp = shape(geom)
            return mp
        except Exception:
            return None
    if geom.get("type") == "Polygon":
        from shapely.geometry import shape
        try:
            return shape(geom)
        except Exception:
            return None
    return None


# ---------- horizon computation

@dataclass
class HorizonHit:
    distance_m: float
    height_m: float
    apparent_alt_deg: float
    name: str | None


def compute_horizon(vantage: Vantage) -> dict:
    v_utm, ray, corridor = build_corridor(vantage)
    bbox = vantage_bbox_wgs84(vantage)
    rows = fetch_buildings_in_bbox(bbox)

    # For each building: project the footprint to UTM, intersect with
    # the (zero-width) sightline ray. The corridor here is only the
    # coarse pre-filter — the actual hit test is the ray-polygon
    # intersection, which is what determines whether a building's
    # footprint physically blocks the sun at this exact bearing.
    hits: list[HorizonHit] = []
    for row in rows:
        geom_wgs = parse_geom(row.get("the_geom"))
        if geom_wgs is None:
            continue
        try:
            geom_utm = shp_transform(lambda x, y, z=None: to_utm(x, y), geom_wgs)
        except Exception:
            continue
        # Coarse: is the building anywhere near the corridor?
        if not geom_utm.intersects(corridor):
            continue
        # Exact: does the building's footprint cross the actual
        # sightline ray? (Width-zero LineString — only buildings whose
        # polygon spans across the bearing block the sun.)
        intersection = geom_utm.intersection(ray)
        if intersection.is_empty:
            continue
        height_roof_ft = row.get("height_roof")
        if height_roof_ft is None:
            continue
        try:
            height_m = float(height_roof_ft) / FEET_PER_M
        except (TypeError, ValueError):
            continue
        if height_m <= 0:
            continue
        # Distance: closest point of the intersection back to the
        # vantage. The closer end is the one that determines the
        # highest apparent altitude this building subtends along the
        # bearing.
        distance_m = v_utm.distance(intersection)
        if distance_m <= 2:  # skip the vantage point itself
            continue
        relative_height_m = height_m - OBSERVER_EYE_M
        if relative_height_m <= 0:
            continue
        alt_deg = math.degrees(math.atan2(relative_height_m, distance_m))
        hits.append(
            HorizonHit(
                distance_m=distance_m,
                height_m=height_m,
                apparent_alt_deg=alt_deg,
                name=f"BIN {row.get('bin')}" if row.get("bin") else None,
            )
        )

    if not hits:
        return {
            "id": vantage.id,
            "label": vantage.label,
            "horizon_alt_deg": 0.0,
            "tallest_hit": None,
            "hit_count": 0,
            "notes": "no buildings intersected the corridor",
        }

    hits.sort(key=lambda h: h.apparent_alt_deg, reverse=True)
    tallest = hits[0]
    return {
        "id": vantage.id,
        "label": vantage.label,
        "horizon_alt_deg": round(tallest.apparent_alt_deg, 3),
        "tallest_hit": {
            "distance_m": round(tallest.distance_m, 1),
            "height_m": round(tallest.height_m, 1),
            "apparent_alt_deg": round(tallest.apparent_alt_deg, 3),
            "name": tallest.name,
        },
        "hit_count": len(hits),
        "top_3": [
            {
                "distance_m": round(h.distance_m, 1),
                "height_m": round(h.height_m, 1),
                "apparent_alt_deg": round(h.apparent_alt_deg, 3),
                "name": h.name,
            }
            for h in hits[:3]
        ],
    }


# ---------- main

def main() -> int:
    print("computing horizon profiles for each vantage...", file=sys.stderr)
    out = {
        "schema_version": 1,
        "source": "NYC Open Data — Planimetric Building Footprints (5zhs-2jue)",
        "source_url": "https://data.cityofnewyork.us/dataset/Building-Footprints/5zhs-2jue",
        "methodology": (
            "For each vantage, cast a zero-width sightline ray from the "
            "intersection at the per-street OSM bearing. Pre-filter "
            "buildings by 60m-wide corridor (coarse), then keep only "
            "those whose footprint polygon physically intersects the "
            "ray. For each hit, compute apparent altitude = "
            "atan2(roof_height - eye, distance_along_ray). V1 limitation: "
            "the ray is a 1-D centerline, so the result is sensitive to "
            "GPS imprecision in the vantage and small bearing errors. A "
            "production-grade pipeline would compute the per-degree "
            "horizon profile by sweeping a fan of rays across the sun's "
            "0.5° angular diameter."
        ),
        "observer_eye_m": OBSERVER_EYE_M,
        "ray_length_m": RAY_LENGTH_M,
        "corridor_half_width_m": CORRIDOR_HALF_WIDTH_M,
        "vantages": {},
    }
    for v in VANTAGES:
        print(f"\n[{v.id}] {v.label}", file=sys.stderr)
        try:
            result = compute_horizon(v)
            out["vantages"][v.id] = result
            print(
                f"  horizon = {result['horizon_alt_deg']:.3f}° "
                f"({result['hit_count']} hits)",
                file=sys.stderr,
            )
            if result.get("tallest_hit"):
                t = result["tallest_hit"]
                print(
                    f"  tallest: {t['name'] or '(unnamed)'} — "
                    f"{t['height_m']:.1f}m @ {t['distance_m']:.0f}m → {t['apparent_alt_deg']:.3f}°",
                    file=sys.stderr,
                )
        except Exception as e:
            print(f"  error: {e}", file=sys.stderr)
            out["vantages"][v.id] = {"error": str(e)}

    out_path = Path("packages/physics/src/horizon_profiles.json")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(out, indent=2) + "\n")
    print(f"\nwrote {out_path}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
