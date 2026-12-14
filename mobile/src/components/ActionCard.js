import React, { useEffect, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  useReducedMotion,
} from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import {
  DAYS_SHORT,
  EASE_OUT,
  RADIUS,
  TABULAR_NUMS,
  cardShadow,
  formatDuration,
  formatTimeRange,
  getCategory,
  getCategoryTint,
  getPriorityMeta,
} from '../theme/tokens';

function getIntentMeta(intent) {
  switch (intent) {
    case 'rebalance_kitchen':
      return { label: 'Schedule Rebalance', icon: 'calendar-outline', cta: 'Apply Changes' };
    case 'swap_blocks':
      return { label: 'Swap Blocks', icon: 'swap-horizontal-outline', cta: 'Apply Swap' };
    case 'set_flex_days':
      return { label: 'Flex Days', icon: 'options-outline', cta: 'Update Flex Days' };
    case 'update_notifications':
      return { label: 'Notifications', icon: 'notifications-outline', cta: 'Apply Alerts' };
    case 'add_tasks':
      return { label: 'New Tasks', icon: 'checkbox-outline', cta: 'Add Tasks' };
    case 'start_timer':
      return { label: 'Focus Timer', icon: 'timer-outline', cta: 'Start Focus Now' };
    case 'log_session':
      return { label: 'Log Session', icon: 'checkmark-circle-outline', cta: 'Log Session' };
    case 'daily_brief':
      return { label: 'Daily Brief', icon: 'sparkles-outline', cta: null };
    case 'query':
    default:
      return { label: 'Answer', icon: 'chatbubble-ellipses-outline', cta: null };
  }
}

function findBlockTimeLabel(blocks, dayOfWeek, slotIndex) {
  if (!Array.isArray(blocks)) return '';
  const match = blocks.find(
    (b) => b.dayOfWeek === dayOfWeek && b.slotIndex === slotIndex
  );
  if (!match) return `Slot ${Number(slotIndex) + 1}`;
  return formatTimeRange(match.startTime, match.endTime);
}

