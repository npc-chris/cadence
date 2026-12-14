"""Canonical timetable, category, preset, and starter task seed definitions for Cadence."""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

DAYS: list[str] = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
DAY_FULL_NAMES: list[str] = [
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
    "Sunday",
]

SLOTS: list[dict[str, Any]] = [
    {"slot_index": 0, "start_time": "09:00", "end_time": "12:00", "display": "9 am – 12", "duration_minutes": 180},
    {"slot_index": 1, "start_time": "12:00", "end_time": "13:00", "display": "12 – 1 pm", "duration_minutes": 60},
    {"slot_index": 2, "start_time": "13:00", "end_time": "14:00", "display": "1 – 2 pm", "duration_minutes": 60},
    {"slot_index": 3, "start_time": "14:00", "end_time": "16:00", "display": "2 – 4 pm", "duration_minutes": 120},
    {"slot_index": 4, "start_time": "16:00", "end_time": "17:00", "display": "4 – 5 pm", "duration_minutes": 60},
    {"slot_index": 5, "start_time": "17:00", "end_time": "18:00", "display": "5 – 6 pm", "duration_minutes": 60},
    {"slot_index": 6, "start_time": "18:00", "end_time": "19:00", "display": "6 – 7 pm", "duration_minutes": 60},
    {"slot_index": 7, "start_time": "19:00", "end_time": "20:00", "display": "7 – 8 pm", "duration_minutes": 60},
    {"slot_index": 8, "start_time": "20:00", "end_time": "21:00", "display": "8 – 9 pm", "duration_minutes": 60},
    {"slot_index": 9, "start_time": "21:00", "end_time": "22:00", "display": "9 – 10 pm", "duration_minutes": 60},
    {"slot_index": 10, "start_time": "22:00", "end_time": "23:00", "display": "10 – 11 pm", "duration_minutes": 60},
    {"slot_index": 11, "start_time": "23:00", "end_time": "24:00", "display": "11 pm – 12", "duration_minutes": 60},
]

SLOT_BY_INDEX: dict[int, dict[str, Any]] = {s["slot_index"]: s for s in SLOTS}

CATEGORIES: list[dict[str, Any]] = [
    {"slug": "study", "name": "Study", "color": "#3B82F6", "sort_order": 0},
    {"slug": "dfn-dev", "name": "DFN - Dev Mode", "color": "#D97706", "sort_order": 1},
    {"slug": "dfn-founder", "name": "DFN - Founder Mode", "color": "#7C3AED", "sort_order": 2},
    {"slug": "fyp", "name": "FYP", "color": "#0D9488", "sort_order": 3},
    {"slug": "career", "name": "Career", "color": "#2563EB", "sort_order": 4},
    {"slug": "competitions", "name": "Competitions", "color": "#16A34A", "sort_order": 5},
    {"slug": "asc", "name": "ASC", "color": "#E11D48", "sort_order": 6},
    {"slug": "reading", "name": "Reading", "color": "#DB2777", "sort_order": 7},
    {"slug": "buffer", "name": "Buffer", "color": "#64748B", "sort_order": 8},
    {"slug": "kitchen", "name": "Kitchen Duty", "color": "#EA580C", "sort_order": 9},
    {"slug": "meals", "name": "Meals", "color": "#78716C", "sort_order": 10},
    {"slug": "personal", "name": "Personal & Rest", "color": "#6B7280", "sort_order": 11},
]

VALID_CATEGORY_SLUGS: set[str] = {c["slug"] for c in CATEGORIES}
CATEGORY_BY_SLUG: dict[str, dict[str, Any]] = {c["slug"]: c for c in CATEGORIES}

DEFAULT_SETTINGS: dict[str, Any] = {
    "llm_provider": "ollama",
    "ollama_url": "http://127.0.0.1:11434",
    "model": "gemma4:31b-cloud",
    "keep_alive": "0",
    "openai_base_url": "",
    "openai_api_key": "",
    "pomodoro_work_min": 50,
    "pomodoro_break_min": 10,
    "kitchen_days": [4, 5, 6],
}

STARTER_TASKS: list[dict[str, Any]] = []


def create_default_blocks() -> list[dict[str, Any]]:
    """Build 84 clean 'Open' (personal) timetable blocks (Mon=0..Sun=6, slot_index=0..11)."""
    blocks: list[dict[str, Any]] = []
    for day_of_week in range(7):
        is_flexible = day_of_week in (4, 5, 6)
        for slot_index in range(12):
            slot = SLOT_BY_INDEX[slot_index]
            blocks.append(
                {
                    "day_of_week": day_of_week,
                    "slot_index": slot_index,
                    "start_time": slot["start_time"],
                    "end_time": slot["end_time"],
                    "duration_minutes": slot["duration_minutes"],
                    "label": "Open",
                    "category_slug": "personal",
                    "notes": "",
                    "is_flexible": is_flexible,
                    "is_kitchen_override": False,
                }
            )
    return blocks


DEFAULT_TIMETABLE: list[dict[str, Any]] = create_default_blocks()


