import { Platform } from 'react-native';
import * as Haptics from 'expo-haptics';
import { Easing } from 'react-native-reanimated';
import { createCategoryRecord, DEFAULT_CATEGORIES } from '../data/seed';

export const PALETTES = {
  light: {
    mode: 'light',
    bg: '#F8F7F4',
    outerBg: '#EEECE6',
    surface: '#FFFFFF',
    surfaceAlt: '#F2F0EB',
    surfaceMuted: '#EAE7DF',
    ink: '#16161A',
    inkSecondary: '#5A5A64',
    inkMuted: '#72717B',
    border: '#E7E5DF',
    borderStrong: '#D2CEC4',
    primary: '#18181B',
    primaryInk: '#FFFFFF',
    accent: '#0D9488',
    accentInk: '#FFFFFF',
    accentSoft: '#E6F5F3',
    amber: '#D97706',
    amberSoft: '#FEF3C7',
    kitchen: '#EA580C',
    kitchenSoft: '#FFF1EB',
    danger: '#DC2626',
    dangerSoft: '#FEE2E2',
    success: '#0D9488',
    successSoft: '#E6F5F3',
    orbCore: '#18181B',
    orbCoreInk: '#FFFFFF',
    orbHalo: '#0D9488',
    orbListening: '#0D9488',
    orbThinking: '#D97706',
    tabBarBg: '#FFFFFF',
    overlay: 'rgba(22, 22, 26, 0.42)',
    shadowColor: '#16161A',
  },
  dark: {
    mode: 'dark',
    bg: '#0E1015',
    outerBg: '#08090C',
    surface: '#161922',
    surfaceAlt: '#1D212D',
    surfaceMuted: '#242938',
    ink: '#F4F4F6',
    inkSecondary: '#A8ADB9',
    inkMuted: '#8B91A1',
    border: '#252A38',
    borderStrong: '#343C50',
    primary: '#F4F4F6',
    primaryInk: '#0E1015',
    accent: '#14B8A6',
    accentInk: '#071B19',
    accentSoft: '#102C2A',
    amber: '#F59E0B',
    amberSoft: '#2E2311',
    kitchen: '#FB923C',
    kitchenSoft: '#2E1B11',
    danger: '#F87171',
    dangerSoft: '#2F161A',
    success: '#14B8A6',
    successSoft: '#102C2A',
    orbCore: '#F4F4F6',
    orbCoreInk: '#0E1015',
    orbHalo: '#14B8A6',
    orbListening: '#14B8A6',
    orbThinking: '#F59E0B',
    tabBarBg: '#13161E',
    overlay: 'rgba(0, 0, 0, 0.64)',
    shadowColor: '#000000',
  },
};

export function getTheme(themeMode) {
  return themeMode === 'dark' ? PALETTES.dark : PALETTES.light;
}

