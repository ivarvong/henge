import type { ReactNode } from "react";
import { cn } from "../cn";

// The article container. One source of truth for prose column width and
// top/bottom rhythm. Children that need to break out (a wide chart) opt
// in via <Figure breakout>.

export interface article_props {
  readonly children: ReactNode;
  readonly className?: string;
}

export function Article({ children, className }: article_props) {
  return (
    <main
      className={cn(
        "mx-auto max-w-2xl px-6 pt-16 pb-12 sm:pt-24",
        className,
      )}
    >
      {children}
    </main>
  );
}
