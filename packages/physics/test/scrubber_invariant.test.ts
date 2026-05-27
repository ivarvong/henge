// CI gate: the year-scrubber data shipped to the client must agree
// with AMNH's published henge dates.
//
// The invariant: on each AMNH-published Manhattanhenge date,
// sun_az_at_apparent_alt(AMNH_OBSERVER, that day, the AMNH alt for
// this event's label) must equal the grid bearing (299.1°) within a
// tight tolerance. Half Sun events use alt = 0.5°; Full Sun events
// use alt = 0.5° + 16′ = 0.7667°.
//
// Why this test exists: a real bug shipped where we stored the sun's
// azimuth at *geometric sunset* (alt ≈ 0°) instead of at the AMNH
// horizon altitude. The chart silently disagreed with the published
// henge dates by ~0.5°. Engine cross-check (amnh.test.ts) passed
// because it uses manhattanhenge_events which solves az+alt
// simultaneously; the chart's per-day scrubber data was a separate,
// unchecked code path. This test closes the gap.

import { describe, expect, it } from "vitest";
import {
  AMNH_AZIMUTH_DEG,
  AMNH_FULL_SUN_ALT_DEG,
  AMNH_HALF_SUN_ALT_DEG,
  AMNH_OBSERVER,
  sun_az_at_apparent_alt,
} from "../src/henge";

interface published_event {
  readonly ny_date: string;
  readonly label: "half" | "full";
}

// Published AMNH henge dates for 2026 (mirrors amnh.test.ts).
const AMNH_2026: ReadonlyArray<published_event> = [
  { ny_date: "2026-05-28", label: "half" },
  { ny_date: "2026-05-29", label: "full" },
  { ny_date: "2026-07-11", label: "full" },
  { ny_date: "2026-07-12", label: "half" },
];

// Tolerance: 0.4° of azimuth. Tight enough to catch the original
// "az at geometric sunset" bug (which was ~0.5° off on May 28) but
// loose enough to accommodate the fact that AMNH's labels are
// discrete-day approximations — the engine's az=299.1° crossing on
// some dates is at a slightly different altitude than the band's
// target (e.g., July 11 crosses at alt=0.94°, not 0.77°), so
// measuring "az at fixed alt = AMNH target" inherits that offset.
const AZ_TOLERANCE_DEG = 0.4;

describe("year-scrubber invariant — chart agrees with AMNH dates", () => {
  for (const ev of AMNH_2026) {
    const target_alt =
      ev.label === "half" ? AMNH_HALF_SUN_ALT_DEG : AMNH_FULL_SUN_ALT_DEG;
    it(`${ev.label} sun on ${ev.ny_date}: az at apparent alt ${target_alt}° should equal grid bearing`, () => {
      // Anchor at NY-local noon for the date. The function scans
      // forward to find this day's descending crossing. Passing UTC
      // midnight here would silently scan the PREVIOUS NY-local day's
      // sunset — the original bug.
      const ny_noon = new Date(`${ev.ny_date}T16:00:00Z`);
      const az = sun_az_at_apparent_alt(AMNH_OBSERVER, ny_noon, target_alt);
      expect(az, "sun_az_at_apparent_alt returned null").not.toBeNull();
      const az_v = az as number;
      const diff = Math.abs(az_v - AMNH_AZIMUTH_DEG);
      expect(
        diff,
        `On ${ev.ny_date} (${ev.label}), sun at alt ${target_alt}° is at az ${az_v.toFixed(3)}°; ` +
          `expected ${AMNH_AZIMUTH_DEG.toFixed(3)}° ± ${AZ_TOLERANCE_DEG}° (diff ${diff.toFixed(3)}°). ` +
          `If this fails, the year-scrubber data and the published henge dates have drifted.`,
      ).toBeLessThan(AZ_TOLERANCE_DEG);
    });
  }
});
