// scripts/check_page_state.ts — closed-loop validation of the live page.
//
// Curls the live URL with various ?day=N values, parses the embedded
// <script id="page-state"> JSON block, and asserts what the page is
// actually displaying for each state. No React rendering, no HTML
// scraping — the contract is the JSON.
//
// The pattern: the loader builds a `page_view_model` capturing every
// derived view value, the page emits it as JSON inline, this script
// asserts. Visual review and programmatic test share the same code
// path. Hill-climb by editing code → curl → assert → screenshot →
// iterate.
//
// Run: BASE_URL=https://henge.nyc npx tsx scripts/check_page_state.ts
// (defaults to localhost on port 5173 if BASE_URL unset)

import { strict as assert } from "node:assert";

const BASE_URL = process.env.BASE_URL ?? "https://henge.nyc";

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

interface page_state {
  url: { date_param: string | null; date_param_resolved: boolean };
  now_utc: string;
  snapshot_generated_at: string;
  snapshot_age_seconds: number;
  schema_version: number;
  chart: {
    selected_doy: number;
    selected_ny_date: string;
    selected_long_label: string;
    sun_az_deg: number;
    grid_az_deg: number;
    gap_from_grid_deg: number;
    at_henge: boolean;
    published_event: {
      label: string;
      amnh_label: "half" | "full";
      time_local: string;
      datetime_utc: string;
    } | null;
    is_today: boolean;
  };
  hero: {
    next_event_iso: string | null;
    next_event_label: string | null;
    next_event_date_long: string | null;
    next_event_time_local: string | null;
    days_away: number | null;
    is_today: boolean;
  };
  events_this_year_count: number;
}