export default function ActionCard({
  result,
  blocks = [],
  applied = false,
  appliedMessage = '',
  applying = false,
  canUndo = false,
  onApply,
  onDismiss,
  onUndo,
  theme,
}) {
  const reducedMotion = useReducedMotion();
  const appear = useSharedValue(reducedMotion ? 1 : 0);
  const [editableChanges, setEditableChanges] = useState([]);
  const [flexDaysDraft, setFlexDaysDraft] = useState([]);

  useEffect(() => {
    const rawFlex = Array.isArray(result?.proposedFlexDays) ? result.proposedFlexDays : [];
    const flexSet = new Set(rawFlex);
    setFlexDaysDraft(rawFlex);
    const rawChanges = Array.isArray(result?.proposedChanges) ? result.proposedChanges : [];
    setEditableChanges(
      rawChanges.map((chg) => ({
        ...chg,
        isFlexible:
          typeof chg.isFlexible === 'boolean' ? chg.isFlexible : flexSet.has(chg.dayOfWeek),
      }))
    );
  }, [result]);

  useEffect(() => {
    if (reducedMotion) {
      appear.set(1);
    } else {
      appear.set(0);
      appear.set(withTiming(1, { duration: 220, easing: EASE_OUT }));
    }
  }, [result, reducedMotion, appear]);

  const cardAnimStyle = useAnimatedStyle(() => {
    const v = appear.get();
    return {
      opacity: v,
      transform: [
        { translateY: reducedMotion ? 0 : (1 - v) * 8 },
        { scale: reducedMotion ? 1 : 0.97 + v * 0.03 },
      ],
    };
  }, [reducedMotion]);

  if (!result) return null;

  const isDark = theme.mode === 'dark';
  const meta = getIntentMeta(result.intent);
  const changes = editableChanges;
  const tasks = Array.isArray(result.proposedTasks) ? result.proposedTasks : [];
  const timerAction = result.timerAction || null;
  const sessionAction = result.sessionAction || null;
  const swapAction = result.swapAction || null;
  const briefing = result.briefing || null;
  const proposedFlexDays = Array.isArray(result.proposedFlexDays)
    ? flexDaysDraft
    : null;
  const notificationPatch = result.notificationPatch || null;

  const toggleDraftFlexDay = (dayIdx) => {
    if (applied) return;
    setFlexDaysDraft((prev) => {
      const exists = prev.includes(dayIdx);
      const nextDays = exists ? prev.filter((d) => d !== dayIdx) : [...prev, dayIdx].sort((a, b) => a - b);
      setEditableChanges((prevChg) =>
        prevChg.map((chg) =>
          chg.dayOfWeek === dayIdx ? { ...chg, isFlexible: !exists } : chg
        )
      );
      return nextDays;
    });
  };

  const toggleChangeFlexible = (idx) => {
    if (applied) return;
    setEditableChanges((prev) =>
      prev.map((chg, i) => (i === idx ? { ...chg, isFlexible: !chg.isFlexible } : chg))
    );
  };

  const handleApplyPress = () => {
    if (typeof onApply !== 'function') return;
    if (changes.length > 0) {
      onApply({
        ...result,
        proposedChanges: editableChanges,
        proposedFlexDays: flexDaysDraft,
      });
    } else {
      onApply(result);
    }
  };

  const hasAction =
    !applied &&
    Boolean(meta.cta) &&
    (changes.length > 0 ||
      tasks.length > 0 ||
      Boolean(timerAction) ||
      Boolean(sessionAction) ||
      Boolean(swapAction) ||
      proposedFlexDays !== null ||
      Boolean(notificationPatch));

  const ctaLabel =
    result.intent === 'add_tasks' && tasks.length > 1
      ? `Add ${tasks.length} Tasks`
      : result.intent === 'add_tasks'
      ? 'Add Task'
      : meta.cta;

  const engineLabel = result.usedLlm
    ? result.model || 'Gemma 4'
    : 'Local Fallback';
  const latencyLabel =
    typeof result.latencyMs === 'number' ? `${Math.round(result.latencyMs)}ms` : '';

  return (
    <Animated.View
      style={[
        styles.card,
        {
          backgroundColor: theme.surface,
          borderColor: applied ? theme.accent : theme.border,
        },
        cardShadow(theme),
        cardAnimStyle,
      ]}
    >
      {/* Header row */}
      <View style={styles.headerRow}>
        <View style={styles.headerLeft}>
          <View
            style={[
              styles.iconBadge,
              {
                backgroundColor: applied ? theme.accentSoft : theme.surfaceAlt,
              },
            ]}
          >
            <Ionicons
              name={applied ? 'checkmark-circle' : meta.icon}
              size={16}
              color={applied ? theme.accent : theme.ink}
            />
          </View>
          <Text style={[styles.intentTitle, { color: theme.ink }]}>
            {briefing?.title || meta.label}
          </Text>
        </View>

        <View style={[styles.enginePill, { backgroundColor: theme.surfaceAlt }]}>
          <View
            style={[
              styles.engineDot,
              { backgroundColor: result.usedLlm ? theme.accent : theme.inkMuted },
            ]}
          />
          <Text
            style={[styles.engineText, { color: theme.inkSecondary }, TABULAR_NUMS]}
            numberOfLines={1}
          >
            {latencyLabel ? `${engineLabel} · ${latencyLabel}` : engineLabel}
          </Text>
        </View>
      </View>

      {/* Spoken Reply */}
      {result.spokenReply ? (
        <Text style={[styles.replyText, { color: theme.ink }]}>
          {result.spokenReply}
        </Text>
      ) : null}

      {/* Rebalance / Block Changes Preview */}
      {changes.length > 0 ? (
        <View style={{ gap: 8 }}>
          {/* Interactive Flex Days selector for uploads & rebalances */}
          <View style={[styles.flexPickerBox, { backgroundColor: theme.surfaceAlt, borderColor: theme.border }]}>
            <Text style={[styles.flexPickerLabel, { color: theme.inkSecondary }]}>
              Flex Days (tap to toggle flexible vs. fixed days)
            </Text>
            <View style={styles.flexPickerRow}>
              {DAYS_SHORT.map((shortName, dayIdx) => {
                const active = flexDaysDraft.includes(dayIdx);
                return (
                  <Pressable
                    key={shortName}
                    onPress={() => toggleDraftFlexDay(dayIdx)}
                    disabled={applied}
                    style={[
                      styles.flexDayChip,
                      {
                        backgroundColor: active ? theme.kitchenSoft : theme.surface,
                        borderColor: active ? theme.kitchen : theme.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.flexDayChipText,
                        { color: active ? theme.kitchen : theme.inkSecondary },
                      ]}
                    >
                      {shortName}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={[styles.sectionBox, { backgroundColor: theme.surfaceAlt, borderColor: theme.border }]}>
            {changes.map((chg, idx) => {
              const nextCat = getCategory(chg.newCategorySlug);
              const dayLabel = DAYS_SHORT[chg.dayOfWeek] || 'Day';
              const timeLabel =
                chg.startTime && chg.endTime
                  ? formatTimeRange(chg.startTime, chg.endTime)
                  : findBlockTimeLabel(blocks, chg.dayOfWeek, chg.slotIndex);
              const isFlex = Boolean(chg.isFlexible);
              return (
                <View
                  key={`${chg.dayOfWeek}-${chg.startTime || chg.slotIndex}-${idx}`}
                  style={[
                    styles.diffRow,
                    idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                  ]}
                >
                  <View style={[styles.catBar, { backgroundColor: nextCat.color }]} />
                  <View style={styles.diffBody}>
                    <View style={styles.diffHeaderRow}>
                      <Text style={[styles.diffTime, { color: theme.inkSecondary }, TABULAR_NUMS]}>
                        {dayLabel} · {timeLabel}
                      </Text>
                      <Pressable
                        onPress={() => toggleChangeFlexible(idx)}
                        disabled={applied}
                        hitSlop={6}
                        style={[
                          styles.lockPill,
                          {
                            backgroundColor: isFlex ? theme.kitchenSoft : theme.surface,
                            borderColor: isFlex ? theme.kitchen : theme.border,
                          },
                        ]}
                      >
                        <Ionicons
                          name={isFlex ? 'options-outline' : 'lock-closed-outline'}
                          size={11}
                          color={isFlex ? theme.kitchen : theme.inkSecondary}
                        />
                        <Text
                          style={[
                            styles.lockPillText,
                            { color: isFlex ? theme.kitchen : theme.inkSecondary },
                          ]}
                        >
                          {isFlex ? 'Flex' : 'Fixed'}
                        </Text>
                      </Pressable>
                    </View>
                    <View style={styles.diffFlow}>
                      <Text
                        style={[styles.diffOld, { color: theme.inkMuted }]}
                        numberOfLines={1}
                      >
                        {chg.currentLabel || 'Open'}
                      </Text>
                      <Ionicons
                        name="arrow-forward"
                        size={13}
                        color={theme.inkMuted}
                        style={{ marginHorizontal: 5 }}
                      />
                      <Text
                        style={[styles.diffNew, { color: theme.ink }]}
                        numberOfLines={1}
                      >
                        {chg.newLabel || nextCat.name}
                      </Text>
                    </View>
                    {chg.reason ? (
                      <Text style={[styles.diffReason, { color: theme.inkSecondary }]}>
                        {chg.reason}
                      </Text>
                    ) : null}
                  </View>
                </View>
              );
            })}
          </View>
        </View>
      ) : null}

      {/* Swap Action Preview */}
      {swapAction && changes.length === 0 ? (
        <View style={[styles.sectionBox, { backgroundColor: theme.surfaceAlt, borderColor: theme.border }]}>
          <View style={styles.singleRow}>
            <Ionicons name="swap-horizontal" size={18} color={theme.accent} />
            <Text style={[styles.singleRowText, { color: theme.ink }]}>
              {swapAction.summary || 'Swap selected timetable blocks'}
            </Text>
          </View>
        </View>
      ) : null}

      {/* Proposed Tasks Preview */}
      {tasks.length > 0 ? (
        <View style={[styles.sectionBox, { backgroundColor: theme.surfaceAlt, borderColor: theme.border }]}>
          {tasks.map((task, idx) => {
            const cat = getCategory(task.categorySlug);
            const prio = getPriorityMeta(task.priority);
            const slotLabel =
              typeof task.scheduledDay === 'number'
                ? `${DAYS_SHORT[task.scheduledDay] || ''}${
                    typeof task.scheduledSlot === 'number'
                      ? ` · ${findBlockTimeLabel(blocks, task.scheduledDay, task.scheduledSlot)}`
                      : ''
                  }`
                : null;
            return (
              <View
                key={`${task.title}-${idx}`}
                style={[
                  styles.taskRow,
                  idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                ]}
              >
                <View style={[styles.catBar, { backgroundColor: cat.color }]} />
                <View style={styles.taskBody}>
                  <Text style={[styles.taskTitle, { color: theme.ink }]}>
                    {task.title}
                  </Text>
                  <View style={styles.taskMetaRow}>
                    <View
                      style={[
                        styles.miniPill,
                        { backgroundColor: getCategoryTint(cat.slug, isDark) },
                      ]}
                    >
                      <Text style={[styles.miniPillText, { color: cat.color }]}>
                        {cat.shortName}
                      </Text>
                    </View>
                    <View style={[styles.miniPill, { backgroundColor: theme.surface }]}>
                      <Text style={[styles.miniPillText, { color: prio.color }]}>
                        {prio.label}
                      </Text>
                    </View>
                    {task.estimateMinutes ? (
                      <Text style={[styles.metaMuted, { color: theme.inkSecondary }, TABULAR_NUMS]}>
                        {formatDuration(task.estimateMinutes)}
                      </Text>
                    ) : null}
                    {slotLabel ? (
                      <Text style={[styles.metaMuted, { color: theme.inkSecondary }, TABULAR_NUMS]}>
                        {slotLabel}
                      </Text>
                    ) : null}
                  </View>
                </View>
              </View>
            );
          })}
        </View>
      ) : null}

      {/* Timer Action Preview */}
      {timerAction ? (
        <View style={[styles.sectionBox, { backgroundColor: theme.surfaceAlt, borderColor: theme.border }]}>
          <View style={styles.singleRow}>
            <View
              style={[
                styles.catDotLarge,
                { backgroundColor: getCategory(timerAction.categorySlug).color },
              ]}
            />
            <View style={{ flex: 1 }}>
              <Text style={[styles.singleRowText, { color: theme.ink }, TABULAR_NUMS]}>
                {formatDuration(timerAction.durationMinutes || 50)} ·{' '}
                {getCategory(timerAction.categorySlug).name}
              </Text>
              {timerAction.taskTitle ? (
                <Text style={[styles.diffReason, { color: theme.inkSecondary }]}>
                  Task: {timerAction.taskTitle}
                </Text>
              ) : null}
            </View>
          </View>
        </View>
      ) : null}

      {/* Session Log Preview */}
      {sessionAction ? (
        <View style={[styles.sectionBox, { backgroundColor: theme.surfaceAlt, borderColor: theme.border }]}>
          <View style={styles.singleRow}>
            <View
              style={[
                styles.catDotLarge,
                { backgroundColor: getCategory(sessionAction.categorySlug).color },
              ]}
            />
            <View style={{ flex: 1 }}>
              <Text style={[styles.singleRowText, { color: theme.ink }, TABULAR_NUMS]}>
                {formatDuration(sessionAction.durationMinutes || 45)} ·{' '}
                {getCategory(sessionAction.categorySlug).name}
                {sessionAction.focusRating ? ` · ${sessionAction.focusRating}/5` : ''}
              </Text>
              {sessionAction.notes ? (
                <Text style={[styles.diffReason, { color: theme.inkSecondary }]}>
                  {sessionAction.notes}
                </Text>
              ) : null}
            </View>
          </View>
        </View>
      ) : null}

      {/* Flex Days Preview */}
      {proposedFlexDays !== null && changes.length === 0 ? (
        <View style={[styles.sectionBox, { backgroundColor: theme.surfaceAlt, borderColor: theme.border }]}>
          <View style={styles.singleRow}>
            <Ionicons name="options-outline" size={18} color={theme.kitchen} />
            <Text style={[styles.singleRowText, { color: theme.ink }]}>
              {proposedFlexDays.length > 0
                ? `Flex Days: ${proposedFlexDays.map((d) => DAYS_SHORT[d]).filter(Boolean).join(', ')}`
                : 'Flex Days: None (all days core)'}
            </Text>
          </View>
        </View>
      ) : null}

      {/* Notification Patch Preview */}
      {notificationPatch ? (
        <View style={[styles.sectionBox, { backgroundColor: theme.surfaceAlt, borderColor: theme.border }]}>
          <View style={styles.singleRow}>
            <Ionicons name="notifications-outline" size={18} color={theme.accent} />
            <Text style={[styles.singleRowText, { color: theme.ink, flex: 1 }]}>
              {notificationPatch.notificationsEnabled === false
                ? 'Disable schedule & timer notifications'
                : notificationPatch.notifyScope === 'custom'
                ? `Notify only: ${(notificationPatch.notifyCategories || []).join(', ') || 'selected categories'}`
                : notificationPatch.notifyLeadMinutes !== undefined
                ? `Remind ${notificationPatch.notifyLeadMinutes}m before block starts`
                : 'Notify for all scheduled blocks'}
            </Text>
          </View>
        </View>
      ) : null}

      {/* Daily Briefing Preview */}
      {briefing ? (
        <View style={styles.briefContainer}>
          {Array.isArray(briefing.priorities) && briefing.priorities.length > 0 ? (
            <View style={[styles.briefBlock, { backgroundColor: theme.surfaceAlt }]}>
              <Text style={[styles.briefHeading, { color: theme.accent }]}>
                Priorities
              </Text>
              {briefing.priorities.map((item, i) => (
                <Text key={i} style={[styles.briefBullet, { color: theme.ink }]}>
                  • {item}
                </Text>
              ))}
            </View>
          ) : null}

          {Array.isArray(briefing.warnings) && briefing.warnings.length > 0 ? (
            <View style={[styles.briefBlock, { backgroundColor: theme.amberSoft }]}>
              <Text style={[styles.briefHeading, { color: theme.amber }]}>
                Watch-outs
              </Text>
              {briefing.warnings.map((item, i) => (
                <Text key={i} style={[styles.briefBullet, { color: theme.ink }]}>
                  • {item}
                </Text>
              ))}
            </View>
          ) : null}

          {Array.isArray(briefing.microAdjustments) &&
          briefing.microAdjustments.length > 0 ? (
            <View style={[styles.briefBlock, { backgroundColor: theme.surfaceAlt }]}>
              <Text style={[styles.briefHeading, { color: theme.inkSecondary }]}>
                Micro-adjustments
              </Text>
              {briefing.microAdjustments.map((item, i) => (
                <Text key={i} style={[styles.briefBullet, { color: theme.ink }]}>
                  • {item}
                </Text>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}

      {/* Applied Banner + Undo */}
      {applied ? (
        <View style={[styles.appliedRow, { backgroundColor: theme.accentSoft }]}>
          <View style={styles.appliedLeft}>
            <Ionicons name="checkmark-circle" size={18} color={theme.accent} />
            <Text style={[styles.appliedText, { color: theme.accent }]}>
              {appliedMessage || 'Applied to your schedule'}
            </Text>
          </View>
          <View style={styles.appliedRight}>
            {canUndo &&
            (result.intent === 'rebalance_kitchen' || result.intent === 'swap_blocks') &&
            typeof onUndo === 'function' ? (
              <Pressable
                onPress={onUndo}
                hitSlop={6}
                style={({ pressed }) => [
                  styles.undoChip,
                  {
                    backgroundColor: theme.surface,
                    borderColor: theme.border,
                    transform: [{ scale: pressed ? 0.97 : 1 }],
                  },
                ]}
              >
                <Ionicons name="arrow-undo" size={14} color={theme.ink} />
                <Text style={[styles.undoText, { color: theme.ink }]}>Undo</Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={onDismiss}
              hitSlop={8}
              style={({ pressed }) => [
                styles.dismissIconBtn,
                { opacity: pressed ? 0.6 : 1 },
              ]}
            >
              <Ionicons name="close" size={18} color={theme.inkSecondary} />
            </Pressable>
          </View>
        </View>
      ) : (
        /* Action CTA Buttons */
        <View style={styles.actionsRow}>
          {hasAction ? (
            <Pressable
              onPress={handleApplyPress}
              disabled={applying}
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.primaryBtn,
                {
                  backgroundColor: theme.primary,
                  opacity: applying ? 0.65 : 1,
                  transform: [{ scale: pressed ? 0.97 : 1 }],
                },
              ]}
            >
              <Ionicons
                name={result.intent === 'start_timer' ? 'play' : 'checkmark'}
                size={17}
                color={theme.primaryInk}
              />
              <Text style={[styles.primaryBtnText, { color: theme.primaryInk }]}>
                {applying ? 'Applying…' : ctaLabel}
              </Text>
            </Pressable>
          ) : null}

          <Pressable
            onPress={onDismiss}
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.secondaryBtn,
              {
                backgroundColor: theme.surfaceAlt,
                borderColor: theme.border,
                transform: [{ scale: pressed ? 0.97 : 1 }],
              },
              hasAction ? { flexShrink: 0, minWidth: 96 } : { flex: 1 },
            ]}
          >
            <Text style={[styles.secondaryBtnText, { color: theme.inkSecondary }]}>
              {hasAction ? 'Dismiss' : 'Done'}
            </Text>
          </Pressable>
        </View>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: {
    width: '100%',
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
  },
  iconBadge: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  intentTitle: {
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.2,
    flexShrink: 1,
  },
  enginePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    maxWidth: '52%',
  },
  engineDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  engineText: {
    fontSize: 11,
    fontWeight: '600',
  },
  replyText: {
    fontSize: 15,
    lineHeight: 22,
    fontWeight: '400',
  },
  sectionBox: {
    borderRadius: RADIUS.md,
    borderWidth: 1,
    overflow: 'hidden',
  },
  diffRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    paddingVertical: 10,
    paddingHorizontal: 12,
    gap: 10,
  },
  catBar: {
    width: 3,
    borderRadius: 2,
    alignSelf: 'stretch',
    minHeight: 28,
  },
  diffBody: {
    flex: 1,
    gap: 3,
  },
  diffHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  lockPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill || 999,
    borderWidth: 1,
  },
  lockPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  flexPickerBox: {
    borderRadius: RADIUS.md,
    borderWidth: 1,
    padding: 10,
    gap: 8,
  },
  flexPickerLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  flexPickerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  flexDayChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
  },
  flexDayChipText: {
    fontSize: 12,
    fontWeight: '700',
  },
  diffTime: {
    fontSize: 12,
    fontWeight: '600',
  },
  diffFlow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  diffOld: {
    fontSize: 13,
    textDecorationLine: 'line-through',
  },
  diffNew: {
    fontSize: 13,
    fontWeight: '700',
  },
  diffReason: {
    fontSize: 12,
    lineHeight: 17,
  },
  taskRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    paddingVertical: 10,
    paddingHorizontal: 12,
    gap: 10,
  },
  taskBody: {
    flex: 1,
    gap: 6,
  },
  taskTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  taskMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  miniPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  miniPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  metaMuted: {
    fontSize: 12,
    fontWeight: '500',
  },
  singleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    gap: 10,
  },
  singleRowText: {
    fontSize: 14,
    fontWeight: '600',
  },
  catDotLarge: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  briefContainer: {
    gap: 8,
  },
  briefBlock: {
    borderRadius: RADIUS.sm,
    padding: 12,
    gap: 5,
  },
  briefHeading: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  briefBullet: {
    fontSize: 13.5,
    lineHeight: 19,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 2,
  },
  primaryBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: RADIUS.md,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  primaryBtnText: {
    fontSize: 15,
    fontWeight: '700',
  },
  secondaryBtn: {
    minHeight: 46,
    paddingHorizontal: 16,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: {
    fontSize: 14,
    fontWeight: '600',
  },
  appliedRow: {
    borderRadius: RADIUS.md,
    paddingVertical: 10,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  appliedLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flex: 1,
  },
  appliedText: {
    fontSize: 13.5,
    fontWeight: '700',
    flexShrink: 1,
  },
  appliedRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  undoChip: {
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  undoText: {
    fontSize: 13,
    fontWeight: '700',
  },
  dismissIconBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
