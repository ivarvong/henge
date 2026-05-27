// HorizonView — a stylized first-person panel: what an observer would
// see looking toward a given compass bearing at a given moment. SSR-pure
// SVG. Generic; no henge-specific knowledge — the app composes it with
// astronomical data.
//
// Coordinate convention:
//   x maps azimuth: az_center - az_window/2  →  az_center + az_window/2,
//                   left → right across the canvas
//   y maps altitude: alt_min (bottom)  →  alt_max (top),
//                    higher in the sky = higher on the canvas
//
// The sun disc is rendered with its angular semi-diameter to scale (with
// a small floor for legibility). The sky gradient responds to the sun's
// altitude. Refraction is the caller's concern: pass `alt_apparent`
// (refraction-corrected) for visual placement.
//
// Optional `silhouette` renders stylized building blocks flanking the
// sightline — a canyon for the sun to thread. The shapes are stable
// across renders so a multi-panel sequence reads as one place from
// different moments.

import { colors, text_size } from "../tokens";

export interface horizon_body {
  readonly alt_apparent: number;
  readonly az: number;
  readonly semi_diameter_deg: number;
}

export interface horizon_view_props {
  readonly width: number;
  readonly height: number;
  readonly az_center: number;
  readonly az_window_deg: number;
  readonly alt_max: number;
  readonly alt_min: number;
  readonly sun: horizon_body;
  readonly sightline_az?: number;
  readonly silhouette?: boolean;
  readonly aria_label: string;
  readonly className?: string;
  /** Stable id suffix when many HorizonViews share a page (gradient defs). */
  readonly id?: string;
  /** Suppress azimuth tick numerals (useful in dense sequences). */
  readonly muted_ticks?: boolean;
  /**
   * Altitude (deg) of the visible horizon line. Default 0 (the
   * geometric horizon). Pass the local visible-horizon altitude so a
   * body whose center sits at that altitude renders bisected by the
   * line — the difference between a "half-risen" and a "fully above"
   * reading near the horizon.
   */
  readonly horizon_alt?: number;
  /**
   * Half-width (deg of azimuth) of the gap between the flanking
   * building silhouettes — i.e. the angular half-width of the canyon
   * the body threads. Default 1.0 (a stylized opening). Pass the real
   * surveyed canyon half-width so the body sits in a true-scale slot.
   */
  readonly canyon_half_deg?: number;
}

type sky_palette = {
  readonly zenith: string;
  readonly horizon: string;
  readonly below: string;
};

function sky_palette_for_alt(alt: number): sky_palette {
  if (alt > 10) return { zenith: "#1c4a78", horizon: "#76a0bd", below: "#1a1410" };
  if (alt > 2) return { zenith: "#1d3a64", horizon: "#d09a72", below: "#1a1410" };
  if (alt > -1) return { zenith: "#39245c", horizon: "#e07a4a", below: "#1a1410" };
  if (alt > -6) return { zenith: "#1a1638", horizon: "#7c3d6e", below: "#100c18" };
  return { zenith: "#0a0c1a", horizon: "#1a1438", below: "#08080c" };
}

function az_delta(a: number, b: number): number {
  return ((((a - b) % 360) + 540) % 360) - 180;
}

export interface horizon_geometry_params {
  readonly width: number;
  readonly height: number;
  readonly az_center: number;
  readonly az_window_deg: number;
  readonly alt_max: number;
  readonly alt_min: number;
  readonly horizon_alt: number;
  readonly sun: horizon_body;
}

export interface horizon_geometry {
  readonly horizon_y: number;
  readonly sun_x: number;
  readonly sun_y: number;
  readonly sun_r: number;
  readonly glow_r: number;
  /** y of the disc's top edge (sun_y - sun_r). */
  readonly disc_top_y: number;
  /** y of the disc's bottom edge (sun_y + sun_r). */
  readonly disc_bottom_y: number;
}

