/**
 * Centralized reactive client store, canonical calendar helpers, and Focus Timer engine.
 */

import { api } from './api.js';

export const DAYS = [
  { index: 0, short: 'Mon', full: 'Monday', flex: false },
  { index: 1, short: 'Tue', full: 'Tuesday', flex: false },
  { index: 2, short: 'Wed', full: 'Wednesday', flex: false },
  { index: 3, short: 'Thu', full: 'Thursday', flex: false },
  { index: 4, short: 'Fri', full: 'Friday', flex: true },
  { index: 5, short: 'Sat', full: 'Saturday', flex: true },
  { index: 6, short: 'Sun', full: 'Sunday', flex: true },
];

export const DEFAULT_SLOTS = [
  { slot_index: 0, start_time: '09:00', end_time: '12:00', label: '9 am – 12', duration_minutes: 180 },
  { slot_index: 1, start_time: '12:00', end_time: '13:00', label: '12 – 1 pm', duration_minutes: 60 },
  { slot_index: 2, start_time: '13:00', end_time: '14:00', label: '1 – 2 pm', duration_minutes: 60 },
  { slot_index: 3, start_time: '14:00', end_time: '16:00', label: '2 – 4 pm', duration_minutes: 120 },
  { slot_index: 4, start_time: '16:00', end_time: '17:00', label: '4 – 5 pm', duration_minutes: 60 },
  { slot_index: 5, start_time: '17:00', end_time: '18:00', label: '5 – 6 pm', duration_minutes: 60 },
  { slot_index: 6, start_time: '18:00', end_time: '19:00', label: '6 – 7 pm', duration_minutes: 60 },
  { slot_index: 7, start_time: '19:00', end_time: '20:00', label: '7 – 8 pm', duration_minutes: 60 },
  { slot_index: 8, start_time: '20:00', end_time: '21:00', label: '8 – 9 pm', duration_minutes: 60 },
  { slot_index: 9, start_time: '21:00', end_time: '22:00', label: '9 – 10 pm', duration_minutes: 60 },
  { slot_index: 10, start_time: '22:00', end_time: '23:00', label: '10 – 11 pm', duration_minutes: 60 },
  { slot_index: 11, start_time: '23:00', end_time: '24:00', label: '11 pm – 12', duration_minutes: 60 },
];

export const DEFAULT_CATEGORIES = [
  { slug: 'study', name: 'Study', color: '#3B82F6' },
  { slug: 'dfn-dev', name: 'DFN - Dev Mode', color: '#D97706' },
  { slug: 'dfn-founder', name: 'DFN - Founder Mode', color: '#7C3AED' },
  { slug: 'fyp', name: 'FYP', color: '#0D9488' },
  { slug: 'career', name: 'Career', color: '#2563EB' },
  { slug: 'competitions', name: 'Competitions', color: '#16A34A' },
  { slug: 'asc', name: 'ASC', color: '#E11D48' },
  { slug: 'reading', name: 'Reading', color: '#DB2777' },
  { slug: 'buffer', name: 'Buffer', color: '#64748B' },
  { slug: 'kitchen', name: 'Kitchen Duty', color: '#EA580C' },
  { slug: 'meals', name: 'Meals', color: '#78716C' },
  { slug: 'personal', name: 'Personal & Rest', color: '#6B7280' },
];

export const state = {
  ready: false,
  activeView: 'today',
  theme: document.documentElement.getAttribute('data-theme') || 'light',
  categories: [...DEFAULT_CATEGORIES],
  slots: [...DEFAULT_SLOTS],
  blocks: [],
  presets: [],
  activePreset: null,
  tasks: [],
  sessions: [],
  todayCheckin: null,
  settings: {
    llm_provider: 'ollama',
    ollama_url: 'http://127.0.0.1:11434',
    model: 'gemma4:31b-cloud',
    keep_alive: '0',
    openai_base_url: '',
    openai_api_key: '',
    pomodoro_work_min: 50,
    pomodoro_break_min: 10,
    kitchen_days: [4, 5, 6],
  },
  analytics: null,
  gemmaStatus: null,
  gemmaRuns: [],
  lastBriefing: null,
  gemmaChatHistory: [],
  gemmaActiveTab: 'rebalance',

  // UI view-local persisted filters
  taskFilters: {
    category: 'all',
    priority: 'all',
    status: 'all',
    search: '',
    layout: 'list', // 'list' | 'board'
  },
  timetableRebalancerOpen: false,
  rebalanceDraft: {
    instruction: '',
    kitchenWindows: [], // [{ day_of_week, slot_index }]
    useLlm: false,
    result: null,
  },
  importDraft: {
    result: null,
  },

  // Focus Timer runtime state
  timer: {
    mode: 'block', // 'block' | 'pomodoro' | 'stopwatch'
    running: false,
    elapsedSeconds: 0,
    targetSeconds: 3000,
    startedAtIso: null,
    activeBlockId: null,
    activeTaskId: null,
    activeCategorySlug: 'study',
    activeLabel: 'Deep Focus',
    intervalId: null,
  },
};

