import React, { useState, useRef, useCallback, useEffect } from 'react';
import {
  View,
  Text,
  Pressable,
  Platform,
  KeyboardAvoidingView,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import {
  SafeAreaProvider,
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import { AppProvider, useApp } from './src/context/AppContext';
import VoiceScreen from './src/screens/VoiceScreen';
import TimetableScreen from './src/screens/TimetableScreen';
import FocusScreen from './src/screens/FocusScreen';
import TasksScreen from './src/screens/TasksScreen';
import InsightsScreen from './src/screens/InsightsScreen';
import SettingsSheet from './src/components/SettingsSheet';
import QrSyncSheet from './src/components/QrSyncSheet';
import OnboardingSheet from './src/components/OnboardingSheet';
import {
  RADIUS,
  getTheme,
  hapticSelection,
  cardShadow,
} from './src/theme/tokens';

const TABS = [
  {
    key: 'voice',
    label: 'Voice',
    icon: 'mic-outline',
    activeIcon: 'mic',
  },
  {
    key: 'timetable',
    label: 'Timetable',
    icon: 'calendar-outline',
    activeIcon: 'calendar',
  },
  {
    key: 'focus',
    label: 'Focus',
    icon: 'timer-outline',
    activeIcon: 'timer',
  },
  {
    key: 'tasks',
    label: 'Tasks',
    icon: 'checkbox-outline',
    activeIcon: 'checkbox',
  },
  {
    key: 'insights',
    label: 'Insights',
    icon: 'bar-chart-outline',
    activeIcon: 'bar-chart',
  },
];

function CadenceShell() {
  const {
    ready,
    blocks,
    tasks,
    categories,
    settings,
    activeTab,
    timer,
    setActiveTab,
    updateSettings,
    toggleFlexDay,
    ensureCategory,
    testApiKey,
    enableNotificationsAndSync,
    sendTestNotification,
    applySyncedWorkspace,
    resetDefaultTimetable,
  } = useApp();

  const insets = useSafeAreaInsets();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [initialSyncToken, setInitialSyncToken] = useState('');
  const [toastMessage, setToastMessage] = useState('');
  const [prefillPrompt, setPrefillPrompt] = useState('');
  const [pendingImportResult, setPendingImportResult] = useState(null);
  const toastTimerRef = useRef(null);

  const theme = getTheme(settings?.theme);
  const isDark = theme.mode === 'dark';

  const showToast = useCallback((msg) => {
    if (!msg) return;
    setToastMessage(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToastMessage('');
    }, 2600);
  }, []);

  useEffect(() => {
    if (ready && settings && settings.hasCompletedOnboarding === false) {
      setGuideOpen(true);
    }
  }, [ready, settings?.hasCompletedOnboarding]);

  useEffect(() => {
    if (!ready || Platform.OS !== 'web' || typeof window === 'undefined') return;
    try {
      const params = new URLSearchParams(window.location.search);
      const syncToken = params.get('sync') || params.get('d');
      if (syncToken) {
        setInitialSyncToken(syncToken);
        setSyncOpen(true);
        const cleanUrl = `${window.location.pathname}${window.location.hash || ''}`;
        window.history.replaceState({}, '', cleanUrl);
      }
    } catch {
      // Ignore invalid URL query
    }
  }, [ready]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const handleTabPress = (tabKey) => {
    if (tabKey === activeTab) return;
    hapticSelection();
    setActiveTab(tabKey);
  };

  const handleVoiceRebalance = useCallback(
    (promptText) => {
      setPrefillPrompt(promptText || '');
      setActiveTab('voice');
    },
    [setActiveTab]
  );

  const consumePrefill = useCallback(() => {
    setPrefillPrompt('');
  }, []);

  const handleImportResult = useCallback(
    (result) => {
      if (!result) return;
      setPendingImportResult(result);
      setActiveTab('voice');
    },
    [setActiveTab]
  );

  const consumePendingImport = useCallback(() => {
    setPendingImportResult(null);
  }, []);

  const [webViewportHeight, setWebViewportHeight] = useState(() =>
    Platform.OS === 'web' && typeof window !== 'undefined' && window.visualViewport
      ? Math.round(window.visualViewport.height)
      : null
  );

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return undefined;
    const meta = document.querySelector('meta[name="viewport"]');
    if (meta) {
      const cur = meta.getAttribute('content') || '';
      if (!cur.includes('interactive-widget=resizes-content')) {
        meta.setAttribute(
          'content',
          cur ? `${cur}, interactive-widget=resizes-content` : 'width=device-width, initial-scale=1, interactive-widget=resizes-content'
        );
      }
    }
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!vv) return undefined;
    const onResize = () => {
      setWebViewportHeight(Math.round(vv.height));
    };
    vv.addEventListener('resize', onResize);
    return () => vv.removeEventListener('resize', onResize);
  }, []);

  if (!ready) {
    return (
      <View style={[styles.loadingRoot, { backgroundColor: theme.bg }]}>
        <StatusBar style={isDark ? 'light' : 'dark'} />
        <ActivityIndicator size="small" color={theme.accent} />
      </View>
    );
  }

  const bottomPadding = Math.max(insets.bottom, Platform.OS === 'ios' ? 8 : 6);

  return (
    <View
      style={[
        styles.outerFrame,
        { backgroundColor: Platform.OS === 'web' ? theme.outerBg : theme.bg },
        webViewportHeight ? { height: webViewportHeight, maxHeight: webViewportHeight } : null,
      ]}
    >
      <StatusBar style={isDark ? 'light' : 'dark'} />

      <SafeAreaView
        edges={['top']}
        style={[
          styles.appContainer,
          {
            backgroundColor: theme.bg,
            borderColor: Platform.OS === 'web' ? theme.border : 'transparent',
          },
        ]}
      >
        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
        {/* Active Screen (instant peer switch — zero tab slide) */}
        <View style={styles.screenHost}>
          {activeTab === 'voice' ? (
            <VoiceScreen
              theme={theme}
              onOpenSettings={() => setSettingsOpen(true)}
              onOpenGuide={() => setGuideOpen(true)}
              onToast={showToast}
              prefillPrompt={prefillPrompt}
              onConsumePrefill={consumePrefill}
              pendingImportResult={pendingImportResult}
              onConsumePendingImport={consumePendingImport}
            />
          ) : activeTab === 'timetable' ? (
            <TimetableScreen
              theme={theme}
              onToast={showToast}
              onVoiceRebalance={handleVoiceRebalance}
              onImportResult={handleImportResult}
              onOpenSync={() => {
                setInitialSyncToken('');
                setSyncOpen(true);
              }}
              onOpenGuide={() => setGuideOpen(true)}
            />
          ) : activeTab === 'focus' ? (
            <FocusScreen theme={theme} onToast={showToast} />
          ) : activeTab === 'tasks' ? (
            <TasksScreen theme={theme} onToast={showToast} />
          ) : (
            <InsightsScreen
              theme={theme}
              onOpenSettings={() => setSettingsOpen(true)}
              onToast={showToast}
            />
          )}
        </View>
        </KeyboardAvoidingView>

        {/* Global Transient Toast Banner */}
        {toastMessage ? (
          <View pointerEvents="none" style={styles.toastAnchor}>
            <View
              style={[
                styles.toastPill,
                {
                  backgroundColor: theme.primary,
                },
                cardShadow(theme),
              ]}
            >
              <Ionicons
                name="checkmark-circle"
                size={16}
                color={theme.accent}
              />
              <Text
                style={[styles.toastText, { color: theme.primaryInk }]}
                numberOfLines={2}
              >
                {toastMessage}
              </Text>
            </View>
          </View>
        ) : null}

        {/* 5-Tab Peer Bottom Bar */}
        <View
          style={[
            styles.tabBar,
            {
              backgroundColor: theme.tabBarBg,
              borderTopColor: theme.border,
              paddingBottom: bottomPadding,
            },
          ]}
        >
          {TABS.map((tab) => {
            const active = activeTab === tab.key;
            const showFocusDot = tab.key === 'focus' && Boolean(timer?.running);
            return (
              <Pressable
                key={tab.key}
                onPress={() => handleTabPress(tab.key)}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                accessibilityLabel={tab.label}
                style={({ pressed }) => [
                  styles.tabItem,
                  { opacity: pressed ? 0.72 : 1 },
                ]}
              >
                <View style={styles.tabIconWrap}>
                  <Ionicons
                    name={active ? tab.activeIcon : tab.icon}
                    size={22}
                    color={active ? theme.ink : theme.inkMuted}
                  />
                  {showFocusDot ? (
                    <View
                      style={[
                        styles.liveTimerDot,
                        {
                          backgroundColor: theme.accent,
                          borderColor: theme.tabBarBg,
                        },
                      ]}
                    />
                  ) : null}
                </View>
                <Text
                  style={[
                    styles.tabLabel,
                    {
                      color: active ? theme.ink : theme.inkMuted,
                      fontWeight: active ? '700' : '500',
                    },
                  ]}
                >
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Global Settings Modal Sheet */}
        <SettingsSheet
          visible={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          settings={settings}
          categories={categories}
          onUpdateSettings={updateSettings}
          onToggleFlexDay={toggleFlexDay}
          onCreateCategory={ensureCategory}
          onTestApiKey={testApiKey}
          onEnableNotifications={enableNotificationsAndSync}
          onSendTestNotification={sendTestNotification}
          onOpenSync={() => {
            setSettingsOpen(false);
            setInitialSyncToken('');
            setSyncOpen(true);
          }}
          onOpenGuide={() => {
            setSettingsOpen(false);
            setGuideOpen(true);
          }}
          onResetTimetable={resetDefaultTimetable}
          onToast={showToast}
          theme={theme}
        />

        {/* First-Run Onboarding & Preferred Format Guide */}
        <OnboardingSheet
          visible={guideOpen}
          onClose={() => {
            setGuideOpen(false);
            if (!settings?.hasCompletedOnboarding) {
              updateSettings({ hasCompletedOnboarding: true });
            }
          }}
          onImportNow={() => {
            setActiveTab('timetable');
          }}
          onOpenSettings={() => setSettingsOpen(true)}
          onToast={showToast}
          theme={theme}
        />

        {/* Cross-Device QR Sync Modal */}
        <QrSyncSheet
          visible={syncOpen}
          initialToken={initialSyncToken}
          onClose={() => {
            setSyncOpen(false);
            setInitialSyncToken('');
          }}
          blocks={blocks}
          tasks={tasks}
          categories={categories}
          settings={settings}
          onApplySync={applySyncedWorkspace}
          onToast={showToast}
          theme={theme}
        />
      </SafeAreaView>
    </View>
  );
}

export default function App() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <AppProvider>
          <CadenceShell />
        </AppProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  loadingRoot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  outerFrame: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  appContainer: {
    flex: 1,
    width: '100%',
    maxWidth: Platform.OS === 'web' ? 480 : undefined,
    borderLeftWidth: Platform.OS === 'web' ? StyleSheet.hairlineWidth : 0,
    borderRightWidth: Platform.OS === 'web' ? StyleSheet.hairlineWidth : 0,
    overflow: 'hidden',
  },
  screenHost: {
    flex: 1,
  },
  toastAnchor: {
    position: 'absolute',
    left: 18,
    right: 18,
    bottom: 84,
    alignItems: 'center',
  },
  toastPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: RADIUS.pill,
    maxWidth: '100%',
  },
  toastText: {
    fontSize: 13.5,
    fontWeight: '600',
    flexShrink: 1,
  },
  tabBar: {
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 6,
  },
  tabItem: {
    flex: 1,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  tabIconWrap: {
    position: 'relative',
    width: 28,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  liveTimerDot: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: 9,
    height: 9,
    borderRadius: 4.5,
    borderWidth: 1.5,
  },
  tabLabel: {
    fontSize: 11,
    letterSpacing: -0.1,
  },
});
