import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  Pressable,
  ScrollView,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useApp } from '../context/AppContext';
import {
  RADIUS,
  TABULAR_NUMS,
  cardShadow,
  formatClockMMSS,
  formatDuration,
  getCategory,
  getCategoryTint,
  hapticLight,
  hapticMedium,
  hapticSelection,
  hapticSuccess,
} from '../theme/tokens';

const MODES = [
  { key: 'block', label: 'Current Block' },
  { key: 'pomodoro', label: 'Pomodoro' },
  { key: 'stopwatch', label: 'Stopwatch' },
];

export default function FocusScreen({ theme, onToast }) {
  const {
    tasks,
    categories,
    timer,
    settings,
    currentBlockInfo,
    startTimer,
    pauseTimer,
    resumeTimer,
    resetTimer,
    switchTimerMode,
    logFocusSession,
  } = useApp();

  const [showLogPanel, setShowLogPanel] = useState(false);
  const [focusRating, setFocusRating] = useState(4);
  const [logNotes, setLogNotes] = useState('');
  const [customMinutes, setCustomMinutes] = useState(null);

  const isDark = theme.mode === 'dark';
  const mode = timer?.mode || 'pomodoro';
  const isRunning = Boolean(timer?.running);
  const elapsedSeconds = Number(timer?.elapsedSeconds || 0);
  const targetSeconds = Number(timer?.targetSeconds || (settings?.pomodoroWorkMin || 50) * 60);
  const secondsLeft = Number(timer?.secondsLeft ?? targetSeconds);

  const currentBlock =
    currentBlockInfo?.currentBlock ||
    currentBlockInfo?.current ||
    null;

  const activeCategorySlug =
    timer?.categorySlug || currentBlock?.categorySlug || 'study';
  const activeCat = getCategory(activeCategorySlug, categories);

  const activeTasks = useMemo(() => {
    return (tasks || []).filter((t) => t.status !== 'done');
  }, [tasks]);

  const attachedTask = useMemo(() => {
    if (!timer?.taskId) return null;
    return activeTasks.find((t) => t.id === timer.taskId) || null;
  }, [activeTasks, timer?.taskId]);

  const displaySeconds = mode === 'stopwatch' ? elapsedSeconds : secondsLeft;

  const progressRatio = useMemo(() => {
    if (mode === 'stopwatch') {
      return Math.min(1, (elapsedSeconds % 3600) / 3600);
    }
    if (targetSeconds <= 0) return 0;
    return Math.max(0, Math.min(1, (targetSeconds - secondsLeft) / targetSeconds));
  }, [mode, elapsedSeconds, targetSeconds, secondsLeft]);

  const handleModeSwitch = (nextMode) => {
    hapticSelection();
    switchTimerMode(nextMode);
  };

  const handleStartPause = () => {
    hapticMedium();
    if (isRunning) {
      pauseTimer();
      return;
    }
    if (elapsedSeconds > 0 && (mode === 'stopwatch' || secondsLeft > 0)) {
      resumeTimer();
      return;
    }
    const defaultMin =
      mode === 'block'
        ? currentBlockInfo?.minutesRemaining ||
          currentBlock?.durationMinutes ||
          60
        : settings?.pomodoroWorkMin || 50;
    startTimer({
      mode,
      durationMinutes: defaultMin,
      categorySlug: activeCategorySlug,
      blockId: mode === 'block' ? currentBlock?.id || null : timer?.blockId || null,
      taskId: timer?.taskId || null,
    });
  };

  const handleReset = () => {
    hapticLight();
    resetTimer();
    setShowLogPanel(false);
  };

  const handleSelectCategory = (slug) => {
    hapticSelection();
    startTimer({
      mode,
      durationMinutes: Math.max(1, Math.round(targetSeconds / 60)),
      categorySlug: slug,
      blockId: timer?.blockId || null,
      taskId: timer?.taskId || null,
      autoStart: isRunning,
    });
    if (!isRunning) {
      pauseTimer();
    }
  };

  const handleSelectTask = (task) => {
    hapticSelection();
    const isSame = timer?.taskId === task.id;
    const nextTaskId = isSame ? null : task.id;
    const nextCat = isSame ? activeCategorySlug : task.categorySlug;
    startTimer({
      mode,
      durationMinutes:
        !isSame && task.estimateMinutes && mode === 'pomodoro'
          ? task.estimateMinutes
          : Math.max(1, Math.round(targetSeconds / 60)),
      categorySlug: nextCat,
      blockId: timer?.blockId || null,
      taskId: nextTaskId,
      autoStart: isRunning,
    });
    if (!isRunning) {
      pauseTimer();
    }
  };

  const openLogPanel = () => {
    hapticLight();
    if (isRunning) {
      pauseTimer();
    }
    const loggedMins = Math.max(
      5,
      Math.round((elapsedSeconds > 60 ? elapsedSeconds : targetSeconds) / 60)
    );
    setCustomMinutes(loggedMins);
    setFocusRating(4);
    setLogNotes('');
    setShowLogPanel(true);
  };

  const handleSaveSession = async () => {
    const mins = Math.max(1, Number(customMinutes) || 25);
    hapticSuccess();
    await logFocusSession({
      categorySlug: activeCategorySlug,
      blockId: timer?.blockId || currentBlock?.id || null,
      taskId: timer?.taskId || null,
      mode,
      durationMinutes: mins,
      focusRating,
      notes: logNotes.trim(),
    });
    resetTimer();
    setShowLogPanel(false);
    setLogNotes('');
    if (onToast) {
      onToast(`Logged ${formatDuration(mins)} of ${activeCat.shortName}`);
    }
  };

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: theme.bg }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* Header */}
        <View style={styles.header}>
          <Text style={[styles.title, { color: theme.ink }]}>Focus</Text>
          {currentBlock ? (
            <View
              style={[
                styles.nowBadge,
                { backgroundColor: theme.surface, borderColor: theme.border },
              ]}
            >
              <View
                style={[
                  styles.nowDot,
                  { backgroundColor: getCategory(currentBlock.categorySlug).color },
                ]}
              />
              <Text
                style={[styles.nowText, { color: theme.inkSecondary }]}
                numberOfLines={1}
              >
                Block: {currentBlock.label}
              </Text>
            </View>
          ) : null}
        </View>

        {/* Mode Segmented Control */}
        <View
          style={[
            styles.modeTrack,
            { backgroundColor: theme.surfaceAlt, borderColor: theme.border },
          ]}
        >
          {MODES.map((m) => {
            const active = mode === m.key;
            return (
              <Pressable
                key={m.key}
                onPress={() => handleModeSwitch(m.key)}
                style={[
                  styles.modeBtn,
                  active && {
                    backgroundColor: theme.surface,
                    borderColor: theme.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.modeText,
                    { color: active ? theme.ink : theme.inkSecondary },
                  ]}
                >
                  {m.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Sculptural Clock Frame */}
        <View
          style={[
            styles.clockCard,
            {
              backgroundColor: theme.surface,
              borderColor: isRunning ? activeCat.color : theme.border,
            },
            cardShadow(theme),
          ]}
        >
          {/* Active Category Pill */}
          <View
            style={[
              styles.activeCatPill,
              { backgroundColor: getCategoryTint(activeCat.slug, isDark, categories) },
            ]}
          >
            <View style={[styles.catDot, { backgroundColor: activeCat.color }]} />
            <Text style={[styles.activeCatText, { color: activeCat.color }]}>
              {activeCat.name}
            </Text>
          </View>

          {/* Circular-framed High-Contrast Clock */}
          <View
            style={[
              styles.dialRing,
              {
                borderColor: isRunning ? activeCat.color : theme.borderStrong,
                backgroundColor: theme.bg,
              },
            ]}
          >
            <Text style={[styles.clockDigits, { color: theme.ink }, TABULAR_NUMS]}>
              {formatClockMMSS(displaySeconds)}
            </Text>
            <Text style={[styles.clockSub, { color: theme.inkSecondary }, TABULAR_NUMS]}>
              {isRunning
                ? mode === 'stopwatch'
                  ? 'Elapsed'
                  : 'In deep work'
                : elapsedSeconds > 0
                ? 'Paused'
                : mode === 'stopwatch'
                ? 'Ready to count up'
                : `${formatDuration(Math.round(targetSeconds / 60))} target`}
            </Text>
          </View>

          {/* Linear Progress Strip */}
          <View style={[styles.progressTrack, { backgroundColor: theme.surfaceMuted }]}>
            <View
              style={[
                styles.progressFill,
                {
                  backgroundColor: activeCat.color,
                  width: `${Math.round(progressRatio * 100)}%`,
                },
              ]}
            />
          </View>

          {attachedTask ? (
            <View
              style={[
                styles.attachedTaskRow,
                { backgroundColor: theme.surfaceAlt },
              ]}
            >
              <Ionicons name="checkbox-outline" size={15} color={theme.accent} />
              <Text
                style={[styles.attachedTaskText, { color: theme.ink }]}
                numberOfLines={1}
              >
                {attachedTask.title}
              </Text>
            </View>
          ) : null}

          {/* Primary Controls */}
          <View style={styles.controlsRow}>
            <Pressable
              onPress={handleStartPause}
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.primaryControl,
                {
                  backgroundColor: isRunning ? theme.amber : theme.primary,
                  transform: [{ scale: pressed ? 0.97 : 1 }],
                },
              ]}
            >
              <Ionicons
                name={isRunning ? 'pause' : 'play'}
                size={20}
                color={isRunning ? '#FFFFFF' : theme.primaryInk}
              />
              <Text
                style={[
                  styles.primaryControlText,
                  { color: isRunning ? '#FFFFFF' : theme.primaryInk },
                ]}
              >
                {isRunning
                  ? 'Pause'
                  : elapsedSeconds > 0
                  ? 'Resume'
                  : 'Start Focus'}
              </Text>
            </Pressable>

            <Pressable
              onPress={handleReset}
              accessibilityRole="button"
              accessibilityLabel="Reset focus timer"
              style={({ pressed }) => [
                styles.iconControl,
                {
                  backgroundColor: theme.surfaceAlt,
                  borderColor: theme.border,
                  transform: [{ scale: pressed ? 0.96 : 1 }],
                },
              ]}
            >
              <Ionicons name="refresh" size={20} color={theme.ink} />
            </Pressable>
          </View>

          <Pressable
            onPress={openLogPanel}
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.logBtn,
              {
                backgroundColor: theme.accentSoft,
                borderColor: theme.accent,
                transform: [{ scale: pressed ? 0.98 : 1 }],
              },
            ]}
          >
            <Ionicons name="checkmark-circle-outline" size={18} color={theme.accent} />
            <Text style={[styles.logBtnText, { color: theme.accent }]}>
              Complete & Log Session
            </Text>
          </Pressable>
        </View>

        {/* Inline Complete & Log Card */}
        {showLogPanel ? (
          <View
            style={[
              styles.logCard,
              { backgroundColor: theme.surface, borderColor: theme.accent },
              cardShadow(theme),
            ]}
          >
            <View style={styles.logHeader}>
              <Text style={[styles.logTitle, { color: theme.ink }]}>
                Log Focus Session
              </Text>
              <Pressable
                onPress={() => setShowLogPanel(false)}
                hitSlop={8}
                style={styles.logClose}
              >
                <Ionicons name="close" size={20} color={theme.inkSecondary} />
              </Pressable>
            </View>

            {/* Duration adjuster */}
            <View style={styles.logRow}>
              <Text style={[styles.logLabel, { color: theme.inkSecondary }]}>
                Duration
              </Text>
              <View style={styles.durAdjust}>
                <Pressable
                  onPress={() => {
                    hapticSelection();
                    setCustomMinutes((m) => Math.max(5, (m || 25) - 5));
                  }}
                  style={[styles.durBtn, { backgroundColor: theme.surfaceAlt }]}
                >
                  <Ionicons name="remove" size={18} color={theme.ink} />
                </Pressable>
                <Text style={[styles.durVal, { color: theme.ink }, TABULAR_NUMS]}>
                  {formatDuration(customMinutes || 25)}
                </Text>
                <Pressable
                  onPress={() => {
                    hapticSelection();
                    setCustomMinutes((m) => Math.min(240, (m || 25) + 5));
                  }}
                  style={[styles.durBtn, { backgroundColor: theme.surfaceAlt }]}
                >
                  <Ionicons name="add" size={18} color={theme.ink} />
                </Pressable>
              </View>
            </View>

            {/* 1–5 Focus Rating */}
            <View style={styles.ratingBlock}>
              <Text style={[styles.logLabel, { color: theme.inkSecondary }]}>
                Focus Rating (1–5)
              </Text>
              <View style={styles.ratingRow}>
                {[1, 2, 3, 4, 5].map((num) => {
                  const active = focusRating === num;
                  return (
                    <Pressable
                      key={num}
                      onPress={() => {
                        hapticSelection();
                        setFocusRating(num);
                      }}
                      style={({ pressed }) => [
                        styles.ratingBtn,
                        {
                          backgroundColor: active ? theme.primary : theme.bg,
                          borderColor: active ? theme.primary : theme.border,
                          transform: [{ scale: pressed ? 0.95 : 1 }],
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.ratingBtnText,
                          { color: active ? theme.primaryInk : theme.ink },
                          TABULAR_NUMS,
                        ]}
                      >
                        {num}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {/* Short Reflection Note */}
            <TextInput
              value={logNotes}
              onChangeText={setLogNotes}
              placeholder="What did you finish or unblock?"
              placeholderTextColor={theme.inkMuted}
              multiline
              style={[
                styles.logInput,
                {
                  backgroundColor: theme.bg,
                  borderColor: theme.borderStrong,
                  color: theme.ink,
                },
              ]}
            />

            <Pressable
              onPress={handleSaveSession}
              style={({ pressed }) => [
                styles.saveSessionBtn,
                {
                  backgroundColor: theme.primary,
                  transform: [{ scale: pressed ? 0.98 : 1 }],
                },
              ]}
            >
              <Ionicons name="checkmark" size={18} color={theme.primaryInk} />
              <Text style={[styles.saveSessionText, { color: theme.primaryInk }]}>
                Save Focus Session
              </Text>
            </Pressable>
          </View>
        ) : null}

        {/* Category Selector Strip */}
        {/* Category Selector (shown when custom categories exist) */}
        {(categories || []).filter((c) => c.slug !== 'personal').length > 0 ? (
          <View style={styles.selectorSection}>
            <Text style={[styles.selectorTitle, { color: theme.inkSecondary }]}>
              Category
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipRow}
            >
              {(categories || [])
                .filter((c) => c.slug !== 'personal')
                .map((cat) => {
                  const active = cat.slug === activeCategorySlug;
                  return (
                    <Pressable
                      key={cat.slug}
                      onPress={() => handleSelectCategory(cat.slug)}
                      style={({ pressed }) => [
                        styles.selectChip,
                        {
                          backgroundColor: active
                            ? getCategoryTint(cat.slug, isDark, categories)
                            : theme.surface,
                          borderColor: active ? cat.color : theme.border,
                          transform: [{ scale: pressed ? 0.97 : 1 }],
                        },
                      ]}
                    >
                      <View style={[styles.catDot, { backgroundColor: cat.color }]} />
                      <Text
                        style={[
                          styles.selectChipText,
                          { color: active ? cat.color : theme.ink },
                        ]}
                      >
                        {cat.shortName || cat.name}
                      </Text>
                    </Pressable>
                  );
                })}
            </ScrollView>
          </View>
        ) : null}

        {/* Attach Active Task Selector */}
        <View style={styles.selectorSection}>
          <Text style={[styles.selectorTitle, { color: theme.inkSecondary }]}>
            Attach Active Task (optional)
          </Text>
          {activeTasks.length === 0 ? (
            <Text style={[styles.emptyHint, { color: theme.inkMuted }]}>
              No active tasks yet — add one via Voice or Tasks.
            </Text>
          ) : (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipRow}
            >
              {activeTasks.slice(0, 12).map((t) => {
                const selected = timer?.taskId === t.id;
                const cat = getCategory(t.categorySlug);
                return (
                  <Pressable
                    key={t.id}
                    onPress={() => handleSelectTask(t)}
                    style={({ pressed }) => [
                      styles.taskChip,
                      {
                        backgroundColor: selected ? theme.accentSoft : theme.surface,
                        borderColor: selected ? theme.accent : theme.border,
                        transform: [{ scale: pressed ? 0.97 : 1 }],
                      },
                    ]}
                  >
                    <View style={[styles.catDot, { backgroundColor: cat.color }]} />
                    <Text
                      style={[
                        styles.taskChipText,
                        { color: selected ? theme.accent : theme.ink },
                      ]}
                      numberOfLines={1}
                    >
                      {t.title}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: 32,
    gap: 16,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  title: {
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.5,
  },
  nowBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    maxWidth: '62%',
  },
  nowDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  nowText: {
    fontSize: 12,
    fontWeight: '600',
    flexShrink: 1,
  },
  modeTrack: {
    flexDirection: 'row',
    borderRadius: RADIUS.md,
    borderWidth: 1,
    padding: 4,
    gap: 4,
  },
  modeBtn: {
    flex: 1,
    minHeight: 40,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeText: {
    fontSize: 13,
    fontWeight: '700',
  },
  clockCard: {
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    padding: 20,
    alignItems: 'center',
    gap: 16,
  },
  activeCatPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  catDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  activeCatText: {
    fontSize: 13,
    fontWeight: '700',
  },
  dialRing: {
    width: 214,
    height: 214,
    borderRadius: 107,
    borderWidth: 2.5,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  clockDigits: {
    fontSize: 50,
    fontWeight: '700',
    letterSpacing: -1.5,
  },
  clockSub: {
    fontSize: 13,
    fontWeight: '600',
  },
  progressTrack: {
    width: '100%',
    height: 5,
    borderRadius: 3,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 3,
  },
  attachedTaskRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: RADIUS.sm,
  },
  attachedTaskText: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: '600',
  },
  controlsRow: {
    width: '100%',
    flexDirection: 'row',
    gap: 10,
  },
  primaryControl: {
    flex: 1,
    minHeight: 52,
    borderRadius: RADIUS.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryControlText: {
    fontSize: 16,
    fontWeight: '700',
  },
  iconControl: {
    width: 52,
    height: 52,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logBtn: {
    width: '100%',
    minHeight: 46,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  logBtnText: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  logCard: {
    borderRadius: RADIUS.lg,
    borderWidth: 1.5,
    padding: 16,
    gap: 14,
  },
  logHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  logTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  logClose: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  logLabel: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  durAdjust: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  durBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  durVal: {
    fontSize: 16,
    fontWeight: '700',
    minWidth: 52,
    textAlign: 'center',
  },
  ratingBlock: {
    gap: 8,
  },
  ratingRow: {
    flexDirection: 'row',
    gap: 8,
  },
  ratingBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ratingBtnText: {
    fontSize: 16,
    fontWeight: '700',
  },
  logInput: {
    minHeight: 72,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 10,
    fontSize: 16,
    textAlignVertical: 'top',
  },
  saveSessionBtn: {
    minHeight: 48,
    borderRadius: RADIUS.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  saveSessionText: {
    fontSize: 15,
    fontWeight: '700',
  },
  selectorSection: {
    gap: 8,
  },
  selectorTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  chipRow: {
    gap: 8,
    paddingRight: 16,
  },
  selectChip: {
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  selectChipText: {
    fontSize: 13,
    fontWeight: '600',
  },
  taskChip: {
    minHeight: 40,
    maxWidth: 210,
    paddingHorizontal: 12,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  taskChipText: {
    fontSize: 13,
    fontWeight: '600',
    flexShrink: 1,
  },
  emptyHint: {
    fontSize: 13,
  },
});
