/**
 * Canonical timetable, category, model, preset, starter task, and analytics
 * helpers for Cadence Mobile. Pure ES6 JavaScript (zero React Native imports).
 */

export const DAYS = [
  { index: 0, short: 'Mon', full: 'Monday', isFlexible: false },
  { index: 1, short: 'Tue', full: 'Tuesday', isFlexible: false },
  { index: 2, short: 'Wed', full: 'Wednesday', isFlexible: false },
  { index: 3, short: 'Thu', full: 'Thursday', isFlexible: false },
  { index: 4, short: 'Fri', full: 'Friday', isFlexible: false },
  { index: 5, short: 'Sat', full: 'Saturday', isFlexible: false },
  { index: 6, short: 'Sun', full: 'Sunday', isFlexible: false },
];

export const SLOTS = [
  { slotIndex: 0, startTime: '09:00', endTime: '12:00', display: '9 am – 12', durationMinutes: 180 },
  { slotIndex: 1, startTime: '12:00', endTime: '13:00', display: '12 – 1 pm', durationMinutes: 60 },
  { slotIndex: 2, startTime: '13:00', endTime: '14:00', display: '1 – 2 pm', durationMinutes: 60 },
  { slotIndex: 3, startTime: '14:00', endTime: '16:00', display: '2 – 4 pm', durationMinutes: 120 },
  { slotIndex: 4, startTime: '16:00', endTime: '17:00', display: '4 – 5 pm', durationMinutes: 60 },
  { slotIndex: 5, startTime: '17:00', endTime: '18:00', display: '5 – 6 pm', durationMinutes: 60 },
  { slotIndex: 6, startTime: '18:00', endTime: '19:00', display: '6 – 7 pm', durationMinutes: 60 },
  { slotIndex: 7, startTime: '19:00', endTime: '20:00', display: '7 – 8 pm', durationMinutes: 60 },
  { slotIndex: 8, startTime: '20:00', endTime: '21:00', display: '8 – 9 pm', durationMinutes: 60 },
  { slotIndex: 9, startTime: '21:00', endTime: '22:00', display: '9 – 10 pm', durationMinutes: 60 },
  { slotIndex: 10, startTime: '22:00', endTime: '23:00', display: '10 – 11 pm', durationMinutes: 60 },
  { slotIndex: 11, startTime: '23:00', endTime: '24:00', display: '11 pm – 12', durationMinutes: 60 },
];

export const SLOT_BY_INDEX = Object.fromEntries(SLOTS.map((s) => [s.slotIndex, s]));

export const CATEGORY_COLOR_PALETTE = [
  '#0D9488', // Teal
  '#3B82F6', // Cobalt
  '#D97706', // Amber
  '#7C3AED', // Violet
  '#16A34A', // Emerald
  '#E11D48', // Rose
  '#2563EB', // Royal Blue
  '#DB2777', // Magenta
  '#EA580C', // Terracotta
  '#0891B2', // Cyan
  '#4F46E5', // Indigo
  '#65A30D', // Olive
];

export const DEFAULT_CATEGORIES = [
  { slug: 'personal', name: 'Open', shortName: 'Open', color: '#6B7280', sortOrder: 0, isDefault: true },
];

export const CATEGORIES = DEFAULT_CATEGORIES;
export const CATEGORY_BY_SLUG = Object.fromEntries(DEFAULT_CATEGORIES.map((c) => [c.slug, c]));
export const VALID_CATEGORY_SLUGS = new Set(DEFAULT_CATEGORIES.map((c) => c.slug));

