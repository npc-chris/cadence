/**
 * Serverless Cross-Device QR Sync for Cadence (Web <-> Mobile).
 *
 * Compresses modified timetable blocks, tasks, and optional settings using
 * `fflate` deflate + base64url so an entire weekly schedule fits cleanly
 * inside a standard QR code or shareable URL (`?sync=...`).
 *
 * Pure ES6 JavaScript (zero React Native imports) so it runs identically in
 * Expo (iOS / Android / Web) and Node.js unit tests.
 */

import { deflateSync, inflateSync, strFromU8, strToU8 } from 'fflate';
import QRCode from 'qrcode';
import {
  SLOTS,
  createDefaultBlocks,
  parseTimeToMinutes,
  slugifyCategory,
} from '../data/seed.js';

export const DEFAULT_SYNC_BASE_URL =
  'https://cadence-app-liart.vercel.app';

const B64_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function bytesToBase64Url(bytes) {
  let out = '';
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < len ? bytes[i + 1] : 0;
    const b2 = i + 2 < len ? bytes[i + 2] : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    out += B64_CHARS[(triplet >> 18) & 0x3f];
    out += B64_CHARS[(triplet >> 12) & 0x3f];
    if (i + 1 < len) out += B64_CHARS[(triplet >> 6) & 0x3f];
    if (i + 2 < len) out += B64_CHARS[triplet & 0x3f];
  }
  return out.replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlToBytes(b64url) {
  let b64 = String(b64url || '')
    .trim()
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  while (b64.length % 4 !== 0) {
    b64 += '=';
  }
  const len = b64.length;
  if (!len) return new Uint8Array(0);
  const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  const outLen = Math.floor((len * 3) / 4) - pad;
  const bytes = new Uint8Array(outLen);
  const lookup = new Int16Array(128).fill(-1);
  for (let i = 0; i < B64_CHARS.length; i += 1) {
    lookup[B64_CHARS.charCodeAt(i)] = i;
  }

  let p = 0;
  for (let i = 0; i < len; i += 4) {
    const a = Math.max(0, lookup[b64.charCodeAt(i)] ?? 0);
    const b = Math.max(0, lookup[b64.charCodeAt(i + 1)] ?? 0);
    const c = Math.max(0, lookup[b64.charCodeAt(i + 2)] ?? 0);
    const d = Math.max(0, lookup[b64.charCodeAt(i + 3)] ?? 0);
    const triplet = (a << 18) | (b << 12) | (c << 6) | d;
    if (p < outLen) bytes[p++] = (triplet >> 16) & 0xff;
    if (p < outLen) bytes[p++] = (triplet >> 8) & 0xff;
    if (p < outLen) bytes[p++] = triplet & 0xff;
  }
  return bytes;
}

/**
 * Encode workspace state into a compact QR-ready string and shareable URL.
 */
export function encodeSyncPayload({
  blocks = [],
  tasks = [],
  categories = [],
  settings = {},
  includeApiKey = false,
  baseUrl = DEFAULT_SYNC_BASE_URL,
} = {}) {
  const compactBlocks = [];
  for (const blk of blocks) {
    if (!blk) continue;
    const isModified =
      blk.label !== 'Open' ||
      blk.categorySlug !== 'personal' ||
      Boolean(blk.notes) ||
      Boolean(blk.isKitchenOverride) ||
      typeof blk.slotIndex !== 'number';
    if (!isModified) continue;
    compactBlocks.push([
      blk.dayOfWeek,
      typeof blk.slotIndex === 'number' ? blk.slotIndex : null,
      blk.label,
      blk.categorySlug,
      blk.notes || '',
      blk.isFlexible ? 1 : 0,
      blk.isKitchenOverride ? 1 : 0,
      blk.startTime || null,
      blk.endTime || null,
    ]);
  }

  const compactCategories = (categories || [])
    .filter((c) => c && c.slug && c.slug !== 'personal')
    .slice(0, 40)
    .map((c) => [c.slug, c.name || c.slug, c.color || '']);

  const compactTasks = (tasks || []).slice(0, 40).map((t) => [
    String(t.title || '').slice(0, 120),
    t.categorySlug || 'study',
    t.status || 'todo',
    t.priority || 'medium',
    Number(t.estimateMinutes) || 60,
    t.dueDate || null,
    typeof t.scheduledDay === 'number' ? t.scheduledDay : null,
    typeof t.scheduledSlot === 'number' ? t.scheduledSlot : null,
  ]);

  const compactSettings = {
    model: settings.model || 'gemma-4-26b-a4b-it',
    voiceName: settings.voiceName || 'Kore',
    pomodoroWorkMin: Number(settings.pomodoroWorkMin) || 50,
    pomodoroBreakMin: Number(settings.pomodoroBreakMin) || 10,
    notificationsEnabled: settings.notificationsEnabled !== false,
    notifyLeadMinutes: Number(settings.notifyLeadMinutes ?? 5),
    notifyScope: settings.notifyScope || 'focus',
  };
  if (includeApiKey && settings.apiKey) {
    compactSettings.apiKey = String(settings.apiKey).trim();
  }

  const payload = {
    v: 1,
    t: Date.now(),
    b: compactBlocks,
    k: compactTasks,
    c: compactCategories,
    s: compactSettings,
  };

  const rawJson = JSON.stringify(payload);
  const compressed = deflateSync(strToU8(rawJson), { level: 9 });
  const token = bytesToBase64Url(compressed);
  const cleanBase = String(baseUrl || DEFAULT_SYNC_BASE_URL).replace(/\/+$/, '');
  const url = `${cleanBase}/?sync=${token}`;
  const code = `CADENCE1:${token}`;

  return {
    token,
    code,
    url,
    byteLength: url.length,
    blockCount: compactBlocks.length,
    taskCount: compactTasks.length,
    includesApiKey: Boolean(compactSettings.apiKey),
  };
}

