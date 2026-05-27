# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""
scripts/build_canyon_data.py — derive per-vantage canyon geometry
from the manual eyes-on-imagery survey.

Source of truth: apps/web/app/data/user_survey.json (4 corner pins
per canyon, NW/SW/NE/SE, dropped on building edges in Google Maps
satellite view, May 2026, verified against Esri World Imagery via
the /survey route).

Output: apps/web/app/data/street_geometry.json (schema-compatible
with the previous CSCL-derived file so snapshot.ts requires no
changes to its reader; provenance fields flip from CSCL to survey).

For each canyon, compute:
  - canyon centerline bearing = midpoint(NE, SE) → midpoint(NW, SW)
  - north building line bearing = NE → NW
  - south building line bearing = SE → SW
  - N-S building-face spread = |north - south|
  - canyon width at east + west ends
  - canyon length (centerline)
  - vantage → west-end sightline distance

The 4 AMNH-canonical vantages (observer locations) are NOT survey
corners — they're carried forward verbatim from the prior file,
because "where the photographer stands" is a separate question
from "where the building edges are."

Why this replaces CSCL:
  - CSCL traces the full administrative centerline of each street,
    including terminal segments (FDR slip ramps, Hudson bulkhead
    tie-ins) that bend off-axis. The chord across the full extent
    picks up those bends as ~0.1° error in henge-sightline terms.
  - The eyes-on survey marks only the *visible canyon edges*
    where the sun must align. That's the geometric quantity the
    engine actually needs.
  - All 4 surveys cluster within 0.04° of AMNH's published 299.1°,
    σ = 0.014°. CSCL claimed a 0.16° spread — that was digitization
    artifact, not real grid drift.

