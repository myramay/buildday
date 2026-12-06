import { useState, type ReactNode } from "react"
import { Bot, ChartColumn, Check, ClipboardCheck, PenLine, TriangleAlert, Undo2, X } from "lucide-react"

import { BorderBeam } from "@/components/ui/border-beam"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ConfidenceBar, ScorePill, SyntheticBadge, scoreCell } from "@/components/score"
import { DRAFT, ELEMENTS, EVAL, type Score } from "@/data"
import { cn } from "@/lib/utils"

const byId = Object.fromEntries(ELEMENTS.map((e) => [e.id, e]))

export function ProductPreview() {
  return (
    <div className="relative mx-auto w-full max-w-6xl">
      {/* soft accent glow */}
      <div
        aria-hidden="true"
        className="absolute -inset-x-10 -top-10 bottom-10 -z-10 rounded-[3rem] bg-[radial-gradient(60%_60%_at_30%_20%,rgba(79,70,229,0.12),transparent_70%),radial-gradient(50%_60%_at_80%_40%,rgba(13,148,136,0.10),transparent_70%)] blur-2xl"
      />
      <div className="relative overflow-hidden rounded-2xl border bg-card shadow-[0_1px_2px_rgba(15,27,61,0.04),0_24px_60px_-24px_rgba(15,27,61,0.25)]">
        <Tabs defaultValue="draft" className="gap-0">
          {/* window chrome */}
          <div className="flex flex-col gap-3 border-b bg-muted/50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
            <div className="flex min-w-0 items-center gap-3">
              <div className="hidden gap-1.5 sm:flex" aria-hidden="true">
                <span className="size-2.5 rounded-full bg-[#e4e8f0]" />
                <span className="size-2.5 rounded-full bg-[#e4e8f0]" />
                <span className="size-2.5 rounded-full bg-[#e4e8f0]" />
              </div>
              <p className="truncate text-[13px] font-medium text-foreground">
                Score: Complex Figure <span className="text-muted-foreground">· {DRAFT.child}</span>
              </p>
              <SyntheticBadge className="shrink-0" />
            </div>
            <TabsList className="w-full sm:w-fit [&>button]:px-2 sm:[&>button]:px-3">
              <TabsTrigger value="draft">
                <Bot />
                <span className="sm:hidden">Draft</span>
                <span className="hidden sm:inline">Agent draft</span>
              </TabsTrigger>
              <TabsTrigger value="review">
                <ClipboardCheck />
                <span className="sm:hidden">Review</span>
                <span className="hidden sm:inline">Clinician review</span>
              </TabsTrigger>
              <TabsTrigger value="agreement">
                <ChartColumn /> <span>Agreement</span>
              </TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="draft" className="data-[state=active]:animate-in data-[state=active]:fade-in-0">
            <AgentDraft />
          </TabsContent>
          <TabsContent value="review" className="data-[state=active]:animate-in data-[state=active]:fade-in-0">
            <ClinicianReview />
          </TabsContent>
          <TabsContent value="agreement" className="data-[state=active]:animate-in data-[state=active]:fade-in-0">
            <Agreement />
          </TabsContent>
        </Tabs>
        <BorderBeam size={260} duration={10} />
        <BorderBeam size={260} duration={10} delay={5} />
      </div>
    </div>
  )
}

/* ───────────────────────────── 1. Agent draft (real output) ───────────────────────────── */

const SHOWN = ["E01", "E05", "E06", "E09", "E13"]

