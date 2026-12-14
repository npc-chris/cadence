# Cadence

Local-first personal timetable, focus tracker, task manager, daily check-in journal, and wake-on-demand Gemma productivity OS.

## Highlights

- **Exact 7×12 Weekly Timetable (`Mon–Sun`, `09:00–24:00`)**: Pre-seeded with your canonical schedule (`Study`, `DFN - Dev Mode`, `DFN - Founder Mode`, `FYP`, `ASC`, `Career`, `Competitions`, `Reading`, `Buffer`, `Meals`, and `Personal & Rest`), marking `Fri–Sun` as flexible.
- **Built-in Presets & Safe Undo**: Includes **Standard Week** and **Weekend Kitchen Mode** presets, custom preset saving, block swapping, bulk apply with automatic undo snapshots, and one-click reset.
- **100% Local SQLite Storage**: Persists blocks, tasks, focus sessions, daily check-ins, presets, undo snapshots, settings, and AI run history in `cadence.db` (WAL mode).
- **Wake-on-Demand Gemma Engine (Zero Idle Footprint)**:
  - Never polls or loads model weights in the background.
  - Auto-discovers Gemma models via Ollama `/api/tags` & `/api/ps` (preferring `gemma4` → `gemma3` → `gemma2` → `gemma`, including `gemma4:31b-cloud`).
  - Passes `keep_alive` (default `"0"`) on every Ollama request so weights unload immediately after answering, plus an explicit `POST /api/gemma/unload` sleep control.
  - Supports OpenAI-compatible endpoints (`openai_compat`) for LM Studio, Groq, or `llama.cpp`.
  - Includes a smart deterministic local fallback engine for Quick Capture, Kitchen Mode Rebalance, Morning/Evening/Weekly Briefings, and Chat when offline or when Wake Gemma is toggled off.
- **Calendar & Markdown Export**: Export your active weekly grid as a recurring RFC 5545 `.ics` file (`GET /api/export/ics`) or Markdown table (`GET /api/export/markdown`).

## Quick Start

```powershell
cd cadence
pip install -r requirements.txt
python run.py
```

Then open **http://127.0.0.1:8765**.

## Running Tests

```powershell
cd cadence
python -m unittest discover -s tests -v
```

## Configuration

Settings can be edited inside the app (`PUT /api/settings`):

- `llm_provider`: `"ollama"` (default) or `"openai_compat"`
- `ollama_url`: `"http://127.0.0.1:11434"`
- `model`: `"gemma4:31b-cloud"`
- `keep_alive`: `"0"` (immediate unload), `"2m"`, or `"5m"`
- `pomodoro_work_min` / `pomodoro_break_min`: `50` / `10`
- `kitchen_days`: `[4, 5, 6]` (`Fri`, `Sat`, `Sun`)
