import type { Score } from "@/data"
import { cn } from "@/lib/utils"

const PILL: Record<string, string> = {
  "2": "bg-s2-bg text-s2",
  "1": "bg-s1-bg text-s1",
  "0.5": "bg-s05-bg text-s05",
  "0": "bg-s0-bg text-s0",
}

const CELL: Record<string, string> = {
  "2": "bg-s2",
  "1": "bg-s1/80",
  "0.5": "bg-s05/80",
  "0": "bg-s0/70",
}

export function ScorePill({ score, className }: { score: Score | number; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex min-w-9 justify-center rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums",
        PILL[String(score)],
        className
      )}
    >
      {score}
    </span>
  )
}

export function scoreCell(score: Score) {
  return CELL[String(score)]
}

export function ConfidenceBar({ value, className }: { value: number; className?: string }) {
  const low = value < 0.6
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <div className="h-1.5 w-14 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <div
          className={cn("h-full rounded-full", low ? "bg-s05" : "bg-gradient-to-r from-indigo-accent to-teal-accent")}
          style={{ width: `${Math.round(value * 100)}%` }}
        />
      </div>
      <span className={cn("text-xs tabular-nums", low ? "font-semibold text-s05" : "text-muted-foreground")}>
        {value.toFixed(2)}
      </span>
    </div>
  )
}

export function SyntheticBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border border-violet-200 bg-violet-50 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-violet-700",
        className
      )}
    >
      <span className="size-1.5 rounded-full bg-violet-500" aria-hidden="true" />
      Synthetic
    </span>
  )
}
