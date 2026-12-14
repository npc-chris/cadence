/**
 * Unified cross-platform voice capture & speech synthesis wrapper for
 * Expo Go (iOS & Android via expo-audio + expo-file-system + expo-speech)
 * and Expo Web (Web Speech API + SpeechSynthesis).
 */

import { Platform } from 'react-native';
import {
  AudioModule,
  RecordingPresets,
  createAudioPlayer,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
} from 'expo-audio';
import * as FileSystem from 'expo-file-system';
import * as Speech from 'expo-speech';
import {
  isGoogleAIStudioKey,
  synthesizeSpeechWithAIStudio,
  synthesizeSpeechWithOpenRouter,
} from './gemmaStudio';

let activeRecognition = null;
let activeRecorder = null;
let activeReplyPlayer = null;
let activeReplySub = null;
let activeReplyAudioUri = null;
let activeWebAudio = null;
let meteringTimer = null;
let listeningMode = null; // 'web-speech' | 'native-audio' | null
let accumulatedTranscript = '';
let recordingStartMs = 0;
let stopRequested = false;

/**
 * Check whether the browser supports the Web Speech API.
 */
export function isWebSpeechSupported() {
  if (typeof window === 'undefined') return false;
  return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
}

/**
 * Normalize expo-audio metering dB (-60..0) into a 0..1 level for orb animation.
 */
function normalizeDb(db) {
  if (typeof db !== 'number' || !Number.isFinite(db)) return 0.15;
  const clamped = Math.max(-60, Math.min(0, db));
  return Math.round(((clamped + 60) / 60) * 100) / 100;
}

function clearMeteringTimer() {
  if (meteringTimer) {
    clearInterval(meteringTimer);
    meteringTimer = null;
  }
}

async function readAudioFileAsBase64(uri) {
  // Primary path: classic FileSystem.readAsStringAsync
  if (typeof FileSystem.readAsStringAsync === 'function') {
    try {
      const encoding = FileSystem.EncodingType?.Base64 || 'base64';
      return await FileSystem.readAsStringAsync(uri, { encoding });
    } catch {
      // Fall through to modern Expo File API if readAsStringAsync is deprecated/unavailable
    }
  }

  // Modern Expo SDK 54+/58 File API fallback
  if (typeof FileSystem.File === 'function') {
    const file = new FileSystem.File(uri);
    if (typeof file.base64 === 'function') {
      return await file.base64();
    }
  }

  throw new Error('Unable to read recorded audio file as base64 on this runtime.');
}

async function deleteTempAudioFile(uri) {
  if (!uri) return;
  try {
    if (typeof FileSystem.deleteAsync === 'function') {
      await FileSystem.deleteAsync(uri, { idempotent: true });
      return;
    }
  } catch {
    // Ignore and try File API
  }
  try {
    if (typeof FileSystem.File === 'function') {
      const file = new FileSystem.File(uri);
      if (typeof file.delete === 'function') {
        file.delete();
      }
    }
  } catch {
    // Ignore cleanup errors
  }
}

/**
 * Start voice capture on Web (Web Speech API) or Native (expo-audio recording + live metering).
 */