export function slugifyCategory(input) {
  const cleaned = String(input || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'personal';
}

export function formatCategoryDisplayName(slugOrName) {
  const raw = String(slugOrName || '').trim();
  if (!raw) return 'Open';
  if (raw === 'personal' || raw.toLowerCase() === 'open') return 'Open';
  if (raw.includes('-') && raw === raw.toLowerCase()) {
    return raw
      .split('-')
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  }
  return raw;
}

export function createCategoryRecord(nameOrSlug, existingCategories = [], preferredColor = null) {
  const raw = String(nameOrSlug || '').trim();
  if (!raw || raw.toLowerCase() === 'open' || raw.toLowerCase() === 'personal') {
    return DEFAULT_CATEGORIES[0];
  }
  const slug = slugifyCategory(raw);
  const existing = (existingCategories || []).find(
    (c) => c.slug === slug || c.name.toLowerCase() === raw.toLowerCase()
  );
  if (existing) return existing;

  const usedColors = new Set((existingCategories || []).map((c) => c.color));
  const nextColor =
    preferredColor ||
    CATEGORY_COLOR_PALETTE.find((hex) => !usedColors.has(hex)) ||
    CATEGORY_COLOR_PALETTE[(existingCategories || []).length % CATEGORY_COLOR_PALETTE.length];

  const displayName = formatCategoryDisplayName(raw);
  const shortName =
    displayName.length > 12 ? `${displayName.slice(0, 11)}…` : displayName;

  return {
    slug,
    name: displayName,
    shortName,
    color: nextColor,
    sortOrder: (existingCategories || []).length,
  };
}

export const GEMMA_MODELS = [
  {
    id: 'openrouter/free',
    name: 'OpenRouter Free Auto',
    shortName: 'Auto Free',
    description: 'Default — automatically routes to the best live free text model.',
    recommended: true,
  },
  {
    id: 'google/gemma-4-26b-a4b-it:free',
    name: 'Gemma 4 26B A4B (Free)',
    shortName: 'Gemma 4 26B',
    description: 'Fast open-weights Gemma 4 MoE on OpenRouter free tier.',
    recommended: false,
  },
  {
    id: 'google/gemma-3-27b-it:free',
    name: 'Gemma 3 27B (Free)',
    shortName: 'Gemma 3 27B',
    description: 'Reliable 27B instruction-tuned model on OpenRouter free tier.',
    recommended: false,
  },
  {
    id: 'meta-llama/llama-3.3-70b-instruct:free',
    name: 'Llama 3.3 70B (Free)',
    shortName: 'Llama 3.3 70B',
    description: 'Strong instruction following & structured JSON output.',
    recommended: false,
  },
  {
    id: 'qwen/qwen3-next-80b-a3b-instruct:free',
    name: 'Qwen 3 Next 80B (Free)',
    shortName: 'Qwen 3 80B',
    description: 'Fast MoE reasoning & schedule planning.',
    recommended: false,
  },
  {
    id: 'deepseek/deepseek-r1-0528:free',
    name: 'DeepSeek R1 0528 (Free)',
    shortName: 'DeepSeek R1',
    description: 'Deep reasoning model for complex multi-day rebalancing.',
    recommended: false,
  },
];

export const OPENROUTER_MODELS = GEMMA_MODELS;

export const TTS_VOICES = [
  { id: 'Kore', name: 'Kore', description: 'Warm, clear & balanced (Default)' },
  { id: 'Aoede', name: 'Aoede', description: 'Calm, expressive & conversational' },
  { id: 'Fenrir', name: 'Fenrir', description: 'Crisp, direct & focused' },
  { id: 'Puck', name: 'Puck', description: 'Upbeat & energetic' },
  { id: 'Charon', name: 'Charon', description: 'Deep, steady & grounded' },
];

export const DEFAULT_SETTINGS = {
  apiKey: '',
  model: 'openrouter/free',
  sttModel: 'fish-audio/transcribe-2-pro:free',
  ttsModel: 'device-speech',
  voiceName: 'Kore',
  useGemma: true,
  speakReplies: false,
  notificationsEnabled: true,
  notifyLeadMinutes: 5,
  notifyScope: 'all',
  notifyCategories: [],
  notifyMorningBrief: true,
  notifyEveningReview: true,
  theme: 'light',
  pomodoroWorkMin: 50,
  pomodoroBreakMin: 10,
  flexDays: [],
  kitchenDays: [],
  hasCompletedOnboarding: false,
};

// Generic 12-row x 7-day Balanced Focus Template grid (slotIndex 0..11 x dayOfWeek 0..6).
const BALANCED_TEMPLATE_GRID = [
  // Slot 0: 09:00-12:00 (180m)
  [
    ['Study', 'study'],
    ['Study', 'study'],
    ['Study', 'study'],
    ['Study', 'study'],
    ['Study', 'study'],
    ['Study', 'study'],
    ['Rest', 'personal'],
  ],
  // Slot 1: 12:00-13:00 (60m)
  [
    ['Deep Work', 'dfn-dev'],
    ['Deep Work', 'dfn-dev'],
    ['Deep Work', 'dfn-dev'],
    ['Deep Work', 'dfn-dev'],
    ['Deep Work', 'dfn-dev'],
    ['Deep Work', 'dfn-dev'],
    ['Lunch', 'meals'],
  ],
  // Slot 2: 13:00-14:00 (60m)
  [
    ['Lunch', 'meals'],
    ['Lunch', 'meals'],
    ['Lunch', 'meals'],
    ['Lunch', 'meals'],
    ['Lunch', 'meals'],
    ['Lunch', 'meals'],
    ['Rest', 'personal'],
  ],
  // Slot 3: 14:00-16:00 (120m)
  [
    ['Deep Work', 'dfn-dev'],
    ['Deep Work', 'dfn-dev'],
    ['Deep Work', 'dfn-dev'],
    ['Deep Work', 'dfn-dev'],
    ['Deep Work', 'dfn-dev'],
    ['Errands', 'personal'],
    ['Free', 'personal'],
  ],
  // Slot 4: 16:00-17:00 (60m)
  [
    ['Project', 'fyp'],
    ['Community', 'asc'],
    ['Project', 'fyp'],
    ['Community', 'asc'],
    ['Project', 'fyp'],
    ['Outing', 'personal'],
    ['Review', 'personal'],
  ],
  // Slot 5: 17:00-18:00 (60m)
  [
    ['Buffer', 'buffer'],
    ['Buffer', 'buffer'],
    ['Buffer', 'buffer'],
    ['Buffer', 'buffer'],
    ['Community', 'asc'],
    ['Outing', 'personal'],
    ['Planning', 'personal'],
  ],
  // Slot 6: 18:00-19:00 (60m)
  [
    ['Career', 'career'],
    ['Career', 'career'],
    ['Career', 'career'],
    ['Career', 'career'],
    ['Career', 'career'],
    ['Free', 'personal'],
    ['Career', 'career'],
  ],
  // Slot 7: 19:00-20:00 (60m)
  [
    ['Dinner', 'meals'],
    ['Dinner', 'meals'],
    ['Dinner', 'meals'],
    ['Dinner', 'meals'],
    ['Dinner', 'meals'],
    ['Dinner', 'meals'],
    ['Dinner', 'meals'],
  ],
  // Slot 8: 20:00-21:00 (60m)
  [
    ['Strategy', 'dfn-founder'],
    ['Strategy', 'dfn-founder'],
    ['Strategy', 'dfn-founder'],
    ['Strategy', 'dfn-founder'],
    ['Strategy', 'dfn-founder'],
    ['Strategy', 'dfn-founder'],
    ['Strategy', 'dfn-founder'],
  ],
  // Slot 9: 21:00-22:00 (60m)
  [
    ['Study', 'study'],
    ['Study', 'study'],
    ['Study', 'study'],
    ['Study', 'study'],
    ['Practice', 'competitions'],
    ['Practice', 'competitions'],
    ['Study', 'study'],
  ],
  // Slot 10: 22:00-23:00 (60m)
  [
    ['Practice', 'competitions'],
    ['Practice', 'competitions'],
    ['Practice', 'competitions'],
    ['Practice', 'competitions'],
    ['Practice', 'competitions'],
    ['Practice', 'competitions'],
    ['Free', 'personal'],
  ],
  // Slot 11: 23:00-24:00 (60m)
  [
    ['Reading', 'reading'],
    ['Reading', 'reading'],
    ['Reading', 'reading'],
    ['Reading', 'reading'],
    ['Reading', 'reading'],
    ['Practice', 'competitions'],
    ['Reading', 'reading'],
  ],
];

/**
 * Build 84 clean open timetable blocks (Mon=0..Sun=6, slotIndex=0..11).
 */
export function createDefaultBlocks(flexDays = []) {
  const flexSet = new Set(Array.isArray(flexDays) ? flexDays : []);
  const blocks = [];
  for (let dayOfWeek = 0; dayOfWeek < 7; dayOfWeek += 1) {
    const isFlexible = flexSet.has(dayOfWeek);
    for (let slotIndex = 0; slotIndex < 12; slotIndex += 1) {
      const slot = SLOT_BY_INDEX[slotIndex];
      blocks.push({
        id: `blk-${dayOfWeek}-${slotIndex}`,
        dayOfWeek,
        slotIndex,
        startTime: slot.startTime,
        endTime: slot.endTime,
        durationMinutes: slot.durationMinutes,
        label: 'Open',
        categorySlug: 'personal',
        notes: '',
        isFlexible,
        isKitchenOverride: false,
      });
    }
  }
  return blocks;
}

/**
 * Build the Balanced Focus Template timetable (84 generic study/deep-work/project/rest blocks).
 */
export function createBalancedTemplateBlocks() {
  const blocks = [];
  for (let dayOfWeek = 0; dayOfWeek < 7; dayOfWeek += 1) {
    const isFlexible = dayOfWeek >= 4;
    for (let slotIndex = 0; slotIndex < 12; slotIndex += 1) {
      const slot = SLOT_BY_INDEX[slotIndex];
      const [label, categorySlug] = BALANCED_TEMPLATE_GRID[slotIndex][dayOfWeek];
      blocks.push({
        id: `blk-${dayOfWeek}-${slotIndex}`,
        dayOfWeek,
        slotIndex,
        startTime: slot.startTime,
        endTime: slot.endTime,
        durationMinutes: slot.durationMinutes,
        label,
        categorySlug,
        notes: '',
        isFlexible,
        isKitchenOverride: false,
      });
    }
  }
  return blocks;
}

export function createBuiltinPresets() {
  return [
    {
      id: 'preset-standard',
      name: 'Blank Week',
      description: 'Clean 84-block blank week ready for your own schedule or document import.',
      isBuiltin: true,
      blocks: createDefaultBlocks(),
    },
    {
      id: 'preset-balanced',
      name: 'Balanced Focus Template',
      description: 'Generic study, deep-work, project, and rest weekly template.',
      isBuiltin: true,
      blocks: createBalancedTemplateBlocks(),
    },
  ];
}

function addDaysToDateKey(baseDate, daysOffset) {
  const d = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() + daysOffset);
  return getTodayDateKey(d);
}

