import { useChartCtx } from "./context";
import { colors, text_size } from "../tokens";

// A data mark on the chart with an optional inline label.
//
// Two axes:
//   variant — semantic role (informs default fill + label color)
//     "now"   — the currently-relevant moment (white dot, drop line to axis)
//     "event" — a notable data point (accent-colored)
//     "data"  — a generic point on a series
//   shape — geometric form
//     "circle" — the standard mark (default)
//     "square" — secondary series (used to distinguish two series at the
//                 same x without color collision)
//     "ring"   — open variant (used for paired/secondary marks)

export type marker_variant = "now" | "event" | "data";
export type marker_shape = "circle" | "square" | "ring";

export interface marker_props {
  readonly x: number;
  readonly y: number;
  readonly label?: string;
  readonly label_offset_y?: number;
  readonly variant?: marker_variant;
  readonly shape?: marker_shape;
  /** Override the variant's default fill. Useful when a chart needs a
   *  per-series color (e.g., a muted secondary series rendered with
   *  variant="data" but a stone fill, not accent). */
  readonly fill?: string;
  readonly r?: number;
}

export function Marker({
  x: xv,
  y: yv,
  label,
  label_offset_y = 18,
  variant = "data",
  shape = "circle",
  fill: fill_override,
  r,
}: marker_props) {
  const { x, y, margin, inner_h } = useChartCtx();
  const cx = x(xv);
  const cy = y(yv);

  const default_fill =
    variant === "now"
      ? colors.ink
      : variant === "event"
        ? colors.accent
        : colors.ink_strong;
  const fill = fill_override ?? default_fill;
  const radius = r ?? (variant === "now" ? 4 : 4.5);
  // "now" is informational, not the headline — keep it quiet so the
  // event dots and the grid bearing stay the eye-magnets.
  const label_fill =
    variant === "event"
      ? colors.accent_strong
      : variant === "now"
        ? colors.ink_mid
        : colors.ink_strong;
  const label_size =
    variant === "now" ? text_size.micro : text_size.caption;
  const label_weight = variant === "now" ? 400 : 500;

  return (
    <>
      {variant === "now" && (
        <line
          x1={cx}
          y1={cy + 6}
          x2={cx}
          y2={margin.top + inner_h}
          stroke={colors.chrome_dim}
          strokeDasharray="2 3"
        />
      )}
      {shape === "square" ? (
        <rect
          x={cx - radius}
          y={cy - radius}
          width={radius * 2}
          height={radius * 2}
          fill={fill}
          stroke={colors.bg_strong}
          strokeWidth={1.5}
        />
      ) : shape === "ring" ? (
        <circle
          cx={cx}
          cy={cy}
          r={radius}
          fill="transparent"
          stroke={fill}
          strokeWidth={2}
        />
      ) : (
        <circle
          cx={cx}
          cy={cy}
          r={radius}
          fill={fill}
          stroke={colors.bg_strong}
          strokeWidth={1.5}
        />
      )}
      {label && (
        <text
          x={cx}
          y={cy + label_offset_y}
          fill={label_fill}
          fontSize={label_size}
          textAnchor="middle"
          fontWeight={label_weight}
        >
          {label}
        </text>
      )}
    </>
  );
}
