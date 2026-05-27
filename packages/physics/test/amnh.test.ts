// CI gate: the engine must reproduce AMNH Hayden Planetarium's 2026
// Manhattanhenge times to within 1 minute. AMNH publishes minute precision;
// 1 minute is therefore the tightest meaningful tolerance.
//
// Source: amnh.org Hayden Planetarium "When is the next Manhattanhenge?"

import { describe, expect, it } from "vitest";
import { manhattanhenge_events } from "../src/henge";
import { ny_calendar_date } from "../src/tz";

interface published {
  ny_date: string;
  ny_hhmm: string;
  label: "half" | "full";
}

const AMNH_2026: published[] = [
  { ny_date: "2026-05-28", ny_hhmm: "20:14", label: "half" },
  { ny_date: "2026-05-29", ny_hhmm: "20:13", label: "full" },
  { ny_date: "2026-07-11", ny_hhmm: "20:20", label: "full" },
  { ny_date: "2026-07-12", ny_hhmm: "20:21", label: "half" },
];

const TOLERANCE_MIN = 1;

function ny_hhmm(utc_iso: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(utc_iso));
}

function minutes_since_midnight(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

describe("AMNH 2026 cross-check", () => {
  const events = manhattanhenge_events(
    new Date(Date.UTC(2026, 0, 1)),
    new Date(Date.UTC(2027, 0, 1)),
  );

  it("finds exactly the four AMNH-published events", () => {
    expect(events).toHaveLength(AMNH_2026.length);
  });

  for (const a of AMNH_2026) {
    it(`${a.ny_date} ${a.label} matches AMNH within ${TOLERANCE_MIN} min`, () => {
      const matched = events.find((e) => ny_calendar_date(e.datetime_utc) === a.ny_date);
      expect(matched, `no event on ${a.ny_date}`).toBeDefined();
      expect(matched!.amnh_label).toBe(a.label);

      const delta_min = Math.abs(
        minutes_since_midnight(ny_hhmm(matched!.datetime_utc)) -
          minutes_since_midnight(a.ny_hhmm),
      );
      expect(delta_min).toBeLessThanOrEqual(TOLERANCE_MIN);
    });

    // Stronger assertion: our second-precision time, ceiled to the
    // next minute, must match AMNH's published value EXACTLY.
    // Empirically all four 2026 dates satisfy this. If a future
    // engine change breaks it, the page's "rounding hypothesis"
    // claim becomes false — flag immediately.
    it(`${a.ny_date} ${a.label} ceil-to-minute === AMNH's published value`, () => {
      const matched = events.find((e) => ny_calendar_date(e.datetime_utc) === a.ny_date);
      expect(matched).toBeDefined();
      const d = new Date(matched!.datetime_utc);
      const has_subminute =
        d.getUTCSeconds() > 0 || d.getUTCMilliseconds() > 0;
      const ceiled = new Date(d);
      ceiled.setUTCSeconds(0, 0);
      if (has_subminute) ceiled.setUTCMinutes(ceiled.getUTCMinutes() + 1);
      const our_hhmm = ny_hhmm(ceiled.toISOString());
      expect(
        our_hhmm,
        `${a.ny_date}: ours ceiled = ${our_hhmm}, AMNH = ${a.ny_hhmm}`,
      ).toBe(a.ny_hhmm);
    });
  }
});
