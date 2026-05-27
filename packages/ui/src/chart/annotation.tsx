import { useChartCtx } from "./context";
import { colors, text_size } from "../tokens";

// On-chart callout: a leader line up to a label above the chart top.
// Supports a vertical offset on the label so multiple annotations can
// stack without colliding — the explicit fix for the collision we saw
// on the henge cluster labels.
//
// `text_lines` is preferred over `text` for multi-line callouts (e.g.
// "May 28 & 29" on one line, "Half Sun on the Grid" on the next).

export interface annotation_props {
  readonly x: number;
  readonly y_anchor: number;
  readonly text?: string;
  readonly text_lines?: ReadonlyArray<string>;
  readonly stack_offset?: number;
}

export function Annotation({
  x: xv,
  y_anchor,
  text,
  text_lines,
  stack_offset = 0,
}: annotation_props) {
  const { x, y, margin } = useChartCtx();
  const cx = x(xv);
  const anchor_y = y(y_anchor);
  const label_top_y = margin.top - 24 - stack_offset;
  const lines = text_lines ?? (text ? [text] : []);

  return (
    <>
      <line
        x1={cx}
        y1={anchor_y - 6}
        x2={cx}
        y2={label_top_y + 4}
        stroke={colors.accent_mid}
        strokeOpacity={0.6}
      />
      {lines.map((line, i) => (
        <text
          key={i}
          x={cx}
          y={label_top_y - (lines.length - 1 - i) * 13}
          fill={colors.accent}
          fontSize={text_size.label}
          textAnchor="middle"
          fontWeight={i === 0 ? 700 : 500}
        >
          {line}
        </text>
      ))}
    </>
  );
}
