import React from 'react';
import {
  View,
  Text,
  Pressable,
  ScrollView,
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useApp } from '../context/AppContext';
import {
  RADIUS,
  TABULAR_NUMS,
  cardShadow,
  formatDuration,
  formatRelativeTime,
  getCategory,
  hapticLight,
  hapticSelection,
} from '../theme/tokens';

export default function InsightsScreen({ theme, onOpenSettings, onToast }) {
  const {
    sessions,
    aiRuns,
    analytics,
    deleteSession,
  } = useApp();

  const adherencePct = analytics?.adherencePct ?? 0;
  const totalActualHours = analytics?.totalActualHours ?? 0;
  const totalPlannedHours = analytics?.totalPlannedHours ?? 105;
  const currentStreakDays = analytics?.currentStreakDays ?? 0;
  const avgFocusRating = analytics?.avgFocusRating ?? 0;
  const coreHours = analytics?.coreHours ?? 60;
  const flexibleHours = analytics?.flexibleHours ?? 45;
  const kitchenHours = analytics?.kitchenHours ?? 0;
  const byCategory = Array.isArray(analytics?.byCategory)
    ? analytics.byCategory
    : [];
  const dailyFocus14d = Array.isArray(analytics?.dailyFocus14d)
    ? analytics.dailyFocus14d
    : [];

  const totalWeekSplit = Math.max(1, coreHours + flexibleHours);
  const corePct = Math.round((coreHours / totalWeekSplit) * 100);
  const flexPct = 100 - corePct;

  const maxDailyMins = Math.max(
    60,
    ...dailyFocus14d.map((d) => Number(d.minutes) || 0)
  );
  const total14dMins = dailyFocus14d.reduce(
    (sum, d) => sum + (Number(d.minutes) || 0),
    0
  );

  const handleDeleteSession = (id) => {
    hapticLight();
    deleteSession(id);
    if (onToast) onToast('Session removed');
  };

  return (
    <View style={[styles.container, { backgroundColor: theme.bg }]}>
      {/* Header */}
      <View style={styles.header}>
        <View>
          <Text style={[styles.title, { color: theme.ink }]}>Insights</Text>
          <Text style={[styles.subtitle, { color: theme.inkSecondary }]}>
            Weekly adherence & focus telemetry
          </Text>
        </View>

        <Pressable
          onPress={() => {
            hapticSelection();
            onOpenSettings();
          }}
          accessibilityRole="button"
          accessibilityLabel="Open settings"
          style={({ pressed }) => [
            styles.settingsBtn,
            {
              backgroundColor: theme.surface,
              borderColor: theme.border,
              transform: [{ scale: pressed ? 0.96 : 1 }],
            },
          ]}
        >
          <Ionicons name="settings-outline" size={20} color={theme.ink} />
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* 2x2 KPI Grid */}
        <View style={styles.kpiGrid}>
          <View
            style={[
              styles.kpiCard,
              { backgroundColor: theme.surface, borderColor: theme.border },
              cardShadow(theme),
            ]}
          >
            <Text style={[styles.kpiLabel, { color: theme.inkSecondary }]}>
              Weekly Adherence
            </Text>
            <Text style={[styles.kpiValue, { color: theme.accent }, TABULAR_NUMS]}>
              {adherencePct}%
            </Text>
            <Text style={[styles.kpiFoot, { color: theme.inkMuted }]}>
              Last 7 days
            </Text>
          </View>

          <View
            style={[
              styles.kpiCard,
              { backgroundColor: theme.surface, borderColor: theme.border },
              cardShadow(theme),
            ]}
          >
            <Text style={[styles.kpiLabel, { color: theme.inkSecondary }]}>
              Focus Logged
            </Text>
            <Text style={[styles.kpiValue, { color: theme.ink }, TABULAR_NUMS]}>
              {totalActualHours}h
            </Text>
            <Text style={[styles.kpiFoot, { color: theme.inkMuted }, TABULAR_NUMS]}>
              of {totalPlannedHours}h planned
            </Text>
          </View>

          <View
            style={[
              styles.kpiCard,
              { backgroundColor: theme.surface, borderColor: theme.border },
              cardShadow(theme),
            ]}
          >
            <Text style={[styles.kpiLabel, { color: theme.inkSecondary }]}>
              Current Streak
            </Text>
            <Text style={[styles.kpiValue, { color: theme.ink }, TABULAR_NUMS]}>
              {currentStreakDays}d
            </Text>
            <Text style={[styles.kpiFoot, { color: theme.inkMuted }]}>
              Consecutive days
            </Text>
          </View>

          <View
            style={[
              styles.kpiCard,
              { backgroundColor: theme.surface, borderColor: theme.border },
              cardShadow(theme),
            ]}
          >
            <Text style={[styles.kpiLabel, { color: theme.inkSecondary }]}>
              Avg Focus Rating
            </Text>
            <Text style={[styles.kpiValue, { color: theme.ink }, TABULAR_NUMS]}>
              {avgFocusRating > 0 ? avgFocusRating.toFixed(1) : '—'}
            </Text>
            <Text style={[styles.kpiFoot, { color: theme.inkMuted }]}>
              Out of 5.0
            </Text>
          </View>
        </View>

        {/* Core (Mon-Thu) vs Flex Weekend (Fri-Sun) Split */}
        <View
          style={[
            styles.sectionCard,
            { backgroundColor: theme.surface, borderColor: theme.border },
            cardShadow(theme),
          ]}
        >
          <View style={styles.sectionHeader}>
            <Text style={[styles.sectionTitle, { color: theme.ink }]}>
              Core vs. Flex Weekend
            </Text>
            {kitchenHours > 0 ? (
              <Text style={[styles.kitchenTag, { color: theme.kitchen }, TABULAR_NUMS]}>
                {kitchenHours}h Kitchen
              </Text>
            ) : null}
          </View>

          <View style={[styles.splitTrack, { backgroundColor: theme.surfaceMuted }]}>
            <View
              style={[
                styles.splitSegment,
                { width: `${corePct}%`, backgroundColor: theme.primary },
              ]}
            />
            <View
              style={[
                styles.splitSegment,
                { width: `${flexPct}%`, backgroundColor: theme.kitchen },
              ]}
            />
          </View>

          <View style={styles.splitLegendRow}>
            <View style={styles.legendItem}>
              <View style={[styles.legendDot, { backgroundColor: theme.primary }]} />
              <Text style={[styles.legendText, { color: theme.inkSecondary }, TABULAR_NUMS]}>
                Core Mon–Thu: {coreHours}h ({corePct}%)
              </Text>
            </View>
            <View style={styles.legendItem}>
              <View style={[styles.legendDot, { backgroundColor: theme.kitchen }]} />
              <Text style={[styles.legendText, { color: theme.inkSecondary }, TABULAR_NUMS]}>
                Flex Fri–Sun: {flexibleHours}h ({flexPct}%)
              </Text>
            </View>
          </View>
        </View>

        {/* Planned vs Actual by Category */}
        <View
          style={[
            styles.sectionCard,
            { backgroundColor: theme.surface, borderColor: theme.border },
            cardShadow(theme),
          ]}
        >
          <Text style={[styles.sectionTitle, { color: theme.ink }]}>
            Planned vs. Actual by Category
          </Text>

          <View style={styles.catList}>
            {byCategory.map((row) => {
              const cat = getCategory(row.slug);
              const pct =
                row.plannedMinutes > 0
                  ? Math.min(100, Math.round((row.actualMinutes / row.plannedMinutes) * 100))
                  : 0;
              return (
                <View key={row.slug} style={styles.catRow}>
                  <View style={styles.catRowTop}>
                    <View style={styles.catNameWrap}>
                      <View style={[styles.catDot, { backgroundColor: cat.color }]} />
                      <Text style={[styles.catName, { color: theme.ink }]}>
                        {row.name}
                      </Text>
                    </View>
                    <Text
                      style={[
                        styles.catHours,
                        { color: theme.inkSecondary },
                        TABULAR_NUMS,
                      ]}
                    >
                      {row.actualHours.toFixed(1)}h / {row.plannedHours}h
                    </Text>
                  </View>

                  <View
                    style={[
                      styles.catBarTrack,
                      { backgroundColor: theme.surfaceMuted },
                    ]}
                  >
                    <View
                      style={[
                        styles.catBarFill,
                        {
                          backgroundColor: cat.color,
                          width: `${Math.max(pct, row.actualMinutes > 0 ? 4 : 0)}%`,
                        },
                      ]}
                    />
                  </View>
                </View>
              );
            })}
          </View>
        </View>

        {/* 14-Day Focus Activity Bar Strip */}
        <View
          style={[
            styles.sectionCard,
            { backgroundColor: theme.surface, borderColor: theme.border },
            cardShadow(theme),
          ]}
        >
          <View style={styles.sectionHeader}>
            <Text style={[styles.sectionTitle, { color: theme.ink }]}>
              14-Day Focus Activity
            </Text>
            <Text style={[styles.sectionMeta, { color: theme.inkSecondary }, TABULAR_NUMS]}>
              {formatDuration(total14dMins)} total
            </Text>
          </View>

          <View style={styles.chartRow}>
            {dailyFocus14d.map((day) => {
              const ratio = (Number(day.minutes) || 0) / maxDailyMins;
              const barHeight = Math.max(4, Math.round(ratio * 72));
              return (
                <View key={day.date} style={styles.chartCol}>
                  <View style={styles.chartBarWrap}>
                    <View
                      style={[
                        styles.chartBar,
                        {
                          height: barHeight,
                          backgroundColor:
                            day.minutes > 0
                              ? day.isToday
                                ? theme.accent
                                : theme.primary
                              : theme.surfaceMuted,
                        },
                      ]}
                    />
                  </View>
                  <Text
                    style={[
                      styles.chartDayLabel,
                      {
                        color: day.isToday ? theme.accent : theme.inkMuted,
                        fontWeight: day.isToday ? '700' : '500',
                      },
                    ]}
                  >
                    {day.dayShort ? day.dayShort[0] : ''}
                  </Text>
                </View>
              );
            })}
          </View>
        </View>

        {/* Recent Focus Sessions */}
        <View
          style={[
            styles.sectionCard,
            { backgroundColor: theme.surface, borderColor: theme.border },
            cardShadow(theme),
          ]}
        >
          <Text style={[styles.sectionTitle, { color: theme.ink }]}>
            Recent Focus Sessions
          </Text>

          {!sessions || sessions.length === 0 ? (
            <Text style={[styles.emptyText, { color: theme.inkSecondary }]}>
              No logged focus sessions yet. Complete a timer in Focus or log one by voice.
            </Text>
          ) : (
            <View style={styles.listDividerWrap}>
              {sessions.slice(0, 10).map((s, idx) => {
                const cat = getCategory(s.categorySlug);
                return (
                  <View
                    key={s.id}
                    style={[
                      styles.sessionRow,
                      idx > 0 && {
                        borderTopWidth: StyleSheet.hairlineWidth,
                        borderTopColor: theme.border,
                      },
                    ]}
                  >
                    <View style={[styles.catDot, { backgroundColor: cat.color }]} />
                    <View style={{ flex: 1 }}>
                      <View style={styles.sessionTop}>
                        <Text style={[styles.sessionCat, { color: theme.ink }]}>
                          {cat.name}
                        </Text>
                        <Text
                          style={[
                            styles.sessionMeta,
                            { color: theme.inkSecondary },
                            TABULAR_NUMS,
                          ]}
                        >
                          {formatDuration(s.durationMinutes)} · {s.focusRating || 4}/5
                        </Text>
                      </View>
                      {s.notes ? (
                        <Text
                          style={[styles.sessionNotes, { color: theme.inkSecondary }]}
                          numberOfLines={1}
                        >
                          {s.notes}
                        </Text>
                      ) : null}
                      <Text style={[styles.sessionTime, { color: theme.inkMuted }]}>
                        {formatRelativeTime(s.endedAt || s.startedAt)}
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => handleDeleteSession(s.id)}
                      accessibilityRole="button"
                      accessibilityLabel="Delete focus session"
                      style={styles.deleteIconBtn}
                    >
                      <Ionicons
                        name="trash-outline"
                        size={17}
                        color={theme.inkMuted}
                      />
                    </Pressable>
                  </View>
                );
              })}
            </View>
          )}
        </View>

        {/* Recent Voice & Gemma Runs */}
        <View
          style={[
            styles.sectionCard,
            { backgroundColor: theme.surface, borderColor: theme.border },
            cardShadow(theme),
          ]}
        >
          <Text style={[styles.sectionTitle, { color: theme.ink }]}>
            Recent Voice & Gemma Runs
          </Text>

          {!aiRuns || aiRuns.length === 0 ? (
            <Text style={[styles.emptyText, { color: theme.inkSecondary }]}>
              Your spoken commands and Gemma routing history will appear here.
            </Text>
          ) : (
            <View style={styles.listDividerWrap}>
              {aiRuns.slice(0, 8).map((run, idx) => (
                <View
                  key={run.id}
                  style={[
                    styles.runRow,
                    idx > 0 && {
                      borderTopWidth: StyleSheet.hairlineWidth,
                      borderTopColor: theme.border,
                    },
                  ]}
                >
                  <View style={styles.runTop}>
                    <Text
                      style={[styles.runInput, { color: theme.ink }]}
                      numberOfLines={1}
                    >
                      “{run.input}”
                    </Text>
                    <View
                      style={[
                        styles.runBadge,
                        {
                          backgroundColor: run.usedLlm
                            ? theme.accentSoft
                            : theme.surfaceAlt,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.runBadgeText,
                          {
                            color: run.usedLlm
                              ? theme.accent
                              : theme.inkSecondary,
                          },
                          TABULAR_NUMS,
                        ]}
                      >
                        {run.usedLlm ? 'Gemma' : 'Local'} · {Math.round(run.latencyMs || 0)}ms
                      </Text>
                    </View>
                  </View>
                  <Text
                    style={[styles.runMeta, { color: theme.inkSecondary }]}
                    numberOfLines={1}
                  >
                    {run.intent} · {formatRelativeTime(run.createdAt)}
                  </Text>
                </View>
              ))}
            </View>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: 10,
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
  settingsBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    paddingHorizontal: 18,
    paddingTop: 4,
    paddingBottom: 32,
    gap: 14,
  },
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  kpiCard: {
    width: '48.2%',
    flexGrow: 1,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    padding: 14,
    gap: 4,
  },
  kpiLabel: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  kpiValue: {
    fontSize: 26,
    fontWeight: '700',
    letterSpacing: -0.6,
  },
  kpiFoot: {
    fontSize: 12,
  },
  sectionCard: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sectionTitle: {
    fontSize: 15.5,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  sectionMeta: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  kitchenTag: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  splitTrack: {
    height: 10,
    borderRadius: 5,
    flexDirection: 'row',
    overflow: 'hidden',
  },
  splitSegment: {
    height: '100%',
  },
  splitLegendRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  legendText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  catList: {
    gap: 11,
  },
  catRow: {
    gap: 5,
  },
  catRowTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  catNameWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flex: 1,
  },
  catDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  catName: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  catHours: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  catBarTrack: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
  },
  catBarFill: {
    height: '100%',
    borderRadius: 3,
  },
  chartRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    height: 96,
    paddingTop: 6,
    gap: 4,
  },
  chartCol: {
    flex: 1,
    alignItems: 'center',
    gap: 6,
  },
  chartBarWrap: {
    height: 74,
    justifyContent: 'flex-end',
    width: '100%',
    alignItems: 'center',
  },
  chartBar: {
    width: '72%',
    maxWidth: 16,
    borderRadius: 4,
  },
  chartDayLabel: {
    fontSize: 11,
  },
  emptyText: {
    fontSize: 13.5,
    lineHeight: 19,
  },
  listDividerWrap: {
    gap: 2,
  },
  sessionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    gap: 10,
  },
  sessionTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sessionCat: {
    fontSize: 14,
    fontWeight: '600',
  },
  sessionMeta: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  sessionNotes: {
    fontSize: 12.5,
    marginTop: 2,
  },
  sessionTime: {
    fontSize: 11.5,
    marginTop: 2,
  },
  deleteIconBtn: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  runRow: {
    paddingVertical: 9,
    gap: 4,
  },
  runTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  runInput: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: '600',
  },
  runBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  runBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  runMeta: {
    fontSize: 12,
  },
});
