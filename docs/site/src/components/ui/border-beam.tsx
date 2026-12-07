import type * as React from "react"

import { cn } from "@/lib/utils"

/**
 * BorderBeam (after Magic UI's CSS BorderBeam): a small gradient "beam" that travels around the
 * border of its positioned parent. Uses `offset-path` + the `animate-border-beam` keyframe
 * (offset-distance 0% -> 100%) defined in src/index.css `@theme`.
 * Hidden entirely when the user prefers reduced motion.
 */
interface BorderBeamProps {
  className?: string
  /** Beam length in px. */
  size?: number
  /** Seconds per lap. */
  duration?: number
  /** Seconds of delay before starting. */
  delay?: number
  borderWidth?: number
  /** Where along the beam the gradient is anchored, in %. */
  anchor?: number
  colorFrom?: string
  colorTo?: string
}

export function BorderBeam({
  className,
  size = 220,
  duration = 12,
  delay = 0,
  borderWidth = 1.5,
  anchor = 90,
  colorFrom = "var(--color-beam-from)",
  colorTo = "var(--color-beam-to)",
}: BorderBeamProps) {
  return (
    <div
      aria-hidden="true"
      style={
        {
          "--size": size,
          "--duration": duration,
          "--anchor": anchor,
          "--border-width": borderWidth,
          "--color-from": colorFrom,
          "--color-to": colorTo,
          "--delay": `-${delay}s`,
        } as React.CSSProperties
      }
      className={cn(
        "pointer-events-none absolute inset-0 rounded-[inherit] [border:calc(var(--border-width)*1px)_solid_transparent]",
        // Only paint inside the border ring.
        "![mask-clip:padding-box,border-box] ![mask-composite:intersect] [mask:linear-gradient(transparent,transparent),linear-gradient(white,white)]",
        // The travelling beam.
        "after:absolute after:aspect-square after:w-[calc(var(--size)*1px)] after:animate-border-beam after:[animation-delay:var(--delay)] after:[background:linear-gradient(to_left,var(--color-from),var(--color-to),transparent)] after:[offset-anchor:calc(var(--anchor)*1%)_50%] after:[offset-path:rect(0_auto_auto_0_round_calc(var(--size)*1px))]",
        "motion-reduce:hidden",
        className
      )}
    />
  )
}
