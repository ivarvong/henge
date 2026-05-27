// Where-is-the-body-now primitives.
//
// This module is the cheap, hot-path layer: every map render and every
// viewfinder tick calls something here. No prediction loops, no search,
// no bisection. Pure "given (observer, time), where is sun/moon, and
// what does the sky look like?"
//
// snake_case to match the rest of the engine. Sun + moon only on purpose;
// astronomy-engine supports planets and stars trivially but this product
// is a sunset simulator and we hold the line.

import {
  Body,
  Observer as AstroObserver,
  Equator,
  Horizon,
  Illumination,
  MoonPhase,
} from "astronomy-engine";

// ---------- Types

export interface observer {
  lat: number;
  lon: number;
  eye_m: number;
  label?: string;
}

/**
 * Atmospheric conditions at the observer for the moment of computation.
 * Drives the refraction lift applied to geometric altitudes. When in
 * doubt, pass STANDARD_ATMOSPHERE — that's what every public ephemeris
 * (HORIZONS, AMNH) implicitly assumes.
 */
export interface atmosphere {
  /** Air temperature, °C. */
  readonly t_c: number;
  /** Surface pressure, mbar (= hPa). */
  readonly p_mbar: number;
  /** Tag describing where this came from. Surfaced in display. */
  readonly src?: string;
}

/**
 * Textbook standard atmosphere: 10 °C, 1010 mbar. The default when no
 * live conditions are available. Matches the assumption baked into
 * astronomy-engine's "normal" refraction and every published almanac.
 */
export const STANDARD_ATMOSPHERE: atmosphere = {
  t_c: 10,
  p_mbar: 1010,
  src: "standard",
};

export type celestial_body = "sun" | "moon";

export type sky_state =
  | "DAYLIGHT"            // sun above horizon
  | "CIVIL_TWILIGHT"      // -6° < sun ≤ 0°
  | "NAUTICAL_TWILIGHT"   // -12° < sun ≤ -6°
  | "ASTRONOMICAL_TWILIGHT" // -18° < sun ≤ -12°
  | "DARK";               // sun ≤ -18°

export interface sun_state_t {
  // Apparent (refraction-corrected) altitude/azimuth, the values you'd
  // measure with a theodolite on a standard atmosphere. astronomy-engine's
  // "normal" refraction mode applies Bennett 1982.
  alt_apparent: number;
  // Geometric altitude — what alt_apparent would be without refraction.
  // The teaching moment near the horizon: a sun reading 0° apparent is
  // really ~-0.57° geometric. We expose both so the viewfinder can show it.
  alt_geometric: number;
  // Refraction lift in degrees: alt_apparent - alt_geometric. Always ≥ 0
  // (or 0 well above the horizon where refraction is negligible).
  refraction_deg: number;
  az: number;
  // Distance Earth↔Sun centre, in AU. Varies ±1.7% over the year (perihelion
  // ~Jan 3, aphelion ~Jul 4); drives semi-diameter swing.
  distance_au: number;
  // Sun's apparent angular semi-diameter, in degrees. ~0.265° average.
  // For Manhattanhenge "Half" vs "Full" — sun's lower limb at horizon
  // happens at alt_apparent = +semi_diameter; centre at horizon is
  // alt_apparent = 0; full disc above horizon is alt_apparent = -semi_diameter.
  semi_diameter_deg: number;
  // Sky classification at this moment, derived from sun's apparent altitude.
  sky: sky_state;
}

export interface moon_state_t {
  alt_apparent: number;
  alt_geometric: number;
  refraction_deg: number;
  az: number;
  // Earth-Moon centre distance, km.
  distance_km: number;
  // Apparent angular semi-diameter, degrees. Varies ±5% with distance.
  semi_diameter_deg: number;
  // Fraction of disc lit, 0..1. 0 = new, 1 = full.
  illumination: number;
  // Position angle of the bright limb's midpoint, degrees, measured E
  // from celestial north — i.e. "which way does the bright side point?"
  // For phase rendering: ~270° in first quarter (lit on the west/right
  // looking at it from northern hemisphere), ~90° in last quarter.
  phase_angle_deg: number;
  // True if the moon is waxing (illumination growing). Useful UI hint.
  waxing: boolean;
}

// ---------- Refraction
//
// Two formulas, two directions. Keep them straight:
//
//   bennett(h_apparent) -> R       used to go APPARENT -> TRUE
//   saemundsson(h_true) -> R       used to go TRUE -> APPARENT
//
// Both return arcminutes assuming the standard atmosphere (1010 mbar,
// 10 °C). At h = 0° they disagree by design because they take their
// input from different reference altitudes:
//
//   bennett(0) = 34.5'    (object appears at horizon; geometrically 34.5' below)
//   saemundsson(0) = 29.0' (object geometrically at horizon; appears 29' above)
//
// Both describe the same physics. The right one depends on what you have.
//
// Engine-level alt_apparent already applies the iterative inverse of
// Bennett inside astronomy-engine's Horizon("normal") mode; these
// helpers exist for UI/diagnostic display ("refraction lift = N'")
// where the caller already knows which altitude they're starting from.
//
// Atmospheric reality: at the horizon the actual refraction varies by
// ±10-15% with temperature/pressure/humidity vs. the standard
// atmosphere assumption — about ±3-5'. That uncertainty floor lives
// in the *input* to the formula, not the formula itself, and matters
// more than which formula you pick.

