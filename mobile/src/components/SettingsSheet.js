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
import {
  GEMMA_MODELS,
  RADIUS,
  TABULAR_NUMS,
  hapticLight,
  hapticMedium,
  hapticSelection,
  hapticSuccess,
  hapticError,
} from '../theme/tokens';
import { TTS_VOICES } from '../data/seed';

export default function SettingsSheet({
  visible,
  onClose,
  settings,
  categories = [],
  onUpdateSettings,
  onToggleFlexDay,
  onCreateCategory,
  onTestApiKey,
  onEnableNotifications,
  onSendTestNotification,
  onOpenSync,
  onOpenGuide,
  onResetTimetable,
  onToast,
  theme,
}) {
  const [draftKey, setDraftKey] = useState(settings?.apiKey || '');
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');

  useEffect(() => {
    if (visible) {
      setDraftKey(settings?.apiKey || '');
      setTestResult(null);
      setConfirmReset(false);
    }
  }, [visible, settings?.apiKey]);

  const currentModel = settings?.model || 'openrouter/free';
  const workMin = settings?.pomodoroWorkMin || 50;
  const breakMin = settings?.pomodoroBreakMin || 10;

  const handleSaveKey = async () => {
    const cleaned = draftKey.trim();
    hapticLight();
    await onUpdateSettings({ apiKey: cleaned });
    setTestResult({
      ok: true,
      message: cleaned
        ? 'API key saved securely on this device.'
        : 'API key cleared. Running in local fallback mode.',
    });
    if (onToast) {
      onToast(cleaned ? 'API key saved' : 'API key cleared');
    }
  };

  const handleTestKey = async () => {
    const cleaned = draftKey.trim();
    if (!cleaned) {
      hapticError();
      setTestResult({
        ok: false,
        message: 'Enter your OpenRouter API key first.',
      });
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      await onUpdateSettings({ apiKey: cleaned });
      const res = await onTestApiKey(cleaned, currentModel);
      if (res && res.ok) {
        hapticSuccess();
        const ms = typeof res.latencyMs === 'number' ? ` (${Math.round(res.latencyMs)}ms)` : '';
        setTestResult({
          ok: true,
          message: `Connected to ${res.model || currentModel}${ms}.`,
        });
      } else {
        hapticError();
        setTestResult({
          ok: false,
          message: res?.error || 'Could not verify API key. Check key or quota.',
        });
      }
    } catch (err) {
      hapticError();
      setTestResult({
        ok: false,
        message: err?.message || 'Connection test failed.',
      });
    } finally {
      setTesting(false);
    }
  };

  const adjustPomodoro = (field, delta, min, max) => {
    hapticSelection();
    const current = field === 'pomodoroWorkMin' ? workMin : breakMin;
    const next = Math.max(min, Math.min(max, current + delta));
    onUpdateSettings({ [field]: next });
  };

  const handleResetTimetable = async () => {
    if (!confirmReset) {
      hapticLight();
      setConfirmReset(true);
      return;
    }
    hapticMedium();
    await onResetTimetable();
    setConfirmReset(false);
    if (onToast) onToast('Timetable reset to default');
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
            {
              backgroundColor: theme.surface,
              borderColor: theme.border,
            },
          ]}
        >
          {/* Sheet Header */}
          <View style={[styles.header, { borderBottomColor: theme.border }]}>
            <Text style={[styles.title, { color: theme.ink }]}>Settings</Text>
            <Pressable
              onPress={onClose}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Close settings"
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
            {/* OpenRouter API Key */}
            <View style={styles.section}>
              <Text style={[styles.sectionTitle, { color: theme.ink }]}>
                OpenRouter API Key
              </Text>
              <Text style={[styles.helperText, { color: theme.inkSecondary }]}>
                Get a free API key at openrouter.ai/keys — powers Fish Audio STT
                (fish-audio/transcribe-2-pro:free) &amp; free text models. Stored
                securely on your device.
              </Text>

              <View
                style={[
                  styles.keyInputWrap,
                  {
                    backgroundColor: theme.bg,
                    borderColor: theme.borderStrong,
                  },
                ]}
              >
                <TextInput
                  value={draftKey}
                  onChangeText={setDraftKey}
                  placeholder="sk-or-v1-…"
                  placeholderTextColor={theme.inkMuted}
                  secureTextEntry={!showKey}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={[styles.keyInput, { color: theme.ink }]}
                />
                <Pressable
                  onPress={() => setShowKey((prev) => !prev)}
                  accessibilityRole="button"
                  accessibilityLabel={showKey ? 'Hide API key' : 'Show API key'}
                  style={styles.eyeBtn}
                >
                  <Ionicons
                    name={showKey ? 'eye-off-outline' : 'eye-outline'}
                    size={20}
                    color={theme.inkSecondary}
                  />
                </Pressable>
              </View>

              <View style={styles.keyBtnRow}>
                <Pressable
                  onPress={handleSaveKey}
                  style={({ pressed }) => [
                    styles.keyBtn,
                    {
                      backgroundColor: theme.surfaceAlt,
                      borderColor: theme.border,
                      transform: [{ scale: pressed ? 0.97 : 1 }],
                    },
                  ]}
                >
                  <Text style={[styles.keyBtnText, { color: theme.ink }]}>
                    Save Key
                  </Text>
                </Pressable>

                <Pressable
                  onPress={handleTestKey}
                  disabled={testing}
                  style={({ pressed }) => [
                    styles.keyBtn,
                    {
                      backgroundColor: theme.primary,
                      borderColor: theme.primary,
                      opacity: testing ? 0.65 : 1,
                      transform: [{ scale: pressed ? 0.97 : 1 }],
                    },
                  ]}
                >
                  <Ionicons
                    name="flash-outline"
                    size={16}
                    color={theme.primaryInk}
                  />
                  <Text style={[styles.keyBtnText, { color: theme.primaryInk }]}>
                    {testing ? 'Testing…' : 'Test Key'}
                  </Text>
                </Pressable>
              </View>

              {testResult ? (
                <View
                  style={[
                    styles.statusBanner,
                    {
                      backgroundColor: testResult.ok
                        ? theme.successSoft
                        : theme.dangerSoft,
                    },
                  ]}
                >
                  <Ionicons
                    name={testResult.ok ? 'checkmark-circle' : 'alert-circle'}
                    size={16}
                    color={testResult.ok ? theme.success : theme.danger}
                  />
                  <Text
                    style={[
                      styles.statusBannerText,
                      { color: testResult.ok ? theme.success : theme.danger },
                    ]}
                  >
                    {testResult.message}
                  </Text>
                </View>
              ) : null}
            </View>

            {/* OpenRouter Free Model Picker */}
            <View style={styles.section}>
              <Text style={[styles.sectionTitle, { color: theme.ink }]}>
                OpenRouter Model (Free Tier)
              </Text>
              <View style={styles.modelList}>
                {GEMMA_MODELS.map((m) => {
                  const selected = currentModel === m.id;
                  return (
                    <Pressable
                      key={m.id}
                      onPress={() => {
                        hapticSelection();
                        onUpdateSettings({ model: m.id });
                      }}
                      style={({ pressed }) => [
                        styles.modelRow,
                        {
                          backgroundColor: selected ? theme.accentSoft : theme.bg,
                          borderColor: selected ? theme.accent : theme.border,
                          transform: [{ scale: pressed ? 0.98 : 1 }],
                        },
                      ]}
                    >
                      <View
                        style={[
                          styles.radioOuter,
                          { borderColor: selected ? theme.accent : theme.borderStrong },
                        ]}
                      >
                        {selected ? (
                          <View
                            style={[
                              styles.radioInner,
                              { backgroundColor: theme.accent },
                            ]}
                          />
                        ) : null}
                      </View>
                      <View style={{ flex: 1 }}>
                        <View style={styles.modelTitleRow}>
                          <Text style={[styles.modelName, { color: theme.ink }]}>
                            {m.name}
                          </Text>
                          <Text
                            style={[
                              styles.modelBadge,
                              { color: selected ? theme.accent : theme.inkMuted },
                            ]}
                          >
                            {m.badge}
                          </Text>
                        </View>
                        <Text
                          style={[styles.modelDesc, { color: theme.inkSecondary }]}
                        >
                          {m.description}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {/* Preferences & Toggles */}
            <View style={styles.section}>
              <Text style={[styles.sectionTitle, { color: theme.ink }]}>
                Voice & Appearance
              </Text>

              <View
                style={[
                  styles.toggleGroup,
                  { backgroundColor: theme.bg, borderColor: theme.border },
                ]}
              >
                <View style={styles.toggleRow}>
                  <View style={{ flex: 1, paddingRight: 12 }}>
                    <Text style={[styles.toggleLabel, { color: theme.ink }]}>
                      Use Gemma AI Studio
                    </Text>
                    <Text style={[styles.toggleSub, { color: theme.inkSecondary }]}>
                      Turn off to run strictly with offline local routing
                    </Text>
                  </View>
                  <Switch
                    value={Boolean(settings?.useGemma)}
                    onValueChange={(val) => {
                      hapticSelection();
                      onUpdateSettings({ useGemma: val });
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
                    <Text style={[styles.toggleLabel, { color: theme.ink }]}>
                      Speak Replies Aloud
                    </Text>
                    <Text style={[styles.toggleSub, { color: theme.inkSecondary }]}>
                      Uses Gemini 3.8 Flash neural speech (offline device fallback)
                    </Text>
                  </View>
                  <Switch
                    value={Boolean(settings?.speakReplies)}
                    onValueChange={(val) => {
                      hapticSelection();
                      onUpdateSettings({ speakReplies: val });
                    }}
                    trackColor={{ false: theme.borderStrong, true: theme.accent }}
                    thumbColor="#FFFFFF"
                  />
                </View>

                <View
                  style={[
                    styles.voicePickerWrap,
                    { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                  ]}
                >
                  <Text style={[styles.voicePickerLabel, { color: theme.inkSecondary }]}>
                    Neural Speech Voice (Gemini 3.8 Flash TTS)
                  </Text>
                  <View style={styles.voiceChipRow}>
                    {TTS_VOICES.map((v) => {
                      const active = (settings?.voiceName || 'Kore') === v.id;
                      return (
                        <Pressable
                          key={v.id}
                          onPress={() => {
                            hapticSelection();
                            onUpdateSettings({ voiceName: v.id });
                          }}
                          style={[
                            styles.voiceChip,
                            {
                              backgroundColor: active ? theme.primary : theme.surface,
                              borderColor: active ? theme.primary : theme.border,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.voiceChipText,
                              { color: active ? theme.primaryInk : theme.ink },
                            ]}
                          >
                            {v.name}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>

                <View
                  style={[
                    styles.toggleRow,
                    { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                  ]}
                >
                  <View style={{ flex: 1, paddingRight: 12 }}>
                    <Text style={[styles.toggleLabel, { color: theme.ink }]}>
                      Obsidian Dark Mode
                    </Text>
                    <Text style={[styles.toggleSub, { color: theme.inkSecondary }]}>
                      Low-glare palette for evening study and dev sessions
                    </Text>
                  </View>
                  <Switch
                    value={settings?.theme === 'dark'}
                    onValueChange={(val) => {
                      hapticSelection();
                      onUpdateSettings({ theme: val ? 'dark' : 'light' });
                    }}
                    trackColor={{ false: theme.borderStrong, true: theme.accent }}
                    thumbColor="#FFFFFF"
                  />
                </View>
              </View>
            </View>

            {/* Notifications & Reminders */}
            <View style={styles.section}>
              <Text style={[styles.sectionTitle, { color: theme.ink }]}>
                Notifications &amp; Reminders
              </Text>

              <View
                style={[
                  styles.toggleGroup,
                  { backgroundColor: theme.bg, borderColor: theme.border },
                ]}
              >
                <View style={styles.toggleRow}>
                  <View style={{ flex: 1, paddingRight: 12 }}>
                    <Text style={[styles.toggleLabel, { color: theme.ink }]}>
                      Schedule &amp; Timer Alerts
                    </Text>
                    <Text style={[styles.toggleSub, { color: theme.inkSecondary }]}>
                      Alerts before timetable blocks and when focus timers finish
                    </Text>
                  </View>
                  <Switch
                    value={Boolean(settings?.notificationsEnabled)}
                    onValueChange={async (val) => {
                      hapticSelection();
                      if (val && onEnableNotifications) {
                        const res = await onEnableNotifications();
                        if (!res.granted && onToast) {
                          onToast('Notification permission not granted on this device.');
                        } else if (onToast) {
                          onToast(
                            res.scheduled > 0
                              ? `Scheduled ${res.scheduled} weekly reminders`
                              : 'Notifications enabled'
                          );
                        }
                      } else {
                        onUpdateSettings({ notificationsEnabled: val });
                      }
                    }}
                    trackColor={{ false: theme.borderStrong, true: theme.accent }}
                    thumbColor="#FFFFFF"
                  />
                </View>

                <View
                  style={[
                    styles.voicePickerWrap,
                    { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                  ]}
                >
                  <Text style={[styles.voicePickerLabel, { color: theme.inkSecondary }]}>
                    Remind Me Before Block Starts
                  </Text>
                  <View style={styles.voiceChipRow}>
                    {[
                      { label: 'At start', value: 0 },
                      { label: '5 min before', value: 5 },
                      { label: '10 min before', value: 10 },
                    ].map((opt) => {
                      const active = Number(settings?.notifyLeadMinutes ?? 5) === opt.value;
                      return (
                        <Pressable
                          key={opt.value}
                          onPress={() => {
                            hapticSelection();
                            onUpdateSettings({ notifyLeadMinutes: opt.value });
                          }}
                          style={[
                            styles.voiceChip,
                            {
                              backgroundColor: active ? theme.primary : theme.surface,
                              borderColor: active ? theme.primary : theme.border,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.voiceChipText,
                              { color: active ? theme.primaryInk : theme.ink },
                            ]}
                          >
                            {opt.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>

                <View
                  style={[
                    styles.voicePickerWrap,
                    { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                  ]}
                >
                  <Text style={[styles.voicePickerLabel, { color: theme.inkSecondary }]}>
                    Blocks to Notify (or control via Voice/AI)
                  </Text>
                  <View style={styles.voiceChipRow}>
                    {[
                      { label: 'All Scheduled Blocks', value: 'all' },
                      { label: 'Selected Categories', value: 'custom' },
                    ].map((opt) => {
                      const currentScope = settings?.notifyScope === 'custom' ? 'custom' : 'all';
                      const active = currentScope === opt.value;
                      return (
                        <Pressable
                          key={opt.value}
                          onPress={() => {
                            hapticSelection();
                            onUpdateSettings({ notifyScope: opt.value });
                          }}
                          style={[
                            styles.voiceChip,
                            {
                              backgroundColor: active ? theme.primary : theme.surface,
                              borderColor: active ? theme.primary : theme.border,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.voiceChipText,
                              { color: active ? theme.primaryInk : theme.ink },
                            ]}
                          >
                            {opt.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  {settings?.notifyScope === 'custom' ? (
                    <View style={[styles.voiceChipRow, { marginTop: 6 }]}>
                      {categories.filter((c) => c.slug !== 'personal').length === 0 ? (
                        <Text style={[styles.toggleSub, { color: theme.inkMuted }]}>
                          No custom categories yet — import a timetable or say “Notify me only for Study and Deep Work”.
                        </Text>
                      ) : (
                        categories
                          .filter((c) => c.slug !== 'personal')
                          .map((cat) => {
                            const selected = Array.isArray(settings?.notifyCategories)
                              ? settings.notifyCategories.includes(cat.slug)
                              : false;
                            return (
                              <Pressable
                                key={cat.slug}
                                onPress={() => {
                                  hapticSelection();
                                  const prev = Array.isArray(settings?.notifyCategories)
                                    ? settings.notifyCategories
                                    : [];
                                  const next = selected
                                    ? prev.filter((s) => s !== cat.slug)
                                    : [...prev, cat.slug];
                                  onUpdateSettings({ notifyCategories: next });
                                }}
                                style={[
                                  styles.voiceChip,
                                  {
                                    backgroundColor: selected ? theme.accentSoft : theme.surface,
                                    borderColor: selected ? theme.accent : theme.border,
                                  },
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.voiceChipText,
                                    { color: selected ? theme.accent : theme.ink },
                                  ]}
                                >
                                  {cat.shortName || cat.name}
                                </Text>
                              </Pressable>
                            );
                          })
                      )}
                    </View>
                  ) : null}
                </View>

                <View
                  style={[
                    styles.voicePickerWrap,
                    { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                  ]}
                >
                  <Text style={[styles.voicePickerLabel, { color: theme.inkSecondary }]}>
                    Flex Days (Flexible Rebalancing)
                  </Text>
                  <View style={styles.voiceChipRow}>
                    {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((dLabel, idx) => {
                      const flexDays = Array.isArray(settings?.flexDays) ? settings.flexDays : [];
                      const active = flexDays.includes(idx);
                      return (
                        <Pressable
                          key={dLabel}
                          onPress={() => {
                            hapticSelection();
                            if (onToggleFlexDay) onToggleFlexDay(idx);
                          }}
                          style={[
                            styles.voiceChip,
                            {
                              backgroundColor: active ? theme.kitchenSoft : theme.surface,
                              borderColor: active ? theme.kitchen : theme.border,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.voiceChipText,
                              { color: active ? theme.kitchen : theme.ink },
                            ]}
                          >
                            {dLabel}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>

                <View
                  style={[
                    styles.toggleRow,
                    { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                  ]}
                >
                  <View style={{ flex: 1, paddingRight: 12 }}>
                    <Text style={[styles.toggleLabel, { color: theme.ink }]}>
                      Daily Brief Nudges
                    </Text>
                    <Text style={[styles.toggleSub, { color: theme.inkSecondary }]}>
                      Morning Launchpad (8:50 am) &amp; Evening Review (9:05 pm)
                    </Text>
                  </View>
                  <Switch
                    value={settings?.notifyMorningBrief !== false}
                    onValueChange={(val) => {
                      hapticSelection();
                      onUpdateSettings({
                        notifyMorningBrief: val,
                        notifyEveningReview: val,
                      });
                    }}
                    trackColor={{ false: theme.borderStrong, true: theme.accent }}
                    thumbColor="#FFFFFF"
                  />
                </View>
              </View>

              <Pressable
                onPress={async () => {
                  hapticLight();
                  if (onSendTestNotification) {
                    const res = await onSendTestNotification();
                    if (onToast) onToast(res.message);
                  }
                }}
                style={({ pressed }) => [
                  styles.resetBtn,
                  {
                    backgroundColor: theme.surfaceAlt,
                    borderColor: theme.border,
                    transform: [{ scale: pressed ? 0.97 : 1 }],
                  },
                ]}
              >
                <Ionicons name="notifications-outline" size={16} color={theme.ink} />
                <Text style={[styles.resetBtnText, { color: theme.ink }]}>
                  Send Test Notification
                </Text>
              </Pressable>

              {onOpenSync ? (
                <Pressable
                  onPress={() => {
                    hapticLight();
                    onOpenSync();
                  }}
                  style={({ pressed }) => [
                    styles.resetBtn,
                    {
                      backgroundColor: theme.surfaceAlt,
                      borderColor: theme.border,
                      transform: [{ scale: pressed ? 0.97 : 1 }],
                    },
                  ]}
                >
                  <Ionicons name="qr-code-outline" size={16} color={theme.accent} />
                  <Text style={[styles.resetBtnText, { color: theme.ink }]}>
                    Sync Web &amp; Mobile (QR Code)
                  </Text>
                </Pressable>
              ) : null}

              {onOpenGuide ? (
                <Pressable
                  onPress={() => {
                    hapticLight();
                    onOpenGuide();
                  }}
                  style={({ pressed }) => [
                    styles.resetBtn,
                    {
                      backgroundColor: theme.surfaceAlt,
                      borderColor: theme.border,
                      transform: [{ scale: pressed ? 0.97 : 1 }],
                    },
                  ]}
                >
                  <Ionicons name="help-circle-outline" size={16} color={theme.ink} />
                  <Text style={[styles.resetBtnText, { color: theme.ink }]}>
                    Onboarding &amp; Timetable Format Guide
                  </Text>
                </Pressable>
              ) : null}
            </View>

            {/* Categories */}
            <View style={styles.section}>
              <Text style={[styles.sectionTitle, { color: theme.ink }]}>
                Categories
              </Text>
              <Text style={[styles.helperText, { color: theme.inkSecondary }]}>
                Categories are created automatically when you import a timetable or
                use Gemma voice, and you can also add them here anytime.
              </Text>
              <View style={styles.catWrap}>
                {categories.map((cat) => (
                  <View
                    key={cat.slug}
                    style={[
                      styles.catPill,
                      { backgroundColor: theme.bg, borderColor: theme.border },
                    ]}
                  >
                    <View style={[styles.catDot, { backgroundColor: cat.color || theme.accent }]} />
                    <Text style={[styles.catPillText, { color: theme.ink }]}>
                      {cat.name}
                    </Text>
                  </View>
                ))}
              </View>
              {typeof onCreateCategory === 'function' ? (
                <View style={styles.catAddRow}>
                  <TextInput
                    value={newCategoryName}
                    onChangeText={setNewCategoryName}
                    placeholder="New category (e.g. Research, Gym)…"
                    placeholderTextColor={theme.inkMuted}
                    style={[
                      styles.catAddInput,
                      {
                        backgroundColor: theme.bg,
                        borderColor: theme.borderStrong,
                        color: theme.ink,
                      },
                    ]}
                  />
                  <Pressable
                    onPress={() => {
                      const clean = newCategoryName.trim();
                      if (!clean) return;
                      hapticSelection();
                      const created = onCreateCategory(clean);
                      setNewCategoryName('');
                      if (onToast && created) {
                        onToast(`Category "${created.name}" ready`);
                      }
                    }}
                    style={[
                      styles.catAddBtn,
                      { backgroundColor: theme.primary, borderColor: theme.primary },
                    ]}
                  >
                    <Text style={[styles.catAddBtnText, { color: theme.primaryInk }]}>
                      + Add
                    </Text>
                  </Pressable>
                </View>
              ) : null}
            </View>

            {/* Pomodoro Durations */}
            <View style={styles.section}>
              <Text style={[styles.sectionTitle, { color: theme.ink }]}>
                Pomodoro Defaults
              </Text>
              <View style={styles.stepperGrid}>
                <View
                  style={[
                    styles.stepperCard,
                    { backgroundColor: theme.bg, borderColor: theme.border },
                  ]}
                >
                  <Text style={[styles.stepperLabel, { color: theme.inkSecondary }]}>
                    Focus Block
                  </Text>
                  <View style={styles.stepperControls}>
                    <Pressable
                      onPress={() => adjustPomodoro('pomodoroWorkMin', -5, 15, 90)}
                      style={[styles.stepBtn, { backgroundColor: theme.surfaceAlt }]}
                    >
                      <Ionicons name="remove" size={18} color={theme.ink} />
                    </Pressable>
                    <Text style={[styles.stepperVal, { color: theme.ink }, TABULAR_NUMS]}>
                      {workMin}m
                    </Text>
                    <Pressable
                      onPress={() => adjustPomodoro('pomodoroWorkMin', 5, 15, 90)}
                      style={[styles.stepBtn, { backgroundColor: theme.surfaceAlt }]}
                    >
                      <Ionicons name="add" size={18} color={theme.ink} />
                    </Pressable>
                  </View>
                </View>

                <View
                  style={[
                    styles.stepperCard,
                    { backgroundColor: theme.bg, borderColor: theme.border },
                  ]}
                >
                  <Text style={[styles.stepperLabel, { color: theme.inkSecondary }]}>
                    Break
                  </Text>
                  <View style={styles.stepperControls}>
                    <Pressable
                      onPress={() => adjustPomodoro('pomodoroBreakMin', -5, 5, 30)}
                      style={[styles.stepBtn, { backgroundColor: theme.surfaceAlt }]}
                    >
                      <Ionicons name="remove" size={18} color={theme.ink} />
                    </Pressable>
                    <Text style={[styles.stepperVal, { color: theme.ink }, TABULAR_NUMS]}>
                      {breakMin}m
                    </Text>
                    <Pressable
                      onPress={() => adjustPomodoro('pomodoroBreakMin', 5, 5, 30)}
                      style={[styles.stepBtn, { backgroundColor: theme.surfaceAlt }]}
                    >
                      <Ionicons name="add" size={18} color={theme.ink} />
                    </Pressable>
                  </View>
                </View>
              </View>
            </View>

            {/* Reset Timetable */}
            <View style={styles.section}>
              <Pressable
                onPress={handleResetTimetable}
                style={({ pressed }) => [
                  styles.resetBtn,
                  {
                    backgroundColor: confirmReset ? theme.danger : theme.dangerSoft,
                    borderColor: theme.danger,
                    transform: [{ scale: pressed ? 0.98 : 1 }],
                  },
                ]}
              >
                <Ionicons
                  name="refresh-outline"
                  size={18}
                  color={confirmReset ? '#FFFFFF' : theme.danger}
                />
                <Text
                  style={[
                    styles.resetBtnText,
                    { color: confirmReset ? '#FFFFFF' : theme.danger },
                  ]}
                >
                  {confirmReset
                    ? 'Tap Again to Confirm Reset'
                    : 'Reset Timetable to Default'}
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
    paddingBottom: 36,
    gap: 24,
  },
  section: {
    gap: 10,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  helperText: {
    fontSize: 13,
    lineHeight: 19,
  },
  keyInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingLeft: 14,
    paddingRight: 4,
    minHeight: 48,
  },
  keyInput: {
    flex: 1,
    fontSize: 16,
    paddingVertical: 10,
  },
  eyeBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  keyBtnRow: {
    flexDirection: 'row',
    gap: 10,
  },
  keyBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  keyBtnText: {
    fontSize: 14,
    fontWeight: '700',
  },
  statusBanner: {
    borderRadius: RADIUS.sm,
    padding: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  statusBannerText: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
  },
  modelList: {
    gap: 8,
  },
  modelRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    padding: 12,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  radioOuter: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  radioInner: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  modelTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  modelName: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  modelBadge: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  modelDesc: {
    fontSize: 12.5,
    lineHeight: 17,
    marginTop: 2,
  },
  toggleGroup: {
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
  toggleLabel: {
    fontSize: 14.5,
    fontWeight: '600',
  },
  toggleSub: {
    fontSize: 12,
    lineHeight: 16,
    marginTop: 2,
  },
  stepperGrid: {
    flexDirection: 'row',
    gap: 10,
  },
  stepperCard: {
    flex: 1,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    padding: 12,
    gap: 8,
  },
  stepperLabel: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  stepperControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  stepBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperVal: {
    fontSize: 17,
    fontWeight: '700',
  },
  resetBtn: {
    minHeight: 46,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  resetBtnText: {
    fontSize: 14,
    fontWeight: '700',
  },
  voicePickerWrap: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 8,
  },
  voicePickerLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  voiceChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  voiceChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  voiceChipText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  catWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  catPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  catDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  catPillText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  catAddRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  catAddInput: {
    flex: 1,
    minHeight: 44,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 16,
  },
  catAddBtn: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  catAddBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
});
