import { describe, expect, it } from "vitest";
import { compute_horizon_geometry } from "../src/view/horizon-view";

// Guards the contradiction that once shipped: a "Half Sun" event — the
// sun's center on the *visible* horizon — rendered as a full disc
// floating above the line, because the horizon line was drawn at
// geometric altitude 0° instead of the visible horizon (0.5°). The
// hero said "Half Sun on the Grid"; the panel showed a whole sun.
//
// SVG y grows downward, so a SMALLER y is HIGHER in the sky:
//   disc_top_y    < horizon_y  → top edge above the line
//   disc_bottom_y > horizon_y  → bottom edge below the line
// Disc straddling the line ⇒ it reads as half-risen.

const PANEL = {
  width: 680,
  height: 170,
  az_center: 299.1,
  az_window_deg: 20,
  alt_max: 8,
  alt_min: -2,
} as const;

const SEMI = 16 / 60; // 16′ solar semi-diameter ≈ 0.267°
const VISIBLE_HORIZON = 0.5; // AMNH_HORIZON_ALT_DEG
const GRID_AZ = 299.1;

describe("horizon geometry — half/full sun against the visible horizon", () => {
  it("bisects the disc at the half-sun moment (center on the visible horizon)", () => {
    const g = compute_horizon_geometry({
      ...PANEL,
      horizon_alt: VISIBLE_HORIZON,
      sun: { alt_apparent: VISIBLE_HORIZON, az: GRID_AZ, semi_diameter_deg: SEMI },
    });
    expect(g.disc_top_y).toBeLessThan(g.horizon_y);
    expect(g.disc_bottom_y).toBeGreaterThan(g.horizon_y);
  });

  it("rests the whole disc on the line at the full-sun moment (bottom limb on the horizon)", () => {
    const g = compute_horizon_geometry({
      ...PANEL,
      horizon_alt: VISIBLE_HORIZON,
      sun: {
        alt_apparent: VISIBLE_HORIZON + SEMI,
        az: GRID_AZ,
        semi_diameter_deg: SEMI,
      },
    });
    expect(g.disc_top_y).toBeLessThan(g.horizon_y);
    expect(g.disc_bottom_y).toBeCloseTo(g.horizon_y, 1);
  });

  it("regression: a horizon line at geometric 0° floats the half-sun disc entirely above it", () => {
    const g = compute_horizon_geometry({
      ...PANEL,
      horizon_alt: 0, // the old bug
      sun: { alt_apparent: VISIBLE_HORIZON, az: GRID_AZ, semi_diameter_deg: SEMI },
    });
    expect(g.disc_bottom_y).toBeLessThan(g.horizon_y);
  });

  it("draws a round disc sized to the altitude scale (not an anamorphic lens)", () => {
    const g = compute_horizon_geometry({
      ...PANEL,
      horizon_alt: VISIBLE_HORIZON,
      sun: { alt_apparent: 2, az: GRID_AZ, semi_diameter_deg: SEMI },
    });
    const px_per_deg_v = PANEL.height / (PANEL.alt_max - PANEL.alt_min);
    // Radius tracks the altitude scale (so half/full read exactly), and
    // the disc is round — its vertical diameter is exactly 2·r.
    expect(g.sun_r).toBeCloseTo(SEMI * px_per_deg_v, 5);
    expect(g.disc_bottom_y - g.disc_top_y).toBeCloseTo(2 * g.sun_r, 5);
  });
});
