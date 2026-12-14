# Cadence — Architecture & API Contract

**Project root:** `c:\Users\HP\OneDrive - COVENANT UNIVERSITY COMMUNITY\GitHub\myportfolio\cadence`
**Runtime:** Python 3.12 + FastAPI + SQLite (`cadence.db`) serving static frontend (`frontend/`).
**Default port:** `http://127.0.0.1:8765`
**Zero-TypeScript-Conflict Rule:** Do NOT put `.ts` or `.tsx` files anywhere inside `cadence/` (parent repo `myportfolio` runs `tsc` over `**/*.ts`). Use clean modern ES6 JavaScript (`.js`) + HTML + CSS for the frontend and Python for the backend.

## 1. Core Data Models

### Days & Time Slots
- `day_of_week`: integer `0`..`6` where `0=Mon, 1=Tue, 2=Wed, 3=Thu, 4=Fri, 5=Sat, 6=Sun`
- `slot_index`: integer `0`..`11` corresponding to the 12 canonical timetable rows:
  - `0`: `09:00`–`12:00` (`9 am – 12`, 180 min)
  - `1`: `12:00`–`13:00` (`12 – 1 pm`, 60 min)
  - `2`: `13:00`–`14:00` (`1 – 2 pm`, 60 min)
  - `3`: `14:00`–`16:00` (`2 – 4 pm`, 120 min)
  - `4`: `16:00`–`17:00` (`4 – 5 pm`, 60 min)
  - `5`: `17:00`–`18:00` (`5 – 6 pm`, 60 min)
  - `6`: `18:00`–`19:00` (`6 – 7 pm`, 60 min)
  - `7`: `19:00`–`20:00` (`7 – 8 pm`, 60 min)
  - `8`: `20:00`–`21:00` (`8 – 9 pm`, 60 min)
  - `9`: `21:00`–`22:00` (`9 – 10 pm`, 60 min)
  - `10`: `22:00`–`23:00` (`10 – 11 pm`, 60 min)
  - `11`: `23:00`–`24:00` (`11 pm – 12`, 60 min)

### Categories (seeded slugs & display names)
- `study`: `Study` (`#3B82F6`)
- `dfn-dev`: `DFN - Dev Mode` (`#D97706`)
- `dfn-founder`: `DFN - Founder Mode` (`#7C3AED`)
- `fyp`: `FYP` (`#0D9488`)
- `career`: `Career` (`#2563EB`)
- `competitions`: `Competitions` (`#16A34A`)
- `asc`: `ASC` (`#E11D48`)
- `reading`: `Reading` (`#DB2777`)
- `buffer`: `Buffer` (`#64748B`)
- `kitchen`: `Kitchen Duty` (`#EA580C`)
- `meals`: `Meals` (`#78716C`)
- `personal`: `Personal & Rest` (`#6B7280`)

### TimetableBlock JSON
```json
{
  "id": 1,
  "day_of_week": 0,
  "slot_index": 0,
  "start_time": "09:00",
  "end_time": "12:00",
  "duration_minutes": 180,
  "label": "Study",
  "category_slug": "study",
  "notes": "",
  "is_flexible": false,
  "is_kitchen_override": false
}
```
Note: `day_of_week` in `{4, 5, 6}` (Fri, Sat, Sun) are seeded with `is_flexible: true`.

### Task JSON
```json
{
  "id": 1,
  "title": "Draft FYP Chapter 2 Literature Review",
  "description": "",
  "category_slug": "fyp",
  "status": "todo", // "todo" | "in_progress" | "done"
  "priority": "high", // "low" | "medium" | "high" | "urgent"
  "estimate_minutes": 60,
  "due_date": "2026-12-18", // YYYY-MM-DD or null
  "scheduled_day": 0, // 0..6 or null
  "scheduled_slot": 4, // 0..11 or null
  "subtasks": [{"text": "Gather 10 papers", "done": false}],
  "created_at": "2026-12-14T10:00:00Z",
  "completed_at": null
}
```

### FocusSession JSON
```json
{
  "id": 1,
  "category_slug": "dfn-dev",
  "block_id": 2,
  "task_id": null,
  "mode": "block", // "block" | "pomodoro" | "stopwatch"
  "started_at": "2026-12-14T12:00:00Z",
  "ended_at": "2026-12-14T12:55:00Z",
  "duration_minutes": 55,
  "focus_rating": 5, // 1..5 or null
  "notes": "Shipped API routes"
}
```

### DailyCheckin JSON
```json
{
  "date": "2026-12-14",
  "energy": 4, // 1..5
  "mood": 4, // 1..5
  "top_priority": "Ship DFN backend & study algorithms",
  "wins": "",
  "blockers": "",
  "reflection": ""
}
```

