"""Wake-on-Demand Gemma Engine with zero idle footprint and deterministic offline fallback."""

from __future__ import annotations

import csv
import io
import json
import re
import time
import xml.etree.ElementTree as ET
import zipfile
import zlib
from datetime import date, timedelta
from pathlib import Path
from typing import Any

import httpx

from .seed import (
    CATEGORY_BY_SLUG,
    DAY_FULL_NAMES,
    DAYS,
    SLOT_BY_INDEX,
    SLOTS,
    VALID_CATEGORY_SLUGS,
)

_PRIORITY_VALUES = {"low", "medium", "high", "urgent"}

# High-value categories that should be relocated rather than silently dropped during Kitchen Mode rebalance
_PROTECTED_CATEGORIES = {"fyp", "dfn-dev", "dfn-founder", "study", "asc", "career", "competitions"}

# Relocatable destination labels in preference order
_RELOCATABLE_LABELS = {"Free", "Buffer", "Outing", "Fun", "Rest", "Chores"}

_CATEGORY_KEYWORDS: dict[str, list[str]] = {
    "dfn-founder": [
        "founder", "pitch", "investor", "strategy", "roadmap", "outreach",
        "marketing", "brand", "pricing", "deck", "vision", "customers", "users", "gtm",
    ],
    "dfn-dev": [
        "dfn", "dev", "code", "coding", "api", "backend", "frontend", "bug",
        "fix", "deploy", "database", "db", "feature", "refactor", "test", "pytest",
        "pr", "git", "endpoint", "ui", "build", "ship",
    ],
    "fyp": [
        "fyp", "thesis", "dissertation", "chapter", "literature", "supervisor",
        "abstract", "methodology", "research", "experiment", "defense", "report",
    ],
    "study": [
        "study", "exam", "test prep", "lecture", "notes", "revise", "revision",
        "course", "assignment", "homework", "quiz", "algo", "algorithm", "math", "class",
    ],
    "competitions": [
        "competition", "competitions", "comp", "kaggle", "hackathon", "contest",
        "leetcode", "icpc", "submission", "leaderboard", "ctf", "challenge",
    ],
    "career": [
        "career", "cv", "resume", "interview", "apply", "application", "linkedin",
        "portfolio", "internship", "job", "recruiter", "networking",
    ],
    "asc": [
        "asc", "club", "society", "committee", "executive", "exco", "event", "meeting",
    ],
    "reading": [
        "read", "reading", "book", "paper", "article", "chapter", "essay", "blog",
    ],
    "kitchen": [
        "kitchen", "cook", "cooking", "meal prep", "groceries", "grocery", "bake", "dishes",
    ],
    "buffer": [
        "buffer", "catch up", "catch-up", "admin", "errand", "inbox", "cleanup",
    ],
}

_DAY_NAME_MAP: dict[str, int] = {
    "mon": 0, "monday": 0,
    "tue": 1, "tues": 1, "tuesday": 1,
    "wed": 2, "wednesday": 2,
    "thu": 3, "thur": 3, "thurs": 3, "thursday": 3,
    "fri": 4, "friday": 4,
    "sat": 5, "saturday": 5,
    "sun": 6, "sunday": 6,
}


# ---------------------------------------------------------------------------
# Model discovery & status helpers (zero model loading)
# ---------------------------------------------------------------------------

def _gemma_rank(model_name: str) -> tuple[int, str]:
    lower = model_name.lower()
    if "gemma4" in lower or "gemma-4" in lower:
        return (0, lower)
    if "gemma3" in lower or "gemma-3" in lower:
        return (1, lower)
    if "gemma2" in lower or "gemma-2" in lower:
        return (2, lower)
    if "gemma" in lower:
        return (3, lower)
    return (9, lower)


def _sort_gemma_models(models: list[str]) -> list[str]:
    gemmas = [m for m in models if "gemma" in m.lower()]
    return sorted(set(gemmas), key=_gemma_rank)


def discover_local_ollama_manifests() -> list[str]:
    """Read-only inspection of ~/.ollama/models/manifests for offline hints."""
    manifests_root = Path.home() / ".ollama" / "models" / "manifests"
    if not manifests_root.exists() or not manifests_root.is_dir():
        return []
    found: list[str] = []
    try:
        for path in manifests_root.rglob("*"):
            if not path.is_file():
                continue
            rel = path.relative_to(manifests_root).parts
            # Typical layout: registry.ollama.ai / library / gemma4 / 31b-cloud
            if len(rel) >= 3:
                tag = rel[-1]
                model = rel[-2]
                namespace = rel[-3]
                if namespace == "library":
                    found.append(f"{model}:{tag}")
                else:
                    found.append(f"{namespace}/{model}:{tag}")
    except OSError:
        return []
    return sorted(set(found))


def _resolve_keep_alive(raw: Any) -> int | str:
    if raw is None or str(raw).strip() == "" or str(raw).strip() == "0":
        return 0
    return str(raw).strip()


def get_gemma_status(settings: dict[str, Any]) -> dict[str, Any]:
    """Non-blocking status check for Ollama or OpenAI-compatible endpoint. Never loads model weights."""
    provider = str(settings.get("llm_provider", "ollama"))
    configured_model = str(settings.get("model", "gemma4:31b-cloud"))
    keep_alive = str(settings.get("keep_alive", "0"))

    if provider == "openai_compat":
        base_url = str(settings.get("openai_base_url", "")).strip().rstrip("/")
        api_key = str(settings.get("openai_api_key", "")).strip()
        if not base_url:
            return {
                "reachable": False,
                "provider": provider,
                "configured_model": configured_model,
                "available_models": [],
                "gemma_models": [],
                "loaded_models": [],
                "keep_alive": keep_alive,
                "status_label": "offline",
                "message": "OpenAI-compatible base URL is not configured. Core app works 100% offline.",
            }
        headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
        try:
            with httpx.Client(timeout=1.5) as client:
                resp = client.get(f"{base_url}/models", headers=headers)
                resp.raise_for_status()
                payload = resp.json()
                models = [str(m.get("id", "")) for m in payload.get("data", []) if m.get("id")]
                gemma_models = _sort_gemma_models(models)
                return {
                    "reachable": True,
                    "provider": provider,
                    "configured_model": configured_model,
                    "available_models": models,
                    "gemma_models": gemma_models,
                    "loaded_models": [],
                    "keep_alive": keep_alive,
                    "status_label": "cloud_ready",
                    "message": f"Connected to OpenAI-compatible endpoint ({len(models)} models). Ready on demand.",
                }
        except Exception:
            return {
                "reachable": False,
                "provider": provider,
                "configured_model": configured_model,
                "available_models": [],
                "gemma_models": [],
                "loaded_models": [],
                "keep_alive": keep_alive,
                "status_label": "offline",
                "message": f"Cannot reach {base_url}. Core app & local fallback remain 100% available.",
            }

    # Default provider: Ollama
    ollama_url = str(settings.get("ollama_url", "http://127.0.0.1:11434")).strip().rstrip("/")
    try:
        with httpx.Client(timeout=1.5) as client:
            tags_resp = client.get(f"{ollama_url}/api/tags")
            tags_resp.raise_for_status()
            tags_data = tags_resp.json()
            available_models = [
                str(m.get("name", "")) for m in tags_data.get("models", []) if m.get("name")
            ]

            loaded_models: list[str] = []
            try:
                ps_resp = client.get(f"{ollama_url}/api/ps")
                if ps_resp.status_code == 200:
                    ps_data = ps_resp.json()
                    loaded_models = [
                        str(m.get("name", "")) for m in ps_data.get("models", []) if m.get("name")
                    ]
            except Exception:
                loaded_models = []

        gemma_models = _sort_gemma_models(available_models)
        active_model = configured_model
        if active_model not in available_models and gemma_models:
            active_model = gemma_models[0]

        is_loaded = any(
            m == active_model or m.split(":")[0] == active_model.split(":")[0]
            for m in loaded_models
        )
        is_cloud = "cloud" in active_model.lower()

        if is_loaded:
            status_label = "loaded"
            message = f"{active_model} is currently loaded in Ollama memory. Click Sleep/Unload anytime."
        elif is_cloud and active_model in available_models:
            status_label = "cloud_ready"
            message = f"Ollama ready with cloud model {active_model} (zero local VRAM, wake-on-demand)."
        else:
            status_label = "sleeping"
            ka_hint = "unloads immediately after each reply" if keep_alive == "0" else f"keep_alive={keep_alive}"
            message = f"Gemma is sleeping (0 idle RAM). Will wake {active_model} only when you trigger AI ({ka_hint})."

        return {
            "reachable": True,
            "provider": provider,
            "configured_model": active_model,
            "available_models": available_models,
            "gemma_models": gemma_models,
            "loaded_models": loaded_models,
            "keep_alive": keep_alive,
            "status_label": status_label,
            "message": message,
        }
    except Exception:
        local_manifests = discover_local_ollama_manifests()
        local_gemmas = _sort_gemma_models(local_manifests)
        if local_gemmas:
            hint_model = local_gemmas[0]
            msg = (
                f"Ollama is stopped (detected local model: {hint_model}). "
                "Start Ollama when you want to wake Gemma — core app works 100% offline."
            )
        else:
            msg = (
                "Ollama is stopped or unreachable. "
                "Start Ollama when you want to wake Gemma — core app works 100% offline."
            )
        return {
            "reachable": False,
            "provider": provider,
            "configured_model": configured_model,
            "available_models": local_manifests,
            "gemma_models": local_gemmas,
            "loaded_models": [],
            "keep_alive": keep_alive,
            "status_label": "offline",
            "message": msg,
        }


