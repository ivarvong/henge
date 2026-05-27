import type { ReactNode } from "react";
import { cn } from "../cn";

// The smallest tier of running text. For source lines, methodology
// footnotes, build identity strips. Dim by design.

export interface metadata_line_props {
  readonly children: ReactNode;
  readonly className?: string;
  readonly as?: "p" | "div";
}

export function MetadataLine({
  children,
  className,
  as: Tag = "p",
}: metadata_line_props) {
  return (
    <Tag
      className={cn(
        "max-w-prose text-[11px] leading-relaxed text-stone-600",
        className,
      )}
    >
      {children}
    </Tag>
  );
}
