# Cadence Mobile — Expo / React Native Architecture & Module Contract

**Project root:** `c:\Users\HP\OneDrive - COVENANT UNIVERSITY COMMUNITY\GitHub\myportfolio\cadence-mobile`
**Runtime:** Expo (React Native, pure ES6 `.js` / `.jsx` — ZERO `.ts` or `.tsx` files so parent repo `myportfolio/tsconfig.json` never collides).
**Target:** Runs directly on iOS & Android via **Expo Go** AND runs on **Expo Web** (`npx expo start --web`) for instant browser verification.

## 1. Design Direction & Interaction Philosophy
- **Voice-First Orb + Full App**: Launches directly onto the **Voice Command Surface** (`Voice` tab — index 0), a calm, high-craft minimalist interface centered on a tactile **Voice Orb** (tap to start/stop recording or hold-to-speak, live audio-level pulsing rings via Reanimated on the UI thread with `useReducedMotion` support + semantic `expo-haptics`), live transcript preview, quick spoken-command suggestion chips, a discreet text/OS-dictation command bar at the bottom, and 1-tap **Confirm / Apply Action Cards** when Gemma (or offline fallback) proposes schedule changes, tasks, or timer actions.
- **Peer Bottom Tab Bar (5 tabs, `animation: 'none'` — instant peer switch)**:
  1. `Voice` (Landing Voice-First Command Surface + live Now & Next pill at top)
  2. `Timetable` (Day-switcher strip `Mon`–`Sun` + scrollable day cards + compact `Week Grid` toggle + `Fri–Sun Flex · Kitchen` badge + 1-tap Kitchen Mode / Undo / Tap-to-edit sheet)
  3. `Focus` (Tactile Deep Work timer: Current Block / Pomodoro 50-10 / Stopwatch, attach task, Complete & Log with 1–5 rating)
  4. `Tasks` (Filterable by category/status/priority, 1-tap complete with haptic, Add/Edit sheet, Slot into Timetable)
  5. `Insights` (Adherence %, Logged vs Planned hours, Category comparative bars, 14-day focus strip, Recent Sessions, AI Run History)
- **Theme**: Daylight Paper default (`#F8F7F4` canvas, `#FFFFFF` card surfaces, `#16161A` ink, `#E7E5DF` hairline borders) + Obsidian Dark Mode (`#0E1015` canvas, `#161922` cards, `#F4F4F6` ink, `#252A38` hairline borders), persisted locally and toggleable in Settings & header.
- **Categories (exact user mapping)**:
  - `study` -> `Study` (`#3B82F6`)
  - `dfn-dev` -> `DFN - Dev Mode` (`#D97706`)
  - `dfn-founder` -> `DFN - Founder Mode` (`#7C3AED`)
  - `fyp` -> `FYP` (`#0D9488`)
  - `career` -> `Career` (`#2563EB`)
  - `competitions` -> `Competitions` (`#16A34A`)
  - `asc` -> `ASC` (`#E11D48`)
  - `reading` -> `Reading` (`#DB2777`)
  - `buffer` -> `Buffer` (`#64748B`)
  - `kitchen` -> `Kitchen Duty` (`#EA580C`)
  - `meals` -> `Meals` (`#78716C`)
  - `personal` -> `Personal & Rest` (`#6B7280`)

## 2. Google AI Studio + Wake-on-Demand Voice Architecture
- **No always-on LLM, no background polling**: Calls Google AI Studio ONLY when the user finishes a voice command or explicitly triggers an AI action.
- **API Key**: Entered once by the user in Settings (stored securely via `expo-secure-store` on iOS/Android, with `AsyncStorage` fallback on Web).
- **Available Gemma Models (Google AI Studio REST API `https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent` with `x-goog-api-key`)**:
  - `gemma-4-26b-a4b-it` *(Default — Gemma 4 26B MoE / 4B active, ultra-snappy for voice commands)*
  - `gemma-4-31b-it` *(Gemma 4 31B Dense — deepest reasoning & multi-day rebalancing)*
  - `gemma-3-27b-it`
  - `gemma-3-12b-it`
- **Two-Stage Native Voice Pipeline (100% stock Expo Go + Web compatible)**:
  - **Web**: Uses browser `SpeechRecognition` / `webkitSpeechRecognition` for live zero-cost streaming transcription.
  - **iOS / Android (Expo Go)**: Records crisp audio via `expo-av` (or `expo-audio`, depending on installed package) with live metering levels (`dB` normalized `0..1` driving the Voice Orb pulse). When stopped, if an AI Studio API key is set, Stage 1 sends the short base64 audio clip to `gemini-2.5-flash` on the **exact same Google AI Studio API key** solely to transcribe speech to text (because hosted `gemma-4-26b-a4b-it` and `gemma-4-31b-it` do not enable raw `audio/*` inlineData). Stage 2 passes the transcript + compact schedule/task context to the selected **Gemma 4** model to produce a strict JSON `VoiceCommandResult`!
  - **Offline / No-Key Fallback**: If offline or no API key is configured, the deterministic local command router parses kitchen-duty windows, tasks, focus timer commands, schedule queries ("what's next?"), and briefings instantly with zero network calls!
