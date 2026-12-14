"""FastAPI application for Cadence — Local-First Timetable, Focus OS & Wake-on-Demand Gemma Engine."""

from __future__ import annotations

import mimetypes
import re
import sqlite3
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Literal

from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, Response
from pydantic import BaseModel, Field, field_validator

from . import db, gemma
from .seed import CATEGORY_BY_SLUG, DAYS, SLOTS, VALID_CATEGORY_SLUGS

BASE_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIR = BASE_DIR / "frontend"

_ICS_BYDAY = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"]


@asynccontextmanager
async def lifespan(_app: FastAPI):
    db.init_db()
    yield


app = FastAPI(
    title="Cadence API",
    version="1.0.0",
    description="Local-first personal timetable, focus tracker, task manager, and wake-on-demand Gemma productivity OS.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------------------------------------------------------------------------
# Pydantic Schemas
# ---------------------------------------------------------------------------

class BlockPatchRequest(BaseModel):
    label: str | None = Field(default=None, min_length=1, max_length=80)
    category_slug: str | None = None
    notes: str | None = Field(default=None, max_length=1000)
    is_flexible: bool | None = None
    is_kitchen_override: bool | None = None

    @field_validator("category_slug")
    @classmethod
    def check_category(cls, v: str | None) -> str | None:
        if v is not None and v not in VALID_CATEGORY_SLUGS:
            raise ValueError(f"Unknown category_slug '{v}'")
        return v


class BlockSwapRequest(BaseModel):
    block_a_id: int
    block_b_id: int


class BulkChangeItem(BaseModel):
    day_of_week: int = Field(ge=0, le=6)
    slot_index: int = Field(ge=0, le=11)
    label: str = Field(min_length=1, max_length=80)
    category_slug: str
    notes: str | None = Field(default=None, max_length=1000)
    is_kitchen_override: bool | None = None

    @field_validator("category_slug")
    @classmethod
    def check_category(cls, v: str) -> str:
        if v not in VALID_CATEGORY_SLUGS:
            raise ValueError(f"Unknown category_slug '{v}'")
        return v


class BulkApplyRequest(BaseModel):
    changes: list[BulkChangeItem] = Field(min_length=1)
    reason: str = Field(default="Bulk timetable update", max_length=200)


class PresetCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    description: str = Field(default="", max_length=400)


class SubtaskItem(BaseModel):
    text: str = Field(min_length=1, max_length=200)
    done: bool = False


class TaskCreateRequest(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=2000)
    category_slug: str = "study"
    status: Literal["todo", "in_progress", "done"] = "todo"
    priority: Literal["low", "medium", "high", "urgent"] = "medium"
    estimate_minutes: int = Field(default=60, ge=5, le=600)
    due_date: str | None = None
    scheduled_day: int | None = Field(default=None, ge=0, le=6)
    scheduled_slot: int | None = Field(default=None, ge=0, le=11)
    subtasks: list[SubtaskItem] = Field(default_factory=list)

    @field_validator("category_slug")
    @classmethod
    def check_category(cls, v: str) -> str:
        if v not in VALID_CATEGORY_SLUGS:
            raise ValueError(f"Unknown category_slug '{v}'")
        return v

    @field_validator("due_date")
    @classmethod
    def check_due_date(cls, v: str | None) -> str | None:
        if v is None or v == "":
            return None
        if not re.match(r"^\d{4}-\d{2}-\d{2}$", v):
            raise ValueError("due_date must be YYYY-MM-DD")
        return v


class TaskPatchRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=2000)
    category_slug: str | None = None
    status: Literal["todo", "in_progress", "done"] | None = None
    priority: Literal["low", "medium", "high", "urgent"] | None = None
    estimate_minutes: int | None = Field(default=None, ge=5, le=600)
    due_date: str | None = None
    scheduled_day: int | None = Field(default=None, ge=0, le=6)
    scheduled_slot: int | None = Field(default=None, ge=0, le=11)
    subtasks: list[SubtaskItem] | None = None

    @field_validator("category_slug")
    @classmethod
    def check_category(cls, v: str | None) -> str | None:
        if v is not None and v not in VALID_CATEGORY_SLUGS:
            raise ValueError(f"Unknown category_slug '{v}'")
        return v

    @field_validator("due_date")
    @classmethod
    def check_due_date(cls, v: str | None) -> str | None:
        if v is None or v == "":
            return None
        if not re.match(r"^\d{4}-\d{2}-\d{2}$", v):
            raise ValueError("due_date must be YYYY-MM-DD")
        return v


