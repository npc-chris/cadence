# Cadence — Voice-First Timetable, Deep-Work & Gemma 4 OS

<p align="left">
  <img src="web/frontend/logo.png" width="56" height="56" alt="Cadence logo" />
</p>

**Cadence** is a local-first personal timetable, deep-work focus tracker, task manager, and voice-first productivity workspace powered by **Gemma 4** (on-demand via Google AI Studio or local Ollama) with deterministic offline fallbacks.

## Highlights
- **Voice-First Orb (`mobile/`)**: Tap-to-speak Reanimated orb (`expo-audio` + `expo-haptics`), two-stage `gemini-2.5-flash` STT → **Gemma 4** (`gemma-4-26b-a4b-it` / `gemma-4-31b-it`), neural speech replies (`gemini-2.5-flash-preview-tts`), and local scheduled notifications (`expo-notifications`).
- **Document-to-Timetable Import (`mobile/` & `web/`)**: Upload a **PDF, Word (`.docx`), Excel (`.xlsx`/`.xls`), or CSV** timetable and let Gemma structure it into an editable weekly grid with 1-click diff preview & Undo.
- **5-Tab Mobile Workspace + Full Web Studio**: Today/Voice Cockpit, Interactive Weekly Timetable (`Mon–Thu` Core + `Fri–Sun` Flex), Focus Timer (Block / Pomodoro / Stopwatch), Tasks & Subtasks, and Analytics & Adherence.
- **Zero Always-On LLM Overhead**: Models are only invoked on demand (or `keep_alive: 0` in Ollama) and fall back cleanly offline.

## Quick Start

### Mobile & Web Preview (`mobile/`)
```bash
cd mobile
npm install
npx expo start        # Scan QR in Expo Go (iOS / Android)
npx expo start --web  # Or run in browser
```
1. Tap **`Offline · Add Key`** in the top-right corner.
2. Paste your free **Google AI Studio API key** from [aistudio.google.com](https://aistudio.google.com).
3. Import your timetable from **PDF, Word, Excel, or CSV**, or tap the Voice Orb to build/rebalance it by voice.

### Local FastAPI + SQLite Workspace (`web/`)
```bash
cd web
pip install -r requirements.txt
python run.py         # Opens at http://127.0.0.1:8765
```

## Verification
```bash
# Mobile engine & importer tests
cd mobile && node --test tests/test_engine.mjs

# Web API & importer tests
cd web && python -m unittest discover -s tests -v
```
