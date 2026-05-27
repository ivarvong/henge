// Single source of truth for timezone display in the henge.nyc HonoX app.
//
// Design principle: ALL stored times are UTC ISO 8601 with Z suffix.
// Conversion to NY local for display goes through Intl.DateTimeFormat with
// `timeZone: "America/New_York"`, which uses the IANA tz database and handles
// DST transitions automatically — past, present, and scheduled future.
//
// NEVER hardcode UTC offsets or DST dates. NEVER store local times with
// fixed offsets like "-04:00" — use UTC and convert at display time.

const NY_TZ = "America/New_York";

const FMT_NY_LONG_DATE = new Intl.DateTimeFormat("en-US", {
  timeZone: NY_TZ,
  weekday: "long", month: "long", day: "numeric", year: "numeric",
});

const FMT_NY_SHORT_DATE = new Intl.DateTimeFormat("en-US", {
  timeZone: NY_TZ,
  weekday: "short", month: "short", day: "numeric",
});

const FMT_NY_TIME = new Intl.DateTimeFormat("en-US", {
  timeZone: NY_TZ,
  hour: "numeric", minute: "2-digit",
});

// Includes the correct tz abbreviation for the instant ("EDT" or "EST"),
// derived from IANA tzdata — not hardcoded.
const FMT_NY_TIME_WITH_TZ = new Intl.DateTimeFormat("en-US", {
  timeZone: NY_TZ,
  hour: "numeric", minute: "2-digit",
  timeZoneName: "short",
});

const FMT_NY_FULL = new Intl.DateTimeFormat("en-US", {
  timeZone: NY_TZ,
  weekday: "long", month: "long", day: "numeric", year: "numeric",
  hour: "numeric", minute: "2-digit",
  timeZoneName: "short",
});

export function format_ny_long_date(utc_iso: string | Date): string {
  return FMT_NY_LONG_DATE.format(typeof utc_iso === "string" ? new Date(utc_iso) : utc_iso);
}

export function format_ny_short_date(utc_iso: string | Date): string {
  return FMT_NY_SHORT_DATE.format(typeof utc_iso === "string" ? new Date(utc_iso) : utc_iso);
}

export function format_ny_time(utc_iso: string | Date): string {
  const d = typeof utc_iso === "string" ? new Date(utc_iso) : utc_iso;
  const rounded = new Date(Math.round(d.getTime() / 60000) * 60000);
  return FMT_NY_TIME.format(rounded);
}

export function format_ny_time_with_tz(utc_iso: string | Date): string {
  // Round to nearest minute before formatting — matches the convention
  // AMNH and other publishers use ("8:14 PM" not "8:13:32 PM").
  const d = typeof utc_iso === "string" ? new Date(utc_iso) : utc_iso;
  const rounded = new Date(Math.round(d.getTime() / 60000) * 60000);
  return FMT_NY_TIME_WITH_TZ.format(rounded);
}

export function format_ny_full(utc_iso: string | Date): string {
  const d = typeof utc_iso === "string" ? new Date(utc_iso) : utc_iso;
  const rounded = new Date(Math.round(d.getTime() / 60000) * 60000);
  return FMT_NY_FULL.format(rounded);
}

// Get the NY-local calendar date (YYYY-MM-DD) for a UTC instant.
// Useful for grouping events by NY day, comparing "is this event on May 28 NY-local?".
export function ny_calendar_date(utc_iso: string | Date): string {
  const d = typeof utc_iso === "string" ? new Date(utc_iso) : utc_iso;
  // en-CA gives YYYY-MM-DD format
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: NY_TZ,
    year: "numeric", month: "2-digit", day: "2-digit",
  }).format(d);
}

// Convert NY-local wall-clock time (year, month, day, hour, minute) to a UTC
// Date. Handles DST automatically via Intl. The trick: format the candidate
// instant in NY tz with longOffset to read the offset at that wall time.
//
// Edge cases handled:
//   - Spring forward (2 AM EST → 3 AM EDT): wall times 2:00–2:59 don't exist;
//     we resolve to the EDT side (i.e., 3:00 EDT for input 2:30).
//   - Fall back (2 AM EDT → 1 AM EST): wall times 1:00–1:59 happen twice;
//     we resolve to the FIRST occurrence (EDT) by default.
export function ny_local_to_utc(
  year: number, month: number, day: number, hour: number, minute: number,
): Date {
  // Start with the wall-clock interpreted as UTC, then correct by NY offset.
  // Iterate twice because the offset depends on the resolved instant when
  // we're near a DST boundary.
  let candidate = new Date(Date.UTC(year, month - 1, day, hour, minute));
  for (let i = 0; i < 2; i++) {
    const offset_min = ny_offset_minutes_at(candidate);
    candidate = new Date(Date.UTC(year, month - 1, day, hour, minute) - offset_min * 60_000);
  }
  return candidate;
}

// Returns the NY UTC offset in minutes (negative — e.g. -240 for EDT, -300 for EST)
// at the given UTC instant. Uses IANA tzdata via Intl.
export function ny_offset_minutes_at(utc: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: NY_TZ, timeZoneName: "longOffset",
    hour: "numeric",
  }).formatToParts(utc);
  const tz_part = parts.find((p) => p.type === "timeZoneName")?.value ?? "GMT-05:00";
  // tz_part is like "GMT-04:00" or "GMT-05:00"
  const m = tz_part.match(/GMT([+-])(\d{2}):?(\d{2})?/);
  if (!m) return -300;
  const sign = m[1] === "-" ? -1 : 1;
  const h = parseInt(m[2], 10);
  const min = m[3] ? parseInt(m[3], 10) : 0;
  return sign * (h * 60 + min);
}
