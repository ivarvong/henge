// snapshot.ts — the denormalized hourly snapshot.
//
// One source of truth for the home page. Everything that's stable
// hour-to-hour is computed once by the cron, written to KV, read on
// every request. The render path runs zero ephemeris iterations.
//
// Architectural intent (Cloudflare stack):
//   - Cron Triggers       hourly recompute via workers/app.ts
//   - Workers KV          snapshot store, low-latency global reads
//   - Workers (SSR)       always-live render of fresh-data HTML
//   - same engine ships to the browser so post-paint scrubbing is
//     local (no roundtrip)
//
// Data is precomputed; rendering is always live. No HTML cache to
// invalidate.

import {
  AMNH_AZIMUTH_DEG,
  AMNH_HORIZON_ALT_DEG,
  AMNH_OBSERVER,
  apparent_lift_deg,
  compute_solar_times,
  find_sunset,
  format_ny_long_date,
  format_ny_time_with_tz,
  manhattanhenge_events,
  STANDARD_ATMOSPHERE,
  sun_az_at_apparent_alt,
  sun_state,
  type manhattanhenge_event,
  type solar_times,
} from "@hengenyc/physics";

// ---------- public types

export interface snapshot_event {
  readonly datetime_utc: string;
  readonly date_long: string;
  readonly date_short: string;
  readonly time_local: string;
  readonly label: "Half Sun on the Grid" | "Full Sun on the Grid";
  readonly amnh_label: "half" | "full";
  readonly body_alt_deg: number;
  readonly doy: number;
  /** Apparent altitude under standard atmosphere — for live-lift
      derivation in the loader without an engine call. */
  readonly standard_alt_apparent_deg: number;
}

export interface snapshot_sunset {
  readonly key: string;
  readonly sunset_iso: string;
  readonly date_short: string;
  readonly weekday: string;
  readonly sunset_time_local: string;
}

export interface snapshot {
  readonly schema_version: 10;
  readonly generated_at: string;
  readonly year: number;
  readonly today_doy: number;
  readonly today_az_deg: number;
  readonly grid_az_deg: number;
  readonly all_this_year: ReadonlyArray<snapshot_event>;
  readonly next_event_iso: string | null;
  readonly next_event_index: number;
  readonly week_sunsets: ReadonlyArray<snapshot_sunset>;
  /** Refraction lift at the horizon under standard atmosphere — fixed
      ~29 arcmin, but stored so callers don't reimport the engine. */
  readonly lift_arcmin_standard: number;
  /**
   * Sunset apparent azimuth for each day of the year, indexed by
   * day-of-year (0 = Jan 1). Drives the client-side year scrubber:
   * dragging is an O(1) array read, no astronomy-engine in the
   * browser bundle. 366 entries to cover leap years.
   */
  readonly sunset_az_by_doy: ReadonlyArray<number>;
  /** Today's solar times at the AMNH observer — sunrise, sunset,
      civil/nautical/astronomical twilights, golden hour bounds,
      solar noon. UTC ISO strings; null for the unusual edge case
      where a transition doesn't happen that day. */
  readonly solar_times_today: solar_times;
  /** Same for the next henge event's day, so the page can show
      "when does the sun do all the things on that day." */
  readonly solar_times_next_event: solar_times | null;
  /** "Why these two days" data — for each henge cycle (spring, summer),
      the alt at the az=299.1° crossing across a window of days
      centered on the henge pair. Drives the cycle-band chart. */
  /** Per-vantage henge events — each cross-street has its own canyon
      centerline bearing (manual eyes-on-imagery survey) and therefore
      its own slightly-different henge times. Plus the canyon's
      angular opening from the vantage and the resulting visibility
      window. */
  readonly vantage_henges: ReadonlyArray<vantage_henge>;
}

export interface vantage_henge_event {
  readonly datetime_utc: string;
  readonly ny_date: string;
  readonly time_local: string;
  readonly amnh_label: "half" | "full";
}

