import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  Pressable,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Image,
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import * as Speech from 'expo-speech';
import {
  AudioModule,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
} from 'expo-audio';
import * as FileSystem from 'expo-file-system';
import { useApp } from '../context/AppContext';
import VoiceOrb from '../components/VoiceOrb';
import ActionCard from '../components/ActionCard';
import {
  RADIUS,
  TABULAR_NUMS,
  formatDuration,
  formatTime12h,
  getCategory,
  hapticError,
  hapticLight,
  hapticMedium,
  hapticSelection,
  hapticSuccess,
} from '../theme/tokens';

const EXAMPLE_CHIPS = [
  {
    id: 'import',
    icon: 'document-attach-outline',
    text: 'Import timetable from PDF, Word, Excel, or CSV',
    isImport: true,
  },
  {
    id: 'flex',
    icon: 'options-outline',
    text: 'Make Friday and Saturday flex days',
  },
  {
    id: 'notify',
    icon: 'notifications-outline',
    text: 'Notify me only for Study and Deep Work',
  },
  {
    id: 'task',
    icon: 'checkbox-outline',
    text: 'Add task finish project report, high priority',
  },
  {
    id: 'next',
    icon: 'compass-outline',
    text: "What's next on my schedule today?",
  },
];

async function uriToBase64(uri) {
  if (!uri) return '';
  try {
    if (typeof FileSystem.File === 'function') {
      const file = new FileSystem.File(uri);
      if (typeof file.base64 === 'function') {
        return await file.base64();
      }
    }
  } catch {
    // fall through
  }
  try {
    if (typeof FileSystem.readAsStringAsync === 'function') {
      const encoding = FileSystem.EncodingType?.Base64 || 'base64';
      return await FileSystem.readAsStringAsync(uri, { encoding });
    }
  } catch {
    // fall through to fetch/FileReader
  }
  const response = await fetch(uri);
  const blob = await response.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const dataUrl = String(reader.result || '');
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
      resolve(base64);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function getNowPillInfo(currentBlockInfo) {
  if (!currentBlockInfo) return null;
  const current =
    currentBlockInfo.currentBlock ||
    currentBlockInfo.current ||
    currentBlockInfo.activeBlock ||
    null;
  const next =
    currentBlockInfo.nextBlock || currentBlockInfo.next || null;
  const minsLeft =
    currentBlockInfo.minutesRemaining ??
    currentBlockInfo.minutesLeft ??
    currentBlockInfo.remainingMinutes ??
    null;

  if (current) {
    const cat = getCategory(current.categorySlug);
    const suffix =
      typeof minsLeft === 'number' && minsLeft > 0
        ? `${formatDuration(minsLeft)} left`
        : formatTime12h(current.endTime);
    return {
      prefix: 'Now',
      label: current.label || cat.name,
      suffix,
      color: cat.color,
    };
  }
  if (next) {
    const cat = getCategory(next.categorySlug);
    return {
      prefix: 'Next',
      label: next.label || cat.name,
      suffix: formatTime12h(next.startTime),
      color: cat.color,
    };
  }
  return null;
}

export default function VoiceScreen({
  theme,
  onOpenSettings,
  onOpenGuide,
  onToast,
  prefillPrompt,
  onConsumePrefill,
  pendingImportResult,
  onConsumePendingImport,
}) {
  const {
    blocks,
    settings,
    canUndo,
    currentBlockInfo,
    setActiveTab,
    updateSettings,
    runVoiceTextCommand,
    runVoiceAudioCommand,
    importTimetableFile,
    executeCommandResult,
    undoBlockChanges,
  } = useApp();

  const [orbState, setOrbState] = useState('idle'); // 'idle' | 'listening' | 'thinking' | 'success'
  const [metering, setMetering] = useState(0);
  const [liveTranscript, setLiveTranscript] = useState('');
  const [finalTranscript, setFinalTranscript] = useState('');
  const [commandResult, setCommandResult] = useState(null);
  const [resultApplied, setResultApplied] = useState(false);
  const [appliedMessage, setAppliedMessage] = useState('');
  const [applying, setApplying] = useState(false);
  const [voiceError, setVoiceError] = useState('');
  const [draftText, setDraftText] = useState('');

  const inputRef = useRef(null);
  const recordingRef = useRef(null);
  const recordingMeterRef = useRef(null);
  const recognitionRef = useRef(null);
  const webMeterTimerRef = useRef(null);
  const webFinalTextRef = useRef('');
  const successTimerRef = useRef(null);
  const cancelledRef = useRef(false);

  const hasApiKey = Boolean(settings?.apiKey && settings.apiKey.trim().length > 4);
  const isUsingGemma = Boolean(settings?.useGemma && hasApiKey);
  const speakReplies = Boolean(settings?.speakReplies);

  const nowInfo = getNowPillInfo(currentBlockInfo);

  const stopWebMeter = useCallback(() => {
    if (webMeterTimerRef.current) {
      clearInterval(webMeterTimerRef.current);
      webMeterTimerRef.current = null;
    }
    setMetering(0);
  }, []);

  useEffect(() => {
    return () => {
      stopWebMeter();
      if (successTimerRef.current) clearTimeout(successTimerRef.current);
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // ignore
        }
      }
      if (recordingMeterRef.current) {
        clearInterval(recordingMeterRef.current);
        recordingMeterRef.current = null;
      }
      if (recordingRef.current) {
        try {
          recordingRef.current.stop();
        } catch {
          // ignore
        }
      }
    };
  }, [stopWebMeter]);

  const handleResult = useCallback(
    (res, fallbackTranscript = '') => {
      if (!res) {
        setOrbState('idle');
        setVoiceError('Could not process that command. Try phrasing it again.');
        hapticError();
        return;
      }
      setFinalTranscript(res.transcript || fallbackTranscript);
      setCommandResult(res);
      setResultApplied(false);
      setAppliedMessage('');
      setVoiceError('');
      setOrbState('success');
      hapticSuccess();

      if (successTimerRef.current) clearTimeout(successTimerRef.current);
      successTimerRef.current = setTimeout(() => {
        setOrbState('idle');
      }, 900);
    },
    []
  );

  const runTextQuery = useCallback(
    async (text) => {
      const cleaned = (text || '').trim();
      if (!cleaned) return;
      setVoiceError('');
      setLiveTranscript('');
      setFinalTranscript(cleaned);
      setCommandResult(null);
      setResultApplied(false);
      setOrbState('thinking');
      try {
        const res = await runVoiceTextCommand(cleaned);
        handleResult(res, cleaned);
      } catch (err) {
        setOrbState('idle');
        setVoiceError(err?.message || 'Command failed. Please try again.');
        hapticError();
      }
    },
    [runVoiceTextCommand, handleResult]
  );

  // Support external prefill (e.g., from Timetable "Voice Rebalance Fri–Sun")
  useEffect(() => {
    if (prefillPrompt) {
      setDraftText(prefillPrompt);
      if (typeof onConsumePrefill === 'function') {
        onConsumePrefill();
      }
      setTimeout(() => {
        if (inputRef.current && typeof inputRef.current.focus === 'function') {
          inputRef.current.focus();
        }
      }, 100);
    }
  }, [prefillPrompt, onConsumePrefill]);

  // Support external document import results (e.g., from TimetableScreen "Import")
  useEffect(() => {
    if (pendingImportResult) {
      handleResult(
        pendingImportResult,
        pendingImportResult.transcript || 'Imported timetable'
      );
      if (typeof onConsumePendingImport === 'function') {
        onConsumePendingImport();
      }
    }
  }, [pendingImportResult, onConsumePendingImport, handleResult]);

  // --- Web SpeechRecognition ---
  const startWebListening = () => {
    const SpeechRec =
      typeof window !== 'undefined' &&
      (window.SpeechRecognition || window.webkitSpeechRecognition);

    if (!SpeechRec) {
      setVoiceError(
        'Live mic speech recognition is unavailable in this browser — type below or tap a prompt chip.'
      );
      if (inputRef.current && typeof inputRef.current.focus === 'function') {
        inputRef.current.focus();
      }
      return;
    }

    cancelledRef.current = false;
    webFinalTextRef.current = '';
    setVoiceError('');
    setLiveTranscript('');
    setOrbState('listening');

    // Subtle synthetic metering motion while web speech listens
    let tick = 0;
    webMeterTimerRef.current = setInterval(() => {
      tick += 1;
      const wave = 0.32 + Math.abs(Math.sin(tick * 0.55)) * 0.48;
      setMetering(wave);
    }, 110);

    try {
      const rec = new SpeechRec();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang = 'en-US';

      rec.onresult = (event) => {
        let interim = '';
        let committed = '';
        for (let i = 0; i < event.results.length; i += 1) {
          const piece = event.results[i][0]?.transcript || '';
          if (event.results[i].isFinal) {
            committed += `${piece} `;
          } else {
            interim += piece;
          }
        }
        const combined = `${committed}${interim}`.trim();
        webFinalTextRef.current = combined;
        setLiveTranscript(combined);
        setMetering(0.82);
      };

      rec.onerror = (event) => {
        stopWebMeter();
        recognitionRef.current = null;
        if (!cancelledRef.current) {
          setOrbState('idle');
          const msg =
            event?.error === 'not-allowed'
              ? 'Microphone permission was denied. Allow mic access or type below.'
              : 'Could not hear speech clearly. Tap the orb or type below.';
          setVoiceError(msg);
        }
      };

      rec.onend = () => {
        stopWebMeter();
        recognitionRef.current = null;
        if (cancelledRef.current) {
          setOrbState('idle');
          setLiveTranscript('');
          return;
        }
        const spoken = webFinalTextRef.current.trim();
        if (spoken) {
          runTextQuery(spoken);
        } else {
          setOrbState('idle');
        }
      };

      recognitionRef.current = rec;
      rec.start();
    } catch {
      stopWebMeter();
      setOrbState('idle');
      setVoiceError('Could not start browser speech recognition. Type your command below.');
    }
  };

  const stopWebListening = (cancel = false) => {
    cancelledRef.current = cancel;
    stopWebMeter();
    const rec = recognitionRef.current;
    if (rec) {
      try {
        if (cancel) {
          rec.abort();
        } else {
          rec.stop();
        }
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    if (cancel) {
      setOrbState('idle');
      setLiveTranscript('');
    }
  };

  // --- Native Expo Audio Recording ---
  const startNativeListening = async () => {
    setVoiceError('');
    setLiveTranscript('');
    cancelledRef.current = false;

    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        hapticError();
        setVoiceError(
          'Microphone permission is required for voice commands. You can also type below.'
        );
        return;
      }

      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });

      const recordingOptions = {
        ...RecordingPresets.HIGH_QUALITY,
        isMeteringEnabled: true,
      };

      const recorder = new AudioModule.AudioRecorder(recordingOptions);
      await recorder.prepareToRecordAsync(recordingOptions);
      recorder.record();

      recordingRef.current = recorder;
      if (recordingMeterRef.current) clearInterval(recordingMeterRef.current);
      recordingMeterRef.current = setInterval(() => {
        if (!recordingRef.current) return;
        try {
          const status = recordingRef.current.getStatus();
          if (status?.isRecording && typeof status.metering === 'number') {
            const norm = Math.max(0, Math.min(1, (status.metering + 55) / 50));
            setMetering(norm);
          }
        } catch {
          // ignore transient status errors
        }
      }, 90);
      setOrbState('listening');
    } catch (err) {
      hapticError();
      setOrbState('idle');
      setVoiceError(err?.message || 'Could not start microphone recording.');
    }
  };

  const stopNativeListening = async (cancel = false) => {
    cancelledRef.current = cancel;
    if (recordingMeterRef.current) {
      clearInterval(recordingMeterRef.current);
      recordingMeterRef.current = null;
    }
    const recording = recordingRef.current;
    recordingRef.current = null;
    setMetering(0);

    if (!recording) {
      setOrbState('idle');
      return;
    }

    try {
      await recording.stop();
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });

      if (cancel) {
        setOrbState('idle');
        setLiveTranscript('');
        return;
      }

      const uri = recording.uri;
      if (!uri) {
        setOrbState('idle');
        setVoiceError('No audio was captured. Try speaking again.');
        return;
      }

      if (!hasApiKey) {
        setOrbState('idle');
        setVoiceError(
          'Add your free Google AI Studio key in Settings to transcribe voice audio, or use keyboard dictation below.'
        );
        return;
      }

      setOrbState('thinking');
      const base64 = await uriToBase64(uri);
      const res = await runVoiceAudioCommand(base64, 'audio/m4a');
      handleResult(res);
    } catch (err) {
      hapticError();
      setOrbState('idle');
      setVoiceError(err?.message || 'Audio processing failed. Try typing below.');
    }
  };

  const handleOrbPress = () => {
    if (orbState === 'thinking') return;
    if (orbState === 'listening') {
      hapticLight();
      if (Platform.OS === 'web') {
        stopWebListening(false);
      } else {
        stopNativeListening(false);
      }
      return;
    }

    hapticMedium();
    if (Platform.OS === 'web') {
      startWebListening();
    } else {
      startNativeListening();
    }
  };

  const handleCancelListening = () => {
    hapticLight();
    if (Platform.OS === 'web') {
      stopWebListening(true);
    } else {
      stopNativeListening(true);
    }
  };

  const handleSendText = () => {
    const cleaned = draftText.trim();
    if (!cleaned || orbState === 'thinking') return;
    hapticLight();
    setDraftText('');
    runTextQuery(cleaned);
  };

  const handleChipPress = (chip) => {
    if (orbState === 'thinking') return;
    hapticSelection();
    if (chip.isImport) {
      handleImportDocument();
      return;
    }
    runTextQuery(chip.text);
  };

  const handleImportDocument = async () => {
    if (orbState === 'thinking') return;
    hapticLight();
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: [
          'application/pdf',
          'text/csv',
          'text/plain',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'application/vnd.ms-excel',
        ],
        copyToCacheDirectory: true,
      });
      if (picked.canceled || !picked.assets?.length) return;
      const asset = picked.assets[0];
      setVoiceError('');
      setLiveTranscript('');
      setFinalTranscript(`Importing ${asset.name}…`);
      setCommandResult(null);
      setResultApplied(false);
      setOrbState('thinking');
      const res = await importTimetableFile(asset);
      handleResult(res, `Imported ${asset.name}`);
    } catch (err) {
      setOrbState('idle');
      setVoiceError(err?.message || 'Failed to import timetable document.');
      hapticError();
    }
  };

  const handleApplyAction = async (overrideResult) => {
    const targetResult =
      overrideResult && typeof overrideResult === 'object' && overrideResult.intent
        ? overrideResult
        : commandResult;
    if (!targetResult || applying) return;
    setApplying(true);
    try {
      const confirmation = await executeCommandResult(targetResult);
      hapticSuccess();
      const msg =
        typeof confirmation === 'string' && confirmation
          ? confirmation
          : 'Applied changes';
      setResultApplied(true);
      setAppliedMessage(msg);
      if (onToast) onToast(msg);

      if (targetResult.intent === 'start_timer') {
        setActiveTab('focus');
      }
    } catch (err) {
      hapticError();
      setVoiceError(err?.message || 'Failed to apply action.');
    } finally {
      setApplying(false);
    }
  };

  const handleUndo = async () => {
    hapticLight();
    await undoBlockChanges();
    setResultApplied(false);
    setAppliedMessage('');
    if (onToast) onToast('Undid last schedule change');
  };

  const handleDismissCard = () => {
    hapticLight();
    setCommandResult(null);
    setResultApplied(false);
    setFinalTranscript('');
    setVoiceError('');
  };

  const toggleSpeakReplies = () => {
    hapticSelection();
    if (speakReplies) {
      try {
        Speech.stop();
      } catch {
        // ignore
      }
    }
    updateSettings({ speakReplies: !speakReplies });
  };

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: theme.bg }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 12 : 0}
    >
      {/* Minimalist Top Bar */}
      <View style={styles.topBar}>
        <View style={styles.brandRow}>
          <Image
            source={require('../../assets/icon.png')}
            style={styles.brandLogo}
          />
          <Text style={[styles.wordmark, { color: theme.ink }]}>Cadence</Text>
        </View>

        <View style={styles.topActions}>
          {onOpenGuide ? (
            <Pressable
              onPress={() => {
                hapticSelection();
                onOpenGuide();
              }}
              accessibilityRole="button"
              accessibilityLabel="Open onboarding and timetable format guide"
              style={({ pressed }) => [
                styles.iconCircle,
                {
                  backgroundColor: theme.surface,
                  borderColor: theme.border,
                  transform: [{ scale: pressed ? 0.96 : 1 }],
                },
              ]}
            >
              <Ionicons name="help-outline" size={18} color={theme.inkSecondary} />
            </Pressable>
          ) : null}

          <Pressable
            onPress={() => {
              hapticSelection();
              onOpenSettings();
            }}
            accessibilityRole="button"
            accessibilityLabel="Open Gemma AI settings"
            style={({ pressed }) => [
              styles.gemmaPill,
              {
                backgroundColor: isUsingGemma ? theme.accentSoft : theme.amberSoft,
                borderColor: isUsingGemma ? theme.accent : theme.amber,
                transform: [{ scale: pressed ? 0.97 : 1 }],
              },
            ]}
          >
            <View
              style={[
                styles.statusDot,
                { backgroundColor: isUsingGemma ? theme.accent : theme.amber },
              ]}
            />
            <Text
              style={[
                styles.gemmaPillText,
                { color: isUsingGemma ? theme.accent : theme.amber },
              ]}
            >
              {isUsingGemma ? 'OpenRouter · Ready' : 'Offline · Add Key'}
            </Text>
          </Pressable>

          <Pressable
            onPress={toggleSpeakReplies}
            accessibilityRole="button"
            accessibilityLabel={
              speakReplies ? 'Mute spoken replies' : 'Enable spoken replies'
            }
            style={({ pressed }) => [
              styles.iconCircle,
              {
                backgroundColor: speakReplies ? theme.accentSoft : theme.surface,
                borderColor: speakReplies ? theme.accent : theme.border,
                transform: [{ scale: pressed ? 0.96 : 1 }],
              },
            ]}
          >
            <Ionicons
              name={speakReplies ? 'volume-high-outline' : 'volume-mute-outline'}
              size={19}
              color={speakReplies ? theme.accent : theme.inkSecondary}
            />
          </Pressable>
        </View>
      </View>

      {/* Scrollable Voice Center Stage */}
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* Compact Live Now Pill */}
        {nowInfo ? (
          <Pressable
            onPress={() => {
              hapticSelection();
              setActiveTab('focus');
            }}
            accessibilityRole="button"
            accessibilityLabel={`Jump to focus timer for ${nowInfo.label}`}
            style={({ pressed }) => [
              styles.nowPill,
              {
                backgroundColor: theme.surface,
                borderColor: theme.border,
                transform: [{ scale: pressed ? 0.98 : 1 }],
              },
            ]}
          >
            <View style={[styles.nowDot, { backgroundColor: nowInfo.color }]} />
            <Text style={[styles.nowPrefix, { color: theme.inkMuted }]}>
              {nowInfo.prefix}
            </Text>
            <Text style={[styles.nowSep, { color: theme.borderStrong }]}>·</Text>
            <Text
              style={[styles.nowLabel, { color: theme.ink }]}
              numberOfLines={1}
            >
              {nowInfo.label}
            </Text>
            {nowInfo.suffix ? (
              <>
                <Text style={[styles.nowSep, { color: theme.borderStrong }]}>·</Text>
                <Text
                  style={[styles.nowTime, { color: theme.inkSecondary }, TABULAR_NUMS]}
                >
                  {nowInfo.suffix}
                </Text>
              </>
            ) : null}
            <Ionicons
              name="chevron-forward"
              size={14}
              color={theme.inkMuted}
              style={{ marginLeft: 2 }}
            />
          </Pressable>
        ) : null}

        {/* Sculptural Voice Orb */}
        <View style={[styles.orbSection, commandResult && styles.orbSectionCompact]}>
          <VoiceOrb
            state={orbState}
            metering={metering}
            onPress={handleOrbPress}
            onCancel={handleCancelListening}
            isUsingGemma={isUsingGemma}
            theme={theme}
          />
        </View>

        {/* Live or Final Transcript */}
        {liveTranscript ? (
          <View style={styles.transcriptBox}>
            <Text style={[styles.liveTranscript, { color: theme.ink }]}>
              “{liveTranscript}”
            </Text>
          </View>
        ) : finalTranscript && !commandResult ? (
          <View style={styles.transcriptBox}>
            <Text style={[styles.finalTranscript, { color: theme.inkSecondary }]}>
              “{finalTranscript}”
            </Text>
          </View>
        ) : null}

        {/* Inline Error Message */}
        {voiceError ? (
          <View
            style={[
              styles.errorBox,
              { backgroundColor: theme.dangerSoft, borderColor: theme.danger },
            ]}
          >
            <Ionicons name="alert-circle-outline" size={18} color={theme.danger} />
            <Text style={[styles.errorText, { color: theme.danger }]}>
              {voiceError}
            </Text>
          </View>
        ) : null}

        {/* Active Action Card OR Idle Example Command Chips */}
        {commandResult ? (
          <View style={styles.resultSection}>
            {finalTranscript ? (
              <Text
                style={[styles.heardCaption, { color: theme.inkMuted }]}
                numberOfLines={2}
              >
                “{finalTranscript}”
              </Text>
            ) : null}
            <ActionCard
              result={commandResult}
              blocks={blocks}
              applied={resultApplied}
              appliedMessage={appliedMessage}
              applying={applying}
              canUndo={canUndo}
              onApply={handleApplyAction}
              onDismiss={handleDismissCard}
              onUndo={handleUndo}
              theme={theme}
            />
          </View>
        ) : (
          <View style={styles.chipsSection}>
            <Text style={[styles.chipsHeader, { color: theme.inkMuted }]}>
              Try saying or tapping
            </Text>
            <View style={styles.chipsList}>
              {EXAMPLE_CHIPS.map((chip) => (
                <Pressable
                  key={chip.id}
                  onPress={() => handleChipPress(chip)}
                  disabled={orbState === 'thinking'}
                  style={({ pressed }) => [
                    styles.exampleChip,
                    {
                      backgroundColor: theme.surface,
                      borderColor: theme.border,
                      transform: [{ scale: pressed ? 0.98 : 1 }],
                    },
                  ]}
                >
                  <Ionicons
                    name={chip.icon}
                    size={16}
                    color={theme.accent}
                    style={{ marginRight: 10 }}
                  />
                  <Text
                    style={[styles.exampleChipText, { color: theme.ink }]}
                    numberOfLines={2}
                  >
                    {chip.isImport ? chip.text : `“${chip.text}”`}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}
      </ScrollView>

      {/* Discreet Bottom Quick Command Bar */}
      <View
        style={[
          styles.commandBarWrap,
          { backgroundColor: theme.bg, borderTopColor: theme.border },
        ]}
      >
        <Pressable
          onPress={handleImportDocument}
          disabled={orbState === 'thinking'}
          accessibilityRole="button"
          accessibilityLabel="Import timetable document"
          style={({ pressed }) => [
            styles.importBtn,
            {
              backgroundColor: theme.surface,
              borderColor: theme.borderStrong,
              opacity: orbState === 'thinking' ? 0.5 : 1,
              transform: [{ scale: pressed ? 0.95 : 1 }],
            },
          ]}
        >
          <Ionicons
            name="document-attach-outline"
            size={20}
            color={theme.accent}
          />
        </Pressable>

        <View
          style={[
            styles.commandBar,
            { backgroundColor: theme.surface, borderColor: theme.borderStrong },
          ]}
        >
          <TextInput
            ref={inputRef}
            value={draftText}
            onChangeText={setDraftText}
            onSubmitEditing={handleSendText}
            placeholder="Type or dictate a command…"
            placeholderTextColor={theme.inkMuted}
            returnKeyType="send"
            editable={orbState !== 'thinking'}
            style={[styles.commandInput, { color: theme.ink }]}
          />
          <Pressable
            onPress={handleSendText}
            disabled={!draftText.trim() || orbState === 'thinking'}
            accessibilityRole="button"
            accessibilityLabel="Send text command"
            style={({ pressed }) => [
              styles.sendBtn,
              {
                backgroundColor: draftText.trim() ? theme.primary : theme.surfaceAlt,
                transform: [{ scale: pressed ? 0.95 : 1 }],
              },
            ]}
          >
            <Ionicons
              name="arrow-up"
              size={19}
              color={draftText.trim() ? theme.primaryInk : theme.inkMuted}
            />
          </Pressable>
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 8,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  brandLogo: {
    width: 24,
    height: 24,
    borderRadius: 6,
  },
  wordmark: {
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.6,
  },
  topActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  gemmaPill: {
    minHeight: 38,
    paddingHorizontal: 11,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  gemmaPillText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  iconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: 18,
    paddingTop: 6,
    paddingBottom: 20,
    alignItems: 'center',
  },
  nowPill: {
    minHeight: 38,
    maxWidth: '100%',
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  nowDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  nowPrefix: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  nowSep: {
    fontSize: 13,
    fontWeight: '700',
  },
  nowLabel: {
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1,
  },
  nowTime: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  orbSection: {
    marginTop: 22,
    marginBottom: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  orbSectionCompact: {
    marginTop: 10,
    marginBottom: 10,
  },
  transcriptBox: {
    width: '100%',
    paddingHorizontal: 12,
    marginBottom: 12,
    alignItems: 'center',
  },
  liveTranscript: {
    fontSize: 17,
    fontWeight: '600',
    textAlign: 'center',
    lineHeight: 24,
  },
  finalTranscript: {
    fontSize: 15,
    textAlign: 'center',
    lineHeight: 21,
  },
  errorBox: {
    width: '100%',
    borderRadius: RADIUS.md,
    borderWidth: 1,
    padding: 12,
    marginBottom: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  errorText: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: '600',
    lineHeight: 19,
  },
  resultSection: {
    width: '100%',
    gap: 8,
    marginTop: 4,
  },
  heardCaption: {
    fontSize: 13,
    textAlign: 'center',
    fontStyle: 'italic',
    paddingHorizontal: 8,
  },
  chipsSection: {
    width: '100%',
    marginTop: 10,
    gap: 10,
  },
  chipsHeader: {
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },
  chipsList: {
    gap: 8,
  },
  exampleChip: {
    minHeight: 48,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
  },
  exampleChipText: {
    flex: 1,
    fontSize: 14,
    fontWeight: '500',
    lineHeight: 19,
  },
  commandBarWrap: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  importBtn: {
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  commandBar: {
    flex: 1,
    minHeight: 48,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    paddingLeft: 16,
    paddingRight: 5,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  commandInput: {
    flex: 1,
    fontSize: 16,
    paddingVertical: 9,
  },
  sendBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