// Pure render geometry for the sun disc and the visible-horizon line.
// Extracted so the relationship that broke once — a "half sun" event
// rendering as a full disc because the horizon line sat at geometric
// 0° instead of the visible horizon — is assertable in isolation
// (see horizon_view.test.ts).
//
// The disc is drawn ROUND and sized to the ALTITUDE scale. The panel
// is anamorphic — it shows azimuth at a different px/° than altitude —
// so altitude is the axis that decides whether the disc reads as half-
// or fully-risen against the horizon; sizing to it makes the limb-on-
// horizon geometry exact. Matching the disc's width to the azimuth
// scale as well would squash it into an unnatural lens; a round sun
// that is marginally narrow in azimuth reads far better than a
// geometrically-pure ellipse. SVG y grows downward: a SMALLER y is
// HIGHER in the sky.
export function compute_horizon_geometry(
  p: horizon_geometry_params,
): horizon_geometry {
  const alt_to_y = (alt: number): number =>
    p.height - ((alt - p.alt_min) / (p.alt_max - p.alt_min)) * p.height;
  const az_to_x = (az: number): number =>
    p.width / 2 + (az_delta(az, p.az_center) / p.az_window_deg) * p.width;
  const px_per_deg_v = p.height / (p.alt_max - p.alt_min);
  const sun_r = Math.max(3, p.sun.semi_diameter_deg * px_per_deg_v);
  const sun_y = alt_to_y(p.sun.alt_apparent);
  return {
    horizon_y: alt_to_y(p.horizon_alt),
    sun_x: az_to_x(p.sun.az),
    sun_y,
    sun_r,
    glow_r: sun_r * 4,
    disc_top_y: sun_y - sun_r,
    disc_bottom_y: sun_y + sun_r,
  };
}

// Canyon silhouette — two flanks of buildings receding outward from
// the sightline. Each flank is a small set of building rectangles with
// varied widths and heights, tight against each other so the
// silhouette reads as a continuous wall rather than scattered bars.
// Tonal depth comes from a subtle gradient inside the silhouette.

const CANYON_HALF_DEG = 1.0;

interface bldg {
  /** Width in degrees of azimuth. */
  readonly w: number;
  /** Height above horizon in degrees of altitude. */
  readonly h: number;
}

// Inner buildings are taller (the close walls of the canyon); outer
// ones step down (foreshortening). Hand-tuned for visual rhythm.
const BUILDING_LEFT: ReadonlyArray<bldg> = [
  { w: 1.6, h: 7.4 },
  { w: 1.3, h: 5.6 },
  { w: 1.8, h: 6.4 },
  { w: 1.2, h: 4.6 },
  { w: 2.0, h: 5.0 },
];

const BUILDING_RIGHT: ReadonlyArray<bldg> = [
  { w: 1.5, h: 7.8 },
  { w: 1.7, h: 5.4 },
  { w: 1.3, h: 6.0 },
  { w: 1.9, h: 4.4 },
  { w: 1.4, h: 5.2 },
];

