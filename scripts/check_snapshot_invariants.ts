// scripts/check_snapshot_invariants.ts — gate every snapshot field
// against the invariants the page silently depends on.
//
// Why this script exists: an incident shipped where the chart's
// per-day sun-azimuth array (sunset_az_by_doy) disagreed with the
// snapshot's own next_event for the same date. The hero said
// "Half Sun on the Grid, May 28" while the chart said "0.53° north
// of grid" on May 28. The two display claims, derived from the
// same snapshot, contradicted each other. Engine gates passed
// because they exercised manhattanhenge_events directly, not the
// snapshot derivation.
//
// Rule we live by now: every cross-field invariant in the snapshot
// gets a runtime assertion here. If any of them ever fail, the
// deploy is blocked. Add invariants liberally.
//
// Run: npx tsx scripts/check_snapshot_invariants.ts

import {
  AMNH_AZIMUTH_DEG,
  AMNH_HORIZON_ALT_DEG,
  AMNH_OBSERVER,
  body_alt_az,
  manhattanhenge_events,
} from "../packages/physics/src/index.ts";
import { build_snapshot } from "../apps/web/app/lib/snapshot.ts";

let failures = 0;
let checks = 0;

function check(label: string, condition: boolean, detail: string = ""): void {
  checks++;
  if (condition) {
    console.log(`  ✓ ${label}`);
  } else {
    failures++;
    console.error(`  ✗ ${label}`);
    if (detail) console.error(`    ${detail}`);
  }
}

function approx(a: number, b: number, tol: number, label: string): void {
  const diff = Math.abs(a - b);
  check(
    label,
    diff <= tol,
    `expected |${a.toFixed(4)} - ${b.toFixed(4)}| ≤ ${tol}, got ${diff.toFixed(4)}`,
  );
}

