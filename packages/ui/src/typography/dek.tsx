import type { ReactNode } from "react";
import { cn } from "../cn";

// The standfirst. Sits below the Hed, summarizes or sets up the piece.
// Lighter than body — color cue says "this is intro, not the substance."

export interface dek_props {
  readonly children: ReactNode;
  readonly className?: string;
}

export function Dek({ children, className }: dek_props) {
  return (
    <p
      className={cn(
        "max-w-prose text-base sm:text-lg leading-relaxed text-stone-400",
        className,
      )}
    >
      {children}
    </p>
  );
}