Run: uv run scripts/build_canyon_data.py
"""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path

EARTH_R_M = 6_371_008.8

# AMNH-canonical observer locations — preserved from the prior
# CSCL-derived file. These are not survey corners; they are
# "where the photographer stands at each cross-street," set by
# AMNH editorial convention.
VANTAGES = {
    "w42-5av": {
        "label": "42nd Street @ 5th Avenue",
        "vantage_lat_lon": [40.75343, -73.98075],
    },
    "w57-park": {
        "label": "57th Street @ Park Avenue",
        "vantage_lat_lon": [40.76153, -73.97055],
    },
    "w23-1av": {
        "label": "23rd Street @ 1st Avenue",
        "vantage_lat_lon": [40.73683, -73.97839],
    },
    "w14-1av": {
        "label": "14th Street @ 1st Avenue",
        "vantage_lat_lon": [40.73129, -73.98242],
    },
    "w34-park": {
        "label": "34th Street @ Park Avenue",
        "vantage_lat_lon": [40.7471886, -73.9815652],
    },
}

# Survey id (in user_survey.json) → vantage id (in our schema)
SURVEY_TO_VANTAGE = {
    "w42": "w42-5av",
    "w57": "w57-park",
    "w23": "w23-1av",
    "w14": "w14-1av",
    "w34": "w34-park",
}


def bearing_deg(p1: list[float], p2: list[float]) -> float:
    lat1, lon1 = math.radians(p1[0]), math.radians(p1[1])
    lat2, lon2 = math.radians(p2[0]), math.radians(p2[1])
    dlon = lon2 - lon1
    y = math.sin(dlon) * math.cos(lat2)
    x = math.cos(lat1) * math.sin(lat2) - math.sin(lat1) * math.cos(
        lat2
    ) * math.cos(dlon)
    return (math.degrees(math.atan2(y, x)) + 360) % 360


def haversine_m(p1: list[float], p2: list[float]) -> float:
    lat1, lon1 = math.radians(p1[0]), math.radians(p1[1])
    lat2, lon2 = math.radians(p2[0]), math.radians(p2[1])
    dlat = lat2 - lat1
    dlon = lon2 - lon1
    a = (
        math.sin(dlat / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    )
    return 2 * EARTH_R_M * math.asin(math.sqrt(a))


def midpoint(p1: list[float], p2: list[float]) -> list[float]:
    return [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2]


def derive(survey_id: str, pins: dict) -> dict:
    vantage_id = SURVEY_TO_VANTAGE[survey_id]
    vantage = VANTAGES[vantage_id]
    NW, NE, SW, SE = pins["NW"], pins["NE"], pins["SW"], pins["SE"]

    mid_E = midpoint(NE, SE)
    mid_W = midpoint(NW, SW)
    b_center = bearing_deg(mid_E, mid_W)
    b_north = bearing_deg(NE, NW)
    b_south = bearing_deg(SE, SW)

    width_east = haversine_m(NE, SE)
    width_west = haversine_m(NW, SW)
    canyon_length = haversine_m(mid_E, mid_W)

    vantage_to_west_end_m = haversine_m(vantage["vantage_lat_lon"], mid_W)

    # snapshot.ts reads: sightline_bearing_vantage_to_west_deg,
    # vantage_to_west_end_m, canyon_row_width_m, vantage_lat_lon.
    # Survey-specific fields are additive — surfaced on /survey for
    # the methodology section.
    return {
        "id": vantage_id,
        "label": vantage["label"],
        "vantage_lat_lon": vantage["vantage_lat_lon"],
        # snapshot.ts-compatible fields (canonical bearing = canyon
        # centerline, sourced from the survey)
        "sightline_bearing_vantage_to_west_deg": round(b_center, 4),
        "vantage_to_west_end_m": round(vantage_to_west_end_m, 1),
        "canyon_row_width_m": round((width_east + width_west) / 2, 2),
        # survey-derived geometry
        "bearing_centerline_deg": round(b_center, 4),
        "bearing_north_building_line_deg": round(b_north, 4),
        "bearing_south_building_line_deg": round(b_south, 4),
        "n_s_building_spread_deg": round(abs(b_north - b_south), 4),
        "canyon_width_east_m": round(width_east, 2),
        "canyon_width_west_m": round(width_west, 2),
        "canyon_length_m": round(canyon_length, 2),
        # raw pin data (carried so consumers can recompute)
        "corners_lat_lon": {
            "NW": NW,
            "NE": NE,
            "SW": SW,
            "SE": SE,
        },
    }


def main() -> int:
    survey_path = Path("apps/web/app/data/user_survey.json")
    survey = json.loads(survey_path.read_text())
    streets_raw = survey["streets"]

    # Display order: south → north (W 14 → W 57), so the file reads
    # like the canyons stack on the island. snapshot.ts indexes by
    # id, so order is purely presentation.
    order = ["w14", "w23", "w34", "w42", "w57"]
    streets = [derive(sid, streets_raw[sid]) for sid in order if sid in streets_raw]

    # Aggregate stats — handy for the survey methodology section
    bearings = [s["bearing_centerline_deg"] for s in streets]
    n = len(bearings)
    mean = sum(bearings) / n
    sigma = math.sqrt(sum((b - mean) ** 2 for b in bearings) / n)

    out = {
        "schema_version": 2,
        "source": "Manual eyes-on-imagery survey by Ivar Vong via Google Maps, May 2026",
        "method": (
            "4-corner building-face pins per canyon (NW/SW/NE/SE), "
            "dropped on the corners of the buildings that form the "
            "canyon at each end. Canyon centerline bearing = WGS84 "
            "geodesic from midpoint(NE, SE) → midpoint(NW, SW). "
            "Verified against Esri World Imagery via /survey route."
        ),
        "raw_pins_source": "apps/web/app/data/user_survey.json",
        "aggregate": {
            "mean_centerline_bearing_deg": round(mean, 4),
            "sigma_centerline_bearing_deg": round(sigma, 4),
            "spread_centerline_bearing_deg": round(
                max(bearings) - min(bearings), 4
            ),
            "amnh_published_grid_bearing_deg": 299.1,
            "max_abs_deviation_from_amnh_deg": round(
                max(abs(b - 299.1) for b in bearings), 4
            ),
        },
        "streets": streets,
    }

    out_path = Path("apps/web/app/data/street_geometry.json")
    out_path.write_text(json.dumps(out, indent=2) + "\n")
    print(f"wrote {out_path}", file=sys.stderr)
    print(
        f"  {n} canyons · mean {mean:.4f}° · σ {sigma:.4f}° · "
        f"max |Δ from AMNH 299.1°| = {out['aggregate']['max_abs_deviation_from_amnh_deg']:.4f}°",
        file=sys.stderr,
    )
    for s in streets:
        print(
            f"  {s['id']:<10} centerline {s['bearing_centerline_deg']:9.4f}°   "
            f"N-S spread {s['n_s_building_spread_deg']:.4f}°   "
            f"width {s['canyon_width_east_m']:.1f} → {s['canyon_width_west_m']:.1f} m   "
            f"length {s['canyon_length_m']:.0f} m",
            file=sys.stderr,
        )
    return 0


if __name__ == "__main__":
    sys.exit(main())
