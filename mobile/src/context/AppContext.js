/**
 * Global state, local persistence, Focus Timer, and Voice/Gemma command
 * execution context for Cadence Mobile.
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system';
import {
  DEFAULT_CATEGORIES,
  DEFAULT_SETTINGS,
  computeAnalytics,
  createBuiltinPresets,
  createCategoryRecord,
  createDefaultBlocks,
  createStarterTasks,
  findFixedBlockConflict,
  getCategoryBySlug,
  getCurrentBlockInfo,
  getTodayDateKey,
  normalizeTimeHHMM,
  parseTimeToMinutes,
  slugifyCategory,
} from '../data/seed';
import {
  processVoiceCommand,
  testGoogleAIStudioKey,
  transcribeAudioWithAIStudio,
} from '../services/gemmaStudio';
import { importTimetableFromDocument } from '../services/timetableImporter';
import {
  cancelTimerCompletionNotification,
  configureNotifications,
  requestNotificationPermissions,
  scheduleTimerCompletionNotification,
  sendTestNotification,
  syncWeeklyScheduleNotifications,
} from '../services/notifications';
import { loadAppState, saveStateSlice } from '../services/storage';
import { speakReply } from '../services/voiceEngine';

const MAX_UNDO_DEPTH = 15;
const MAX_AI_RUNS = 30;

export const AppContext = createContext(null);

function makeId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function cloneBlocks(blocks) {
  return blocks.map((b) => ({ ...b }));
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const dataUrl = String(reader.result || '');
      resolve(dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function readPickedFileBase64(pickedFile) {
  if (!pickedFile) return '';
  if (pickedFile.base64) {
    const raw = String(pickedFile.base64);
    const idx = raw.indexOf(';base64,');
    return idx !== -1 ? raw.slice(idx + 8) : raw;
  }
  if (Platform.OS === 'web' && pickedFile.file) {
    return blobToBase64(pickedFile.file);
  }
  const uri = pickedFile.uri;
  if (!uri) return '';
  if (uri.startsWith('data:')) {
    const idx = uri.indexOf(';base64,');
    if (idx !== -1) return uri.slice(idx + 8);
  }
  if (Platform.OS !== 'web') {
    try {
      if (typeof FileSystem.File === 'function') {
        const f = new FileSystem.File(uri);
        if (typeof f.base64 === 'function') return await f.base64();
      }
    } catch {
      // fall through
    }
    try {
      if (typeof FileSystem.readAsStringAsync === 'function') {
        const encoding = FileSystem.EncodingType?.Base64 || 'base64';
        return await FileSystem.readAsStringAsync(uri, { encoding });
      }
    } catch {
      // fall through
    }
  }
  const res = await fetch(uri);
  const blob = await res.blob();
  return blobToBase64(blob);
}

function createInitialTimer(settings, blockInfo) {
  const workSec = (settings.pomodoroWorkMin || 50) * 60;
  return {
    running: false,
    mode: 'pomodoro',
    secondsLeft: workSec,
    elapsedSeconds: 0,
    targetSeconds: workSec,
    categorySlug: blockInfo?.currentBlock?.categorySlug || 'study',
    blockId: blockInfo?.currentBlock?.id || null,
    taskId: null,
  };
}

export function AppProvider({ children }) {
  const [ready, setReady] = useState(false);
  const [blocks, setBlocks] = useState(() => createDefaultBlocks());
  const [tasks, setTasks] = useState(() => createStarterTasks());
  const [categories, setCategories] = useState(() => [...DEFAULT_CATEGORIES]);
  const [sessions, setSessions] = useState([]);
  const [checkins, setCheckins] = useState([]);
  const [presets, setPresets] = useState(() => createBuiltinPresets());
  const [activePresetId, setActivePresetId] = useState('preset-standard');
  const [settings, setSettings] = useState(() => ({ ...DEFAULT_SETTINGS }));
  const [aiRuns, setAiRuns] = useState([]);
  const [undoStack, setUndoStack] = useState([]);
  const [activeTab, setActiveTab] = useState('voice');
  const [clockNow, setClockNow] = useState(() => new Date());
  const [timer, setTimer] = useState(() =>
    createInitialTimer(DEFAULT_SETTINGS, getCurrentBlockInfo(createDefaultBlocks(), new Date()))
  );

  // Keep fresh refs for async callbacks (voice/Gemma commands)
  const stateRef = useRef({
    blocks,
    tasks,
    categories,
    sessions,
    checkins,
    settings,
    presets,
    undoStack,
  });
  stateRef.current = {
    blocks,
    tasks,
    categories,
    sessions,
    checkins,
    settings,
    presets,
    undoStack,
  };

  // Hydrate persisted state once on mount
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const stored = await loadAppState();
        if (cancelled) return;

        const hydratedBlocks =
          Array.isArray(stored.blocks) && stored.blocks.length > 0
            ? stored.blocks
            : createDefaultBlocks();
        const hydratedTasks = Array.isArray(stored.tasks)
          ? stored.tasks
          : createStarterTasks();
        const hydratedSessions = Array.isArray(stored.sessions) ? stored.sessions : [];
        const hydratedCheckins = Array.isArray(stored.checkins) ? stored.checkins : [];

        // Ensure built-in presets always exist while keeping user custom presets
        const builtins = createBuiltinPresets();
        const customPresets = Array.isArray(stored.presets)
          ? stored.presets.filter((p) => p && !p.isBuiltin)
          : [];
        const hydratedPresets = [...builtins, ...customPresets];

        const rawStoredSettings =
          stored.settings && typeof stored.settings === 'object' ? stored.settings : {};
        const hydratedSettings = {
          ...DEFAULT_SETTINGS,
          ...rawStoredSettings,
        };
        const isGoogleKey = /^AIza/i.test(String(hydratedSettings.apiKey || '').trim());
        if (!isGoogleKey) {
          if (
            !hydratedSettings.model ||
            ['gemma-4-26b-a4b-it', 'gemma-4-31b-it', 'gemma-3-27b-it', 'gemma-3-12b-it'].includes(
              hydratedSettings.model
            )
          ) {
            hydratedSettings.model = 'openrouter/free';
          }
          if (
            !hydratedSettings.sttModel ||
            hydratedSettings.sttModel.startsWith('gemini-')
          ) {
            hydratedSettings.sttModel = 'fish-audio/transcribe-2-pro:free';
          }
          if (
            !hydratedSettings.ttsModel ||
            hydratedSettings.ttsModel === 'device-speech' ||
            hydratedSettings.ttsModel.startsWith('gemini-')
          ) {
            hydratedSettings.ttsModel = 'fish-audio/s3-pro:free';
          }
        }
        if (hydratedSettings.flexDays === undefined && Array.isArray(hydratedSettings.kitchenDays)) {
          hydratedSettings.flexDays = hydratedSettings.kitchenDays;
        }
        if (!Array.isArray(hydratedSettings.flexDays)) {
          hydratedSettings.flexDays = [];
        }
        if (!Array.isArray(hydratedSettings.notifyCategories)) {
          hydratedSettings.notifyCategories = [];
        }
        const hydratedAiRuns = Array.isArray(stored.aiRuns)
          ? stored.aiRuns.slice(0, MAX_AI_RUNS)
          : [];
        const hydratedUndo = Array.isArray(stored.undoStack)
          ? stored.undoStack.slice(-MAX_UNDO_DEPTH)
          : [];

        let hydratedCategories = Array.isArray(stored.categories) && stored.categories.length > 0
          ? stored.categories
          : [...DEFAULT_CATEGORIES];
        for (const blk of hydratedBlocks) {
          if (blk?.categorySlug && blk.categorySlug !== 'personal') {
            const rec = createCategoryRecord(blk.label || blk.categorySlug, hydratedCategories);
            if (!hydratedCategories.some((c) => c.slug === rec.slug)) {
              hydratedCategories = [...hydratedCategories, rec];
            }
          }
        }
        for (const t of hydratedTasks) {
          if (t?.categorySlug && t.categorySlug !== 'personal') {
            const rec = createCategoryRecord(t.categorySlug, hydratedCategories);
            if (!hydratedCategories.some((c) => c.slug === rec.slug)) {
              hydratedCategories = [...hydratedCategories, rec];
            }
          }
        }

        setBlocks(hydratedBlocks);
        setTasks(hydratedTasks);
        setCategories(hydratedCategories);
        setSessions(hydratedSessions);
        setCheckins(hydratedCheckins);
        setPresets(hydratedPresets);
        setActivePresetId(stored.activePresetId || 'preset-standard');
        setSettings(hydratedSettings);
        setAiRuns(hydratedAiRuns);
        setUndoStack(hydratedUndo);

        const nowInfo = getCurrentBlockInfo(hydratedBlocks, new Date());
        setTimer(createInitialTimer(hydratedSettings, nowInfo));
      } finally {
        if (!cancelled) setReady(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  // Configure notifications & sync weekly schedule alerts when ready
  useEffect(() => {
    if (!ready) return;
    configureNotifications();
    syncWeeklyScheduleNotifications(blocks, settings).catch(() => {});
  }, [
    ready,
    blocks,
    settings.notificationsEnabled,
    settings.notifyLeadMinutes,
    settings.notifyScope,
    settings.notifyCategories,
    settings.notifyMorningBrief,
    settings.notifyEveningReview,
  ]);

  // 30-second live clock refresh for currentBlockInfo & analytics
  useEffect(() => {
    const id = setInterval(() => {
      setClockNow(new Date());
    }, 30000);
    return () => clearInterval(id);
  }, []);

  // 1-second Focus Timer interval — active ONLY while timer.running === true
  useEffect(() => {
    if (!timer.running) return undefined;
    const id = setInterval(() => {
      setTimer((prev) => {
        if (!prev.running) return prev;
        if (prev.mode === 'stopwatch') {
          return {
            ...prev,
            elapsedSeconds: prev.elapsedSeconds + 1,
          };
        }
        const nextLeft = Math.max(0, prev.secondsLeft - 1);
        const nextElapsed = prev.elapsedSeconds + 1;
        return {
          ...prev,
          secondsLeft: nextLeft,
          elapsedSeconds: nextElapsed,
          running: nextLeft > 0,
        };
      });
    }, 1000);
    return () => clearInterval(id);
  }, [timer.running]);

  const currentBlockInfo = useMemo(
    () => getCurrentBlockInfo(blocks, clockNow),
    [blocks, clockNow]
  );

  const analytics = useMemo(
    () => computeAnalytics(blocks, sessions, tasks, clockNow, categories),
    [blocks, sessions, tasks, clockNow, categories]
  );

  // ---------------------------------------------------------------------------
  // Dynamic Category Auto-Creation
  // ---------------------------------------------------------------------------
  const ensureCategoriesFromItems = useCallback((items = []) => {
    if (!Array.isArray(items) || items.length === 0) return;
    setCategories((prev) => {
      let next = prev;
      let changed = false;
      for (const item of items) {
        if (!item) continue;
        const nameOrSlug =
          typeof item === 'string'
            ? item
            : item.newCategoryName || item.categoryName || item.newCategorySlug || item.categorySlug || item.newLabel;
        if (!nameOrSlug) continue;
        const slug = slugifyCategory(item.newCategorySlug || item.categorySlug || nameOrSlug);
        if (slug === 'personal' || String(nameOrSlug).trim().toLowerCase() === 'open') continue;
        if (!next.some((c) => c.slug === slug)) {
          const rec = createCategoryRecord(nameOrSlug, next, item.color || null);
          if (rec && rec.slug !== 'personal' && !next.some((c) => c.slug === rec.slug)) {
            next = [...next, rec];
            changed = true;
          }
        }
      }
      if (changed) saveStateSlice('categories', next);
      return changed ? next : prev;
    });
  }, []);

  const ensureCategory = useCallback(
    (nameOrSlug, preferredColor = null) => {
      const rec = createCategoryRecord(nameOrSlug, stateRef.current.categories, preferredColor);
      if (rec && rec.slug !== 'personal') {
        ensureCategoriesFromItems([{ ...rec, newCategorySlug: rec.slug, newCategoryName: rec.name, color: rec.color }]);
      }
      return rec;
    },
    [ensureCategoriesFromItems]
  );

  // ---------------------------------------------------------------------------
  // Internal persistence helper for timetable mutations with Undo
  // ---------------------------------------------------------------------------
  const commitBlocksWithUndo = useCallback((nextBlocks, nextPresetId = null) => {
    setBlocks((prevBlocks) => {
      const snapshot = cloneBlocks(prevBlocks);
      setUndoStack((prevUndo) => {
        const nextUndo = [...prevUndo, snapshot].slice(-MAX_UNDO_DEPTH);
        saveStateSlice('undoStack', nextUndo);
        return nextUndo;
      });
      saveStateSlice('blocks', nextBlocks);
      return nextBlocks;
    });
    if (nextPresetId !== undefined) {
      setActivePresetId(nextPresetId);
      saveStateSlice('activePresetId', nextPresetId);
    }
  }, []);

  // ---------------------------------------------------------------------------
  // Timetable Actions (supports custom time ranges & fixed-block conflict checks)
  // ---------------------------------------------------------------------------
  const addCustomBlock = useCallback(
    ({ dayOfWeek, startTime, endTime, label, categorySlug = 'personal', notes = '', isFlexible = false }) => {
      const normStart = normalizeTimeHHMM(startTime);
      const normEnd = normalizeTimeHHMM(endTime);
      if (!normStart || !normEnd) {
        return { ok: false, error: 'Enter valid start and end times (e.g. 09:00 and 10:30).' };
      }
      const startMin = parseTimeToMinutes(normStart);
      const endMin = parseTimeToMinutes(normEnd);
      if (endMin <= startMin) {
        return { ok: false, error: 'End time must be after start time.' };
      }

      const current = stateRef.current.blocks;
      const conflict = findFixedBlockConflict({
        blocks: current,
        dayOfWeek,
        startTime: normStart,
        endTime: normEnd,
      });
      if (conflict) {
        return {
          ok: false,
          error: `That time is already reserved for "${conflict.label}" (${conflict.startTime}–${conflict.endTime}).`,
        };
      }

      const cleanLabel = String(label || '').trim() || 'Focus Block';
      const catSlug =
        categorySlug && categorySlug !== 'personal'
          ? slugifyCategory(categorySlug)
          : slugifyCategory(cleanLabel);
      ensureCategoriesFromItems([{ newCategorySlug: catSlug, newCategoryName: cleanLabel }]);

      const newBlock = {
        id: makeId('blk'),
        dayOfWeek,
        slotIndex: null,
        startTime: normStart,
        endTime: normEnd,
        durationMinutes: endMin - startMin,
        label: cleanLabel,
        categorySlug: catSlug,
        notes: String(notes || '').trim(),
        isFlexible: Boolean(isFlexible),
        isKitchenOverride: false,
      };

      // Remove any Open or overlapping flexible blocks on the same day, then insert & sort
      const filtered = current.filter((b) => {
        if (b.dayOfWeek !== dayOfWeek) return true;
        const bStart = parseTimeToMinutes(b.startTime);
        const bEnd = parseTimeToMinutes(b.endTime);
        const overlaps = startMin < bEnd && bStart < endMin;
        return !overlaps;
      });

      const nextBlocks = [...filtered, newBlock].sort(
        (a, b) =>
          a.dayOfWeek - b.dayOfWeek ||
          parseTimeToMinutes(a.startTime) - parseTimeToMinutes(b.startTime)
      );
      commitBlocksWithUndo(nextBlocks, null);
      return { ok: true, block: newBlock };
    },
    [commitBlocksWithUndo, ensureCategoriesFromItems]
  );

  const updateBlock = useCallback(
    (id, patch) => {
      const current = stateRef.current.blocks;
      const target = current.find((b) => b.id === id);
      if (!target) return { ok: false, error: 'Block not found.' };

      const nextStart = patch.startTime !== undefined ? normalizeTimeHHMM(patch.startTime) : target.startTime;
      const nextEnd = patch.endTime !== undefined ? normalizeTimeHHMM(patch.endTime) : target.endTime;
      if (!nextStart || !nextEnd) {
        return { ok: false, error: 'Enter valid start and end times (e.g. 09:00 and 10:30).' };
      }
      const startMin = parseTimeToMinutes(nextStart);
      const endMin = parseTimeToMinutes(nextEnd);
      if (endMin <= startMin) {
        return { ok: false, error: 'End time must be after start time.' };
      }

      const timesChanged = nextStart !== target.startTime || nextEnd !== target.endTime;
      if (timesChanged) {
        const conflict = findFixedBlockConflict({
          blocks: current,
          dayOfWeek: target.dayOfWeek,
          startTime: nextStart,
          endTime: nextEnd,
          excludeBlockId: id,
        });
        if (conflict) {
          return {
            ok: false,
            error: `That time is already reserved for "${conflict.label}" (${conflict.startTime}–${conflict.endTime}).`,
          };
        }
      }

      if (patch.categorySlug || patch.label) {
        ensureCategoriesFromItems([{ ...patch, newLabel: patch.label }]);
      }

      const updated = {
        ...target,
        ...patch,
        id: target.id,
        startTime: nextStart,
        endTime: nextEnd,
        durationMinutes: endMin - startMin,
      };

      const nextBlocks = current
        .filter((b) => {
          if (b.id === id) return true;
          if (!timesChanged || b.dayOfWeek !== target.dayOfWeek) return true;
          const bStart = parseTimeToMinutes(b.startTime);
          const bEnd = parseTimeToMinutes(b.endTime);
          return !(startMin < bEnd && bStart < endMin);
        })
        .map((b) => (b.id === id ? updated : b))
        .sort(
          (a, b) =>
            a.dayOfWeek - b.dayOfWeek ||
            parseTimeToMinutes(a.startTime) - parseTimeToMinutes(b.startTime)
        );

      commitBlocksWithUndo(nextBlocks, null);
      return { ok: true, block: updated };
    },
    [commitBlocksWithUndo, ensureCategoriesFromItems]
  );

  const deleteBlock = useCallback(
    (id) => {
      const current = stateRef.current.blocks;
      const target = current.find((b) => b.id === id);
      if (!target) return false;
      const nextBlocks = current.filter((b) => b.id !== id);
      commitBlocksWithUndo(nextBlocks, null);
      return true;
    },
    [commitBlocksWithUndo]
  );

  const swapBlocks = useCallback(
    (idA, idB) => {
      if (!idA || !idB || idA === idB) return;
      const current = stateRef.current.blocks;
      const blkA = current.find((b) => b.id === idA);
      const blkB = current.find((b) => b.id === idB);
      if (!blkA || !blkB) return;

      const nextBlocks = current.map((blk) => {
        if (blk.id === idA) {
          return {
            ...blk,
            label: blkB.label,
            categorySlug: blkB.categorySlug,
            notes: blkB.notes,
            isKitchenOverride: blkB.isKitchenOverride,
          };
        }
        if (blk.id === idB) {
          return {
            ...blk,
            label: blkA.label,
            categorySlug: blkA.categorySlug,
            notes: blkA.notes,
            isKitchenOverride: blkA.isKitchenOverride,
          };
        }
        return blk;
      });
      commitBlocksWithUndo(nextBlocks, null);
    },
    [commitBlocksWithUndo]
  );

  const applyBlockChanges = useCallback(
    (changes = [], reason = '') => {
      if (!Array.isArray(changes) || changes.length === 0) return 0;
      ensureCategoriesFromItems(changes);

      let working = [...stateRef.current.blocks];
      let appliedCount = 0;

      for (const ch of changes) {
        if (!ch || typeof ch.dayOfWeek !== 'number') continue;
        const hasCustomTimes = Boolean(ch.startTime && ch.endTime);

        if (hasCustomTimes) {
          const normStart = normalizeTimeHHMM(ch.startTime);
          const normEnd = normalizeTimeHHMM(ch.endTime);
          if (!normStart || !normEnd) continue;
          const startMin = parseTimeToMinutes(normStart);
          const endMin = parseTimeToMinutes(normEnd);
          if (endMin <= startMin) continue;

          // Remove overlapped blocks on that day (Open placeholders or previous slots)
          working = working.filter((b) => {
            if (b.dayOfWeek !== ch.dayOfWeek) return true;
            const bStart = parseTimeToMinutes(b.startTime);
            const bEnd = parseTimeToMinutes(b.endTime);
            return !(startMin < bEnd && bStart < endMin);
          });

          working.push({
            id: makeId('blk'),
            dayOfWeek: ch.dayOfWeek,
            slotIndex: typeof ch.slotIndex === 'number' ? ch.slotIndex : null,
            startTime: normStart,
            endTime: normEnd,
            durationMinutes: endMin - startMin,
            label: ch.newLabel || 'Block',
            categorySlug: ch.newCategorySlug || 'personal',
            notes: ch.notes !== undefined ? ch.notes : reason || '',
            isFlexible:
              typeof ch.isFlexible === 'boolean'
                ? ch.isFlexible
                : Boolean(stateRef.current.settings?.flexDays?.includes(ch.dayOfWeek)),
            isKitchenOverride: false,
          });
          appliedCount += 1;
        } else if (typeof ch.slotIndex === 'number') {
          const idx = working.findIndex(
            (b) => b.dayOfWeek === ch.dayOfWeek && b.slotIndex === ch.slotIndex
          );
          if (idx >= 0) {
            const blk = working[idx];
            working[idx] = {
              ...blk,
              label: ch.newLabel || blk.label,
              categorySlug: ch.newCategorySlug || blk.categorySlug,
              notes: ch.notes !== undefined ? ch.notes : reason || blk.notes,
              isKitchenOverride: false,
            };
            appliedCount += 1;
          }
        }
      }

      if (appliedCount > 0) {
        working.sort(
          (a, b) =>
            a.dayOfWeek - b.dayOfWeek ||
            parseTimeToMinutes(a.startTime) - parseTimeToMinutes(b.startTime)
        );
        commitBlocksWithUndo(working, null);
      }
      return appliedCount;
    },
    [commitBlocksWithUndo, ensureCategoriesFromItems]
  );

  const undoBlockChanges = useCallback(() => {
    const stack = stateRef.current.undoStack;
    if (!stack.length) return false;
    const restored = stack[stack.length - 1];
    const nextUndo = stack.slice(0, -1);
    setBlocks(restored);
    setUndoStack(nextUndo);
    setActivePresetId(null);
    saveStateSlice('blocks', restored);
    saveStateSlice('undoStack', nextUndo);
    saveStateSlice('activePresetId', null);
    return true;
  }, []);

  const applyPreset = useCallback(
    (presetId) => {
      const target = stateRef.current.presets.find((p) => p.id === presetId);
      if (!target || !Array.isArray(target.blocks)) return false;
      commitBlocksWithUndo(cloneBlocks(target.blocks), presetId);
      return true;
    },
    [commitBlocksWithUndo]
  );

  const savePreset = useCallback((name, description = '') => {
    const trimmed = String(name || '').trim();
    if (!trimmed) return null;
    const newPreset = {
      id: makeId('preset'),
      name: trimmed,
      description: String(description || 'Saved weekly timetable preset.').trim(),
      isBuiltin: false,
      createdAt: new Date().toISOString(),
      blocks: cloneBlocks(stateRef.current.blocks),
    };
    setPresets((prev) => {
      const next = [...prev, newPreset];
      saveStateSlice('presets', next);
      return next;
    });
    setActivePresetId(newPreset.id);
    saveStateSlice('activePresetId', newPreset.id);
    return newPreset;
  }, []);

  const deletePreset = useCallback((presetId) => {
    setPresets((prev) => {
      const target = prev.find((p) => p.id === presetId);
      if (!target || target.isBuiltin) return prev;
      const next = prev.filter((p) => p.id !== presetId);
      saveStateSlice('presets', next);
      return next;
    });
    setActivePresetId((prev) => {
      if (prev === presetId) {
        saveStateSlice('activePresetId', null);
        return null;
      }
      return prev;
    });
  }, []);

  const resetDefaultTimetable = useCallback(() => {
    commitBlocksWithUndo(createDefaultBlocks(), 'preset-standard');
  }, [commitBlocksWithUndo]);

  // ---------------------------------------------------------------------------
  // Task Actions
  // ---------------------------------------------------------------------------
  const normalizeTaskInput = (raw) => {
    const status = raw.status || 'todo';
    return {
      id: raw.id || makeId('task'),
      title: String(raw.title || 'Untitled Task').trim(),
      description: String(raw.description || '').trim(),
      categorySlug: raw.categorySlug || 'study',
      status,
      priority: raw.priority || 'medium',
      estimateMinutes: Math.max(15, Number(raw.estimateMinutes) || 60),
      dueDate: raw.dueDate || null,
      scheduledDay:
        raw.scheduledDay !== undefined && raw.scheduledDay !== null
          ? Number(raw.scheduledDay)
          : null,
      scheduledSlot:
        raw.scheduledSlot !== undefined && raw.scheduledSlot !== null
          ? Number(raw.scheduledSlot)
          : null,
      subtasks: Array.isArray(raw.subtasks) ? raw.subtasks : [],
      createdAt: raw.createdAt || new Date().toISOString(),
      completedAt: status === 'done' ? raw.completedAt || new Date().toISOString() : null,
    };
  };

  const addTask = useCallback(
    (taskInput) => {
      ensureCategoriesFromItems([taskInput]);
      const created = normalizeTaskInput(taskInput || {});
      setTasks((prev) => {
        const next = [created, ...prev];
        saveStateSlice('tasks', next);
        return next;
      });
      return created;
    },
    [ensureCategoriesFromItems]
  );

  const addMultipleTasks = useCallback(
    (taskList = []) => {
      if (!Array.isArray(taskList) || taskList.length === 0) return [];
      ensureCategoriesFromItems(taskList);
      const created = taskList.map((item) => normalizeTaskInput(item));
      setTasks((prev) => {
        const next = [...created, ...prev];
        saveStateSlice('tasks', next);
        return next;
      });
      return created;
    },
    [ensureCategoriesFromItems]
  );

  const updateTask = useCallback((id, patch) => {
    setTasks((prev) => {
      const next = prev.map((t) => {
        if (t.id !== id) return t;
        const merged = { ...t, ...patch, id: t.id };
        if (patch.status === 'done' && t.status !== 'done') {
          merged.completedAt = new Date().toISOString();
        } else if (patch.status && patch.status !== 'done') {
          merged.completedAt = null;
        }
        return merged;
      });
      saveStateSlice('tasks', next);
      return next;
    });
  }, []);

  const toggleTaskDone = useCallback((id) => {
    setTasks((prev) => {
      const next = prev.map((t) => {
        if (t.id !== id) return t;
        const nextStatus = t.status === 'done' ? 'todo' : 'done';
        return {
          ...t,
          status: nextStatus,
          completedAt: nextStatus === 'done' ? new Date().toISOString() : null,
        };
      });
      saveStateSlice('tasks', next);
      return next;
    });
  }, []);

  const deleteTask = useCallback((id) => {
    setTasks((prev) => {
      const next = prev.filter((t) => t.id !== id);
      saveStateSlice('tasks', next);
      return next;
    });
  }, []);

  // ---------------------------------------------------------------------------
  // Focus Timer & Session Logging
  // ---------------------------------------------------------------------------
  const startTimer = useCallback(
    (opts = {}) => {
      const curSettings = stateRef.current.settings;
      const liveInfo = getCurrentBlockInfo(stateRef.current.blocks, new Date());
      const mode = opts.mode || 'pomodoro';

      let targetMinutes;
      if (mode === 'stopwatch') {
        targetMinutes = 0;
      } else if (typeof opts.durationMinutes === 'number' && opts.durationMinutes > 0) {
        targetMinutes = opts.durationMinutes;
      } else if (mode === 'block') {
        targetMinutes =
          liveInfo.minutesRemaining > 0
            ? liveInfo.minutesRemaining
            : liveInfo.currentBlock?.durationMinutes || 60;
      } else {
        targetMinutes = curSettings.pomodoroWorkMin || 50;
      }

      const targetSeconds = Math.round(targetMinutes * 60);
      const catSlug = opts.categorySlug || liveInfo.currentBlock?.categorySlug || 'study';
      setTimer({
        running: true,
        mode,
        secondsLeft: targetSeconds,
        elapsedSeconds: 0,
        targetSeconds,
        categorySlug: catSlug,
        blockId:
          opts.blockId !== undefined ? opts.blockId : liveInfo.currentBlock?.id || null,
        taskId: opts.taskId !== undefined ? opts.taskId : null,
      });

      if (mode !== 'stopwatch' && targetSeconds > 0 && curSettings.notificationsEnabled) {
        const cat = getCategoryBySlug(catSlug, stateRef.current.categories);
        scheduleTimerCompletionNotification(targetSeconds, cat.name).catch(() => {});
      }
    },
    []
  );

  const pauseTimer = useCallback(() => {
    setTimer((prev) => ({ ...prev, running: false }));
    cancelTimerCompletionNotification().catch(() => {});
  }, []);

  const resumeTimer = useCallback(() => {
    let notifySeconds = 0;
    let notifyCatSlug = 'study';
    setTimer((prev) => {
      const nextSeconds =
        prev.mode !== 'stopwatch' && prev.secondsLeft <= 0
          ? prev.targetSeconds
          : prev.secondsLeft;
      if (
        prev.mode !== 'stopwatch' &&
        nextSeconds > 0 &&
        stateRef.current.settings.notificationsEnabled
      ) {
        notifySeconds = nextSeconds;
        notifyCatSlug = prev.categorySlug;
      }
      if (prev.mode !== 'stopwatch' && prev.secondsLeft <= 0) {
        return {
          ...prev,
          secondsLeft: prev.targetSeconds,
          elapsedSeconds: 0,
          running: true,
        };
      }
      return { ...prev, running: true };
    });
    if (notifySeconds > 0) {
      const cat = getCategoryBySlug(notifyCatSlug, stateRef.current.categories);
      scheduleTimerCompletionNotification(notifySeconds, cat.name).catch(() => {});
    }
  }, []);

  const resetTimer = useCallback(() => {
    setTimer((prev) => ({
      ...prev,
      running: false,
      secondsLeft: prev.mode === 'stopwatch' ? 0 : prev.targetSeconds,
      elapsedSeconds: 0,
    }));
    cancelTimerCompletionNotification().catch(() => {});
  }, []);

  const switchTimerMode = useCallback((mode) => {
    const curSettings = stateRef.current.settings;
    const liveInfo = getCurrentBlockInfo(stateRef.current.blocks, new Date());
    let targetSeconds = 0;
    if (mode === 'block') {
      const mins =
        liveInfo.minutesRemaining > 0
          ? liveInfo.minutesRemaining
          : liveInfo.currentBlock?.durationMinutes || 60;
      targetSeconds = mins * 60;
    } else if (mode === 'pomodoro') {
      targetSeconds = (curSettings.pomodoroWorkMin || 50) * 60;
    }

    setTimer((prev) => ({
      ...prev,
      running: false,
      mode,
      targetSeconds,
      secondsLeft: targetSeconds,
      elapsedSeconds: 0,
      categorySlug:
        mode === 'block' && liveInfo.currentBlock
          ? liveInfo.currentBlock.categorySlug
          : prev.categorySlug,
      blockId:
        mode === 'block' && liveInfo.currentBlock
          ? liveInfo.currentBlock.id
          : prev.blockId,
    }));
  }, []);

  const logFocusSession = useCallback(
    ({
      categorySlug = 'study',
      blockId = null,
      taskId = null,
      mode = 'pomodoro',
      durationMinutes = 25,
      focusRating = 4,
      notes = '',
    } = {}) => {
      const safeDuration = Math.max(1, Math.round(Number(durationMinutes) || 1));
      const safeRating = Math.max(1, Math.min(5, Math.round(Number(focusRating) || 4)));
      const endedAt = new Date();
      const startedAt = new Date(endedAt.getTime() - safeDuration * 60 * 1000);

      const session = {
        id: makeId('sess'),
        categorySlug,
        blockId,
        taskId,
        mode,
        startedAt: startedAt.toISOString(),
        endedAt: endedAt.toISOString(),
        durationMinutes: safeDuration,
        focusRating: safeRating,
        notes: String(notes || '').trim(),
      };

      setSessions((prev) => {
        const next = [session, ...prev];
        saveStateSlice('sessions', next);
        return next;
      });
      return session;
    },
    []
  );

  const deleteSession = useCallback((id) => {
    setSessions((prev) => {
      const next = prev.filter((s) => s.id !== id);
      saveStateSlice('sessions', next);
      return next;
    });
  }, []);

  // ---------------------------------------------------------------------------
  // Check-ins & Settings
  // ---------------------------------------------------------------------------
  const saveCheckin = useCallback((date, patch) => {
    const dateKey = date || getTodayDateKey();
    let saved = null;
    setCheckins((prev) => {
      const existingIdx = prev.findIndex((c) => c.date === dateKey);
      const base =
        existingIdx >= 0
          ? prev[existingIdx]
          : {
              date: dateKey,
              energy: 3,
              mood: 3,
              topPriority: '',
              wins: '',
              blockers: '',
              reflection: '',
            };
      saved = { ...base, ...patch, date: dateKey };
      const next =
        existingIdx >= 0
          ? prev.map((c, idx) => (idx === existingIdx ? saved : c))
          : [saved, ...prev].sort((a, b) => b.date.localeCompare(a.date));
      saveStateSlice('checkins', next);
      return next;
    });
    return saved;
  }, []);

  const updateSettings = useCallback((patch) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveStateSlice('settings', next);
      return next;
    });
  }, []);

  const testApiKey = useCallback(async (apiKeyOverride, modelOverride) => {
    const cur = stateRef.current.settings;
    const key = apiKeyOverride !== undefined ? apiKeyOverride : cur.apiKey;
    const model = modelOverride || cur.model || 'gemma-4-26b-a4b-it';
    return testGoogleAIStudioKey(key, model);
  }, []);

  // ---------------------------------------------------------------------------
  // Voice & Google AI Studio Gemma Command Pipeline
  // ---------------------------------------------------------------------------
  const appendAiRun = useCallback((run) => {
    setAiRuns((prev) => {
      const next = [run, ...prev].slice(0, MAX_AI_RUNS);
      saveStateSlice('aiRuns', next);
      return next;
    });
  }, []);

  const runVoiceTextCommand = useCallback(
    async (transcript) => {
      const cur = stateRef.current;
      const result = await processVoiceCommand({
        transcript,
        blocks: cur.blocks,
        tasks: cur.tasks,
        sessions: cur.sessions,
        checkins: cur.checkins,
        settings: cur.settings,
      });

      appendAiRun({
        id: makeId('ai'),
        input: result.transcript || String(transcript || '').trim(),
        intent: result.intent,
        usedLlm: Boolean(result.usedLlm),
        model: result.model || 'local-offline',
        latencyMs: result.latencyMs || 0,
        summary: result.summary || '',
        createdAt: new Date().toISOString(),
      });

      if (cur.settings.speakReplies && result.spokenReply) {
        speakReply(result.spokenReply, {
          apiKey: cur.settings.apiKey,
          voiceName: cur.settings.voiceName,
          ttsModel: cur.settings.ttsModel,
        });
      }

      return result;
    },
    [appendAiRun]
  );

  const runVoiceAudioCommand = useCallback(
    async (audioBase64, mimeType = 'audio/mp4') => {
      const curSettings = stateRef.current.settings;
      if (!String(curSettings.apiKey || '').trim()) {
        const message =
          'Add your Google AI Studio API key in Settings to transcribe native voice recordings — or type / dictate using the command bar below for instant 100% offline commands.';
        const offlineNotice = {
          intent: 'query',
          usedLlm: false,
          model: 'local-offline',
          latencyMs: 1,
          transcript: '',
          spokenReply: message,
          summary: 'API key required for native audio transcription (offline command bar works anytime).',
          requiresConfirmation: false,
          needsApiKey: true,
        };
        if (curSettings.speakReplies) {
          speakReply(message, {
            apiKey: curSettings.apiKey,
            voiceName: curSettings.voiceName,
            ttsModel: curSettings.ttsModel,
          });
        }
        return offlineNotice;
      }

      const stt = await transcribeAudioWithAIStudio({
        apiKey: curSettings.apiKey,
        audioBase64,
        mimeType,
        sttModel: curSettings.sttModel || 'gemini-3.8-flash',
      });

      const result = await runVoiceTextCommand(stt.transcript);
      return {
        ...result,
        sttLatencyMs: stt.latencyMs,
      };
    },
    [runVoiceTextCommand]
  );

  const importTimetableFile = useCallback(
    async (pickedFile) => {
      const cur = stateRef.current;
      const fileName = pickedFile?.name || 'timetable';
      const mimeType = pickedFile?.mimeType || '';
      const textContent = pickedFile?.textContent || '';
      const base64 = textContent ? '' : await readPickedFileBase64(pickedFile);

      const result = await importTimetableFromDocument({
        fileName,
        mimeType,
        base64,
        textContent,
        blocks: cur.blocks,
        settings: cur.settings,
      });

      appendAiRun({
        id: makeId('ai'),
        input: `Import ${fileName}`,
        intent: result.intent,
        usedLlm: Boolean(result.usedLlm),
        model: result.model || 'local-offline',
        latencyMs: result.latencyMs || 0,
        summary: result.summary || '',
        createdAt: new Date().toISOString(),
      });

      if (cur.settings.speakReplies && result.spokenReply) {
        speakReply(result.spokenReply, {
          apiKey: cur.settings.apiKey,
          voiceName: cur.settings.voiceName,
          ttsModel: cur.settings.ttsModel,
        });
      }

      return result;
    },
    [appendAiRun]
  );

  const executeCommandResult = useCallback(
    (result) => {
      if (!result || typeof result !== 'object') {
        return 'No action to apply.';
      }

      let confirmation = result.summary || 'Done.';

      switch (result.intent) {
        case 'rebalance_kitchen': {
          const count = applyBlockChanges(result.proposedChanges || [], result.summary);
          if (Array.isArray(result.proposedFlexDays)) {
            setFlexDays(result.proposedFlexDays);
          }
          confirmation =
            count > 0
              ? `Updated ${count} timetable block${count === 1 ? '' : 's'}. You can undo anytime.`
              : 'No timetable changes were applied.';
          break;
        }
        case 'set_flex_days': {
          const days = Array.isArray(result.proposedFlexDays) ? result.proposedFlexDays : [];
          setFlexDays(days);
          confirmation =
            days.length > 0
              ? `Updated Flex Days (${days.map((d) => ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][d]).join(', ')}).`
              : 'Cleared all Flex Days.';
          break;
        }
        case 'update_notifications': {
          const patch = result.notificationPatch || {};
          if (Array.isArray(patch.notifyCategories) && patch.notifyCategories.length > 0) {
            ensureCategoriesFromItems(patch.notifyCategories);
          }
          updateSettings(patch);
          confirmation = result.summary || 'Updated notification settings.';
          break;
        }
        case 'add_tasks': {
          const created = addMultipleTasks(result.proposedTasks || []);
          confirmation =
            created.length > 0
              ? `Added ${created.length} task${created.length === 1 ? '' : 's'} to your list.`
              : 'No tasks were added.';
          break;
        }
        case 'start_timer': {
          const ta = result.timerAction || {};
          let matchedTaskId = null;
          if (ta.taskTitle) {
            const needle = ta.taskTitle.toLowerCase();
            const hit = stateRef.current.tasks.find(
              (t) => t.status !== 'done' && t.title.toLowerCase().includes(needle)
            );
            if (hit) matchedTaskId = hit.id;
          }
          startTimer({
            mode: ta.mode || 'pomodoro',
            durationMinutes: ta.durationMinutes || 50,
            categorySlug: ta.categorySlug || 'study',
            taskId: matchedTaskId,
          });
          setActiveTab('focus');
          confirmation = `Started ${ta.durationMinutes || 50}-minute ${ta.mode || 'pomodoro'} focus timer.`;
          break;
        }
        case 'log_session': {
          const sa = result.sessionAction || {};
          const logged = logFocusSession({
            categorySlug: sa.categorySlug || 'study',
            durationMinutes: sa.durationMinutes || 45,
            focusRating: sa.focusRating || 4,
            notes: sa.notes || '',
            mode: 'block',
          });
          confirmation = `Logged ${logged.durationMinutes}m focus session (${logged.focusRating}/5).`;
          break;
        }
        case 'swap_blocks': {
          const sw = result.swapAction;
          if (sw?.blockAId && sw?.blockBId) {
            swapBlocks(sw.blockAId, sw.blockBId);
            confirmation = sw.summary || 'Swapped the two timetable blocks.';
          } else {
            confirmation = 'Could not swap blocks — missing block references.';
          }
          break;
        }
        default: {
          confirmation = result.spokenReply || result.summary || 'Done.';
          break;
        }
      }

      if (stateRef.current.settings.speakReplies && confirmation) {
        const s = stateRef.current.settings;
        speakReply(confirmation, {
          apiKey: s.apiKey,
          voiceName: s.voiceName,
          ttsModel: s.ttsModel,
        });
      }
      return confirmation;
    },
    [applyBlockChanges, addMultipleTasks, startTimer, logFocusSession, swapBlocks]
  );

  const setFlexDays = useCallback(
    (dayIndices = []) => {
      const unique = Array.from(
        new Set(
          (Array.isArray(dayIndices) ? dayIndices : [])
            .map((d) => Number(d))
            .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
        )
      ).sort((a, b) => a - b);
      const flexSet = new Set(unique);
      setSettings((prev) => {
        const next = { ...prev, flexDays: unique, kitchenDays: unique };
        saveStateSlice('settings', next);
        return next;
      });
      setBlocks((prev) => {
        const next = prev.map((b) => ({ ...b, isFlexible: flexSet.has(b.dayOfWeek) }));
        saveStateSlice('blocks', next);
        return next;
      });
      return unique;
    },
    []
  );

  const toggleFlexDay = useCallback(
    (dayIndex) => {
      const current = Array.isArray(stateRef.current.settings?.flexDays)
        ? stateRef.current.settings.flexDays
        : [];
      const exists = current.includes(dayIndex);
      const next = exists
        ? current.filter((d) => d !== dayIndex)
        : [...current, dayIndex];
      return setFlexDays(next);
    },
    [setFlexDays]
  );

  const applySyncedWorkspace = useCallback(
    (decoded) => {
      if (!decoded || !decoded.ok) return { blockCount: 0, taskCount: 0 };
      if (Array.isArray(decoded.categories) && decoded.categories.length > 0) {
        ensureCategoriesFromItems(decoded.categories);
      }
      if (Array.isArray(decoded.blocks) && decoded.blocks.length > 0) {
        ensureCategoriesFromItems(decoded.blocks);
        commitBlocksWithUndo(decoded.blocks, null);
      }
      let addedTasks = 0;
      if (Array.isArray(decoded.tasks) && decoded.tasks.length > 0) {
        ensureCategoriesFromItems(decoded.tasks);
        setTasks((prev) => {
          const existingTitles = new Set(
            prev.map((t) => String(t.title || '').trim().toLowerCase())
          );
          const fresh = decoded.tasks.filter(
            (t) => !existingTitles.has(String(t.title || '').trim().toLowerCase())
          );
          addedTasks = fresh.length;
          const next = [...fresh, ...prev];
          saveStateSlice('tasks', next);
          return next;
        });
      }
      if (decoded.settingsPatch && Object.keys(decoded.settingsPatch).length > 0) {
        updateSettings(decoded.settingsPatch);
      }
      return {
        blockCount: decoded.summary?.blockCount || 0,
        taskCount: addedTasks,
      };
    },
    [commitBlocksWithUndo, ensureCategoriesFromItems, updateSettings]
  );

  const value = useMemo(
    () => ({
      // State
      ready,
      blocks,
      tasks,
      categories,
      sessions,
      checkins,
      presets,
      activePresetId,
      settings,
      aiRuns,
      canUndo: undoStack.length > 0,
      activeTab,
      timer,
      currentBlockInfo,
      analytics,

      // Navigation
      setActiveTab,

      // Timetable actions
      addCustomBlock,
      updateBlock,
      deleteBlock,
      swapBlocks,
      applyBlockChanges,
      undoBlockChanges,
      applyPreset,
      savePreset,
      deletePreset,
      resetDefaultTimetable,

      // Category & Flex Day actions
      ensureCategory,
      setFlexDays,
      toggleFlexDay,

      // Task actions
      addTask,
      addMultipleTasks,
      updateTask,
      toggleTaskDone,
      deleteTask,

      // Focus Timer & Sessions
      startTimer,
      pauseTimer,
      resumeTimer,
      resetTimer,
      switchTimerMode,
      logFocusSession,
      deleteSession,

      // Check-in & Settings & Notifications
      saveCheckin,
      updateSettings,
      testApiKey,
      enableNotificationsAndSync: async () => {
        const perm = await requestNotificationPermissions();
        if (perm.granted) {
          updateSettings({ notificationsEnabled: true });
          const res = await syncWeeklyScheduleNotifications(
            stateRef.current.blocks,
            { ...stateRef.current.settings, notificationsEnabled: true }
          );
          return { granted: true, scheduled: res.scheduled };
        }
        updateSettings({ notificationsEnabled: false });
        return { granted: false, scheduled: 0, status: perm.status };
      },
      sendTestNotification,

      // Voice / Gemma / Document Import
      runVoiceTextCommand,
      runVoiceAudioCommand,
      importTimetableFile,
      applySyncedWorkspace,
      executeCommandResult,
    }),
    [
      ready,
      blocks,
      tasks,
      categories,
      sessions,
      checkins,
      presets,
      activePresetId,
      settings,
      aiRuns,
      undoStack.length,
      activeTab,
      timer,
      currentBlockInfo,
      analytics,
      ensureCategory,
      setFlexDays,
      toggleFlexDay,
      addCustomBlock,
      updateBlock,
      deleteBlock,
      swapBlocks,
      applyBlockChanges,
      undoBlockChanges,
      applyPreset,
      savePreset,
      deletePreset,
      resetDefaultTimetable,
      addTask,
      addMultipleTasks,
      updateTask,
      toggleTaskDone,
      deleteTask,
      startTimer,
      pauseTimer,
      resumeTimer,
      resetTimer,
      switchTimerMode,
      logFocusSession,
      deleteSession,
      saveCheckin,
      updateSettings,
      testApiKey,
      runVoiceTextCommand,
      runVoiceAudioCommand,
      importTimetableFile,
      applySyncedWorkspace,
      executeCommandResult,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp must be used inside an AppProvider');
  }
  return ctx;
}