/**
 * Bennett (1982) atmospheric refraction, in arcminutes.
 * Input is **apparent** (refraction-corrected) altitude in degrees.
 * Use this to recover the true geometric altitude from a measurement.
 * Valid for h_apparent > -1°; returns 0 below.
 */
export function bennett_refraction_arcmin(apparent_alt_deg: number): number {
  if (apparent_alt_deg < -1) return 0;
  const h = apparent_alt_deg;
  return 1 / Math.tan(((h + 7.31 / (h + 4.4)) * Math.PI) / 180);
}

export function bennett_refraction_deg(apparent_alt_deg: number): number {
  return bennett_refraction_arcmin(apparent_alt_deg) / 60;
}

/**
 * Saemundsson (1986) atmospheric refraction, in arcminutes.
 * Input is **true geometric** altitude in degrees.
 * Use this to lift a calculated true altitude into an apparent one.
 * Valid for h_true > -1.9°; returns 0 below.
 */
export function saemundsson_refraction_arcmin(true_alt_deg: number): number {
  if (true_alt_deg < -1.9) return 0;
  const h = true_alt_deg;
  return 1.02 / Math.tan(((h + 10.3 / (h + 5.11)) * Math.PI) / 180);
}

export function saemundsson_refraction_deg(true_alt_deg: number): number {
  return saemundsson_refraction_arcmin(true_alt_deg) / 60;
}

/**
 * Refraction lift for a given true (geometric) altitude under arbitrary
 * temperature/pressure. Saemundsson's standard-atmosphere formula
 * scaled by the classical pressure/temperature correction:
 *
 *   R_actual = R_standard × (P / 1010) × (283.15 / T_kelvin)
 *
 * Source: Meeus, Astronomical Algorithms, §16. The scaling is exact
 * for an isothermal atmosphere and very close to right for real
 * conditions in the lower troposphere.
 */
export function apparent_lift_deg(
  true_alt_deg: number,
  atm: atmosphere,
): number {
  const r_std_deg = saemundsson_refraction_deg(true_alt_deg);
  const t_k = atm.t_c + 273.15;
  return (r_std_deg * (atm.p_mbar / 1010) * 283.15) / t_k;
}

// ---------- Sky state

export function sky_state_from_alt(sun_alt_deg: number): sky_state {
  if (sun_alt_deg > 0) return "DAYLIGHT";
  if (sun_alt_deg > -6) return "CIVIL_TWILIGHT";
  if (sun_alt_deg > -12) return "NAUTICAL_TWILIGHT";
  if (sun_alt_deg > -18) return "ASTRONOMICAL_TWILIGHT";
  return "DARK";
}

// ---------- Body alt/az (low-level)

function body_enum(body: celestial_body): Body {
  return body === "sun" ? Body.Sun : Body.Moon;
}

// Apparent (refraction-corrected) altitude and azimuth of the body
// under the supplied atmosphere. Geometry comes from astronomy-engine
// without refraction; the lift is applied here so we honor T/P.
export function body_alt_az(
  body: celestial_body,
  o: observer,
  date: Date,
  atm: atmosphere = STANDARD_ATMOSPHERE,
): { alt: number; az: number } {
  const obs = new AstroObserver(o.lat, o.lon, o.eye_m);
  const eq = Equator(body_enum(body), date, obs, /*ofdate*/ true, /*aberration*/ true);
  const hor = Horizon(date, obs, eq.ra, eq.dec, ""); // geometric
  const alt_apparent = hor.altitude + apparent_lift_deg(hor.altitude, atm);
  return { alt: alt_apparent, az: hor.azimuth };
}

// Same but no refraction (geometric position). Used to expose the
// refraction lift to the user and to compare against terrestrial obstacles.
//
// astronomy-engine accepts only "normal" and "jplhor" as named modes;
// to skip refraction you pass a falsy refraction argument. We pass "" —
// undefined would also work but is more brittle under TypeScript strict
// optional rules. Verified against the engine source (Horizon() in
// node_modules/astronomy-engine/esm/astronomy.js: `else if (!refraction)`).
export function body_alt_az_geometric(
  body: celestial_body,
  o: observer,
  date: Date,
): { alt: number; az: number } {
  const obs = new AstroObserver(o.lat, o.lon, o.eye_m);
  const eq = Equator(body_enum(body), date, obs, /*ofdate*/ true, /*aberration*/ true);
  const hor = Horizon(date, obs, eq.ra, eq.dec, ""); // falsy = no refraction
  return { alt: hor.altitude, az: hor.azimuth };
}