### Settings JSON
```json
{
  "llm_provider": "ollama", // "ollama" | "openai_compat"
  "ollama_url": "http://127.0.0.1:11434",
  "model": "gemma4:31b-cloud",
  "keep_alive": "0", // "0" (unload immediately) | "2m" | "5m"
  "openai_base_url": "",
  "openai_api_key": "",
  "pomodoro_work_min": 50,
  "pomodoro_break_min": 10,
  "kitchen_days": [4, 5, 6]
}
```

## 2. REST API Endpoints

### Bootstrap & Meta
- `GET /api/bootstrap` -> `{ categories, slots, blocks, presets, active_preset, tasks, recent_sessions, today_checkin, settings, analytics_summary }`

### Timetable & Presets
- `GET /api/blocks` -> `TimetableBlock[]`
- `PATCH /api/blocks/{id}` -> body `{ label?, category_slug?, notes?, is_flexible?, is_kitchen_override? }` -> updated `TimetableBlock`
- `POST /api/blocks/swap` -> body `{ block_a_id, block_b_id }` -> `{ blocks: [updatedA, updatedB] }`
- `POST /api/blocks/bulk-apply` -> body `{ changes: [{ day_of_week, slot_index, label, category_slug, notes?, is_kitchen_override? }], reason?: string }` -> creates undo snapshot first, returns `{ applied_count, snapshot_id, blocks }`
- `POST /api/blocks/undo` -> restores most recent snapshot, returns `{ restored: true, snapshot_id, reason, blocks }`
- `POST /api/blocks/reset-default` -> resets timetable to user's initial v1 timetable, returns `{ blocks }`
- `GET /api/presets` -> `[{ id, name, description, is_builtin, created_at }]`
- `POST /api/presets` -> body `{ name, description? }` saves current grid as preset
- `POST /api/presets/{id}/apply` -> applies preset (saving undo snapshot first), returns `{ blocks }`
- `DELETE /api/presets/{id}` -> deletes custom preset
- `GET /api/export/ics` -> downloadable `cadence-timetable.ics` (`text/calendar`)
- `GET /api/export/markdown` -> `{ markdown: string }`

### Tasks
- `GET /api/tasks` -> optional `?status=&category_slug=` -> `Task[]`
- `POST /api/tasks` -> creates task -> `Task`
- `PATCH /api/tasks/{id}` -> updates task -> `Task`
- `DELETE /api/tasks/{id}` -> `{ deleted: true }`

### Focus Sessions
- `GET /api/sessions` -> optional `?days=14` -> `FocusSession[]`
- `POST /api/sessions` -> logs completed session -> `FocusSession`
- `DELETE /api/sessions/{id}` -> `{ deleted: true }`

### Daily Check-ins
- `GET /api/checkins` -> optional `?days=14` -> `DailyCheckin[]`
- `PUT /api/checkins/{date}` -> upserts check-in for `YYYY-MM-DD` -> `DailyCheckin`

### Analytics
- `GET /api/analytics` -> `{ planned_hours_by_category, actual_hours_by_category, total_planned_hours, total_actual_hours, adherence_pct, current_streak_days, focus_sessions_count, avg_focus_rating, daily_focus_minutes_14d, flexible_hours, core_hours }`

### Settings
- `GET /api/settings` -> `Settings`
- `PUT /api/settings` -> updates settings -> `Settings`

### On-Demand Gemma Engine (Wake-on-Demand, Zero Idle Footprint)
- `GET /api/gemma/status` -> `{ reachable: bool, provider: string, configured_model: string, available_models: string[], gemma_models: string[], loaded_models: string[], keep_alive: string, status_label: "sleeping"|"loaded"|"offline"|"cloud_ready", message: string }`
- `POST /api/gemma/unload` -> sends `keep_alive: 0` empty request to Ollama to unload model from memory -> `{ unloaded: bool, message: string }`
- `GET /api/gemma/runs` -> recent AI run history (`[{ id, action, model, used_llm, latency_ms, summary, created_at }]`)
- `POST /api/gemma/capture` -> body `{ text: string, use_llm: bool }` -> `{ used_llm: bool, model: string, latency_ms: int, summary: string, proposed_tasks: [{ title, category_slug, priority, estimate_minutes, due_date, scheduled_day, scheduled_slot, reason }] }`
- `POST /api/gemma/rebalance` -> body `{ instruction: string, kitchen_windows?: [{ day_of_week, slot_index }], use_llm: bool }` -> `{ used_llm: bool, model: string, latency_ms: int, summary: string, rationale: string, proposed_changes: [{ day_of_week, slot_index, current_label, new_label, new_category_slug, notes, is_kitchen_override, reason }] }`
- `POST /api/gemma/briefing` -> body `{ kind: "morning"|"evening"|"weekly", use_llm: bool }` -> `{ used_llm: bool, model: string, latency_ms: int, title: string, summary: string, priorities: string[], warnings: string[], micro_adjustments: string[] }`
- `POST /api/gemma/chat` -> body `{ message: string, history?: [{ role, content }], use_llm: bool }` -> `{ used_llm: bool, model: string, latency_ms: int, reply: string, proposed_changes?: [...], proposed_tasks?: [...] }`
