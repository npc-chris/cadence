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
  onClose,
  onSave,
  onStartFocus,
  theme,
}) {
  const { categories, ensureCategory } = useApp();
  const [label, setLabel] = useState('');
  const [categorySlug, setCategorySlug] = useState('personal');
  const [newCatName, setNewCatName] = useState('');
  const [notes, setNotes] = useState('');
  const [isFlexible, setIsFlexible] = useState(false);
  const [isKitchenOverride, setIsKitchenOverride] = useState(false);

  useEffect(() => {
    if (visible && block) {
      setLabel(block.label || '');
      setCategorySlug(block.categorySlug || 'personal');
      setNewCatName('');
      setNotes(block.notes || '');
      setIsFlexible(Boolean(block.isFlexible));
      setIsKitchenOverride(Boolean(block.isKitchenOverride));
    }
  }, [visible, block]);

  if (!block) return null;

  const isDark = theme.mode === 'dark';
  const dayName = DAYS_FULL[block.dayOfWeek] || 'Day';
  const timeRange = formatTimeRange(block.startTime, block.endTime);

  const handleSelectCategory = (slug) => {
    hapticSelection();
    const prevCat = getCategory(categorySlug);
    const nextCat = getCategory(slug);
    setCategorySlug(slug);
    if (!label.trim() || label.trim() === prevCat.name) {
      setLabel(nextCat.name);
    }
    if (slug === 'kitchen') {
      setIsKitchenOverride(true);
    }
  };

  const handleSave = () => {
    hapticSuccess();
    const finalLabel = label.trim() || getCategory(categorySlug).name;
    onSave(block.id, {
      label: finalLabel,
      categorySlug,
      notes: notes.trim(),
      isFlexible,
      isKitchenOverride,
    });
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
              <Text style={[styles.title, { color: theme.ink }]}>Edit Block</Text>
              <Text style={[styles.subtitle, { color: theme.inkSecondary }, TABULAR_NUMS]}>
                {dayName} · {timeRange} · {formatDuration(block.durationMinutes)}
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
                    Allow Gemma to rebalance this slot when plans shift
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

              <View
                style={[
                  styles.toggleRow,
                  { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                ]}
              >
                <View style={{ flex: 1, paddingRight: 12 }}>
                  <Text style={[styles.toggleTitle, { color: theme.ink }]}>
                    Kitchen Override
                  </Text>
                  <Text style={[styles.toggleDesc, { color: theme.inkSecondary }]}>
                    Mark as kitchen duty override for weekend tracking
                  </Text>
                </View>
                <Switch
                  value={isKitchenOverride}
                  onValueChange={(val) => {
                    hapticSelection();
                    setIsKitchenOverride(val);
                  }}
                  trackColor={{ false: theme.borderStrong, true: theme.kitchen }}
                  thumbColor="#FFFFFF"
                />
              </View>
            </View>

            {/* Actions */}
            <View style={styles.actionRow}>
              {typeof onStartFocus === 'function' ? (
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
