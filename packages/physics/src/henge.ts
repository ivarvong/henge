// Manhattanhenge primitive: when does the sun (or moon) cross a compass
// bearing on its descending arc, and what is its apparent altitude there?
//
// One algorithm, two layers:
//   az_crossing_event(body, observer, day, az)  →  raw event for one day
//   find_az_crossings(...)                       →  scan a date range, filter
//                                                   to a "near horizon" window
//
// AMNH's Manhattanhenge model is this with three named constants on top:
//   azimuth     = 299.1°    Tyson + Faherty's measurement of the grid + 29° rotation
//   horizon_alt = 0.5°      the Palisades + NJ skyline rise above geometric horizon
//   semi_diam   = 16'/60    the sun's apparent radius (fixed in AMNH's pipeline)
// "Half sun" = sun center on horizon → apparent_alt = 0.5°.
// "Full sun" = lower limb on horizon → apparent_alt = 0.5° + 16'/60 = 0.7667°.
//
// Reference observer: 5th Avenue & 42nd Street (40.753496°N, 73.980891°W).
// AMNH publishes one set of times calibrated from this point. Cross-streets
// see the alignment within tens of seconds; the differentiator is the local
// horizon, not the bearing. v1 ships one set of dates per cycle. Per-street
// horizon (DSM-derived) is v2.
//
// Sources:
//   Tyson, "City of Stars", Natural History magazine, 1997.
//   Faherty, AMNH Manhattanhenge video (azimuth, horizon, half/full conventions).
//   amnh.org Hayden Planetarium "When is the next Manhattanhenge?"

import {
  body_alt_az,
  moon_illumination_at,
  STANDARD_ATMOSPHERE,
  type atmosphere,
  type observer,
} from "./ephemeris";

// ---------- AMNH conventions

export const AMNH_AZIMUTH_DEG = 299.1;
export const AMNH_HORIZON_ALT_DEG = 0.5;
export const AMNH_SOLAR_SEMIDIAM_DEG = 16 / 60;
export const AMNH_HALF_SUN_ALT_DEG = AMNH_HORIZON_ALT_DEG;
export const AMNH_FULL_SUN_ALT_DEG = AMNH_HORIZON_ALT_DEG + AMNH_SOLAR_SEMIDIAM_DEG;

export const AMNH_OBSERVER: observer = {
  lat: 40.75343,
  lon: -73.98075,
  eye_m: 30,
  label: "5th Avenue at 42nd Street (AMNH canonical)",
};

// ---------- Types

export type body = "sun" | "moon";

export interface henge_event {
  datetime_utc: string;
  body: body;
  // Apparent (refraction-corrected) coordinates of the body at the moment.
  body_az: number;
  body_alt: number;
  // Sun's apparent altitude at the same moment, for sky/twilight context.
  // Equal to body_alt when body === "sun".
  sun_alt_deg: number;
  moon_illumination: number | null;
  moon_waxing: boolean | null;
}

export type amnh_label = "half" | "full";

export interface manhattanhenge_event extends henge_event {
  amnh_label: amnh_label;
  // Signed: body_alt - target_alt. Negative = sun lower than ideal.
  miss_alt_deg: number;
}

// ---------- Sun azimuth at a chosen apparent altitude (single day)
//
// For the year-scrubber chart: we need the sun's azimuth at the
// AMNH-defined horizon altitude (0.5°), not at geometric sunset
// (alt = 0°). At those two different altitudes the azimuth differs
// by ~0.5° (the sun's path swings noticeably in the last minute
// before sunset). Using the wrong one makes the chart disagree with
// the published henge dates.
//
// Returns the azimuth (degrees, 0=N CW) at the moment on the
// descending arc when the sun's apparent altitude equals
// target_alt_deg. null if the bracketing fails (e.g., the sun never
// gets that high that day at this latitude — won't happen for the
// values we use).

