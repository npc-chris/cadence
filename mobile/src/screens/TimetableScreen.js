import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  Pressable,
  ScrollView,
  TextInput,
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import { useApp } from '../context/AppContext';
import { parseTimeToMinutes } from '../data/seed';
import BlockEditorSheet from '../components/BlockEditorSheet';
import {
  DAYS_SHORT,
  DAYS_FULL,
  RADIUS,
  TABULAR_NUMS,
  cardShadow,
  formatDuration,
  formatTime12h,
  formatTimeRange,
  getCategory,
  getCategoryTint,
  getTodayDayIndex,
  hapticError,
  hapticLight,
  hapticSelection,
  hapticSuccess,
} from '../theme/tokens';

export default function TimetableScreen({
  theme,
  onToast,
  onVoiceRebalance,
  onImportResult,
  onOpenSync,
  onOpenGuide,
}) {
  const {
    blocks,
    tasks,
    categories,
    settings,
    canUndo,
    currentBlockInfo,
    addCustomBlock,
    updateBlock,
    deleteBlock,
    undoBlockChanges,
    toggleFlexDay,
    startTimer,
    importTimetableFile,
    setActiveTab,
  } = useApp();

  const todayIdx = getTodayDayIndex();
  const [selectedDay, setSelectedDay] = useState(todayIdx);
  const [viewMode, setViewMode] = useState('day'); // 'day' | 'week'
  const [editingBlock, setEditingBlock] = useState(null);
  const [creatingBlock, setCreatingBlock] = useState(false);
  const [importing, setImporting] = useState(false);

  const isDark = theme.mode === 'dark';
  const flexDays = Array.isArray(settings?.flexDays) ? settings.flexDays : [];
  const isSelectedFlexDay = flexDays.includes(selectedDay);

  const currentBlockId =
    currentBlockInfo?.currentBlock?.id ||
    currentBlockInfo?.current?.id ||
    null;

  // Map slotted active tasks by "day-slot"
  const taskCountBySlot = useMemo(() => {
    const map = {};
    (tasks || []).forEach((t) => {
      if (t.status === 'done') return;
      if (typeof t.scheduledDay === 'number' && typeof t.scheduledSlot === 'number') {
        const key = `${t.scheduledDay}-${t.scheduledSlot}`;
        map[key] = (map[key] || 0) + 1;
      }
    });
    return map;
  }, [tasks]);

  const dayBlocks = useMemo(() => {
    return (blocks || [])
      .filter((b) => b.dayOfWeek === selectedDay)
      .sort((a, b) => parseTimeToMinutes(a.startTime) - parseTimeToMinutes(b.startTime));
  }, [blocks, selectedDay]);

  // Unique time ranges for Week Matrix, sorted chronologically
  const matrixRows = useMemo(() => {
    const slotMap = new Map();
    (blocks || []).forEach((b) => {
      const key = `${b.startTime}-${b.endTime}`;
      if (!slotMap.has(key)) {
        slotMap.set(key, {
          key,
          startTime: b.startTime,
          endTime: b.endTime,
        });
      }
    });
    return Array.from(slotMap.values()).sort(
      (a, b) => parseTimeToMinutes(a.startTime) - parseTimeToMinutes(b.startTime)
    );
  }, [blocks]);

  const blockLookup = useMemo(() => {
    const map = {};
    (blocks || []).forEach((b) => {
      map[`${b.dayOfWeek}-${b.startTime}-${b.endTime}`] = b;
    });
    return map;
  }, [blocks]);

  const handleUndo = async () => {
    hapticLight();
    await undoBlockChanges();
    if (onToast) onToast('Undid last schedule change');
  };

  const handleFocusBlock = (block) => {
    startTimer({
      mode: 'block',
      durationMinutes: block.durationMinutes || 60,
      categorySlug: block.categorySlug,
      blockId: block.id,
    });
    setActiveTab('focus');
  };

  const totalDayHours = useMemo(() => {
    const mins = dayBlocks
      .filter((b) => !['meals', 'personal', 'buffer'].includes(b.categorySlug))
      .reduce((acc, b) => acc + (b.durationMinutes || 0), 0);
    return (mins / 60).toFixed(1).replace(/\.0$/, '');
  }, [dayBlocks]);

  const isTimetableEmpty = useMemo(() => {
    return (
      Array.isArray(blocks) &&
      blocks.length > 0 &&
      blocks.every((b) => String(b.label || '').trim().toLowerCase() === 'open')
    );
  }, [blocks]);

  const handleImportPress = async () => {
    if (importing) return;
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
      setImporting(true);
      const res = await importTimetableFile(picked.assets[0]);
      if (typeof onImportResult === 'function') {
        onImportResult(res);
      }
    } catch (err) {
      hapticError();
      if (onToast) onToast(err?.message || 'Failed to import timetable');
    } finally {
      setImporting(false);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: theme.bg }]}>
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.headerTopRow}>
          <Text style={[styles.title, { color: theme.ink }]}>Timetable</Text>
          <View
            style={[
              styles.segmented,
              { backgroundColor: theme.surfaceAlt, borderColor: theme.border },
            ]}
          >
            {['day', 'week'].map((mode) => {
              const active = viewMode === mode;
              return (
                <Pressable
                  key={mode}
                  onPress={() => {
                    hapticSelection();
                    setViewMode(mode);
                  }}
                  style={[
                    styles.segItem,
                    active && { backgroundColor: theme.surface },
                  ]}
                >
                  <Text
                    style={[
                      styles.segText,
                      { color: active ? theme.ink : theme.inkSecondary },
                    ]}
                  >
                    {mode === 'day' ? 'Day' : 'Week'}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.headerActionsRow}
        >
          {onOpenGuide ? (
            <Pressable
              onPress={() => {
                hapticLight();
                onOpenGuide();
              }}
              accessibilityRole="button"
              accessibilityLabel="Timetable format guide"
              style={({ pressed }) => [
                styles.undoBtn,
                {
                  backgroundColor: theme.surface,
                  borderColor: theme.border,
                  transform: [{ scale: pressed ? 0.96 : 1 }],
                },
              ]}
            >
              <Ionicons name="help-circle-outline" size={16} color={theme.inkSecondary} />
              <Text style={[styles.undoBtnText, { color: theme.inkSecondary }]}>Guide</Text>
            </Pressable>
          ) : null}
          {onOpenSync ? (
            <Pressable
              onPress={() => {
                hapticLight();
                onOpenSync();
              }}
              accessibilityRole="button"
              accessibilityLabel="Sync with QR code"
              style={({ pressed }) => [
                styles.undoBtn,
                {
                  backgroundColor: theme.surface,
                  borderColor: theme.border,
                  transform: [{ scale: pressed ? 0.96 : 1 }],
                },
              ]}
            >
              <Ionicons name="qr-code-outline" size={15} color={theme.ink} />
              <Text style={[styles.undoBtnText, { color: theme.ink }]}>Sync</Text>
            </Pressable>
          ) : null}

          <Pressable
            onPress={handleImportPress}
            disabled={importing}
            accessibilityRole="button"
            accessibilityLabel="Import timetable document"
            style={({ pressed }) => [
              styles.undoBtn,
              {
                backgroundColor: theme.surface,
                borderColor: theme.border,
                opacity: importing ? 0.55 : 1,
                transform: [{ scale: pressed ? 0.96 : 1 }],
              },
            ]}
          >
            <Ionicons name="document-attach-outline" size={15} color={theme.accent} />
            <Text style={[styles.undoBtnText, { color: theme.ink }]}>
              {importing ? 'Importing…' : 'Import'}
            </Text>
          </Pressable>

          {canUndo ? (
            <Pressable
              onPress={handleUndo}
              accessibilityRole="button"
              accessibilityLabel="Undo last timetable change"
              style={({ pressed }) => [
                styles.undoBtn,
                {
                  backgroundColor: theme.surface,
                  borderColor: theme.border,
                  transform: [{ scale: pressed ? 0.96 : 1 }],
                },
              ]}
            >
              <Ionicons name="arrow-undo" size={15} color={theme.ink} />
              <Text style={[styles.undoBtnText, { color: theme.ink }]}>Undo</Text>
            </Pressable>
          ) : null}
        </ScrollView>
      </View>

      {/* Day Switcher Strip (shown in Day view) */}
      {viewMode === 'day' ? (
        <View style={{ gap: 8 }}>
          <View style={styles.dayStrip}>
            {DAYS_SHORT.map((label, idx) => {
              const active = selectedDay === idx;
              const isToday = idx === todayIdx;
              const isFlex = flexDays.includes(idx);
              return (
                <Pressable
                  key={label}
                  onPress={() => {
                    hapticSelection();
                    setSelectedDay(idx);
                  }}
                  style={({ pressed }) => [
                    styles.dayPill,
                    {
                      backgroundColor: active ? theme.primary : theme.surface,
                      borderColor: active ? theme.primary : theme.border,
                      transform: [{ scale: pressed ? 0.96 : 1 }],
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.dayPillText,
                      { color: active ? theme.primaryInk : theme.ink },
                    ]}
                  >
                    {label}
                  </Text>
                  <View style={styles.dayDotsRow}>
                    {isToday ? (
                      <View
                        style={[
                          styles.dayDot,
                          { backgroundColor: active ? theme.accent : theme.ink },
                        ]}
                      />
                    ) : null}
                    {isFlex ? (
                      <View
                        style={[
                          styles.dayDot,
                          { backgroundColor: theme.kitchen },
                        ]}
                      />
                    ) : null}
                  </View>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.flexBarRow}>
            <Pressable
              onPress={() => {
                hapticSelection();
                const updated = toggleFlexDay(selectedDay);
                if (onToast) {
                  const on = updated.includes(selectedDay);
                  onToast(
                    on
                      ? `${DAYS_FULL[selectedDay]} marked as a Flex Day`
                      : `${DAYS_FULL[selectedDay]} set as a Core Day`
                  );
                }
              }}
              style={[
                styles.flexTogglePill,
                {
                  backgroundColor: isSelectedFlexDay ? theme.kitchenSoft : theme.surface,
                  borderColor: isSelectedFlexDay ? theme.kitchen : theme.border,
                },
              ]}
            >
              <Ionicons
                name={isSelectedFlexDay ? 'options' : 'options-outline'}
                size={14}
                color={isSelectedFlexDay ? theme.kitchen : theme.inkSecondary}
              />
              <Text
                style={[
                  styles.flexToggleText,
                  { color: isSelectedFlexDay ? theme.kitchen : theme.inkSecondary },
                ]}
              >
                {DAYS_SHORT[selectedDay]} Flex Day: {isSelectedFlexDay ? 'On' : 'Off'}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                hapticLight();
                setCreatingBlock(true);
              }}
              accessibilityRole="button"
              accessibilityLabel="Add custom block"
              style={[
                styles.flexTogglePill,
                {
                  backgroundColor: theme.primary,
                  borderColor: theme.primary,
                  marginLeft: 'auto',
                },
              ]}
            >
              <Ionicons name="add" size={14} color={theme.primaryInk} />
              <Text style={[styles.flexToggleText, { color: theme.primaryInk }]}>
                Block
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {/* Empty Timetable Onboarding Card */}
      {isTimetableEmpty ? (
        <View
          style={[
            styles.emptyCard,
            { backgroundColor: theme.surface, borderColor: theme.border },
            cardShadow(theme),
          ]}
        >
          <View style={styles.emptyCardTop}>
            <Ionicons name="calendar-clear-outline" size={20} color={theme.accent} />
            <Text style={[styles.emptyCardText, { color: theme.ink }]}>
              Your timetable is empty — Import PDF, Word, Excel, or CSV, or tap Voice to build it.
            </Text>
          </View>
          <View style={styles.emptyCardActions}>
            <Pressable
              onPress={handleImportPress}
              disabled={importing}
              style={({ pressed }) => [
                styles.emptyPrimaryBtn,
                {
                  backgroundColor: theme.primary,
                  opacity: importing ? 0.6 : 1,
                  transform: [{ scale: pressed ? 0.97 : 1 }],
                },
              ]}
            >
              <Ionicons name="document-attach-outline" size={15} color={theme.primaryInk} />
              <Text style={[styles.emptyPrimaryText, { color: theme.primaryInk }]}>
                {importing ? 'Importing…' : 'Import Document'}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => {
                hapticSelection();
                setActiveTab('voice');
              }}
              style={({ pressed }) => [
                styles.emptySecondaryBtn,
                {
                  backgroundColor: theme.surfaceAlt,
                  borderColor: theme.border,
                  transform: [{ scale: pressed ? 0.97 : 1 }],
                },
              ]}
            >
              <Ionicons name="mic-outline" size={15} color={theme.ink} />
              <Text style={[styles.emptySecondaryText, { color: theme.ink }]}>Voice</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {/* Main Content: Day List OR Week Matrix */}
      {viewMode === 'day' ? (
        <ScrollView
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
        >
          {/* Contextual Flex Day Banner */}
          {isSelectedFlexDay ? (
            <View
              style={[
                styles.kitchenBanner,
                { backgroundColor: theme.kitchenSoft, borderColor: theme.kitchen },
              ]}
            >
              <View style={styles.kitchenBannerTop}>
                <Ionicons name="options-outline" size={18} color={theme.kitchen} />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.kitchenBannerTitle, { color: theme.ink }]}>
                    {DAYS_FULL[selectedDay]} · Flex Day
                  </Text>
                  <Text style={[styles.kitchenBannerDesc, { color: theme.inkSecondary }]}>
                    This day is marked flexible so you or AI can easily shift blocks around.
                  </Text>
                </View>
              </View>

              <View style={styles.kitchenActions}>
                <Pressable
                  onPress={() => {
                    hapticSelection();
                    if (typeof onVoiceRebalance === 'function') {
                      onVoiceRebalance(
                        `Rebalance ${DAYS_SHORT[selectedDay]} around a change in plans`
                      );
                    }
                  }}
                  style={({ pressed }) => [
                    styles.kitchenPrimaryBtn,
                    {
                      backgroundColor: theme.kitchen,
                      transform: [{ scale: pressed ? 0.97 : 1 }],
                    },
                  ]}
                >
                  <Ionicons name="mic-outline" size={15} color="#FFFFFF" />
                  <Text style={styles.kitchenPrimaryText}>
                    Rebalance {DAYS_SHORT[selectedDay]} with Voice
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : null}

          {/* Day Schedule Cards */}
          {dayBlocks.map((block) => {
            const cat = getCategory(block.categorySlug, categories);
            const isNow = block.id === currentBlockId;
            const slottedCount = taskCountBySlot[`${block.dayOfWeek}-${block.slotIndex}`] || 0;
            return (
              <Pressable
                key={block.id}
                onPress={() => {
                  hapticLight();
                  setEditingBlock(block);
                }}
                style={({ pressed }) => [
                  styles.blockCard,
                  {
                    backgroundColor: theme.surface,
                    borderColor: isNow ? theme.accent : theme.border,
                    transform: [{ scale: pressed ? 0.985 : 1 }],
                  },
                  cardShadow(theme),
                ]}
              >
                <View style={[styles.blockAccent, { backgroundColor: cat.color }]} />

                <View style={styles.blockBody}>
                  <View style={styles.blockTopRow}>
                    <Text
                      style={[
                        styles.blockTime,
                        { color: isNow ? theme.accent : theme.inkSecondary },
                        TABULAR_NUMS,
                      ]}
                    >
                      {formatTimeRange(block.startTime, block.endTime)}
                    </Text>
                    <View style={styles.blockBadges}>
                      {isNow ? (
                        <View
                          style={[
                            styles.badgePill,
                            { backgroundColor: theme.accentSoft },
                          ]}
                        >
                          <Text style={[styles.badgeText, { color: theme.accent }]}>
                            Now
                          </Text>
                        </View>
                      ) : null}
                      {block.isKitchenOverride || block.categorySlug === 'kitchen' ? (
                        <View
                          style={[
                            styles.badgePill,
                            { backgroundColor: theme.kitchenSoft },
                          ]}
                        >
                          <Text style={[styles.badgeText, { color: theme.kitchen }]}>
                            Kitchen
                          </Text>
                        </View>
                      ) : block.isFlexible ? (
                        <View
                          style={[
                            styles.badgePill,
                            { backgroundColor: theme.surfaceAlt },
                          ]}
                        >
                          <Text style={[styles.badgeText, { color: theme.inkSecondary }]}>
                            Flex
                          </Text>
                        </View>
                      ) : null}
                      <Text
                        style={[styles.blockDur, { color: theme.inkMuted }, TABULAR_NUMS]}
                      >
                        {formatDuration(block.durationMinutes)}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.blockMidRow}>
                    <Text style={[styles.blockLabel, { color: theme.ink }]}>
                      {block.label}
                    </Text>
                    <View
                      style={[
                        styles.catTag,
                        { backgroundColor: getCategoryTint(cat.slug, isDark) },
                      ]}
                    >
                      <Text style={[styles.catTagText, { color: cat.color }]}>
                        {cat.shortName}
                      </Text>
                    </View>
                  </View>

                  {block.notes || slottedCount > 0 ? (
                    <View style={styles.blockFooter}>
                      {block.notes ? (
                        <Text
                          style={[styles.blockNotes, { color: theme.inkSecondary }]}
                          numberOfLines={1}
                        >
                          {block.notes}
                        </Text>
                      ) : (
                        <View />
                      )}
                      {slottedCount > 0 ? (
                        <View
                          style={[
                            styles.slottedBadge,
                            { backgroundColor: theme.surfaceAlt },
                          ]}
                        >
                          <Ionicons
                            name="checkbox-outline"
                            size={12}
                            color={theme.inkSecondary}
                          />
                          <Text
                            style={[
                              styles.slottedText,
                              { color: theme.inkSecondary },
                              TABULAR_NUMS,
                            ]}
                          >
                            {slottedCount}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : (
        /* Compact 7-Column Week Matrix */
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={styles.matrixScrollVertical}
          showsVerticalScrollIndicator={false}
        >
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.matrixScrollHorizontal}
          >
            <View>
              {/* Column headers */}
              <View style={styles.matrixHeaderRow}>
                <View style={styles.matrixTimeCol} />
                {DAYS_SHORT.map((d, dayIdx) => {
                  const isToday = dayIdx === todayIdx;
                  const isFlex = flexDays.includes(dayIdx);
                  return (
                    <Pressable
                      key={d}
                      onPress={() => {
                        hapticSelection();
                        setSelectedDay(dayIdx);
                        setViewMode('day');
                      }}
                      style={[
                        styles.matrixDayHeader,
                        {
                          backgroundColor: isToday ? theme.primary : theme.surface,
                          borderColor: theme.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.matrixDayText,
                          { color: isToday ? theme.primaryInk : theme.ink },
                        ]}
                      >
                        {d}
                      </Text>
                      {isFlex ? (
                        <View
                          style={[
                            styles.matrixFlexDot,
                            { backgroundColor: theme.kitchen },
                          ]}
                        />
                      ) : null}
                    </Pressable>
                  );
                })}
              </View>

              {/* Time slot rows */}
              {matrixRows.map((row) => (
                <View key={row.key} style={styles.matrixRow}>
                  <View style={styles.matrixTimeCol}>
                    <Text
                      style={[styles.matrixTimeText, { color: theme.inkMuted }, TABULAR_NUMS]}
                    >
                      {formatTime12h(row.startTime)}
                    </Text>
                  </View>

                  {DAYS_SHORT.map((_, dayIdx) => {
                    const b = blockLookup[`${dayIdx}-${row.key}`];
                    if (!b) {
                      return (
                        <View
                          key={dayIdx}
                          style={[
                            styles.matrixCell,
                            { backgroundColor: theme.surfaceAlt, borderColor: theme.border },
                          ]}
                        />
                      );
                    }
                    const cat = getCategory(b.categorySlug, categories);
                    return (
                      <Pressable
                        key={dayIdx}
                        onPress={() => {
                          hapticLight();
                          setEditingBlock(b);
                        }}
                        style={({ pressed }) => [
                          styles.matrixCell,
                          {
                            backgroundColor: getCategoryTint(cat.slug, isDark, categories),
                            borderColor:
                              b.id === currentBlockId ? theme.accent : theme.border,
                            borderWidth: b.id === currentBlockId ? 1.5 : 1,
                            opacity: pressed ? 0.8 : 1,
                          },
                        ]}
                      >
                        <View
                          style={[styles.matrixDot, { backgroundColor: cat.color }]}
                        />
                        <Text
                          style={[styles.matrixCellText, { color: theme.ink }]}
                          numberOfLines={2}
                        >
                          {b.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ))}
            </View>
          </ScrollView>
        </ScrollView>
      )}

      <BlockEditorSheet
        visible={Boolean(editingBlock) || creatingBlock}
        mode={creatingBlock ? 'create' : 'edit'}
        dayOfWeek={selectedDay}
        block={editingBlock}
        onClose={() => {
          setEditingBlock(null);
          setCreatingBlock(false);
        }}
        onCreate={(payload) => {
          const res = addCustomBlock(payload);
          if (res?.ok && onToast) onToast('Custom block added');
          return res;
        }}
        onSave={(id, patch) => {
          const res = updateBlock(id, patch);
          if (res?.ok && onToast) onToast('Block updated');
          return res;
        }}
        onDelete={(id) => {
          deleteBlock(id);
          if (onToast) onToast('Block removed');
        }}
        onStartFocus={handleFocusBlock}
        theme={theme}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: 10,
    gap: 10,
  },
  headerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  headerActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.5,
  },
  subtitle: {
    fontSize: 13,
    marginTop: 2,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  undoBtn: {
    minHeight: 38,
    paddingHorizontal: 11,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  undoBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  segmented: {
    flexDirection: 'row',
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    padding: 3,
  },
  segItem: {
    minHeight: 32,
    paddingHorizontal: 12,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segText: {
    fontSize: 13,
    fontWeight: '700',
  },
  presetWrap: {
    paddingBottom: 8,
  },
  presetRow: {
    paddingHorizontal: 18,
    gap: 8,
  },
  presetPill: {
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  presetText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  savePresetBar: {
    marginHorizontal: 18,
    marginTop: 8,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingLeft: 12,
    paddingRight: 6,
    paddingVertical: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  savePresetInput: {
    flex: 1,
    fontSize: 16,
    paddingVertical: 6,
  },
  savePresetConfirm: {
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  savePresetConfirmText: {
    fontSize: 13,
    fontWeight: '700',
  },
  dayStrip: {
    flexDirection: 'row',
    paddingHorizontal: 14,
    paddingVertical: 6,
    gap: 6,
  },
  dayPill: {
    flex: 1,
    minHeight: 46,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  dayPillText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  dayDotsRow: {
    flexDirection: 'row',
    gap: 3,
    height: 5,
    alignItems: 'center',
  },
  dayDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
  },
  listContent: {
    paddingHorizontal: 18,
    paddingTop: 8,
    paddingBottom: 28,
    gap: 10,
  },
  emptyCard: {
    marginHorizontal: 18,
    marginTop: 6,
    marginBottom: 4,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    padding: 14,
    gap: 12,
  },
  emptyCardTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  emptyCardText: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: '600',
    lineHeight: 19,
  },
  emptyCardActions: {
    flexDirection: 'row',
    gap: 8,
  },
  emptyPrimaryBtn: {
    flex: 1,
    minHeight: 38,
    borderRadius: RADIUS.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
  },
  emptyPrimaryText: {
    fontSize: 13,
    fontWeight: '700',
  },
  emptySecondaryBtn: {
    minHeight: 38,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 14,
  },
  emptySecondaryText: {
    fontSize: 13,
    fontWeight: '700',
  },
  kitchenBanner: {
    borderRadius: RADIUS.md,
    borderWidth: 1,
    padding: 13,
    gap: 10,
  },
  kitchenBannerTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 9,
  },
  kitchenBannerTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  kitchenBannerDesc: {
    fontSize: 12.5,
    lineHeight: 17,
    marginTop: 2,
  },
  kitchenActions: {
    flexDirection: 'row',
    gap: 8,
    flexWrap: 'wrap',
  },
  kitchenPrimaryBtn: {
    minHeight: 40,
    paddingHorizontal: 13,
    borderRadius: RADIUS.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  kitchenPrimaryText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  kitchenSecondaryBtn: {
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kitchenSecondaryText: {
    fontSize: 13,
    fontWeight: '700',
  },
  blockCard: {
    flexDirection: 'row',
    borderRadius: RADIUS.md,
    borderWidth: 1,
    padding: 12,
    gap: 11,
  },
  blockAccent: {
    width: 4,
    borderRadius: 2,
    alignSelf: 'stretch',
  },
  blockBody: {
    flex: 1,
    gap: 6,
  },
  blockTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  blockTime: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  blockBadges: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  badgePill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  blockDur: {
    fontSize: 12,
    fontWeight: '600',
  },
  blockMidRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  blockLabel: {
    fontSize: 15.5,
    fontWeight: '700',
    flex: 1,
    letterSpacing: -0.2,
  },
  catTag: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  catTagText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  blockFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  blockNotes: {
    flex: 1,
    fontSize: 12.5,
  },
  slottedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  slottedText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  matrixScrollVertical: {
    paddingBottom: 28,
  },
  matrixScrollHorizontal: {
    paddingHorizontal: 14,
    paddingTop: 6,
  },
  matrixHeaderRow: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 6,
  },
  matrixTimeCol: {
    width: 56,
    justifyContent: 'center',
    paddingRight: 6,
  },
  matrixTimeText: {
    fontSize: 11,
    fontWeight: '600',
    textAlign: 'right',
  },
  matrixDayHeader: {
    width: 82,
    height: 34,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  matrixDayText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  matrixFlexDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
  },
  matrixRow: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 6,
  },
  matrixCell: {
    width: 82,
    minHeight: 54,
    borderRadius: RADIUS.sm,
    padding: 6,
    gap: 4,
  },
  matrixDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  matrixCellText: {
    fontSize: 11,
    fontWeight: '600',
    lineHeight: 14,
  },
  flexBarRow: {
    paddingHorizontal: 18,
    marginBottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
  },
  flexTogglePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
  },
  flexToggleText: {
    fontSize: 12,
    fontWeight: '600',
  },
});
