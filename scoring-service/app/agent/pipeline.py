"""The scoring pipeline (contracts §3 steps 1-8), shared by the A2A agent and the Rovo action.

Every failure ends with an explanatory Jira comment (never silent). Cancellation is
checked between steps; once canceled, no further writes are made.
"""
from __future__ import annotations

import asyncio
import base64
import inspect
import json
import logging
import secrets
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Callable

from app.agent import a2a, formatting
from app.agent.jira_client import JiraClient, JiraError
from app.agent.scorer import ScoreFn, ScorerUnavailable
from app.contracts import (
    ANNOTATED_PREFIX, LABEL_DRAFTED, LABEL_NEEDS_REVIEW, PROP_DRAFT_SCORE, STATUS_NEEDS_REVIEW,
)

log = logging.getLogger("constellate.agent.pipeline")

IMAGE_TYPES = {"image/png", "image/jpeg", "image/jpg"}
ISSUE_FIELDS = ("attachment", "summary", "labels", "parent", "status", "assignee")
PROPERTY_LIMIT = 32 * 1024


class Canceled(Exception):
    pass


@dataclass
class PipelineRequest:
    issue_ref: str                      # issue key (preferred) or id
    invocation_type: str
    assigned_at: str
    site_url: str | None = None
    # engine.score_image `model` argument for this installation ("default", None = rules, or a model dict)
    model: Any = "default"


@dataclass
class PipelineOutcome:
    state: str
    message: str
    issue_key: str | None = None
    run_id: str | None = None
    draft: dict | None = None
    warnings: list[str] = field(default_factory=list)


def new_run_id() -> str:
    ts = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    return f"run_{ts}_{secrets.token_hex(2)}"


def pick_drawing(attachments: list[dict]) -> dict | None:
    candidates = [
        a for a in attachments or []
        if (a.get("mimeType") or "").lower() in IMAGE_TYPES
        and not (a.get("filename") or "").startswith(ANNOTATED_PREFIX)
    ]
    if not candidates:
        return None
    return max(candidates, key=lambda a: (a.get("created") or "", int(a.get("id") or 0)))


def _call_scorer(scorer: ScoreFn, image: bytes, model: Any) -> dict:
    """Pass the installation's model to scorers that accept one (the real engine); others get bytes only."""
    try:
        params = inspect.signature(scorer).parameters
    except (TypeError, ValueError):
        params = {}
    if "model" in params:
        return scorer(image, model=model)
    return scorer(image)


def _strip_for_property(score: dict) -> dict:
    return {k: v for k, v in score.items() if k != "annotated_image"}