export const CATEGORIES = [
  {
    slug: 'study',
    name: 'Study',
    shortName: 'Study',
    color: '#3B82F6',
    tintLight: '#EFF6FF',
    tintDark: '#172554',
    icon: 'book-outline',
  },
  {
    slug: 'dfn-dev',
    name: 'DFN - Dev Mode',
    shortName: 'DFN Dev',
    color: '#D97706',
    tintLight: '#FFFBEB',
    tintDark: '#2E200B',
    icon: 'code-slash-outline',
  },
  {
    slug: 'dfn-founder',
    name: 'DFN - Founder Mode',
    shortName: 'DFN Founder',
    color: '#7C3AED',
    tintLight: '#F5F3FF',
    tintDark: '#251749',
    icon: 'compass-outline',
  },
  {
    slug: 'fyp',
    name: 'FYP',
    shortName: 'FYP',
    color: '#0D9488',
    tintLight: '#F0FDFA',
    tintDark: '#0F2E2B',
    icon: 'flask-outline',
  },
  {
    slug: 'career',
    name: 'Career',
    shortName: 'Career',
    color: '#2563EB',
    tintLight: '#EFF6FF',
    tintDark: '#162447',
    icon: 'briefcase-outline',
  },
  {
    slug: 'competitions',
    name: 'Competitions',
    shortName: 'Compete',
    color: '#16A34A',
    tintLight: '#F0FDF4',
    tintDark: '#102C1A',
    icon: 'trophy-outline',
  },
  {
    slug: 'asc',
    name: 'ASC',
    shortName: 'ASC',
    color: '#E11D48',
    tintLight: '#FFF1F2',
    tintDark: '#36131D',
    icon: 'people-outline',
  },
  {
    slug: 'reading',
    name: 'Reading',
    shortName: 'Reading',
    color: '#DB2777',
    tintLight: '#FDF2F8',
    tintDark: '#341427',
    icon: 'reader-outline',
  },
  {
    slug: 'buffer',
    name: 'Buffer',
    shortName: 'Buffer',
    color: '#64748B',
    tintLight: '#F8FAFC',
    tintDark: '#1E2530',
    icon: 'layers-outline',
  },
  {
    slug: 'kitchen',
    name: 'Kitchen Duty',
    shortName: 'Kitchen',
    color: '#EA580C',
    tintLight: '#FFF7ED',
    tintDark: '#311B0F',
    icon: 'restaurant-outline',
  },
  {
    slug: 'meals',
    name: 'Meals',
    shortName: 'Meals',
    color: '#78716C',
    tintLight: '#F5F5F4',
    tintDark: '#262321',
    icon: 'cafe-outline',
  },
  {
    slug: 'personal',
    name: 'Personal & Rest',
    shortName: 'Rest',
    color: '#6B7280',
    tintLight: '#F3F4F6',
    tintDark: '#20242C',
    icon: 'moon-outline',
  },
];

export const CATEGORY_MAP = CATEGORIES.reduce((acc, cat) => {
  acc[cat.slug] = cat;
  return acc;
}, {});

export function getCategory(slug, customCategories) {
  if (Array.isArray(customCategories) && customCategories.length > 0) {
    const dynamic = customCategories.find((c) => c.slug === slug);
    if (dynamic) {
      const base = CATEGORY_MAP[slug];
      return {
        shortName: dynamic.shortName || dynamic.name,
        icon: base?.icon || 'pricetag-outline',
        tintLight: base?.tintLight || `${dynamic.color}16`,
        tintDark: base?.tintDark || `${dynamic.color}2B`,
        ...dynamic,
      };
    }
  }
  if (CATEGORY_MAP[slug]) {
    if (slug === 'personal') {
      return { ...CATEGORY_MAP.personal, name: 'Open', shortName: 'Open' };
    }
    return CATEGORY_MAP[slug];
  }
  if (!slug || slug === 'personal') {
    return { ...CATEGORY_MAP.personal, name: 'Open', shortName: 'Open' };
  }
  const generated = createCategoryRecord(slug, customCategories || DEFAULT_CATEGORIES);
  return {
    ...generated,
    icon: 'pricetag-outline',
    tintLight: `${generated.color}16`,
    tintDark: `${generated.color}2B`,
  };
}

export function getCategoryTint(slug, isDark, customCategories) {
  const cat = getCategory(slug, customCategories);
  return isDark ? cat.tintDark : cat.tintLight;
}

export const TASK_FILTER_CATEGORIES = [];

export const PRIORITIES = [
  { key: 'urgent', label: 'Urgent', color: '#DC2626' },
  { key: 'high', label: 'High', color: '#EA580C' },
  { key: 'medium', label: 'Medium', color: '#D97706' },
  { key: 'low', label: 'Low', color: '#64748B' },
];

export function getPriorityMeta(key) {
  return PRIORITIES.find((p) => p.key === key) || PRIORITIES[2];
}

export const DAYS_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const DAYS_FULL = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

