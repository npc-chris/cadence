/**
 * Local persistence layer for Cadence Mobile.
 * Uses AsyncStorage for structured app state and expo-secure-store on native
 * (with seamless AsyncStorage fallback on Web) for the Google AI Studio API key.
 */

import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';

export const STORAGE_KEYS = {
  blocks: 'cadence.v1.blocks',
  tasks: 'cadence.v1.tasks',
  sessions: 'cadence.v1.sessions',
  checkins: 'cadence.v1.checkins',
  presets: 'cadence.v1.presets',
  activePresetId: 'cadence.v1.activePresetId',
  settings: 'cadence.v1.settings',
  aiRuns: 'cadence.v1.aiRuns',
  undoStack: 'cadence.v1.undoStack',
  apiKey: 'cadence_v1_google_ai_studio_key',
};

let secureStoreAvailableCache = null;

async function canUseSecureStore() {
  if (Platform.OS === 'web') return false;
  if (secureStoreAvailableCache !== null) return secureStoreAvailableCache;
  try {
    if (typeof SecureStore.isAvailableAsync === 'function') {
      secureStoreAvailableCache = await SecureStore.isAvailableAsync();
    } else {
      secureStoreAvailableCache =
        typeof SecureStore.getItemAsync === 'function' &&
        typeof SecureStore.setItemAsync === 'function';
    }
  } catch {
    secureStoreAvailableCache = false;
  }
  return secureStoreAvailableCache;
}

/**
 * Load the Google AI Studio API key from SecureStore (native) or AsyncStorage (web/fallback).
 */
export async function loadApiKey() {
  const useSecure = await canUseSecureStore();
  if (useSecure) {
    try {
      const value = await SecureStore.getItemAsync(STORAGE_KEYS.apiKey);
      if (typeof value === 'string') return value;
    } catch {
      // Fall through to AsyncStorage fallback
    }
  }
  try {
    const fallback = await AsyncStorage.getItem(STORAGE_KEYS.apiKey);
    return typeof fallback === 'string' ? fallback : '';
  } catch {
    return '';
  }
}

/**
 * Persist the Google AI Studio API key securely.
 */
export async function saveApiKey(apiKey) {
  const cleaned = String(apiKey || '').trim();
  const useSecure = await canUseSecureStore();
  if (useSecure) {
    try {
      if (!cleaned) {
        await SecureStore.deleteItemAsync(STORAGE_KEYS.apiKey);
      } else {
        await SecureStore.setItemAsync(STORAGE_KEYS.apiKey, cleaned);
      }
      // Ensure no stale plaintext copy remains in AsyncStorage on native
      try {
        await AsyncStorage.removeItem(STORAGE_KEYS.apiKey);
      } catch {
        // Ignore cleanup failure
      }
      return true;
    } catch {
      // Fall through to AsyncStorage fallback
    }
  }
  try {
    if (!cleaned) {
      await AsyncStorage.removeItem(STORAGE_KEYS.apiKey);
    } else {
      await AsyncStorage.setItem(STORAGE_KEYS.apiKey, cleaned);
    }
    return true;
  } catch {
    return false;
  }
}

function safeJsonParse(raw, fallback = null) {
  if (typeof raw !== 'string' || !raw.length) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

/**
 * Persist a single top-level state slice into AsyncStorage.
 * For `settings`, strips `apiKey` before saving to AsyncStorage and stores it via `saveApiKey`.
 */
export async function saveStateSlice(sliceName, value) {
  const storageKey = STORAGE_KEYS[sliceName];
  if (!storageKey) return false;

  if (sliceName === 'settings' && value && typeof value === 'object') {
    const { apiKey = '', ...restSettings } = value;
    await saveApiKey(apiKey);
    try {
      await AsyncStorage.setItem(storageKey, JSON.stringify(restSettings));
      return true;
    } catch {
      return false;
    }
  }

  try {
    await AsyncStorage.setItem(storageKey, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/**
 * Load all persisted state slices at startup in a single batched AsyncStorage read.
 */
export async function loadAppState() {
  const sliceNames = [
    'blocks',
    'tasks',
    'sessions',
    'checkins',
    'presets',
    'activePresetId',
    'settings',
    'aiRuns',
    'undoStack',
  ];
  const keys = sliceNames.map((name) => STORAGE_KEYS[name]);

  let pairs = [];
  try {
    pairs = await AsyncStorage.multiGet(keys);
  } catch {
    pairs = [];
  }

  const byKey = new Map(pairs);
  const apiKey = await loadApiKey();

  const rawSettings = safeJsonParse(byKey.get(STORAGE_KEYS.settings), null);
  const settings = rawSettings && typeof rawSettings === 'object'
    ? { ...rawSettings, apiKey }
    : apiKey
      ? { apiKey }
      : null;

  return {
    blocks: safeJsonParse(byKey.get(STORAGE_KEYS.blocks), null),
    tasks: safeJsonParse(byKey.get(STORAGE_KEYS.tasks), null),
    sessions: safeJsonParse(byKey.get(STORAGE_KEYS.sessions), null),
    checkins: safeJsonParse(byKey.get(STORAGE_KEYS.checkins), null),
    presets: safeJsonParse(byKey.get(STORAGE_KEYS.presets), null),
    activePresetId: safeJsonParse(byKey.get(STORAGE_KEYS.activePresetId), null),
    settings,
    aiRuns: safeJsonParse(byKey.get(STORAGE_KEYS.aiRuns), null),
    undoStack: safeJsonParse(byKey.get(STORAGE_KEYS.undoStack), null),
  };
}

/**
 * Clear all Cadence persisted state (useful for factory reset / debugging).
 */
export async function clearAllStorage() {
  const keys = Object.values(STORAGE_KEYS);
  try {
    await AsyncStorage.multiRemove(keys);
  } catch {
    // Ignore
  }
  const useSecure = await canUseSecureStore();
  if (useSecure) {
    try {
      await SecureStore.deleteItemAsync(STORAGE_KEYS.apiKey);
    } catch {
      // Ignore
    }
  }
}