async function fetch_page_state(path: string): Promise<page_state> {
  const url = `${BASE_URL}${path}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  const html = await res.text();
  // Pull the JSON out of <script id="page-state" type="application/json">…</script>
  const m = html.match(
    /<script id="page-state" type="application\/json">([\s\S]*?)<\/script>/,
  );
  if (!m) throw new Error(`${url}: page-state script not found`);
  return JSON.parse(m[1]);
}

async function main(): Promise<number> {
  console.log(`base: ${BASE_URL}`);

  // ---------- [1] default page

  console.log("\n[1] /  (no params)");
  const s_default = await fetch_page_state("/");
  check(
    "schema_version is 10 (catches stale-deploy)",
    s_default.schema_version === 10,
    `got ${s_default.schema_version}`,
  );
  check(
    "snapshot_age_seconds is within an hour + grace",
    s_default.snapshot_age_seconds < 4000,
    `got ${s_default.snapshot_age_seconds}s — cron may have stalled`,
  );
  check(
    "hero.next_event_iso is present",
    s_default.hero.next_event_iso !== null,
  );
  check(
    "chart.is_today is true (selected_doy === today_doy)",
    s_default.chart.is_today === true,
  );

  // ---------- [2] henge dates: ?date=YYYY-MM-DD for each published event

  console.log("\n[2] published henge dates: chart should lock to grid");
  const henge_cases = [
    { date: "2026-05-28", label: "Half Sun on the Grid", amnh: "half" as const },
    { date: "2026-05-29", label: "Full Sun on the Grid", amnh: "full" as const },
    { date: "2026-07-11", label: "Full Sun on the Grid", amnh: "full" as const },
    { date: "2026-07-12", label: "Half Sun on the Grid", amnh: "half" as const },
  ];

  for (const c of henge_cases) {
    const s = await fetch_page_state(`/?date=${c.date}`);
    const tag = `?date=${c.date}`;
    check(`${tag}: chart.at_henge === true`, s.chart.at_henge === true);
    check(
      `${tag}: chart.published_event is non-null`,
      s.chart.published_event !== null,
    );
    if (s.chart.published_event) {
      check(
        `${tag}: chart.published_event.label === "${c.label}"`,
        s.chart.published_event.label === c.label,
        `got "${s.chart.published_event.label}"`,
      );
      check(
        `${tag}: chart.published_event.amnh_label === "${c.amnh}"`,
        s.chart.published_event.amnh_label === c.amnh,
        `got "${s.chart.published_event.amnh_label}"`,
      );
    }
    check(
      `${tag}: chart.sun_az_deg === grid bearing (locked to grid)`,
      Math.abs(s.chart.sun_az_deg - s.chart.grid_az_deg) <= 0.001,
      `got |${s.chart.sun_az_deg.toFixed(4)} - ${s.chart.grid_az_deg.toFixed(4)}| = ${Math.abs(s.chart.sun_az_deg - s.chart.grid_az_deg).toFixed(4)}`,
    );
    check(
      `${tag}: chart.selected_ny_date === "${c.date}"`,
      s.chart.selected_ny_date === c.date,
      `got "${s.chart.selected_ny_date}"`,
    );
    check(
      `${tag}: chart.gap_from_grid_deg ≈ 0`,
      Math.abs(s.chart.gap_from_grid_deg) <= 0.001,
      `got ${s.chart.gap_from_grid_deg.toFixed(4)}`,
    );
  }

  // ---------- [3] off-henge dates: no published_event, gap nonzero

  console.log("\n[3] off-henge dates: chart should show gap from grid");
  const off_henge_cases = [
    "2026-04-11", // mid-April
    "2026-06-20", // near summer solstice
    "2026-01-01",
  ];
  for (const date of off_henge_cases) {
    const s = await fetch_page_state(`/?date=${date}`);
    const tag = `?date=${date}`;
    check(`${tag}: chart.at_henge === false`, s.chart.at_henge === false);
    check(
      `${tag}: chart.published_event === null`,
      s.chart.published_event === null,
    );
    check(
      `${tag}: chart.gap_from_grid_deg is nonzero (|gap| > 0.1°)`,
      Math.abs(s.chart.gap_from_grid_deg) > 0.1,
      `got ${s.chart.gap_from_grid_deg.toFixed(3)}`,
    );
    check(
      `${tag}: chart.selected_ny_date === "${date}"`,
      s.chart.selected_ny_date === date,
      `got "${s.chart.selected_ny_date}"`,
    );
  }

  // ---------- [4] hero / chart cross-consistency

  console.log("\n[4] hero and chart consistency");
  // When the URL pins the date of the next event, the chart's
  // published_event should match the hero's next_event.
  const s_default2 = await fetch_page_state("/");
  if (s_default2.hero.next_event_iso) {
    const next_dt = new Date(s_default2.hero.next_event_iso);
    const next_ny_date = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/New_York",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(next_dt);
    const s_next = await fetch_page_state(`/?date=${next_ny_date}`);
    check(
      `hero.next_event corresponds to chart event on its NY date`,
      s_next.chart.published_event?.label === s_default2.hero.next_event_label,
      `chart says "${s_next.chart.published_event?.label}", hero says "${s_default2.hero.next_event_label}"`,
    );
    check(
      `hero.next_event_time_local === chart.published_event.time_local`,
      s_next.chart.published_event?.time_local ===
        s_default2.hero.next_event_time_local,
    );
  }

  // ---------- [5] URL round-trip + validation

  console.log("\n[5] URL ?date=YYYY-MM-DD round-trip and validation");
  for (const date of ["2026-01-01", "2026-05-28", "2026-12-31"]) {
    const s = await fetch_page_state(`/?date=${date}`);
    check(
      `?date=${date} → url.date_param === "${date}"`,
      s.url.date_param === date,
      `got ${JSON.stringify(s.url.date_param)}`,
    );
    check(
      `?date=${date} → url.date_param_resolved === true`,
      s.url.date_param_resolved === true,
    );
    check(
      `?date=${date} → chart.selected_ny_date === "${date}"`,
      s.chart.selected_ny_date === date,
    );
  }
  const s_no_param = await fetch_page_state("/");
  check(
    "/ (no param) → url.date_param === null",
    s_no_param.url.date_param === null,
  );
  // Invalid date should fall back to today and mark resolved=false.
  const s_invalid = await fetch_page_state("/?date=not-a-date");
  check(
    "?date=not-a-date → url.date_param_resolved === false",
    s_invalid.url.date_param_resolved === false,
  );
  check(
    "?date=not-a-date → falls back to today (chart.is_today === true)",
    s_invalid.chart.is_today === true,
  );

  // ---------- summary

  console.log("");
  console.log(`${checks - failures}/${checks} checks passed`);
  if (failures > 0) {
    console.error(`\n✗ ${failures} closed-loop check(s) failed`);
    return 1;
  }
  console.log("✓ all closed-loop page-state checks passed");
  return 0;
}

main().then((code) => process.exit(code));