class FocusSessionCreateRequest(BaseModel):
    category_slug: str
    block_id: int | None = None
    task_id: int | None = None
    mode: Literal["block", "pomodoro", "stopwatch"] = "block"
    started_at: str | None = None
    ended_at: str | None = None
    duration_minutes: int = Field(ge=1, le=720)
    focus_rating: int | None = Field(default=None, ge=1, le=5)
    notes: str = Field(default="", max_length=1000)

    @field_validator("category_slug")
    @classmethod
    def check_category(cls, v: str) -> str:
        if v not in VALID_CATEGORY_SLUGS:
            raise ValueError(f"Unknown category_slug '{v}'")
        return v


class DailyCheckinUpsertRequest(BaseModel):
    energy: int = Field(default=3, ge=1, le=5)
    mood: int = Field(default=3, ge=1, le=5)
    top_priority: str = Field(default="", max_length=300)
    wins: str = Field(default="", max_length=1500)
    blockers: str = Field(default="", max_length=1500)
    reflection: str = Field(default="", max_length=2000)


class SettingsUpdateRequest(BaseModel):
    llm_provider: Literal["ollama", "openai_compat"] | None = None
    ollama_url: str | None = Field(default=None, max_length=300)
    model: str | None = Field(default=None, max_length=150)
    keep_alive: str | None = Field(default=None, max_length=30)
    openai_base_url: str | None = Field(default=None, max_length=300)
    openai_api_key: str | None = Field(default=None, max_length=300)
    pomodoro_work_min: int | None = Field(default=None, ge=5, le=180)
    pomodoro_break_min: int | None = Field(default=None, ge=1, le=60)
    kitchen_days: list[int] | None = None

    @field_validator("kitchen_days")
    @classmethod
    def check_kitchen_days(cls, v: list[int] | None) -> list[int] | None:
        if v is None:
            return None
        cleaned = sorted({int(d) for d in v if 0 <= int(d) <= 6})
        return cleaned


class GemmaCaptureRequest(BaseModel):
    text: str = Field(min_length=1, max_length=4000)
    use_llm: bool = False


class KitchenWindowItem(BaseModel):
    day_of_week: int = Field(ge=0, le=6)
    slot_index: int = Field(ge=0, le=11)


class GemmaRebalanceRequest(BaseModel):
    instruction: str = Field(default="", max_length=2000)
    kitchen_windows: list[KitchenWindowItem] | None = None
    use_llm: bool = False


class GemmaBriefingRequest(BaseModel):
    kind: Literal["morning", "evening", "weekly"] = "morning"
    use_llm: bool = False


class ChatHistoryItem(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=4000)


class GemmaChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=3000)
    history: list[ChatHistoryItem] | None = None
    use_llm: bool = False


# ---------------------------------------------------------------------------
# Bootstrap & Meta
# ---------------------------------------------------------------------------

@app.get("/api/bootstrap")
def get_bootstrap() -> dict[str, Any]:
    today_iso = date.today().isoformat()
    with db.get_conn() as conn:
        return {
            "categories": db.list_categories(conn),
            "slots": SLOTS,
            "blocks": db.list_blocks(conn),
            "presets": db.list_presets(conn),
            "active_preset": db.get_active_preset(conn),
            "tasks": db.list_tasks(conn),
            "recent_sessions": db.list_sessions(conn, days=14),
            "today_checkin": db.get_checkin(conn, today_iso),
            "settings": db.get_settings(conn),
            "analytics_summary": db.compute_analytics(conn),
        }


# ---------------------------------------------------------------------------
# Timetable & Presets
# ---------------------------------------------------------------------------