- **Optional Spoken Reply**: Uses `expo-speech` (`Speech.speak`) when `settings.speakReplies` is enabled (toggleable right on the Voice Surface).

## 3. Shared Context & Engine Interfaces (`src/context/AppContext.js`)

### Data Shapes
- `block`: `{ id, dayOfWeek (0..6, Mon=0), slotIndex (0..11), startTime, endTime, durationMinutes, label, categorySlug, notes, isFlexible, isKitchenOverride }`
- `task`: `{ id, title, categorySlug, status ('todo'|'in_progress'|'done'), priority ('low'|'medium'|'high'|'urgent'), estimateMinutes, dueDate, scheduledDay, scheduledSlot, subtasks: [{ text, done }], createdAt, completedAt }`
- `session`: `{ id, categorySlug, blockId, taskId, mode ('block'|'pomodoro'|'stopwatch'), startedAt, endedAt, durationMinutes, focusRating (1..5), notes }`
- `checkin`: `{ date ('YYYY-MM-DD'), energy (1..5), mood (1..5), topPriority, wins, blockers, reflection }`
- `settings`: `{ apiKey, model ('gemma-4-26b-a4b-it'), sttModel ('gemini-2.5-flash'), useGemma (true), speakReplies (false), theme ('light'|'dark'), pomodoroWorkMin (50), pomodoroBreakMin (10), kitchenDays ([4,5,6]) }`
- `aiRun`: `{ id, input, intent, usedLlm, model, latencyMs, summary, createdAt }`

### VoiceCommandResult (returned by `processVoiceCommand(transcript, context)`)
```js
{
  intent: 'rebalance_kitchen' | 'add_tasks' | 'start_timer' | 'log_session' | 'swap_blocks' | 'daily_brief' | 'query',
  usedLlm: boolean,
  model: string,
  latencyMs: number,
  transcript: string,
  spokenReply: string,
  summary: string,
  requiresConfirmation: boolean,
  // Optional typed payloads based on intent:
  proposedChanges?: [{ dayOfWeek, slotIndex, currentLabel, newLabel, newCategorySlug, notes, isKitchenOverride, reason }],
  proposedTasks?: [{ title, categorySlug, priority, estimateMinutes, dueDate, scheduledDay, scheduledSlot, reason }],
  timerAction?: { mode, durationMinutes, categorySlug, taskTitle },
  sessionAction?: { categorySlug, durationMinutes, focusRating, notes },
  swapAction?: { blockAId, blockBId, summary },
  briefing?: { title, priorities: string[], warnings: string[], microAdjustments: string[] }
}
```

### `useApp()` Hook Exports (`src/context/AppContext.js`)
- State: `ready`, `blocks`, `tasks`, `sessions`, `checkins`, `presets`, `activePresetId`, `settings`, `aiRuns`, `canUndo`, `activeTab`, `timer`, `currentBlockInfo`, `analytics`
- Navigation: `setActiveTab('voice'|'timetable'|'focus'|'tasks'|'insights')`
- Timetable actions: `updateBlock(id, patch)`, `swapBlocks(idA, idB)`, `applyBlockChanges(changes, reason)`, `undoBlockChanges()`, `applyPreset(presetId)`, `savePreset(name, description)`, `deletePreset(presetId)`, `resetDefaultTimetable()`
- Task actions: `addTask(task)`, `addMultipleTasks(tasks)`, `updateTask(id, patch)`, `toggleTaskDone(id)`, `deleteTask(id)`
- Focus Timer actions: `timer` (`{ running, mode, secondsLeft, elapsedSeconds, targetSeconds, categorySlug, blockId, taskId }`), `startTimer(opts)`, `pauseTimer()`, `resumeTimer()`, `resetTimer()`, `switchTimerMode(mode)`, `logFocusSession({ categorySlug, blockId, taskId, mode, durationMinutes, focusRating, notes })`, `deleteSession(id)`
- Checkin & Settings: `saveCheckin(date, patch)`, `updateSettings(patch)`, `testApiKey(apiKey, model)`
- Voice / Gemma: `runVoiceTextCommand(transcript)`, `runVoiceAudioCommand(audioBase64, mimeType)`, `executeCommandResult(result)` (applies confirmed changes/tasks/timer/session with undo snapshot & returns confirmation message)