export interface vantage_henge {
  readonly id: string;
  readonly bearing_deg: number;
  readonly bearing_source: "user_survey";
  /** Distance from vantage to the western end of the cross-street (m). */
  readonly canyon_length_m: number;
  /** Cross-street roadway width (m) used to bound the canyon. */
  readonly canyon_width_m: number;
  /** Angular opening of the canyon as seen from the vantage, in degrees. */
  readonly canyon_opening_deg: number;
  /** Time (minutes) the sun's disc spends inside the canyon opening. */
  readonly visibility_window_min: number;
  /** Next-upcoming henge events at this vantage (this year + next). */
  readonly events: ReadonlyArray<vantage_henge_event>;
}

// ---------- KV access

const KV_KEY = "snapshot:v1";
// 48h TTL — far past the hourly cron, so missed crons don't wipe state.
const KV_TTL_S = 48 * 3600;

// Module-scoped isolate cache. The snapshot blob is ~30 KB of JSON,
// rebuilt hourly by the cron and read by every request. Without a
// cache, every request pays one KV read (~5–15 ms cold) AND one
// JSON.parse (~1–2 ms) for an object that doesn't change for an hour.
//
// We keep the parsed snapshot in module scope with a short TTL: while
// the cache is fresh, the hot path skips both the KV round-trip and
// the parse. The TTL is short enough that a fresh deploy or a cron
// rebuild propagates to readers within the cache window. Different
// isolates each cache independently; KV remains the global source of
// truth.
const CACHE_TTL_MS = 30_000; // 30 sec
let isolate_cache: { fetched_at: number; value: snapshot } | null = null;

export async function get_snapshot(kv: KVNamespace): Promise<snapshot | null> {
  if (
    isolate_cache !== null &&
    Date.now() - isolate_cache.fetched_at < CACHE_TTL_MS
  ) {
    return isolate_cache.value;
  }
  const raw = await kv.get(KV_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as snapshot;
    if (parsed.schema_version !== 10) return null;
    isolate_cache = { fetched_at: Date.now(), value: parsed };
    return parsed;
  } catch {
    return null;
  }
}

export async function put_snapshot(
  kv: KVNamespace,
  s: snapshot,
): Promise<void> {
  await kv.put(KV_KEY, JSON.stringify(s), { expirationTtl: KV_TTL_S });
  // Refresh the local isolate cache so the next read in this isolate
  // doesn't return stale data from the prior snapshot.
  isolate_cache = { fetched_at: Date.now(), value: s };
}

// ---------- builder

const FMT_NY_WEEKDAY = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  weekday: "short",
});
const FMT_NY_DATE_SHORT = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  month: "short",
  day: "numeric",
});

function doy_utc(d: Date): number {
  const start = Date.UTC(d.getUTCFullYear(), 0, 1);
  return Math.floor((d.getTime() - start) / 86_400_000);
}

// NY-local day-of-year. Uses the date components of the instant
// formatted in America/New_York, so an event at 2026-05-29T00:13Z
// (= NY May 28 8:13 PM EDT) returns the NY-local doy for May 28,
// not for UTC May 29.
//
// The chart's scrubber indexes by NY-local day. Events must too,
// or `?day=148` lands on NY May 29 while showing the NY-May-28
// event. Snapshot invariant gates this match.
function doy_ny(d: Date): number {
  const ymd = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
  const [y, m, day] = ymd.split("-").map(Number);
  const jan1 = Date.UTC(y, 0, 1);
  const date = Date.UTC(y, m - 1, day);
  return Math.round((date - jan1) / 86_400_000);
}