export async function startListening({
  onInterimTranscript,
  onMetering,
  onAutoFinalTranscript,
  onError,
} = {}) {
  // Ensure any previous session is cleaned up
  await cancelListening();
  stopSpeaking();

  accumulatedTranscript = '';
  stopRequested = false;
  recordingStartMs = Date.now();

  // --- Web Speech API path ---
  if (Platform.OS === 'web') {
    if (!isWebSpeechSupported()) {
      const msg =
        'Live microphone speech recognition is not supported in this browser. Use the command bar below or open Cadence in Expo Go on your phone.';
      if (onError) onError(msg);
      throw new Error(msg);
    }

    const SpeechRecognitionCtor =
      window.SpeechRecognition || window.webkitSpeechRecognition;
    const recognition = new SpeechRecognitionCtor();
    recognition.lang = 'en-US';
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.maxAlternatives = 1;

    activeRecognition = recognition;
    listeningMode = 'web-speech';

    let finalBuffer = '';
    let pulseStep = 0;

    // Gentle simulated metering pulse so the Voice Orb breathes responsively on Web
    meteringTimer = setInterval(() => {
      pulseStep += 0.45;
      const level = 0.25 + Math.abs(Math.sin(pulseStep)) * 0.45;
      if (onMetering) onMetering(Math.round(level * 100) / 100);
    }, 110);

    recognition.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const res = event.results[i];
        const piece = res?.[0]?.transcript || '';
        if (res.isFinal) {
          finalBuffer += `${piece} `;
        } else {
          interim += piece;
        }
      }
      const combined = `${finalBuffer}${interim}`.trim();
      accumulatedTranscript = combined;
      if (onInterimTranscript) onInterimTranscript(combined);
      if (onMetering) onMetering(0.75);
    };

    recognition.onerror = (event) => {
      clearMeteringTimer();
      const errCode = event?.error || 'speech-error';
      if (errCode !== 'aborted' && errCode !== 'no-speech' && onError) {
        onError(`Microphone error: ${errCode}`);
      }
    };

    recognition.onend = () => {
      clearMeteringTimer();
      if (onMetering) onMetering(0);
      const finishedTranscript = accumulatedTranscript.trim();
      const wasManualStop = stopRequested;
      activeRecognition = null;
      listeningMode = null;

      if (!wasManualStop && finishedTranscript && onAutoFinalTranscript) {
        onAutoFinalTranscript(finishedTranscript);
      }
    };

    recognition.start();
    return { mode: 'web-speech' };
  }

  // --- Native iOS / Android (Expo Go) path via expo-audio ---
  const permission = await requestRecordingPermissionsAsync();
  if (!permission || (!permission.granted && permission.status !== 'granted')) {
    const msg = 'Microphone permission is required for voice commands.';
    if (onError) onError(msg);
    throw new Error(msg);
  }

  await setAudioModeAsync({
    allowsRecording: true,
    playsInSilentMode: true,
    shouldPlayInBackground: false,
    interruptionMode: 'duckOthers',
  });

  const recordingOptions = {
    ...RecordingPresets.HIGH_QUALITY,
    isMeteringEnabled: true,
  };

  const recorder = new AudioModule.AudioRecorder(recordingOptions);
  await recorder.prepareToRecordAsync(recordingOptions);
  recorder.record();
  activeRecorder = recorder;
  listeningMode = 'native-audio';

  meteringTimer = setInterval(() => {
    if (!activeRecorder) return;
    try {
      const status = activeRecorder.getStatus();
      if (status?.isRecording && onMetering) {
        onMetering(normalizeDb(status.metering));
      }
    } catch {
      // Ignore transient status polling errors
    }
  }, 120);

  return { mode: 'native-audio' };
}

/**
 * Stop active voice capture and return either the web-speech transcript or
 * native base64 audio payload ready for Google AI Studio transcription.
 */
export async function stopListening() {
  stopRequested = true;
  clearMeteringTimer();

  if (listeningMode === 'web-speech') {
    const rec = activeRecognition;
    activeRecognition = null;
    listeningMode = null;
    if (rec) {
      try {
        rec.stop();
      } catch {
        // Ignore if already ended
      }
    }
    return {
      mode: 'web-speech',
      transcript: accumulatedTranscript.trim(),
    };
  }

  if (listeningMode === 'native-audio' && activeRecorder) {
    const rec = activeRecorder;
    activeRecorder = null;
    listeningMode = null;
    const durationMs = Math.max(0, Date.now() - recordingStartMs);

    let uri = null;
    try {
      await rec.stop();
      uri = rec.uri || null;
    } finally {
      try {
        await setAudioModeAsync({
          allowsRecording: false,
          playsInSilentMode: true,
        });
      } catch {
        // Ignore audio mode reset failure
      }
    }

    if (!uri) {
      throw new Error('Recording did not produce an audio file.');
    }

    try {
      const audioBase64 = await readAudioFileAsBase64(uri);
      return {
        mode: 'native-audio',
        audioBase64,
        mimeType: 'audio/mp4',
        durationMs,
      };
    } finally {
      await deleteTempAudioFile(uri);
    }
  }

  listeningMode = null;
  return { mode: 'none', transcript: '' };
}

/**
 * Abort active listening cleanly without returning audio or invoking auto-final callbacks.
 */
export async function cancelListening() {
  stopRequested = true;
  clearMeteringTimer();

  if (activeRecognition) {
    const rec = activeRecognition;
    activeRecognition = null;
    try {
      rec.abort();
    } catch {
      try {
        rec.stop();
      } catch {
        // Ignore
      }
    }
  }

  if (activeRecorder) {
    const rec = activeRecorder;
    activeRecorder = null;
    let uri = null;
    try {
      await rec.stop();
      uri = rec.uri || null;
    } catch {
      // Ignore
    }
    await deleteTempAudioFile(uri);
    try {
      await setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
      });
    } catch {
      // Ignore
    }
  }

  listeningMode = null;
  accumulatedTranscript = '';
}

