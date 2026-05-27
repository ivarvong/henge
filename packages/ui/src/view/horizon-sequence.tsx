// HorizonSequence — N HorizonView panels stacked vertically, each one
// captioned with its own label. Use it to show a moment progressing
// over time (e.g., before / at / after an alignment).
//
// Pure composition: takes the same framing parameters as a single
// HorizonView and applies them to every panel. Each moment supplies
// only its sun body + a caption.

import type { ReactNode } from "react";
import { cn } from "../cn";
import { HorizonView, type horizon_body } from "./horizon-view";

export interface horizon_moment {
  readonly key: string;
  readonly label: ReactNode;
  readonly sun: horizon_body;
}

export interface horizon_sequence_props {
  readonly moments: ReadonlyArray<horizon_moment>;
  readonly width: number;
  readonly panel_height: number;
  readonly az_center: number;
  readonly az_window_deg: number;
  readonly alt_max: number;
  readonly alt_min: number;
  readonly sightline_az?: number;
  readonly silhouette?: boolean;
  readonly horizon_alt?: number;
  readonly canyon_half_deg?: number;
  readonly aria_label: string;
  readonly className?: string;
}

export function HorizonSequence({
  moments,
  width,
  panel_height,
  az_center,
  az_window_deg,
  alt_max,
  alt_min,
  sightline_az,
  silhouette = false,
  horizon_alt = 0,
  canyon_half_deg,
  aria_label,
  className,
}: horizon_sequence_props) {
  return (
    <div
      className={cn("flex flex-col gap-3", className)}
      role="group"
      aria-label={aria_label}
    >
      {moments.map((m, i) => (
        <div key={m.key} className="flex flex-col gap-1.5">
          <div className="text-[10px] uppercase tracking-[0.15em] text-stone-500">
            {m.label}
          </div>
          <HorizonView
            id={`seq_${i}`}
            width={width}
            height={panel_height}
            az_center={az_center}
            az_window_deg={az_window_deg}
            alt_max={alt_max}
            alt_min={alt_min}
            sun={m.sun}
            sightline_az={sightline_az}
            silhouette={silhouette}
            horizon_alt={horizon_alt}
            canyon_half_deg={canyon_half_deg}
            muted_ticks={i !== moments.length - 1}
            aria_label={`Horizon view at ${typeof m.label === "string" ? m.label : "this moment"}`}
          />
        </div>
      ))}
    </div>
  );
}
