import React, { useState, useEffect, useMemo } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  Pressable,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useApp } from '../context/AppContext';
import {
  DAYS_SHORT,
  PRIORITIES,
  RADIUS,
  TABULAR_NUMS,
  formatDuration,
  formatTime12h,
  getCategoryTint,
  hapticLight,
  hapticMedium,
  hapticSelection,
  hapticSuccess,
} from '../theme/tokens';

const ESTIMATE_PRESETS = [15, 30, 45, 60, 90, 120];

export default function TaskEditorSheet({
  visible,
  task,
  blocks = [],
  onClose,
  onSave,
  onDelete,
  theme,
}) {
  const { categories, ensureCategory } = useApp();
  const isEditing = Boolean(task && task.id);

  const [title, setTitle] = useState('');
  const [categorySlug, setCategorySlug] = useState('personal');
  const [newCatName, setNewCatName] = useState('');
  const [priority, setPriority] = useState('medium');
  const [estimateMinutes, setEstimateMinutes] = useState(45);
  const [dueDate, setDueDate] = useState('');
  const [scheduledDay, setScheduledDay] = useState(null);
  const [scheduledSlot, setScheduledSlot] = useState(null);
  const [subtasks, setSubtasks] = useState([]);
  const [newSubtask, setNewSubtask] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (visible) {
      setTitle(task?.title || '');
      setCategorySlug(task?.categorySlug || 'study');
      setPriority(task?.priority || 'medium');
      setEstimateMinutes(task?.estimateMinutes || 45);
      setDueDate(task?.dueDate || '');
      setScheduledDay(
        typeof task?.scheduledDay === 'number' ? task.scheduledDay : null
      );
      setScheduledSlot(
        typeof task?.scheduledSlot === 'number' ? task.scheduledSlot : null
      );
      setSubtasks(Array.isArray(task?.subtasks) ? task.subtasks : []);
      setNewSubtask('');
      setConfirmDelete(false);
    }
  }, [visible, task]);

  const dayBlocks = useMemo(() => {
    if (typeof scheduledDay !== 'number') return [];
    return blocks
      .filter((b) => b.dayOfWeek === scheduledDay)
      .sort((a, b) => a.slotIndex - b.slotIndex);
  }, [blocks, scheduledDay]);

  const isDark = theme.mode === 'dark';

  const handleAddSubtask = () => {
    const clean = newSubtask.trim();
    if (!clean) return;
    hapticLight();
    setSubtasks((prev) => [...prev, { text: clean, done: false }]);
    setNewSubtask('');
  };

  const handleToggleSubtask = (idx) => {
    hapticSelection();
    setSubtasks((prev) =>
      prev.map((st, i) => (i === idx ? { ...st, done: !st.done } : st))
    );
  };

  const handleRemoveSubtask = (idx) => {
    hapticLight();
    setSubtasks((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = () => {
    const cleanTitle = title.trim();
    if (!cleanTitle) return;
    hapticSuccess();
    onSave({
      title: cleanTitle,
      categorySlug,
      priority,
      estimateMinutes,
      dueDate: dueDate.trim() || null,
      scheduledDay,
      scheduledSlot: scheduledDay === null ? null : scheduledSlot,
      subtasks,
    });
    onClose();
  };

  const handleDelete = () => {
    if (!confirmDelete) {
      hapticLight();
      setConfirmDelete(true);
      return;
    }
    hapticMedium();
    if (onDelete && task?.id) {
      onDelete(task.id);
    }
    onClose();
  };

  return (
    <Modal
      visible={visible}
      animationType="fade"
      transparent
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[styles.backdrop, { backgroundColor: theme.overlay }]}
      >
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />

        <View
          style={[
            styles.sheet,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
        >
          <View style={[styles.header, { borderBottomColor: theme.border }]}>
            <Text style={[styles.title, { color: theme.ink }]}>
              {isEditing ? 'Edit Task' : 'New Task'}
            </Text>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close task editor"
              style={({ pressed }) => [
                styles.closeBtn,
                {
                  backgroundColor: theme.surfaceAlt,
                  transform: [{ scale: pressed ? 0.96 : 1 }],
                },
              ]}
            >
              <Ionicons name="close" size={20} color={theme.ink} />
            </Pressable>
          </View>

          <ScrollView
            contentContainerStyle={styles.body}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            {/* Title */}
            <View style={styles.field}>
              <Text style={[styles.fieldLabel, { color: theme.ink }]}>Task</Text>
              <TextInput
                value={title}
                onChangeText={setTitle}
                placeholder="e.g., Finish FYP chapter 2 draft"
                placeholderTextColor={theme.inkMuted}
                autoFocus={!isEditing && Platform.OS !== 'web'}
                style={[
                  styles.input,
                  {
                    backgroundColor: theme.bg,
                    borderColor: theme.borderStrong,
                    color: theme.ink,
                  },
                ]}
              />
            </View>

            {/* Category */}
            <View style={styles.field}>
              <Text style={[styles.fieldLabel, { color: theme.ink }]}>Category</Text>
              <View style={styles.chipWrap}>
                {(categories || []).map((cat) => {
                  const active = cat.slug === categorySlug;
                  return (
                    <Pressable
                      key={cat.slug}
                      onPress={() => {
                        hapticSelection();
                        setCategorySlug(cat.slug);
                      }}
                      style={({ pressed }) => [
                        styles.chip,
                        {
                          backgroundColor: active
                            ? getCategoryTint(cat.slug, isDark, categories)
                            : theme.bg,
                          borderColor: active ? cat.color : theme.border,
                          transform: [{ scale: pressed ? 0.97 : 1 }],
                        },
                      ]}
                    >
                      <View style={[styles.catDot, { backgroundColor: cat.color }]} />
                      <Text
                        style={[
                          styles.chipText,
                          { color: active ? cat.color : theme.ink },
                        ]}
                      >
                        {cat.shortName || cat.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
                <TextInput
                  value={newCatName}
                  onChangeText={setNewCatName}
                  placeholder="New category…"
                  placeholderTextColor={theme.inkMuted}
                  style={[
                    styles.input,
                    {
                      flex: 1,
                      backgroundColor: theme.bg,
                      borderColor: theme.border,
                      color: theme.ink,
                    },
                  ]}
                />
                <Pressable
                  onPress={() => {
                    const clean = newCatName.trim();
                    if (!clean) return;
                    hapticSelection();
                    const created = ensureCategory(clean);
                    setCategorySlug(created.slug);
                    setNewCatName('');
                  }}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: theme.primary,
                      borderColor: theme.primary,
                      paddingHorizontal: 14,
                    },
                  ]}
                >
                  <Text style={[styles.chipText, { color: theme.primaryInk }]}>+ Add</Text>
                </Pressable>
              </View>
            </View>

            {/* Priority */}
            <View style={styles.field}>
              <Text style={[styles.fieldLabel, { color: theme.ink }]}>Priority</Text>
              <View style={styles.prioRow}>
                {PRIORITIES.map((p) => {
                  const active = priority === p.key;
                  return (
                    <Pressable
                      key={p.key}
                      onPress={() => {
                        hapticSelection();
                        setPriority(p.key);
                      }}
                      style={({ pressed }) => [
                        styles.prioPill,
                        {
                          backgroundColor: active ? theme.primary : theme.bg,
                          borderColor: active ? theme.primary : theme.border,
                          transform: [{ scale: pressed ? 0.97 : 1 }],
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.prioText,
                          { color: active ? theme.primaryInk : theme.inkSecondary },
                        ]}
                      >
                        {p.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {/* Estimate */}
            <View style={styles.field}>
              <Text style={[styles.fieldLabel, { color: theme.ink }]}>
                Duration Estimate
              </Text>
              <View style={styles.chipWrap}>
                {ESTIMATE_PRESETS.map((mins) => {
                  const active = estimateMinutes === mins;
                  return (
                    <Pressable
                      key={mins}
                      onPress={() => {
                        hapticSelection();
                        setEstimateMinutes(mins);
                      }}
                      style={({ pressed }) => [
                        styles.estPill,
                        {
                          backgroundColor: active ? theme.accentSoft : theme.bg,
                          borderColor: active ? theme.accent : theme.border,
                          transform: [{ scale: pressed ? 0.97 : 1 }],
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          { color: active ? theme.accent : theme.ink },
                          TABULAR_NUMS,
                        ]}
                      >
                        {formatDuration(mins)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {/* Slot into Timetable */}
            <View style={styles.field}>
              <Text style={[styles.fieldLabel, { color: theme.ink }]}>
                Slot into Timetable
              </Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.dayRow}
              >
                <Pressable
                  onPress={() => {
                    hapticSelection();
                    setScheduledDay(null);
                    setScheduledSlot(null);
                  }}
                  style={[
                    styles.dayChip,
                    {
                      backgroundColor:
                        scheduledDay === null ? theme.primary : theme.bg,
                      borderColor:
                        scheduledDay === null ? theme.primary : theme.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.chipText,
                      {
                        color:
                          scheduledDay === null
                            ? theme.primaryInk
                            : theme.inkSecondary,
                      },
                    ]}
                  >
                    None
                  </Text>
                </Pressable>
                {DAYS_SHORT.map((d, idx) => {
                  const active = scheduledDay === idx;
                  return (
                    <Pressable
                      key={d}
                      onPress={() => {
                        hapticSelection();
                        setScheduledDay(idx);
                        setScheduledSlot(null);
                      }}
                      style={[
                        styles.dayChip,
                        {
                          backgroundColor: active ? theme.primary : theme.bg,
                          borderColor: active ? theme.primary : theme.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          { color: active ? theme.primaryInk : theme.ink },
                        ]}
                      >
                        {d}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              {dayBlocks.length > 0 ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={[styles.dayRow, { marginTop: 6 }]}
                >
                  {dayBlocks.map((b) => {
                    const active = scheduledSlot === b.slotIndex;
                    return (
                      <Pressable
                        key={b.id}
                        onPress={() => {
                          hapticSelection();
                          setScheduledSlot(active ? null : b.slotIndex);
                        }}
                        style={[
                          styles.slotChip,
                          {
                            backgroundColor: active ? theme.accentSoft : theme.bg,
                            borderColor: active ? theme.accent : theme.border,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.slotChipTime,
                            { color: active ? theme.accent : theme.inkSecondary },
                            TABULAR_NUMS,
                          ]}
                        >
                          {formatTime12h(b.startTime)}
                        </Text>
                        <Text
                          style={[
                            styles.slotChipLabel,
                            { color: active ? theme.accent : theme.ink },
                          ]}
                          numberOfLines={1}
                        >
                          {b.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              ) : null}
            </View>

            {/* Subtasks */}
            <View style={styles.field}>
              <Text style={[styles.fieldLabel, { color: theme.ink }]}>Subtasks</Text>
              <View style={styles.subtaskAddRow}>
                <TextInput
                  value={newSubtask}
                  onChangeText={setNewSubtask}
                  onSubmitEditing={handleAddSubtask}
                  placeholder="Add a step…"
                  placeholderTextColor={theme.inkMuted}
                  returnKeyType="done"
                  style={[
                    styles.input,
                    {
                      flex: 1,
                      backgroundColor: theme.bg,
                      borderColor: theme.borderStrong,
                      color: theme.ink,
                    },
                  ]}
                />
                <Pressable
                  onPress={handleAddSubtask}
                  style={({ pressed }) => [
                    styles.addSubBtn,
                    {
                      backgroundColor: theme.surfaceAlt,
                      borderColor: theme.border,
                      transform: [{ scale: pressed ? 0.96 : 1 }],
                    },
                  ]}
                >
                  <Ionicons name="add" size={20} color={theme.ink} />
                </Pressable>
              </View>

              {subtasks.map((st, idx) => (
                <View
                  key={`${st.text}-${idx}`}
                  style={[
                    styles.subtaskRow,
                    { backgroundColor: theme.bg, borderColor: theme.border },
                  ]}
                >
                  <Pressable
                    onPress={() => handleToggleSubtask(idx)}
                    style={styles.subtaskCheck}
                  >
                    <Ionicons
                      name={st.done ? 'checkmark-circle' : 'ellipse-outline'}
                      size={20}
                      color={st.done ? theme.accent : theme.inkMuted}
                    />
                  </Pressable>
                  <Text
                    style={[
                      styles.subtaskText,
                      {
                        color: st.done ? theme.inkMuted : theme.ink,
                        textDecorationLine: st.done ? 'line-through' : 'none',
                      },
                    ]}
                  >
                    {st.text}
                  </Text>
                  <Pressable
                    onPress={() => handleRemoveSubtask(idx)}
                    style={styles.subtaskRemove}
                  >
                    <Ionicons name="close" size={16} color={theme.inkMuted} />
                  </Pressable>
                </View>
              ))}
            </View>

            {/* Due Date (optional) */}
            <View style={styles.field}>
              <Text style={[styles.fieldLabel, { color: theme.ink }]}>
                Due Date (optional)
              </Text>
              <TextInput
                value={dueDate}
                onChangeText={setDueDate}
                placeholder="YYYY-MM-DD"
                placeholderTextColor={theme.inkMuted}
                style={[
                  styles.input,
                  {
                    backgroundColor: theme.bg,
                    borderColor: theme.borderStrong,
                    color: theme.ink,
                  },
                  TABULAR_NUMS,
                ]}
              />
            </View>

            {/* Footer buttons */}
            <View style={styles.footerRow}>
              {isEditing && typeof onDelete === 'function' ? (
                <Pressable
                  onPress={handleDelete}
                  style={({ pressed }) => [
                    styles.deleteBtn,
                    {
                      backgroundColor: confirmDelete
                        ? theme.danger
                        : theme.dangerSoft,
                      borderColor: theme.danger,
                      transform: [{ scale: pressed ? 0.97 : 1 }],
                    },
                  ]}
                >
                  <Ionicons
                    name="trash-outline"
                    size={17}
                    color={confirmDelete ? '#FFFFFF' : theme.danger}
                  />
                  {confirmDelete ? (
                    <Text style={styles.deleteConfirmText}>Confirm</Text>
                  ) : null}
                </Pressable>
              ) : null}

              <Pressable
                onPress={handleSubmit}
                disabled={!title.trim()}
                style={({ pressed }) => [
                  styles.saveBtn,
                  {
                    backgroundColor: theme.primary,
                    opacity: !title.trim() ? 0.45 : 1,
                    transform: [{ scale: pressed ? 0.97 : 1 }],
                  },
                ]}
              >
                <Text style={[styles.saveBtnText, { color: theme.primaryInk }]}>
                  {isEditing ? 'Save Changes' : 'Create Task'}
                </Text>
              </Pressable>
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  sheet: {
    width: '100%',
    maxWidth: 480,
    maxHeight: '90%',
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    borderWidth: 1,
    borderBottomWidth: 0,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  closeBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    padding: 20,
    paddingBottom: 34,
    gap: 18,
  },
  field: {
    gap: 8,
  },
  fieldLabel: {
    fontSize: 14,
    fontWeight: '700',
  },
  input: {
    minHeight: 46,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 16,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    minHeight: 38,
    paddingHorizontal: 11,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  catDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  chipText: {
    fontSize: 13,
    fontWeight: '600',
  },
  prioRow: {
    flexDirection: 'row',
    gap: 8,
  },
  prioPill: {
    flex: 1,
    minHeight: 42,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  prioText: {
    fontSize: 13,
    fontWeight: '700',
  },
  estPill: {
    minHeight: 38,
    paddingHorizontal: 12,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayRow: {
    gap: 7,
  },
  dayChip: {
    minHeight: 38,
    minWidth: 48,
    paddingHorizontal: 12,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  slotChip: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    maxWidth: 140,
  },
  slotChipTime: {
    fontSize: 11,
    fontWeight: '700',
  },
  slotChipLabel: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  subtaskAddRow: {
    flexDirection: 'row',
    gap: 8,
  },
  addSubBtn: {
    width: 46,
    height: 46,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  subtaskRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  subtaskCheck: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  subtaskText: {
    flex: 1,
    fontSize: 14,
  },
  subtaskRemove: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 6,
  },
  deleteBtn: {
    minWidth: 48,
    minHeight: 48,
    paddingHorizontal: 14,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  deleteConfirmText: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
  },
  saveBtn: {
    flex: 1,
    minHeight: 48,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveBtnText: {
    fontSize: 15,
    fontWeight: '700',
  },
});