async function writeAudioBase64ToTempFile(base64Data, ext = 'wav') {
  const dir = FileSystem.cacheDirectory || FileSystem.documentDirectory;
  if (!dir) {
    throw new Error('No writable cache directory available for audio playback');
  }
  const uri = `${dir}cadence_tts_${Date.now()}.${ext}`;
  if (typeof FileSystem.writeAsStringAsync === 'function') {
    const encoding = FileSystem.EncodingType?.Base64 || 'base64';
    await FileSystem.writeAsStringAsync(uri, base64Data, { encoding });
    return uri;
  }
  throw new Error('FileSystem.writeAsStringAsync unavailable');
}

function speakWithDeviceFallback(clean) {
  try {
    if (typeof Speech.stop === 'function') {
      Speech.stop();
    }
    if (typeof Speech.speak === 'function') {
      Speech.speak(clean, {
        language: 'en-US',
        rate: 1.02,
        pitch: 1.0,
      });
    }
  } catch {
    // Graceful no-op if speech synthesis is unavailable
  }
}

/**
 * Speak a short voice reply using Google AI Studio's free neural speech model
 * (`gemini-3.8-flash-tts`) when an API key is configured, with seamless
 * fallback to on-device `expo-speech` when offline.
 */
export async function speakReply(text, options = {}) {
  const clean = String(text || '').trim();
  if (!clean) return;

  await stopSpeaking();

  const apiKey = String(options?.apiKey || '').trim();
  const voiceName = options?.voiceName || 'Kore';
  const ttsModel = options?.ttsModel || 'gemini-3.8-flash-tts';

  if (apiKey) {
    try {
      const { audioBase64, mimeType } = isGoogleAIStudioKey(apiKey)
        ? await synthesizeSpeechWithAIStudio({
            apiKey,
            text: clean,
            voiceName,
            ttsModel,
          })
        : await synthesizeSpeechWithOpenRouter({
            apiKey,
            text: clean,
            voiceName,
            ttsModel,
          });

      if (Platform.OS === 'web') {
        if (typeof window !== 'undefined' && typeof window.Audio === 'function') {
          const audio = new window.Audio(`data:${mimeType};base64,${audioBase64}`);
          activeWebAudio = audio;
          audio.onended = () => {
            if (activeWebAudio === audio) activeWebAudio = null;
          };
          audio.onerror = () => {
            if (activeWebAudio === audio) activeWebAudio = null;
          };
          await audio.play();
          return;
        }
      } else {
        await setAudioModeAsync({
          allowsRecording: false,
          playsInSilentMode: true,
          shouldPlayInBackground: false,
          interruptionMode: 'duckOthers',
        });
        const ext = mimeType.includes('wav') ? 'wav' : 'mp3';
        const uri = await writeAudioBase64ToTempFile(audioBase64, ext);
        activeReplyAudioUri = uri;

        const player = createAudioPlayer({ uri });
        activeReplyPlayer = player;
        activeReplySub = player.addListener('playbackStatusUpdate', (status) => {
          if (status?.didJustFinish) {
            if (activeReplySub) {
              try {
                activeReplySub.remove();
              } catch {
                // Ignore
              }
              activeReplySub = null;
            }
            if (activeReplyPlayer === player) {
              activeReplyPlayer = null;
              try {
                player.remove();
              } catch {
                // Ignore
              }
            }
            if (activeReplyAudioUri === uri) {
              activeReplyAudioUri = null;
              deleteTempAudioFile(uri).catch(() => {});
            }
          }
        });
        player.play();
        return;
      }
    } catch {
      // Fall back cleanly to on-device speech if offline or TTS quota/network fails
    }
  }

  speakWithDeviceFallback(clean);
}

/**
 * Stop any ongoing neural or device speech playback.
 */
export async function stopSpeaking() {
  if (activeWebAudio) {
    try {
      activeWebAudio.pause();
      activeWebAudio.currentTime = 0;
    } catch {
      // Ignore
    }
    activeWebAudio = null;
  }

  if (activeReplySub) {
    try {
      activeReplySub.remove();
    } catch {
      // Ignore
    }
    activeReplySub = null;
  }

  if (activeReplyPlayer) {
    const player = activeReplyPlayer;
    activeReplyPlayer = null;
    try {
      player.pause();
      player.remove();
    } catch {
      // Ignore
    }
  }

  if (activeReplyAudioUri) {
    const uri = activeReplyAudioUri;
    activeReplyAudioUri = null;
    await deleteTempAudioFile(uri);
  }

  try {
    if (typeof Speech.stop === 'function') {
      Speech.stop();
    }
  } catch {
    // Graceful no-op
  }
}