export function createStarterTasks() {
  return [];
}

/**
 * Local YYYY-MM-DD key for a Date object.
 */
export function getTodayDateKey(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Resolve category metadata by slug, falling back to `personal`.
 */
export function getCategoryBySlug(slug, categories = DEFAULT_CATEGORIES) {
  const found = (categories || DEFAULT_CATEGORIES).find((c) => c.slug === slug);
  if (found) return found;
  if (!slug || slug === 'personal') return DEFAULT_CATEGORIES[0];
  return createCategoryRecord(slug, categories);
}

/**
 * Convert JS Date.getDay() (Sun=0..Sat=6) to Cadence dayOfWeek (Mon=0..Sun=6).
 */
export function getCadenceDayOfWeek(now = new Date()) {
  return (now.getDay() + 6) % 7;
}

export function parseTimeToMinutes(hhmm) {
  const [hStr, mStr] = String(hhmm || '00:00').split(':');
  return Number(hStr) * 60 + Number(mStr || 0);
}

export function normalizeTimeHHMM(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  if (!clean) return null;
  if (clean === '24:00' || clean === '12:00 am' || clean === '12am' || clean === 'midnight') {
    return '24:00';
  }
  const m = clean.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
  if (!m) return null;
  let h = parseInt(m[1], 10);
  const min = parseInt(m[2] || '0', 10);
  const mer = m[3];
  if (Number.isNaN(h) || Number.isNaN(min) || min < 0 || min > 59) return null;
  if (mer === 'pm' && h < 12) h += 12;
  if (mer === 'am' && h === 12) h = 0;
  if (h < 0 || h > 24 || (h === 24 && min > 0)) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/**
 * Returns the first fixed (non-Open, non-flexible) block on `dayOfWeek` that
 * overlaps `[startTime, endTime)`, or `null` if the window is free/flexible.
 */
export function findFixedBlockConflict({
  blocks = [],
  dayOfWeek,
  startTime,
  endTime,
  excludeBlockId = null,
}) {
  const startMin = parseTimeToMinutes(startTime);
  const endMin = parseTimeToMinutes(endTime);
  if (!Number.isFinite(startMin) || !Number.isFinite(endMin) || endMin <= startMin) {
    return null;
  }
  for (const b of blocks) {
    if (!b || b.dayOfWeek !== dayOfWeek) continue;
    if (excludeBlockId !== null && b.id === excludeBlockId) continue;
    const isOpen = String(b.label || '').trim().toLowerCase() === 'open' && b.categorySlug === 'personal';
    if (isOpen || b.isFlexible) continue;
    const bStart = parseTimeToMinutes(b.startTime);
    const bEnd = parseTimeToMinutes(b.endTime);
    if (startMin < bEnd && bStart < endMin) {
      return b;
    }
  }
  return null;
}

/**
 * Compute live active block, upcoming block, progress, and day context for `now`.
 */
export function getCurrentBlockInfo(blocks = [], now = new Date()) {
  const dayOfWeek = getCadenceDayOfWeek(now);
  const dayMeta = DAYS[dayOfWeek];
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  const todayBlocks = blocks
    .filter((b) => b.dayOfWeek === dayOfWeek)
    .sort((a, b) => parseTimeToMinutes(a.startTime) - parseTimeToMinutes(b.startTime));

  let currentBlock = null;
  let nextBlock = null;
  let minutesRemaining = 0;
  let minutesUntilNext = 0;
  let progressPct = 0;

  for (let i = 0; i < todayBlocks.length; i += 1) {
    const blk = todayBlocks[i];
    const startMin = parseTimeToMinutes(blk.startTime);
    const endMin = parseTimeToMinutes(blk.endTime);

    if (nowMinutes >= startMin && nowMinutes < endMin) {
      currentBlock = blk;
      minutesRemaining = Math.max(0, endMin - nowMinutes);
      const total = Math.max(1, endMin - startMin);
      progressPct = Math.min(100, Math.max(0, Math.round(((nowMinutes - startMin) / total) * 100)));
      nextBlock = todayBlocks[i + 1] || null;
      if (!nextBlock) {
        const tomorrowDay = (dayOfWeek + 1) % 7;
        nextBlock =
          blocks.find((b) => b.dayOfWeek === tomorrowDay && b.slotIndex === 0) || null;
        minutesUntilNext = minutesRemaining + 9 * 60;
      } else {
        minutesUntilNext = minutesRemaining;
      }
      break;
    }
  }

  if (!currentBlock) {
    const upcomingToday = todayBlocks.find((b) => parseTimeToMinutes(b.startTime) > nowMinutes);
    if (upcomingToday) {
      nextBlock = upcomingToday;
      minutesUntilNext = Math.max(0, parseTimeToMinutes(upcomingToday.startTime) - nowMinutes);
    } else {
      const tomorrowDay = (dayOfWeek + 1) % 7;
      nextBlock = blocks.find((b) => b.dayOfWeek === tomorrowDay && b.slotIndex === 0) || null;
      minutesUntilNext = Math.max(0, 24 * 60 - nowMinutes + 9 * 60);
    }
  }

  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');

  return {
    dayOfWeek,
    dayShort: dayMeta.short,
    dayName: dayMeta.full,
    isFlexibleDay: dayMeta.isFlexible,
    dateKey: getTodayDateKey(now),
    timeLabel: `${hh}:${mm}`,
    nowMinutes,
    isWithinScheduleHours: Boolean(currentBlock),
    currentBlock,
    nextBlock,
    minutesRemaining,
    minutesUntilNext,
    progressPct,
    todayBlocks,
  };
}

function extractDateKeyFromIso(isoStr) {
  if (!isoStr) return null;
  const str = String(isoStr);
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    return str.slice(0, 10);
  }
  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) return null;
  return getTodayDateKey(parsed);
}