def unload_gemma(settings: dict[str, Any]) -> dict[str, Any]:
    """Explicitly instruct Ollama to unload the configured model from RAM/VRAM via keep_alive=0."""
    provider = str(settings.get("llm_provider", "ollama"))
    model = str(settings.get("model", "gemma4:31b-cloud"))
    if provider != "ollama":
        return {
            "unloaded": True,
            "message": "Remote OpenAI-compatible provider manages memory server-side.",
        }

    ollama_url = str(settings.get("ollama_url", "http://127.0.0.1:11434")).strip().rstrip("/")
    try:
        with httpx.Client(timeout=3.0) as client:
            resp = client.post(
                f"{ollama_url}/api/generate",
                json={"model": model, "prompt": "", "keep_alive": 0, "stream": False},
            )
            if resp.status_code < 400:
                return {
                    "unloaded": True,
                    "message": f"Gemma ({model}) put to sleep (keep_alive=0).",
                }
            if "cloud" in model.lower():
                return {
                    "unloaded": False,
                    "message": f"{model} runs via Ollama Cloud — no local RAM/VRAM to unload.",
                }
            return {
                "unloaded": False,
                "message": f"Ollama returned HTTP {resp.status_code} while unloading {model}.",
            }
    except Exception:
        return {
            "unloaded": False,
            "message": "Ollama is not running — nothing loaded in memory.",
        }


# ---------------------------------------------------------------------------
# LLM call & JSON extraction
# ---------------------------------------------------------------------------

def _extract_json(raw_text: str) -> dict[str, Any]:
    text = raw_text.strip()
    # Strip markdown code fences if present
    fence_match = re.search(r"```(?:json)?\s*([\s\S]*?)```", text, flags=re.IGNORECASE)
    if fence_match:
        text = fence_match.group(1).strip()
    try:
        parsed = json.loads(text)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass

    # Fallback: locate outermost JSON object
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end != -1 and end > start:
        parsed = json.loads(text[start : end + 1])
        if isinstance(parsed, dict):
            return parsed
    raise ValueError("LLM response did not contain a valid JSON object")


def _call_llm(
    settings: dict[str, Any],
    system_prompt: str,
    user_prompt: str,
    expect_json: bool = True,
    history: list[dict[str, str]] | None = None,
) -> tuple[str, str]:
    """Call Ollama (/api/chat with keep_alive) or OpenAI-compatible endpoint. Returns (content, model_used)."""
    provider = str(settings.get("llm_provider", "ollama"))
    model = str(settings.get("model", "gemma4:31b-cloud"))

    messages: list[dict[str, str]] = [{"role": "system", "content": system_prompt}]
    if history:
        for msg in history[-8:]:
            role = msg.get("role", "user")
            content = str(msg.get("content", "")).strip()
            if role in ("user", "assistant") and content:
                messages.append({"role": role, "content": content})
    messages.append({"role": "user", "content": user_prompt})

    if provider == "openai_compat":
        base_url = str(settings.get("openai_base_url", "")).strip().rstrip("/")
        api_key = str(settings.get("openai_api_key", "")).strip()
        if not base_url:
            raise RuntimeError("OpenAI-compatible base URL is not configured")
        headers = {"Content-Type": "application/json"}
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"
        payload: dict[str, Any] = {
            "model": model,
            "messages": messages,
            "temperature": 0.25,
        }
        if expect_json:
            payload["response_format"] = {"type": "json_object"}
        with httpx.Client(timeout=45.0) as client:
            resp = client.post(f"{base_url}/chat/completions", headers=headers, json=payload)
            resp.raise_for_status()
            data = resp.json()
            content = data["choices"][0]["message"]["content"]
            return str(content), model

    # Ollama
    ollama_url = str(settings.get("ollama_url", "http://127.0.0.1:11434")).strip().rstrip("/")
    keep_alive = _resolve_keep_alive(settings.get("keep_alive", "0"))
    payload = {
        "model": model,
        "messages": messages,
        "stream": False,
        "keep_alive": keep_alive,
        "options": {"temperature": 0.25},
    }
    if expect_json:
        payload["format"] = "json"

    with httpx.Client(timeout=60.0) as client:
        resp = client.post(f"{ollama_url}/api/chat", json=payload)
        resp.raise_for_status()
        data = resp.json()
        content = data.get("message", {}).get("content", "")
        return str(content), model


def _compact_schedule_summary(blocks: list[dict[str, Any]]) -> str:
    by_day: dict[int, list[str]] = {d: [] for d in range(7)}
    for b in sorted(blocks, key=lambda x: (x["day_of_week"], x["slot_index"])):
        flags = []
        if b.get("is_flexible"):
            flags.append("flex")
        if b.get("is_kitchen_override"):
            flags.append("kitchen")
        flag_str = f"[{','.join(flags)}]" if flags else ""
        by_day[b["day_of_week"]].append(
            f"s{b['slot_index']}({b['start_time']}-{b['end_time']}):{b['label']}({b['category_slug']}){flag_str}"
        )
    lines = [f"{DAYS[d]}(d={d}): " + "; ".join(by_day[d]) for d in range(7)]
    return "\n".join(lines)


def _compact_tasks_summary(tasks: list[dict[str, Any]]) -> str:
    open_tasks = [t for t in tasks if t.get("status") != "done"][:15]
    if not open_tasks:
        return "No open tasks."
    lines = []
    for t in open_tasks:
        due = t.get("due_date") or "no-due"
        sched = (
            f"{DAYS[t['scheduled_day']]} s{t['scheduled_slot']}"
            if t.get("scheduled_day") is not None and t.get("scheduled_slot") is not None
            else "unscheduled"
        )
        lines.append(
            f"- [{t['priority']}|{t['status']}|{t['category_slug']}] {t['title']} ({t['estimate_minutes']}m, due:{due}, {sched})"
        )
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# Validation helpers
# ---------------------------------------------------------------------------

def _clamp_day(val: Any) -> int | None:
    if val is None:
        return None
    try:
        iv = int(val)
        return iv if 0 <= iv <= 6 else None
    except (TypeError, ValueError):
        return None


def _clamp_slot(val: Any) -> int | None:
    if val is None:
        return None
    try:
        iv = int(val)
        return iv if 0 <= iv <= 11 else None
    except (TypeError, ValueError):
        return None


def _valid_category(val: Any, default: str = "study") -> str:
    slug = str(val or "").strip().lower()
    return slug if slug in VALID_CATEGORY_SLUGS else default


def _valid_priority(val: Any, default: str = "medium") -> str:
    p = str(val or "").strip().lower()
    return p if p in _PRIORITY_VALUES else default


# ---------------------------------------------------------------------------
# 1. Capture (Brain Dump -> Structured Scheduled Tasks)
# ---------------------------------------------------------------------------

def _infer_category(clause: str) -> str:
    lower = clause.lower()
    best_slug = "study"
    best_score = 0
    for slug, keywords in _CATEGORY_KEYWORDS.items():
        score = 0
        for kw in keywords:
            if re.search(rf"\b{re.escape(kw)}\b", lower):
                score += 2 if len(kw) >= 4 else 1
        if score > best_score:
            best_score = score
            best_slug = slug
    return best_slug


def _infer_priority(clause: str) -> str:
    lower = clause.lower()
    if any(w in lower for w in ("urgent", "asap", "immediately", "critical", "tonight", "overdue")):
        return "urgent"
    if any(w in lower for w in ("today", "tomorrow", "important", "deadline", "must", "finish", "submit", "ship")):
        return "high"
    if any(w in lower for w in ("someday", "maybe", "later", "nice to have", "optional", "low priority")):
        return "low"
    return "medium"


def _infer_estimate(clause: str, category_slug: str) -> int:
    lower = clause.lower()
    h_match = re.search(r"(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\b", lower)
    if h_match:
        return max(15, min(240, int(round(float(h_match.group(1)) * 60))))
    m_match = re.search(r"(\d+)\s*(?:m|min|mins|minute|minutes)\b", lower)
    if m_match:
        return max(15, min(240, int(m_match.group(1))))
    defaults = {
        "study": 90,
        "dfn-dev": 120,
        "dfn-founder": 60,
        "fyp": 60,
        "career": 60,
        "competitions": 60,
        "asc": 60,
        "reading": 45,
        "kitchen": 90,
        "buffer": 45,
    }
    return defaults.get(category_slug, 60)


