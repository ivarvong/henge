import { useMemo, type ReactNode } from "react";
import { scaleLinear } from "d3-scale";
import { cn } from "../cn";
import {
  ChartContext,
  type chart_ctx,
  type chart_margin,
} from "./context";
import { GridLine } from "./gridline";
import { ChartLine } from "./line";
import { Marker } from "./marker";
import { XAxis, YAxis } from "./axis";
import { Annotation } from "./annotation";
import { DataLabel } from "./data-label";

// The chart frame. Provides scales + margin context to children, renders
// the outer <svg>, sets the aria label. Children declare what's on the
// chart in semantic terms (a gridline, a line, a marker) — composition is
// the API.

export interface chart_props {
  readonly width: number;
  readonly height: number;
  readonly margin: chart_margin;
  readonly x_domain: readonly [number, number];
  readonly y_domain: readonly [number, number];
  readonly aria_label: string;
  readonly children: ReactNode;
  readonly className?: string;
}

function ChartImpl({
  width,
  height,
  margin,
  x_domain,
  y_domain,
  aria_label,
  children,
  className,
}: chart_props) {
  const inner_w = width - margin.left - margin.right;
  const inner_h = height - margin.top - margin.bottom;

  const ctx = useMemo<chart_ctx>(() => {
    const x = scaleLinear()
      .domain([...x_domain])
      .range([margin.left, margin.left + inner_w]);
    const y = scaleLinear()
      .domain([...y_domain])
      .range([margin.top + inner_h, margin.top]);
    return { x, y, margin, inner_w, inner_h };
  }, [
    margin,
    x_domain[0],
    x_domain[1],
    y_domain[0],
    y_domain[1],
    inner_w,
    inner_h,
  ]);

  return (
    <ChartContext.Provider value={ctx}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className={cn("block w-full", className)}
        style={{ overflow: "visible" }}
        role="img"
        aria-label={aria_label}
      >
        {children}
      </svg>
    </ChartContext.Provider>
  );
}

// Compound component: <Chart.GridLine>, <Chart.Line>, etc.
export const Chart = Object.assign(ChartImpl, {
  GridLine,
  Line: ChartLine,
  Marker,
  XAxis,
  YAxis,
  Annotation,
  DataLabel,
});

export type { chart_margin, chart_ctx } from "./context";