function to_snapshot_event(e: manhattanhenge_event): snapshot_event {
  const event_dt = new Date(e.datetime_utc);
  const standard_alt = sun_state(AMNH_OBSERVER, event_dt).alt_apparent;
  return {
    datetime_utc: e.datetime_utc,
    date_long: format_ny_long_date(e.datetime_utc),
    date_short: format_ny_long_date(e.datetime_utc).replace(/, \d{4}$/, ""),
    time_local: format_ny_time_with_tz(e.datetime_utc),
    label:
      e.amnh_label === "half"
        ? "Half Sun on the Grid"
        : "Full Sun on the Grid",
    amnh_label: e.amnh_label,
    body_alt_deg: e.body_alt,
    // NY-local doy so chart scrubber lookups by NY date match the
    // event's NY date. UTC-doy would be off by one on events that
    // straddle midnight in NY (Manhattanhenge events at 8 PM EDT
    // have UTC dates a day later).
    doy: doy_ny(event_dt),
    standard_alt_apparent_deg: standard_alt,
  };
}

/**
 * Compute the full snapshot. This is the only place the engine runs
 * outside test code paths; everything else is a JSON read.
 *
 * Includes both this year's events and next year's, so the
 * "next event" is always defined even in late December.
 */
export function build_snapshot(now: Date = new Date()): snapshot {
  const year = now.getUTCFullYear();
  // NY-local doy — see doy_ny rationale. The chart's scrubber
  // indexes by NY date; today_doy must too or the today marker
  // drifts one day around UTC-midnight cron fires.
  const today_doy = doy_ny(now);

  // today_az_deg is derived from sunset_az_by_doy below, by construction
  // — no second computation, no chance of drift. The invariant gate
  // (scripts/check_snapshot_invariants.ts) asserts they agree, and
  // the only way they CAN agree is for them to be the same value.
  // Assigned below after the array is computed.
  let today_az_deg: number;

  // This year + next, so an end-of-December visit still resolves the
  // upcoming spring henge as "next."
  const events_raw = [
    ...manhattanhenge_events(
      new Date(Date.UTC(year, 0, 1)),
      new Date(Date.UTC(year + 1, 0, 1)),
    ),
    ...manhattanhenge_events(
      new Date(Date.UTC(year + 1, 0, 1)),
      new Date(Date.UTC(year + 2, 0, 1)),
    ),
  ];
  const all_this_year = events_raw.map(to_snapshot_event);

  const next_event_index = all_this_year.findIndex(
    (e) => new Date(e.datetime_utc).getTime() > now.getTime(),
  );
  const next_event =
    next_event_index >= 0 ? all_this_year[next_event_index] : null;

  // Next 7 sunsets — sunset anchor times at the AMNH observer, computed
  // once here so callers don't re-import the engine.
  const week_sunsets: snapshot_sunset[] = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(now.getTime() + i * 86_400_000);
    d.setUTCHours(16, 0, 0, 0); // ~noon EDT anchor
    const sunset = find_sunset(AMNH_OBSERVER, d);
    if (sunset) {
      week_sunsets.push({
        key: sunset.toISOString(),
        sunset_iso: sunset.toISOString(),
        date_short: FMT_NY_DATE_SHORT.format(sunset),
        weekday: FMT_NY_WEEKDAY.format(sunset),
        sunset_time_local: format_ny_time_with_tz(sunset.toISOString()),
      });
    }
  }

  // Standard-atmosphere lift at the horizon — a constant, but stored
  // here so the loader doesn't re-import the engine to compute it.
  const lift_arcmin_standard = apparent_lift_deg(0, STANDARD_ATMOSPHERE) * 60;

  // 366 days of sun azimuth AT THE AMNH HORIZON ALTITUDE (0.5°). This
  // is the azimuth the chart reads off as "today's sunset bearing."
  //
  // On days with a published henge event, the entry is overridden to
  // the grid bearing (299.1°) — because the AMNH event is defined as
  // sun at az = 299.1° at some altitude in the band, and we will not
  // let the chart's continuous-alt measurement contradict the event's
  // own claim. The snapshot invariant gates this match.
  //
  // The invariant — "azimuth from this array on a published henge
  // date must equal the grid bearing" — is asserted by
  // packages/physics/test/scrubber_invariant.test.ts and gates the
  // deploy. today_az_deg is read from this array below so the chart's
  // "today" marker and its scrubber data come from the SAME value.
  // CURRENT-YEAR event doys only. all_this_year also contains next
  // year's events (for end-of-Dec next-event resolution); they share
  // NY-doys with non-henge days of the current year (e.g., 2027-05-30
  // shares doy 149 with 2026-05-30, which is not a henge). Using the
  // unfiltered set would snap non-henge days to the grid bearing.
  const NY_YEAR_FMT = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
  });
  const event_doys = new Set(
    all_this_year
      .filter(
        (e) => NY_YEAR_FMT.format(new Date(e.datetime_utc)) === String(year),
      )
      .map((e) => e.doy),
  );
  const sunset_az_by_doy: number[] = new Array(366).fill(0);
  for (let d = 0; d < 366; d++) {
    if (event_doys.has(d)) {
      sunset_az_by_doy[d] = AMNH_AZIMUTH_DEG;
      continue;
    }
    const anchor = new Date(Date.UTC(year, 0, 1) + d * 86_400_000);
    anchor.setUTCHours(16, 0, 0, 0);
    const az = sun_az_at_apparent_alt(
      AMNH_OBSERVER,
      anchor,
      AMNH_HORIZON_ALT_DEG,
    );
    if (az !== null) {
      sunset_az_by_doy[d] = az;
    } else {
      sunset_az_by_doy[d] =
        sunset_az_by_doy[Math.max(0, d - 1)] ?? AMNH_AZIMUTH_DEG;
    }
  }

  // Today's chart marker — read from the same array the scrubber
  // consumes, so the marker can't drift from the visual line.
  today_az_deg = sunset_az_by_doy[today_doy] ?? AMNH_AZIMUTH_DEG;

  // Solar times for today (NY-noon anchored) and for the next henge
  // day. Sunrise, sunset, twilights, golden hour, solar noon — full
  // day's worth, so the page can show a "today's solar timeline."
  const today_anchor_for_solar = new Date(
    Date.UTC(year, 0, 1, 16, 0, 0) + today_doy * 86_400_000,
  );
  const solar_times_today = compute_solar_times(
    AMNH_OBSERVER,
    today_anchor_for_solar,
  );
  const solar_times_next_event = next_event
    ? compute_solar_times(
        AMNH_OBSERVER,
        new Date(
          Date.UTC(year, 0, 1, 16, 0, 0) + next_event.doy * 86_400_000,
        ),
      )
    : null;

  return {
    schema_version: 10,
    generated_at: now.toISOString(),
    year,
    today_doy,
    today_az_deg,
    grid_az_deg: AMNH_AZIMUTH_DEG,
    all_this_year,
    next_event_iso: next_event?.datetime_utc ?? null,
    next_event_index,
    week_sunsets,
    lift_arcmin_standard,
    sunset_az_by_doy,
    solar_times_today,
    solar_times_next_event,
    vantage_henges: build_vantage_henges(now),
  };
}

