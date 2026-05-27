import type { ReactNode } from "react";
import { cn } from "../cn";

// The headline. Three levels — separated by scale + weight + (for level
// 1) family. Editorial restraint: bigger steps between levels than a
// generic design system, so each one reads as a distinct semantic role.
//
// Level 1 picks up the serif theme token (font-serif). Levels 2 and 3
// stay in the sans for clean information hierarchy below the hero.

export type hed_level = 1 | 2 | 3;

export interface hed_props {
  readonly level?: hed_level;
  readonly children: ReactNode;
  readonly className?: string;
}

const STYLES: Record<hed_level, string> = {
  1: "font-serif text-[32px] sm:text-5xl md:text-6xl font-bold leading-[1.05] sm:leading-[1.02] tracking-tight",
  2: "text-2xl sm:text-3xl font-semibold leading-tight tracking-tight",
  3: "text-lg sm:text-xl font-semibold leading-snug",
};

export function Hed({ level = 1, children, className }: hed_props) {
  const Tag: keyof React.JSX.IntrinsicElements = `h${level}`;
  return (
    <Tag className={cn(STYLES[level], "text-stone-100", className)}>
      {children}
    </Tag>
  );
}
