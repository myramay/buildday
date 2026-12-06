"""ADF comment (contracts §6) and markdown summary builders for the scoring agent."""
from __future__ import annotations

from typing import Any

from app.contracts import RUBRIC_VERSION, SYNTHETIC_BANNER

LOW_CONFIDENCE = 0.6
REVIEW_FOOTER = "Open the Constellate Review panel on this work item to accept, adjust or reject each element."


# --- ADF primitives -------------------------------------------------------------
def _text(t: str, marks: list | None = None) -> dict:
    node: dict[str, Any] = {"type": "text", "text": t}
    if marks:
        node["marks"] = marks
    return node


def _para(*nodes: dict) -> dict:
    return {"type": "paragraph", "content": list(nodes)} if nodes else {"type": "paragraph"}


def _banner() -> dict:
    return {"type": "panel", "attrs": {"panelType": "note"}, "content": [_para(_text(SYNTHETIC_BANNER))]}


def _heading(t: str, level: int = 3) -> dict:
    return {"type": "heading", "attrs": {"level": level}, "content": [_text(t)]}


def _cell(t: str, header: bool = False) -> dict:
    return {"type": "tableHeader" if header else "tableCell", "attrs": {},
            "content": [_para(_text(t)) if t else _para()]}


def _bullets(items: list[str]) -> dict:
    return {"type": "bulletList",
            "content": [{"type": "listItem", "content": [_para(_text(i))]} for i in items]}


def _doc(content: list[dict]) -> dict:
    return {"type": "doc", "version": 1, "content": content}


def fmt_num(v: Any) -> str:
    if isinstance(v, (int, float)):
        return str(int(v)) if float(v).is_integer() else f"{v:g}"
    return str(v)


def pct(v: Any) -> str:
    try:
        return f"{round(float(v) * 100)}%"
    except (TypeError, ValueError):
        return "n/a"


def headline(score: dict) -> str:
    return (f"Constellate Scoring Agent — draft score {fmt_num(score.get('total_score'))} / "
            f"{fmt_num(score.get('max_total', 36))} (overall confidence {pct(score.get('overall_confidence'))})")


def flag_lines(score: dict) -> list[str]:
    out = []
    for f in score.get("flags") or []:
        line = f"{f.get('code', 'FLAG')} ({f.get('severity', 'info')}): {f.get('message', '')}".strip()
        if f.get("element_ids"):
            line += f" [{', '.join(f['element_ids'])}]"
        out.append(line)
    return out


# --- comments ------------------------------------------------------------------
def draft_comment(score: dict, run_id: str, annotated_filename: str | None, annotated_url: str | None,
                  transition_note: str | None = None, warnings: list[str] | None = None) -> dict:
    rows = [{"type": "tableRow", "content": [_cell(h, True) for h in ("Element", "Score", "Max", "Confidence", "Note")]}]
    for el in score.get("per_element") or []:
        conf = el.get("confidence", 0) or 0
        name = f"{el.get('element_id', '')} {el.get('name', '')}".strip()
        if conf < LOW_CONFIDENCE:
            name = "⚠️ " + name
        rows.append({"type": "tableRow", "content": [
            _cell(name), _cell(fmt_num(el.get("score"))), _cell(fmt_num(el.get("max", 2))),
            _cell(pct(conf)), _cell(el.get("note") or ""),
        ]})
    content = [
        _banner(),
        _heading(headline(score)),
        {"type": "table", "attrs": {"isNumberColumnEnabled": False, "layout": "default"}, "content": rows},
    ]
    flags = flag_lines(score)
    content.append(_para(_text("Flags", [{"type": "strong"}])))
    content.append(_bullets(flags) if flags else _para(_text("No quality flags raised.")))
    if annotated_filename:
        if annotated_url:
            content.append(_para(_text("Annotated drawing: "),
                                 _text(annotated_filename, [{"type": "link", "attrs": {"href": annotated_url}}])))
        else:
            content.append(_para(_text(f"Annotated drawing: see the attachment {annotated_filename} on this work item.")))
    else:
        content.append(_para(_text("The annotated drawing could not be attached; scores are still available in the review panel.")))
    if transition_note:
        content.append(_para(_text(transition_note)))
    if warnings:
        content.append(_para(_text("Notes for the team", [{"type": "strong"}])))
        content.append(_bullets(warnings))
    content.append(_para(_text(REVIEW_FOOTER)))
    content.append(_para(_text(f"rubric {score.get('rubric_version', RUBRIC_VERSION)} · run {run_id}",
                               [{"type": "em"}])))
    return _doc(content)


def problem_comment(title: str, explanation: str, next_steps: list[str], run_id: str | None = None) -> dict:
    content = [_banner(), _heading(f"Constellate Scoring Agent — {title}"), _para(_text(explanation))]
    if next_steps:
        content.append(_bullets(next_steps))
    content.append(_para(_text(f"rubric {RUBRIC_VERSION}" + (f" · run {run_id}" if run_id else ""),
                               [{"type": "em"}])))
    return _doc(content)


# --- markdown (A2A task message, private to the invoking user) ------------------
def markdown_summary(issue_key: str, score: dict, run_id: str, reached_status: str | None,
                     warnings: list[str]) -> str:
    lines = [
        f"> {SYNTHETIC_BANNER}",
        "",
        f"**{headline(score)}** on {issue_key}",
        "",
        "| Element | Score | Max | Confidence |",
        "|---|---|---|---|",
    ]
    for el in score.get("per_element") or []:
        conf = el.get("confidence", 0) or 0
        warn = "⚠️ " if conf < LOW_CONFIDENCE else ""
        lines.append(f"| {warn}{el.get('element_id', '')} {el.get('name', '')} | {fmt_num(el.get('score'))} | "
                     f"{fmt_num(el.get('max', 2))} | {pct(conf)} |")
    lines.append(f"| **Total** | **{fmt_num(score.get('total_score'))}** | **{fmt_num(score.get('max_total', 36))}** | "
                 f"{pct(score.get('overall_confidence'))} |")
    flags = flag_lines(score)
    if flags:
        lines += ["", "**Flags**", *[f"- {f}" for f in flags]]
    lines += ["",
              f"Posted the draft as a comment with the annotated drawing"
              + (f" and moved the work item to **{reached_status}**." if reached_status
                 else "; no review transition was available, so I added the label `constellate-needs-review`."),
              REVIEW_FOOTER]
    if warnings:
        lines += ["", "<details><summary>Notes</summary>", "", *[f"- {w}" for w in warnings], "", "</details>"]
    lines += ["", f"_rubric {score.get('rubric_version', RUBRIC_VERSION)} · run {run_id}_"]
    return "\n".join(lines)


HELP_TEXT = (
    "🧪 **Synthetic data** — this demo uses synthetic cases only (pseudonymous refs such as SYN-0003).\n\n"
    "**Constellate Scoring Agent** drafts scores for complex-figure drawings, for clinician review.\n\n"
    "How to use me:\n"
    "1. Open a **Score: Complex Figure** work item and attach the drawing (PNG or JPEG).\n"
    "2. **Assign** the work item to *Constellate Scoring Agent* (or @mention me in a comment).\n"
    "3. I score each of the 18 rubric elements, attach an annotated image, post a draft score comment, "
    "and move the item to **Needs Clinician Review**.\n"
    "4. A clinician accepts, adjusts or rejects each element in the **Constellate Review** panel. "
    "The clinician always has the final say.\n\n"
    f"_{SYNTHETIC_BANNER}_"
)