function AgentDraft() {
  return (
    <div className="grid gap-0 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
      <figure className="border-b p-4 sm:p-5 lg:border-r lg:border-b-0">
        <div className="overflow-hidden rounded-lg border bg-white">
          <img
            src={DRAFT.image}
            width={1030}
            height={794}
            alt={`Annotated synthetic drawing ${DRAFT.child}: each of the 18 rubric elements is boxed and colour-coded by its draft score`}
            className="block h-auto w-full"
          />
        </div>
        <figcaption className="mt-2.5 text-xs text-muted-foreground">
          Real output of our OpenCV engine on synthetic seed drawing {DRAFT.child} (our own CCF-1 figure, rubric{" "}
          {DRAFT.rubric}).
        </figcaption>
      </figure>

      <div className="flex flex-col gap-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-md bg-indigo-50 px-2 py-0.5 text-xs font-semibold uppercase tracking-wide text-indigo-700">
            Needs Clinician Review
          </span>
          <span className="text-xs text-muted-foreground">by Constellate Scoring Agent</span>
        </div>

        <div className="flex items-end gap-6">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Draft total</p>
            <p className="mt-1 text-4xl font-semibold tracking-tight tabular-nums">
              {DRAFT.total}
              <span className="text-lg font-medium text-muted-foreground"> / {DRAFT.max}</span>
            </p>
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Confidence</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{Math.round(DRAFT.overallConfidence * 100)}%</p>
          </div>
        </div>

        {/* 18-element strip */}
        <div>
          <div className="grid grid-cols-18 gap-[3px]" role="img" aria-label="Draft score for each of the 18 elements">
            {ELEMENTS.map((e) => (
              <div
                key={e.id}
                title={`${e.id} ${e.name}: ${e.score}`}
                className={cn("h-5 rounded-[3px]", scoreCell(e.score), e.confidence < 0.6 && "ring-2 ring-s05 ring-offset-1")}
              />
            ))}
          </div>
          <div className="mt-1.5 flex justify-between text-[10px] text-muted-foreground tabular-nums">
            <span>E01</span>
            <span>E18</span>
          </div>
        </div>

        <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden="true" />
          <span>
            <b className="font-semibold">E09</b> has low confidence ({byId.E09.confidence.toFixed(2)}). Check it first.
          </span>
        </div>

        <div className="overflow-hidden rounded-lg border">
          <table className="w-full text-left text-[13px]">
            <thead className="bg-muted/60 text-[11px] uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-semibold">Element</th>
                <th className="px-2 py-2 font-semibold">Score</th>
                <th className="hidden px-3 py-2 font-semibold sm:table-cell">Confidence</th>
              </tr>
            </thead>
            <tbody>
              {SHOWN.map((id) => {
                const e = byId[id]
                return (
                  <tr key={id} className="border-t align-top">
                    <td className="px-3 py-2">
                      <span className="mr-1.5 text-xs text-muted-foreground tabular-nums">{e.id}</span>
                      <span className="font-medium">{e.name}</span>
                      <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{e.note}</p>
                    </td>
                    <td className="px-2 py-2">
                      <ScorePill score={e.score} />
                    </td>
                    <td className="hidden px-3 py-2.5 sm:table-cell">
                      <ConfidenceBar value={e.confidence} />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <p className="border-t bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground">
            + {ELEMENTS.length - SHOWN.length} more elements in the full table
          </p>
        </div>
      </div>
    </div>
  )
}

/* ───────────────────────────── 2. Clinician review (mock) ───────────────────────────── */

type Action = "accept" | "adjust" | "reject" | null

interface Row {
  id: string
  action: Action
  final?: Score
  reason?: string
}

const INITIAL: Row[] = [
  { id: "E09", action: null },
  { id: "E08", action: "adjust", final: 1, reason: "Small square is there, drawn very small." },
  { id: "E15", action: null },
  { id: "E01", action: "accept" },
  { id: "E05", action: "accept" },
  { id: "E13", action: "reject", final: 0.5, reason: "Faint diamond present." },
]
const HIDDEN_DECIDED = 18 - INITIAL.length

function ClinicianReview() {
  const [rows, setRows] = useState(INITIAL)
  const decided = HIDDEN_DECIDED + rows.filter((r) => r.action).length
  const set = (id: string, action: Action) =>
    setRows((rs) =>
      rs.map((r) =>
        r.id !== id
          ? r
          : {
              ...r,
              action,
              final: action === "accept" ? undefined : (r.final ?? byId[id].score),
            }
      )
    )

  return (
    <div className="grid gap-0 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.6fr)]">
      <aside className="flex flex-col gap-3 border-b p-4 sm:p-5 lg:border-r lg:border-b-0">
        <div className="rounded-xl border border-indigo-100 bg-gradient-to-b from-indigo-50/80 to-white p-4">
          <p className="text-sm font-semibold text-foreground">Check these first</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Low-confidence elements, and elements your clinicians usually adjust.
          </p>
          <ul className="mt-3 flex flex-col gap-2.5 text-[13px]">
            <li className="flex items-start gap-2">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden="true" />
              <span>
                <b className="font-semibold">E09</b> {byId.E09.name}
                <span className="block text-xs text-muted-foreground">Low confidence ({byId.E09.confidence.toFixed(2)})</span>
              </span>
            </li>
            <li className="flex items-start gap-2">
              <PenLine className="mt-0.5 size-4 shrink-0 text-indigo-600" aria-hidden="true" />
              <span>
                <b className="font-semibold">E08</b> {byId.E08.name}
                <span className="block text-xs text-muted-foreground">Often adjusted by your team</span>
              </span>
            </li>
            <li className="flex items-start gap-2">
              <PenLine className="mt-0.5 size-4 shrink-0 text-indigo-600" aria-hidden="true" />
              <span>
                <b className="font-semibold">E15</b> {byId.E15.name}
                <span className="block text-xs text-muted-foreground">Often adjusted by your team</span>
              </span>
            </li>
          </ul>
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          Nothing is pre-accepted. Every element needs an explicit Accept, Adjust or Reject before the review can be
          saved, and the item then moves to <b className="font-medium text-foreground">Scored</b>.
        </p>
      </aside>

      <div className="flex flex-col p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-semibold">Constellate Review</p>
          <span className="text-xs text-muted-foreground">Illustrative mock · try the buttons</span>
        </div>
        <ul className="flex flex-col divide-y rounded-lg border">
          {rows.map((r) => {
            const e = byId[r.id]
            return (
              <li key={r.id} className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:gap-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px]">
                    <span className="mr-1.5 text-xs text-muted-foreground tabular-nums">{e.id}</span>
                    <span className="font-medium">{e.name}</span>
                  </p>
                  <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                    Agent <ScorePill score={e.score} className="min-w-7 px-1.5 py-0 text-[11px]" />
                    {r.action && r.action !== "accept" && r.final !== undefined && (
                      <>
                        <span aria-hidden="true">→</span> Final{" "}
                        <ScorePill score={r.final} className="min-w-7 px-1.5 py-0 text-[11px]" />
                      </>
                    )}
                    {r.reason && r.action && r.action !== "accept" && (
                      <span className="hidden truncate italic md:inline">“{r.reason}”</span>
                    )}
                  </p>
                </div>
                <Segmented value={r.action} onChange={(a) => set(r.id, a)} label={`${e.id} decision`} />
              </li>
            )
          })}
        </ul>
        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="h-1.5 w-32 overflow-hidden rounded-full bg-muted" aria-hidden="true">
              <div
                className="h-full rounded-full bg-gradient-to-r from-indigo-accent to-teal-accent transition-[width]"
                style={{ width: `${(decided / 18) * 100}%` }}
              />
            </div>
            <span className="text-xs text-muted-foreground tabular-nums">{decided} of 18 decided</span>
          </div>
          <Button size="sm" disabled={decided < 18}>
            Save review
          </Button>
        </div>
      </div>
    </div>
  )
}

function Segmented({ value, onChange, label }: { value: Action; onChange: (a: Action) => void; label: string }) {
  const opts: { v: Exclude<Action, null>; text: string; icon: typeof Check; on: string }[] = [
    { v: "accept", text: "Accept", icon: Check, on: "bg-emerald-50 text-emerald-800 border-emerald-200" },
    { v: "adjust", text: "Adjust", icon: PenLine, on: "bg-indigo-50 text-indigo-800 border-indigo-200" },
    { v: "reject", text: "Reject", icon: X, on: "bg-rose-50 text-rose-800 border-rose-200" },
  ]
  return (
    <div role="group" aria-label={label} className="inline-flex shrink-0 gap-1">
      {opts.map(({ v, text, icon: Icon, on }) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(value === v ? null : v)}
          className={cn(
            "inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs font-medium transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40",
            value === v ? on : "border-border bg-white text-muted-foreground hover:bg-muted"
          )}
        >
          <Icon className="size-3.5" aria-hidden="true" />
          {text}
        </button>
      ))}
      <button
        type="button"
        onClick={() => onChange(null)}
        aria-label="Clear decision"
        aria-hidden={!value}
        tabIndex={value ? 0 : -1}
        className={cn(
          "inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted",
          !value && "invisible"
        )}
      >
        <Undo2 className="size-3.5" aria-hidden="true" />
      </button>
    </div>
  )
}

/* ───────────────────────────── 3. Agreement (real eval numbers) ───────────────────────────── */

function Agreement() {
  return (
    <div className="p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-semibold">Engine vs. labels, held-out set</p>
        <p className="text-xs text-muted-foreground">
          {EVAL.drawings} synthetic drawings · {EVAL.ratings} element ratings · not clinically validated
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        {/* Donut */}
        <Tile title="Per-element agreement">
          <div className="flex items-center gap-5">
            <Donut />
            <ul className="flex flex-col gap-2 text-[13px]">
              <li className="flex items-center gap-2">
                <span className="size-2.5 rounded-sm bg-indigo-accent" aria-hidden="true" />
                <span>
                  <b className="font-semibold tabular-nums">{EVAL.exact}%</b> exact
                </span>
              </li>
              <li className="flex items-center gap-2">
                <span className="size-2.5 rounded-sm bg-teal-accent" aria-hidden="true" />
                <span>
                  <b className="font-semibold tabular-nums">{EVAL.withinOne}%</b> within one step
                </span>
              </li>
            </ul>
          </div>
        </Tile>

        {/* Confidence right vs wrong */}
        <Tile title="Mean confidence">
          <div className="flex flex-col gap-3">
            <HBar label="When right" value={EVAL.confRight} display={EVAL.confRight.toFixed(2)} tone="good" />
            <HBar label="When wrong" value={EVAL.confWrong} display={EVAL.confWrong.toFixed(2)} tone="warn" />
            <p className="text-xs text-muted-foreground">Low confidence marks where to look first.</p>
          </div>
        </Tile>

        {/* Totals */}
        <Tile title="Total scores">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <p className="text-2xl font-semibold tabular-nums">
                {EVAL.mae.toFixed(2)}
                <span className="text-sm font-medium text-muted-foreground"> / {EVAL.maeMax}</span>
              </p>
              <p className="text-xs text-muted-foreground">Mean absolute error</p>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                <div className="h-full rounded-full bg-indigo-accent" style={{ width: `${(EVAL.mae / EVAL.maeMax) * 100}%` }} />
              </div>
            </div>
            <div>
              <p className="text-2xl font-semibold tabular-nums">{EVAL.r.toFixed(3)}</p>
              <p className="text-xs text-muted-foreground">Pearson r</p>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                <div className="h-full rounded-full bg-teal-accent" style={{ width: `${EVAL.r * 100}%` }} />
              </div>
            </div>
          </div>
          <div className="mt-4 border-t pt-3">
            <p className="mb-2 text-xs font-medium text-muted-foreground">Hardest elements (exact)</p>
            <div className="flex flex-col gap-2">
              {EVAL.hardest.map((h) => (
                <HBar key={h.id} label={h.id} value={h.exact / 100} display={`${h.exact}%`} tone="neutral" compact />
              ))}
            </div>
          </div>
        </Tile>
      </div>
      <p className="mt-4 text-xs text-muted-foreground">
        In Jira, the Scoring Agreement dashboard computes the same kind of view from your clinicians' stored review
        records: elements accepted unchanged, mean adjustment, and per-element agreement.
      </p>
    </div>
  )
}

function Tile({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-xl border bg-white p-4">
      <p className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{title}</p>
      {children}
    </div>
  )
}

function Donut() {
  const ring = (r: number, pct: number, color: string, w: number) => {
    const c = 2 * Math.PI * r
    return (
      <>
        <circle cx="50" cy="50" r={r} fill="none" stroke="var(--color-muted)" strokeWidth={w} />
        <circle
          cx="50"
          cy="50"
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={w}
          strokeLinecap="round"
          strokeDasharray={`${(pct / 100) * c} ${c}`}
          transform="rotate(-90 50 50)"
        />
      </>
    )
  }
  return (
    <svg
      viewBox="0 0 100 100"
      className="size-28 shrink-0"
      role="img"
      aria-label={`${EVAL.exact}% exact, ${EVAL.withinOne}% within one step`}
    >
      {ring(42, EVAL.withinOne, "var(--accent-teal)", 8)}
      {ring(30, EVAL.exact, "var(--accent-indigo)", 8)}
      <text x="50" y="49" textAnchor="middle" className="fill-foreground text-[15px] font-semibold">
        {EVAL.exact}%
      </text>
      <text x="50" y="61" textAnchor="middle" className="fill-muted-foreground text-[8px]">
        exact
      </text>
    </svg>
  )
}

function HBar({
  label,
  value,
  display,
  tone,
  compact,
}: {
  label: string
  value: number
  display: string
  tone: "good" | "warn" | "neutral"
  compact?: boolean
}) {
  const color = { good: "bg-teal-accent", warn: "bg-amber-500", neutral: "bg-slate-400" }[tone]
  return (
    <div className={cn("grid items-center gap-2", compact ? "grid-cols-[2.5rem_1fr_2.5rem]" : "grid-cols-[5.5rem_1fr_2.5rem]")}>
      <span className="text-xs text-muted-foreground">{label}</span>
      <div className={cn("overflow-hidden rounded-full bg-muted", compact ? "h-1.5" : "h-2.5")} aria-hidden="true">
        <div className={cn("h-full rounded-full", color)} style={{ width: `${value * 100}%` }} />
      </div>
      <span className="text-right text-xs font-semibold tabular-nums">{display}</span>
    </div>
  )
}
