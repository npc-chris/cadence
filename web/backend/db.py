"""SQLite persistence layer for Cadence."""

from __future__ import annotations

import json
import os
import sqlite3
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterator

from .seed import (
    CATEGORIES,
    DEFAULT_SETTINGS,
    SLOT_BY_INDEX,
    VALID_CATEGORY_SLUGS,
    build_balanced_template_blocks,
    build_starter_tasks,
    create_default_blocks,
)

BASE_DIR = Path(__file__).resolve().parent.parent
DEFAULT_DB_PATH = BASE_DIR / "cadence.db"

_PRODUCTIVE_EXCLUDED_SLUGS = {"meals", "personal"}


def utc_now_iso() -> str:
    """Return current UTC timestamp in ISO-8601 Z format."""
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def get_db_path() -> Path:
    """Resolve active SQLite database path (respecting CADENCE_DB_PATH for tests)."""
    env_path = os.environ.get("CADENCE_DB_PATH")
    if env_path:
        return Path(env_path)
    return DEFAULT_DB_PATH


def _connect(db_path: Path | str | None = None) -> sqlite3.Connection:
    path = Path(db_path) if db_path is not None else get_db_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), timeout=10.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode = WAL;")
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA busy_timeout = 5000;")
    return conn


@contextmanager
def get_conn(db_path: Path | str | None = None) -> Iterator[sqlite3.Connection]:
    """Context manager yielding a transactional SQLite connection."""
    conn = _connect(db_path)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db(db_path: Path | str | None = None) -> None:
    """Create schema tables and seed default data if the database is new."""
    with get_conn(db_path) as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS categories (
                slug TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                color TEXT NOT NULL,
                sort_order INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS timetable_blocks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                day_of_week INTEGER NOT NULL CHECK(day_of_week BETWEEN 0 AND 6),
                slot_index INTEGER NOT NULL CHECK(slot_index BETWEEN 0 AND 11),
                start_time TEXT NOT NULL,
                end_time TEXT NOT NULL,
                duration_minutes INTEGER NOT NULL,
                label TEXT NOT NULL,
                category_slug TEXT NOT NULL,
                notes TEXT NOT NULL DEFAULT '',
                is_flexible INTEGER NOT NULL DEFAULT 0,
                is_kitchen_override INTEGER NOT NULL DEFAULT 0,
                UNIQUE(day_of_week, slot_index)
            );

            CREATE TABLE IF NOT EXISTS presets (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE,
                description TEXT NOT NULL DEFAULT '',
                is_builtin INTEGER NOT NULL DEFAULT 0,
                blocks_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS snapshots (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                reason TEXT NOT NULL DEFAULT '',
                blocks_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS tasks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                category_slug TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'todo',
                priority TEXT NOT NULL DEFAULT 'medium',
                estimate_minutes INTEGER NOT NULL DEFAULT 60,
                due_date TEXT,
                scheduled_day INTEGER,
                scheduled_slot INTEGER,
                subtasks_json TEXT NOT NULL DEFAULT '[]',
                created_at TEXT NOT NULL,
                completed_at TEXT
            );

            CREATE TABLE IF NOT EXISTS focus_sessions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                category_slug TEXT NOT NULL,
                block_id INTEGER,
                task_id INTEGER,
                mode TEXT NOT NULL DEFAULT 'block',
                started_at TEXT NOT NULL,
                ended_at TEXT NOT NULL,
                duration_minutes INTEGER NOT NULL,
                focus_rating INTEGER,
                notes TEXT NOT NULL DEFAULT ''
            );

            CREATE TABLE IF NOT EXISTS daily_checkins (
                date TEXT PRIMARY KEY,
                energy INTEGER NOT NULL DEFAULT 3,
                mood INTEGER NOT NULL DEFAULT 3,
                top_priority TEXT NOT NULL DEFAULT '',
                wins TEXT NOT NULL DEFAULT '',
                blockers TEXT NOT NULL DEFAULT '',
                reflection TEXT NOT NULL DEFAULT ''
            );

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value_json TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS ai_runs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                action TEXT NOT NULL,
                model TEXT NOT NULL,
                used_llm INTEGER NOT NULL DEFAULT 0,
                latency_ms INTEGER NOT NULL DEFAULT 0,
                summary TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            """
        )

        # Seed categories
        for cat in CATEGORIES:
            conn.execute(
                """
                INSERT OR IGNORE INTO categories (slug, name, color, sort_order)
                VALUES (?, ?, ?, ?)
                """,
                (cat["slug"], cat["name"], cat["color"], cat["sort_order"]),
            )

        # Seed default settings keys
        for key, value in DEFAULT_SETTINGS.items():
            conn.execute(
                "INSERT OR IGNORE INTO settings (key, value_json) VALUES (?, ?)",
                (key, json.dumps(value)),
            )

        # Seed timetable blocks if empty
        block_count = conn.execute("SELECT COUNT(*) FROM timetable_blocks").fetchone()[0]
        if block_count == 0:
            default_blocks = create_default_blocks()
            for blk in default_blocks:
                conn.execute(
                    """
                    INSERT INTO timetable_blocks (
                        day_of_week, slot_index, start_time, end_time,
                        duration_minutes, label, category_slug, notes,
                        is_flexible, is_kitchen_override
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        blk["day_of_week"],
                        blk["slot_index"],
                        blk["start_time"],
                        blk["end_time"],
                        blk["duration_minutes"],
                        blk["label"],
                        blk["category_slug"],
                        blk["notes"],
                        1 if blk["is_flexible"] else 0,
                        1 if blk["is_kitchen_override"] else 0,
                    ),
                )

        # Seed built-in presets if empty
        preset_count = conn.execute("SELECT COUNT(*) FROM presets").fetchone()[0]
        if preset_count == 0:
            now_iso = utc_now_iso()
            conn.execute(
                """
                INSERT INTO presets (name, description, is_builtin, blocks_json, created_at)
                VALUES (?, ?, 1, ?, ?)
                """,
                (
                    "Blank Week",
                    "Clean 84-slot weekly canvas ready for custom blocks or document import.",
                    json.dumps(create_default_blocks()),
                    now_iso,
                ),
            )
            conn.execute(
                """
                INSERT INTO presets (name, description, is_builtin, blocks_json, created_at)
                VALUES (?, ?, 1, ?, ?)
                """,
                (
                    "Balanced Focus Template",
                    "Generic Mon–Sun template balancing deep work, study, project blocks, meals, and weekend rest.",
                    json.dumps(build_balanced_template_blocks()),
                    now_iso,
                ),
            )

        conn.execute(
            "INSERT OR IGNORE INTO meta (key, value) VALUES ('active_preset', 'Blank Week')"
        )

        # Seed starter tasks only on first initialization
        seeded_flag = conn.execute(
            "SELECT value FROM meta WHERE key = 'starter_tasks_seeded'"
        ).fetchone()
        if seeded_flag is None:
            now_iso = utc_now_iso()
            for task in build_starter_tasks():
                conn.execute(
                    """
                    INSERT INTO tasks (
                        title, description, category_slug, status, priority,
                        estimate_minutes, due_date, scheduled_day, scheduled_slot,
                        subtasks_json, created_at, completed_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
                    """,
                    (
                        task["title"],
                        task["description"],
                        task["category_slug"],
                        task["status"],
                        task["priority"],
                        task["estimate_minutes"],
                        task["due_date"],
                        task["scheduled_day"],
                        task["scheduled_slot"],
                        json.dumps(task["subtasks"]),
                        now_iso,
                    ),
                )
            conn.execute(
                "INSERT INTO meta (key, value) VALUES ('starter_tasks_seeded', '1')"
            )


