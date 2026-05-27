import type { ReactNode } from "react";
import { cn } from "../cn";

// Wraps a chart/image cluster. When `breakout` is true, the figure
// extends wider than the prose column on large screens — the editorial
// convention for hero charts that need room to breathe.

export interface figure_props {
  readonly children: ReactNode;
  readonly breakout?: boolean;
  readonly className?: string;
}

export function Figure({
  children,
  breakout = false,
  className,
}: figure_props) {
  return (
    <figure
      className={cn(
        "mt-10 sm:mt-14",
        breakout && "lg:-mx-24 xl:-mx-40",
        className,
      )}
    >
      {children}
    </figure>
  );
}

// Italic caption directly below a Figure. Stays inside the prose column
// even when the figure breaks out.

export interface fig_caption_props {
  readonly children: ReactNode;
  readonly className?: string;
}

export function FigCaption({ children, className }: fig_caption_props) {
  return (
    <figcaption
      className={cn(
        "mx-auto mt-3 max-w-2xl text-[11px] leading-relaxed text-stone-500",
        className,
      )}
    >
      {children}
    </figcaption>
  );
}

// Source/methodology line. Distinct tier below FigCaption.

export interface source_props {
  readonly children: ReactNode;
  readonly className?: string;
}

export function Source({ children, className }: source_props) {
  return (
    <p
      className={cn(
        "mx-auto mt-2 max-w-2xl text-[10px] uppercase tracking-wider text-stone-600",
        className,
      )}
    >
      <span className="text-stone-700">Source:</span> {children}
    </p>
  );
}