@app.get("/api/blocks")
def get_blocks() -> list[dict[str, Any]]:
    with db.get_conn() as conn:
        return db.list_blocks(conn)


@app.patch("/api/blocks/{block_id}")
def patch_block(block_id: int, payload: BlockPatchRequest) -> dict[str, Any]:
    with db.get_conn() as conn:
        updated = db.update_block(conn, block_id, payload.model_dump(exclude_unset=True))
        if not updated:
            raise HTTPException(status_code=404, detail="Timetable block not found")
        return updated


@app.post("/api/blocks/swap")
def post_swap_blocks(payload: BlockSwapRequest) -> dict[str, Any]:
    if payload.block_a_id == payload.block_b_id:
        raise HTTPException(status_code=400, detail="Cannot swap a block with itself")
    with db.get_conn() as conn:
        swapped = db.swap_blocks(conn, payload.block_a_id, payload.block_b_id)
        if not swapped:
            raise HTTPException(status_code=404, detail="One or both blocks not found")
        return {"blocks": [swapped[0], swapped[1]]}


@app.post("/api/blocks/bulk-apply")
def post_bulk_apply(payload: BulkApplyRequest) -> dict[str, Any]:
    with db.get_conn() as conn:
        changes = [c.model_dump() for c in payload.changes]
        return db.bulk_apply_blocks(conn, changes, reason=payload.reason)


@app.post("/api/blocks/undo")
def post_undo() -> dict[str, Any]:
    with db.get_conn() as conn:
        res = db.undo_last_snapshot(conn)
        if not res:
            raise HTTPException(status_code=404, detail="No undo snapshot available")
        return res


@app.post("/api/blocks/reset-default")
def post_reset_default() -> dict[str, Any]:
    with db.get_conn() as conn:
        blocks = db.reset_default_blocks(conn)
        return {"blocks": blocks}


@app.get("/api/presets")
def get_presets() -> list[dict[str, Any]]:
    with db.get_conn() as conn:
        return db.list_presets(conn)


@app.post("/api/presets", status_code=201)
def post_preset(payload: PresetCreateRequest) -> dict[str, Any]:
    with db.get_conn() as conn:
        try:
            return db.create_preset(conn, payload.name, payload.description)
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=409, detail=f"Preset '{payload.name}' already exists")


@app.post("/api/presets/{preset_id}/apply")
def post_apply_preset(preset_id: int) -> dict[str, Any]:
    with db.get_conn() as conn:
        res = db.apply_preset(conn, preset_id)
        if not res:
            raise HTTPException(status_code=404, detail="Preset not found")
        return res


@app.delete("/api/presets/{preset_id}")
def delete_preset(preset_id: int) -> dict[str, Any]:
    with db.get_conn() as conn:
        outcome = db.delete_preset(conn, preset_id)
        if outcome == "not_found":
            raise HTTPException(status_code=404, detail="Preset not found")
        if outcome == "builtin":
            raise HTTPException(status_code=400, detail="Built-in presets cannot be deleted")
        return {"deleted": True}


def _ics_escape(value: str) -> str:
    return (
        value.replace("\\", "\\\\")
        .replace(";", "\\;")
        .replace(",", "\\,")
        .replace("\r\n", "\\n")
        .replace("\n", "\\n")
    )