export function HorizonView({
  width,
  height,
  az_center,
  az_window_deg,
  alt_max,
  alt_min,
  sun,
  sightline_az,
  silhouette = false,
  aria_label,
  className,
  id,
  muted_ticks = false,
  horizon_alt = 0,
  canyon_half_deg = CANYON_HALF_DEG,
}: horizon_view_props) {
  const half = az_window_deg / 2;
  const az_to_x = (az: number): number => {
    const d = az_delta(az, az_center);
    return width / 2 + (d / az_window_deg) * width;
  };
  const alt_to_y = (alt: number): number => {
    const t = (alt - alt_min) / (alt_max - alt_min);
    return height - t * height;
  };
  // Sun + horizon geometry comes from a pure helper so the half/full
  // reading against the horizon stays assertable and can't regress.
  const { horizon_y, sun_x, sun_y, sun_r, glow_r } =
    compute_horizon_geometry({
      width,
      height,
      az_center,
      az_window_deg,
      alt_max,
      alt_min,
      horizon_alt,
      sun,
    });
  const palette = sky_palette_for_alt(sun.alt_apparent);
  const sun_in_frame = sun_x >= -glow_r && sun_x <= width + glow_r;

  const tick_az: number[] = [];
  for (let d = -half; d <= half; d += 5) tick_az.push(az_center + d);

  const uid = id ?? `${Math.round(az_center * 10)}_${Math.round(alt_max)}`;
  const sky_id = `hv_sky_${uid}`;
  const glow_id = `hv_glow_${uid}`;

  // Build silhouette rect list. Left flank grows outward from the
  // canyon's left edge; right flank grows outward from the right edge.
  // Buildings are tight against each other (no gaps) so the silhouette
  // reads as a continuous wall.
  interface placed_bldg {
    readonly left_az: number;
    readonly right_az: number;
    readonly h: number;
  }
  const buildings: placed_bldg[] = [];
  if (silhouette && sightline_az !== undefined) {
    let cursor = sightline_az - canyon_half_deg;
    for (const b of BUILDING_LEFT) {
      buildings.push({ left_az: cursor - b.w, right_az: cursor, h: b.h });
      cursor -= b.w;
    }
    cursor = sightline_az + canyon_half_deg;
    for (const b of BUILDING_RIGHT) {
      buildings.push({ left_az: cursor, right_az: cursor + b.w, h: b.h });
      cursor += b.w;
    }
  }

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className={className ?? "block w-full"}
      style={{ overflow: "hidden" }}
      role="img"
      aria-label={aria_label}
    >
      <defs>
        <linearGradient id={sky_id} x1="0" y1="0" x2="0" y2={horizon_y} gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={palette.zenith} />
          <stop offset="100%" stopColor={palette.horizon} />
        </linearGradient>
        <radialGradient
          id={glow_id}
          cx={sun_x}
          cy={sun_y}
          r={glow_r}
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="rgb(255 200 100 / 0.55)" />
          <stop offset="40%" stopColor="rgb(255 150 80 / 0.18)" />
          <stop offset="100%" stopColor="rgb(255 150 80 / 0)" />
        </radialGradient>
      </defs>

      {/* Sky */}
      <rect x={0} y={0} width={width} height={horizon_y} fill={`url(#${sky_id})`} />

      {/* Sun glow + disc — drawn before the foreground and the
          silhouette so both occlude it. The ground (below) hides the
          disc once it drops under the visible horizon (you can't see
          the sun through the ground, and it cuts the disc cleanly at
          the half-sun moment); the buildings hide it when it sits
          behind them. The glow is drawn here too; the part that
          survives above the horizon reads as afterglow. */}
      {sun_in_frame && (() => {
        const sun_top_alt_deg = sun.alt_apparent + sun.semi_diameter_deg;
        const show_disc = sun_top_alt_deg > -0.05;
        return (
          <>
            <circle cx={sun_x} cy={sun_y} r={glow_r} fill={`url(#${glow_id})`} />
            {show_disc && (
              <circle
                cx={sun_x}
                cy={sun_y}
                r={sun_r}
                fill="#fff2b8"
                stroke="rgb(255 220 130 / 0.9)"
              />
            )}
          </>
        );
      })()}

      {/* Foreground / ground — drawn after the sun so it occludes
          everything below the visible horizon. */}
      <rect
        x={0}
        y={horizon_y}
        width={width}
        height={height - horizon_y}
        fill={palette.below}
      />

      {/* Canyon silhouette — building blocks flanking the sightline */}
      {buildings.map((b, i) => {
        const x = az_to_x(b.left_az);
        const w = az_to_x(b.right_az) - x;
        const y = alt_to_y(b.h);
        const h_px = horizon_y - y;
        return (
          <rect
            key={i}
            x={x}
            y={y}
            width={w}
            height={h_px + 1}
            fill="rgb(8 8 12)"
          />
        );
      })}

      {/* Horizon line */}
      <line
        x1={0}
        y1={horizon_y + 0.5}
        x2={width}
        y2={horizon_y + 0.5}
        stroke="rgb(236 230 214 / 0.35)"
      />

      {/* Azimuth tick marks — small hairlines only. Numeric labels
          would clip at the edges of the frame; the sightline label
          carries orientation, the ticks just give visual scale. */}
      {tick_az.map((az) => {
        const x = az_to_x(az);
        const minor = (az - az_center) % 10 !== 0;
        const tick_len = minor ? 3 : 5;
        return (
          <line
            key={az}
            x1={x}
            y1={horizon_y - tick_len}
            x2={x}
            y2={horizon_y + tick_len}
            stroke={minor ? "rgb(236 230 214 / 0.18)" : "rgb(236 230 214 / 0.35)"}
          />
        );
      })}

      {/* Sightline marker */}
      {sightline_az !== undefined && (
        <>
          <line
            x1={az_to_x(sightline_az)}
            y1={4}
            x2={az_to_x(sightline_az)}
            y2={height - 4}
            stroke={colors.accent_mid}
            strokeDasharray="4 4"
          />
          <text
            x={az_to_x(sightline_az)}
            y={14}
            fill={colors.accent_strong}
            fontSize={text_size.caption}
            textAnchor="middle"
            fontWeight={600}
          >
            {sightline_az.toFixed(1)}°
          </text>
        </>
      )}
    </svg>
  );
}
