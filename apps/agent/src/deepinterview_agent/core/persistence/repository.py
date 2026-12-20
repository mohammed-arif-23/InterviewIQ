"""Session persistence.

The :class:`SessionRepository` protocol is the storage contract used by the prep
and post pipelines. :class:`MemoryRepository` is the default (a process-wide
singleton so a session written during ``POST /api/prep`` is visible to later
reads in the same process). :class:`SupabaseRepository` persists to the
``public.sessions`` table (see ``supabase/migrations/0001_init.sql``) and
lazy-imports the ``supabase`` SDK.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
import json
from pathlib import Path
from typing import TYPE_CHECKING, Any, Protocol, runtime_checkable
from uuid import uuid4

from ...api.views import SessionView
from ...shared_models import AnswerRecord, InterviewContext, PrepRequest, ScoreCard
from ..logging import get_logger

if TYPE_CHECKING:
    from ..config import Settings

log = get_logger(__name__)


def _new_session_id() -> str:
    return f"sess_{uuid4().hex}"


@runtime_checkable
class SessionRepository(Protocol):
    """Storage contract for interview sessions."""

    async def create_session(self, req: PrepRequest) -> str: ...

    async def save_context(self, session_id: str, ctx: InterviewContext) -> None: ...

    async def load_context(self, session_id: str) -> InterviewContext | None: ...

    async def update_status(self, session_id: str, status: str) -> None: ...

    async def append_answer(self, session_id: str, a: AnswerRecord) -> None: ...

    async def save_scorecard(self, session_id: str, sc: ScoreCard) -> None: ...

    async def save_transcript(self, session_id: str, turns: list[dict]) -> None: ...

    async def save_coach_transcript(self, session_id: str, turns: list[dict]) -> None: ...

    async def mark_progress(self, session_id: str, step: str) -> None: ...

    async def add_warnings(self, session_id: str, warnings: list[str]) -> None: ...

    async def get_session_view(self, session_id: str) -> SessionView | None: ...

    async def list_sessions(self, limit: int = 50) -> list[dict[str, Any]]: ...


@dataclass
class _SessionRow:
    id: str
    status: str = "prep"
    created_at: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    # Owning user (Supabase auth uid); None for the offline/dev path. Stamped so
    # the web report's RLS read (auth.uid() = user_id) can see the row.
    user_id: str | None = None
    company: str | None = None
    cv_url: str | None = None
    jd_text: str | None = None
    language_mode: dict[str, Any] = field(default_factory=lambda: {"primary": "en", "mixed": False})
    context: dict[str, Any] | None = None
    scorecard: dict[str, Any] | None = None
    transcript: list[dict] | None = None
    # Spoken study-coach conversation — SEPARATE from the interview transcript
    # so a post-interview coach session can never overwrite the interview record.
    coach_transcript: list[dict] | None = None
    answers: list[dict] = field(default_factory=list)
    progress: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)


def _summarize_row(row: _SessionRow) -> dict[str, Any]:
    ctx = row.context or {}
    company_obj = ctx.get("company") or {}
    job_obj = ctx.get("job") or {}
    cand_obj = ctx.get("candidate") or {}
    plan_obj = ctx.get("plan") or {}
    questions = plan_obj.get("questions") or []
    answers = ctx.get("answers") or row.answers or []
    scorecard = row.scorecard or {}
    return {
        "session_id": row.id,
        "status": row.status,
        "created_at": row.created_at,
        "company": row.company or company_obj.get("name") or "",
        "role": job_obj.get("role") or "",
        "candidate_name": cand_obj.get("name") or "",
        "question_count": len(questions),
        "answered_count": len(answers),
        "overall_score": scorecard.get("overall"),
    }


class MemoryRepository:
    """In-memory repository with optional JSON file persistence for local dev."""

    def __init__(self, persist_path: Path | None = None) -> None:
        self._rows: dict[str, _SessionRow] = {}
        self._persist_path = persist_path
        if self._persist_path is not None:
            self._load_from_disk()

    def _load_from_disk(self) -> None:
        if not self._persist_path or not self._persist_path.exists():
            return
        try:
            raw = json.loads(self._persist_path.read_text(encoding="utf-8"))
            if not isinstance(raw, list):
                return
            for item in raw:
                if not isinstance(item, dict) or not item.get("id"):
                    continue
                row = _SessionRow(
                    id=item["id"],
                    status=item.get("status", "prep"),
                    created_at=item.get("created_at") or datetime.now(timezone.utc).isoformat(),
                    user_id=item.get("user_id"),
                    company=item.get("company"),
                    cv_url=item.get("cv_url"),
                    jd_text=item.get("jd_text"),
                    language_mode=item.get("language_mode") or {"primary": "en", "mixed": False},
                    context=item.get("context"),
                    scorecard=item.get("scorecard"),
                    transcript=item.get("transcript"),
                    coach_transcript=item.get("coach_transcript"),
                    answers=item.get("answers") or [],
                    progress=item.get("progress") or [],
                    warnings=item.get("warnings") or [],
                )
                self._rows[row.id] = row
        except Exception as exc:  # noqa: BLE001 - best-effort local cache load
            log.warning("Could not load sessions cache (%s)", exc)

    def _save_to_disk(self) -> None:
        if not self._persist_path:
            return
        try:
            self._persist_path.parent.mkdir(parents=True, exist_ok=True)
            data = [
                {
                    "id": r.id,
                    "status": r.status,
                    "created_at": r.created_at,
                    "user_id": r.user_id,
                    "company": r.company,
                    "cv_url": r.cv_url,
                    "jd_text": r.jd_text,
                    "language_mode": r.language_mode,
                    "context": r.context,
                    "scorecard": r.scorecard,
                    "transcript": r.transcript,
                    "coach_transcript": r.coach_transcript,
                    "answers": r.answers,
                    "progress": r.progress,
                    "warnings": r.warnings,
                }
                for r in self._rows.values()
            ]
            tmp = self._persist_path.with_suffix(".tmp")
            tmp.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
            tmp.replace(self._persist_path)
        except Exception as exc:  # noqa: BLE001 - best-effort local cache write
            log.warning("Could not persist sessions cache (%s)", exc)

    async def create_session(self, req: PrepRequest) -> str:
        session_id = _new_session_id()
        self._rows[session_id] = _SessionRow(
            id=session_id,
            status="prep",
            user_id=req.user_id,
            company=req.company,
            cv_url=req.cv_url,
            jd_text=req.jd_text,
            language_mode=req.language_mode.model_dump(),
        )
        self._save_to_disk()
        return session_id

    async def save_context(self, session_id: str, ctx: InterviewContext) -> None:
        row = self._require(session_id)
        row.context = ctx.model_dump()
        self._save_to_disk()

    async def load_context(self, session_id: str) -> InterviewContext | None:
        row = self._rows.get(session_id)
        if row is None or row.context is None:
            return None
        return InterviewContext.model_validate(row.context)

    async def update_status(self, session_id: str, status: str) -> None:
        self._require(session_id).status = status
        self._save_to_disk()

    async def append_answer(self, session_id: str, a: AnswerRecord) -> None:
        row = self._require(session_id)
        row.answers.append(a.model_dump())
        # Persist into the canonical context too, so load_context() sees the
        # appended answer (mirrors SupabaseRepository).
        if row.context is not None:
            ctx = InterviewContext.model_validate(row.context)
            ctx.answers.append(a)
            row.context = ctx.model_dump()
        self._save_to_disk()

    async def save_scorecard(self, session_id: str, sc: ScoreCard) -> None:
        self._require(session_id).scorecard = sc.model_dump()
        self._save_to_disk()

    async def save_transcript(self, session_id: str, turns: list[dict]) -> None:
        self._require(session_id).transcript = list(turns)
        self._save_to_disk()

    async def save_coach_transcript(self, session_id: str, turns: list[dict]) -> None:
        self._require(session_id).coach_transcript = list(turns)
        self._save_to_disk()

    async def mark_progress(self, session_id: str, step: str) -> None:
        row = self._require(session_id)
        if step not in row.progress:
            row.progress.append(step)
            self._save_to_disk()

    async def add_warnings(self, session_id: str, warnings: list[str]) -> None:
        row = self._require(session_id)
        changed = False
        for w in warnings:
            if w not in row.warnings:
                row.warnings.append(w)
                changed = True
        if changed:
            self._save_to_disk()

    async def list_sessions(self, limit: int = 50) -> list[dict[str, Any]]:
        rows = sorted(
            self._rows.values(),
            key=lambda r: r.created_at,
            reverse=True,
        )[:limit]
        return [_summarize_row(r) for r in rows]

    async def get_session_view(self, session_id: str) -> SessionView | None:
        row = self._rows.get(session_id)
        if row is None:
            return None
        context = (
            InterviewContext.model_validate(row.context) if row.context else None
        )
        scorecard = (
            ScoreCard.model_validate(row.scorecard) if row.scorecard else None
        )
        return SessionView(
            session_id=row.id,
            status=row.status,
            progress=list(row.progress),
            prep_warnings=list(row.warnings),
            context=context,
            scorecard=scorecard,
        )

    # --- test / inspection helpers (not part of the protocol) ----------------
    def get_status(self, session_id: str) -> str | None:
        row = self._rows.get(session_id)
        return row.status if row else None

    def _require(self, session_id: str) -> _SessionRow:
        row = self._rows.get(session_id)
        if row is None:
            raise KeyError(f"Unknown session_id: {session_id}")
        return row


class SupabaseRepository:
    """Persist sessions to Supabase ``public.sessions`` (lazy ``supabase`` SDK)."""

    def __init__(self, url: str, service_role_key: str) -> None:
        self._url = url
        self._key = service_role_key
        self._client: Any | None = None

    def _table(self) -> Any:
        if self._client is None:
            try:
                from supabase import create_client
            except ImportError as exc:  # pragma: no cover - depends on optional SDK
                raise RuntimeError(
                    "supabase is not installed; install the 'supabase' extra."
                ) from exc
            self._client = create_client(self._url, self._key)
        return self._client.table("sessions")

    async def _exec(self, build: Any) -> Any:
        import asyncio

        return await asyncio.to_thread(build)

    async def create_session(self, req: PrepRequest) -> str:
        session_id = _new_session_id()
        payload = {
            "id": session_id,
            "status": "prep",
            # Stamp the owner so the web report's RLS read (auth.uid() = user_id)
            # can see this row. None on the offline/dev path (column is nullable).
            "user_id": req.user_id,
            "company": req.company,
            "cv_url": req.cv_url,
            "jd_text": req.jd_text,
            "language_mode": req.language_mode.model_dump(),
            "progress": [],
            "prep_warnings": [],
        }
        await self._exec(lambda: self._table().insert(payload).execute())
        return session_id

    async def save_context(self, session_id: str, ctx: InterviewContext) -> None:
        await self._update(session_id, {"context": ctx.model_dump()})

    async def load_context(self, session_id: str) -> InterviewContext | None:
        def _build() -> Any:
            return self._table().select("context").eq("id", session_id).limit(1).execute()

        resp = await self._exec(_build)
        rows = getattr(resp, "data", None) or []
        if not rows or not rows[0].get("context"):
            return None
        return InterviewContext.model_validate(rows[0]["context"])

    async def update_status(self, session_id: str, status: str) -> None:
        await self._update(session_id, {"status": status})

    async def append_answer(self, session_id: str, a: AnswerRecord) -> None:
        def _build() -> Any:
            return self._table().select("context").eq("id", session_id).limit(1).execute()

        resp = await self._exec(_build)
        rows = getattr(resp, "data", None) or []
        if not rows or not rows[0].get("context"):
            return
        ctx = InterviewContext.model_validate(rows[0]["context"])
        ctx.answers.append(a)
        await self._update(session_id, {"context": ctx.model_dump()})

    async def save_scorecard(self, session_id: str, sc: ScoreCard) -> None:
        await self._update(session_id, {"scorecard": sc.model_dump()})

    async def save_transcript(self, session_id: str, turns: list[dict]) -> None:
        await self._update(session_id, {"transcript": list(turns)})

    async def save_coach_transcript(self, session_id: str, turns: list[dict]) -> None:
        # Requires the coach_transcript column (migration 0004); callers treat
        # this as best-effort, so a missing column logs rather than crashes.
        await self._update(session_id, {"coach_transcript": list(turns)})

    async def mark_progress(self, session_id: str, step: str) -> None:
        def _build() -> Any:
            return self._table().select("progress").eq("id", session_id).limit(1).execute()

        resp = await self._exec(_build)
        rows = getattr(resp, "data", None) or []
        progress = list(rows[0].get("progress") or []) if rows else []
        if step not in progress:
            progress.append(step)
            await self._update(session_id, {"progress": progress})

    async def add_warnings(self, session_id: str, warnings: list[str]) -> None:
        def _build() -> Any:
            return self._table().select("prep_warnings").eq("id", session_id).limit(1).execute()

        resp = await self._exec(_build)
        rows = getattr(resp, "data", None) or []
        existing = list(rows[0].get("prep_warnings") or []) if rows else []
        changed = False
        for w in warnings:
            if w not in existing:
                existing.append(w)
                changed = True
        if changed:
            await self._update(session_id, {"prep_warnings": existing})

    async def get_session_view(self, session_id: str) -> SessionView | None:
        def _build() -> Any:
            return (
                self._table()
                .select("id,status,progress,prep_warnings,context,scorecard")
                .eq("id", session_id)
                .limit(1)
                .execute()
            )

        resp = await self._exec(_build)
        rows = getattr(resp, "data", None) or []
        if not rows:
            return None
        row = rows[0]
        ctx_data = row.get("context")
        context = InterviewContext.model_validate(ctx_data) if ctx_data else None
        sc_data = row.get("scorecard")
        scorecard = ScoreCard.model_validate(sc_data) if sc_data else None
        return SessionView(
            session_id=row["id"],
            status=row.get("status", "prep"),
            progress=list(row.get("progress") or []),
            prep_warnings=list(row.get("prep_warnings") or []),
            context=context,
            scorecard=scorecard,
        )

    async def list_sessions(self, limit: int = 50) -> list[dict[str, Any]]:
        def _build() -> Any:
            return (
                self._table()
                .select("id,status,created_at,company,context,scorecard")
                .order("created_at", desc=True)
                .limit(limit)
                .execute()
            )

        resp = await self._exec(_build)
        rows = getattr(resp, "data", None) or []
        out: list[dict[str, Any]] = []
        for row in rows:
            ctx = row.get("context") or {}
            company_obj = ctx.get("company") or {}
            job_obj = ctx.get("job") or {}
            cand_obj = ctx.get("candidate") or {}
            plan_obj = ctx.get("plan") or {}
            scorecard = row.get("scorecard") or {}
            out.append(
                {
                    "session_id": row["id"],
                    "status": row.get("status", "prep"),
                    "created_at": row.get("created_at") or "",
                    "company": row.get("company") or company_obj.get("name") or "",
                    "role": job_obj.get("role") or "",
                    "candidate_name": cand_obj.get("name") or "",
                    "question_count": len(plan_obj.get("questions") or []),
                    "answered_count": len(ctx.get("answers") or []),
                    "overall_score": scorecard.get("overall"),
                }
            )
        return out

    async def _update(self, session_id: str, values: dict[str, Any]) -> None:
        await self._exec(lambda: self._table().update(values).eq("id", session_id).execute())


# Module-wide singleton so local sessions survive across restarts & build_deps() calls.
_MEMORY_REPO = MemoryRepository(persist_path=Path(".deepinterview/sessions.json"))


def get_repository(settings: Settings) -> SessionRepository:
    """Return a repository: Supabase if fully configured, else the memory singleton."""
    if settings.supabase_url and settings.supabase_service_role_key:
        return SupabaseRepository(settings.supabase_url, settings.supabase_service_role_key)
    if settings.supabase_url or settings.supabase_service_role_key:
        # Half-configured Supabase is almost always a deployment mistake; say so
        # loudly instead of silently dropping every session into process memory.
        log.error(
            "Supabase is PARTIALLY configured (need BOTH SUPABASE_URL and "
            "SUPABASE_SERVICE_ROLE_KEY); falling back to the in-memory store — "
            "sessions will NOT survive a restart."
        )
    return _MEMORY_REPO