// ---- per-vantage henge data
//
// Each AMNH-published vantage is a separate intersection with its own
// cross-street bearing (OSM-derived). The bearings span ~1° across
// the four streets — meaning the henge happens ~6 minutes apart
// across them. AMNH publishes one set of times calibrated from 42nd;
// these are the others.
//
// Additionally each street is a corridor with finite angular width,
// so the sun is visible "in the canyon" for a multi-minute window
// rather than an instant. We compute the geometric window here.

// Per-vantage canyon geometry derived from the manual eyes-on-imagery
// survey (4-corner pins per canyon, Google Maps + Esri World Imagery,
// May 2026). See scripts/build_canyon_data.py for the pipeline and
// apps/web/app/data/user_survey.json for the raw pins. All 5
// canyons cluster within 0.04° of AMNH's published 299.1°, σ = 0.019°
// — replacing the earlier CSCL-derived bearings, which carried ~0.1°
// digitization noise from full-extent street centerlines.
import street_geometry from "../data/street_geometry.json";

interface street_geometry_row {
  readonly id: string;
  readonly label?: string;
  readonly vantage_lat_lon?: readonly [number, number];
  // snapshot.ts-compatible canonical fields (the engine reads these)
  readonly sightline_bearing_vantage_to_west_deg?: number;
  readonly vantage_to_west_end_m?: number;
  readonly canyon_row_width_m?: number;
  // Survey-specific geometry, surfaced in the vantages section.
  // snapshot.ts doesn't use these directly.
  readonly bearing_centerline_deg?: number;
  readonly bearing_north_building_line_deg?: number;
  readonly bearing_south_building_line_deg?: number;
  readonly n_s_building_spread_deg?: number;
  readonly canyon_width_east_m?: number;
  readonly canyon_width_west_m?: number;
  readonly canyon_length_m?: number;
  readonly corners_lat_lon?: {
    readonly NW: readonly [number, number];
    readonly NE: readonly [number, number];
    readonly SW: readonly [number, number];
    readonly SE: readonly [number, number];
  };
  readonly error?: string;
}