/**
 * Compute weekly planned vs. actual focus analytics, adherence, streak,
 * per-category breakdown, and 14-day daily focus strip.
 */
export function computeAnalytics(
  blocks = [],
  sessions = [],
  tasks = [],
  now = new Date(),
  categories = DEFAULT_CATEGORIES
) {
  const todayKey = getTodayDateKey(now);

  // Build 7-day and 14-day date key windows
  const last7Keys = new Set();
  for (let i = 0; i < 7; i += 1) {
    last7Keys.add(addDaysToDateKey(now, -i));
  }

  const dailyFocus14d = [];
  const dailyMap = new Map();
  for (let i = 13; i >= 0; i -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const key = getTodayDateKey(d);
    const dayMeta = DAYS[getCadenceDayOfWeek(d)];
    const entry = {
      date: key,
      dayShort: dayMeta.short,
      shortDate: `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`,
      minutes: 0,
      hours: 0,
      sessionsCount: 0,
      isToday: key === todayKey,
    };
    dailyFocus14d.push(entry);
    dailyMap.set(key, entry);
  }

  // Planned totals from the 84-block timetable
  let totalPlannedMinutes = 0;
  let coreMinutes = 0;
  let flexibleMinutes = 0;
  let productivePlannedMinutes = 0;
  let kitchenMinutes = 0;
  const plannedByCat = new Map();

  for (const blk of blocks) {
    const mins = Number(blk.durationMinutes) || 0;
    totalPlannedMinutes += mins;
    if (blk.dayOfWeek >= 4 || blk.isFlexible) {
      flexibleMinutes += mins;
    } else {
      coreMinutes += mins;
    }
    if (blk.categorySlug !== 'meals' && blk.categorySlug !== 'personal') {
      productivePlannedMinutes += mins;
    }
    if (blk.categorySlug === 'kitchen' || blk.isKitchenOverride) {
      kitchenMinutes += mins;
    }
    plannedByCat.set(blk.categorySlug, (plannedByCat.get(blk.categorySlug) || 0) + mins);
  }

  // Actual sessions (last 7 days + 14-day strip + streak)
  let totalActualMinutes7d = 0;
  let todayActualMinutes = 0;
  let ratingSum = 0;
  let ratingCount = 0;
  const actualByCat7d = new Map();
  const activeSessionDates = new Set();

  for (const s of sessions) {
    const mins = Math.max(0, Number(s.durationMinutes) || 0);
    const dateKey = extractDateKeyFromIso(s.startedAt || s.endedAt);
    if (dateKey) {
      if (mins > 0) activeSessionDates.add(dateKey);
      if (last7Keys.has(dateKey)) {
        totalActualMinutes7d += mins;
        const cat = s.categorySlug || 'study';
        actualByCat7d.set(cat, (actualByCat7d.get(cat) || 0) + mins);
      }
      if (dateKey === todayKey) {
        todayActualMinutes += mins;
      }
      const dayEntry = dailyMap.get(dateKey);
      if (dayEntry) {
        dayEntry.minutes += mins;
        dayEntry.hours = Math.round((dayEntry.minutes / 60) * 10) / 10;
        dayEntry.sessionsCount += 1;
      }
    }
    if (typeof s.focusRating === 'number' && s.focusRating >= 1 && s.focusRating <= 5) {
      ratingSum += s.focusRating;
      ratingCount += 1;
    }
  }

  // Streak: consecutive days ending today (or yesterday if nothing logged yet today)
  let currentStreakDays = 0;
  let cursorOffset = activeSessionDates.has(todayKey) ? 0 : -1;
  while (activeSessionDates.has(addDaysToDateKey(now, cursorOffset))) {
    currentStreakDays += 1;
    cursorOffset -= 1;
    if (currentStreakDays > 365) break;
  }

  // Per-category comparative breakdown (using dynamic categories + any slugs in data)
  const catList = [...(categories && categories.length ? categories : DEFAULT_CATEGORIES)];
  for (const slug of new Set([...plannedByCat.keys(), ...actualByCat7d.keys()])) {
    if (!catList.some((c) => c.slug === slug)) {
      catList.push(createCategoryRecord(slug, catList));
    }
  }

  const byCategory = catList.map((cat) => {
    const pMin = plannedByCat.get(cat.slug) || 0;
    const aMin = actualByCat7d.get(cat.slug) || 0;
    const pHours = Math.round((pMin / 60) * 10) / 10;
    const aHours = Math.round((aMin / 60) * 10) / 10;
    const adherence = pMin > 0 ? Math.min(100, Math.round((aMin / pMin) * 1000) / 10) : 0;
    return {
      slug: cat.slug,
      name: cat.name,
      color: cat.color,
      plannedMinutes: pMin,
      actualMinutes: aMin,
      plannedHours: pHours,
      actualHours: aHours,
      adherencePct: adherence,
    };
  })
    .filter((row) => row.plannedMinutes > 0 || row.actualMinutes > 0)
    .sort((a, b) => b.plannedMinutes - a.plannedMinutes || b.actualMinutes - a.actualMinutes);

  const tasksTotal = tasks.length;
  const tasksDone = tasks.filter((t) => t.status === 'done').length;
  const tasksOpen = tasksTotal - tasksDone;
  const taskCompletionPct =
    tasksTotal > 0 ? Math.round((tasksDone / tasksTotal) * 1000) / 10 : 0;

  const totalPlannedHours = Math.round((totalPlannedMinutes / 60) * 10) / 10;
  const coreHours = Math.round((coreMinutes / 60) * 10) / 10;
  const flexibleHours = Math.round((flexibleMinutes / 60) * 10) / 10;
  const productivePlannedHours = Math.round((productivePlannedMinutes / 60) * 10) / 10;
  const kitchenHours = Math.round((kitchenMinutes / 60) * 10) / 10;
  const totalActualHours = Math.round((totalActualMinutes7d / 60) * 10) / 10;
  const adherencePct =
    productivePlannedMinutes > 0
      ? Math.min(100, Math.round((totalActualMinutes7d / productivePlannedMinutes) * 1000) / 10)
      : 0;

  return {
    totalPlannedHours,
    coreHours,
    flexibleHours,
    productivePlannedHours,
    kitchenHours,
    totalActualHours,
    totalActualMinutes: totalActualMinutes7d,
    todayActualMinutes,
    adherencePct,
    currentStreakDays,
    totalSessionsCount: sessions.length,
    avgFocusRating: ratingCount > 0 ? Math.round((ratingSum / ratingCount) * 10) / 10 : 0,
    tasksTotal,
    tasksDone,
    tasksOpen,
    taskCompletionPct,
    byCategory,
    dailyFocus14d,
  };
}