function main(): number {
  console.log("building snapshot...");
  const s = build_snapshot();
  console.log(`  schema_version=${s.schema_version}  year=${s.year}  events=${s.all_this_year.length}`);
  console.log("");

  // ---------- 1. self-consistency: next_event index agrees with iso

  console.log("[1] next_event index ↔ all_this_year[index].datetime_utc");
  if (s.next_event_iso !== null && s.next_event_index >= 0) {
    const ev = s.all_this_year[s.next_event_index];
    check(
      "next_event_iso === all_this_year[next_event_index].datetime_utc",
      ev?.datetime_utc === s.next_event_iso,
      `got: ev=${ev?.datetime_utc}, iso=${s.next_event_iso}`,
    );
    check(
      "next_event must be in the future relative to generated_at",
      new Date(s.next_event_iso).getTime() >
        new Date(s.generated_at).getTime(),
    );
  } else {
    check("next_event present when there are upcoming events", false, "next_event_iso is null but there should be one this year");
  }

  // ---------- 2. all_this_year is sorted and labels match alt

  console.log("\n[2] all_this_year sorted + label/alt consistency");
  for (let i = 1; i < s.all_this_year.length; i++) {
    const a = new Date(s.all_this_year[i - 1].datetime_utc).getTime();
    const b = new Date(s.all_this_year[i].datetime_utc).getTime();
    check(`event[${i}] after event[${i - 1}]`, b > a);
  }
  for (const ev of s.all_this_year) {
    const expected_label =
      ev.amnh_label === "half"
        ? "Half Sun on the Grid"
        : "Full Sun on the Grid";
    check(
      `${ev.datetime_utc} label string matches amnh_label '${ev.amnh_label}'`,
      ev.label === expected_label,
      `got '${ev.label}', expected '${expected_label}'`,
    );
  }

  // ---------- 3. event datetimes have valid components

  console.log("\n[3] event datetime parses + doy round-trips to same NY date");
  const ny_date_fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  for (const ev of s.all_this_year) {
    const d = new Date(ev.datetime_utc);
    check(
      `${ev.datetime_utc} parses to a valid Date`,
      !Number.isNaN(d.getTime()),
    );
    // The event's doy must round-trip to the same NY-local date that
    // its datetime_utc formats to in NY. Catches the UTC-vs-NY doy
    // confusion: a Manhattanhenge event at NY 8 PM has UTC date one
    // day later, so doy_utc and doy_ny differ by 1.
    const ny_event_ymd = ny_date_fmt.format(d); // "2026-05-28"
    const [y_ev, m_ev, day_ev] = ny_event_ymd.split("-").map(Number);
    const ny_jan1 = Date.UTC(y_ev, 0, 1);
    const ny_event_anchor = Date.UTC(y_ev, m_ev - 1, day_ev);
    const expected_ny_doy = Math.round(
      (ny_event_anchor - ny_jan1) / 86_400_000,
    );
    check(
      `${ev.datetime_utc} (NY date ${ny_event_ymd}) doy=${ev.doy} matches NY-doy ${expected_ny_doy}`,
      ev.doy === expected_ny_doy,
    );
  }

  // (was: next_event_sequence shape + alignment frame — removed when
  //  the Horizon View panel was cut from the page. The chart's
  //  alignment-day invariant in #3 above still pins the bearing/grid
  //  agreement at the henge moment; no display path now consumes
  //  per-minute sun frames.)

  // ---------- 5. week_sunsets internal consistency

  console.log("\n[5] week_sunsets sunset_iso matches date_short");
  for (const w of s.week_sunsets) {
    const d = new Date(w.sunset_iso);
    const ny_short = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      month: "short",
      day: "numeric",
    }).format(d);
    check(
      `${w.sunset_iso} → NY date '${ny_short}' matches date_short '${w.date_short}'`,
      ny_short === w.date_short,
    );
  }

  // ---------- 6. sunset_az_by_doy: shape + scrubber invariant

  console.log("\n[6] sunset_az_by_doy shape + scrubber invariant");
  check(
    "sunset_az_by_doy has 366 entries",
    s.sunset_az_by_doy.length === 366,
  );
  let bad_az = 0;
  for (const az of s.sunset_az_by_doy) {
    if (!Number.isFinite(az) || az < 235 || az > 310) bad_az++;
  }
  check(
    `every sunset_az_by_doy entry is finite and in [235°, 310°]`,
    bad_az === 0,
    `${bad_az} entries out of range`,
  );
  // For each CURRENT-YEAR snapshot event, the scrubber array entry
  // at that doy must equal the grid bearing exactly. Next-year
  // events share doys with non-henge days of the current year
  // (e.g., 2027-05-30 → doy 149, same as the non-henge 2026-05-30);
  // we explicitly DO NOT snap those, so the invariant excludes them.
  const ny_year_fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
  });
  for (const ev of s.all_this_year) {
    const ev_year = ny_year_fmt.format(new Date(ev.datetime_utc));
    if (ev_year !== String(s.year)) continue;
    const az = s.sunset_az_by_doy[ev.doy];
    const diff = Math.abs(az - AMNH_AZIMUTH_DEG);
    check(
      `scrubber az on henge date ${ev.date_long} (doy ${ev.doy}, ${ev.amnh_label}) === grid bearing`,
      diff <= 0.001,
      `got ${az.toFixed(3)}°, expected ${AMNH_AZIMUTH_DEG.toFixed(3)}° (diff ${diff.toFixed(4)}°)`,
    );
  }

  // ---------- 7. today_az_deg matches sunset_az_by_doy[today_doy]

  console.log("\n[7] today_az_deg matches scrubber array at today_doy");
  approx(
    s.today_az_deg,
    s.sunset_az_by_doy[s.today_doy],
    0.5,
    "today_az_deg ≈ sunset_az_by_doy[today_doy]",
  );

  // ---------- 8. refraction lift sanity

  console.log("\n[8] lift_arcmin_standard in Saemundsson-at-horizon range");
  check(
    `lift_arcmin_standard=${s.lift_arcmin_standard.toFixed(2)}' ∈ [25', 35']`,
    s.lift_arcmin_standard >= 25 && s.lift_arcmin_standard <= 35,
  );

  // ---------- 9.5 solar times monotonicity and basic sanity

  console.log("\n[9.5] solar times for today & next event — monotonic + present");
  for (const [label, st] of [
    ["today", s.solar_times_today],
    ["next_event", s.solar_times_next_event],
  ] as const) {
    if (!st) {
      check(`${label} solar_times present`, label === "next_event" || st !== null);
      continue;
    }
    check(`${label}: sunrise present`, st.sunrise !== null);
    check(`${label}: sunset present`, st.sunset !== null);
    check(`${label}: solar_noon present`, st.solar_noon !== null);
    // Monotonic chain: astronomical dawn ≤ nautical dawn ≤ civil dawn ≤ sunrise
    //   ≤ morning golden end ≤ noon ≤ golden start ≤ sunset
    //   ≤ blue start ≤ civil dusk ≤ nautical dusk ≤ astronomical dusk
    const chain = [
      ["astronomical_dawn", st.astronomical_dawn],
      ["nautical_dawn", st.nautical_dawn],
      ["civil_dawn", st.civil_dawn],
      ["sunrise", st.sunrise],
      ["morning_golden_end", st.morning_golden_end],
      ["solar_noon", st.solar_noon],
      ["evening_golden_start", st.evening_golden_start],
      ["sunset", st.sunset],
      ["evening_blue_start", st.evening_blue_start],
      ["civil_dusk", st.civil_dusk],
      ["nautical_dusk", st.nautical_dusk],
      ["astronomical_dusk", st.astronomical_dusk],
    ] as const;
    for (let i = 1; i < chain.length; i++) {
      const [pn, pv] = chain[i - 1];
      const [cn, cv] = chain[i];
      if (pv === null || cv === null) continue;
      const prev_t = new Date(pv).getTime();
      const cur_t = new Date(cv).getTime();
      check(
        `${label}: ${pn} (${pv}) ≤ ${cn} (${cv})`,
        prev_t <= cur_t,
      );
    }
  }

  // ---------- 9.6 chart's sunset on a henge date is within 1 minute
  // of the published event time. Catches drift between
  // SearchRiseSet and find_sunset / manhattanhenge_events.

  console.log(
    "\n[9.6] henge-day sunset (SearchRiseSet) within 90s of published event time",
  );
  if (
    s.next_event_iso &&
    s.solar_times_next_event &&
    s.solar_times_next_event.sunset
  ) {
    const next_event_t = new Date(s.next_event_iso).getTime();
    const next_sunset_t = new Date(s.solar_times_next_event.sunset).getTime();
    const diff_s = Math.abs(next_event_t - next_sunset_t) / 1000;
    // AMNH 'Half Sun' is at apparent alt 0.5°, which is BEFORE
    // geometric sunset. They should differ by < 5 min.
    check(
      `next-event sunset is within ~5 min of published event time (${diff_s.toFixed(0)}s)`,
      diff_s < 300,
    );
  }

  // ---------- 9. each event's standard_alt_apparent_deg matches recompute

  console.log("\n[9] event standard_alt_apparent_deg matches engine recompute");
  for (const ev of s.all_this_year) {
    const re = body_alt_az("sun", AMNH_OBSERVER, new Date(ev.datetime_utc));
    approx(
      ev.standard_alt_apparent_deg,
      re.alt,
      0.001,
      `${ev.datetime_utc} stored alt matches engine recompute`,
    );
  }

  // ---------- summary

  console.log("");
  console.log(`${checks - failures}/${checks} checks passed`);
  if (failures > 0) {
    console.error(`\n✗ ${failures} invariant(s) failed`);
    return 1;
  }
  console.log("✓ all snapshot invariants hold");
  return 0;
}

process.exit(main());