# ---------------------------------------------------------------------------
# Row serialization helpers
# ---------------------------------------------------------------------------

def _block_row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "day_of_week": row["day_of_week"],
        "slot_index": row["slot_index"],
        "start_time": row["start_time"],
        "end_time": row["end_time"],
        "duration_minutes": row["duration_minutes"],
        "label": row["label"],
        "category_slug": row["category_slug"],
        "notes": row["notes"],
        "is_flexible": bool(row["is_flexible"]),
        "is_kitchen_override": bool(row["is_kitchen_override"]),
    }


def _task_row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    try:
        subtasks = json.loads(row["subtasks_json"] or "[]")
    except json.JSONDecodeError:
        subtasks = []
    return {
        "id": row["id"],
        "title": row["title"],
        "description": row["description"],
        "category_slug": row["category_slug"],
        "status": row["status"],
        "priority": row["priority"],
        "estimate_minutes": row["estimate_minutes"],
        "due_date": row["due_date"],
        "scheduled_day": row["scheduled_day"],
        "scheduled_slot": row["scheduled_slot"],
        "subtasks": subtasks,
        "created_at": row["created_at"],
        "completed_at": row["completed_at"],
    }


def _session_row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "category_slug": row["category_slug"],
        "block_id": row["block_id"],
        "task_id": row["task_id"],
        "mode": row["mode"],
        "started_at": row["started_at"],
        "ended_at": row["ended_at"],
        "duration_minutes": row["duration_minutes"],
        "focus_rating": row["focus_rating"],
        "notes": row["notes"],
    }


