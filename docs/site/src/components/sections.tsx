import {
  ArrowRight,
  BookOpen,
  Bot,
  ChartColumn,
  ClipboardCheck,
  FileText,
  Inbox,
  Layers,
  MessagesSquare,
  Play,
  ScanSearch,
  Workflow,
  type LucideIcon,
} from "lucide-react"

import { Logo } from "@/components/logo"
import { ProductPreview } from "@/components/product-preview"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { CODE_URL, INSTALL_URL, JUDGE_GUIDE_URL, VIDEO_URL } from "@/site-config"

export const DISCLAIMER =
  "Synthetic demo data only. Draft scores are for clinician review; the clinician always has the final say. Not a medical device; not clinically validated."

/* ───────────────────────────── Nav ───────────────────────────── */

export function Nav() {
  return (
    <header className="sticky top-0 z-30 border-b border-transparent bg-background/80 backdrop-blur-md supports-[backdrop-filter]:bg-background/70">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-6 px-5">
        <a href="#top" className="flex items-center gap-2 font-semibold tracking-tight">
          <Logo className="size-6" />
          Constellate
          <span className="hidden text-sm font-normal text-muted-foreground sm:inline">for Jira</span>
        </a>
        <nav className="ml-auto hidden items-center gap-6 text-sm text-muted-foreground md:flex">
          <a className="hover:text-foreground" href="#how">
            How it works
          </a>
          <a className="hover:text-foreground" href="#why">
            Why it matters
          </a>
          <a className="hover:text-foreground" href="#atlassian">
            Built on Atlassian
          </a>
        </nav>
        <Button asChild size="sm" variant="outline" className="ml-auto md:ml-0">
          <a href={JUDGE_GUIDE_URL} target="_blank" rel="noreferrer">
            Judge guide
          </a>
        </Button>
      </div>
    </header>
  )
}

/* ───────────────────────────── Hero ───────────────────────────── */