export function sun_az_at_apparent_alt(
  observer: observer,
  anchor_utc: Date,
  target_alt_deg: number,
  atm: atmosphere = STANDARD_ATMOSPHERE,
): number | null {
  // The input is intended as an "anchor" inside the local day whose
  // evening descending crossing we want — typically NY-local noon
  // (UTC 16:00 in EDT, 17:00 in EST). We scan FORWARD 18 hours so
  // we always land on this day's sunset, never the previous one.
  //
  // Anchoring at UTC midnight (and scanning forward) silently picks
  // up the PREVIOUS NY-local day's sunset, because UTC midnight is
  // 8 PM in NY the day before. That bug shipped once and broke the
  // year-scrubber; see test/scrubber_invariant.test.ts.
  const window_start = anchor_utc.getTime();
  const window_end = window_start + 18 * 3600_000;
  let prev_t = window_start;
  let prev_alt = body_alt_az("sun", observer, new Date(prev_t), atm).alt;
  for (let t = window_start + STEP_MS; t <= window_end; t += STEP_MS) {
    const cur_alt = body_alt_az("sun", observer, new Date(t), atm).alt;
    if (prev_alt > target_alt_deg && cur_alt <= target_alt_deg) {
      let lo = prev_t;
      let hi = t;
      for (let i = 0; i < 30; i++) {
        const mid = (lo + hi) / 2;
        const a = body_alt_az("sun", observer, new Date(mid), atm).alt;
        if (a > target_alt_deg) lo = mid;
        else hi = mid;
      }
      return body_alt_az("sun", observer, new Date((lo + hi) / 2), atm).az;
    }
    prev_t = t;
    prev_alt = cur_alt;
  }
  return null;
}

// ---------- Az-crossing solver (single day)

const STEP_MS = 30 * 60 * 1000;
const WINDOW_HOURS = 28; // covers any NY-local sunset within this UTC day

export function find_az_crossing(
  body: body,
  observer: observer,
  day_utc: Date,
  target_az_deg: number,
  atm: atmosphere = STANDARD_ATMOSPHERE,
): Date | null {
  const day_start = Date.UTC(
    day_utc.getUTCFullYear(),
    day_utc.getUTCMonth(),
    day_utc.getUTCDate(),
  );
  const window_end = day_start + WINDOW_HOURS * 3600 * 1000;

  const probe = (t: number) => {
    const r = body_alt_az(body, observer, new Date(t), atm);
    return { d: ((r.az - target_az_deg + 540) % 360) - 180, alt: r.alt };
  };

  let prev_t = day_start;
  let prev = probe(prev_t);
  let bracket_lo = -1;
  for (let t = day_start + STEP_MS; t <= window_end; t += STEP_MS) {
    const cur = probe(t);
    // Descending crossing: signed az diff goes negative → non-negative as
    // the body moves westward through target_az. Filter alt < 30° to skip
    // morning crossings of the same azimuth at high altitude.
    if (prev.d < 0 && cur.d >= 0 && cur.alt < 30) {
      bracket_lo = prev_t;
      break;
    }
    prev_t = t;
    prev = cur;
  }
  if (bracket_lo < 0) return null;

  let lo = bracket_lo;
  let hi = lo + STEP_MS;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (probe(mid).d < 0) lo = mid;
    else hi = mid;
  }
  return new Date((lo + hi) / 2);
}

// ---------- Az-crossing event (one day)

export function az_crossing_event(
  body: body,
  observer: observer,
  day_utc: Date,
  target_az_deg: number,
  atm: atmosphere = STANDARD_ATMOSPHERE,
): henge_event | null {
  const t = find_az_crossing(body, observer, day_utc, target_az_deg, atm);
  if (!t) return null;
  const pos = body_alt_az(body, observer, t, atm);
  const sun_alt = body === "sun" ? pos.alt : body_alt_az("sun", observer, t, atm).alt;
  let moon_illum: number | null = null;
  let moon_waxing: boolean | null = null;
  if (body === "moon") {
    const m = moon_illumination_at(t);
    moon_illum = m.illumination;
    moon_waxing = m.waxing;
  }
  return {
    datetime_utc: t.toISOString(),
    body,
    body_az: pos.az,
    body_alt: pos.alt,
    sun_alt_deg: sun_alt,
    moon_illumination: moon_illum,
    moon_waxing,
  };
}

// ---------- Date-range scanner

const ONE_DAY_MS = 86400000;

export interface find_az_crossings_options {
  // Apparent-altitude window in degrees; events outside the window are dropped.
  // Default [-0.5, 1.5] is a generous Manhattanhenge band (catches half + full
  // pairs and one-day cushion). Use [-0.5, 0.5] for "sun at horizon" (flat-
  // horizon arbitrary lines), or [-1.0, 1.5] for a wider moon search.
  alt_window_deg?: [number, number];
}

