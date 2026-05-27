import type { ReactNode } from "react";
import { cn } from "../cn";

// Small caps kicker that sits above a Hed. The genre-establishing line.
// Uppercase, tracked, in the accent color at low opacity.

export interface eyebrow_props {
  readonly children: ReactNode;
  readonly className?: string;
  readonly as?: "p" | "div" | "span";
}

export function Eyebrow({ children, className, as: Tag = "p" }: eyebrow_props) {
  return (
    <Tag
      className={cn(
        "text-[11px] font-medium uppercase tracking-[0.18em] text-amber-400/70",
        className,
      )}
    >
      {children}
    </Tag>
  );
}