export const GEMMA_MODELS = [
  {
    id: 'openrouter/free',
    name: 'OpenRouter Free Auto',
    badge: 'Auto · Default',
    description: 'Automatically routes to the best live free text model.',
  },
  {
    id: 'google/gemma-4-26b-a4b-it:free',
    name: 'Gemma 4 26B A4B (Free)',
    badge: 'Fast MoE',
    description: 'Fast open-weights Gemma 4 MoE on OpenRouter free tier.',
  },
  {
    id: 'google/gemma-4-31b-it:free',
    name: 'Gemma 4 31B (Free)',
    badge: 'Deep Reasoning',
    description: 'Dense 31B Gemma 4 — deeper reasoning & multi-day rebalancing.',
  },
  {
    id: 'nvidia/nemotron-3.5-lightning:free',
    name: 'Nemotron 3.5 Lightning (Free)',
    badge: 'Ultra Fast',
    description: 'Ultra-fast NVIDIA model for snappy voice & JSON parsing.',
  },
  {
    id: 'z-ai/glm-5.3:free',
    name: 'GLM 5.3 (Free)',
    badge: 'Structured',
    description: 'Strong multilingual & structured timetable planning.',
  },
  {
    id: 'meta/muse-ember-1.1:free',
    name: 'Meta Muse Ember 1.1 (Free)',
    badge: 'Compact',
    description: 'Fast Meta free-tier instruction model.',
  },
];

// Motion constants per animate-expo rules
export const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
export const EASE_IN_OUT = Easing.bezier(0.77, 0, 0.175, 1);
export const EASE_SHEET = Easing.bezier(0.32, 0.72, 0, 1);

export const SPRING_SETTLE = { duration: 400, dampingRatio: 1 };
export const SPRING_SHEET = { duration: 300, dampingRatio: 0.8 };

export const TABULAR_NUMS = { fontVariant: ['tabular-nums'] };

export const RADIUS = {
  xs: 6,
  sm: 10,
  md: 14,
  lg: 18,
  xl: 24,
  pill: 999,
};

export const SPACING = {
  xs: 6,
  sm: 10,
  md: 14,
  lg: 20,
  xl: 28,
};

// Guarded Haptics (silent no-op on Web)
export function hapticSelection() {
  if (Platform.OS === 'web') return;
  try {
    Haptics.selectionAsync();
  } catch {
    // ignore unsupported device
  }
}

export function hapticLight() {
  if (Platform.OS === 'web') return;
  try {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  } catch {
    // ignore
  }
}

export function hapticMedium() {
  if (Platform.OS === 'web') return;
  try {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  } catch {
    // ignore
  }
}

export function hapticSuccess() {
  if (Platform.OS === 'web') return;
  try {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  } catch {
    // ignore
  }
}

export function hapticError() {
  if (Platform.OS === 'web') return;
  try {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
  } catch {
    // ignore
  }
}

// Formatting utilities
export function getTodayDayIndex() {
  const jsDay = new Date().getDay(); // 0=Sun..6=Sat
  return jsDay === 0 ? 6 : jsDay - 1; // 0=Mon..6=Sun
}

export function formatTime12h(hhmm) {
  if (!hhmm || typeof hhmm !== 'string') return '';
  const parts = hhmm.split(':');
  const h = parseInt(parts[0], 10);
  const m = parseInt(parts[1] || '0', 10);
  if (Number.isNaN(h)) return hhmm;
  const hNorm = ((h % 24) + 24) % 24;
  const suffix = hNorm >= 12 ? 'pm' : 'am';
  const h12 = hNorm % 12 === 0 ? 12 : hNorm % 12;
  return m === 0 ? `${h12} ${suffix}` : `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

export function formatTimeRange(startTime, endTime) {
  if (!startTime && !endTime) return '';
  return `${formatTime12h(startTime)} – ${formatTime12h(endTime)}`;
}

export function formatDuration(minutes) {
  const mins = Math.max(0, Math.round(Number(minutes) || 0));
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem === 0 ? `${h}h` : `${h}h ${rem}m`;
}

export function formatClockMMSS(totalSeconds) {
  const secs = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hrs = Math.floor(secs / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  const rem = secs % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function formatRelativeTime(isoString) {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  const diffMin = Math.round((Date.now() - d.getTime()) / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.round(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function cardShadow(theme) {
  if (Platform.OS === 'web') {
    return {
      boxShadow:
        theme.mode === 'dark'
          ? '0 2px 10px rgba(0, 0, 0, 0.28)'
          : '0 2px 10px rgba(22, 22, 26, 0.04)',
    };
  }
  return {
    shadowColor: theme.shadowColor,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: theme.mode === 'dark' ? 0.24 : 0.05,
    shadowRadius: 8,
    elevation: 2,
  };
}