def _checkin_row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "date": row["date"],
        "energy": row["energy"],
        "mood": row["mood"],
        "top_priority": row["top_priority"],
        "wins": row["wins"],
        "blockers": row["blockers"],
        "reflection": row["reflection"],
    }


# ---------------------------------------------------------------------------
# Categories & Meta
# ---------------------------------------------------------------------------

def list_categories(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    rows = conn.execute(
        "SELECT slug, name, color, sort_order FROM categories ORDER BY sort_order ASC"
    ).fetchall()
    return [dict(r) for r in rows]


def get_active_preset(conn: sqlite3.Connection) -> str:
    row = conn.execute("SELECT value FROM meta WHERE key = 'active_preset'").fetchone()
    return row["value"] if row else "Blank Week"


def set_active_preset(conn: sqlite3.Connection, name: str) -> None:
    conn.execute(
        "INSERT OR REPLACE INTO meta (key, value) VALUES ('active_preset', ?)",
        (name,),
    )


# ---------------------------------------------------------------------------
# Timetable Blocks, Snapshots, and Presets
# ---------------------------------------------------------------------------

def list_blocks(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    rows = conn.execute(
        "SELECT * FROM timetable_blocks ORDER BY slot_index ASC, day_of_week ASC"
    ).fetchall()
    return [_block_row_to_dict(r) for r in rows]


def get_block(conn: sqlite3.Connection, block_id: int) -> dict[str, Any] | None:
    row = conn.execute("SELECT * FROM timetable_blocks WHERE id = ?", (block_id,)).fetchone()
    return _block_row_to_dict(row) if row else None


def update_block(conn: sqlite3.Connection, block_id: int, updates: dict[str, Any]) -> dict[str, Any] | None:
    existing = get_block(conn, block_id)
    if not existing:
        return None

    allowed = {"label", "category_slug", "notes", "is_flexible", "is_kitchen_override"}
    fields: list[str] = []
    values: list[Any] = []
    for k, v in updates.items():
        if k in allowed and v is not None:
            if k in ("is_flexible", "is_kitchen_override"):
                values.append(1 if bool(v) else 0)
            else:
                values.append(v)
            fields.append(f"{k} = ?")

    if fields:
        values.append(block_id)
        conn.execute(f"UPDATE timetable_blocks SET {', '.join(fields)} WHERE id = ?", values)
        set_active_preset(conn, "Custom")

    return get_block(conn, block_id)


def swap_blocks(conn: sqlite3.Connection, block_a_id: int, block_b_id: int) -> tuple[dict[str, Any], dict[str, Any]] | None:
    a = get_block(conn, block_a_id)
    b = get_block(conn, block_b_id)
    if not a or not b:
        return None

    conn.execute(
        """
        UPDATE timetable_blocks
        SET label = ?, category_slug = ?, notes = ?, is_kitchen_override = ?
        WHERE id = ?
        """,
        (b["label"], b["category_slug"], b["notes"], 1 if b["is_kitchen_override"] else 0, block_a_id),
    )
    conn.execute(
        """
        UPDATE timetable_blocks
        SET label = ?, category_slug = ?, notes = ?, is_kitchen_override = ?
        WHERE id = ?
        """,
        (a["label"], a["category_slug"], a["notes"], 1 if a["is_kitchen_override"] else 0, block_b_id),
    )
    set_active_preset(conn, "Custom")
    return get_block(conn, block_a_id), get_block(conn, block_b_id)  # type: ignore[return-value]


def create_snapshot(conn: sqlite3.Connection, reason: str) -> int:
    blocks = list_blocks(conn)
    cur = conn.execute(
        "INSERT INTO snapshots (reason, blocks_json, created_at) VALUES (?, ?, ?)",
        (reason, json.dumps(blocks), utc_now_iso()),
    )
    return int(cur.lastrowid)


def bulk_apply_blocks(
    conn: sqlite3.Connection,
    changes: list[dict[str, Any]],
    reason: str = "Bulk update",
) -> dict[str, Any]:
    snapshot_id = create_snapshot(conn, reason)
    applied = 0
    for ch in changes:
        day = int(ch["day_of_week"])
        slot = int(ch["slot_index"])
        label = str(ch["label"]).strip()
        cat = str(ch["category_slug"]).strip()
        if cat not in VALID_CATEGORY_SLUGS:
            continue
        notes = ch.get("notes")
        is_kitchen = ch.get("is_kitchen_override")

        fields = ["label = ?", "category_slug = ?"]
        vals: list[Any] = [label, cat]
        if notes is not None:
            fields.append("notes = ?")
            vals.append(str(notes))
        if is_kitchen is not None:
            fields.append("is_kitchen_override = ?")
            vals.append(1 if bool(is_kitchen) else 0)
        vals.extend([day, slot])

        cur = conn.execute(
            f"UPDATE timetable_blocks SET {', '.join(fields)} WHERE day_of_week = ? AND slot_index = ?",
            vals,
        )
        applied += cur.rowcount

    if applied > 0:
        set_active_preset(conn, "Custom")
    return {
        "applied_count": applied,
        "snapshot_id": snapshot_id,
        "blocks": list_blocks(conn),
    }


def _replace_grid_from_blocks(conn: sqlite3.Connection, target_blocks: list[dict[str, Any]]) -> None:
    for blk in target_blocks:
        day = int(blk["day_of_week"])
        slot = int(blk["slot_index"])
        slot_meta = SLOT_BY_INDEX[slot]
        conn.execute(
            """
            UPDATE timetable_blocks
            SET start_time = ?,
                end_time = ?,
                duration_minutes = ?,
                label = ?,
                category_slug = ?,
                notes = ?,
                is_flexible = ?,
                is_kitchen_override = ?
            WHERE day_of_week = ? AND slot_index = ?
            """,
            (
                blk.get("start_time", slot_meta["start_time"]),
                blk.get("end_time", slot_meta["end_time"]),
                int(blk.get("duration_minutes", slot_meta["duration_minutes"])),
                blk["label"],
                blk["category_slug"],
                blk.get("notes", ""),
                1 if blk.get("is_flexible", day in (4, 5, 6)) else 0,
                1 if blk.get("is_kitchen_override", False) else 0,
                day,
                slot,
            ),
        )


def undo_last_snapshot(conn: sqlite3.Connection) -> dict[str, Any] | None:
    row = conn.execute(
        "SELECT id, reason, blocks_json FROM snapshots ORDER BY id DESC LIMIT 1"
    ).fetchone()
    if not row:
        return None
    blocks_data = json.loads(row["blocks_json"])
    _replace_grid_from_blocks(conn, blocks_data)
    conn.execute("DELETE FROM snapshots WHERE id = ?", (row["id"],))
    return {
        "restored": True,
        "snapshot_id": row["id"],
        "reason": row["reason"],
        "blocks": list_blocks(conn),
    }


def reset_default_blocks(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    create_snapshot(conn, "Before reset to Blank Week")
    _replace_grid_from_blocks(conn, create_default_blocks())
    set_active_preset(conn, "Blank Week")
    return list_blocks(conn)


def list_presets(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    rows = conn.execute(
        "SELECT id, name, description, is_builtin, created_at FROM presets ORDER BY is_builtin DESC, id ASC"
    ).fetchall()
    return [
        {
            "id": r["id"],
            "name": r["name"],
            "description": r["description"],
            "is_builtin": bool(r["is_builtin"]),
            "created_at": r["created_at"],
        }
        for r in rows
    ]


def create_preset(conn: sqlite3.Connection, name: str, description: str = "") -> dict[str, Any]:
    blocks = list_blocks(conn)
    now_iso = utc_now_iso()
    cur = conn.execute(
        """
        INSERT INTO presets (name, description, is_builtin, blocks_json, created_at)
        VALUES (?, ?, 0, ?, ?)
        """,
        (name.strip(), description.strip(), json.dumps(blocks), now_iso),
    )
    preset_id = int(cur.lastrowid)
    set_active_preset(conn, name.strip())
    return {
        "id": preset_id,
        "name": name.strip(),
        "description": description.strip(),
        "is_builtin": False,
        "created_at": now_iso,
    }


def apply_preset(conn: sqlite3.Connection, preset_id: int) -> dict[str, Any] | None:
    row = conn.execute(
        "SELECT id, name, blocks_json FROM presets WHERE id = ?", (preset_id,)
    ).fetchone()
    if not row:
        return None
    create_snapshot(conn, f"Before applying preset: {row['name']}")
    target_blocks = json.loads(row["blocks_json"])
    _replace_grid_from_blocks(conn, target_blocks)
    set_active_preset(conn, row["name"])
    return {"blocks": list_blocks(conn), "active_preset": row["name"]}


def delete_preset(conn: sqlite3.Connection, preset_id: int) -> str:
    row = conn.execute("SELECT is_builtin, name FROM presets WHERE id = ?", (preset_id,)).fetchone()
    if not row:
        return "not_found"
    if row["is_builtin"]:
        return "builtin"
    conn.execute("DELETE FROM presets WHERE id = ?", (preset_id,))
    if get_active_preset(conn) == row["name"]:
        set_active_preset(conn, "Custom")
    return "deleted"


# ---------------------------------------------------------------------------
# Tasks
# ---------------------------------------------------------------------------

def list_tasks(
    conn: sqlite3.Connection,
    status: str | None = None,
    category_slug: str | None = None,
) -> list[dict[str, Any]]:
    clauses: list[str] = []
    params: list[Any] = []
    if status:
        clauses.append("status = ?")
        params.append(status)
    if category_slug:
        clauses.append("category_slug = ?")
        params.append(category_slug)

    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    rows = conn.execute(
        f"""
        SELECT * FROM tasks
        {where}
        ORDER BY
            CASE status WHEN 'in_progress' THEN 0 WHEN 'todo' THEN 1 ELSE 2 END,
            CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
            id DESC
        """,
        params,
    ).fetchall()
    return [_task_row_to_dict(r) for r in rows]


def get_task(conn: sqlite3.Connection, task_id: int) -> dict[str, Any] | None:
    row = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
    return _task_row_to_dict(row) if row else None


def create_task(conn: sqlite3.Connection, data: dict[str, Any]) -> dict[str, Any]:
    now_iso = utc_now_iso()
    status = data.get("status", "todo")
    completed_at = now_iso if status == "done" else None
    cur = conn.execute(
        """
        INSERT INTO tasks (
            title, description, category_slug, status, priority,
            estimate_minutes, due_date, scheduled_day, scheduled_slot,
            subtasks_json, created_at, completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            data["title"].strip(),
            data.get("description", ""),
            data["category_slug"],
            status,
            data.get("priority", "medium"),
            int(data.get("estimate_minutes", 60)),
            data.get("due_date"),
            data.get("scheduled_day"),
            data.get("scheduled_slot"),
            json.dumps(data.get("subtasks", [])),
            now_iso,
            completed_at,
        ),
    )
    return get_task(conn, int(cur.lastrowid))  # type: ignore[return-value]


def update_task(conn: sqlite3.Connection, task_id: int, updates: dict[str, Any]) -> dict[str, Any] | None:
    existing = get_task(conn, task_id)
    if not existing:
        return None

    fields: list[str] = []
    vals: list[Any] = []
    direct_keys = {
        "title",
        "description",
        "category_slug",
        "status",
        "priority",
        "estimate_minutes",
        "due_date",
        "scheduled_day",
        "scheduled_slot",
    }
    for key in direct_keys:
        if key in updates:
            val = updates[key]
            if key == "title" and isinstance(val, str):
                val = val.strip()
            fields.append(f"{key} = ?")
            vals.append(val)

    if "subtasks" in updates and updates["subtasks"] is not None:
        fields.append("subtasks_json = ?")
        vals.append(json.dumps(updates["subtasks"]))

    if "status" in updates:
        if updates["status"] == "done" and existing["status"] != "done":
            fields.append("completed_at = ?")
            vals.append(utc_now_iso())
        elif updates["status"] != "done" and existing["status"] == "done":
            fields.append("completed_at = NULL")

    if fields:
        vals.append(task_id)
        conn.execute(f"UPDATE tasks SET {', '.join(fields)} WHERE id = ?", vals)

    return get_task(conn, task_id)


def delete_task(conn: sqlite3.Connection, task_id: int) -> bool:
    cur = conn.execute("DELETE FROM tasks WHERE id = ?", (task_id,))
    return cur.rowcount > 0


# ---------------------------------------------------------------------------
# Focus Sessions
# ---------------------------------------------------------------------------

def list_sessions(conn: sqlite3.Connection, days: int = 14) -> list[dict[str, Any]]:
    cutoff = (datetime.now(timezone.utc) - timedelta(days=max(1, days))).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    rows = conn.execute(
        "SELECT * FROM focus_sessions WHERE started_at >= ? ORDER BY started_at DESC, id DESC",
        (cutoff,),
    ).fetchall()
    return [_session_row_to_dict(r) for r in rows]


def create_session(conn: sqlite3.Connection, data: dict[str, Any]) -> dict[str, Any]:
    now_iso = utc_now_iso()
    duration = max(1, int(data["duration_minutes"]))
    ended_at = data.get("ended_at") or now_iso
    started_at = data.get("started_at")
    if not started_at:
        start_dt = datetime.now(timezone.utc) - timedelta(minutes=duration)
        started_at = start_dt.replace(microsecond=0).isoformat().replace("+00:00", "Z")

    cur = conn.execute(
        """
        INSERT INTO focus_sessions (
            category_slug, block_id, task_id, mode, started_at,
            ended_at, duration_minutes, focus_rating, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            data["category_slug"],
            data.get("block_id"),
            data.get("task_id"),
            data.get("mode", "block"),
            started_at,
            ended_at,
            duration,
            data.get("focus_rating"),
            data.get("notes", ""),
        ),
    )
    row = conn.execute("SELECT * FROM focus_sessions WHERE id = ?", (int(cur.lastrowid),)).fetchone()
    return _session_row_to_dict(row)


def delete_session(conn: sqlite3.Connection, session_id: int) -> bool:
    cur = conn.execute("DELETE FROM focus_sessions WHERE id = ?", (session_id,))
    return cur.rowcount > 0


# ---------------------------------------------------------------------------
# Daily Check-ins
# ---------------------------------------------------------------------------

def list_checkins(conn: sqlite3.Connection, days: int = 14) -> list[dict[str, Any]]:
    cutoff = (date.today() - timedelta(days=max(1, days) - 1)).isoformat()
    rows = conn.execute(
        "SELECT * FROM daily_checkins WHERE date >= ? ORDER BY date DESC",
        (cutoff,),
    ).fetchall()
    return [_checkin_row_to_dict(r) for r in rows]


def get_checkin(conn: sqlite3.Connection, day_str: str) -> dict[str, Any] | None:
    row = conn.execute("SELECT * FROM daily_checkins WHERE date = ?", (day_str,)).fetchone()
    return _checkin_row_to_dict(row) if row else None


def upsert_checkin(conn: sqlite3.Connection, day_str: str, data: dict[str, Any]) -> dict[str, Any]:
    existing = get_checkin(conn, day_str)
    merged = {
        "energy": data.get("energy", existing["energy"] if existing else 3),
        "mood": data.get("mood", existing["mood"] if existing else 3),
        "top_priority": data.get("top_priority", existing["top_priority"] if existing else ""),
        "wins": data.get("wins", existing["wins"] if existing else ""),
        "blockers": data.get("blockers", existing["blockers"] if existing else ""),
        "reflection": data.get("reflection", existing["reflection"] if existing else ""),
    }
    conn.execute(
        """
        INSERT INTO daily_checkins (date, energy, mood, top_priority, wins, blockers, reflection)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(date) DO UPDATE SET
            energy = excluded.energy,
            mood = excluded.mood,
            top_priority = excluded.top_priority,
            wins = excluded.wins,
            blockers = excluded.blockers,
            reflection = excluded.reflection
        """,
        (
            day_str,
            int(merged["energy"]),
            int(merged["mood"]),
            str(merged["top_priority"]),
            str(merged["wins"]),
            str(merged["blockers"]),
            str(merged["reflection"]),
        ),
    )
    return get_checkin(conn, day_str)  # type: ignore[return-value]


# ---------------------------------------------------------------------------
# Settings
# ---------------------------------------------------------------------------

def get_settings(conn: sqlite3.Connection) -> dict[str, Any]:
    settings = dict(DEFAULT_SETTINGS)
    rows = conn.execute("SELECT key, value_json FROM settings").fetchall()
    for row in rows:
        try:
            settings[row["key"]] = json.loads(row["value_json"])
        except json.JSONDecodeError:
            settings[row["key"]] = row["value_json"]
    return settings


def update_settings(conn: sqlite3.Connection, updates: dict[str, Any]) -> dict[str, Any]:
    for key, value in updates.items():
        if key in DEFAULT_SETTINGS and value is not None:
            conn.execute(
                "INSERT OR REPLACE INTO settings (key, value_json) VALUES (?, ?)",
                (key, json.dumps(value)),
            )
    return get_settings(conn)


# ---------------------------------------------------------------------------
# AI Runs Audit Log
# ---------------------------------------------------------------------------

def log_ai_run(
    conn: sqlite3.Connection,
    action: str,
    model: str,
    used_llm: bool,
    latency_ms: int,
    summary: str,
) -> dict[str, Any]:
    now_iso = utc_now_iso()
    cur = conn.execute(
        """
        INSERT INTO ai_runs (action, model, used_llm, latency_ms, summary, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (action, model, 1 if used_llm else 0, int(latency_ms), summary[:500], now_iso),
    )
    return {
        "id": int(cur.lastrowid),
        "action": action,
        "model": model,
        "used_llm": used_llm,
        "latency_ms": int(latency_ms),
        "summary": summary[:500],
        "created_at": now_iso,
    }


def list_ai_runs(conn: sqlite3.Connection, limit: int = 30) -> list[dict[str, Any]]:
    rows = conn.execute(
        "SELECT id, action, model, used_llm, latency_ms, summary, created_at FROM ai_runs ORDER BY id DESC LIMIT ?",
        (limit,),
    ).fetchall()
    return [
        {
            "id": r["id"],
            "action": r["action"],
            "model": r["model"],
            "used_llm": bool(r["used_llm"]),
            "latency_ms": r["latency_ms"],
            "summary": r["summary"],
            "created_at": r["created_at"],
        }
        for r in rows
    ]


# ---------------------------------------------------------------------------
# Analytics
# ---------------------------------------------------------------------------

def compute_analytics(conn: sqlite3.Connection) -> dict[str, Any]:
    blocks = list_blocks(conn)
    planned_min_by_cat: dict[str, int] = {}
    flexible_min = 0
    core_min = 0
    productive_planned_min = 0

    for blk in blocks:
        slug = blk["category_slug"]
        dur = int(blk["duration_minutes"])
        planned_min_by_cat[slug] = planned_min_by_cat.get(slug, 0) + dur
        if blk["is_flexible"]:
            flexible_min += dur
        else:
            core_min += dur
        if slug not in _PRODUCTIVE_EXCLUDED_SLUGS:
            productive_planned_min += dur

    planned_hours_by_category = {
        slug: round(mins / 60.0, 2) for slug, mins in planned_min_by_cat.items()
    }
    total_planned_hours = round(sum(planned_min_by_cat.values()) / 60.0, 2)

    # Sessions over last 7 days for actual_hours and last 14 days for daily chart
    today = date.today()
    cutoff_7d = (today - timedelta(days=6)).isoformat()
    cutoff_14d = (today - timedelta(days=13)).isoformat()

    all_sessions = conn.execute("SELECT * FROM focus_sessions ORDER BY started_at DESC").fetchall()
    actual_min_by_cat: dict[str, int] = {}
    daily_map: dict[str, int] = {
        (today - timedelta(days=offset)).isoformat(): 0 for offset in range(13, -1, -1)
    }
    active_dates: set[str] = set()
    ratings: list[int] = []

    for row in all_sessions:
        s_date = str(row["started_at"])[:10]
        dur = int(row["duration_minutes"])
        active_dates.add(s_date)
        if row["focus_rating"] is not None:
            ratings.append(int(row["focus_rating"]))
        if s_date >= cutoff_7d:
            slug = row["category_slug"]
            actual_min_by_cat[slug] = actual_min_by_cat.get(slug, 0) + dur
        if s_date >= cutoff_14d and s_date in daily_map:
            daily_map[s_date] += dur

    # Also count check-in dates toward streak
    checkin_dates = conn.execute("SELECT date FROM daily_checkins").fetchall()
    for row in checkin_dates:
        active_dates.add(row["date"])

    # Compute current streak (consecutive days ending today, or ending yesterday if today not yet logged)
    streak = 0
    cursor = today if today.isoformat() in active_dates else today - timedelta(days=1)
    while cursor.isoformat() in active_dates:
        streak += 1
        cursor -= timedelta(days=1)

    actual_hours_by_category = {
        slug: round(mins / 60.0, 2) for slug, mins in actual_min_by_cat.items()
    }
    total_actual_min = sum(actual_min_by_cat.values())
    total_actual_hours = round(total_actual_min / 60.0, 2)
    adherence_pct = (
        round(min(100.0, (total_actual_min / productive_planned_min) * 100.0), 1)
        if productive_planned_min > 0
        else 0.0
    )

    daily_focus_minutes_14d = [
        {"date": d_str, "minutes": mins} for d_str, mins in daily_map.items()
    ]

    avg_focus_rating = round(sum(ratings) / len(ratings), 2) if ratings else None

    return {
        "planned_hours_by_category": planned_hours_by_category,
        "actual_hours_by_category": actual_hours_by_category,
        "total_planned_hours": total_planned_hours,
        "total_actual_hours": total_actual_hours,
        "adherence_pct": adherence_pct,
        "current_streak_days": streak,
        "focus_sessions_count": len(all_sessions),
        "avg_focus_rating": avg_focus_rating,
        "daily_focus_minutes_14d": daily_focus_minutes_14d,
        "flexible_hours": round(flexible_min / 60.0, 2),
        "core_hours": round(core_min / 60.0, 2),
    }
