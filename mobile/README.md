# Cadence Mobile — Voice-First Timetable, Focus & Gemma 4 OS

A standalone **Expo / React Native** productivity app built around a minimalist **Voice-First Orb** landing surface and **Google AI Studio Gemma 4** (`gemma-4-26b-a4b-it` / `gemma-4-31b-it`).

## Run on Your Phone (Expo Go)

1. Install **Expo Go** on your iPhone (App Store) or Android phone (Play Store).
2. Make sure your phone and PC are on the same Wi-Fi network (or use `--tunnel`).
3. Start Expo:
   ```powershell
   cd cadence-mobile
   npx expo start
   ```
4. Scan the QR code with Expo Go (Android) or the Camera app (iOS).
5. Tap **`Offline · Add Key`** in the top-right corner of the Voice screen, paste your **Google AI Studio API key** (from `aistudio.google.com`), pick your Gemma model (`gemma-4-26b-a4b-it` for snappy voice speed or `gemma-4-31b-it` for deepest reasoning), and tap **Test Key**.

> **Zero idle LLM overhead:** Cadence stores your entire schedule, tasks, focus sessions, and check-ins locally on your device (`AsyncStorage` + `expo-secure-store` for your API key). Google AI Studio is called **only** when you speak or submit a command — and if you're offline or haven't added a key yet, the built-in deterministic command router handles voice/text commands immediately.

## Two-Stage Voice Pipeline (Stock Expo Go + Web)
- **On iOS / Android (Expo Go):** Tapping the Voice Orb records audio via `expo-av` with real-time dB metering driving the Reanimated orb rings. When you tap to stop, Stage 1 transcribes the short clip via `gemini-2.5-flash` using your **same** Google AI Studio API key (since hosted `gemma-4-26b-a4b-it` / `gemma-4-31b-it` do not enable raw audio `inlineData`), and Stage 2 sends the transcript + compact schedule context to **Gemma 4** to produce a structured Action Card.
- **On Web (`npx expo start --web`):** Uses native browser `SpeechRecognition` for live streaming transcription directly into Gemma 4.
- **Spoken replies:** Toggle the speaker icon in the top-right to have Cadence speak confirmations back via `expo-speech`.

## Example Voice Commands
- *"I'm in the kitchen Friday 2 to 5 and Saturday 12 to 4, shift my FYP"*
- *"Add task finish DFN pitch deck high priority and slot it today"*
- *"Start a 50-minute focus timer for FYP"*
- *"Log 45 minutes of Study rating 5 finished graph theory"*
- *"Give me my evening review"*
- *"What's next on my schedule?"*

## Run Tests
```powershell
cd cadence-mobile
node --test tests/test_engine.mjs
```
