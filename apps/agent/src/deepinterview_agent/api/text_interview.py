"""Text-based virtual interview routes (no LiveKit / STT / TTS required).

Lets a candidate complete a full interview using the session's generated
``QuestionPlan`` directly by typing answers, then trigger the standard
scoring pipeline (``run_score``) when finished.

API-internal (not part of the shared TS↔Pydantic contract registry), mirroring
``api/session.py``.
"""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, BackgroundTasks, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from ..core.deps import build_deps
from ..core.logging import get_logger
from ..post import run_score
from ..shared_models import AnswerRecord, PlannedQuestion, ScoreRequest

router = APIRouter()
log = get_logger(__name__)

_TERMINAL_STATUSES = {"complete", "no_answers", "error", "rejected"}
_MAX_ANSWER_LEN = 20_000


class TextAnswerRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    question_id: str = Field(min_length=1)
    answer: str = Field(min_length=1)
    started_at: str | None = None


class TextAnswerResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reply: str
    saved_question_id: str
    next_question: PlannedQuestion | None = None
    done: bool


class TextFinishRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    transcript: list[dict] = Field(default_factory=list)


class TextFinishResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")
    ok: bool
    session_id: str
    status: str


def _localized(text_map: dict[str, str], primary: str = "en") -> str:
    return (
        text_map.get(primary)
        or text_map.get("en")
        or next(iter(text_map.values()), "")
    )


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


async def _interviewer_reply(
    *,
    question_text: str,
    answer_text: str,
    next_question_text: str | None,
    company: str,
    deps,
) -> str:
    """Generate a brief, natural interviewer transition after a typed answer."""
    system = (
        f"You are conducting a concise, realistic interview for {company or 'the role'}. "
        "Reply to the candidate's answer in 1–2 short sentences: acknowledge a concrete "
        "detail from their answer without praising excessively or revealing scores."
    )
    if next_question_text:
        user = (
            f"Question asked: {question_text}\n"
            f"Candidate answer: {answer_text}\n\n"
            f"Acknowledge briefly, then smoothly transition to the next question "
            f"(do NOT repeat the full next question verbatim — the UI displays it below)."
        )
    else:
        user = (
            f"Question asked: {question_text}\n"
            f"Candidate answer: {answer_text}\n\n"
            "Acknowledge briefly and thank the candidate for completing all questions."
        )
    try:
        reply = (await deps.llm.complete_text(system=system, user=user)).strip()
        if reply and reply != "This is a deterministic mock completion.":
            return reply
    except Exception as exc:  # noqa: BLE001 - graceful fallback keeps interview moving
        log.warning("text_interview: interviewer reply failed (%s)", exc)

    if next_question_text:
        return "Thanks for walking through that. Let's move on to the next question."
    return "Thanks for walking through all of those questions. You can finish now to generate your scorecard."


@router.post(
    "/api/interview/{session_id}/answer",
    response_model=TextAnswerResponse,
)
async def submit_text_answer(
    session_id: str,
    req: TextAnswerRequest,
) -> TextAnswerResponse:
    answer_text = req.answer.strip()
    if not answer_text:
        raise HTTPException(status_code=400, detail="Answer cannot be empty")
    if len(answer_text) > _MAX_ANSWER_LEN:
        raise HTTPException(status_code=413, detail="Answer is too long")

    deps = build_deps()
    view = await deps.repo.get_session_view(session_id)
    if view is None:
        raise HTTPException(status_code=404, detail="Unknown session_id")
    if view.status in _TERMINAL_STATUSES:
        raise HTTPException(status_code=409, detail=f"Session already {view.status}")
    if view.context is None or not view.context.plan.questions:
        raise HTTPException(status_code=409, detail="Session question plan is not ready yet")

    questions = view.context.plan.questions
    idx = next((i for i, q in enumerate(questions) if q.id == req.question_id), None)
    if idx is None:
        raise HTTPException(status_code=404, detail="Unknown question_id")

    current_q = questions[idx]
    now = _now_iso()
    record = AnswerRecord(
        question_id=current_q.id,
        transcript=answer_text,
        started_at=req.started_at or now,
        ended_at=now,
    )
    await deps.repo.append_answer(session_id, record)

    next_q = questions[idx + 1] if idx + 1 < len(questions) else None
    primary_lang = "en"
    company = view.context.company.name if view.context.company else ""
    reply = await _interviewer_reply(
        question_text=_localized(current_q.text, primary_lang),
        answer_text=answer_text,
        next_question_text=_localized(next_q.text, primary_lang) if next_q else None,
        company=company,
        deps=deps,
    )

    return TextAnswerResponse(
        reply=reply,
        saved_question_id=current_q.id,
        next_question=next_q,
        done=next_q is None,
    )


@router.post(
    "/api/interview/{session_id}/finish",
    response_model=TextFinishResponse,
)
async def finish_text_interview(
    session_id: str,
    background_tasks: BackgroundTasks,
    req: TextFinishRequest | None = None,
) -> TextFinishResponse:
    deps = build_deps()
    view = await deps.repo.get_session_view(session_id)
    if view is None:
        raise HTTPException(status_code=404, detail="Unknown session_id")
    if view.status == "complete":
        return TextFinishResponse(ok=True, session_id=session_id, status="complete")

    if req and req.transcript:
        await deps.repo.save_transcript(session_id, req.transcript)

    if view.context is None or not any(
        a.transcript and a.transcript.strip() for a in view.context.answers
    ):
        await deps.repo.update_status(session_id, "no_answers")
        return TextFinishResponse(ok=True, session_id=session_id, status="no_answers")

    background_tasks.add_task(run_score, ScoreRequest(session_id=session_id), deps)
    return TextFinishResponse(ok=True, session_id=session_id, status="ready")