def _infer_due_date(clause: str) -> str | None:
    lower = clause.lower()
    today = date.today()
    iso_match = re.search(r"\b(20\d{2}-\d{2}-\d{2})\b", clause)
    if iso_match:
        return iso_match.group(1)
    if "today" in lower or "tonight" in lower:
        return today.isoformat()
    if "tomorrow" in lower:
        return (today + timedelta(days=1)).isoformat()
    for name, idx in _DAY_NAME_MAP.items():
        if re.search(rf"\b(?:by|on|next|this)?\s*{name}\b", lower):
            delta = (idx - today.weekday()) % 7
            if delta == 0:
                delta = 7
            return (today + timedelta(days=delta)).isoformat()
    return None


def _pick_best_slot(
    category_slug: str,
    blocks: list[dict[str, Any]],
    used_slots: set[tuple[int, int]],
    preferred_day: int | None = None,
) -> tuple[int, int, str]:
    today_wd = date.today().weekday()
    # Order days starting from today forward through the week
    day_order = [(today_wd + offset) % 7 for offset in range(7)]
    if preferred_day is not None and 0 <= preferred_day <= 6:
        day_order = [preferred_day] + [d for d in day_order if d != preferred_day]

    by_day_slot = {(b["day_of_week"], b["slot_index"]): b for b in blocks}

    # Pass 1: exact matching category not yet assigned in this batch
    for d in day_order:
        for s in range(12):
            blk = by_day_slot.get((d, s))
            if blk and blk["category_slug"] == category_slug and (d, s) not in used_slots:
                return d, s, f"Matches your {DAYS[d]} {blk['start_time']}–{blk['end_time']} {blk['label']} block."

    # Pass 2: exact matching category even if shared
    for d in day_order:
        for s in range(12):
            blk = by_day_slot.get((d, s))
            if blk and blk["category_slug"] == category_slug:
                return d, s, f"Scheduled in your {DAYS[d]} {blk['start_time']}–{blk['end_time']} {blk['label']} block."

    # Pass 3: buffer or free block
    for d in day_order:
        for s in range(12):
            blk = by_day_slot.get((d, s))
            if blk and (blk["category_slug"] == "buffer" or blk["label"] == "Free") and (d, s) not in used_slots:
                return d, s, f"Placed in open {DAYS[d]} {blk['start_time']}–{blk['end_time']} {blk['label']} window."

    return today_wd, 5, f"Defaulted to {DAYS[today_wd]} 17:00–18:00 buffer window."


def _fallback_capture(text: str, blocks: list[dict[str, Any]]) -> dict[str, Any]:
    raw_parts = re.split(r"[\n;]+|(?:\s+-\s+)|(?:,\s+(?:also|and then|then)\s+)|\s+and\s+(?=[a-zA-Z])", text.strip())
    clauses = [re.sub(r"^[\-\*\d\.\)\s]+", "", p).strip() for p in raw_parts if p.strip()]
    if not clauses:
        clauses = [text.strip() or "Review weekly priorities"]

    proposed_tasks: list[dict[str, Any]] = []
    used_slots: set[tuple[int, int]] = set()

    for clause in clauses[:8]:
        cat = _infer_category(clause)
        prio = _infer_priority(clause)
        est = _infer_estimate(clause, cat)
        due = _infer_due_date(clause)
        pref_day = None
        for name, idx in _DAY_NAME_MAP.items():
            if re.search(rf"\b{name}\b", clause.lower()):
                pref_day = idx
                break
        day, slot, reason = _pick_best_slot(cat, blocks, used_slots, preferred_day=pref_day)
        used_slots.add((day, slot))
        title = clause[0].upper() + clause[1:] if len(clause) > 1 else clause.upper()
        proposed_tasks.append(
            {
                "title": title[:160],
                "category_slug": cat,
                "priority": prio,
                "estimate_minutes": est,
                "due_date": due,
                "scheduled_day": day,
                "scheduled_slot": slot,
                "reason": reason,
            }
        )

    return {
        "summary": f"Parsed {len(proposed_tasks)} actionable task(s) offline and matched each to an upcoming timetable block.",
        "proposed_tasks": proposed_tasks,
    }


def run_capture(
    text: str,
    use_llm: bool,
    blocks: list[dict[str, Any]],
    tasks: list[dict[str, Any]],
    settings: dict[str, Any],
) -> dict[str, Any]:
    t0 = time.perf_counter()
    configured_model = str(settings.get("model", "gemma4:31b-cloud"))

    if use_llm:
        system_prompt = (
            "You are Cadence, a crisp personal productivity assistant. "
            "Convert the user's brain dump into structured, actionable tasks matched to their weekly timetable. "
            f"Valid category_slug values: {sorted(VALID_CATEGORY_SLUGS)}. "
            "Valid priority values: low, medium, high, urgent. "
            "day_of_week is 0..6 (Mon=0..Sun=6), slot_index is 0..11. "
            "Respond ONLY with valid JSON matching: "
            '{"summary": string, "proposed_tasks": [{"title": string, "category_slug": string, '
            '"priority": string, "estimate_minutes": int, "due_date": "YYYY-MM-DD"|null, '
            '"scheduled_day": int|null, "scheduled_slot": int|null, "reason": string}]}.'
        )
        user_prompt = (
            f"Today is {date.today().isoformat()} ({DAY_FULL_NAMES[date.today().weekday()]}).\n"
            f"TIMETABLE:\n{_compact_schedule_summary(blocks)}\n\n"
            f"EXISTING OPEN TASKS:\n{_compact_tasks_summary(tasks)}\n\n"
            f"USER BRAIN DUMP:\n{text}"
        )
        try:
            raw, model_used = _call_llm(settings, system_prompt, user_prompt, expect_json=True)
            parsed = _extract_json(raw)
            raw_tasks = parsed.get("proposed_tasks", [])
            validated: list[dict[str, Any]] = []
            for item in raw_tasks:
                if not isinstance(item, dict) or not str(item.get("title", "")).strip():
                    continue
                cat = _valid_category(item.get("category_slug"), _infer_category(str(item.get("title", ""))))
                est_raw = item.get("estimate_minutes", 60)
                try:
                    est = max(15, min(360, int(est_raw)))
                except (TypeError, ValueError):
                    est = 60
                due = item.get("due_date")
                if due is not None and not re.match(r"^20\d{2}-\d{2}-\d{2}$", str(due)):
                    due = None
                validated.append(
                    {
                        "title": str(item["title"]).strip()[:160],
                        "category_slug": cat,
                        "priority": _valid_priority(item.get("priority")),
                        "estimate_minutes": est,
                        "due_date": due,
                        "scheduled_day": _clamp_day(item.get("scheduled_day")),
                        "scheduled_slot": _clamp_slot(item.get("scheduled_slot")),
                        "reason": str(item.get("reason", "Matched to your timetable by Gemma.")).strip(),
                    }
                )
            if validated:
                latency_ms = int((time.perf_counter() - t0) * 1000)
                return {
                    "used_llm": True,
                    "model": model_used,
                    "latency_ms": latency_ms,
                    "summary": str(parsed.get("summary", f"Extracted {len(validated)} task(s) with Gemma.")).strip(),
                    "proposed_tasks": validated,
                }
        except Exception:
            pass

    fallback = _fallback_capture(text, blocks)
    latency_ms = int((time.perf_counter() - t0) * 1000)
    note = " (Gemma offline — used local deterministic parser)" if use_llm else ""
    return {
        "used_llm": False,
        "model": "local-fallback" if not use_llm else configured_model,
        "latency_ms": latency_ms,
        "summary": fallback["summary"] + note,
        "proposed_tasks": fallback["proposed_tasks"],
    }


# ---------------------------------------------------------------------------
# 2. Rebalance (Kitchen Mode & Flexible Weekend Rebalancing)
# ---------------------------------------------------------------------------

def _hour_to_24(hour: int, meridiem: str | None, other_hour: int | None = None, other_meridiem: str | None = None) -> int:
    if meridiem:
        m = meridiem.lower()
        if m == "pm" and hour < 12:
            return hour + 12
        if m == "am" and hour == 12:
            return 0
        return hour
    # No explicit meridiem on start hour: infer from end meridiem or timetable range (9..24)
    if other_meridiem and other_meridiem.lower() == "pm":
        if hour < 9:
            return hour + 12
        if other_hour is not None and hour <= other_hour and hour < 12:
            # e.g., "2-5pm" -> 2pm..5pm; "12-4pm" -> 12..16
            return hour + 12 if hour < 12 else 12
    if hour < 9:
        return hour + 12
    return hour


def _slots_covering_hours(start_h: int, end_h: int) -> list[int]:
    if end_h <= start_h:
        end_h = start_h + 2
    matched: list[int] = []
    for slot in SLOTS:
        s_h = int(slot["start_time"].split(":")[0])
        e_h = int(slot["end_time"].split(":")[0])
        if s_h < end_h and e_h > start_h:
            matched.append(slot["slot_index"])
    return matched