const listeners = new Set();
const timerTickListeners = new Set();
let toastHandler = null;

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function notify(reason = 'state') {
  listeners.forEach((fn) => {
    try {
      fn(reason);
    } catch (err) {
      console.error('Store listener error:', err);
    }
  });
}

export function onTimerTick(fn) {
  timerTickListeners.add(fn);
  return () => timerTickListeners.delete(fn);
}

export function registerToastHandler(fn) {
  toastHandler = fn;
}

export function showToast(message, type = 'info', duration = 3800) {
  if (toastHandler) {
    toastHandler(message, type, duration);
  }
}

// ============================================================================
// Pure Utilities
// ============================================================================

export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function getTodayDayOfWeek(date = new Date()) {
  // JS: 0=Sun..6=Sat -> API: 0=Mon..6=Sun
  return (date.getDay() + 6) % 7;
}

export function getTodayDateStr(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseTimeToMinutes(hhmm) {
  if (!hhmm) return 0;
  const [h, m] = String(hhmm).split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function getSlots() {
  return state.slots && state.slots.length === 12 ? state.slots : DEFAULT_SLOTS;
}

export function getSlotMeta(slotIndex) {
  const slots = getSlots();
  return slots.find((s) => s.slot_index === slotIndex) || DEFAULT_SLOTS[slotIndex] || DEFAULT_SLOTS[0];
}

export function getDayMeta(dayIndex) {
  return DAYS[dayIndex] || DAYS[0];
}

export function getCategory(slug) {
  return (
    state.categories.find((c) => c.slug === slug) ||
    DEFAULT_CATEGORIES.find((c) => c.slug === slug) || {
      slug: slug || 'personal',
      name: slug || 'Personal',
      color: '#6B7280',
    }
  );
}

export function getBlock(dayOfWeek, slotIndex) {
  return state.blocks.find((b) => b.day_of_week === dayOfWeek && b.slot_index === slotIndex) || null;
}

export function getCurrentSlotInfo(now = new Date()) {
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const slots = getSlots();

  for (let i = 0; i < slots.length; i++) {
    const start = parseTimeToMinutes(slots[i].start_time);
    const end = parseTimeToMinutes(slots[i].end_time);
    if (nowMinutes >= start && nowMinutes < end) {
      const duration = Math.max(1, end - start);
      const elapsed = nowMinutes - start;
      return {
        state: 'active',
        slotIndex: slots[i].slot_index,
        elapsedMinutes: elapsed,
        remainingMinutes: end - nowMinutes,
        progressPct: Math.min(100, Math.max(0, Math.round((elapsed / duration) * 100))),
        nextSlotIndex: i + 1 < slots.length ? slots[i + 1].slot_index : null,
      };
    }
  }

  if (nowMinutes < parseTimeToMinutes(slots[0].start_time)) {
    return {
      state: 'before',
      slotIndex: null,
      elapsedMinutes: 0,
      remainingMinutes: parseTimeToMinutes(slots[0].start_time) - nowMinutes,
      progressPct: 0,
      nextSlotIndex: 0,
    };
  }

  return {
    state: 'after',
    slotIndex: null,
    elapsedMinutes: 0,
    remainingMinutes: 0,
    progressPct: 100,
    nextSlotIndex: null,
  };
}

export function formatClock(totalSeconds) {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = clamped % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatMinutesShort(minutes) {
  const m = Math.round(Number(minutes) || 0);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem ? `${h}h ${rem}m` : `${h}h`;
}

export function formatRelativeTime(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
    if (diffSec < 60) return 'just now';
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  } catch {
    return String(iso).slice(0, 16);
  }
}

export function categoryPillHtml(slug, customLabel = null) {
  const cat = getCategory(slug);
  const safeSlug = escapeHtml(cat.slug);
  const label = escapeHtml(customLabel || cat.name);
  return `<span class="cat-pill cat-${safeSlug}"><span class="cat-dot"></span>${label}</span>`;
}

// ============================================================================
// Data Loading & Sync
// ============================================================================

export async function loadBootstrap() {
  const data = await api.bootstrap();
  if (Array.isArray(data.categories) && data.categories.length) {
    state.categories = data.categories;
  }
  if (Array.isArray(data.slots) && data.slots.length) {
    state.slots = data.slots.map((s, idx) => ({
      slot_index: s.slot_index ?? idx,
      start_time: s.start_time || DEFAULT_SLOTS[idx]?.start_time,
      end_time: s.end_time || DEFAULT_SLOTS[idx]?.end_time,
      label: s.label || DEFAULT_SLOTS[idx]?.label,
      duration_minutes: s.duration_minutes || DEFAULT_SLOTS[idx]?.duration_minutes || 60,
    }));
  }
  state.blocks = Array.isArray(data.blocks) ? data.blocks : [];
  state.presets = Array.isArray(data.presets) ? data.presets : [];
  state.activePreset = data.active_preset || null;
  state.tasks = Array.isArray(data.tasks) ? data.tasks : [];
  state.sessions = Array.isArray(data.recent_sessions) ? data.recent_sessions : [];
  state.todayCheckin = data.today_checkin || null;
  if (data.settings) {
    state.settings = { ...state.settings, ...data.settings };
  }
  if (data.analytics_summary) {
    state.analytics = data.analytics_summary;
  }
  state.ready = true;

  syncDefaultTimerTarget();
  notify('bootstrap');
  return data;
}

export async function refreshTasks() {
  state.tasks = await api.getTasks();
  notify('tasks');
}

export async function refreshBlocks() {
  state.blocks = await api.getBlocks();
  notify('blocks');
}

export async function refreshAnalytics() {
  const [analytics, sessions] = await Promise.all([api.getAnalytics(), api.getSessions(14)]);
  state.analytics = analytics;
  state.sessions = sessions;
  notify('analytics');
}

export async function refreshGemmaStatus(silent = true) {
  try {
    state.gemmaStatus = await api.gemmaStatus();
    notify('gemma-status');
    return state.gemmaStatus;
  } catch (err) {
    state.gemmaStatus = {
      reachable: false,
      provider: state.settings.llm_provider || 'ollama',
      configured_model: state.settings.model || 'gemma4:31b-cloud',
      available_models: [],
      gemma_models: [],
      loaded_models: [],
      keep_alive: state.settings.keep_alive || '0',
      status_label: 'offline',
      message: err.message,
    };
    if (!silent) showToast(`Gemma status check failed: ${err.message}`, 'error');
    notify('gemma-status');
    return state.gemmaStatus;
  }
}

export async function refreshGemmaRuns() {
  try {
    state.gemmaRuns = await api.gemmaRuns();
    notify('gemma-runs');
  } catch {
    // non-fatal
  }
}

// ============================================================================
// Focus Timer Engine
// ============================================================================

export function syncDefaultTimerTarget() {
  const t = state.timer;
  if (t.running || t.elapsedSeconds > 0) return;

  const today = getTodayDayOfWeek();
  const current = getCurrentSlotInfo();
  const activeBlock =
    current.slotIndex !== null
      ? getBlock(today, current.slotIndex)
      : current.nextSlotIndex !== null
      ? getBlock(today, current.nextSlotIndex)
      : getBlock(today, 0);

  if (t.mode === 'block') {
    if (activeBlock) {
      t.activeBlockId = activeBlock.id;
      t.activeCategorySlug = activeBlock.category_slug;
      t.activeLabel = activeBlock.label;
      const mins =
        current.state === 'active' && current.slotIndex === activeBlock.slot_index
          ? Math.max(5, current.remainingMinutes)
          : activeBlock.duration_minutes || 60;
      t.targetSeconds = mins * 60;
    } else {
      t.targetSeconds = 60 * 60;
    }
  } else if (t.mode === 'pomodoro') {
    const workMins = Number(state.settings.pomodoro_work_min) || 50;
    t.targetSeconds = workMins * 60;
    if (activeBlock && !t.activeTaskId) {
      t.activeCategorySlug = activeBlock.category_slug;
      t.activeLabel = `Pomodoro · ${activeBlock.label}`;
    }
  } else {
    t.targetSeconds = 0;
  }
}

export function setTimerMode(mode) {
  const t = state.timer;
  if (t.running) pauseTimer();
  t.mode = mode;
  t.elapsedSeconds = 0;
  t.startedAtIso = null;
  syncDefaultTimerTarget();
  updateDocumentTitle();
  notify('timer');
}

export function focusOnBlock(block) {
  if (!block) return;
  const t = state.timer;
  if (t.running) pauseTimer();
  t.mode = 'block';
  t.elapsedSeconds = 0;
  t.startedAtIso = null;
  t.activeBlockId = block.id;
  t.activeTaskId = null;
  t.activeCategorySlug = block.category_slug;
  t.activeLabel = block.label;
  t.targetSeconds = (block.duration_minutes || 60) * 60;
  startTimer();
  notify('timer');
}

export function focusOnTask(task) {
  if (!task) return;
  const t = state.timer;
  if (t.running) pauseTimer();
  t.mode = 'pomodoro';
  t.elapsedSeconds = 0;
  t.startedAtIso = null;
  t.activeTaskId = task.id;
  t.activeCategorySlug = task.category_slug;
  t.activeLabel = task.title;
  const mins = task.estimate_minutes ? Math.min(120, Math.max(15, task.estimate_minutes)) : (state.settings.pomodoro_work_min || 50);
  t.targetSeconds = mins * 60;
  if (task.scheduled_day !== null && task.scheduled_slot !== null) {
    const blk = getBlock(task.scheduled_day, task.scheduled_slot);
    t.activeBlockId = blk ? blk.id : null;
  }
  startTimer();
  notify('timer');
}

export function attachTaskToTimer(taskId) {
  const t = state.timer;
  if (!taskId) {
    t.activeTaskId = null;
    notify('timer');
    return;
  }
  const task = state.tasks.find((x) => String(x.id) === String(taskId));
  if (task) {
    t.activeTaskId = task.id;
    t.activeCategorySlug = task.category_slug;
    t.activeLabel = task.title;
    notify('timer');
  }
}

export function getTimerDisplaySeconds() {
  const t = state.timer;
  if (t.mode === 'stopwatch') {
    return t.elapsedSeconds;
  }
  return Math.max(0, t.targetSeconds - t.elapsedSeconds);
}

export function startTimer() {
  const t = state.timer;
  if (t.running) return;
  t.running = true;
  if (!t.startedAtIso) {
    t.startedAtIso = new Date().toISOString();
  }
  t.intervalId = window.setInterval(() => {
    t.elapsedSeconds += 1;
    updateDocumentTitle();
    timerTickListeners.forEach((fn) => fn(t));

    if (t.mode !== 'stopwatch' && t.targetSeconds > 0 && t.elapsedSeconds >= t.targetSeconds) {
      pauseTimer();
      showToast(`Focus target reached for "${t.activeLabel}". Click Complete & Log to record it.`, 'success', 6000);
    }
  }, 1000);
  updateDocumentTitle();
  notify('timer');
}

export function pauseTimer() {
  const t = state.timer;
  if (t.intervalId) {
    clearInterval(t.intervalId);
    t.intervalId = null;
  }
  t.running = false;
  updateDocumentTitle();
  notify('timer');
}

export function resetTimer() {
  pauseTimer();
  const t = state.timer;
  t.elapsedSeconds = 0;
  t.startedAtIso = null;
  syncDefaultTimerTarget();
  updateDocumentTitle();
  notify('timer');
}

export function updateDocumentTitle() {
  const t = state.timer;
  if (t.running || t.elapsedSeconds > 0) {
    const clock = formatClock(getTimerDisplaySeconds());
    const prefix = t.running ? '' : 'Paused · ';
    document.title = `${prefix}${clock} — ${t.activeLabel || 'Cadence'}`;
  } else {
    document.title = 'Cadence — Personal Timetable & Focus OS';
  }
}

export function toggleTheme() {
  const next = state.theme === 'dark' ? 'light' : 'dark';
  state.theme = next;
  document.documentElement.setAttribute('data-theme', next);
  try {
    localStorage.setItem('cadence_theme', next);
  } catch {
    // ignore storage restriction
  }
  notify('theme');
}
