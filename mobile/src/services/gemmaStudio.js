/**
 * Wake-on-Demand Google AI Studio (Gemma 4 / Gemma 3 + Gemini STT) Engine
 * with deterministic offline voice command router fallback.
 *
 * Pure ES6 JavaScript (zero React Native imports) so it runs identically in
 * Expo (iOS / Android / Web) and Node.js unit tests.
 */

import {
  CATEGORIES,
  DAYS,
  SLOTS,
  computeAnalytics,
  formatCategoryDisplayName,
  getCadenceDayOfWeek,
  getCurrentBlockInfo,
  getTodayDateKey,
  slugifyCategory,
} from '../data/seed.js';

export const AI_STUDIO_BASE_URL =
  'https://generativelanguage.googleapis.com/v1beta/models';

export const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';

export function isGoogleAIStudioKey(apiKey) {
  return /^AIza/i.test(String(apiKey || '').trim());
}

const VALID_INTENTS = new Set([
  'rebalance_kitchen',
  'add_tasks',
  'start_timer',
  'log_session',
  'swap_blocks',
  'set_flex_days',
  'update_notifications',
  'daily_brief',
  'query',
]);

const VALID_PRIORITIES = new Set(['low', 'medium', 'high', 'urgent']);
const VALID_TIMER_MODES = new Set(['block', 'pomodoro', 'stopwatch']);

const PROTECTED_CATEGORIES = new Set([
  'fyp',
  'dfn-dev',
  'dfn-founder',
  'study',
  'asc',
  'career',
  'competitions',
]);

const DAY_NAME_MAP = {
  mon: 0,
  monday: 0,
  tue: 1,
  tues: 1,
  tuesday: 1,
  wed: 2,
  wednesday: 2,
  thu: 3,
  thur: 3,
  thurs: 3,
  thursday: 3,
  fri: 4,
  friday: 4,
  sat: 5,
  saturday: 5,
  sun: 6,
  sunday: 6,
};

const CATEGORY_KEYWORDS = {
  'dfn-founder': [
    'founder', 'pitch', 'investor', 'strategy', 'roadmap', 'outreach',
    'marketing', 'brand', 'pricing', 'deck', 'vision', 'customers', 'users', 'gtm',
  ],
  'dfn-dev': [
    'dfn', 'dev', 'dev mode', 'code', 'coding', 'api', 'backend', 'frontend', 'bug',
    'fix', 'deploy', 'database', 'db', 'feature', 'refactor', 'test', 'pytest',
    'pr', 'git', 'endpoint', 'ui', 'build', 'ship',
  ],
  fyp: [
    'fyp', 'thesis', 'dissertation', 'chapter', 'literature', 'supervisor',
    'abstract', 'methodology', 'research', 'experiment', 'defense', 'report',
  ],
  study: [
    'study', 'exam', 'test prep', 'lecture', 'notes', 'revise', 'revision',
    'course', 'assignment', 'homework', 'quiz', 'algo', 'algorithm', 'algorithms', 'math', 'class',
  ],
  competitions: [
    'competition', 'competitions', 'comp', 'kaggle', 'hackathon', 'contest',
    'leetcode', 'icpc', 'submission', 'leaderboard', 'ctf', 'challenge', 'baseline',
  ],
  career: [
    'career', 'cv', 'resume', 'interview', 'apply', 'application', 'linkedin',
    'portfolio', 'internship', 'job', 'recruiter', 'networking',
  ],
  asc: [
    'asc', 'club', 'society', 'committee', 'executive', 'exco', 'event', 'meeting',
  ],
  reading: [
    'read', 'reading', 'book', 'paper', 'article', 'essay', 'blog',
  ],
  kitchen: [
    'kitchen', 'cook', 'cooking', 'meal prep', 'groceries', 'grocery', 'bake', 'dishes',
  ],
  buffer: [
    'buffer', 'catch up', 'catch-up', 'admin', 'errand', 'inbox', 'cleanup',
  ],
};

// ---------------------------------------------------------------------------
// JSON & validation helpers
// ---------------------------------------------------------------------------

export function extractJsonObject(rawText) {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) {
    throw new Error('Empty response from model');
  }

  let candidate = trimmed;
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    candidate = fenceMatch[1].trim();
  }

  try {
    const parsed = JSON.parse(candidate);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed;
    }
  } catch {
    // Fall through to outermost brace scan
  }

  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start !== -1 && end !== -1 && end > start) {
    const sliced = candidate.slice(start, end + 1);
    const parsed = JSON.parse(sliced);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed;
    }
  }

  throw new Error('Model response did not contain a valid JSON object');
}

function clampDay(val) {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  if (!Number.isInteger(n) || n < 0 || n > 6) return null;
  return n;
}

function clampSlot(val) {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  if (!Number.isInteger(n) || n < 0 || n > 11) return null;
  return n;
}

function validCategory(val, fallback = '') {
  const raw = String(val || '').trim();
  if (!raw) return fallback;
  return slugifyCategory(raw);
}

function validPriority(val, fallback = 'medium') {
  const p = String(val || '').trim().toLowerCase();
  return VALID_PRIORITIES.has(p) ? p : fallback;
}

function extractTextFromCandidate(payload) {
  const candidates = payload?.candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) return '';
  const parts = candidates[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .map((p) => (typeof p?.text === 'string' ? p.text : ''))
    .join('')
    .trim();
}

function nowMs() {
  return Date.now();
}

// ---------------------------------------------------------------------------
// Direct OpenRouter & Google AI Studio REST API calls (wake-on-demand only)
// ---------------------------------------------------------------------------

function extractOpenRouterText(payload) {
  const msg = payload?.choices?.[0]?.message?.content;
  if (typeof msg === 'string') return msg.trim();
  if (Array.isArray(msg)) {
    return msg
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .join('')
      .trim();
  }
  return '';
}

function mimeToAudioFormat(mimeType) {
  const lower = String(mimeType || '').toLowerCase();
  if (lower.includes('wav')) return 'wav';
  if (lower.includes('mp3') || lower.includes('mpeg')) return 'mp3';
  if (lower.includes('webm')) return 'webm';
  if (lower.includes('ogg')) return 'ogg';
  if (lower.includes('flac')) return 'flac';
  return 'm4a';
}

export async function callOpenRouterChat({
  apiKey,
  model = 'openrouter/free',
  messages,
  timeoutMs = 30000,
  maxTokens = 1024,
  temperature = 0.2,
}) {
  const key = String(apiKey || '').trim();
  if (!key) {
    throw new Error('OpenRouter API key is not configured');
  }
  const url = `${OPENROUTER_BASE_URL}/chat/completions`;

  const attempt = async (targetModel) => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
          'HTTP-Referer': 'https://cadence-app-liart.vercel.app',
          'X-Title': 'Cadence',
        },
        body: JSON.stringify({
          model: targetModel,
          messages,
          max_tokens: maxTokens,
          temperature,
        }),
        ...(controller ? { signal: controller.signal } : {}),
      });

      const rawBody = await response.text();
      let parsed = null;
      try {
        parsed = rawBody ? JSON.parse(rawBody) : null;
      } catch {
        parsed = null;
      }

      if (!response.ok) {
        const apiMsg =
          parsed?.error?.message ||
          parsed?.message ||
          `HTTP ${response.status} ${response.statusText || ''}`.trim();
        const err = new Error(apiMsg);
        err.status = response.status;
        throw err;
      }
      return { data: parsed, usedModel: targetModel };
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  try {
    return await attempt(model || 'openrouter/free');
  } catch (err) {
    if (model && model !== 'openrouter/free' && [404, 429, 502, 503].includes(err?.status)) {
      return await attempt('openrouter/free');
    }
    throw err;
  }
}

export async function transcribeAudioWithOpenRouter({
  apiKey,
  audioBase64,
  mimeType = 'audio/mp4',
  sttModel = 'fish-audio/transcribe-2-pro:free',
}) {
  const key = String(apiKey || '').trim();
  if (!key) {
    throw new Error('OpenRouter API key is not configured');
  }
  if (!audioBase64 || typeof audioBase64 !== 'string') {
    throw new Error('No recorded audio provided for transcription.');
  }

  const t0 = nowMs();
  const format = mimeToAudioFormat(mimeType);
  const url = `${OPENROUTER_BASE_URL}/audio/transcriptions`;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 30000) : null;

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
        'HTTP-Referer': 'https://cadence-app-liart.vercel.app',
        'X-Title': 'Cadence',
      },
      body: JSON.stringify({
        model: sttModel || 'fish-audio/transcribe-2-pro:free',
        input_audio: {
          data: audioBase64,
          format,
        },
      }),
      ...(controller ? { signal: controller.signal } : {}),
    });

    const rawBody = await response.text();
    let parsed = null;
    try {
      parsed = rawBody ? JSON.parse(rawBody) : null;
    } catch {
      parsed = null;
    }

    if (!response.ok) {
      const apiMsg =
        parsed?.error?.message ||
        parsed?.message ||
        `HTTP ${response.status} ${response.statusText || ''}`.trim();
      throw new Error(apiMsg);
    }

    const transcript = String(parsed?.text || '')
      .replace(/^["'`]+|["'`]+$/g, '')
      .trim();
    const latencyMs = Math.max(1, nowMs() - t0);

    if (!transcript) {
      throw new Error('Could not detect speech in the recording. Please try speaking again.');
    }

    return { transcript, latencyMs };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function callAIStudioGenerateContent({
  apiKey,
  model,
  body,
  timeoutMs = 30000,
}) {
  const key = String(apiKey || '').trim();
  if (!key) {
    throw new Error('Google AI Studio API key is not configured');
  }
  const url = `${AI_STUDIO_BASE_URL}/${encodeURIComponent(model)}:generateContent`;

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => controller.abort(), timeoutMs)
    : null;

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': key,
      },
      body: JSON.stringify(body),
      ...(controller ? { signal: controller.signal } : {}),
    });

    const rawBody = await response.text();
    let parsed = null;
    try {
      parsed = rawBody ? JSON.parse(rawBody) : null;
    } catch {
      parsed = null;
    }

    if (!response.ok) {
      const apiMsg =
        parsed?.error?.message ||
        parsed?.message ||
        `HTTP ${response.status} ${response.statusText || ''}`.trim();
      throw new Error(apiMsg);
    }

    return parsed;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Verify an OpenRouter (or Google AI Studio) API key and model with a tiny ping.
 */