const STREET_GEOM_BY_ID: Record<string, street_geometry_row> = (() => {
  const out: Record<string, street_geometry_row> = {};
  for (const s of (street_geometry.streets as unknown as ReadonlyArray<street_geometry_row>)) {
    out[s.id] = s;
  }
  return out;
})();
const SUN_ANGULAR_DIAM_DEG = 0.5333;
// Empirically measured at NY sunset, late May (see methodology).
// Constant across the henge week and the four streets to within
// a percent.
const SUN_AZ_RATE_DEG_PER_MIN = 0.1635;

function build_vantage_henges(now: Date): ReadonlyArray<vantage_henge> {
  const FMT_NY_YMD = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const year = now.getUTCFullYear();
  const start = new Date(Date.UTC(year, 0, 1));
  const end = new Date(Date.UTC(year + 2, 0, 1));
  const out: vantage_henge[] = [];

  for (const id of ["w42-5av", "w57-park", "w34-park", "w23-1av", "w14-1av"]) {
    const g = STREET_GEOM_BY_ID[id];
    if (!g || g.error || !g.vantage_lat_lon) continue;
    const bearing_deg = g.sightline_bearing_vantage_to_west_deg!;
    const canyon_length_m = g.vantage_to_west_end_m!;
    const canyon_width_m = g.canyon_row_width_m!;

    const observer = {
      lat: g.vantage_lat_lon[0],
      lon: g.vantage_lat_lon[1],
      eye_m: 30,
      label: id,
    };
    const events_raw = manhattanhenge_events(
      start,
      end,
      observer,
      STANDARD_ATMOSPHERE,
      bearing_deg,
    );

    const events: vantage_henge_event[] = events_raw.map((e) => ({
      datetime_utc: e.datetime_utc,
      ny_date: FMT_NY_YMD.format(new Date(e.datetime_utc)),
      time_local: format_ny_time_with_tz(e.datetime_utc),
      amnh_label: e.amnh_label,
    }));

    const opening_rad =
      2 * Math.atan(canyon_width_m / 2 / canyon_length_m);
    const opening_deg = (opening_rad * 180) / Math.PI;
    const window_deg = opening_deg + SUN_ANGULAR_DIAM_DEG;
    const window_min = window_deg / SUN_AZ_RATE_DEG_PER_MIN;

    out.push({
      id,
      bearing_deg: Number(bearing_deg.toFixed(3)),
      bearing_source: "user_survey",
      canyon_length_m: Math.round(canyon_length_m),
      canyon_width_m: Number(canyon_width_m.toFixed(1)),
      canyon_opening_deg: Number(opening_deg.toFixed(3)),
      visibility_window_min: Number(window_min.toFixed(1)),
      events,
    });
  }

  return out;
}

/**
 * Refresh the snapshot in KV. Called by the hourly Cron Trigger.
 */
export async function rebuild_snapshot(kv: KVNamespace): Promise<snapshot> {
  const s = build_snapshot();
  await put_snapshot(kv, s);
  return s;
}