def _parse_windows_from_instruction(instruction: str) -> list[tuple[int, int]]:
    """Parse day + time ranges like 'Fri 2-5pm, Sat 12-4pm' or 'Sunday afternoon' into (day, slot_index) pairs."""
    windows: list[tuple[int, int]] = []
    seen: set[tuple[int, int]] = set()
    text = instruction.lower()

    day_pattern = r"(monday|mon|tuesday|tues|tue|wednesday|wed|thursday|thurs|thur|thu|friday|fri|saturday|sat|sunday|sun)"
    # Pattern 1: Day HH(:00)?(am|pm)? - HH(:00)?(am|pm)?
    range_regex = re.compile(
        rf"\b{day_pattern}\b[^,\n;]{{0,15}}?(\d{{1,2}})(?::\d{{2}})?\s*(am|pm)?\s*(?:-|to|–|—)\s*(\d{{1,2}})(?::\d{{2}})?\s*(am|pm)?",
        re.IGNORECASE,
    )
    for match in range_regex.finditer(text):
        day_idx = _DAY_NAME_MAP[match.group(1).lower()]
        h1_raw = int(match.group(2))
        m1 = match.group(3)
        h2_raw = int(match.group(4))
        m2 = match.group(5)
        h2 = _hour_to_24(h2_raw, m2)
        h1 = _hour_to_24(h1_raw, m1, other_hour=h2_raw, other_meridiem=m2)
        if h2 <= h1 and h2 <= 12:
            h2 += 12
        for s_idx in _slots_covering_hours(h1, h2):
            if (day_idx, s_idx) not in seen:
                seen.add((day_idx, s_idx))
                windows.append((day_idx, s_idx))

    # Pattern 2: Day morning / afternoon / evening if no numeric range matched for that day
    period_regex = re.compile(rf"\b{day_pattern}\b\s+(morning|afternoon|evening|midday)", re.IGNORECASE)
    period_slots = {
        "morning": [0],
        "midday": [1, 2],
        "afternoon": [3, 4],
        "evening": [6, 8],
    }
    for match in period_regex.finditer(text):
        day_idx = _DAY_NAME_MAP[match.group(1).lower()]
        period = match.group(2).lower()
        for s_idx in period_slots[period]:
            if (day_idx, s_idx) not in seen:
                seen.add((day_idx, s_idx))
                windows.append((day_idx, s_idx))

    return windows


def _fallback_rebalance(
    instruction: str,
    kitchen_windows: list[dict[str, int]] | None,
    blocks: list[dict[str, Any]],
) -> dict[str, Any]:
    by_key = {(b["day_of_week"], b["slot_index"]): b for b in blocks}

    target_pairs: list[tuple[int, int]] = []
    if kitchen_windows:
        for w in kitchen_windows:
            d = _clamp_day(w.get("day_of_week"))
            s = _clamp_slot(w.get("slot_index"))
            if d is not None and s is not None and (d, s) not in target_pairs:
                target_pairs.append((d, s))
    else:
        target_pairs = _parse_windows_from_instruction(instruction)

    # Default kitchen duty sample if user simply wrote e.g. "Activate weekend kitchen mode"
    if not target_pairs:
        target_pairs = [(4, 3), (4, 4), (5, 1), (5, 2), (5, 3)]

    proposed_changes: list[dict[str, Any]] = []
    occupied_targets: set[tuple[int, int]] = set(target_pairs)
    displaced: list[dict[str, Any]] = []

    for d, s in target_pairs:
        cur = by_key.get((d, s))
        if not cur:
            continue
        if cur["category_slug"] in _PROTECTED_CATEGORIES:
            displaced.append(cur)
        proposed_changes.append(
            {
                "day_of_week": d,
                "slot_index": s,
                "current_label": cur["label"],
                "new_label": "Kitchen Duty",
                "new_category_slug": "kitchen",
                "notes": f"Kitchen shift ({DAYS[d]} {cur['start_time']}–{cur['end_time']}); previously {cur['label']}.",
                "is_kitchen_override": True,
                "reason": f"Requested Kitchen Duty on {DAYS[d]} {cur['start_time']}–{cur['end_time']}.",
            }
        )

    # Find candidate recovery slots (prefer Free -> Buffer -> Outing -> Fun -> Rest -> Chores, weekend/flex first)
    label_rank = {"Free": 0, "Buffer": 1, "Outing": 2, "Fun": 3, "Rest": 4, "Chores": 5}
    candidates = [
        b
        for b in blocks
        if (b["day_of_week"], b["slot_index"]) not in occupied_targets
        and (b["label"] in label_rank or b["category_slug"] == "buffer")
        and b["category_slug"] not in ("meals", "kitchen")
    ]
    candidates.sort(
        key=lambda b: (
            label_rank.get(b["label"], 6),
            0 if b["is_flexible"] else 1,
            b["day_of_week"],
            b["slot_index"],
        )
    )

    relocated_notes: list[str] = []
    # Prioritize FYP, DFN - Dev Mode, Study, ASC first
    prio_order = {"fyp": 0, "dfn-dev": 1, "study": 2, "asc": 3, "dfn-founder": 4, "career": 5, "competitions": 6}
    displaced.sort(key=lambda b: prio_order.get(b["category_slug"], 9))

    for disp in displaced:
        if not candidates:
            break
        # Try to pick a candidate with matching or decent duration
        chosen_idx = 0
        for idx, cand in enumerate(candidates):
            if cand["duration_minutes"] >= disp["duration_minutes"]:
                chosen_idx = idx
                break
        dest = candidates.pop(chosen_idx)
        occupied_targets.add((dest["day_of_week"], dest["slot_index"]))

        orig_str = f"{DAYS[disp['day_of_week']]} {disp['start_time']}–{disp['end_time']}"
        dest_str = f"{DAYS[dest['day_of_week']]} {dest['start_time']}–{dest['end_time']}"
        proposed_changes.append(
            {
                "day_of_week": dest["day_of_week"],
                "slot_index": dest["slot_index"],
                "current_label": dest["label"],
                "new_label": disp["label"],
                "new_category_slug": disp["category_slug"],
                "notes": f"Relocated from {orig_str} due to Kitchen Duty.",
                "is_kitchen_override": False,
                "reason": f"Protects {disp['label']} displaced from {orig_str} by using open {dest['label']} slot.",
            }
        )
        relocated_notes.append(f"{disp['label']} ({orig_str} → {dest_str})")

    kitchen_count = len(target_pairs)
    reloc_count = len(relocated_notes)
    summary = (
        f"Proposed {kitchen_count} Kitchen Duty block(s) and {reloc_count} protective relocation(s)."
    )
    if relocated_notes:
        rationale = (
            "Converted requested shifts to Kitchen Duty while protecting core deep-work commitments: "
            + "; ".join(relocated_notes)
            + "."
        )
    else:
        rationale = (
            "Converted requested shifts to Kitchen Duty. No high-priority core blocks needed relocation."
        )

    return {
        "summary": summary,
        "rationale": rationale,
        "proposed_changes": proposed_changes,
    }


def run_rebalance(
    instruction: str,
    kitchen_windows: list[dict[str, int]] | None,
    use_llm: bool,
    blocks: list[dict[str, Any]],
    tasks: list[dict[str, Any]],
    settings: dict[str, Any],
) -> dict[str, Any]:
    t0 = time.perf_counter()
    configured_model = str(settings.get("model", "gemma4:31b-cloud"))
    by_key = {(b["day_of_week"], b["slot_index"]): b for b in blocks}

    if use_llm:
        system_prompt = (
            "You are Cadence, a weekly timetable rebalancer specializing in Weekend Kitchen Mode. "
            "Mon–Thu (days 0..3) are sacred core days unless explicitly requested; Fri–Sun (days 4..6) are flexible. "
            "Never remove Meals or Church unless explicitly told. Protect FYP, DFN - Dev Mode, Study, and ASC by relocating displaced blocks into Free, Buffer, Outing, or Fun slots. "
            f"Valid category_slug values: {sorted(VALID_CATEGORY_SLUGS)}. "
            "day_of_week is 0..6 (Mon=0..Sun=6), slot_index is 0..11. "
            "Respond ONLY with valid JSON matching: "
            '{"summary": string, "rationale": string, "proposed_changes": [{"day_of_week": int, "slot_index": int, '
            '"new_label": string, "new_category_slug": string, "notes": string, "is_kitchen_override": bool, "reason": string}]}.'
        )
        kw_str = json.dumps(kitchen_windows) if kitchen_windows else "none specified explicitly"
        user_prompt = (
            f"CURRENT TIMETABLE:\n{_compact_schedule_summary(blocks)}\n\n"
            f"OPEN TASKS:\n{_compact_tasks_summary(tasks)}\n\n"
            f"KITCHEN WINDOWS: {kw_str}\n"
            f"INSTRUCTION: {instruction}"
        )
        try:
            raw, model_used = _call_llm(settings, system_prompt, user_prompt, expect_json=True)
            parsed = _extract_json(raw)
            raw_changes = parsed.get("proposed_changes", [])
            validated: list[dict[str, Any]] = []
            seen: set[tuple[int, int]] = set()
            for ch in raw_changes:
                if not isinstance(ch, dict):
                    continue
                d = _clamp_day(ch.get("day_of_week"))
                s = _clamp_slot(ch.get("slot_index"))
                if d is None or s is None or (d, s) in seen:
                    continue
                cur = by_key.get((d, s))
                if not cur:
                    continue
                cat = _valid_category(ch.get("new_category_slug"), "")
                if not cat:
                    continue
                new_label = str(ch.get("new_label", "")).strip() or CATEGORY_BY_SLUG[cat]["name"]
                seen.add((d, s))
                validated.append(
                    {
                        "day_of_week": d,
                        "slot_index": s,
                        "current_label": cur["label"],
                        "new_label": new_label,
                        "new_category_slug": cat,
                        "notes": str(ch.get("notes", "")).strip(),
                        "is_kitchen_override": bool(ch.get("is_kitchen_override", cat == "kitchen")),
                        "reason": str(ch.get("reason", "Proposed by Gemma rebalance.")).strip(),
                    }
                )
            if validated:
                latency_ms = int((time.perf_counter() - t0) * 1000)
                return {
                    "used_llm": True,
                    "model": model_used,
                    "latency_ms": latency_ms,
                    "summary": str(parsed.get("summary", f"Proposed {len(validated)} timetable updates.")).strip(),
                    "rationale": str(parsed.get("rationale", "Balanced schedule while protecting core work.")).strip(),
                    "proposed_changes": validated,
                }
        except Exception:
            pass

    fallback = _fallback_rebalance(instruction, kitchen_windows, blocks)
    latency_ms = int((time.perf_counter() - t0) * 1000)
    note = " (Gemma offline — used local rebalance planner)" if use_llm else ""
    return {
        "used_llm": False,
        "model": "local-fallback" if not use_llm else configured_model,
        "latency_ms": latency_ms,
        "summary": fallback["summary"] + note,
        "rationale": fallback["rationale"],
        "proposed_changes": fallback["proposed_changes"],
    }


