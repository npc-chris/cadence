import React, { useState, useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  Pressable,
  ScrollView,
  Switch,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useApp } from '../context/AppContext';
import {
  normalizeTimeHHMM,
  parseTimeToMinutes,
} from '../data/seed';
import {
  DAYS_FULL,
  RADIUS,
  TABULAR_NUMS,
  formatDuration,
  formatTimeRange,
  getCategory,
  getCategoryTint,
  hapticLight,
  hapticSelection,
  hapticSuccess,
} from '../theme/tokens';

export default function BlockEditorSheet({
  visible,
  block,
  mode = 'edit',
  dayOfWeek = 0,
  onClose,
  onSave,
  onCreate,
  onDelete,
  onStartFocus,
  theme,
}) {
  const { categories, ensureCategory } = useApp();
  const [label, setLabel] = useState('');
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('10:00');
  const [categorySlug, setCategorySlug] = useState('personal');
  const [newCatName, setNewCatName] = useState('');
  const [notes, setNotes] = useState('');
  const [isFlexible, setIsFlexible] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const isCreate = mode === 'create' || !block?.id;

  useEffect(() => {
    if (visible) {
      setLabel(block?.label || '');
      setStartTime(block?.startTime || '09:00');
      setEndTime(block?.endTime || '10:00');
      setCategorySlug(block?.categorySlug || 'personal');
      setNewCatName('');
      setNotes(block?.notes || '');
      setIsFlexible(Boolean(block?.isFlexible));
      setErrorMsg('');
    }
  }, [visible, block]);

  if (!visible) return null;
  if (!isCreate && !block) return null;

  const isDark = theme.mode === 'dark';
  const activeDay = block?.dayOfWeek ?? dayOfWeek ?? 0;
  const dayName = DAYS_FULL[activeDay] || 'Day';
  const normStart = normalizeTimeHHMM(startTime);
  const normEnd = normalizeTimeHHMM(endTime);
  const startMin = normStart ? parseTimeToMinutes(normStart) : null;
  const endMin = normEnd ? parseTimeToMinutes(normEnd) : null;
  const liveDuration =
    startMin !== null && endMin !== null && endMin > startMin ? endMin - startMin : 0;
  const timeRange =
    normStart && normEnd ? formatTimeRange(normStart, normEnd) : `${startTime} – ${endTime}`;

  const handleSelectCategory = (slug) => {
    hapticSelection();
    const prevCat = getCategory(categorySlug);
    const nextCat = getCategory(slug);
    setCategorySlug(slug);
    if (!label.trim() || label.trim() === prevCat.name) {
      setLabel(nextCat.name);
    }
  };

  const handleSave = () => {
    setErrorMsg('');
    if (!normStart || !normEnd) {
      hapticLight();
      setErrorMsg('Enter valid start and end times (e.g. 09:00, 1:30pm, or 14:45).');
      return;
    }
    if (endMin <= startMin) {
      hapticLight();
      setErrorMsg('End time must be after start time.');
      return;
    }

    const finalLabel = label.trim() || getCategory(categorySlug).name;
    let res;
    if (isCreate && typeof onCreate === 'function') {
      res = onCreate({
        dayOfWeek: activeDay,
        startTime: normStart,
        endTime: normEnd,
        label: finalLabel,
        categorySlug,
        notes: notes.trim(),
        isFlexible,
      });
    } else if (typeof onSave === 'function' && block?.id) {
      res = onSave(block.id, {
        startTime: normStart,
        endTime: normEnd,
        label: finalLabel,
        categorySlug,
        notes: notes.trim(),
        isFlexible,
      });
    }

    if (res && res.ok === false) {
      hapticLight();
      setErrorMsg(res.error || 'That time is already reserved for another block.');
      return;
    }

    hapticSuccess();
    onClose();
  };

  const handleDelete = () => {
    if (!block?.id || typeof onDelete !== 'function') return;
    hapticLight();
    onDelete(block.id);
    onClose();
  };

  const handleFocus = () => {
    hapticLight();
    onStartFocus(block);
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
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: theme.ink }]}>
                {isCreate ? 'New Custom Block' : 'Edit Block'}
              </Text>
              <Text style={[styles.subtitle, { color: theme.inkSecondary }, TABULAR_NUMS]}>
                {dayName} · {timeRange}
                {liveDuration > 0 ? ` · ${formatDuration(liveDuration)}` : ''}
              </Text>
            </View>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close block editor"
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
            {errorMsg ? (
              <View
                style={[
                  styles.errorBanner,
                  {
                    backgroundColor: theme.dangerSoft || 'rgba(220, 38, 38, 0.12)',
                    borderColor: theme.danger || '#DC2626',
                  },
                ]}
              >
                <Ionicons name="alert-circle" size={16} color={theme.danger || '#DC2626'} />
                <Text style={[styles.errorBannerText, { color: theme.danger || '#DC2626' }]}>
                  {errorMsg}
                </Text>
              </View>
            ) : null}

            {/* Custom Start / End Time */}
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <View style={[styles.field, { flex: 1 }]}>
                <Text style={[styles.fieldLabel, { color: theme.ink }]}>Start Time</Text>
                <TextInput
                  value={startTime}
                  onChangeText={(val) => {
                    setStartTime(val);
                    if (errorMsg) setErrorMsg('');
                  }}
                  placeholder="09:00 or 9:30am"
                  placeholderTextColor={theme.inkMuted}
                  autoCapitalize="none"
                  style={[
                    styles.input,
                    TABULAR_NUMS,
                    {
                      backgroundColor: theme.bg,
                      borderColor: theme.borderStrong,
                      color: theme.ink,
                    },
                  ]}
                />
              </View>
              <View style={[styles.field, { flex: 1 }]}>
                <Text style={[styles.fieldLabel, { color: theme.ink }]}>End Time</Text>
                <TextInput
                  value={endTime}
                  onChangeText={(val) => {
                    setEndTime(val);
                    if (errorMsg) setErrorMsg('');
                  }}
                  placeholder="10:30 or 11:15am"
                  placeholderTextColor={theme.inkMuted}
                  autoCapitalize="none"
                  style={[
                    styles.input,
                    TABULAR_NUMS,
                    {
                      backgroundColor: theme.bg,
                      borderColor: theme.borderStrong,
                      color: theme.ink,
                    },
                  ]}
                />
              </View>
            </View>

            {/* Block Label */}
            <View style={styles.field}>
              <Text style={[styles.fieldLabel, { color: theme.ink }]}>Label</Text>
              <TextInput
                value={label}
                onChangeText={setLabel}
                placeholder="Block title"
                placeholderTextColor={theme.inkMuted}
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

            {/* Category Picker */}
            <View style={styles.field}>
              <Text style={[styles.fieldLabel, { color: theme.ink }]}>Category</Text>
              <View style={styles.catGrid}>
                {(categories || []).map((cat) => {
                  const active = cat.slug === categorySlug;
                  return (
                    <Pressable
                      key={cat.slug}
                      onPress={() => handleSelectCategory(cat.slug)}
                      style={({ pressed }) => [
                        styles.catChip,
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
                          styles.catChipText,
                          { color: active ? cat.color : theme.ink },
                        ]}
                        numberOfLines={1}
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
                  placeholder="New category (e.g. Study, Gym)…"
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
                    if (!label.trim() || label.trim().toLowerCase() === 'open') {
                      setLabel(created.name);
                    }
                    setNewCatName('');
                  }}
                  style={[
                    styles.catChip,
                    {
                      backgroundColor: theme.primary,
                      borderColor: theme.primary,
                      paddingHorizontal: 14,
                    },
                  ]}
                >
                  <Text style={[styles.catChipText, { color: theme.primaryInk }]}>+ Add</Text>
                </Pressable>
              </View>
            </View>

            {/* Notes */}
            <View style={styles.field}>
              <Text style={[styles.fieldLabel, { color: theme.ink }]}>Notes</Text>
              <TextInput
                value={notes}
                onChangeText={setNotes}
                placeholder="Session intention, deliverables, or context…"
                placeholderTextColor={theme.inkMuted}
                multiline
                numberOfLines={3}
                textAlignVertical="top"
                style={[
                  styles.input,
                  styles.multilineInput,
                  {
                    backgroundColor: theme.bg,
                    borderColor: theme.borderStrong,
                    color: theme.ink,
                  },
                ]}
              />
            </View>

            {/* Flags */}
            <View
              style={[
                styles.toggleBox,
                { backgroundColor: theme.bg, borderColor: theme.border },
              ]}
            >
              <View style={styles.toggleRow}>
                <View style={{ flex: 1, paddingRight: 12 }}>
                  <Text style={[styles.toggleTitle, { color: theme.ink }]}>
                    Flexible Slot
                  </Text>
                  <Text style={[styles.toggleDesc, { color: theme.inkSecondary }]}>
                    Allow custom blocks or AI to reschedule this time
                  </Text>
                </View>
                <Switch
                  value={isFlexible}
                  onValueChange={(val) => {
                    hapticSelection();
                    setIsFlexible(val);
                  }}
                  trackColor={{ false: theme.borderStrong, true: theme.accent }}
                  thumbColor="#FFFFFF"
                />
              </View>
            </View>

            {/* Actions */}
            <View style={styles.actionRow}>
              {!isCreate && typeof onDelete === 'function' ? (
                <Pressable
                  onPress={handleDelete}
                  accessibilityRole="button"
                  accessibilityLabel="Delete block"
                  style={({ pressed }) => [
                    styles.secondaryBtn,
                    {
                      backgroundColor: theme.dangerSoft || 'rgba(220, 38, 38, 0.1)',
                      borderColor: theme.danger || '#DC2626',
                      transform: [{ scale: pressed ? 0.97 : 1 }],
                    },
                  ]}
                >
                  <Ionicons name="trash-outline" size={16} color={theme.danger || '#DC2626'} />
                </Pressable>
              ) : null}

              {!isCreate && typeof onStartFocus === 'function' ? (
                <Pressable
                  onPress={handleFocus}
                  style={({ pressed }) => [
                    styles.secondaryBtn,
                    {
                      backgroundColor: theme.accentSoft,
                      borderColor: theme.accent,
                      transform: [{ scale: pressed ? 0.97 : 1 }],
                    },
                  ]}
                >
                  <Ionicons name="play" size={16} color={theme.accent} />
                  <Text style={[styles.secondaryBtnText, { color: theme.accent }]}>
                    Focus Now
                  </Text>
                </Pressable>
              ) : null}

              <Pressable
                onPress={handleSave}
                style={({ pressed }) => [
                  styles.primaryBtn,
                  {
                    backgroundColor: theme.primary,
                    transform: [{ scale: pressed ? 0.97 : 1 }],
                  },
                ]}
              >
                <Text style={[styles.primaryBtnText, { color: theme.primaryInk }]}>
                  Save Block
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
    maxHeight: '88%',
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    borderWidth: 1,
    borderBottomWidth: 0,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 10,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  subtitle: {
    fontSize: 13,
    marginTop: 2,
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
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  errorBannerText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18,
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
    paddingVertical: 11,
    fontSize: 16,
  },
  multilineInput: {
    minHeight: 84,
  },
  catGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  catChip: {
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
  catChipText: {
    fontSize: 13,
    fontWeight: '600',
  },
  toggleBox: {
    borderRadius: RADIUS.md,
    borderWidth: 1,
    overflow: 'hidden',
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 12,
    minHeight: 56,
  },
  toggleTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  toggleDesc: {
    fontSize: 12,
    marginTop: 2,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  primaryBtn: {
    flex: 1,
    minHeight: 48,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    fontSize: 15,
    fontWeight: '700',
  },
  secondaryBtn: {
    minHeight: 48,
    paddingHorizontal: 16,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  secondaryBtnText: {
    fontSize: 14,
    fontWeight: '700',
  },
});
