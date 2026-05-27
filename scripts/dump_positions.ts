// scripts/dump_positions.ts — write fixture for the Python cross-check.
//
// Loads the @hengenyc/physics engine and computes (sun, moon) state at
// a fixed set of canonical instants — the four AMNH-published 2026
// Manhattanhenge events plus the spring equinox and summer solstice
// for breadth. Writes JSON that scripts/check_python.py consumes.
//
// Run: node --experimental-strip-types scripts/dump_positions.ts
// (Node 22.6+ strips TS types at load time; no tsx / vite-node needed.)

import { writeFileSync } from "node:fs";
import {
  AMNH_OBSERVER,
  moon_state,
  sun_state,
} from "@hengenyc/physics";

interface fixture_instant {
  readonly label: string;
  readonly iso_utc: string;
}

const INSTANTS: ReadonlyArray<fixture_instant> = [
  { label: "AMNH 2026 May 28 Half Sun on the Grid", iso_utc: "2026-05-29T00:13:16.233Z" },
  { label: "AMNH 2026 May 29 Full Sun on the Grid", iso_utc: "2026-05-30T00:12:44.173Z" },
  { label: "AMNH 2026 Jul 11 Full Sun on the Grid", iso_utc: "2026-07-12T00:19:46.082Z" },
  { label: "AMNH 2026 Jul 12 Half Sun on the Grid", iso_utc: "2026-07-13T00:20:30.837Z" },
  { label: "Spring equinox 2026 (approx)",          iso_utc: "2026-03-20T14:46:00Z" },
  { label: "Summer solstice 2026 (approx)",         iso_utc: "2026-06-21T08:24:00Z" },
];

const out = INSTANTS.map((x) => {
  const t = new Date(x.iso_utc);
  const s = sun_state(AMNH_OBSERVER, t);
  const m = moon_state(AMNH_OBSERVER, t);
  return {
    label: x.label,
    iso_utc: x.iso_utc,
    observer: {
      lat: AMNH_OBSERVER.lat,
      lon: AMNH_OBSERVER.lon,
      eye_m: AMNH_OBSERVER.eye_m,
    },
    sun: {
      alt_apparent_deg: s.alt_apparent,
      alt_geometric_deg: s.alt_geometric,
      az_deg: s.az,
      semi_diameter_deg: s.semi_diameter_deg,
    },
    moon: {
      alt_apparent_deg: m.alt_apparent,
      alt_geometric_deg: m.alt_geometric,
      az_deg: m.az,
      semi_diameter_deg: m.semi_diameter_deg,
      illumination: m.illumination,
    },
  };
});

writeFileSync("scripts/positions.json", JSON.stringify(out, null, 2));
console.log(`wrote ${out.length} positions to scripts/positions.json`);