# ---------------------------------------------------------------------------
# 3. Briefing (Morning / Evening / Weekly)
# ---------------------------------------------------------------------------

def _fallback_briefing(
    kind: str,
    blocks: list[dict[str, Any]],
    tasks: list[dict[str, Any]],
    sessions: list[dict[str, Any]],
    checkins: list[dict[str, Any]],
    analytics: dict[str, Any],
) -> dict[str, Any]:
    today = date.today()
    today_iso = today.isoformat()
    wd = today.weekday()
    day_name = DAY_FULL_NAMES[wd]

    today_blocks = sorted(
        [b for b in blocks if b["day_of_week"] == wd],
        key=lambda b: b["slot_index"],
    )
    productive_today = [b for b in today_blocks if b["category_slug"] not in ("meals", "personal")]
    open_tasks = [t for t in tasks if t["status"] != "done"]
    done_tasks = [t for t in tasks if t["status"] == "done"]
    overdue = [t for t in open_tasks if t.get("due_date") and t["due_date"] < today_iso]
    due_soon = [
        t for t in open_tasks
        if t.get("due_date") and today_iso <= t["due_date"] <= (today + timedelta(days=2)).isoformat()
    ]
    today_sessions = [s for s in sessions if str(s["started_at"]).startswith(today_iso)]
    today_focus_min = sum(int(s["duration_minutes"]) for s in today_sessions)
    today_checkin = next((c for c in checkins if c["date"] == today_iso), None)

    priorities: list[str] = []
    for t in sorted(
        open_tasks,
        key=lambda x: ({"urgent": 0, "high": 1, "medium": 2, "low": 3}.get(x["priority"], 2), x["id"]),
    )[:3]:
        cat_name = CATEGORY_BY_SLUG.get(t["category_slug"], {}).get("name", t["category_slug"])
        priorities.append(f"[{cat_name}] {t['title']} ({t['estimate_minutes']}m, {t['priority']})")
    if not priorities:
        priorities = [
            f"Protect {b['start_time']}–{b['end_time']} {b['label']}" for b in productive_today[:3]
        ]
    if not priorities:
        priorities = [
            "Your week is currently open — import a schedule or add your top focus block for today."
        ]

    warnings: list[str] = []
    if overdue:
        warnings.append(f"{len(overdue)} overdue task(s): {overdue[0]['title']}.")
    if due_soon:
        warnings.append(f"{len(due_soon)} task(s) due within 48 hours.")
    kitchen_today = [b for b in today_blocks if b["is_kitchen_override"] or b["category_slug"] == "kitchen"]
    if kitchen_today:
        warnings.append(f"Kitchen Duty active today ({len(kitchen_today)} block(s)) — keep energy paced.")
    if today_checkin and today_checkin.get("energy", 3) <= 2:
        warnings.append("Logged low energy today — front-load one high-leverage block and protect rest.")
    if not warnings:
        warnings.append("No urgent schedule conflicts detected — stay steady on your planned blocks.")

    micro_adjustments: list[str] = []
    if kind == "morning":
        title = f"{day_name} Morning Launchpad"
        first_focus = productive_today[0] if productive_today else today_blocks[0]
        summary = (
            f"You have {len(productive_today)} focus blocks planned for {day_name} "
            f"({round(sum(b['duration_minutes'] for b in productive_today)/60, 1)}h) and {len(open_tasks)} open task(s). "
            f"Lead with {first_focus['start_time']}–{first_focus['end_time']} {first_focus['label']}."
        )
        micro_adjustments = [
            "Start a 50/10 focus timer on your very first Study or DFN block to build early momentum.",
            "Keep your 17:00–18:00 Buffer open for spillover rather than overbooking afternoon blocks.",
            "Log a quick energy & top-priority check-in before noon.",
        ]
    elif kind == "evening":
        title = f"{day_name} Evening Debrief"
        summary = (
            f"Logged {today_focus_min} min across {len(today_sessions)} focus session(s) today "
            f"(streak: {analytics.get('current_streak_days', 0)}d). "
            f"{len(done_tasks)} total task(s) completed, {len(open_tasks)} remaining."
        )
        micro_adjustments = [
            "Use your 20:00–21:00 DFN - Founder Mode slot to close one strategic decision, not low-value admin.",
            "Capture any loose thoughts into Quick Capture before your 23:00 Reading wind-down.",
            "Record today's wins and blockers in Daily Check-in to lock in tomorrow's start.",
        ]
    else:
        title = "Weekly Cadence Review"
        total_actual = analytics.get("total_actual_hours", 0.0)
        adherence = analytics.get("adherence_pct", 0.0)
        summary = (
            f"Weekly blueprint totals {analytics.get('total_planned_hours', 105.0)}h "
            f"({analytics.get('core_hours', 60.0)}h Mon–Thu core, {analytics.get('flexible_hours', 45.0)}h Fri–Sun flexible). "
            f"Logged {total_actual}h of tracked focus in the last 7 days ({adherence}% adherence)."
        )
        micro_adjustments = [
            "Review Fri–Sun flexible slots during Sunday 17:00–18:00 Planning and pre-apply Kitchen Mode if needed.",
            "Audit any open tasks sitting unscheduled and slot them into matching Study, DFN, or FYP blocks.",
            "Keep Mon–Thu Study (09:00–12:00) and DFN - Dev Mode (14:00–16:00) protected from context switching.",
        ]

    return {
        "title": title,
        "summary": summary,
        "priorities": priorities,
        "warnings": warnings,
        "micro_adjustments": micro_adjustments,
    }


def run_briefing(
    kind: str,
    use_llm: bool,
    blocks: list[dict[str, Any]],
    tasks: list[dict[str, Any]],
    sessions: list[dict[str, Any]],
    checkins: list[dict[str, Any]],
    analytics: dict[str, Any],
    settings: dict[str, Any],
) -> dict[str, Any]:
    t0 = time.perf_counter()
    configured_model = str(settings.get("model", "gemma4:31b-cloud"))
    safe_kind = kind if kind in ("morning", "evening", "weekly") else "morning"

    if use_llm:
        system_prompt = (
            f"You are Cadence, generating a crisp, actionable {safe_kind} productivity briefing grounded strictly in the user's real data. "
            "Be concrete, encouraging, and concise. Respond ONLY with valid JSON matching: "
            '{"title": string, "summary": string, "priorities": [string], "warnings": [string], "micro_adjustments": [string]}.'
        )
        today = date.today()
        user_prompt = (
            f"TODAY: {today.isoformat()} ({DAY_FULL_NAMES[today.weekday()]})\n"
            f"BRIEFING KIND: {safe_kind}\n"
            f"TIMETABLE:\n{_compact_schedule_summary(blocks)}\n\n"
            f"OPEN TASKS:\n{_compact_tasks_summary(tasks)}\n\n"
            f"ANALYTICS SUMMARY: {json.dumps(analytics)}\n"
            f"RECENT CHECK-INS: {json.dumps(checkins[:3])}"
        )
        try:
            raw, model_used = _call_llm(settings, system_prompt, user_prompt, expect_json=True)
            parsed = _extract_json(raw)
            title = str(parsed.get("title", "")).strip()
            summary = str(parsed.get("summary", "")).strip()
            if title and summary:
                latency_ms = int((time.perf_counter() - t0) * 1000)
                return {
                    "used_llm": True,
                    "model": model_used,
                    "latency_ms": latency_ms,
                    "title": title,
                    "summary": summary,
                    "priorities": [str(x) for x in parsed.get("priorities", [])[:5]],
                    "warnings": [str(x) for x in parsed.get("warnings", [])[:4]],
                    "micro_adjustments": [str(x) for x in parsed.get("micro_adjustments", [])[:4]],
                }
        except Exception:
            pass

    fallback = _fallback_briefing(safe_kind, blocks, tasks, sessions, checkins, analytics)
    latency_ms = int((time.perf_counter() - t0) * 1000)
    note = " (Gemma offline — generated from live local telemetry)" if use_llm else ""
    return {
        "used_llm": False,
        "model": "local-fallback" if not use_llm else configured_model,
        "latency_ms": latency_ms,
        "title": fallback["title"],
        "summary": fallback["summary"] + note,
        "priorities": fallback["priorities"],
        "warnings": fallback["warnings"],
        "micro_adjustments": fallback["micro_adjustments"],
    }