@app.get("/api/export/ics")
def export_ics() -> Response:
    with db.get_conn() as conn:
        blocks = db.list_blocks(conn)

    today = date.today()
    monday = today - timedelta(days=today.weekday())
    dtstamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")

    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Cadence//Personal Timetable OS//EN",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        "X-WR-CALNAME:Cadence Weekly Timetable",
    ]

    for blk in sorted(blocks, key=lambda b: (b["day_of_week"], b["slot_index"])):
        day_idx = int(blk["day_of_week"])
        event_date = monday + timedelta(days=day_idx)
        sh, sm = map(int, blk["start_time"].split(":"))
        eh, em = map(int, blk["end_time"].split(":"))

        start_dt = datetime(event_date.year, event_date.month, event_date.day, sh, sm, 0)
        if eh == 24:
            end_dt = datetime(event_date.year, event_date.month, event_date.day, 0, 0, 0) + timedelta(days=1)
        else:
            end_dt = datetime(event_date.year, event_date.month, event_date.day, eh, em, 0)

        cat_name = CATEGORY_BY_SLUG.get(blk["category_slug"], {}).get("name", blk["category_slug"])
        desc_parts = [f"Category: {cat_name}"]
        if blk["is_flexible"]:
            desc_parts.append("Flexible weekend slot")
        if blk["is_kitchen_override"]:
            desc_parts.append("Kitchen Mode override")
        if blk["notes"]:
            desc_parts.append(f"Notes: {blk['notes']}")

        lines.extend(
            [
                "BEGIN:VEVENT",
                f"UID:cadence-d{day_idx}-s{blk['slot_index']}@cadence.local",
                f"DTSTAMP:{dtstamp}",
                f"DTSTART:{start_dt.strftime('%Y%m%dT%H%M%S')}",
                f"DTEND:{end_dt.strftime('%Y%m%dT%H%M%S')}",
                f"RRULE:FREQ=WEEKLY;BYDAY={_ICS_BYDAY[day_idx]}",
                f"SUMMARY:{_ics_escape(blk['label'])}",
                f"CATEGORIES:{_ics_escape(cat_name)}",
                f"DESCRIPTION:{_ics_escape(' | '.join(desc_parts))}",
                "END:VEVENT",
            ]
        )

    lines.append("END:VCALENDAR")
    ics_body = "\r\n".join(lines) + "\r\n"
    return Response(
        content=ics_body,
        media_type="text/calendar; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="cadence-timetable.ics"'},
    )


@app.get("/api/export/markdown")
def export_markdown() -> dict[str, str]:
    with db.get_conn() as conn:
        blocks = db.list_blocks(conn)
        active_preset = db.get_active_preset(conn)

    by_key = {(b["day_of_week"], b["slot_index"]): b for b in blocks}
    lines = [
        f"# Cadence Weekly Timetable ({active_preset})",
        "",
        "| Time | " + " | ".join(DAYS) + " |",
        "| --- | " + " | ".join(["---"] * 7) + " |",
    ]
    for slot in SLOTS:
        s_idx = slot["slot_index"]
        row_cells = [slot["display"]]
        for d in range(7):
            blk = by_key.get((d, s_idx))
            if blk:
                cell = blk["label"].replace("|", "\\|")
                if blk["is_kitchen_override"]:
                    cell = f"**{cell}**"
            else:
                cell = "—"
            row_cells.append(cell)
        lines.append("| " + " | ".join(row_cells) + " |")

    return {"markdown": "\n".join(lines) + "\n"}


# ---------------------------------------------------------------------------
# Tasks
# ---------------------------------------------------------------------------

@app.get("/api/tasks")
def get_tasks(
    status: str | None = Query(default=None),
    category_slug: str | None = Query(default=None),
) -> list[dict[str, Any]]:
    with db.get_conn() as conn:
        return db.list_tasks(conn, status=status, category_slug=category_slug)


@app.post("/api/tasks", status_code=201)
def post_task(payload: TaskCreateRequest) -> dict[str, Any]:
    with db.get_conn() as conn:
        return db.create_task(conn, payload.model_dump())


@app.patch("/api/tasks/{task_id}")
def patch_task(task_id: int, payload: TaskPatchRequest) -> dict[str, Any]:
    with db.get_conn() as conn:
        updated = db.update_task(conn, task_id, payload.model_dump(exclude_unset=True))
        if not updated:
            raise HTTPException(status_code=404, detail="Task not found")
        return updated


@app.delete("/api/tasks/{task_id}")
def delete_task(task_id: int) -> dict[str, Any]:
    with db.get_conn() as conn:
        if not db.delete_task(conn, task_id):
            raise HTTPException(status_code=404, detail="Task not found")
        return {"deleted": True}


# ---------------------------------------------------------------------------
# Focus Sessions
# ---------------------------------------------------------------------------

@app.get("/api/sessions")
def get_sessions(days: int = Query(default=14, ge=1, le=365)) -> list[dict[str, Any]]:
    with db.get_conn() as conn:
        return db.list_sessions(conn, days=days)


