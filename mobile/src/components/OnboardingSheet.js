import React, { useState } from 'react';
import {
  Modal,
  View,
  Text,
  Pressable,
  ScrollView,
  Share,
  Platform,
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { RADIUS, TABULAR_NUMS, hapticLight, hapticSelection, hapticSuccess } from '../theme/tokens';

export const SAMPLE_TIMETABLE_CSV = [
  'Time,Mon,Tue,Wed,Thu,Fri,Sat,Sun',
  '9am-12pm,Study,Study,Deep Work,Study,Project,Open,Rest',
  '12pm-1pm,Deep Work,Deep Work,Deep Work,Deep Work,Deep Work,Open,Lunch',
  '1pm-2pm,Lunch,Lunch,Lunch,Lunch,Lunch,Lunch,Rest',
  '2pm-4pm,Project,Research,Project,Research,Project,Chores,Open',
  '4pm-5pm,Buffer,Meetings,Buffer,Meetings,Buffer,Outing,Review',
  '7pm-8pm,Dinner,Dinner,Dinner,Dinner,Dinner,Dinner,Dinner',
  '8pm-9pm,Reading,Reading,Reading,Reading,Open,Open,Planning',
].join('\n');

const STEPS = [
  {
    key: 'welcome',
    badge: 'Step 1 of 3 · Welcome',
    title: 'Meet Cadence',
    subtitle:
      'A calm, voice-first timetable and deep-work companion. Everything lives on your device — AI wakes only when you ask.',
    cards: [
      {
        icon: 'mic-outline',
        title: 'Voice-First Control',
        desc: 'Tap the Voice Orb (or type below) to build your schedule, add tasks, mark Flex Days, or start a focus timer.',
      },
      {
        icon: 'calendar-outline',
        title: 'Clean Slate by Default',
        desc: 'Categories are auto-created from your own schedule, tasks, or uploaded files — zero preloaded clutter.',
      },
      {
        icon: 'notifications-outline',
        title: 'Smart Reminders',
        desc: 'Choose which categories notify you (or ask Gemma to configure alerts for you).',
      },
    ],
  },
  {
    key: 'format',
    badge: 'Step 2 of 3 · Timetable Format',
    title: 'Preferred Import Format',
    subtitle:
      'Upload a PDF, Word (.docx), Excel (.xlsx), or CSV file. For instant, 100% accurate parsing (even offline), structure your table with days across the top and time slots down the left:',
    showFormatPreview: true,
  },
  {
    key: 'commands',
    badge: 'Step 3 of 3 · Flex Days & AI',
    title: 'Make It Adapt to You',
    subtitle:
      'Mark any day as a Flex Day for easy rebalancing, and connect a free Google AI Studio key in Settings for Gemma 4 voice & PDF intelligence.',
    examples: [
      '“Make Friday and Saturday flex days”',
      '“Notify me only for Study and Deep Work”',
      '“Add task finish lab report, high priority”',
      '“Start a 50-minute focus timer”',
    ],
  },
];

export default function OnboardingSheet({
  visible,
  onClose,
  onImportNow,
  onOpenSettings,
  onToast,
  theme,
}) {
  const [stepIdx, setStepIdx] = useState(0);
  const step = STEPS[stepIdx] || STEPS[0];

  const handleCopySampleCsv = async () => {
    hapticLight();
    try {
      if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(SAMPLE_TIMETABLE_CSV);
        if (onToast) onToast('Sample CSV copied to clipboard');
        return;
      }
      await Share.share({ message: SAMPLE_TIMETABLE_CSV });
    } catch {
      if (onToast) onToast('Could not copy sample CSV');
    }
  };

  const handleFinish = () => {
    hapticSuccess();
    setStepIdx(0);
    onClose();
  };

  return (
    <Modal
      visible={visible}
      animationType="fade"
      transparent
      onRequestClose={handleFinish}
    >
      <View style={[styles.backdrop, { backgroundColor: theme.overlay }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={handleFinish} />

        <View
          style={[
            styles.sheet,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
        >
          {/* Top Bar */}
          <View style={[styles.header, { borderBottomColor: theme.border }]}>
            <Text style={[styles.badge, { color: theme.accent }]}>{step.badge}</Text>
            <Pressable
              onPress={handleFinish}
              hitSlop={8}
              style={[styles.closeBtn, { backgroundColor: theme.surfaceAlt }]}
            >
              <Ionicons name="close" size={18} color={theme.ink} />
            </Pressable>
          </View>

          <ScrollView
            contentContainerStyle={styles.body}
            showsVerticalScrollIndicator={false}
          >
            <Text style={[styles.title, { color: theme.ink }]}>{step.title}</Text>
            <Text style={[styles.subtitle, { color: theme.inkSecondary }]}>
              {step.subtitle}
            </Text>

            {step.cards ? (
              <View style={styles.cardsList}>
                {step.cards.map((c) => (
                  <View
                    key={c.title}
                    style={[
                      styles.infoCard,
                      { backgroundColor: theme.bg, borderColor: theme.border },
                    ]}
                  >
                    <View
                      style={[
                        styles.iconCircle,
                        { backgroundColor: theme.surfaceAlt },
                      ]}
                    >
                      <Ionicons name={c.icon} size={18} color={theme.accent} />
                    </View>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={[styles.cardTitle, { color: theme.ink }]}>
                        {c.title}
                      </Text>
                      <Text style={[styles.cardDesc, { color: theme.inkSecondary }]}>
                        {c.desc}
                      </Text>
                    </View>
                  </View>
                ))}
              </View>
            ) : null}

            {step.showFormatPreview ? (
              <View style={{ gap: 10 }}>
                <View
                  style={[
                    styles.tableBox,
                    { backgroundColor: theme.bg, borderColor: theme.border },
                  ]}
                >
                  <View
                    style={[
                      styles.tableRow,
                      { borderBottomWidth: 1, borderBottomColor: theme.border },
                    ]}
                  >
                    {['Time', 'Mon', 'Tue', 'Wed', 'Fri (Flex)'].map((h) => (
                      <Text
                        key={h}
                        style={[styles.thCell, { color: theme.ink }]}
                        numberOfLines={1}
                      >
                        {h}
                      </Text>
                    ))}
                  </View>
                  {[
                    ['9am-12pm', 'Study', 'Study', 'Deep Work', 'Project'],
                    ['12pm-1pm', 'Deep Work', 'Lab', 'Deep Work', 'Meetings'],
                    ['2pm-4pm', 'Project', 'Study', 'Project', 'Open'],
                  ].map((row, idx) => (
                    <View
                      key={idx}
                      style={[
                        styles.tableRow,
                        idx > 0 && {
                          borderTopWidth: StyleSheet.hairlineWidth,
                          borderTopColor: theme.border,
                        },
                      ]}
                    >
                      {row.map((cell, cIdx) => (
                        <Text
                          key={cIdx}
                          style={[
                            styles.tdCell,
                            cIdx === 0 && TABULAR_NUMS,
                            { color: cIdx === 0 ? theme.ink : theme.inkSecondary },
                          ]}
                          numberOfLines={1}
                        >
                          {cell}
                        </Text>
                      ))}
                    </View>
                  ))}
                </View>

                <Text style={[styles.hintText, { color: theme.inkMuted }]}>
                  • Categories (like Study, Deep Work, Gym) are auto-created from your cells.
                  {'\n'}• Supported time rows: 9am–12pm, 12–1pm, 1–2pm, 2–4pm, 4–5pm … 11pm–12am.
                  {'\n'}• PDF uploads use Gemini 3.8 Flash; CSV, Excel &amp; Word also work offline.
                </Text>

                <View style={styles.inlineBtns}>
                  <Pressable
                    onPress={handleCopySampleCsv}
                    style={[
                      styles.secondaryBtn,
                      { backgroundColor: theme.surfaceAlt, borderColor: theme.border },
                    ]}
                  >
                    <Ionicons name="copy-outline" size={15} color={theme.ink} />
                    <Text style={[styles.secondaryBtnText, { color: theme.ink }]}>
                      Copy Sample CSV
                    </Text>
                  </Pressable>
                  {onImportNow ? (
                    <Pressable
                      onPress={() => {
                        handleFinish();
                        onImportNow();
                      }}
                      style={[styles.secondaryBtn, { backgroundColor: theme.primary, borderColor: theme.primary }]}
                    >
                      <Ionicons name="document-attach-outline" size={15} color={theme.primaryInk} />
                      <Text style={[styles.secondaryBtnText, { color: theme.primaryInk }]}>
                        Import File
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>
            ) : null}

            {step.examples ? (
              <View style={{ gap: 8 }}>
                {step.examples.map((ex) => (
                  <View
                    key={ex}
                    style={[
                      styles.examplePill,
                      { backgroundColor: theme.bg, borderColor: theme.border },
                    ]}
                  >
                    <Ionicons name="sparkles-outline" size={15} color={theme.accent} />
                    <Text style={[styles.exampleText, { color: theme.ink }]}>{ex}</Text>
                  </View>
                ))}
                {onOpenSettings ? (
                  <Pressable
                    onPress={() => {
                      handleFinish();
                      onOpenSettings();
                    }}
                    style={[
                      styles.secondaryBtn,
                      {
                        backgroundColor: theme.surfaceAlt,
                        borderColor: theme.border,
                        marginTop: 4,
                      },
                    ]}
                  >
                    <Ionicons name="key-outline" size={15} color={theme.accent} />
                    <Text style={[styles.secondaryBtnText, { color: theme.ink }]}>
                      Add Google AI Studio Key in Settings
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </ScrollView>

          {/* Footer Navigation */}
          <View style={[styles.footer, { borderTopColor: theme.border }]}>
            <View style={styles.dotsRow}>
              {STEPS.map((s, idx) => (
                <View
                  key={s.key}
                  style={[
                    styles.dot,
                    {
                      backgroundColor: idx === stepIdx ? theme.primary : theme.borderStrong,
                      width: idx === stepIdx ? 18 : 7,
                    },
                  ]}
                />
              ))}
            </View>

            <View style={{ flexDirection: 'row', gap: 8 }}>
              {stepIdx > 0 ? (
                <Pressable
                  onPress={() => {
                    hapticSelection();
                    setStepIdx((i) => Math.max(0, i - 1));
                  }}
                  style={[
                    styles.navBtn,
                    { backgroundColor: theme.surfaceAlt, borderColor: theme.border },
                  ]}
                >
                  <Text style={[styles.navBtnText, { color: theme.ink }]}>Back</Text>
                </Pressable>
              ) : null}
              <Pressable
                onPress={() => {
                  if (stepIdx < STEPS.length - 1) {
                    hapticSelection();
                    setStepIdx((i) => i + 1);
                  } else {
                    handleFinish();
                  }
                }}
                style={[styles.navBtn, { backgroundColor: theme.primary, borderColor: theme.primary }]}
              >
                <Text style={[styles.navBtnText, { color: theme.primaryInk }]}>
                  {stepIdx < STEPS.length - 1 ? 'Next' : 'Get Started'}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  sheet: {
    width: '100%',
    maxWidth: 440,
    maxHeight: '88%',
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  badge: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    padding: 18,
    paddingBottom: 26,
    gap: 12,
  },
  title: {
    fontSize: 21,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  subtitle: {
    fontSize: 14,
    lineHeight: 20,
  },
  cardsList: {
    gap: 10,
    marginTop: 4,
  },
  infoCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    padding: 12,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  iconCircle: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  cardDesc: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  tableBox: {
    borderRadius: RADIUS.md,
    borderWidth: 1,
    overflow: 'hidden',
  },
  tableRow: {
    flexDirection: 'row',
    paddingVertical: 8,
    paddingHorizontal: 8,
    gap: 4,
  },
  thCell: {
    flex: 1,
    fontSize: 11,
    fontWeight: '700',
  },
  tdCell: {
    flex: 1,
    fontSize: 11,
  },
  hintText: {
    fontSize: 12,
    lineHeight: 17,
  },
  inlineBtns: {
    flexDirection: 'row',
    gap: 8,
  },
  secondaryBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  secondaryBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  examplePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  exampleText: {
    fontSize: 13.5,
    fontWeight: '500',
    flex: 1,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  dot: {
    height: 7,
    borderRadius: 4,
  },
  navBtn: {
    minHeight: 40,
    paddingHorizontal: 16,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
});