# ---------------------------------------------------------------------------
# 4. Chat Assistant
# ---------------------------------------------------------------------------

def _fallback_chat(
    message: str,
    blocks: list[dict[str, Any]],
    tasks: list[dict[str, Any]],
    analytics: dict[str, Any],
) -> dict[str, Any]:
    lower = message.lower()
    today_wd = date.today().weekday()

    # Check if asking about kitchen/rebalancing
    if any(w in lower for w in ("kitchen", "rebalance", "shift", "reschedule", "move")):
        rebal = _fallback_rebalance(message, None, blocks)
        return {
            "reply": (
                f"{rebal['summary']} {rebal['rationale']} "
                "You can review and apply these changes directly, or wake Gemma for custom multi-day trade-offs."
            ),
            "proposed_changes": rebal["proposed_changes"],
            "proposed_tasks": [],
        }

    # Check if asking about a specific day or today's schedule
    mentioned_day = None
    for name, idx in _DAY_NAME_MAP.items():
        if re.search(rf"\b{name}\b", lower):
            mentioned_day = idx
            break
    if mentioned_day is not None or any(w in lower for w in ("today", "schedule", "timetable", "next block", "what now")):
        d = mentioned_day if mentioned_day is not None else today_wd
        day_blocks = sorted([b for b in blocks if b["day_of_week"] == d], key=lambda b: b["slot_index"])
        lines = [f"• {b['start_time']}–{b['end_time']}: {b['label']}" for b in day_blocks]
        return {
            "reply": (
                f"Here is your {DAY_FULL_NAMES[d]} timetable:\n"
                + "\n".join(lines)
                + "\n\nToggle 'Wake Gemma' for open-ended coaching or custom optimizations."
            ),
            "proposed_changes": [],
            "proposed_tasks": [],
        }

    # Check if asking about tasks
    if any(w in lower for w in ("task", "todo", "priority", "priorities", "fyp", "dfn")):
        open_tasks = [t for t in tasks if t["status"] != "done"]
        if open_tasks:
            top = "\n".join(
                f"• [{t['priority']}] {t['title']} ({CATEGORY_BY_SLUG.get(t['category_slug'], {}).get('name', t['category_slug'])})"
                for t in open_tasks[:5]
            )
            reply = (
                f"You currently have {len(open_tasks)} open task(s). Top items:\n{top}\n\n"
                "Wake Gemma whenever you want help breaking these into sub-steps or reprioritizing."
            )
        else:
            reply = "Your task list is completely clear! Use Quick Capture to add new goals."
        return {"reply": reply, "proposed_changes": [], "proposed_tasks": []}

    # Analytics / stats query or general response
    open_count = sum(1 for t in tasks if t["status"] != "done")
    reply = (
        f"Live snapshot ({DAY_FULL_NAMES[today_wd]}): {open_count} open task(s), "
        f"{analytics.get('total_actual_hours', 0.0)}h focus logged in the last 7 days "
        f"({analytics.get('current_streak_days', 0)}-day streak), "
        f"{analytics.get('core_hours', 60.0)}h core + {analytics.get('flexible_hours', 45.0)}h flexible weekly plan. "
        "Ask about a specific day's blocks, Weekend Kitchen Mode, or toggle Wake Gemma for deeper open-ended planning."
    )
    return {"reply": reply, "proposed_changes": [], "proposed_tasks": []}


def run_chat(
    message: str,
    history: list[dict[str, str]] | None,
    use_llm: bool,
    blocks: list[dict[str, Any]],
    tasks: list[dict[str, Any]],
    sessions: list[dict[str, Any]],
    analytics: dict[str, Any],
    settings: dict[str, Any],
) -> dict[str, Any]:
    t0 = time.perf_counter()
    configured_model = str(settings.get("model", "gemma4:31b-cloud"))
    by_key = {(b["day_of_week"], b["slot_index"]): b for b in blocks}

    if use_llm:
        system_prompt = (
            "You are Cadence, a sharp, supportive personal timetable & productivity coach. "
            "Answer concisely using the user's real schedule, tasks, and focus metrics. "
            f"Valid category_slug values: {sorted(VALID_CATEGORY_SLUGS)}. "
            "Respond ONLY with valid JSON: "
            '{"reply": string, "proposed_changes": [], "proposed_tasks": []}. '
            "Only populate proposed_changes or proposed_tasks if the user explicitly asks to change the timetable or create tasks."
        )
        today = date.today()
        context_prompt = (
            f"TODAY: {today.isoformat()} ({DAY_FULL_NAMES[today.weekday()]})\n"
            f"TIMETABLE:\n{_compact_schedule_summary(blocks)}\n\n"
            f"OPEN TASKS:\n{_compact_tasks_summary(tasks)}\n\n"
            f"ANALYTICS: {json.dumps({'actual_h_7d': analytics.get('total_actual_hours'), 'streak': analytics.get('current_streak_days'), 'sessions': len(sessions)})}\n\n"
            f"USER MESSAGE: {message}"
        )
        try:
            raw, model_used = _call_llm(
                settings, system_prompt, context_prompt, expect_json=True, history=history
            )
            parsed = _extract_json(raw)
            reply = str(parsed.get("reply", "")).strip()
            if reply:
                valid_changes: list[dict[str, Any]] = []
                for ch in parsed.get("proposed_changes", []) or []:
                    if not isinstance(ch, dict):
                        continue
                    d = _clamp_day(ch.get("day_of_week"))
                    s = _clamp_slot(ch.get("slot_index"))
                    cat = _valid_category(ch.get("new_category_slug"), "")
                    if d is None or s is None or not cat or (d, s) not in by_key:
                        continue
                    cur = by_key[(d, s)]
                    valid_changes.append(
                        {
                            "day_of_week": d,
                            "slot_index": s,
                            "current_label": cur["label"],
                            "new_label": str(ch.get("new_label", CATEGORY_BY_SLUG[cat]["name"])).strip(),
                            "new_category_slug": cat,
                            "notes": str(ch.get("notes", "")).strip(),
                            "is_kitchen_override": bool(ch.get("is_kitchen_override", cat == "kitchen")),
                            "reason": str(ch.get("reason", "Suggested in chat.")).strip(),
                        }
                    )

                valid_tasks: list[dict[str, Any]] = []
                for item in parsed.get("proposed_tasks", []) or []:
                    if not isinstance(item, dict) or not str(item.get("title", "")).strip():
                        continue
                    cat = _valid_category(item.get("category_slug"), "study")
                    valid_tasks.append(
                        {
                            "title": str(item["title"]).strip()[:160],
                            "category_slug": cat,
                            "priority": _valid_priority(item.get("priority")),
                            "estimate_minutes": max(15, min(360, int(item.get("estimate_minutes", 60)))),
                            "due_date": item.get("due_date"),
                            "scheduled_day": _clamp_day(item.get("scheduled_day")),
                            "scheduled_slot": _clamp_slot(item.get("scheduled_slot")),
                            "reason": str(item.get("reason", "Suggested in chat.")).strip(),
                        }
                    )

                latency_ms = int((time.perf_counter() - t0) * 1000)
                return {
                    "used_llm": True,
                    "model": model_used,
                    "latency_ms": latency_ms,
                    "reply": reply,
                    "proposed_changes": valid_changes,
                    "proposed_tasks": valid_tasks,
                }
        except Exception:
            pass

    fallback = _fallback_chat(message, blocks, tasks, analytics)
    latency_ms = int((time.perf_counter() - t0) * 1000)
    prefix = "(Gemma is currently offline — answering from live local data)\n\n" if use_llm else ""
    return {
        "used_llm": False,
        "model": "local-fallback" if not use_llm else configured_model,
        "latency_ms": latency_ms,
        "reply": prefix + fallback["reply"],
        "proposed_changes": fallback.get("proposed_changes", []),
        "proposed_tasks": fallback.get("proposed_tasks", []),
    }


# ---------------------------------------------------------------------------
# 5. Document-to-Timetable Import (PDF / Word / Excel / CSV / TXT)
# ---------------------------------------------------------------------------

SUPPORTED_IMPORT_EXTENSIONS = {".pdf", ".docx", ".xlsx", ".xls", ".csv", ".tsv", ".txt"}


def _decode_text_bytes(raw_bytes: bytes) -> str:
    for enc in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
        try:
            return raw_bytes.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw_bytes.decode("utf-8", errors="replace")


