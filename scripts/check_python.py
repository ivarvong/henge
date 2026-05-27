# /// script
# requires-python = ">=3.11"
# dependencies = ["skyfield>=1.49"]
# ///
"""
scripts/check_python.py — cross-validate the TS engine against Skyfield.

Loads scripts/positions.json (produced by scripts/dump_positions.ts),
recomputes each (sun, moon) geometric altitude/azimuth via Skyfield
backed by JPL DE440, and asserts agreement within tolerance. Exits
non-zero on drift so scripts/deploy.sh blocks the deploy.

What we cross-validate:
  - alt_geometric (refraction-free): the raw celestial-mechanics number.
    Both libraries should agree to sub-arcsecond — divergence here means
    real engine drift (VSOP87 implementation, light-time, aberration,
    nutation, frame conversions).
  - azimuth: same — refraction barely affects azimuth at the altitudes
    we sample.

What we deliberately do NOT cross-check:
  - alt_apparent (refraction-included). astronomy-engine uses Bennett 1982;
    Skyfield's altaz refraction extrapolates differently for
    below-horizon altitudes. Comparing them produces false positives
    that have nothing to do with celestial-mechanics correctness.
  - Refraction itself is a model choice, not a measurement; the right
    test is a synthetic one (compare Bennett(h) output against a table),
    which lives elsewhere.

Run: uv run scripts/check_python.py
First run downloads de440s.bsp (~32 MB) into ./.skyfield-cache/.
"""

from __future__ import annotations

import json
import sys
from datetime import datetime
from pathlib import Path

from skyfield.api import Loader, wgs84

# Tolerances. astronomy-engine claims sub-arcminute vs JPL HORIZONS;
# Skyfield is sub-arcsecond. We set a 1-arcminute bar (~0.017°) — tight
# enough to catch real drift, loose enough to absorb tiny differences
# in light-time / aberration implementation.
ALT_TOL_DEG = 0.02            # geometric: arcseconds-class
AZ_TOL_DEG = 0.02             # azimuth: arcseconds-class
APPARENT_ALT_TOL_DEG = 0.05   # apparent: small Bennett-vs-Skyfield model offset

CACHE_DIR = Path(".skyfield-cache")
FIXTURE = Path("scripts/positions.json")


def az_delta(a: float, b: float) -> float:
    """Smallest signed angle between two azimuths, in degrees."""
    return abs((((a - b) % 360) + 540) % 360 - 180)


def main() -> int:
    if not FIXTURE.exists():
        print(f"✗ fixture missing: {FIXTURE}", file=sys.stderr)
        print(
            "  Run `node --experimental-strip-types scripts/dump_positions.ts` first.",
            file=sys.stderr,
        )
        return 1

    fixtures = json.loads(FIXTURE.read_text())

    CACHE_DIR.mkdir(exist_ok=True)
    load = Loader(str(CACHE_DIR))
    eph = load("de440s.bsp")
    ts = load.timescale()
    earth, sun, moon = eph["earth"], eph["sun"], eph["moon"]

    failures: list[dict[str, object]] = []
    deltas: list[dict[str, object]] = []

    for fx in fixtures:
        dt = datetime.fromisoformat(fx["iso_utc"].replace("Z", "+00:00"))
        t = ts.from_datetime(dt)
        observer = earth + wgs84.latlon(
            latitude_degrees=fx["observer"]["lat"],
            longitude_degrees=fx["observer"]["lon"],
            elevation_m=fx["observer"]["eye_m"],
        )

        # Geometric (refraction-free): the celestial-mechanics ground truth.
        sun_alt, sun_az, _ = observer.at(t).observe(sun).apparent().altaz()
        moon_alt, moon_az, _ = observer.at(t).observe(moon).apparent().altaz()

        # Apparent (with refraction). Skyfield uses the standard atmosphere
        # too (10 °C / 1010 mbar) so we can meaningfully compare against
        # astronomy-engine's Bennett 1982. Only valid where Bennett is
        # valid (h_apparent > -1°); below that, both libraries extrapolate
        # differently and the comparison is meaningless.
        sun_alt_app, _, _ = (
            observer.at(t)
            .observe(sun)
            .apparent()
            .altaz(temperature_C=10, pressure_mbar=1010)
        )
        moon_alt_app, _, _ = (
            observer.at(t)
            .observe(moon)
            .apparent()
            .altaz(temperature_C=10, pressure_mbar=1010)
        )

        checks = [
            ("sun.alt_geometric_deg", abs(sun_alt.degrees - fx["sun"]["alt_geometric_deg"]),   ALT_TOL_DEG),
            ("sun.az_deg",             az_delta(sun_az.degrees, fx["sun"]["az_deg"]),           AZ_TOL_DEG),
            ("moon.alt_geometric_deg", abs(moon_alt.degrees - fx["moon"]["alt_geometric_deg"]), ALT_TOL_DEG),
            ("moon.az_deg",            az_delta(moon_az.degrees, fx["moon"]["az_deg"]),         AZ_TOL_DEG),
        ]

        # Refraction check — strict, but only where Bennett is valid
        # and the comparison is meaningful (h_apparent > -1°).
        if fx["sun"]["alt_apparent_deg"] > -1 and sun_alt_app.degrees > -1:
            checks.append((
                "sun.alt_apparent_deg",
                abs(sun_alt_app.degrees - fx["sun"]["alt_apparent_deg"]),
                APPARENT_ALT_TOL_DEG,
            ))
        if fx["moon"]["alt_apparent_deg"] > -1 and moon_alt_app.degrees > -1:
            checks.append((
                "moon.alt_apparent_deg",
                abs(moon_alt_app.degrees - fx["moon"]["alt_apparent_deg"]),
                APPARENT_ALT_TOL_DEG,
            ))

        deltas.append({
            "label": fx["label"],
            "sun.alt_geo": checks[0][1],
            "sun.az": checks[1][1],
            "moon.alt_geo": checks[2][1],
            "moon.az": checks[3][1],
            "sun.alt_app": abs(sun_alt_app.degrees - fx["sun"]["alt_apparent_deg"]),
            "moon.alt_app": abs(moon_alt_app.degrees - fx["moon"]["alt_apparent_deg"]),
        })

        for name, delta, tol in checks:
            if delta > tol:
                failures.append({
                    "label": fx["label"],
                    "iso_utc": fx["iso_utc"],
                    "field": name,
                    "delta_deg": round(delta, 6),
                    "tol_deg": tol,
                })

    if failures:
        print("✗ TS engine disagrees with Skyfield (DE440):", file=sys.stderr)
        print(json.dumps(failures, indent=2), file=sys.stderr)
        return 1

    print(f"✓ {len(fixtures)} positions agree with Skyfield (DE440)")
    print(f"  geometric tol: {ALT_TOL_DEG}°  ·  apparent (Bennett vs Skyfield) tol: {APPARENT_ALT_TOL_DEG}°")
    print("  max deltas (degrees):")
    fields = (
        "sun.alt_geo",
        "sun.az",
        "moon.alt_geo",
        "moon.az",
        "sun.alt_app",
        "moon.alt_app",
    )
    for f in fields:
        worst = max(deltas, key=lambda d: d[f])  # type: ignore[arg-type]
        print(f"    {f:<14s} = {worst[f]:.5f}  ({worst['label']})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
