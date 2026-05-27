import { useChartCtx } from "./context";
import { colors, text_size } from "../tokens";

// A horizontal or vertical reference line. Use `variant="accent"` for the
// load-bearing reference (the one a reader's eye should track), `muted`
// for everything else. Label sits inline; no off-chart legend.

export type gridline_variant = "muted" | "accent";

export interface gridline_props {
  readonly orientation?: "horizontal" | "vertical";
  readonly at: number;
  readonly label?: string;
  readonly variant?: gridline_variant;
  readonly dashed?: boolean;
}

export function GridLine({
  orientation = "horizontal",
  at,
  label,
  variant = "muted",
  dashed = false,
}: gridline_props) {
  const { x, y, margin, inner_w, inner_h } = useChartCtx();
  const accent = variant === "accent";
  const stroke = accent ? colors.accent_mid : colors.chrome_dim;
  const text_fill = accent ? colors.accent_strong : colors.ink_dim;
  const dash_attr = dashed ? "5 4" : undefined;

  if (orientation === "horizontal") {
    const y_pos = y(at);
    return (
      <>
        <line
          x1={margin.left}
          y1={y_pos}
          x2={margin.left + inner_w}
          y2={y_pos}
          stroke={stroke}
          strokeDasharray={dash_attr}
        />
        {label && (
          <text
            x={margin.left + 4}
            y={y_pos - 6}
            fill={text_fill}
            fontSize={accent ? text_size.caption : text_size.micro}
            fontWeight={accent ? 600 : 400}
          >
            {label}
          </text>
        )}
      </>
    );
  }

  const x_pos = x(at);
  return (
    <>
      <line
        x1={x_pos}
        y1={margin.top}
        x2={x_pos}
        y2={margin.top + inner_h}
        stroke={stroke}
        strokeDasharray={dash_attr}
      />
      {label && (
        <text
          x={x_pos + 4}
          y={margin.top + 12}
          fill={text_fill}
          fontSize={accent ? text_size.caption : text_size.micro}
        >
          {label}
        </text>
      )}
    </>
  );
}