export async function testGoogleAIStudioKey(apiKey, model = 'openrouter/free') {
  const t0 = nowMs();
  const key = String(apiKey || '').trim();
  if (!key) {
    return {
      ok: false,
      message: 'Enter your OpenRouter API key first.',
      latencyMs: 0,
    };
  }

  try {
    if (isGoogleAIStudioKey(key)) {
      const data = await callAIStudioGenerateContent({
        apiKey: key,
        model,
        timeoutMs: 15000,
        body: {
          contents: [
            {
              role: 'user',
              parts: [{ text: 'Reply with OK' }],
            },
          ],
          generationConfig: {
            maxOutputTokens: 16,
            temperature: 0,
          },
        },
      });
      const text = extractTextFromCandidate(data);
      const latencyMs = Math.max(1, nowMs() - t0);
      return {
        ok: true,
        message: `Connected to ${model} (${latencyMs}ms)${text ? ` — "${text.slice(0, 24)}"` : ''}.`,
        latencyMs,
      };
    }

    const targetModel = model || 'openrouter/free';
    const { data, usedModel } = await callOpenRouterChat({
      apiKey: key,
      model: targetModel,
      timeoutMs: 15000,
      maxTokens: 16,
      temperature: 0,
      messages: [{ role: 'user', content: 'Reply with OK' }],
    });
    const text = extractOpenRouterText(data);
    const latencyMs = Math.max(1, nowMs() - t0);
    return {
      ok: true,
      message: `Connected to ${usedModel} (${latencyMs}ms)${text ? ` — "${text.slice(0, 24)}"` : ''}.`,
      latencyMs,
    };
  } catch (err) {
    return {
      ok: false,
      message: err?.message || 'Failed to connect to OpenRouter.',
      latencyMs: Math.max(1, nowMs() - t0),
    };
  }
}

/**
 * Stage 1 (native audio): transcribe short recorded voice command to plain text
 * via OpenRouter Fish Audio (`fish-audio/transcribe-2-pro:free`), or Google AI Studio if AIza key.
 */
