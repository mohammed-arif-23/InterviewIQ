"""Text-based virtual interview routes (no LiveKit / STT / TTS required).

Lets a candidate complete a full interview using the session's generated
``QuestionPlan`` directly by typing answers, then trigger the standard
scoring pipeline (``run_score``) when finished.

API-internal (not part of the shared TS↔Pydantic contract registry), mirroring
``api/session.py``.
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
from pathlib import Path
import tempfile

from fastapi import APIRouter, BackgroundTasks, File, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field

from ..core.deps import build_deps
from ..core.logging import get_logger
from ..post import run_score
from ..shared_models import AnswerRecord, PlannedQuestion, ScoreRequest

router = APIRouter()
log = get_logger(__name__)

_TERMINAL_STATUSES = {"complete", "error", "rejected"}
_MAX_ANSWER_LEN = 20_000
_MAX_TTS_LEN = 4_000
_MAX_STT_BYTES = 25 * 1024 * 1024
_WHISPER_MODEL = None


def _get_whisper_model():
    global _WHISPER_MODEL
    if _WHISPER_MODEL is None:
        from faster_whisper import WhisperModel

        # `small` handles accented English and real mic noise far better than `base.en`.
        _WHISPER_MODEL = WhisperModel("small", device="cpu", compute_type="int8")
    return _WHISPER_MODEL


def _transcribe_file(path: str) -> str:
    model = _get_whisper_model()
    segments, _info = model.transcribe(
        path,
        language="en",
        beam_size=5,
        vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 500, "threshold": 0.5},
        condition_on_previous_text=False,
        no_speech_threshold=0.6,
        compression_ratio_threshold=2.2,
    )
    kept = [
        seg.text.strip()
        for seg in segments
        if seg.text.strip() and getattr(seg, "no_speech_prob", 0.0) <= 0.6
    ]
    return " ".join(kept).strip()


@router.post("/api/stt")
async def transcribe_audio(audio: UploadFile = File(...)) -> dict:
    """Transcribe recorded interview audio locally via faster-whisper."""
    data = await audio.read()
    if not data:
        raise HTTPException(status_code=400, detail="Audio recording is empty")
    if len(data) > _MAX_STT_BYTES:
        raise HTTPException(status_code=413, detail="Audio recording is too large")

    suffix = Path(audio.filename or "recording.webm").suffix or ".webm"
    tmp_path: str | None = None
    try:
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
            tmp.write(data)
            tmp_path = tmp.name
        text = await asyncio.to_thread(_transcribe_file, tmp_path)
        return {"text": text}
    except Exception as exc:  # noqa: BLE001
        log.warning("stt: transcription failed (%s)", exc)
        raise HTTPException(
            status_code=503, detail=f"Audio transcription failed: {exc}"
        ) from exc
    finally:
        if tmp_path:
            try:
                Path(tmp_path).unlink(missing_ok=True)
            except OSError:
                pass

# Persona-matched neural voices (natural, gender-matched, zero distortion).
_PERSONA_VOICES: dict[str, str] = {
    "recruiter": "en-US-AvaNeural",   # Dana (female, calm recruiter)
    "anime": "en-US-EmmaNeural",      # Mika (female, bright mentor)
    "superhero": "en-US-AndrewNeural",  # Vanguard (male, bold coach)
    "professor": "en-US-BrianNeural",   # Dr. Chen (male, calm academic)
}


class TtsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str = Field(min_length=1)
    persona_id: str = "recruiter"


@router.post("/api/tts")
async def synthesize_tts(req: TtsRequest) -> Response:
    """Synthesize natural neural speech (MP3) matched to the interviewer persona."""
    text = req.text.strip()[:_MAX_TTS_LEN]
    if not text:
        raise HTTPException(status_code=400, detail="Text cannot be empty")
    voice = _PERSONA_VOICES.get(req.persona_id, _PERSONA_VOICES["recruiter"])
    try:
        import edge_tts

        comm = edge_tts.Communicate(text, voice)
        audio = bytearray()
        async for msg in comm.stream():
            if msg["type"] == "audio":
                audio.extend(msg["data"])
        if not audio:
            raise RuntimeError("Empty audio stream from TTS")
        return Response(content=bytes(audio), media_type="audio/mpeg")
    except Exception as exc:  # noqa: BLE001
        log.warning("tts: synthesis failed (%s)", exc)
        raise HTTPException(status_code=503, detail="TTS synthesis unavailable") from exc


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
    if view.status == "no_answers":
        await deps.repo.update_status(session_id, "ready")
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