@app.post("/api/sessions", status_code=201)
def post_session(payload: FocusSessionCreateRequest) -> dict[str, Any]:
    with db.get_conn() as conn:
        return db.create_session(conn, payload.model_dump())


@app.delete("/api/sessions/{session_id}")
def delete_session(session_id: int) -> dict[str, Any]:
    with db.get_conn() as conn:
        if not db.delete_session(conn, session_id):
            raise HTTPException(status_code=404, detail="Focus session not found")
        return {"deleted": True}


# ---------------------------------------------------------------------------
# Daily Check-ins
# ---------------------------------------------------------------------------

@app.get("/api/checkins")
def get_checkins(days: int = Query(default=14, ge=1, le=365)) -> list[dict[str, Any]]:
    with db.get_conn() as conn:
        return db.list_checkins(conn, days=days)


@app.put("/api/checkins/{day_str}")
def put_checkin(day_str: str, payload: DailyCheckinUpsertRequest) -> dict[str, Any]:
    if not re.match(r"^\d{4}-\d{2}-\d{2}$", day_str):
        raise HTTPException(status_code=400, detail="Date must be in YYYY-MM-DD format")
    try:
        date.fromisoformat(day_str)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid calendar date")
    with db.get_conn() as conn:
        return db.upsert_checkin(conn, day_str, payload.model_dump())


# ---------------------------------------------------------------------------
# Analytics & Settings
# ---------------------------------------------------------------------------

@app.get("/api/analytics")
def get_analytics() -> dict[str, Any]:
    with db.get_conn() as conn:
        return db.compute_analytics(conn)


@app.get("/api/settings")
def get_settings() -> dict[str, Any]:
    with db.get_conn() as conn:
        return db.get_settings(conn)


@app.put("/api/settings")
def put_settings(payload: SettingsUpdateRequest) -> dict[str, Any]:
    with db.get_conn() as conn:
        return db.update_settings(conn, payload.model_dump(exclude_unset=True))


# ---------------------------------------------------------------------------
# On-Demand Gemma Engine
# ---------------------------------------------------------------------------

@app.get("/api/gemma/status")
def get_gemma_status() -> dict[str, Any]:
    with db.get_conn() as conn:
        settings = db.get_settings(conn)
    return gemma.get_gemma_status(settings)


@app.post("/api/gemma/unload")
def post_gemma_unload() -> dict[str, Any]:
    with db.get_conn() as conn:
        settings = db.get_settings(conn)
    return gemma.unload_gemma(settings)


@app.get("/api/gemma/runs")
def get_gemma_runs() -> list[dict[str, Any]]:
    with db.get_conn() as conn:
        return db.list_ai_runs(conn)


@app.post("/api/gemma/capture")
def post_gemma_capture(payload: GemmaCaptureRequest) -> dict[str, Any]:
    with db.get_conn() as conn:
        blocks = db.list_blocks(conn)
        tasks = db.list_tasks(conn)
        settings = db.get_settings(conn)
    result = gemma.run_capture(payload.text, payload.use_llm, blocks, tasks, settings)
    with db.get_conn() as conn:
        db.log_ai_run(
            conn,
            action="capture",
            model=result["model"],
            used_llm=result["used_llm"],
            latency_ms=result["latency_ms"],
            summary=result["summary"],
        )
    return result


@app.post("/api/gemma/rebalance")
def post_gemma_rebalance(payload: GemmaRebalanceRequest) -> dict[str, Any]:
    with db.get_conn() as conn:
        blocks = db.list_blocks(conn)
        tasks = db.list_tasks(conn)
        settings = db.get_settings(conn)
    kw_dicts = [w.model_dump() for w in payload.kitchen_windows] if payload.kitchen_windows else None
    result = gemma.run_rebalance(payload.instruction, kw_dicts, payload.use_llm, blocks, tasks, settings)
    with db.get_conn() as conn:
        db.log_ai_run(
            conn,
            action="rebalance",
            model=result["model"],
            used_llm=result["used_llm"],
            latency_ms=result["latency_ms"],
            summary=result["summary"],
        )
    return result


