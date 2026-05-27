import { line as d3_line, curveMonotoneX } from "d3-shape";
import { useChartCtx } from "./context";
import { colors, stroke as stroke_tokens } from "../tokens";

// A connected data series.
//
// `variant="data"` is the primary series (a bit brighter, slightly thicker).
// `variant="muted"` is a background/reference series.
//
// Coordinates are in domain units. The scales from context map them to pixels.

export type chart_line_variant = "data" | "muted";

export interface chart_line_props {
  readonly points: ReadonlyArray<readonly [number, number]>;
  readonly variant?: chart_line_variant;
  readonly curve?: "monotone" | "linear";
  readonly width?: number;
}

export function ChartLine({
  points,
  variant = "data",
  curve = "monotone",
  width,
}: chart_line_props) {
  const { x, y } = useChartCtx();
  const generator = d3_line<readonly [number, number]>()
    .x(([d]) => x(d))
    .y(([, v]) => y(v));
  if (curve === "monotone") generator.curve(curveMonotoneX);
  const path = generator([...points]) ?? "";

  return (
    <path
      d={path}
      fill="none"
      stroke={variant === "data" ? colors.ink_strong : colors.chrome}
      strokeOpacity={variant === "data" ? 0.4 : 0.6}
      strokeWidth={width ?? stroke_tokens.data}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  );
}