# Generic clean study/deep-work/project/rest template (12 rows x 7 days)
_BALANCED_TEMPLATE_GRID: list[list[tuple[str, str]]] = [
    # Slot 0: 09:00-12:00 (180m)
    [
        ("Deep Work", "study"),
        ("Deep Work", "study"),
        ("Deep Work", "study"),
        ("Deep Work", "study"),
        ("Deep Work", "study"),
        ("Study", "study"),
        ("Rest", "personal"),
    ],
    # Slot 1: 12:00-13:00 (60m)
    [
        ("Project Work", "career"),
        ("Project Work", "career"),
        ("Project Work", "career"),
        ("Project Work", "career"),
        ("Project Work", "career"),
        ("Open", "personal"),
        ("Lunch", "meals"),
    ],
    # Slot 2: 13:00-14:00 (60m)
    [
        ("Lunch", "meals"),
        ("Lunch", "meals"),
        ("Lunch", "meals"),
        ("Lunch", "meals"),
        ("Lunch", "meals"),
        ("Lunch", "meals"),
        ("Rest", "personal"),
    ],
    # Slot 3: 14:00-16:00 (120m)
    [
        ("Study", "study"),
        ("Study", "study"),
        ("Study", "study"),
        ("Study", "study"),
        ("Project Work", "career"),
        ("Errands", "personal"),
        ("Open", "personal"),
    ],
    # Slot 4: 16:00-17:00 (60m)
    [
        ("Project Work", "career"),
        ("Buffer", "buffer"),
        ("Project Work", "career"),
        ("Buffer", "buffer"),
        ("Weekly Review", "buffer"),
        ("Social", "personal"),
        ("Weekly Review", "personal"),
    ],
    # Slot 5: 17:00-18:00 (60m)
    [
        ("Buffer", "buffer"),
        ("Buffer", "buffer"),
        ("Buffer", "buffer"),
        ("Buffer", "buffer"),
        ("Open", "personal"),
        ("Social", "personal"),
        ("Planning", "personal"),
    ],
    # Slot 6: 18:00-19:00 (60m)
    [
        ("Career Prep", "career"),
        ("Career Prep", "career"),
        ("Career Prep", "career"),
        ("Career Prep", "career"),
        ("Open", "personal"),
        ("Rest", "personal"),
        ("Open", "personal"),
    ],
    # Slot 7: 19:00-20:00 (60m)
    [
        ("Dinner", "meals"),
        ("Dinner", "meals"),
        ("Dinner", "meals"),
        ("Dinner", "meals"),
        ("Dinner", "meals"),
        ("Dinner", "meals"),
        ("Dinner", "meals"),
    ],
    # Slot 8: 20:00-21:00 (60m)
    [
        ("Deep Work", "study"),
        ("Deep Work", "study"),
        ("Deep Work", "study"),
        ("Deep Work", "study"),
        ("Rest", "personal"),
        ("Rest", "personal"),
        ("Planning", "personal"),
    ],
    # Slot 9: 21:00-22:00 (60m)
    [
        ("Study", "study"),
        ("Study", "study"),
        ("Study", "study"),
        ("Study", "study"),
        ("Open", "personal"),
        ("Open", "personal"),
        ("Reading", "reading"),
    ],
    # Slot 10: 22:00-23:00 (60m)
    [
        ("Reading", "reading"),
        ("Reading", "reading"),
        ("Reading", "reading"),
        ("Reading", "reading"),
        ("Rest", "personal"),
        ("Rest", "personal"),
        ("Rest", "personal"),
    ],
    # Slot 11: 23:00-24:00 (60m)
    [
        ("Rest", "personal"),
        ("Rest", "personal"),
        ("Rest", "personal"),
        ("Rest", "personal"),
        ("Rest", "personal"),
        ("Rest", "personal"),
        ("Rest", "personal"),
    ],
]


def build_balanced_template_blocks() -> list[dict[str, Any]]:
    """Build the built-in Balanced Focus Template preset."""
    blocks: list[dict[str, Any]] = []
    for day_of_week in range(7):
        is_flexible = day_of_week in (4, 5, 6)
        for slot_index in range(12):
            slot = SLOT_BY_INDEX[slot_index]
            label, category_slug = _BALANCED_TEMPLATE_GRID[slot_index][day_of_week]
            blocks.append(
                {
                    "day_of_week": day_of_week,
                    "slot_index": slot_index,
                    "start_time": slot["start_time"],
                    "end_time": slot["end_time"],
                    "duration_minutes": slot["duration_minutes"],
                    "label": label,
                    "category_slug": category_slug,
                    "notes": "",
                    "is_flexible": is_flexible,
                    "is_kitchen_override": False,
                }
            )
    return blocks


def build_standard_blocks() -> list[dict[str, Any]]:
    """Backward-compatible alias returning the clean default blocks."""
    return create_default_blocks()


def build_starter_tasks() -> list[dict[str, Any]]:
    """Return starter tasks (empty by default for public deployment)."""
    return list(STARTER_TASKS)
