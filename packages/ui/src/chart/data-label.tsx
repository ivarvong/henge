import { useChartCtx } from "./context";
import { colors, text_size } from "../tokens";

// DataLabel — text placed directly next to a data point. No leader,
// no chart-edge anchor. Use when the natural place for the label is
// right where the data is.
//
// Versus Annotation: Annotation pins to the chart's margin and runs
// a leader down to the data, used when labels would crowd the chart
// interior. DataLabel is the inverse — labels live with the data and
// the chart interior is what we care about.

export type data_label_anchor = "start" | "middle" | "end";

export interface data_label_props {
  /** Domain x of the label's anchor point. */
  readonly x: number;
  /** Domain y of the label's anchor point. */
  readonly y: number;
  /** Screen-px offset from the data point (positive = down). */
  readonly offset_y?: number;
  /** Lines of text; rendered top-to-bottom. */
  readonly text_lines: ReadonlyArray<string>;
  readonly text_anchor?: data_label_anchor;
  readonly tone?: "accent" | "ink";
  readonly weight?: number;
}

const LINE_HEIGHT_PX = 14;

export function DataLabel({
  x: xv,
  y: yv,
  offset_y = -14,
  text_lines,
  text_anchor = "middle",
  tone = "accent",
  weight = 700,
}: data_label_props) {
  const { x, y } = useChartCtx();
  const cx = x(xv);
  const cy = y(yv) + offset_y;
  const fill = tone === "accent" ? colors.accent : colors.ink_strong;

  return (
    <>
      {text_lines.map((line, i) => (
        <text
          key={i}
          x={cx}
          y={cy - (text_lines.length - 1 - i) * LINE_HEIGHT_PX}
          fill={fill}
          fontSize={text_size.label}
          textAnchor={text_anchor}
          fontWeight={i === 0 ? weight : Math.max(400, weight - 200)}
        >
          {line}
        </text>
      ))}
    </>
  );
}