def _col_letters_to_index(ref: str) -> int:
    letters = "".join(ch for ch in ref if ch.isalpha()).upper()
    idx = 0
    for ch in letters:
        idx = idx * 26 + (ord(ch) - ord("A") + 1)
    return max(0, idx - 1)


def _extract_docx(raw_bytes: bytes) -> tuple[str, list[list[str]], str | None]:
    table_rows: list[list[str]] = []
    lines: list[str] = []
    try:
        with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
            if "word/document.xml" not in zf.namelist():
                return "", [], "Invalid .docx archive: missing word/document.xml."
            root = ET.fromstring(zf.read("word/document.xml"))
    except (zipfile.BadZipFile, ET.ParseError) as exc:
        return "", [], f"Could not read .docx file: {exc}"

    ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
    # Extract table rows first
    for tr in root.findall(".//w:tr", ns):
        row_cells: list[str] = []
        for tc in tr.findall("./w:tc", ns):
            cell_texts = [t.text for t in tc.findall(".//w:t", ns) if t.text]
            row_cells.append(" ".join("".join(cell_texts).split()))
        if any(row_cells):
            table_rows.append(row_cells)
            lines.append(" | ".join(row_cells))

    # Also extract paragraphs not inside tables (or all paragraphs if no tables found)
    for p in root.findall(".//w:body/w:p", ns):
        p_texts = [t.text for t in p.findall(".//w:t", ns) if t.text]
        joined = " ".join("".join(p_texts).split())
        if joined:
            lines.append(joined)

    return "\n".join(lines), table_rows, None


def _extract_xlsx(raw_bytes: bytes) -> tuple[str, list[list[str]], str | None]:
    try:
        zf = zipfile.ZipFile(io.BytesIO(raw_bytes))
    except zipfile.BadZipFile:
        return (
            "",
            [],
            "Legacy binary .xls files are not supported without conversion; please save as .xlsx or .csv.",
        )

    with zf:
        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            try:
                ss_root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
                for si in ss_root:
                    texts = [el.text or "" for el in si.iter() if el.tag.endswith("}t") or el.tag == "t"]
                    shared_strings.append("".join(texts).strip())
            except ET.ParseError:
                shared_strings = []

        sheet_names = sorted(
            n for n in zf.namelist() if re.match(r"^xl/worksheets/sheet\d+\.xml$", n)
        )
        if not sheet_names:
            return "", [], "No worksheet found inside .xlsx file."

        try:
            sheet_root = ET.fromstring(zf.read(sheet_names[0]))
        except ET.ParseError as exc:
            return "", [], f"Could not parse worksheet XML: {exc}"

    table_rows: list[list[str]] = []
    lines: list[str] = []
    for row_el in sheet_root.iter():
        if not (row_el.tag.endswith("}row") or row_el.tag == "row"):
            continue
        cells_by_col: dict[int, str] = {}
        max_col = -1
        for c_el in row_el:
            if not (c_el.tag.endswith("}c") or c_el.tag == "c"):
                continue
            ref = c_el.attrib.get("r", "")
            col_idx = _col_letters_to_index(ref) if ref else (max_col + 1)
            max_col = max(max_col, col_idx)
            c_type = c_el.attrib.get("t", "")
            val = ""
            v_el = next((ch for ch in c_el if ch.tag.endswith("}v") or ch.tag == "v"), None)
            is_el = next((ch for ch in c_el if ch.tag.endswith("}is") or ch.tag == "is"), None)
            if c_type == "s" and v_el is not None and v_el.text is not None:
                try:
                    val = shared_strings[int(v_el.text)]
                except (ValueError, IndexError):
                    val = v_el.text
            elif c_type == "inlineStr" and is_el is not None:
                val = "".join(
                    el.text or "" for el in is_el.iter() if el.tag.endswith("}t") or el.tag == "t"
                )
            elif v_el is not None and v_el.text is not None:
                val = v_el.text
            cells_by_col[col_idx] = val.strip()
        if max_col >= 0:
            row_list = [cells_by_col.get(i, "") for i in range(max_col + 1)]
            if any(row_list):
                table_rows.append(row_list)
                lines.append(" | ".join(row_list))

    return "\n".join(lines), table_rows, None


def _extract_pdf(raw_bytes: bytes) -> tuple[str, list[list[str]], str | None]:
    # Try pypdf if installed in the environment
    try:
        import pypdf  # type: ignore

        reader = pypdf.PdfReader(io.BytesIO(raw_bytes))
        pages = [page.extract_text() or "" for page in reader.pages]
        text = "\n".join(p for p in pages if p.strip()).strip()
        if text:
            return text, [], None
    except ImportError:
        pass
    except Exception:
        pass

    # Stdlib fallback: decompress FlateDecode streams and extract PDF text operators
    chunks: list[str] = []
    for match in re.finditer(rb"stream\r?\n(.*?)\r?\nendstream", raw_bytes, flags=re.DOTALL):
        stream_bytes = match.group(1)
        decompressed = stream_bytes
        try:
            decompressed = zlib.decompress(stream_bytes)
        except zlib.error:
            pass
        decoded = decompressed.decode("latin-1", errors="ignore")
        # Extract literal strings inside (...) Tj or [...] TJ
        for lit in re.findall(r"\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*T[jJ]", decoded):
            cleaned = re.sub(r"\\([()\\])", r"\1", lit).strip()
            if cleaned:
                chunks.append(cleaned)
        for arr in re.findall(r"\[([^\]]+)\]\s*TJ", decoded):
            parts = re.findall(r"\(([^()\\]*(?:\\.[^()\\]*)*)\)", arr)
            joined = "".join(re.sub(r"\\([()\\])", r"\1", p) for p in parts).strip()
            if joined:
                chunks.append(joined)

    text = "\n".join(chunks).strip()
    if not text:
        return (
            "",
            [],
            "No selectable text found in this PDF (it may be a scanned/image PDF). "
            "Export as .docx, .xlsx, or .csv, or paste the schedule text in Gemma Studio.",
        )
    return text, [], None


def extract_timetable_document(filename: str, raw_bytes: bytes) -> tuple[str, list[list[str]], str | None]:
    """Extract plain text and tabular rows from .pdf, .docx, .xlsx, .xls, .csv, .tsv, or .txt."""
    ext = Path(filename or "").suffix.lower()
    if ext in (".csv", ".tsv"):
        decoded = _decode_text_bytes(raw_bytes)
        delimiter = "\t" if ext == ".tsv" else ","
        if ext == ".csv":
            try:
                dialect = csv.Sniffer().sniff(decoded[:2048], delimiters=",;\t|")
                delimiter = dialect.delimiter
            except csv.Error:
                delimiter = ","
        reader = csv.reader(io.StringIO(decoded), delimiter=delimiter)
        rows = [[cell.strip() for cell in r] for r in reader if any(c.strip() for c in r)]
        text = "\n".join(" | ".join(r) for r in rows)
        return text, rows, None
    if ext == ".txt":
        decoded = _decode_text_bytes(raw_bytes)
        rows = []
        for line in decoded.splitlines():
            if "|" in line:
                parts = [p.strip() for p in line.split("|") if p.strip()]
                if len(parts) >= 2:
                    rows.append(parts)
        return decoded, rows, None
    if ext == ".docx":
        return _extract_docx(raw_bytes)
    if ext in (".xlsx", ".xls"):
        return _extract_xlsx(raw_bytes)
    if ext == ".pdf":
        return _extract_pdf(raw_bytes)
    return "", [], f"Unsupported file extension '{ext}'. Use PDF, Word (.docx), Excel (.xlsx), CSV, or TXT."


def _parse_time_str_to_slots(time_str: str) -> list[int]:
    """Map a time cell like '9 am - 12', '09:00-12:00', '14:00', or '2 pm' to slot_index list."""
    cleaned = time_str.strip().lower()
    if not cleaned:
        return []

    # Exact slot index reference like "slot 3" or "s3"
    slot_ref = re.match(r"^(?:slot\s*|s)(\d{1,2})$", cleaned)
    if slot_ref:
        idx = int(slot_ref.group(1))
        return [idx] if 0 <= idx <= 11 else []

    # Time range: e.g. "9 am - 12", "09:00-12:00", "2 - 4 pm", "14:00 to 16:00"
    range_m = re.search(
        r"(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:-|to|–|—)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?",
        cleaned,
    )
    if range_m:
        h1_raw = int(range_m.group(1))
        m1 = range_m.group(3)
        h2_raw = int(range_m.group(4))
        m2 = range_m.group(6)
        h2 = _hour_to_24(h2_raw, m2)
        h1 = _hour_to_24(h1_raw, m1, other_hour=h2_raw, other_meridiem=m2)
        if h2 == 0:
            h2 = 24
        if h2 <= h1 and h2 <= 12:
            h2 += 12
        return _slots_covering_hours(h1, h2)

    # Single start time: e.g. "09:00", "9am", "2 pm", "14:00"
    single_m = re.search(r"\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b", cleaned)
    if single_m:
        h_raw = int(single_m.group(1))
        mer = single_m.group(3)
        h24 = _hour_to_24(h_raw, mer)
        for slot in SLOTS:
            s_h = int(slot["start_time"].split(":")[0])
            e_h = int(slot["end_time"].split(":")[0])
            if s_h <= h24 < e_h:
                return [slot["slot_index"]]
    return []


