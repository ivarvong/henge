// First-principles sanity checks. These are the tests that catch a wired-
// up-wrong engine in five seconds — not "is the value exactly X" but
// "is the value physical." If any of these fail, something fundamental
// is broken and the AMNH cross-check is masking it.

import { describe, expect, it } from "vitest";
import { sun_state, moon_state, find_sunset } from "../src/ephemeris";
import {
  bennett_refraction_arcmin,
  saemundsson_refraction_arcmin,
} from "../src/ephemeris";
import { AMNH_OBSERVER } from "../src/henge";
import { bearing_delta } from "../src/geometry";

describe("ephemeris sanity", () => {
  it("sun rises in the eastern half of the sky in NYC", () => {
    // 7am NY local on a June day — sun is up and east.
    const t = new Date("2026-06-15T11:00:00Z"); // 7 AM EDT
    const s = sun_state(AMNH_OBSERVER, t);
    expect(s.alt_apparent).toBeGreaterThan(0);
    expect(s.az).toBeGreaterThan(45);
    expect(s.az).toBeLessThan(135);
  });

  it("sun sets in the western half of the sky in NYC", () => {
    // 8pm NY local on a June day — sun is low and west-northwest.
    const t = new Date("2026-06-15T00:00:00Z"); // 8 PM EDT prev day
    const s = sun_state(AMNH_OBSERVER, t);
    expect(s.az).toBeGreaterThan(270);
    expect(s.az).toBeLessThan(310);
  });

  it("solar semi-diameter is ~0.265° (within ±5%)", () => {
    const t = new Date("2026-06-15T18:00:00Z");
    const s = sun_state(AMNH_OBSERVER, t);
    expect(s.semi_diameter_deg).toBeGreaterThan(0.25);
    expect(s.semi_diameter_deg).toBeLessThan(0.28);
  });

  it("Bennett at apparent horizon (h_apparent=0) gives ~34.5'", () => {
    // Standard textbook value for "refraction at horizon": the angular
    // amount by which an object appearing on the horizon is actually
    // below it. Bennett takes apparent altitude as input.
    const r = bennett_refraction_arcmin(0);
    expect(r).toBeGreaterThan(33);
    expect(r).toBeLessThan(36);
  });

  it("Saemundsson at true horizon (h_true=0) gives ~29'", () => {
    // The complementary measurement: an object geometrically at the
    // horizon appears lifted by ~29'. Saemundsson takes true altitude
    // as input. The two values describe the same physics from
    // opposite reference frames.
    const r = saemundsson_refraction_arcmin(0);
    expect(r).toBeGreaterThan(28);
    expect(r).toBeLessThan(30);
  });

  it("both refraction formulas are effectively zero at the zenith", () => {
    expect(Math.abs(bennett_refraction_arcmin(89))).toBeLessThan(0.1);
    expect(Math.abs(saemundsson_refraction_arcmin(89))).toBeLessThan(0.1);
  });

  it("Bennett and Saemundsson agree on apparent altitude at h_true=5°", () => {
    // The actual round-trip check: starting from a true altitude,
    // Saemundsson predicts the apparent. Apply Bennett to that
    // apparent and we should recover something close to the true.
    // Above ~5° the residual is sub-arcsecond; both formulas are
    // empirical fits to the same physical refraction integral.
    const h_true = 5;
    const lift = saemundsson_refraction_arcmin(h_true) / 60; // degrees
    const h_apparent = h_true + lift;
    const drop = bennett_refraction_arcmin(h_apparent) / 60;
    const round_trip = h_apparent - drop;
    expect(Math.abs(round_trip - h_true)).toBeLessThan(0.005); // ~18"
  });

  it("moon illumination is between 0 and 1", () => {
    const t = new Date("2026-06-15T18:00:00Z");
    const m = moon_state(AMNH_OBSERVER, t);
    expect(m.illumination).toBeGreaterThanOrEqual(0);
    expect(m.illumination).toBeLessThanOrEqual(1);
  });

  it("find_sunset returns a moment when sun is at the horizon", () => {
    // Noon UTC on a June day in NYC; next sunset is ~8 PM EDT (00:00 UTC next day).
    const t = find_sunset(AMNH_OBSERVER, new Date("2026-06-15T12:00:00Z"));
    expect(t).not.toBeNull();
    const s = sun_state(AMNH_OBSERVER, t!);
    expect(Math.abs(s.alt_apparent)).toBeLessThan(0.01);
    // And it set in the west-northwest.
    expect(s.az).toBeGreaterThan(290);
    expect(s.az).toBeLessThan(310);
  });
});

describe("geometry sanity", () => {
  it("bearing_delta returns signed shortest-path result in [-180, 180]", () => {
    expect(bearing_delta(10, 350)).toBeCloseTo(20, 5);
    expect(bearing_delta(350, 10)).toBeCloseTo(-20, 5);
    // Antipodal: ±180 are equivalent; assert magnitude only.
    expect(Math.abs(bearing_delta(0, 180))).toBeCloseTo(180, 5);
    expect(Math.abs(bearing_delta(180, 0))).toBeCloseTo(180, 5);
    expect(bearing_delta(45, 45)).toBeCloseTo(0, 5);
  });
});