export function find_az_crossings(
  body: body,
  observer: observer,
  target_az_deg: number,
  start: Date,
  end: Date,
  opts: find_az_crossings_options = {},
  atm: atmosphere = STANDARD_ATMOSPHERE,
): henge_event[] {
  const [alt_lo, alt_hi] = opts.alt_window_deg ?? [-0.5, 1.5];
  const events: henge_event[] = [];
  const day0 = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate());
  for (let t = day0; t < end.getTime(); t += ONE_DAY_MS) {
    const ev = az_crossing_event(body, observer, new Date(t), target_az_deg, atm);
    if (!ev) continue;
    if (ev.body_alt < alt_lo || ev.body_alt > alt_hi) continue;
    // Dedupe near-duplicates: with the 28-hour search window, the same event
    // can be found by adjacent UTC days. Drop a later event within 12 h of
    // the previous one we kept.
    const last = events[events.length - 1];
    if (last) {
      const gap = new Date(ev.datetime_utc).getTime() - new Date(last.datetime_utc).getTime();
      if (gap < 12 * 3600 * 1000) continue;
    }
    events.push(ev);
  }
  return events;
}

// ---------- Manhattanhenge: AMNH conventions, classified into half/full

// AMNH publishes the first 2 consecutive days of each henge cycle whose
// apparent altitude at the az-crossing falls in the visible band
// [horizon − 0.1°, horizon + 0.5°]. Within the pair: lower-alt day is
// "half" (sun's center near horizon), higher-alt day is "full" (lower limb
// near horizon). This reproduces AMNH's published 2026 dates exactly:
//   May 28 (alt 0.45°) half + May 29 (alt 0.63°) full
//   Jul 11 (alt 0.94°) full + Jul 12 (alt 0.77°) half
const AMNH_VISIBLE_ALT_LO = AMNH_HORIZON_ALT_DEG - 0.1;
const AMNH_VISIBLE_ALT_HI = AMNH_HORIZON_ALT_DEG + 0.5;

export function manhattanhenge_events(
  start: Date,
  end: Date,
  observer: observer = AMNH_OBSERVER,
  atm: atmosphere = STANDARD_ATMOSPHERE,
  target_az_deg: number = AMNH_AZIMUTH_DEG,
): manhattanhenge_event[] {
  const raw = find_az_crossings(
    "sun",
    observer,
    target_az_deg,
    start,
    end,
    { alt_window_deg: [AMNH_VISIBLE_ALT_LO, AMNH_VISIBLE_ALT_HI] },
    atm,
  );
  if (raw.length === 0) return [];

  // Cluster days that belong to the same henge cycle. The May and July
  // cycles are ~6 weeks apart; within a cycle, qualifying days are
  // consecutive. Gap > 14 days = different cycle.
  const cycles: henge_event[][] = [[raw[0]]];
  for (const ev of raw.slice(1)) {
    const last_cycle = cycles[cycles.length - 1];
    const last = last_cycle[last_cycle.length - 1];
    const gap_days = (new Date(ev.datetime_utc).getTime() - new Date(last.datetime_utc).getTime()) / ONE_DAY_MS;
    if (gap_days < 14) last_cycle.push(ev);
    else cycles.push([ev]);
  }

  const out: manhattanhenge_event[] = [];
  for (const cycle of cycles) {
    const pair = cycle.slice(0, 2);
    if (pair.length === 1) {
      // Solo qualifying day — label by altitude proximity to the closer target.
      const ev = pair[0];
      const m_half = Math.abs(ev.body_alt - AMNH_HALF_SUN_ALT_DEG);
      const m_full = Math.abs(ev.body_alt - AMNH_FULL_SUN_ALT_DEG);
      const label: amnh_label = m_half <= m_full ? "half" : "full";
      const target = label === "half" ? AMNH_HALF_SUN_ALT_DEG : AMNH_FULL_SUN_ALT_DEG;
      out.push({ ...ev, amnh_label: label, miss_alt_deg: ev.body_alt - target });
      continue;
    }
    const [a, b] = pair;
    const half_ev = a.body_alt < b.body_alt ? a : b;
    const full_ev = a.body_alt < b.body_alt ? b : a;
    out.push(
      { ...half_ev, amnh_label: "half", miss_alt_deg: half_ev.body_alt - AMNH_HALF_SUN_ALT_DEG },
      { ...full_ev, amnh_label: "full", miss_alt_deg: full_ev.body_alt - AMNH_FULL_SUN_ALT_DEG },
    );
  }
  // Output is chronological.
  return out.sort((a, b) => a.datetime_utc.localeCompare(b.datetime_utc));
}
