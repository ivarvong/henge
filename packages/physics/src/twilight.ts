// twilight.ts — the standard solar times for a day.
//
// Sunrise, sunset, golden hour, civil/nautical/astronomical
// twilights. All computed via astronomy-engine SearchRiseSet (for
// rise/set) and SearchAltitude (for the altitude-defined twilights).
//
// Definitions used here are the universally accepted ones:
//   - sunrise / sunset:  geometric horizon, including standard
//                        refraction. astronomy-engine handles this.
//   - civil twilight:    sun center at -6° (everyday "dusk")
//   - nautical twilight: sun center at -12° (horizon visible at sea)
//   - astronomical:      sun center at -18° (sky fully dark)
//   - golden hour:       sun center between -4° and +6° — soft warm
//                        light. We report the bracket times.
//   - blue hour:         civil twilight band, ~ -4° to -6°.
//
// All return ISO UTC strings (or null if the event doesn't occur on
// that day at this latitude — possible for astronomical twilight in
// summer at higher latitudes).

import {
  Body,
  Observer as AstroObserver,
  SearchAltitude,
  SearchRiseSet,
} from "astronomy-engine";
import type { observer } from "./ephemeris";

export interface solar_times {
  /** Sunrise (geometric, including standard refraction). */
  readonly sunrise: string | null;
  /** Sunset (geometric, including standard refraction). */
  readonly sunset: string | null;
  /** Sun reaching +6° on ascending arc — end of morning golden hour. */
  readonly morning_golden_end: string | null;
  /** Sun descending through +6° — start of evening golden hour. */
  readonly evening_golden_start: string | null;
  /** Sun descending through -4° — end of evening golden hour /
   *  start of blue hour. */
  readonly evening_blue_start: string | null;
  /** Civil twilight: sun at -6° on descending arc. */
  readonly civil_dusk: string | null;
  /** Civil twilight at dawn: sun at -6° ascending. */
  readonly civil_dawn: string | null;
  /** Nautical twilight ends (dusk): sun at -12° descending. */
  readonly nautical_dusk: string | null;
  /** Nautical twilight begins (dawn): sun at -12° ascending. */
  readonly nautical_dawn: string | null;
  /** Astronomical twilight: sun at -18° descending. */
  readonly astronomical_dusk: string | null;
  /** Astronomical twilight: sun at -18° ascending. */
  readonly astronomical_dawn: string | null;
  /** Solar noon — sun's transit (highest altitude). */
  readonly solar_noon: string | null;
}

function to_iso(t: { date: Date } | null): string | null {
  return t ? t.date.toISOString() : null;
}

// Search direction constants for astronomy-engine: +1 = body
// ascending, -1 = descending.
const ASC = +1;
const DESC = -1;

/**
 * Compute the day's solar times. `day_anchor` should be roughly
 * NYC-local noon (UTC 16:00 in EDT, 17:00 in EST). Searches a 24-hour
 * window from 12 h before the anchor to 12 h after — covers the
 * dawn-to-dusk arc on the intended local day.
 */
export function compute_solar_times(
  obs: observer,
  day_anchor: Date,
): solar_times {
  const ao = new AstroObserver(obs.lat, obs.lon, obs.eye_m);

  const morning_start = new Date(day_anchor.getTime() - 12 * 3600_000);
  const evening_start = day_anchor;

  const sunrise = SearchRiseSet(Body.Sun, ao, ASC, morning_start, 1);
  const sunset = SearchRiseSet(Body.Sun, ao, DESC, evening_start, 1);

  const morning_golden_end = SearchAltitude(
    Body.Sun,
    ao,
    ASC,
    morning_start,
    1,
    6,
  );
  const evening_golden_start = SearchAltitude(
    Body.Sun,
    ao,
    DESC,
    evening_start,
    1,
    6,
  );
  const evening_blue_start = SearchAltitude(
    Body.Sun,
    ao,
    DESC,
    evening_start,
    1,
    -4,
  );
  const civil_dawn = SearchAltitude(Body.Sun, ao, ASC, morning_start, 1, -6);
  const civil_dusk = SearchAltitude(Body.Sun, ao, DESC, evening_start, 1, -6);
  const nautical_dawn = SearchAltitude(
    Body.Sun,
    ao,
    ASC,
    morning_start,
    1,
    -12,
  );
  const nautical_dusk = SearchAltitude(
    Body.Sun,
    ao,
    DESC,
    evening_start,
    1,
    -12,
  );
  const astronomical_dawn = SearchAltitude(
    Body.Sun,
    ao,
    ASC,
    morning_start,
    1,
    -18,
  );
  const astronomical_dusk = SearchAltitude(
    Body.Sun,
    ao,
    DESC,
    evening_start,
    1,
    -18,
  );

  // Solar noon: midpoint between rise and set. Sub-minute precision
  // at NYC; precise enough for display.
  let solar_noon: string | null = null;
  if (sunrise && sunset) {
    const mid = (sunrise.date.getTime() + sunset.date.getTime()) / 2;
    solar_noon = new Date(mid).toISOString();
  }

  return {
    sunrise: to_iso(sunrise),
    sunset: to_iso(sunset),
    morning_golden_end: to_iso(morning_golden_end),
    evening_golden_start: to_iso(evening_golden_start),
    evening_blue_start: to_iso(evening_blue_start),
    civil_dawn: to_iso(civil_dawn),
    civil_dusk: to_iso(civil_dusk),
    nautical_dawn: to_iso(nautical_dawn),
    nautical_dusk: to_iso(nautical_dusk),
    astronomical_dawn: to_iso(astronomical_dawn),
    astronomical_dusk: to_iso(astronomical_dusk),
    solar_noon,
  };
}
