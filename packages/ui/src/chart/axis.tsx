import { useChartCtx } from "./context";
import { colors, text_size } from "../tokens";

// Axis = baseline + tick labels. No tick marks — restraint. The data line
// and gridlines carry the visual information; the axis is just a frame.
//
// Ticks are passed explicitly (not auto-generated). Direct labeling is
// the doctrine — let the caller decide which months/values to show.

export interface axis_tick {
  readonly value: number;
  readonly label: string;
}

export interface axis_props {
  readonly ticks: ReadonlyArray<axis_tick>;
  readonly label_offset?: number;
}

export function XAxis({ ticks, label_offset = 18 }: axis_props) {
  const { x, margin, inner_w, inner_h } = useChartCtx();
  const baseline_y = margin.top + inner_h;
  return (
    <>
      <line
        x1={margin.left}
        y1={baseline_y}
        x2={margin.left + inner_w}
        y2={baseline_y}
        stroke={colors.chrome}
      />
      {ticks.map((t) => (
        <text
          key={t.label}
          x={x(t.value)}
          y={baseline_y + label_offset}
          fill={colors.ink_dim}
          fontSize={text_size.micro}
          textAnchor="middle"
        >
          {t.label}
        </text>
      ))}
    </>
  );
}

export function YAxis({ ticks }: axis_props) {
  const { y, margin } = useChartCtx();
  return (
    <>
      {ticks.map((t) => (
        <text
          key={t.label}
          x={margin.left - 4}
          y={y(t.value) + 4}
          fill={colors.ink_dim}
          fontSize={text_size.micro}
          textAnchor="end"
        >
          {t.label}
        </text>
      ))}
    </>
  );
}