def _parse_day_token(token: str) -> int | None:
    cleaned = re.sub(r"[^a-z]", "", token.strip().lower())
    if cleaned in _DAY_NAME_MAP:
        return _DAY_NAME_MAP[cleaned]
    for name, idx in _DAY_NAME_MAP.items():
        if cleaned.startswith(name):
            return idx
    return None


def _is_blank_cell(val: str) -> bool:
    low = val.strip().lower()
    return low in ("", "-", "—", "n/a", "none", "open", "free", "empty")


def _parse_offline_timetable_text(
    text: str,
    table_rows: list[list[str]],
    blocks: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Deterministically parse tabular or line-based schedule text into proposed_changes."""
    by_key = {(b["day_of_week"], b["slot_index"]): b for b in blocks}
    changes: list[dict[str, Any]] = []
    seen: set[tuple[int, int]] = set()

    def _add_change(day_idx: int, slot_idx: int, label: str, cat_hint: str = "", notes: str = "", reason: str = "Imported from document") -> None:
        if (day_idx, slot_idx) in seen:
            return
        cur = by_key.get((day_idx, slot_idx))
        if not cur:
            return
        clean_label = " ".join(label.split())[:80]
        if not clean_label or _is_blank_cell(clean_label):
            return
        cat = _valid_category(cat_hint, "") if cat_hint else ""
        if not cat:
            low = clean_label.lower()
            if any(w in low for w in ("lunch", "dinner", "breakfast", "meal")):
                cat = "meals"
            elif any(w in low for w in ("rest", "sleep", "break", "free", "church", "outing", "fun", "chores")):
                cat = "personal"
            else:
                cat = _infer_category(clean_label)
        seen.add((day_idx, slot_idx))
        changes.append(
            {
                "day_of_week": day_idx,
                "slot_index": slot_idx,
                "current_label": cur["label"],
                "new_label": clean_label,
                "new_category_slug": cat,
                "notes": notes.strip()[:500],
                "is_kitchen_override": cat == "kitchen",
                "reason": reason,
            }
        )

    # 1. Try matrix / grid table (header row contains >=2 day names)
    if table_rows:
        for row_idx, row in enumerate(table_rows):
            col_to_day: dict[int, int] = {}
            for col_idx, cell in enumerate(row):
                d = _parse_day_token(cell)
                if d is not None:
                    col_to_day[col_idx] = d
            if len(col_to_day) >= 2:
                for data_row in table_rows[row_idx + 1 :]:
                    if not data_row:
                        continue
                    slot_indices: list[int] = []
                    for c_idx, cell in enumerate(data_row):
                        if c_idx not in col_to_day and cell.strip():
                            slot_indices = _parse_time_str_to_slots(cell)
                            if slot_indices:
                                break
                    if not slot_indices:
                        continue
                    for col_idx, day_idx in col_to_day.items():
                        if col_idx < len(data_row):
                            cell_val = data_row[col_idx].strip()
                            if not _is_blank_cell(cell_val):
                                for s_idx in slot_indices:
                                    _add_change(day_idx, s_idx, cell_val, reason="Imported from timetable grid")
                if changes:
                    return changes

        # 2. Try row-per-entry table: Day | Time | Label | [Category] | [Notes]
        for row in table_rows:
            if len(row) < 3:
                continue
            d = _parse_day_token(row[0])
            if d is None:
                continue
            slots = _parse_time_str_to_slots(row[1])
            if not slots:
                continue
            label = row[2].strip()
            cat_hint = row[3].strip().lower() if len(row) >= 4 else ""
            notes = row[4].strip() if len(row) >= 5 else ""
            for s_idx in slots:
                _add_change(d, s_idx, label, cat_hint=cat_hint, notes=notes, reason="Imported from schedule table row")
        if changes:
            return changes

    # 3. Line-by-line natural text fallback (e.g. "Monday 9am-12pm: Deep Work")
    day_pat = r"(monday|mon|tuesday|tues|tue|wednesday|wed|thursday|thurs|thur|thu|friday|fri|saturday|sat|sunday|sun)"
    line_regex = re.compile(
        rf"\b{day_pat}\b\s*[,:-]?\s*(\d{{1,2}}(?::\d{{2}})?\s*(?:am|pm)?(?:\s*(?:-|to|–|—)\s*\d{{1,2}}(?::\d{{2}})?\s*(?:am|pm)?)?)\s*[:\-–—|]?\s*(.+)$",
        re.IGNORECASE,
    )
    for line in text.splitlines():
        m = line_regex.search(line.strip())
        if not m:
            continue
        d = _DAY_NAME_MAP[m.group(1).lower()]
        slots = _parse_time_str_to_slots(m.group(2))
        label = m.group(3).strip()
        for s_idx in slots:
            _add_change(d, s_idx, label, reason="Imported from document text")

    return changes


def run_import_timetable(
    filename: str,
    raw_bytes: bytes,
    use_llm: bool,
    blocks: list[dict[str, Any]],
    settings: dict[str, Any],
) -> dict[str, Any]:
    t0 = time.perf_counter()
    configured_model = str(settings.get("model", "gemma4:31b-cloud"))
    by_key = {(b["day_of_week"], b["slot_index"]): b for b in blocks}

    text, table_rows, warning = extract_timetable_document(filename, raw_bytes)
    if warning and not text.strip():
        latency_ms = int((time.perf_counter() - t0) * 1000)
        return {
            "used_llm": False,
            "model": "local-fallback" if not use_llm else configured_model,
            "latency_ms": latency_ms,
            "filename": filename,
            "summary": warning,
            "rationale": warning,
            "proposed_changes": [],
        }

    if use_llm and text.strip():
        slot_desc = ", ".join(f"{s['slot_index']}={s['start_time']}-{s['end_time']}" for s in SLOTS)
        system_prompt = (
            "You are Cadence, a timetable import parser. Map the uploaded schedule document into Cadence's 7x12 weekly grid. "
            f"day_of_week is 0..6 (Mon=0..Sun=6). slot_index mapping: {slot_desc}. "
            f"Valid category_slug values: {sorted(VALID_CATEGORY_SLUGS)}. "
            "Respond ONLY with valid JSON matching: "
            '{"summary": string, "rationale": string, "proposed_changes": [{"day_of_week": int, "slot_index": int, '
            '"new_label": string, "new_category_slug": string, "notes": string, "reason": string}]}.'
        )
        user_prompt = f"FILENAME: {filename}\n\nEXTRACTED CONTENT:\n{text[:8000]}"
        try:
            raw, model_used = _call_llm(settings, system_prompt, user_prompt, expect_json=True)
            parsed = _extract_json(raw)
            validated: list[dict[str, Any]] = []
            seen: set[tuple[int, int]] = set()
            for ch in parsed.get("proposed_changes", []) or []:
                if not isinstance(ch, dict):
                    continue
                d = _clamp_day(ch.get("day_of_week"))
                s = _clamp_slot(ch.get("slot_index"))
                if d is None or s is None or (d, s) in seen:
                    continue
                cur = by_key.get((d, s))
                if not cur:
                    continue
                cat = _valid_category(ch.get("new_category_slug"), "study")
                new_label = str(ch.get("new_label", "")).strip()[:80] or CATEGORY_BY_SLUG[cat]["name"]
                seen.add((d, s))
                validated.append(
                    {
                        "day_of_week": d,
                        "slot_index": s,
                        "current_label": cur["label"],
                        "new_label": new_label,
                        "new_category_slug": cat,
                        "notes": str(ch.get("notes", "")).strip()[:500],
                        "is_kitchen_override": cat == "kitchen",
                        "reason": str(ch.get("reason", f"Imported from {filename}")).strip(),
                    }
                )
            if validated:
                latency_ms = int((time.perf_counter() - t0) * 1000)
                return {
                    "used_llm": True,
                    "model": model_used,
                    "latency_ms": latency_ms,
                    "filename": filename,
                    "summary": str(parsed.get("summary", f"Imported {len(validated)} block(s) from {filename}.")).strip(),
                    "rationale": str(parsed.get("rationale", f"Mapped {filename} into your weekly grid.")).strip(),
                    "proposed_changes": validated,
                }
        except Exception:
            pass

    proposed = _parse_offline_timetable_text(text, table_rows, blocks)
    latency_ms = int((time.perf_counter() - t0) * 1000)
    note = " (Gemma offline — used local document parser)" if use_llm else ""
    summary = (
        f"Extracted {len(proposed)} block(s) from {filename}." + note
        if proposed
        else f"No timetable slots could be matched in {filename}. Try a table with Day columns (Mon–Sun) and Time rows."
    )
    return {
        "used_llm": False,
        "model": "local-fallback" if not use_llm else configured_model,
        "latency_ms": latency_ms,
        "filename": filename,
        "summary": summary,
        "rationale": f"Parsed {filename} locally. Review the diff below and click Apply Changes to update your grid.",
        "proposed_changes": proposed,
    }