// ---------- Full state (sun)

const AU_KM = 149_597_870.7;
const SUN_RADIUS_KM = 695_700;
const MOON_RADIUS_KM = 1_737.4;

export function sun_state(
  o: observer,
  date: Date,
  atm: atmosphere = STANDARD_ATMOSPHERE,
): sun_state_t {
  const obs = new AstroObserver(o.lat, o.lon, o.eye_m);
  const eq = Equator(Body.Sun, date, obs, /*ofdate*/ true, /*aberration*/ true);
  const hor_geo = Horizon(date, obs, eq.ra, eq.dec, ""); // falsy = no refraction
  const lift = apparent_lift_deg(hor_geo.altitude, atm);
  // eq.dist is the topocentric distance in AU from astronomy-engine.
  const distance_au = eq.dist;
  const distance_km = distance_au * AU_KM;
  // Apparent semi-diameter: arctan(R/d). R << d so the approximation
  // R/d (radians) is fine, but we use atan for honesty.
  const semi_diameter_deg = (Math.atan(SUN_RADIUS_KM / distance_km) * 180) / Math.PI;
  const alt_apparent = hor_geo.altitude + lift;
  return {
    alt_apparent,
    alt_geometric: hor_geo.altitude,
    refraction_deg: lift,
    az: hor_geo.azimuth,
    distance_au,
    semi_diameter_deg,
    sky: sky_state_from_alt(alt_apparent),
  };
}

// ---------- Full state (moon)

export function moon_state(
  o: observer,
  date: Date,
  atm: atmosphere = STANDARD_ATMOSPHERE,
): moon_state_t {
  const obs = new AstroObserver(o.lat, o.lon, o.eye_m);
  const eq = Equator(Body.Moon, date, obs, /*ofdate*/ true, /*aberration*/ true);
  const hor_geo = Horizon(date, obs, eq.ra, eq.dec, ""); // falsy = no refraction
  const lift = apparent_lift_deg(hor_geo.altitude, atm);
  // eq.dist is in AU from astronomy-engine; convert to km for the moon.
  const distance_km = eq.dist * AU_KM;
  const semi_diameter_deg = (Math.atan(MOON_RADIUS_KM / distance_km) * 180) / Math.PI;
  const ill = Illumination(Body.Moon, date);
  const phase_deg = MoonPhase(date); // 0=new, 90=first qtr, 180=full, 270=last qtr
  return {
    alt_apparent: hor_geo.altitude + lift,
    alt_geometric: hor_geo.altitude,
    refraction_deg: lift,
    az: hor_geo.azimuth,
    distance_km,
    semi_diameter_deg,
    illumination: ill.phase_fraction,
    phase_angle_deg: phase_deg,
    waxing: phase_deg < 180,
  };
}

// Convenience: just the illumination + waxing flag, kept for backward compat.
export function moon_illumination_at(date: Date): { illumination: number; waxing: boolean } {
  const ill = Illumination(Body.Moon, date);
  const phase_deg = MoonPhase(date);
  return { illumination: ill.phase_fraction, waxing: phase_deg < 180 };
}

// ---------- Sunset finder

// Find the next sunset (apparent altitude crossing 0° on the descending
// arc) at or after `from`. Returns null only when no sunset occurs
// within 48 hours — effectively only inside the polar circles.
//
// Two-phase: 5-minute coarse scan to locate the bracket, then 14
// bisection halvings to ~1.8 second precision. Cheap (~10ms total in
// the worst case on a V8 isolate).
export function find_sunset(
  o: observer,
  from: Date,
  atm: atmosphere = STANDARD_ATMOSPHERE,
): Date | null {
  const STEP_MS = 5 * 60_000;
  const MAX_STEPS = (48 * 60) / 5;

  let prev_alt = sun_state(o, from, atm).alt_apparent;
  for (let i = 1; i <= MAX_STEPS; i++) {
    const t = new Date(from.getTime() + i * STEP_MS);
    const alt = sun_state(o, t, atm).alt_apparent;
    if (prev_alt > 0 && alt <= 0) {
      let lo = t.getTime() - STEP_MS;
      let hi = t.getTime();
      for (let j = 0; j < 14; j++) {
        const mid = (lo + hi) / 2;
        if (sun_state(o, new Date(mid), atm).alt_apparent > 0) lo = mid;
        else hi = mid;
      }
      return new Date((lo + hi) / 2);
    }
    prev_alt = alt;
  }
  return null;
}

// ---------- (stub) rise/set instants for the local day
//
// Will use astronomy-engine's SearchAltitude internally when we need
// map has enough callers to justify it.