export async function transcribeAudioWithAIStudio({
  apiKey,
  audioBase64,
  mimeType = 'audio/mp4',
  sttModel = 'fish-audio/transcribe-2-pro:free',
}) {
  if (!isGoogleAIStudioKey(apiKey)) {
    return transcribeAudioWithOpenRouter({
      apiKey,
      audioBase64,
      mimeType,
      sttModel: sttModel || 'fish-audio/transcribe-2-pro:free',
    });
  }

  const t0 = nowMs();
  if (!audioBase64 || typeof audioBase64 !== 'string') {
    throw new Error('No recorded audio provided for transcription.');
  }

  const data = await callAIStudioGenerateContent({
    apiKey,
    model: sttModel,
    timeoutMs: 25000,
    body: {
      contents: [
        {
          parts: [
            {
              text: 'Transcribe this voice command verbatim in plain English. Return ONLY the spoken words with no commentary or quotes.',
            },
            {
              inlineData: {
                mimeType,
                data: audioBase64,
              },
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0,
        maxOutputTokens: 256,
      },
    },
  });

  const transcript = extractTextFromCandidate(data)
    .replace(/^["'`]+|["'`]+$/g, '')
    .trim();
  const latencyMs = Math.max(1, nowMs() - t0);

  if (!transcript) {
    throw new Error('Could not detect speech in the recording. Please try speaking again.');
  }

  return { transcript, latencyMs };
}

// ---------------------------------------------------------------------------
// Prompt builder & LLM output validator
// ---------------------------------------------------------------------------

function buildCompactTimetable(blocks) {
  const byDay = Array.from({ length: 7 }, () => []);
  const sorted = [...blocks].sort(
    (a, b) => a.dayOfWeek - b.dayOfWeek || a.slotIndex - b.slotIndex
  );
  for (const b of sorted) {
    const flags = [];
    if (b.isFlexible) flags.push('flex');
    if (b.isKitchenOverride) flags.push('kitchen');
    const flagStr = flags.length ? `[${flags.join(',')}]` : '';
    byDay[b.dayOfWeek].push(
      `s${b.slotIndex}(${b.startTime}-${b.endTime}):${b.label}(${b.categorySlug})${flagStr}`
    );
  }
  return DAYS.map((d) => `${d.short}(d=${d.index}): ${byDay[d.index].join('; ')}`).join('\n');
}

function buildCompactTasks(tasks) {
  const open = tasks.filter((t) => t.status !== 'done').slice(0, 12);
  if (!open.length) return 'No open tasks.';
  return open
    .map((t) => {
      const sched =
        t.scheduledDay !== null &&
        t.scheduledDay !== undefined &&
        t.scheduledSlot !== null &&
        t.scheduledSlot !== undefined
          ? `${DAYS[t.scheduledDay]?.short} s${t.scheduledSlot}`
          : 'unscheduled';
      return `- [${t.priority}|${t.categorySlug}] ${t.title} (${t.estimateMinutes}m, due:${t.dueDate || 'none'}, ${sched})`;
    })
    .join('\n');
}

function buildGemmaVoicePrompt({ transcript, blocks, tasks, sessions, settings = {}, now }) {
  const info = getCurrentBlockInfo(blocks, now);
  const analytics = computeAnalytics(blocks, sessions, tasks, now);
  const knownSlugs = new Set(CATEGORIES.map((c) => c.slug));
  for (const b of blocks || []) {
    if (b?.categorySlug) knownSlugs.add(b.categorySlug);
  }
  for (const t of tasks || []) {
    if (t?.categorySlug) knownSlugs.add(t.categorySlug);
  }
  const categoryList = Array.from(knownSlugs).join(', ');
  const flexDays = Array.isArray(settings.flexDays) ? settings.flexDays : [];
  const flexStr = flexDays.length ? flexDays.map((d) => DAYS[d]?.short).filter(Boolean).join(', ') : 'None';
  const notifyStr =
    settings.notifyScope === 'custom'
      ? `custom (${(settings.notifyCategories || []).join(', ') || 'none'})`
      : 'all scheduled blocks';
  const curStr = info.currentBlock
    ? `${info.currentBlock.label} (${info.currentBlock.startTime}-${info.currentBlock.endTime}, ${info.minutesRemaining}m left)`
    : 'Outside 09:00-24:00 schedule hours';
  const nextStr = info.nextBlock
    ? `${info.nextBlock.label} (${DAYS[info.nextBlock.dayOfWeek]?.short} ${info.nextBlock.startTime}-${info.nextBlock.endTime})`
    : 'None';

  return [
    'You are Cadence, a concise voice-first personal timetable & deep-work assistant.',
    'Respond with ONE single raw JSON object only (no markdown fences, no commentary outside JSON).',
    '',
    'RULES:',
    `- Valid intent values: "rebalance_kitchen", "add_tasks", "start_timer", "log_session", "swap_blocks", "set_flex_days", "update_notifications", "daily_brief", "query".`,
    `- Existing categorySlug values: ${categoryList}. You may also create new concise kebab-case categorySlug values (e.g. "gym", "calculus-ii", "deep-work") whenever a new activity appears.`,
    '- dayOfWeek is integer 0..6 (Mon=0, Tue=1, Wed=2, Thu=3, Fri=4, Sat=5, Sun=6). slotIndex is integer 0..11.',
    '- Respect current Flex Days when rebalancing; use "set_flex_days" when the user asks to add, set, or remove flexible days.',
    '- Use "update_notifications" when the user asks to enable/disable notifications, change lead time, or choose which categories/blocks notify.',
    '- Keep spokenReply crisp and natural (1-2 short sentences, suitable for text-to-speech).',
    '- Set requiresConfirmation=true for rebalance_kitchen, add_tasks, swap_blocks, start_timer, log_session, set_flex_days, update_notifications; set requiresConfirmation=false for daily_brief and query.',
    '',
    'JSON SCHEMA:',
    '{',
    '  "intent": "rebalance_kitchen" | "add_tasks" | "start_timer" | "log_session" | "swap_blocks" | "set_flex_days" | "update_notifications" | "daily_brief" | "query",',
    '  "spokenReply": string,',
    '  "summary": string,',
    '  "requiresConfirmation": boolean,',
    '  "proposedChanges": [{"dayOfWeek": int, "slotIndex": int, "newLabel": string, "newCategorySlug": string, "notes": string, "isKitchenOverride": boolean, "reason": string}],',
    '  "proposedTasks": [{"title": string, "categorySlug": string, "priority": "low"|"medium"|"high"|"urgent", "estimateMinutes": int, "dueDate": "YYYY-MM-DD"|null, "scheduledDay": int|null, "scheduledSlot": int|null, "reason": string}],',
    '  "proposedFlexDays": [int],',
    '  "notificationPatch": {"notificationsEnabled": boolean, "notifyScope": "all"|"custom", "notifyCategories": [string], "notifyLeadMinutes": int},',
    '  "timerAction": {"mode": "block"|"pomodoro"|"stopwatch", "durationMinutes": int, "categorySlug": string, "taskTitle": string|null},',
    '  "sessionAction": {"categorySlug": string, "durationMinutes": int, "focusRating": int, "notes": string},',
    '  "swapAction": {"blockAId": string, "blockBId": string, "summary": string},',
    '  "briefing": {"title": string, "priorities": [string], "warnings": [string], "microAdjustments": [string]}',
    '}',
    'Only include the payload key matching the chosen intent.',
    '',
    'LIVE CONTEXT:',
    `Now: ${info.dateKey} (${info.dayName}, d=${info.dayOfWeek}) ${info.timeLabel}`,
    `Current block: ${curStr}`,
    `Next block: ${nextStr}`,
    `Flex days: ${flexStr} | Notifications: ${notifyStr}`,
    `7d focus: ${analytics.totalActualHours}h logged, ${analytics.adherencePct}% adherence, ${analytics.currentStreakDays}d streak, ${analytics.tasksOpen} open tasks.`,
    '',
    'TIMETABLE:',
    buildCompactTimetable(blocks),
    '',
    'OPEN TASKS:',
    buildCompactTasks(tasks),
    '',
    `USER VOICE COMMAND: "${transcript}"`,
  ].join('\n');
}

function validateLlmResult(parsed, { transcript, blocks, model, latencyMs }) {
  const intent = VALID_INTENTS.has(parsed.intent) ? parsed.intent : 'query';
  const spokenReply = String(parsed.spokenReply || parsed.summary || '').trim();
  const summary = String(parsed.summary || spokenReply || 'Command processed by Gemma.').trim();
  if (!spokenReply && !summary) {
    throw new Error('Model response missing spokenReply and summary');
  }

  const byKey = new Map(blocks.map((b) => [`${b.dayOfWeek}-${b.slotIndex}`, b]));
  const byId = new Map(blocks.map((b) => [b.id, b]));

  const result = {
    intent,
    usedLlm: true,
    model,
    latencyMs,
    transcript,
    spokenReply: spokenReply || summary,
    summary,
    requiresConfirmation:
      typeof parsed.requiresConfirmation === 'boolean'
        ? parsed.requiresConfirmation
        : intent !== 'query' && intent !== 'daily_brief',
  };

  if (intent === 'rebalance_kitchen' || Array.isArray(parsed.proposedChanges)) {
    const rawChanges = Array.isArray(parsed.proposedChanges) ? parsed.proposedChanges : [];
    const seen = new Set();
    const validChanges = [];
    for (const ch of rawChanges) {
      if (!ch || typeof ch !== 'object') continue;
      const d = clampDay(ch.dayOfWeek);
      const s = clampSlot(ch.slotIndex);
      if (d === null || s === null) continue;
      const key = `${d}-${s}`;
      if (seen.has(key)) continue;
      const cur = byKey.get(key);
      if (!cur) continue;
      const cat = validCategory(ch.newCategorySlug, validCategory(ch.newLabel, 'personal'));
      if (!cat) continue;
      seen.add(key);
      validChanges.push({
        dayOfWeek: d,
        slotIndex: s,
        currentLabel: cur.label,
        newLabel: String(ch.newLabel || formatCategoryDisplayName(cat)).trim(),
        newCategorySlug: cat,
        notes: String(ch.notes || '').trim(),
        isKitchenOverride:
          typeof ch.isKitchenOverride === 'boolean' ? ch.isKitchenOverride : cat === 'kitchen',
        reason: String(ch.reason || 'Proposed by Gemma.').trim(),
      });
    }
    if (validChanges.length > 0) {
      result.proposedChanges = validChanges;
    } else if (intent === 'rebalance_kitchen') {
      throw new Error('Gemma returned rebalance_kitchen with no valid proposedChanges');
    }
  }

  if (intent === 'add_tasks' || Array.isArray(parsed.proposedTasks)) {
    const rawTasks = Array.isArray(parsed.proposedTasks) ? parsed.proposedTasks : [];
    const validTasks = [];
    for (const item of rawTasks) {
      if (!item || typeof item !== 'object') continue;
      const title = String(item.title || '').trim();
      if (!title) continue;
      const cat = validCategory(item.categorySlug, inferCategory(title));
      const estNum = Number(item.estimateMinutes);
      const estimateMinutes = Number.isFinite(estNum)
        ? Math.max(15, Math.min(360, Math.round(estNum)))
        : 60;
      const dueRaw = item.dueDate;
      const dueDate =
        typeof dueRaw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dueRaw) ? dueRaw : null;
      validTasks.push({
        title: title.slice(0, 160),
        categorySlug: cat,
        priority: validPriority(item.priority),
        estimateMinutes,
        dueDate,
        scheduledDay: clampDay(item.scheduledDay),
        scheduledSlot: clampSlot(item.scheduledSlot),
        reason: String(item.reason || 'Slotted into your timetable by Gemma.').trim(),
      });
    }
    if (validTasks.length > 0) {
      result.proposedTasks = validTasks;
    } else if (intent === 'add_tasks') {
      throw new Error('Gemma returned add_tasks with no valid proposedTasks');
    }
  }

  if (intent === 'start_timer' && parsed.timerAction && typeof parsed.timerAction === 'object') {
    const ta = parsed.timerAction;
    const mode = VALID_TIMER_MODES.has(ta.mode) ? ta.mode : 'pomodoro';
    const durNum = Number(ta.durationMinutes);
    const durationMinutes = Number.isFinite(durNum)
      ? Math.max(5, Math.min(240, Math.round(durNum)))
      : 50;
    result.timerAction = {
      mode,
      durationMinutes,
      categorySlug: validCategory(ta.categorySlug, 'study'),
      taskTitle: ta.taskTitle ? String(ta.taskTitle).trim().slice(0, 120) : null,
    };
  }

  if (intent === 'log_session' && parsed.sessionAction && typeof parsed.sessionAction === 'object') {
    const sa = parsed.sessionAction;
    const durNum = Number(sa.durationMinutes);
    const durationMinutes = Number.isFinite(durNum)
      ? Math.max(5, Math.min(480, Math.round(durNum)))
      : 45;
    const ratingNum = Number(sa.focusRating);
    const focusRating = Number.isFinite(ratingNum)
      ? Math.max(1, Math.min(5, Math.round(ratingNum)))
      : 4;
    result.sessionAction = {
      categorySlug: validCategory(sa.categorySlug, 'study'),
      durationMinutes,
      focusRating,
      notes: String(sa.notes || '').trim(),
    };
  }

  if (intent === 'swap_blocks' && parsed.swapAction && typeof parsed.swapAction === 'object') {
    const sw = parsed.swapAction;
    if (byId.has(sw.blockAId) && byId.has(sw.blockBId) && sw.blockAId !== sw.blockBId) {
      result.swapAction = {
        blockAId: sw.blockAId,
        blockBId: sw.blockBId,
        summary: String(sw.summary || summary).trim(),
      };
    } else {
      throw new Error('Gemma returned swap_blocks with invalid block IDs');
    }
  }

  if (intent === 'daily_brief' && parsed.briefing && typeof parsed.briefing === 'object') {
    const br = parsed.briefing;
    result.briefing = {
      title: String(br.title || 'Cadence Briefing').trim(),
      priorities: Array.isArray(br.priorities) ? br.priorities.map(String).slice(0, 5) : [],
      warnings: Array.isArray(br.warnings) ? br.warnings.map(String).slice(0, 4) : [],
      microAdjustments: Array.isArray(br.microAdjustments)
        ? br.microAdjustments.map(String).slice(0, 4)
        : [],
    };
    result.requiresConfirmation = false;
  }

  if (intent === 'set_flex_days' || Array.isArray(parsed.proposedFlexDays)) {
    const rawDays = Array.isArray(parsed.proposedFlexDays) ? parsed.proposedFlexDays : [];
    const uniqueDays = Array.from(
      new Set(rawDays.map((d) => clampDay(d)).filter((d) => d !== null))
    ).sort((a, b) => a - b);
    result.proposedFlexDays = uniqueDays;
  }

  if (intent === 'update_notifications' && parsed.notificationPatch && typeof parsed.notificationPatch === 'object') {
    const np = parsed.notificationPatch;
    const patch = {};
    if (typeof np.notificationsEnabled === 'boolean') {
      patch.notificationsEnabled = np.notificationsEnabled;
    }
    if (np.notifyScope === 'all' || np.notifyScope === 'custom') {
      patch.notifyScope = np.notifyScope;
    }
    if (Array.isArray(np.notifyCategories)) {
      patch.notifyCategories = Array.from(
        new Set(np.notifyCategories.map((c) => slugifyCategory(c)).filter((c) => c && c !== 'personal'))
      );
    }
    if (Number.isFinite(Number(np.notifyLeadMinutes))) {
      patch.notifyLeadMinutes = Math.max(0, Math.min(30, Math.round(Number(np.notifyLeadMinutes))));
    }
    result.notificationPatch = patch;
  }

  if (intent === 'query') {
    result.requiresConfirmation = false;
  }

  return result;
}

// ---------------------------------------------------------------------------
// Deterministic Offline Voice Command Router (100% local, zero network)
// ---------------------------------------------------------------------------

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function inferCategory(text, fallback = 'study') {
  const lower = String(text || '').toLowerCase();
  let bestSlug = fallback;
  let bestScore = 0;

  for (const [slug, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
    let score = 0;
    for (const kw of keywords) {
      const re = new RegExp(`\\b${escapeRegex(kw)}\\b`, 'i');
      if (re.test(lower)) {
        score += kw.includes(' ') ? 3 : kw.length >= 4 ? 2 : 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestSlug = slug;
    }
  }
  return bestSlug;
}

function inferPriority(text) {
  const lower = String(text || '').toLowerCase();
  if (/\b(urgent|asap|immediately|critical|tonight|overdue)\b/.test(lower)) return 'urgent';
  if (/\b(high priority|high-priority|important|deadline|must|finish|submit|ship|today|tomorrow)\b/.test(lower)) {
    return 'high';
  }
  if (/\b(low priority|low-priority|someday|maybe|later|optional)\b/.test(lower)) return 'low';
  return 'medium';
}

function inferEstimateMinutes(text, categorySlug) {
  const lower = String(text || '').toLowerCase();
  const hMatch = lower.match(/(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\b/);
  if (hMatch) {
    return Math.max(15, Math.min(240, Math.round(parseFloat(hMatch[1]) * 60)));
  }
  const mMatch = lower.match(/(\d+)\s*(?:m|min|mins|minute|minutes)\b/);
  if (mMatch) {
    return Math.max(15, Math.min(240, parseInt(mMatch[1], 10)));
  }
  const defaults = {
    study: 90,
    'dfn-dev': 120,
    'dfn-founder': 60,
    fyp: 60,
    career: 60,
    competitions: 60,
    asc: 60,
    reading: 45,
    kitchen: 90,
    buffer: 45,
  };
  return defaults[categorySlug] || 60;
}

function addDaysKey(now, offset) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
  return getTodayDateKey(d);
}

function inferDueDate(text, now) {
  const lower = String(text || '').toLowerCase();
  const iso = text.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (iso) return iso[1];
  if (/\b(today|tonight)\b/.test(lower)) return getTodayDateKey(now);
  if (/\btomorrow\b/.test(lower)) return addDaysKey(now, 1);

  const todayWd = getCadenceDayOfWeek(now);
  for (const [name, idx] of Object.entries(DAY_NAME_MAP)) {
    if (new RegExp(`\\b(?:by|on|next|this)?\\s*${name}\\b`, 'i').test(lower)) {
      let delta = (idx - todayWd + 7) % 7;
      if (delta === 0) delta = 7;
      return addDaysKey(now, delta);
    }
  }
  return null;
}

function hourTo24(hour, meridiem, otherHour = null, otherMeridiem = null) {
  if (meridiem) {
    const m = meridiem.toLowerCase();
    if (m === 'pm' && hour < 12) return hour + 12;
    if (m === 'am' && hour === 12) return 0;
    return hour;
  }
  if (otherMeridiem && otherMeridiem.toLowerCase() === 'pm') {
    if (hour < 9) return hour + 12;
    if (otherHour !== null && hour <= otherHour && hour < 12) return hour + 12;
  }
  if (hour < 9) return hour + 12;
  return hour;
}

function slotsCoveringHours(startH, endH) {
  let end = endH;
  if (end <= startH) end = startH + 2;
  const matched = [];
  for (const slot of SLOTS) {
    const sH = parseInt(slot.startTime.split(':')[0], 10);
    const eH = parseInt(slot.endTime.split(':')[0], 10);
    if (sH < end && eH > startH) {
      matched.push(slot.slotIndex);
    }
  }
  return matched;
}

function parseKitchenWindows(instruction) {
  const windows = [];
  const seen = new Set();
  const text = String(instruction || '').toLowerCase();
  const dayPat =
    '(monday|mon|tuesday|tues|tue|wednesday|wed|thursday|thurs|thur|thu|friday|fri|saturday|sat|sunday|sun)';

  // Pattern 1: Day HH(:mm)?(am|pm)? -|to HH(:mm)?(am|pm)?
  const rangeRegex = new RegExp(
    `\\b${dayPat}\\b[^,\\n;]{0,20}?(\\d{1,2})(?::\\d{2})?\\s*(am|pm)?\\s*(?:-|to|–|—)\\s*(\\d{1,2})(?::\\d{2})?\\s*(am|pm)?`,
    'gi'
  );
  let match;
  while ((match = rangeRegex.exec(text)) !== null) {
    const dayIdx = DAY_NAME_MAP[match[1].toLowerCase()];
    const h1Raw = parseInt(match[2], 10);
    const m1 = match[3] || null;
    const h2Raw = parseInt(match[4], 10);
    const m2 = match[5] || null;

    let h2 = hourTo24(h2Raw, m2);
    const h1 = hourTo24(h1Raw, m1, h2Raw, m2);
    if (h2 <= h1 && h2 <= 12) h2 += 12;

    for (const sIdx of slotsCoveringHours(h1, h2)) {
      const key = `${dayIdx}-${sIdx}`;
      if (!seen.has(key)) {
        seen.add(key);
        windows.push([dayIdx, sIdx]);
      }
    }
  }

  // Pattern 2: Day morning / midday / afternoon / evening
  const periodRegex = new RegExp(`\\b${dayPat}\\b\\s+(morning|midday|afternoon|evening)`, 'gi');
  const periodSlots = {
    morning: [0],
    midday: [1, 2],
    afternoon: [3, 4],
    evening: [6, 8],
  };
  while ((match = periodRegex.exec(text)) !== null) {
    const dayIdx = DAY_NAME_MAP[match[1].toLowerCase()];
    const period = match[2].toLowerCase();
    for (const sIdx of periodSlots[period] || []) {
      const key = `${dayIdx}-${sIdx}`;
      if (!seen.has(key)) {
        seen.add(key);
        windows.push([dayIdx, sIdx]);
      }
    }
  }

  return windows;
}

function offlineRebalanceKitchen(transcript, blocks) {
  const byKey = new Map(blocks.map((b) => [`${b.dayOfWeek}-${b.slotIndex}`, b]));
  let targetPairs = parseKitchenWindows(transcript);
  if (targetPairs.length === 0) {
    // Default Weekend Kitchen Mode sample windows
    targetPairs = [
      [4, 3],
      [4, 4],
      [5, 1],
      [5, 2],
      [5, 3],
    ];
  }

  const occupied = new Set(targetPairs.map(([d, s]) => `${d}-${s}`));
  const proposedChanges = [];
  const displaced = [];

  for (const [d, s] of targetPairs) {
    const cur = byKey.get(`${d}-${s}`);
    if (!cur) continue;
    if (PROTECTED_CATEGORIES.has(cur.categorySlug)) {
      displaced.push(cur);
    }
    proposedChanges.push({
      dayOfWeek: d,
      slotIndex: s,
      currentLabel: cur.label,
      newLabel: 'Kitchen Duty',
      newCategorySlug: 'kitchen',
      notes: `Kitchen shift (${DAYS[d].short} ${cur.startTime}–${cur.endTime}); previously ${cur.label}.`,
      isKitchenOverride: true,
      reason: `Requested Kitchen Duty on ${DAYS[d].short} ${cur.startTime}–${cur.endTime}.`,
    });
  }

  // Recovery candidates: Free -> Buffer -> Outing -> Fun -> Rest -> Chores (flexible weekend first)
  const labelRank = { Free: 0, Buffer: 1, Outing: 2, Fun: 3, Rest: 4, Chores: 5 };
  const candidates = blocks
    .filter(
      (b) =>
        !occupied.has(`${b.dayOfWeek}-${b.slotIndex}`) &&
        (labelRank[b.label] !== undefined || b.categorySlug === 'buffer') &&
        b.categorySlug !== 'meals' &&
        b.categorySlug !== 'kitchen'
    )
    .sort((a, b) => {
      const rA = labelRank[a.label] ?? 6;
      const rB = labelRank[b.label] ?? 6;
      if (rA !== rB) return rA - rB;
      if (a.isFlexible !== b.isFlexible) return a.isFlexible ? -1 : 1;
      if (a.dayOfWeek !== b.dayOfWeek) return a.dayOfWeek - b.dayOfWeek;
      return a.slotIndex - b.slotIndex;
    });

  // Protect FYP, DFN - Dev Mode, Study, ASC first
  const prioOrder = {
    fyp: 0,
    'dfn-dev': 1,
    study: 2,
    asc: 3,
    'dfn-founder': 4,
    career: 5,
    competitions: 6,
  };
  displaced.sort((a, b) => (prioOrder[a.categorySlug] ?? 9) - (prioOrder[b.categorySlug] ?? 9));

  const relocatedNotes = [];
  for (const disp of displaced) {
    if (candidates.length === 0) break;
    // Prefer exact duration match first, then >= duration, then first available
    let chosenIdx = candidates.findIndex((c) => c.durationMinutes === disp.durationMinutes);
    if (chosenIdx === -1) {
      chosenIdx = candidates.findIndex((c) => c.durationMinutes >= disp.durationMinutes);
    }
    if (chosenIdx === -1) chosenIdx = 0;

    const [dest] = candidates.splice(chosenIdx, 1);
    occupied.add(`${dest.dayOfWeek}-${dest.slotIndex}`);

    const origStr = `${DAYS[disp.dayOfWeek].short} ${disp.startTime}–${disp.endTime}`;
    const destStr = `${DAYS[dest.dayOfWeek].short} ${dest.startTime}–${dest.endTime}`;
    proposedChanges.push({
      dayOfWeek: dest.dayOfWeek,
      slotIndex: dest.slotIndex,
      currentLabel: dest.label,
      newLabel: disp.label,
      newCategorySlug: disp.categorySlug,
      notes: `Relocated from ${origStr} due to Kitchen Duty.`,
      isKitchenOverride: false,
      reason: `Protects ${disp.label} displaced from ${origStr} using open ${dest.label} slot.`,
    });
    relocatedNotes.push(`${disp.label} to ${destStr}`);
  }

  const kitchenCount = targetPairs.length;
  const relocCount = relocatedNotes.length;
  const summary = `Scheduled ${kitchenCount} Kitchen Duty block${kitchenCount === 1 ? '' : 's'} with ${relocCount} protective relocation${relocCount === 1 ? '' : 's'}.`;
  const spokenReply =
    relocCount > 0
      ? `I set ${kitchenCount} kitchen duty slots and protected your deep work by moving ${relocatedNotes.slice(0, 2).join(' and ')}. Tap Apply to update your timetable.`
      : `I set ${kitchenCount} kitchen duty slots with no core deep-work conflicts. Tap Apply to update your timetable.`;

  return {
    intent: 'rebalance_kitchen',
    spokenReply,
    summary,
    requiresConfirmation: true,
    proposedChanges,
  };
}

function pickBestSlot(categorySlug, blocks, usedSlots, preferredDay, now) {
  const todayWd = getCadenceDayOfWeek(now);
  let dayOrder = Array.from({ length: 7 }, (_, offset) => (todayWd + offset) % 7);
  if (preferredDay !== null && preferredDay >= 0 && preferredDay <= 6) {
    dayOrder = [preferredDay, ...dayOrder.filter((d) => d !== preferredDay)];
  }

  const byKey = new Map(blocks.map((b) => [`${b.dayOfWeek}-${b.slotIndex}`, b]));

  // Pass 1: exact category, not yet used in this batch
  for (const d of dayOrder) {
    for (let s = 0; s < 12; s += 1) {
      const blk = byKey.get(`${d}-${s}`);
      if (blk && blk.categorySlug === categorySlug && !usedSlots.has(`${d}-${s}`)) {
        return {
          day: d,
          slot: s,
          reason: `Matches your ${DAYS[d].short} ${blk.startTime}–${blk.endTime} ${blk.label} block.`,
        };
      }
    }
  }

  // Pass 2: exact category even if shared
  for (const d of dayOrder) {
    for (let s = 0; s < 12; s += 1) {
      const blk = byKey.get(`${d}-${s}`);
      if (blk && blk.categorySlug === categorySlug) {
        return {
          day: d,
          slot: s,
          reason: `Slotted in your ${DAYS[d].short} ${blk.startTime}–${blk.endTime} ${blk.label} block.`,
        };
      }
    }
  }

  // Pass 3: buffer or Free
  for (const d of dayOrder) {
    for (let s = 0; s < 12; s += 1) {
      const blk = byKey.get(`${d}-${s}`);
      if (
        blk &&
        (blk.categorySlug === 'buffer' || blk.label === 'Free') &&
        !usedSlots.has(`${d}-${s}`)
      ) {
        return {
          day: d,
          slot: s,
          reason: `Placed in open ${DAYS[d].short} ${blk.startTime}–${blk.endTime} ${blk.label} slot.`,
        };
      }
    }
  }

  return {
    day: todayWd,
    slot: 5,
    reason: `Placed in ${DAYS[todayWd].short} 17:00–18:00 Buffer window.`,
  };
}

function offlineAddTasks(transcript, blocks, now) {
  let body = String(transcript || '').trim();
  body = body.replace(
    /^(?:please\s+)?(?:add\s+(?:a\s+)?(?:new\s+)?tasks?|create\s+(?:a\s+)?tasks?|remind\s+me\s+to|capture|new\s+task|todo|to-do|i\s+need\s+to|i\s+have\s+to)\s*:?\s*/i,
    ''
  );

  const rawParts = body.split(/[\n;]+|(?:\s+-\s+)|(?:,\s+(?:also|and then|then)\s+)|\s+and\s+(?=[a-zA-Z])/);
  const clauses = rawParts
    .map((p) =>
      p
        .replace(/^[\-\*\d\.\)\s]+/, '')
        .replace(/\b(?:high|urgent|medium|low)\s+priority\b/gi, '')
        .trim()
    )
    .filter(Boolean);

  const rawClauses = rawParts.map((p) => p.trim()).filter(Boolean);
  const items = clauses.length > 0 ? clauses : [body || 'Review weekly priorities'];

  const usedSlots = new Set();
  const proposedTasks = [];

  for (let i = 0; i < Math.min(items.length, 8); i += 1) {
    const cleanClause = items[i];
    const sourceClause = rawClauses[i] || cleanClause;
    const cat = inferCategory(sourceClause, 'study');
    const prio = inferPriority(sourceClause);
    const est = inferEstimateMinutes(sourceClause, cat);
    const due = inferDueDate(sourceClause, now);

    let prefDay = null;
    for (const [name, idx] of Object.entries(DAY_NAME_MAP)) {
      if (new RegExp(`\\b${name}\\b`, 'i').test(sourceClause)) {
        prefDay = idx;
        break;
      }
    }

    const picked = pickBestSlot(cat, blocks, usedSlots, prefDay, now);
    usedSlots.add(`${picked.day}-${picked.slot}`);

    const title =
      cleanClause.length > 1
        ? cleanClause[0].toUpperCase() + cleanClause.slice(1)
        : cleanClause.toUpperCase();

    proposedTasks.push({
      title: title.slice(0, 160),
      categorySlug: cat,
      priority: prio,
      estimateMinutes: est,
      dueDate: due,
      scheduledDay: picked.day,
      scheduledSlot: picked.slot,
      reason: picked.reason,
    });
  }

  const count = proposedTasks.length;
  const first = proposedTasks[0];
  const catName = formatCategoryDisplayName(first.categorySlug);
  return {
    intent: 'add_tasks',
    spokenReply:
      count === 1
        ? `Ready to add "${first.title}" under ${catName} on ${DAYS[first.scheduledDay].full}. Tap Confirm to save it.`
        : `I parsed ${count} tasks and matched each to an upcoming timetable block. Tap Confirm to add them.`,
    summary: `Prepared ${count} task${count === 1 ? '' : 's'} and auto-slotted into matching timetable blocks.`,
    requiresConfirmation: true,
    proposedTasks,
  };
}

function offlineStartTimer(transcript, blocks, now) {
  const lower = String(transcript || '').toLowerCase();
  const info = getCurrentBlockInfo(blocks, now);

  let mode = 'pomodoro';
  if (/\bstopwatch\b/.test(lower)) {
    mode = 'stopwatch';
  } else if (/\bcurrent\s+block\b|\bthis\s+block\b/.test(lower)) {
    mode = 'block';
  } else if (/\bpomodoro\b/.test(lower)) {
    mode = 'pomodoro';
  }

  let durationMinutes = mode === 'block' && info.minutesRemaining > 0 ? info.minutesRemaining : 50;
  const hMatch = lower.match(/(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\b/);
  const mMatch = lower.match(/(\d+)\s*(?:m|min|mins|minute|minutes)\b/);
  if (hMatch) {
    durationMinutes = Math.max(5, Math.min(240, Math.round(parseFloat(hMatch[1]) * 60)));
  } else if (mMatch) {
    durationMinutes = Math.max(5, Math.min(240, parseInt(mMatch[1], 10)));
  }

  const defaultCat = info.currentBlock?.categorySlug || 'study';
  const categorySlug = inferCategory(transcript, defaultCat);
  const catName = formatCategoryDisplayName(categorySlug);

  // Extract optional task phrase after "for" or "on"
  const forMatch = transcript.match(/\b(?:for|on)\s+([a-zA-Z0-9\s\-]{3,60})/i);
  const taskTitle = forMatch ? forMatch[1].replace(/\bfor\s+\d+\s*(?:min|mins|minutes|hr|hours)\b/i, '').trim() : null;

  return {
    intent: 'start_timer',
    spokenReply: `Starting a ${durationMinutes}-minute ${mode} timer for ${catName}. Let's lock in.`,
    summary: `Start ${durationMinutes}m ${mode} timer · ${catName}`,
    requiresConfirmation: true,
    timerAction: {
      mode,
      durationMinutes,
      categorySlug,
      taskTitle: taskTitle || null,
    },
  };
}

function offlineLogSession(transcript, blocks, now) {
  const lower = String(transcript || '').toLowerCase();
  const info = getCurrentBlockInfo(blocks, now);

  let durationMinutes = 45;
  const hMatch = lower.match(/(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\b/);
  const mMatch = lower.match(/(\d+)\s*(?:m|min|mins|minute|minutes)\b/);
  if (hMatch) {
    durationMinutes = Math.max(5, Math.min(480, Math.round(parseFloat(hMatch[1]) * 60)));
  } else if (mMatch) {
    durationMinutes = Math.max(5, Math.min(480, parseInt(mMatch[1], 10)));
  }

  let focusRating = 4;
  const ratingMatch =
    lower.match(/(?:rating|rated|rate|score)\s*(?:of\s*)?([1-5])\b/) ||
    lower.match(/\b([1-5])\s*(?:\/\s*5|out of 5|stars?)\b/);
  if (ratingMatch) {
    focusRating = parseInt(ratingMatch[1], 10);
  }

  const categorySlug = inferCategory(transcript, info.currentBlock?.categorySlug || 'study');
  const catName = formatCategoryDisplayName(categorySlug);

  // Strip command scaffolding to leave meaningful session notes
  const notes = transcript
    .replace(/^(?:please\s+)?(?:log|logged|record)\s+/i, '')
    .replace(/\b\d+(?:\.\d+)?\s*(?:h|hr|hrs|hour|hours|m|min|mins|minute|minutes)\b\s*(?:of\s+)?/gi, '')
    .replace(/\b(?:rating|rated|rate|score)\s*(?:of\s*)?[1-5]\b/gi, '')
    .replace(/\b[1-5]\s*(?:\/\s*5|out of 5|stars?)\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return {
    intent: 'log_session',
    spokenReply: `Ready to log ${durationMinutes} minutes of ${catName} with a ${focusRating} out of 5 focus rating.`,
    summary: `Log ${durationMinutes}m ${catName} session (${focusRating}/5)`,
    requiresConfirmation: true,
    sessionAction: {
      categorySlug,
      durationMinutes,
      focusRating,
      notes: notes || `Logged ${durationMinutes}m ${catName} session via voice`,
    },
  };
}

function offlineSwapBlocks(transcript, blocks, now) {
  const lower = String(transcript || '').toLowerCase();
  const todayWd = getCadenceDayOfWeek(now);
  const parts = lower.split(/\b(?:with|and)\b/);
  if (parts.length < 2) return null;

  const resolveBlock = (fragment) => {
    let dayIdx = todayWd;
    for (const [name, idx] of Object.entries(DAY_NAME_MAP)) {
      if (new RegExp(`\\b${name}\\b`, 'i').test(fragment)) {
        dayIdx = idx;
        break;
      }
    }
    const dayBlocks = blocks.filter((b) => b.dayOfWeek === dayIdx);
    const cat = inferCategory(fragment, '');
    if (cat) {
      const found = dayBlocks.find((b) => b.categorySlug === cat);
      if (found) return found;
    }
    const hourMatch = fragment.match(/(\d{1,2})\s*(am|pm)?/i);
    if (hourMatch) {
      const h = hourTo24(parseInt(hourMatch[1], 10), hourMatch[2] || null);
      const slots = slotsCoveringHours(h, h + 1);
      if (slots.length > 0) {
        return dayBlocks.find((b) => b.slotIndex === slots[0]) || null;
      }
    }
    return null;
  };

  const blockA = resolveBlock(parts[0]);
  const blockB = resolveBlock(parts[1]);
  if (!blockA || !blockB || blockA.id === blockB.id) return null;

  const summary = `Swap ${DAYS[blockA.dayOfWeek].short} ${blockA.startTime} ${blockA.label} with ${DAYS[blockB.dayOfWeek].short} ${blockB.startTime} ${blockB.label}`;
  return {
    intent: 'swap_blocks',
    spokenReply: `Ready to ${summary.toLowerCase()}. Tap Confirm to swap them.`,
    summary,
    requiresConfirmation: true,
    swapAction: {
      blockAId: blockA.id,
      blockBId: blockB.id,
      summary,
    },
  };
}

function offlineDailyBrief(transcript, blocks, tasks, sessions, checkins, now) {
  const lower = String(transcript || '').toLowerCase();
  const info = getCurrentBlockInfo(blocks, now);
  const analytics = computeAnalytics(blocks, sessions, tasks, now);

  let kind = 'morning';
  if (/\b(week|weekly)\b/.test(lower)) {
    kind = 'weekly';
  } else if (/\b(evening|night|tonight|debrief|end of day)\b/.test(lower) || now.getHours() >= 18) {
    kind = /\bmorning\b/.test(lower) ? 'morning' : 'evening';
  }

  const openTasks = tasks.filter((t) => t.status !== 'done');
  const todayKey = info.dateKey;
  const overdue = openTasks.filter((t) => t.dueDate && t.dueDate < todayKey);
  const productiveToday = info.todayBlocks.filter(
    (b) => b.categorySlug !== 'meals' && b.categorySlug !== 'personal'
  );
  const kitchenToday = info.todayBlocks.filter(
    (b) => b.isKitchenOverride || b.categorySlug === 'kitchen'
  );
  const todayCheckin = (checkins || []).find((c) => c.date === todayKey);

  const prioRank = { urgent: 0, high: 1, medium: 2, low: 3 };
  const priorities = [...openTasks]
    .sort((a, b) => (prioRank[a.priority] ?? 2) - (prioRank[b.priority] ?? 2))
    .slice(0, 3)
    .map((t) => {
      const cat = formatCategoryDisplayName(t.categorySlug);
      return `[${cat}] ${t.title} (${t.estimateMinutes}m, ${t.priority})`;
    });
  if (priorities.length === 0) {
    for (const blk of productiveToday.slice(0, 3)) {
      priorities.push(`Protect ${blk.startTime}–${blk.endTime} ${blk.label}`);
    }
  }

  const warnings = [];
  if (overdue.length > 0) {
    warnings.push(`${overdue.length} overdue task(s): ${overdue[0].title}.`);
  }
  if (kitchenToday.length > 0) {
    warnings.push(`Kitchen Duty active today (${kitchenToday.length} block${kitchenToday.length === 1 ? '' : 's'}) — pace energy carefully.`);
  }
  if (todayCheckin && todayCheckin.energy <= 2) {
    warnings.push('Low energy logged today — protect one high-leverage block and keep rest intact.');
  }
  if (warnings.length === 0) {
    warnings.push('No urgent schedule conflicts detected — stay steady on your planned blocks.');
  }

  let title;
  let summary;
  let spokenReply;
  let microAdjustments;

  if (kind === 'morning') {
    const prodHours =
      Math.round((productiveToday.reduce((sum, b) => sum + b.durationMinutes, 0) / 60) * 10) / 10;
    const lead = info.currentBlock || productiveToday[0] || info.todayBlocks[0];
    title = `${info.dayName} Morning Brief`;
    summary = `${productiveToday.length} focus blocks (${prodHours}h) planned today with ${openTasks.length} open task(s).`;
    spokenReply = `Good morning! On ${info.dayName} you have ${prodHours} focus hours planned and ${openTasks.length} open tasks. ${lead ? `Lead with ${lead.label} from ${lead.startTime} to ${lead.endTime}.` : ''}`;
    microAdjustments = [
      'Start a 50-minute focus block right away to build momentum.',
      'Keep your 17:00–18:00 Buffer slot free for afternoon spillover.',
      'Protect Mon–Thu core blocks and flex Fri–Sun when kitchen shifts arise.',
    ];
  } else if (kind === 'evening') {
    title = `${info.dayName} Evening Review`;
    summary = `Logged ${analytics.todayActualMinutes}m today · ${analytics.totalActualHours}h over 7 days (${analytics.currentStreakDays}d streak).`;
    spokenReply = `Today you logged ${analytics.todayActualMinutes} minutes of focus on a ${analytics.currentStreakDays}-day streak, with ${openTasks.length} open tasks remaining.`;
    microAdjustments = [
      'Use 20:00–21:00 DFN - Founder Mode to close one clear strategic decision.',
      'Capture any loose thoughts before your 23:00 Reading wind-down.',
      'Log a quick energy & reflection check-in for tomorrow.',
    ];
  } else {
    title = 'Weekly Cadence Review';
    summary = `${analytics.totalPlannedHours}h weekly blueprint (${analytics.coreHours}h core / ${analytics.flexibleHours}h flex) · ${analytics.totalActualHours}h logged (${analytics.adherencePct}% adherence).`;
    spokenReply = `Your weekly plan is ${analytics.totalPlannedHours} hours with ${analytics.totalActualHours} hours of focus logged and ${analytics.adherencePct} percent adherence.`;
    microAdjustments = [
      'Review Fri–Sun flexible windows during Sunday Planning and apply Kitchen Mode early if needed.',
      'Slot unscheduled high-priority tasks into Study, DFN, or FYP blocks.',
      'Keep Mon–Thu Study and DFN - Dev Mode shielded from context switching.',
    ];
  }

  return {
    intent: 'daily_brief',
    spokenReply,
    summary,
    requiresConfirmation: false,
    briefing: {
      title,
      priorities,
      warnings,
      microAdjustments,
    },
  };
}

function offlineScheduleQuery(transcript, blocks, tasks, sessions, now) {
  const lower = String(transcript || '').toLowerCase();
  const info = getCurrentBlockInfo(blocks, now);

  // Check if user asked about a specific day (e.g. "What's on Friday?")
  let mentionedDay = null;
  for (const [name, idx] of Object.entries(DAY_NAME_MAP)) {
    if (new RegExp(`\\b${name}\\b`, 'i').test(lower)) {
      mentionedDay = idx;
      break;
    }
  }
  if (mentionedDay === null && /\btomorrow\b/.test(lower)) {
    mentionedDay = (info.dayOfWeek + 1) % 7;
  }

  if (/\b(what'?s next|what is next|up next|next block)\b/.test(lower)) {
    const cur = info.currentBlock;
    const nxt = info.nextBlock;
    const spokenReply = cur
      ? `Right now you're in ${cur.label} until ${cur.endTime} (${info.minutesRemaining} minutes left). Up next is ${nxt ? `${nxt.label} at ${nxt.startTime}` : 'rest'}.`
      : nxt
        ? `You're outside scheduled hours right now. Up next is ${nxt.label} on ${DAYS[nxt.dayOfWeek].full} at ${nxt.startTime}.`
        : 'No upcoming blocks found.';
    return {
      intent: 'query',
      spokenReply,
      summary: cur
        ? `Now: ${cur.label} (${info.minutesRemaining}m left) · Next: ${nxt ? `${nxt.label} (${nxt.startTime})` : 'Done'}`
        : nxt
          ? `Next: ${nxt.label} (${DAYS[nxt.dayOfWeek].short} ${nxt.startTime})`
          : 'No active block',
      requiresConfirmation: false,
    };
  }

  if (mentionedDay !== null || /\b(today|schedule|timetable|what do i have)\b/.test(lower)) {
    const targetDay = mentionedDay !== null ? mentionedDay : info.dayOfWeek;
    const dayBlocks = blocks
      .filter((b) => b.dayOfWeek === targetDay)
      .sort((a, b) => a.slotIndex - b.slotIndex);
    const keyBlocks = dayBlocks.filter((b) => b.categorySlug !== 'meals');
    const preview = keyBlocks
      .slice(0, 4)
      .map((b) => `${b.startTime} ${b.label}`)
      .join(', ');
    const kitchenCount = dayBlocks.filter((b) => b.categorySlug === 'kitchen').length;
    const flexTag = DAYS[targetDay].isFlexible ? ' (Flexible day)' : ' (Core day)';

    return {
      intent: 'query',
      spokenReply: `On ${DAYS[targetDay].full}, you have ${keyBlocks.length} active blocks starting with ${preview}${kitchenCount ? `, including ${kitchenCount} Kitchen Duty slot${kitchenCount === 1 ? '' : 's'}` : ''}.`,
      summary: `${DAYS[targetDay].full}${flexTag}: ${preview}`,
      requiresConfirmation: false,
    };
  }

  // Fallback general telemetry answer
  const analytics = computeAnalytics(blocks, sessions, tasks, now);
  return {
    intent: 'query',
    spokenReply: `You have ${analytics.tasksOpen} open tasks, ${analytics.totalActualHours} focus hours logged this week, and a ${analytics.currentStreakDays}-day streak. ${info.currentBlock ? `Currently in ${info.currentBlock.label}.` : ''}`.trim(),
    summary: `${info.dayShort} snapshot · ${analytics.tasksOpen} open tasks · ${analytics.totalActualHours}h logged · ${analytics.currentStreakDays}d streak`,
    requiresConfirmation: false,
  };
}

function offlineSetFlexDays(transcript, currentFlexDays = []) {
  const lower = String(transcript || '').toLowerCase();
  const base = new Set(Array.isArray(currentFlexDays) ? currentFlexDays : []);

  if (/\b(clear|remove all|no|none)\b/.test(lower)) {
    return {
      intent: 'set_flex_days',
      proposedFlexDays: [],
      requiresConfirmation: true,
      spokenReply: 'I will clear all Flex Days so every day is treated as core.',
      summary: 'Clear all Flex Days',
    };
  }

  let mentioned = [];
  if (/\bweekends?\b/.test(lower)) {
    mentioned = [4, 5, 6];
  } else {
    const foundSet = new Set();
    const tokens = lower.match(/\b[a-z]+\b/g) || [];
    for (const tok of tokens) {
      if (DAY_NAME_MAP[tok] !== undefined) {
        foundSet.add(DAY_NAME_MAP[tok]);
      }
    }
    mentioned = Array.from(foundSet).sort((a, b) => a - b);
  }

  if (!mentioned.length) {
    return {
      intent: 'query',
      requiresConfirmation: false,
      spokenReply: 'Tell me which days to mark or remove as Flex Days — for example, "Make Friday and Saturday flex days".',
      summary: 'Specify days to update Flex Days.',
    };
  }

  const isRemove = /\b(remove|unset|unmark|disable|off|drop)\b/.test(lower);
  const isAdd = /\b(add|also|include)\b/.test(lower);

  let nextSet;
  if (isRemove) {
    nextSet = new Set(base);
    mentioned.forEach((d) => nextSet.delete(d));
  } else if (isAdd) {
    nextSet = new Set([...base, ...mentioned]);
  } else {
    nextSet = new Set(mentioned);
  }

  const nextDays = Array.from(nextSet).sort((a, b) => a - b);
  const dayNames = nextDays.length
    ? nextDays.map((d) => DAYS[d].short).join(', ')
    : 'None';

  return {
    intent: 'set_flex_days',
    proposedFlexDays: nextDays,
    requiresConfirmation: true,
    spokenReply: `I'll update your Flex Days to: ${dayNames}.`,
    summary: `Flex Days → ${dayNames}`,
  };
}

function offlineUpdateNotifications(transcript, settings = {}, blocks = []) {
  const lower = String(transcript || '').toLowerCase();

  if (/\b(turn off|disable|mute all|stop)\b/.test(lower) && /\b(notif|alert|reminder)\b/.test(lower)) {
    return {
      intent: 'update_notifications',
      notificationPatch: { notificationsEnabled: false },
      requiresConfirmation: true,
      spokenReply: 'I will turn off schedule and timer notifications.',
      summary: 'Notifications → Off',
    };
  }

  if (/\b(all blocks|everything|all categories)\b/.test(lower)) {
    return {
      intent: 'update_notifications',
      notificationPatch: { notificationsEnabled: true, notifyScope: 'all', notifyCategories: [] },
      requiresConfirmation: true,
      spokenReply: 'I will enable notifications for all scheduled blocks.',
      summary: 'Notify → All scheduled blocks',
    };
  }

  // Extract category names after "for" or "only"
  const afterFor = transcript.match(/\b(?:only\s+for|for|only|include)\s+(.+)$/i)?.[1] || '';
  const pieces = afterFor
    .split(/,|\band\b/i)
    .map((s) => s.replace(/\b(blocks?|categories|notifications?|alerts?|please)\b/gi, '').trim())
    .filter((s) => s.length >= 2);

  if (pieces.length > 0) {
    const slugs = Array.from(new Set(pieces.map((p) => slugifyCategory(p))));
    const names = pieces.join(', ');
    return {
      intent: 'update_notifications',
      notificationPatch: {
        notificationsEnabled: true,
        notifyScope: 'custom',
        notifyCategories: slugs,
      },
      requiresConfirmation: true,
      spokenReply: `I will set notifications to only alert you for ${names}.`,
      summary: `Notify only → ${names}`,
    };
  }

  const leadMatch = lower.match(/(\d{1,2})\s*(?:min|mins|minute|minutes)\s*(?:before|early|ahead)?/);
  if (leadMatch) {
    const mins = Math.max(0, Math.min(30, parseInt(leadMatch[1], 10)));
    return {
      intent: 'update_notifications',
      notificationPatch: { notificationsEnabled: true, notifyLeadMinutes: mins },
      requiresConfirmation: true,
      spokenReply: `I will remind you ${mins} minutes before each block starts.`,
      summary: `Reminder lead time → ${mins} min before`,
    };
  }

  return {
    intent: 'update_notifications',
    notificationPatch: { notificationsEnabled: true },
    requiresConfirmation: true,
    spokenReply: 'I will enable schedule and focus timer notifications.',
    summary: 'Notifications → Enabled',
  };
}

/**
 * Deterministic local voice command router. Instant, zero network calls.
 */
export function runOfflineVoiceCommand({
  transcript,
  blocks = [],
  tasks = [],
  sessions = [],
  checkins = [],
  settings = {},
  now = new Date(),
}) {
  const t0 = nowMs();
  const cleanTranscript = String(transcript || '').trim();
  const lower = cleanTranscript.toLowerCase();

  let payload;

  // 0a. Set / remove Flex Days
  if (/\bflex(?:ible)?\s*days?\b|\bweekends?\s+as\s+flex/i.test(lower)) {
    payload = offlineSetFlexDays(cleanTranscript, settings?.flexDays || []);
  }
  // 0b. Notification preferences & category filters
  else if (/\b(notify|notification|notifications|alert|alerts|reminder|reminders)\b/i.test(lower)) {
    payload = offlineUpdateNotifications(cleanTranscript, settings, blocks);
  }
  // 1. Kitchen duty / rebalancing
  else if (
    /\b(kitchen|cook|cooking|meal prep|rebalance|kitchen mode|kitchen duty)\b/.test(lower)
  ) {
    payload = offlineRebalanceKitchen(cleanTranscript, blocks);
  }
  // 2. Swap blocks
  else if (/\b(swap|switch)\b/.test(lower) && /\b(with|and)\b/.test(lower)) {
    payload = offlineSwapBlocks(cleanTranscript, blocks, now) || offlineScheduleQuery(cleanTranscript, blocks, tasks, sessions, now);
  }
  // 3. Log completed focus session
  else if (
    /\b(log|logged|record)\b/.test(lower) &&
    (/\b(\d+\s*(?:m|min|mins|minute|minutes|h|hr|hrs|hour|hours))\b/.test(lower) ||
      /\b(session|rating|focus|study|fyp|dfn)\b/.test(lower))
  ) {
    payload = offlineLogSession(cleanTranscript, blocks, now);
  }
  // 4. Start focus timer
  else if (
    /\b(start|begin|launch|run)\b/.test(lower) &&
    /\b(timer|pomodoro|stopwatch|focus|deep work|block)\b/.test(lower)
  ) {
    payload = offlineStartTimer(cleanTranscript, blocks, now);
  } else if (/^\s*(?:focus\s+on|pomodoro)\b/.test(lower)) {
    payload = offlineStartTimer(cleanTranscript, blocks, now);
  }
  // 5. Add / capture tasks
  else if (
    /\b(add\s+(?:a\s+)?(?:new\s+)?tasks?|create\s+(?:a\s+)?tasks?|remind\s+me|new\s+task|todo|to-do|capture|i\s+need\s+to|i\s+have\s+to)\b/.test(
      lower
    )
  ) {
    payload = offlineAddTasks(cleanTranscript, blocks, now);
  }
  // 6. Morning / Evening / Weekly briefing
  else if (
    /\b(brief|briefing|debrief|morning\s+plan|evening\s+review|weekly\s+review|how\s+am\s+i\s+doing|recap)\b/.test(
      lower
    )
  ) {
    payload = offlineDailyBrief(cleanTranscript, blocks, tasks, sessions, checkins, now);
  }
  // 7. Schedule queries & general status
  else {
    payload = offlineScheduleQuery(cleanTranscript, blocks, tasks, sessions, now);
  }

  return {
    ...payload,
    usedLlm: false,
    model: 'local-offline',
    latencyMs: Math.max(1, nowMs() - t0),
    transcript: cleanTranscript,
  };
}

/**
 * Main entry point for voice/text command routing.
 * Supports both:
 *   processVoiceCommand({ transcript, blocks, tasks, sessions, checkins, settings, now })
 *   processVoiceCommand(transcript, { blocks, tasks, sessions, checkins, settings, now })
 */
export async function processVoiceCommand(arg1, arg2) {
  const params =
    typeof arg1 === 'string'
      ? { transcript: arg1, ...(arg2 || {}) }
      : { ...(arg1 || {}) };

  const {
    transcript = '',
    blocks = [],
    tasks = [],
    sessions = [],
    checkins = [],
    settings = {},
    now = new Date(),
  } = params;

  const cleanTranscript = String(transcript || '').trim();
  if (!cleanTranscript) {
    return {
      intent: 'query',
      usedLlm: false,
      model: 'local-offline',
      latencyMs: 1,
      transcript: '',
      spokenReply: 'Say or type a command — like setting kitchen duty, adding a task, or starting a focus timer.',
      summary: 'No command text provided.',
      requiresConfirmation: false,
    };
  }

  const useGemma = settings.useGemma !== false;
  const apiKey = String(settings.apiKey || '').trim();
  const model = String(settings.model || 'openrouter/free').trim();

  if (useGemma && apiKey) {
    const t0 = nowMs();
    try {
      const combinedPrompt = buildGemmaVoicePrompt({
        transcript: cleanTranscript,
        blocks,
        tasks,
        sessions,
        settings,
        now,
      });

      let rawText = '';
      let usedModel = model;

      if (isGoogleAIStudioKey(apiKey)) {
        const responseData = await callAIStudioGenerateContent({
          apiKey,
          model,
          timeoutMs: 30000,
          body: {
            contents: [
              {
                role: 'user',
                parts: [{ text: combinedPrompt }],
              },
            ],
            generationConfig: {
              temperature: 0.2,
              maxOutputTokens: 1024,
            },
          },
        });
        rawText = extractTextFromCandidate(responseData);
      } else {
        const { data, usedModel: actualModel } = await callOpenRouterChat({
          apiKey,
          model,
          timeoutMs: 30000,
          maxTokens: 1024,
          temperature: 0.2,
          messages: [{ role: 'user', content: combinedPrompt }],
        });
        rawText = extractOpenRouterText(data);
        usedModel = actualModel;
      }

      const parsed = extractJsonObject(rawText);
      const latencyMs = Math.max(1, nowMs() - t0);
      return validateLlmResult(parsed, {
        transcript: cleanTranscript,
        blocks,
        model: usedModel,
        latencyMs,
      });
    } catch (err) {
      const fallback = runOfflineVoiceCommand({
        transcript: cleanTranscript,
        blocks,
        tasks,
        sessions,
        checkins,
        settings,
        now,
      });
      const reason = err?.message ? ` (${err.message})` : '';
      return {
        ...fallback,
        fallbackError: err?.message || 'Gemma request failed',
        summary: `${fallback.summary} · Offline fallback used${reason}`,
      };
    }
  }

  return runOfflineVoiceCommand({
    transcript: cleanTranscript,
    blocks,
    tasks,
    sessions,
    checkins,
    settings,
    now,
  });
}

// ---------------------------------------------------------------------------
// Neural Speech Synthesis (Gemini 2.5 Flash Preview TTS via Google AI Studio)
// ---------------------------------------------------------------------------

const B64_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function decodeBase64ToBytes(b64) {
  const clean = String(b64 || '').replace(/[^A-Za-z0-9+/=]/g, '');
  const len = clean.length;
  if (!len) return new Uint8Array(0);
  const pad = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const outLen = Math.floor((len * 3) / 4) - pad;
  const bytes = new Uint8Array(outLen);
  const lookup = new Int16Array(128).fill(-1);
  for (let i = 0; i < B64_CHARS.length; i += 1) {
    lookup[B64_CHARS.charCodeAt(i)] = i;
  }

  let p = 0;
  for (let i = 0; i < len; i += 4) {
    const a = Math.max(0, lookup[clean.charCodeAt(i)] ?? 0);
    const b = Math.max(0, lookup[clean.charCodeAt(i + 1)] ?? 0);
    const c = Math.max(0, lookup[clean.charCodeAt(i + 2)] ?? 0);
    const d = Math.max(0, lookup[clean.charCodeAt(i + 3)] ?? 0);
    const triplet = (a << 18) | (b << 12) | (c << 6) | d;
    if (p < outLen) bytes[p++] = (triplet >> 16) & 0xff;
    if (p < outLen) bytes[p++] = (triplet >> 8) & 0xff;
    if (p < outLen) bytes[p++] = triplet & 0xff;
  }
  return bytes;
}

function encodeBytesToBase64(bytes) {
  let out = '';
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < len ? bytes[i + 1] : 0;
    const b2 = i + 2 < len ? bytes[i + 2] : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    out += B64_CHARS[(triplet >> 18) & 0x3f];
    out += B64_CHARS[(triplet >> 12) & 0x3f];
    out += i + 1 < len ? B64_CHARS[(triplet >> 6) & 0x3f] : '=';
    out += i + 2 < len ? B64_CHARS[triplet & 0x3f] : '=';
  }
  return out;
}

/**
 * Wrap raw 16-bit mono PCM base64 audio from Gemini TTS into a standard RIFF/WAV
 * container so Expo AV (iOS/Android) and HTML5 Audio (Web) play it natively.
 */
export function pcmBase64ToWavBase64(pcmBase64, sampleRate = 24000) {
  const pcmBytes = decodeBase64ToBytes(pcmBase64);
  const dataSize = pcmBytes.length;
  const wavBytes = new Uint8Array(44 + dataSize);
  const view = new DataView(wavBytes.buffer);

  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i += 1) {
      wavBytes[offset + i] = str.charCodeAt(i);
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate (sampleRate * channels * 2)
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);
  wavBytes.set(pcmBytes, 44);

  return encodeBytesToBase64(wavBytes);
}

/**
 * Generate natural neural speech via OpenRouter's speech endpoint
 * (`fish-audio/s3-pro:free`), returning { audioBase64, mimeType, model, voiceName, latencyMs }.
 */
export async function synthesizeSpeechWithOpenRouter({
  apiKey,
  text,
  voiceName = 'Kore',
  ttsModel = 'fish-audio/s3-pro:free',
}) {
  const key = String(apiKey || '').trim();
  const cleanText = String(text || '').trim();
  if (!key) {
    throw new Error('OpenRouter API key is required for neural speech');
  }
  if (!cleanText) {
    throw new Error('No text provided for speech synthesis');
  }

  const t0 = nowMs();
  const targetModel =
    ttsModel && ttsModel !== 'device-speech' && !ttsModel.startsWith('gemini-')
      ? ttsModel
      : 'fish-audio/s3-pro:free';
  const url = `${OPENROUTER_BASE_URL}/audio/speech`;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 25000) : null;

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
        'HTTP-Referer': 'https://cadence-app-liart.vercel.app',
        'X-Title': 'Cadence',
      },
      body: JSON.stringify({
        model: targetModel,
        input: cleanText,
        voice: String(voiceName || 'Kore').toLowerCase(),
        response_format: 'mp3',
      }),
      ...(controller ? { signal: controller.signal } : {}),
    });

    if (!response.ok) {
      const rawErr = await response.text();
      let parsed = null;
      try {
        parsed = rawErr ? JSON.parse(rawErr) : null;
      } catch {
        parsed = null;
      }
      throw new Error(
        parsed?.error?.message ||
          parsed?.message ||
          `HTTP ${response.status} ${response.statusText || ''}`.trim()
      );
    }

    const buf = await response.arrayBuffer();
    const audioBase64 = encodeBytesToBase64(new Uint8Array(buf));
    if (!audioBase64) {
      throw new Error('OpenRouter speech returned empty audio');
    }
    return {
      audioBase64,
      mimeType: 'audio/mpeg',
      model: targetModel,
      voiceName: String(voiceName || 'Kore'),
      latencyMs: Math.max(1, nowMs() - t0),
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Generate natural neural speech via Google AI Studio's free-tier Gemini TTS model.
 * Returns { audioBase64, mimeType, model, voiceName, latencyMs }.
 */
export async function synthesizeSpeechWithAIStudio({
  apiKey,
  text,
  voiceName = 'Kore',
  ttsModel = 'gemini-3.8-flash-tts',
}) {
  const key = String(apiKey || '').trim();
  const cleanText = String(text || '').trim();
  if (!key) {
    throw new Error('Google AI Studio API key is required for neural speech');
  }
  if (!cleanText) {
    throw new Error('No text provided for speech synthesis');
  }

  const t0 = nowMs();
  const responseData = await callAIStudioGenerateContent({
    apiKey: key,
    model: ttsModel,
    timeoutMs: 25000,
    body: {
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: `Speak naturally, warmly, and concisely: ${cleanText}`,
            },
          ],
        },
      ],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: String(voiceName || 'Kore'),
            },
          },
        },
      },
    },
  });

  const parts = responseData?.candidates?.[0]?.content?.parts || [];
  let audioPart = null;
  for (const part of parts) {
    if (part?.inlineData?.data && String(part.inlineData.mimeType || '').startsWith('audio/')) {
      audioPart = part.inlineData;
      break;
    }
  }

  if (!audioPart) {
    throw new Error('Speech model returned no audio data');
  }

  const rawMime = String(audioPart.mimeType || 'audio/L16;codec=pcm;rate=24000');
  const latencyMs = Math.max(1, nowMs() - t0);

  if (/pcm|l16/i.test(rawMime)) {
    const rateMatch = rawMime.match(/rate=(\d+)/i);
    const sampleRate = rateMatch ? parseInt(rateMatch[1], 10) : 24000;
    const wavBase64 = pcmBase64ToWavBase64(audioPart.data, sampleRate);
    return {
      audioBase64: wavBase64,
      mimeType: 'audio/wav',
      model: ttsModel,
      voiceName: String(voiceName || 'Kore'),
      latencyMs,
    };
  }

  return {
    audioBase64: audioPart.data,
    mimeType: rawMime,
    model: ttsModel,
    voiceName: String(voiceName || 'Kore'),
    latencyMs,
  };
}