function extractTokenFromInput(rawInput) {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) {
    throw new Error('No sync code or QR data provided');
  }
  if (trimmed.startsWith('CADENCE1:')) {
    return trimmed.slice('CADENCE1:'.length).trim();
  }
  // Check URL query params (?sync=... or ?d=...)
  const syncMatch = trimmed.match(/[?&](?:sync|d)=([A-Za-z0-9\-_]+)/);
  if (syncMatch && syncMatch[1]) {
    return syncMatch[1];
  }
  return trimmed;
}

/**
 * Decode a scanned QR URL, `CADENCE1:` string, or raw token into validated
 * timetable blocks, tasks, and settings patch.
 */
export function decodeSyncPayload(rawInput) {
  const token = extractTokenFromInput(rawInput);
  const compressed = base64UrlToBytes(token);
  if (!compressed.length) {
    throw new Error('Invalid sync token');
  }

  let parsed;
  try {
    const jsonStr = strFromU8(inflateSync(compressed));
    parsed = JSON.parse(jsonStr);
  } catch {
    throw new Error('Could not decode Cadence sync data. Check that the QR code is complete.');
  }

  if (!parsed || parsed.v !== 1) {
    throw new Error('Unsupported Cadence sync version');
  }

  const baseBlocks = createDefaultBlocks();
  const blockMap = new Map(
    baseBlocks.map((b) => [`${b.dayOfWeek}-${b.slotIndex}`, b])
  );

  let appliedBlockCount = 0;
  const extraCustomBlocks = [];
  if (Array.isArray(parsed.b)) {
    parsed.b.forEach((row, rowIdx) => {
      if (!Array.isArray(row) || row.length < 4) return;
      const dayOfWeek = Number(row[0]);
      if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) return;
      const rawSlot = row[1];
      const slotIndex =
        rawSlot !== null && rawSlot !== undefined && Number.isInteger(Number(rawSlot))
          ? Number(rawSlot)
          : null;
      const rawSlug = String(row[3] || '').trim();
      const slug = rawSlug ? slugifyCategory(rawSlug) : 'personal';
      const label = String(row[2] || 'Open').slice(0, 80);
      const notes = String(row[4] || '').slice(0, 200);
      const isFlexible = row[5] !== undefined ? Boolean(row[5]) : false;
      const isKitchenOverride = row[6] !== undefined ? Boolean(row[6]) : false;
      const startTime = typeof row[7] === 'string' && row[7] ? row[7] : null;
      const endTime = typeof row[8] === 'string' && row[8] ? row[8] : null;

      const canonicalSlot =
        slotIndex !== null && slotIndex >= 0 && slotIndex <= 11 ? SLOTS[slotIndex] : null;
      const isExactCanonical =
        canonicalSlot &&
        (!startTime || startTime === canonicalSlot.startTime) &&
        (!endTime || endTime === canonicalSlot.endTime);

      if (isExactCanonical) {
        const existing = blockMap.get(`${dayOfWeek}-${slotIndex}`);
        if (!existing) return;
        existing.label = label;
        existing.categorySlug = slug;
        existing.notes = notes;
        if (row[5] !== undefined) existing.isFlexible = isFlexible;
        if (row[6] !== undefined) existing.isKitchenOverride = isKitchenOverride;
        appliedBlockCount += 1;
      } else if (startTime && endTime) {
        const dur = Math.max(15, parseTimeToMinutes(endTime) - parseTimeToMinutes(startTime));
        if (canonicalSlot) {
          blockMap.delete(`${dayOfWeek}-${slotIndex}`);
        }
        extraCustomBlocks.push({
          id: `sync-blk-${dayOfWeek}-${startTime.replace(':', '')}-${rowIdx}`,
          dayOfWeek,
          slotIndex,
          startTime,
          endTime,
          durationMinutes: dur,
          label,
          categorySlug: slug,
          notes,
          isFlexible,
          isKitchenOverride,
        });
        appliedBlockCount += 1;
      }
    });
  }

  const tasks = [];
  if (Array.isArray(parsed.k)) {
    parsed.k.forEach((row, idx) => {
      if (!Array.isArray(row) || !row[0]) return;
      const rawSlug = String(row[1] || '').trim();
      const slug = rawSlug ? slugifyCategory(rawSlug) : 'study';
      const status = ['todo', 'in_progress', 'done'].includes(row[2])
        ? row[2]
        : 'todo';
      const priority = ['low', 'medium', 'high', 'urgent'].includes(row[3])
        ? row[3]
        : 'medium';
      tasks.push({
        id: `sync-task-${Date.now().toString(36)}-${idx}`,
        title: String(row[0]).slice(0, 120),
        description: '',
        categorySlug: slug,
        status,
        priority,
        estimateMinutes: Math.max(5, Number(row[4]) || 60),
        dueDate: row[5] || null,
        scheduledDay: typeof row[6] === 'number' ? row[6] : null,
        scheduledSlot: typeof row[7] === 'number' ? row[7] : null,
        subtasks: [],
        createdAt: new Date().toISOString(),
        completedAt: status === 'done' ? new Date().toISOString() : null,
      });
    });
  }

  const settingsPatch = {};
  if (parsed.s && typeof parsed.s === 'object') {
    if (parsed.s.model) settingsPatch.model = String(parsed.s.model);
    if (parsed.s.voiceName) settingsPatch.voiceName = String(parsed.s.voiceName);
    if (parsed.s.pomodoroWorkMin) {
      settingsPatch.pomodoroWorkMin = Number(parsed.s.pomodoroWorkMin);
    }
    if (parsed.s.pomodoroBreakMin) {
      settingsPatch.pomodoroBreakMin = Number(parsed.s.pomodoroBreakMin);
    }
    if (typeof parsed.s.notificationsEnabled === 'boolean') {
      settingsPatch.notificationsEnabled = parsed.s.notificationsEnabled;
    }
    if (parsed.s.notifyLeadMinutes !== undefined) {
      settingsPatch.notifyLeadMinutes = Number(parsed.s.notifyLeadMinutes);
    }
    if (parsed.s.notifyScope) {
      settingsPatch.notifyScope = String(parsed.s.notifyScope);
    }
    if (parsed.s.apiKey) {
      settingsPatch.apiKey = String(parsed.s.apiKey).trim();
    }
  }

  const decodedCategories = [];
  if (Array.isArray(parsed.c)) {
    parsed.c.forEach((row) => {
      if (!Array.isArray(row) || !row[0]) return;
      decodedCategories.push({
        newCategorySlug: slugifyCategory(row[0]),
        newCategoryName: String(row[1] || row[0]).slice(0, 48),
        color: row[2] || null,
      });
    });
  }

  const allBlocks = [...Array.from(blockMap.values()), ...extraCustomBlocks];

  return {
    ok: true,
    blocks: allBlocks,
    tasks,
    categories: decodedCategories,
    settingsPatch,
    summary: {
      blockCount: appliedBlockCount,
      taskCount: tasks.length,
      hasApiKey: Boolean(settingsPatch.apiKey),
      exportedAt: parsed.t ? new Date(parsed.t).toISOString() : null,
    },
  };
}

/**
 * Build a pure boolean matrix for rendering a crisp QR code on both Web & Native.
 */
export function generateQrMatrix(text) {
  const qr = QRCode.create(String(text || ''), {
    errorCorrectionLevel: 'M',
  });
  const size = qr.modules.size;
  const rows = [];
  for (let r = 0; r < size; r += 1) {
    const row = [];
    for (let c = 0; c < size; c += 1) {
      row.push(Boolean(qr.modules.get(r, c)));
    }
    rows.push(row);
  }
  return { size, rows };
}