export function Hero() {
  return (
    <section id="top" className="relative overflow-hidden">
      {/* faint grid, fading out */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 bg-[linear-gradient(to_right,#eef1f6_1px,transparent_1px),linear-gradient(to_bottom,#eef1f6_1px,transparent_1px)] bg-[size:44px_44px] [mask-image:radial-gradient(ellipse_70%_55%_at_50%_0%,black_40%,transparent_100%)]"
      />
      <div className="mx-auto max-w-6xl px-5 pt-14 pb-16 sm:pt-20 lg:pt-24">
        <div className="mx-auto flex max-w-5xl flex-col items-center text-center">
          <a
            href={JUDGE_GUIDE_URL}
            target="_blank"
            rel="noreferrer"
            className="group inline-flex items-center gap-2 rounded-full border bg-white px-3 py-1 text-xs font-medium text-muted-foreground shadow-xs transition-colors hover:text-foreground"
          >
            <span className="rounded-full bg-gradient-to-r from-indigo-accent to-teal-accent px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-white">
              Codegeist 2026
            </span>
            Apps for Specialized Industries
            <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
          </a>

          <h1 className="mt-6 max-w-4xl text-[2.4rem] leading-[1.06] font-semibold tracking-[-0.035em] text-balance sm:text-6xl lg:text-[4rem]">
            Assign the first-pass score to an AI teammate.{" "}
            <span className="text-gradient">Clinicians review, not re-score.</span>
          </h1>

          <p className="mt-6 max-w-2xl text-base leading-relaxed text-pretty text-muted-foreground sm:text-lg">
            Constellate is a Forge app for pediatric evaluation teams. Assign a complex-figure work item in Jira to the
            Constellate Scoring Agent, a Rovo agent, and it posts an explained{" "}
            <b className="font-semibold text-foreground">draft score for clinician review</b>: per-element scores,
            confidence and an annotated drawing. The clinician always has the final say.
          </p>

          <div className="mt-8 flex w-full flex-col items-stretch justify-center gap-3 sm:w-auto sm:flex-row sm:items-center">
            <Button asChild size="lg">
              <a href={INSTALL_URL} target="_blank" rel="noreferrer">
                Install on your Atlassian site
                <ArrowRight aria-hidden="true" />
              </a>
            </Button>
            <Button asChild size="lg" variant="outline">
              <a href={JUDGE_GUIDE_URL} target="_blank" rel="noreferrer">
                <BookOpen aria-hidden="true" />
                Read the judge guide
              </a>
            </Button>
            {VIDEO_URL && (
              <Button asChild size="lg" variant="ghost">
                <a href={VIDEO_URL} target="_blank" rel="noreferrer">
                  <Play aria-hidden="true" />
                  Watch the demo
                </a>
              </Button>
            )}
          </div>
          <p className="mt-4 text-xs text-muted-foreground">
            Jira · Jira Service Management · Confluence · Rovo — synthetic demo data only
          </p>
        </div>

        <div className="mt-14 sm:mt-16">
          <ProductPreview />
        </div>
      </div>
    </section>
  )
}

/* ───────────────────────────── How it works ───────────────────────────── */

const STEPS: { icon: LucideIcon; title: string; body: string }[] = [
  {
    icon: Inbox,
    title: "Referral arrives in JSM",
    body: "An “Evaluation referral” comes in through the Constellate Referrals service space.",
  },
  {
    icon: Layers,
    title: "Case and child items",
    body: "A Forge trigger creates the case in Jira with child items for the parent form, teacher form, complex-figure scoring and report.",
  },
  {
    icon: Bot,
    title: "Assign the Scoring Agent",
    body: "The clinician assigns “Score: Complex Figure” to the Constellate Scoring Agent, an assignable Rovo agent.",
  },
  {
    icon: ScanSearch,
    title: "Explained draft",
    body: "Our own CV engine scores all 18 elements and posts the draft, confidence and an annotated drawing, then moves the item to Needs Clinician Review.",
  },
  {
    icon: ClipboardCheck,
    title: "Clinician review",
    body: "Accept, Adjust or Reject each element in the Constellate Review panel. Nothing is pre-accepted. The item moves to Scored.",
  },
  {
    icon: ChartColumn,
    title: "Agreement dashboard",
    body: "Stored review records show where the agent is reliable and where clinicians keep correcting it.",
  },
  {
    icon: MessagesSquare,
    title: "Intake Coordinator + brief",
    body: "In Rovo Chat, ask what a case is missing; the agent can generate a pre-assessment brief as a Confluence page linked to the case.",
  },
]

export function HowItWorks() {
  return (
    <section id="how" className="scroll-mt-16 border-t bg-white">
      <div className="mx-auto max-w-6xl px-5 py-20">
        <SectionHead
          eyebrow="How it works"
          title="One child's case, from referral to reviewed score"
          sub="Follow synthetic child SYN-0003 through the app. Every handoff happens on the work item your team already uses."
        />
        <ol className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((s, i) => (
            <li key={s.title} className="relative rounded-xl border bg-background p-5">
              <div className="flex items-center gap-3">
                <span className="flex size-9 items-center justify-center rounded-lg border bg-white text-indigo-accent shadow-xs">
                  <s.icon className="size-[18px]" aria-hidden="true" />
                </span>
                <span className="text-xs font-semibold text-muted-foreground tabular-nums">
                  {String(i + 1).padStart(2, "0")}
                </span>
              </div>
              <h3 className="mt-4 font-semibold tracking-tight">{s.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{s.body}</p>
            </li>
          ))}
          <li className="flex flex-col justify-between rounded-xl bg-gradient-to-br from-indigo-accent to-teal-accent p-5 text-white">
            <p className="text-sm leading-relaxed text-white/90">
              The clinician decides every element. The agent does the tedious first pass, shows its work and says how
              sure it is.
            </p>
            <a
              href={JUDGE_GUIDE_URL}
              target="_blank"
              rel="noreferrer"
              className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold"
            >
              Try the 5-minute guided test <ArrowRight className="size-4" aria-hidden="true" />
            </a>
          </li>
        </ol>
      </div>
    </section>
  )
}

/* ───────────────────────────── Why it matters ───────────────────────────── */

// Quoted exactly as written in docs/SUBMISSION.md (Inspiration).
const QUOTES = [
  {
    label: "Wait times",
    lead: "For autism evaluations alone, the wait",
    quote: "commonly exceeds a year",
    cite: "Braddock et al., 2024",
  },
  {
    label: "Scoring burden",
    lead: "A 2026 review of automated complex-figure scoring notes that",
    quote:
      "neuropsychological test administration and scoring are labor-intensive, and inter-rater reliability remains problematic",
    cite: "Andersen et al., 2026",
  },
  {
    label: "Training and time",
    lead: "A 2024 Emory study traced the limited use of traditional complex-figure scoring in clinical research to",
    quote: "the extensive training and time burden needed to ensure scoring accuracy",
    tail: "A simplified scoring method cut scoring time by an average of 57%",
    cite: "Loring et al., 2024",
  },
  {
    label: "Element-level reliability",
    lead: "Even trained raters agree well on total scores (reliability .85–.97), but on individual elements their reliability ranged",
    quote: "from poor (.14) to excellent (.96)",
    cite: "Tupler et al., 1995",
  },
]

const REFS = [
  {
    text: "Andersen SL, Lundervold AJ, Ronold EH. Automated versus human scoring of the Rey-Osterrieth Complex Figure Test: a rapid review. Front. Psychiatry 16:1746720 (published Jan 2026).",
    href: "https://doi.org/10.3389/fpsyt.2025.1746720",
  },
  {
    text: "Braddock B, et al. Improving Access to Autism Evaluation (title shortened). Mo Med 2024;121(3):225–230. PMID 38854594.",
    href: "https://pubmed.ncbi.nlm.nih.gov/38854594/",
  },
  {
    text: "Loring DW, et al. Simplifying Complex Figure scoring: Data from the Emory Healthy Brain Study and initial clinical validation. J Int Neuropsychol Soc 2024;30(10):992–997.",
    href: "https://doi.org/10.1017/S1355617724000584",
  },
  {
    text: "Tupler LA, Welsh KA, Asare-Aboagye Y, Dawson DV. Reliability of the Rey-Osterrieth Complex Figure in use with memory-impaired patients. J Clin Exp Neuropsychol 1995;17(4):566–579.",
    href: "https://doi.org/10.1080/01688639508405146",
  },
]

export function WhyItMatters() {
  return (
    <section id="why" className="scroll-mt-16 border-t">
      <div className="mx-auto max-w-6xl px-5 py-20">
        <SectionHead
          eyebrow="Why it matters"
          title="Families wait months to years. Scoring is part of the bottleneck."
          sub="Before building, our founder interviewed 49 neuropsychology and behavioral-health clinicians and practices. Much of a clinician's week goes to work that isn't with the child, and hand scoring is a big part of it. The research literature agrees."
        />
        <div className="mt-12 grid gap-4 md:grid-cols-2">
          {QUOTES.map((q) => (
            <figure key={q.cite} className="flex flex-col rounded-xl border bg-white p-6">
              <p className="text-xs font-semibold uppercase tracking-wider text-gradient w-fit">{q.label}</p>
              <blockquote className="mt-3 text-[15px] leading-relaxed text-foreground">
                {q.lead} <q className="font-semibold">{q.quote}</q>
                {q.tail ? `. ${q.tail}` : ""}
              </blockquote>
              <figcaption className="mt-3 text-xs font-medium text-muted-foreground">({q.cite})</figcaption>
            </figure>
          ))}
        </div>
        <p className="mt-6 max-w-3xl text-sm leading-relaxed text-muted-foreground">
          That element-level variability is exactly where an explained, per-element draft helps: the clinician sees
          every element, its confidence and where it was found, and decides.
        </p>
        <details className="mt-6 max-w-3xl text-sm text-muted-foreground">
          <summary className="cursor-pointer font-medium text-foreground">References</summary>
          <ul className="mt-3 flex flex-col gap-2 pl-4">
            {REFS.map((r) => (
              <li key={r.href} className="list-disc">
                {r.text}{" "}
                <a className="text-indigo-accent underline-offset-2 hover:underline" href={r.href} target="_blank" rel="noreferrer">
                  {r.href.replace("https://", "")}
                </a>
              </li>
            ))}
          </ul>
        </details>
      </div>
    </section>
  )
}

/* ───────────────────────────── Built on Atlassian ───────────────────────────── */

const PRODUCTS: { icon: LucideIcon; name: string; body: string; tags: string[] }[] = [
  {
    icon: Workflow,
    name: "Forge",
    body: "One Forge app (Node 24, UI Kit). The scoring service is a Forge Remote that verifies every Forge Invocation Token. No Forge LLM APIs: Rovo reasons, our own CV engine scores.",
    tags: ["trigger", "endpoint", "remotes", "Forge KVS"],
  },
  {
    icon: Layers,
    name: "Jira",
    body: "Cases and child work items, “Needs Clinician Review” and “Scored” statuses, issue properties, attachments and comments.",
    tags: ["jira:issuePanel", "jira:globalPage", "jira:adminPage"],
  },
  {
    icon: Inbox,
    name: "Jira Service Management",
    body: "The “Constellate Referrals” service space with an “Evaluation referral” request type that becomes a case automatically.",
    tags: ["request type", "avi:jira:created:issue"],
  },
  {
    icon: FileText,
    name: "Confluence",
    body: "“Generate pre-assessment brief” creates or refreshes a Confluence page and links it from the Jira case.",
    tags: ["REST v2", "remote link"],
  },
  {
    icon: Bot,
    name: "Rovo",
    body: "An assignable agent over A2A, a chat agent, seven reusable actions any Rovo agent can call, and a reusable skill.",
    tags: ["rovo:agentConnector", "rovo:agent", "action ×7", "rovo:skill"],
  },
]

export function BuiltOnAtlassian() {
  return (
    <section id="atlassian" className="scroll-mt-16 border-t bg-white">
      <div className="mx-auto max-w-6xl px-5 py-20">
        <SectionHead
          eyebrow="Built on Atlassian"
          title="Four Atlassian products around one child's case"
          sub="Constellate runs where evaluation teams already manage intake and case work, so the agent is just another teammate you can assign."
        />
        <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {PRODUCTS.map((p) => (
            <Card key={p.name} className="gap-3 shadow-none">
              <CardHeader>
                <div className="flex items-center gap-2.5">
                  <span className="flex size-8 items-center justify-center rounded-lg bg-muted text-foreground">
                    <p.icon className="size-4" aria-hidden="true" />
                  </span>
                  <CardTitle>{p.name}</CardTitle>
                </div>
              </CardHeader>
              <CardContent className="flex flex-1 flex-col justify-between gap-4">
                <CardDescription className="leading-relaxed">{p.body}</CardDescription>
                <div className="flex flex-wrap gap-1.5">
                  {p.tags.map((t) => (
                    <code key={t} className="rounded-md border bg-background px-1.5 py-0.5 font-mono text-[11px] text-foreground">
                      {t}
                    </code>
                  ))}
                </div>
              </CardContent>
            </Card>
          ))}
          <div className="flex flex-col justify-between gap-6 rounded-xl border border-dashed p-5">
            <p className="text-sm leading-relaxed text-muted-foreground">
              About 10 minutes to install and run <b className="font-medium text-foreground">Constellate Setup → Load synthetic demo data</b>, then a 5-minute guided test.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button asChild size="sm">
                <a href={INSTALL_URL} target="_blank" rel="noreferrer">
                  Install
                </a>
              </Button>
              <Button asChild size="sm" variant="outline">
                <a href={CODE_URL} target="_blank" rel="noreferrer">
                  Source code
                </a>
              </Button>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

/* ───────────────────────────── Footer ───────────────────────────── */

export function Footer() {
  return (
    <footer className="border-t">
      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-5 py-10 md:flex-row md:items-start md:justify-between">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Logo className="size-5" />
          Constellate for Jira
        </div>
        <p className="max-w-xl text-sm leading-relaxed text-muted-foreground">
          Codegeist 2026 entry. Our own Rey-Osterrieth-style figure (CCF-1) and 18-element rubric, written in our own
          words. No copyrighted test materials.
        </p>
        <div className="flex gap-4 text-sm text-muted-foreground">
          <a className="hover:text-foreground" href={JUDGE_GUIDE_URL} target="_blank" rel="noreferrer">
            Judge guide
          </a>
          <a className="hover:text-foreground" href={CODE_URL} target="_blank" rel="noreferrer">
            Code
          </a>
        </div>
      </div>
    </footer>
  )
}

/** Persistent disclaimer bar: sticks to the bottom of the viewport on every scroll position. */
export function DisclaimerBar() {
  return (
    <div role="note" className="sticky bottom-0 z-40 border-t bg-white/90 backdrop-blur-md">
      <p className="mx-auto max-w-6xl px-5 py-2 text-center text-[11px] leading-snug text-muted-foreground sm:text-xs">
        {DISCLAIMER}
      </p>
    </div>
  )
}

function SectionHead({ eyebrow, title, sub }: { eyebrow: string; title: string; sub: string }) {
  return (
    <div className="max-w-3xl">
      <p className="text-sm font-semibold text-indigo-accent">{eyebrow}</p>
      <h2 className="mt-2 text-3xl font-semibold tracking-[-0.025em] text-balance sm:text-4xl">{title}</h2>
      <p className="mt-4 text-base leading-relaxed text-pretty text-muted-foreground">{sub}</p>
    </div>
  )
}