async def run_pipeline(
    req: PipelineRequest,
    jira: JiraClient,
    resolve_scorer: Callable[[], ScoreFn],
    is_canceled: Callable[[], bool] = lambda: False,
    on_progress: Callable[[str], None] = lambda _m: None,
) -> PipelineOutcome:
    run_id = new_run_id()
    issue_key = req.issue_ref
    issue_id: str | None = None

    def checkpoint():
        if is_canceled():
            raise Canceled()

    async def comment_problem(title: str, explanation: str, steps: list[str]):
        try:
            await jira.add_comment(issue_key, formatting.problem_comment(title, explanation, steps, run_id))
        except Exception as exc:  # last resort: report through the task message
            log.error("could not post problem comment on %s: %s", issue_key, exc)
            return False
        return True

    stage = "reading the work item"
    try:
        # 1. Find the drawing
        issue = await jira.get_issue(req.issue_ref, ISSUE_FIELDS)
        issue_key = issue.get("key") or req.issue_ref
        issue_id = str(issue.get("id") or "")
        checkpoint()
        drawing = pick_drawing((issue.get("fields") or {}).get("attachment") or [])
        if drawing is None:
            msg = (f"I couldn't find a drawing on {issue_key}. Attach the complex-figure drawing as a PNG or "
                   f"JPEG image, then assign the work item to me again (or reply here).")
            await comment_problem(
                "drawing needed",
                "No PNG or JPEG drawing is attached to this work item, so no draft score was produced.",
                ["Attach the scanned or photographed drawing (PNG or JPEG).",
                 "Then re-assign the work item to Constellate Scoring Agent, or @mention it in a comment."],
            )
            return PipelineOutcome(a2a.INPUT_REQUIRED, msg, issue_key, run_id)

        # 2. Download + score
        stage = "downloading the drawing"
        on_progress(f"Scoring {issue_key}: downloading {drawing.get('filename', 'the drawing')}…")
        image = await jira.download_attachment(str(drawing["id"]))
        checkpoint()
        stage = "scoring the drawing"
        on_progress(f"Scoring {issue_key}: scoring 18 rubric elements…")
        scorer = resolve_scorer()
        score = await asyncio.to_thread(_call_scorer, scorer, image, req.model)
        checkpoint()

        warnings: list[str] = []
        # 3. Upload annotated image (best effort: the draft is still useful without it)
        stage = "attaching the annotated drawing"
        annotated_name = f"{ANNOTATED_PREFIX}{run_id}.png"
        annotated_id = None
        try:
            png = base64.b64decode(score.get("annotated_image") or "")
            if png:
                att = await jira.upload_attachment(issue_key, annotated_name, png, "image/png")
                annotated_id = str(att.get("id")) if att.get("id") is not None else None
            else:
                warnings.append("The scoring engine returned no annotated image.")
        except (JiraError, ValueError) as exc:
            warnings.append(f"Annotated image could not be attached ({exc}).")
        checkpoint()

        # 4. Store the draft (issue property, no image bytes)
        stage = "saving the draft score"
        draft = {
            "schema": 1,
            "runId": run_id,
            "source": "agent",
            "invocationType": req.invocation_type,
            "assignedAt": req.assigned_at,
            "draftedAt": a2a.now_iso(),
            "sourceAttachmentId": str(drawing["id"]),
            "annotatedAttachmentId": annotated_id,
            "score": _strip_for_property(score),
            "warnings": warnings,
            "synthetic": True,
        }

        # 5. (No custom fields: the app ships no jira:customField module. The draft total and
        #    confidence live in the constellate.draftScore issue property above.)

        if len(json.dumps(draft)) > PROPERTY_LIMIT:
            for el in draft["score"].get("per_element", []):
                el.pop("note", None)
            warnings.append("Element notes were dropped to keep the draft under the 32 KB property limit.")
        await jira.set_issue_property(issue_key, PROP_DRAFT_SCORE, draft)
        checkpoint()

        # 7. Transition (done before the comment so the comment can say what happened)
        stage = "moving the work item to review"
        reached = None
        try:
            reached = await jira.transition_to(issue_key, STATUS_NEEDS_REVIEW)
        except JiraError as exc:
            warnings.append(f"Transition failed ({exc}).")
        labels = [LABEL_DRAFTED]
        transition_note = None
        if reached:
            transition_note = f"Moved to {reached}."
        else:
            labels.append(LABEL_NEEDS_REVIEW)
            transition_note = (f"No transition to a review status was available, so the label "
                               f"{LABEL_NEEDS_REVIEW} was added instead.")

        # 6. Comment
        stage = "posting the draft comment"
        annotated_url = (f"{req.site_url.rstrip('/')}/rest/api/3/attachment/content/{annotated_id}"
                         if annotated_id and req.site_url else None)
        await jira.add_comment(issue_key, formatting.draft_comment(
            score, run_id, annotated_name if annotated_id else None, annotated_url, transition_note, warnings))

        # 8. Labels
        stage = "adding labels"
        try:
            await jira.add_labels(issue_key, labels)
        except JiraError as exc:
            warnings.append(f"Labels could not be added ({exc}).")

        return PipelineOutcome(
            a2a.COMPLETED,
            formatting.markdown_summary(issue_key, score, run_id, reached, warnings),
            issue_key, run_id, draft, warnings,
        )

    except Canceled:
        return PipelineOutcome(a2a.CANCELED, "Scoring was canceled. No further changes will be made to the work item.",
                               issue_key, run_id)
    except ScorerUnavailable as exc:
        explanation = f"{exc} No draft score was produced."
        posted = await comment_problem("scoring failed", explanation,
                                       ["Ask the Constellate administrator to check the scoring service.",
                                        "Then re-assign the work item to the agent."])
        return PipelineOutcome(a2a.FAILED, _fail_msg(issue_key, explanation, posted), issue_key, run_id)
    except JiraError as exc:
        if exc.is_auth:
            explanation = (f"Jira refused access while {stage} (HTTP {exc.status}). The app may need its "
                           f"permissions upgraded, or you may not have access to this work item.")
        else:
            explanation = f"Jira returned HTTP {exc.status} while {stage}."
        posted = await comment_problem("could not finish", explanation,
                                       ["Check that the Constellate app is installed with its latest permissions.",
                                        "Then re-assign the work item to the agent."])
        return PipelineOutcome(a2a.FAILED, _fail_msg(issue_key, explanation, posted), issue_key, run_id)
    except Exception as exc:  # scorer errors, bad images, network trouble
        code = str(exc).split(":", 1)[0] if str(exc).startswith("BAD_IMAGE") else type(exc).__name__
        explanation = (f"Something went wrong while {stage} ({code}). No draft score was saved."
                       if stage != "scoring the drawing" else
                       f"The drawing could not be scored ({code}: {str(exc)[:200]}). No draft score was saved.")
        log.exception("pipeline failed for %s at %s", issue_key, stage)
        posted = await comment_problem("could not score the drawing", explanation,
                                       ["Check that the attachment is a clear PNG or JPEG of the drawing.",
                                        "Re-assign the work item to the agent to try again, or score it manually."])
        return PipelineOutcome(a2a.FAILED, _fail_msg(issue_key, explanation, posted), issue_key, run_id)


def _fail_msg(issue_key: str, explanation: str, posted: bool) -> str:
    tail = (" I posted a comment on the work item explaining this." if posted
            else " I could not post a comment on the work item either.")
    return f"**Scoring {issue_key} failed.** {explanation}{tail}"
