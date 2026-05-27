import { createContext, useContext } from "react";
import type { ScaleLinear } from "d3-scale";

// Chart subcomponents read scales + dimensions from this context. Pure
// SSR — context works fine in renderToString.

export interface chart_margin {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface chart_ctx {
  readonly x: ScaleLinear<number, number>;
  readonly y: ScaleLinear<number, number>;
  readonly margin: chart_margin;
  readonly inner_w: number;
  readonly inner_h: number;
}

export const ChartContext = createContext<chart_ctx | null>(null);

export function useChartCtx(): chart_ctx {
  const c = useContext(ChartContext);
  if (!c) {
    throw new Error(
      "Chart subcomponent rendered outside <Chart>. Wrap it in <Chart>…</Chart>.",
    );
  }
  return c;
}