@app.post("/api/gemma/import-timetable")
async def post_gemma_import_timetable(
    file: UploadFile = File(...),
    use_llm: bool = Form(False),
) -> dict[str, Any]:
    filename = file.filename or "timetable.txt"
    ext = Path(filename).suffix.lower()
    if ext not in gemma.SUPPORTED_IMPORT_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file type '{ext}'. Supported: .pdf, .docx, .xlsx, .xls, .csv, .tsv, .txt",
        )
    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Uploaded file is empty")
    if len(raw_bytes) > 10 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="File exceeds 10 MB limit")

    with db.get_conn() as conn:
        blocks = db.list_blocks(conn)
        settings = db.get_settings(conn)
    result = gemma.run_import_timetable(filename, raw_bytes, use_llm, blocks, settings)
    with db.get_conn() as conn:
        db.log_ai_run(
            conn,
            action="import",
            model=result["model"],
            used_llm=result["used_llm"],
            latency_ms=result["latency_ms"],
            summary=result["summary"][:200],
        )
    return result


@app.post("/api/gemma/briefing")
def post_gemma_briefing(payload: GemmaBriefingRequest) -> dict[str, Any]:
    with db.get_conn() as conn:
        blocks = db.list_blocks(conn)
        tasks = db.list_tasks(conn)
        sessions = db.list_sessions(conn, days=14)
        checkins = db.list_checkins(conn, days=7)
        analytics = db.compute_analytics(conn)
        settings = db.get_settings(conn)
    result = gemma.run_briefing(
        payload.kind, payload.use_llm, blocks, tasks, sessions, checkins, analytics, settings
    )
    with db.get_conn() as conn:
        db.log_ai_run(
            conn,
            action=f"briefing:{payload.kind}",
            model=result["model"],
            used_llm=result["used_llm"],
            latency_ms=result["latency_ms"],
            summary=result["title"],
        )
    return result


@app.post("/api/gemma/chat")
def post_gemma_chat(payload: GemmaChatRequest) -> dict[str, Any]:
    with db.get_conn() as conn:
        blocks = db.list_blocks(conn)
        tasks = db.list_tasks(conn)
        sessions = db.list_sessions(conn, days=14)
        analytics = db.compute_analytics(conn)
        settings = db.get_settings(conn)
    history = [h.model_dump() for h in payload.history] if payload.history else None
    result = gemma.run_chat(
        payload.message, history, payload.use_llm, blocks, tasks, sessions, analytics, settings
    )
    with db.get_conn() as conn:
        db.log_ai_run(
            conn,
            action="chat",
            model=result["model"],
            used_llm=result["used_llm"],
            latency_ms=result["latency_ms"],
            summary=result["reply"][:140],
        )
    return result


# ---------------------------------------------------------------------------
# Static Frontend Serving (never shadows /api/*)
# ---------------------------------------------------------------------------

def _serve_index() -> Response:
    index_path = FRONTEND_DIR / "index.html"
    if index_path.is_file():
        return FileResponse(index_path, media_type="text/html; charset=utf-8")
    return HTMLResponse(
        content="<h1>Cadence API is running</h1><p>Frontend assets not found in <code>cadence/frontend/</code> yet.</p>",
        status_code=200,
    )


@app.get("/", include_in_schema=False)
def serve_root() -> Response:
    return _serve_index()


@app.get("/{asset_path:path}", include_in_schema=False)
def serve_frontend_asset(asset_path: str) -> Response:
    if asset_path == "api" or asset_path.startswith("api/"):
        raise HTTPException(status_code=404, detail="API route not found")

    if FRONTEND_DIR.is_dir():
        try:
            candidate = (FRONTEND_DIR / asset_path).resolve()
            frontend_root = FRONTEND_DIR.resolve()
            if str(candidate).startswith(str(frontend_root)) and candidate.is_file():
                mime_type, _ = mimetypes.guess_type(str(candidate))
                return FileResponse(candidate, media_type=mime_type or "application/octet-stream")
        except OSError:
            pass

    return _serve_index()
