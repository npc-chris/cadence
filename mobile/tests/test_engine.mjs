import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CATEGORIES,
  DAYS,
  DEFAULT_SETTINGS,
  GEMMA_MODELS,
  SLOTS,
  computeAnalytics,
  createBalancedTemplateBlocks,
  createBuiltinPresets,
  createDefaultBlocks,
  createStarterTasks,
  findFixedBlockConflict,
  getCategoryBySlug,
  getCurrentBlockInfo,
  normalizeTimeHHMM,
  parseTimeToMinutes,
} from '../src/data/seed.js';

import {
  extractJsonObject,
  pcmBase64ToWavBase64,
  processVoiceCommand,
  runOfflineVoiceCommand,
  synthesizeSpeechWithAIStudio,
  testGoogleAIStudioKey,
  transcribeAudioWithAIStudio,
} from '../src/services/gemmaStudio.js';

import {
  detectFlexDaysFromText,
  importTimetableFromDocument,
  parseOfflineTimetableText,
} from '../src/services/timetableImporter.js';

import {
  decodeSyncPayload,
  encodeSyncPayload,
  generateQrMatrix,
} from '../src/services/qrSync.js';

// ---------------------------------------------------------------------------
// 1. Seed Data, Timetable Integrity & Analytics
// ---------------------------------------------------------------------------

test('default 84-block timetable is clean Open slate with empty starter tasks and 105h total', () => {
  const blocks = createDefaultBlocks();
  assert.equal(DAYS.length, 7);
  assert.equal(SLOTS.length, 12);
  assert.equal(CATEGORIES.length, 1);
  assert.equal(CATEGORIES[0].name, 'Open');
  assert.equal(GEMMA_MODELS.length, 6);
  assert.equal(DEFAULT_SETTINGS.model, 'openrouter/free');
  assert.equal(DEFAULT_SETTINGS.flexDays.length, 0);
  assert.equal(DEFAULT_SETTINGS.notifyScope, 'all');
  assert.equal(DEFAULT_SETTINGS.hasCompletedOnboarding, false);
  assert.equal(blocks.length, 84);

  for (const blk of blocks) {
    assert.equal(blk.label, 'Open');
    assert.equal(blk.categorySlug, 'personal');
    assert.equal(blk.notes, '');
    assert.equal(blk.isFlexible, false);
    assert.equal(blk.isKitchenOverride, false);
    assert.ok(getCategoryBySlug(blk.categorySlug));
  }

  const starterTasks = createStarterTasks();
  assert.deepEqual(starterTasks, []);

  // Verify total hours = 105h (60h core + 45h flex)
  const analytics = computeAnalytics(blocks, [], starterTasks);
  assert.equal(analytics.totalPlannedHours, 105);
  assert.equal(analytics.coreHours, 60);
  assert.equal(analytics.flexibleHours, 45);
  assert.equal(analytics.tasksTotal, 0);
  assert.equal(analytics.dailyFocus14d.length, 14);
});

test('builtin presets provide Blank Week and generic Balanced Focus Template without personal data', () => {
  const presets = createBuiltinPresets();
  assert.equal(presets.length, 2);
  const blank = presets.find((p) => p.id === 'preset-standard' && p.name === 'Blank Week');
  const balanced = presets.find(
    (p) => p.id === 'preset-balanced' && p.name === 'Balanced Focus Template'
  );
  assert.ok(blank);
  assert.ok(balanced);
  assert.equal(blank.blocks.length, 84);
  assert.equal(balanced.blocks.length, 84);

  for (const blk of blank.blocks) {
    assert.equal(blk.label, 'Open');
    assert.equal(blk.categorySlug, 'personal');
  }

  for (const blk of balanced.blocks) {
    assert.ok(!/\b(DFN|FYP|Church)\b/i.test(blk.label), `Unexpected personal label: ${blk.label}`);
    assert.ok(getCategoryBySlug(blk.categorySlug));
  }

  const balMap = new Map(balanced.blocks.map((b) => [`${b.dayOfWeek}-${b.slotIndex}`, b]));
  assert.equal(balMap.get('0-0').label, 'Study');
  assert.equal(balMap.get('0-1').label, 'Deep Work');
  assert.equal(balMap.get('0-4').label, 'Project');
  assert.equal(balMap.get('6-0').label, 'Rest');
});

test('getCurrentBlockInfo and computeAnalytics reflect live time, streak, and logged focus', () => {
  const blocks = createBalancedTemplateBlocks();
  // Monday 14:30 local time -> inside Slot 3 (14:00-16:00 Deep Work)
  const monAfternoon = new Date(2026, 4, 4, 14, 30, 0); // May 4, 2026 is Monday
  const info = getCurrentBlockInfo(blocks, monAfternoon);
  assert.equal(info.dayOfWeek, 0);
  assert.equal(info.dayName, 'Monday');
  assert.equal(info.currentBlock.label, 'Deep Work');
  assert.equal(info.minutesRemaining, 90);
  assert.equal(info.progressPct, 25);
  assert.equal(info.nextBlock.label, 'Project');

  const sessions = [
    {
      id: 's1',
      categorySlug: 'dfn-dev',
      durationMinutes: 60,
      focusRating: 5,
      startedAt: '2026-05-04T12:00:00',
    },
    {
      id: 's2',
      categorySlug: 'study',
      durationMinutes: 90,
      focusRating: 4,
      startedAt: '2026-05-03T10:00:00',
    },
  ];
  const analytics = computeAnalytics(blocks, sessions, createStarterTasks(monAfternoon), monAfternoon);
  assert.equal(analytics.totalActualMinutes, 150);
  assert.equal(analytics.totalActualHours, 2.5);
  assert.equal(analytics.todayActualMinutes, 60);
  assert.equal(analytics.currentStreakDays, 2);
  assert.equal(analytics.avgFocusRating, 4.5);
  assert.ok(analytics.adherencePct > 0);
});

// ---------------------------------------------------------------------------
// 2. Deterministic Offline Voice Command Router
// ---------------------------------------------------------------------------

test('offline router: kitchen duty rebalancing sets Kitchen Duty & relocates displaced FYP/DFN', () => {
  const blocks = createBalancedTemplateBlocks();
  const res = runOfflineVoiceCommand({
    transcript: "I'm in the kitchen Friday 2 to 5 and Saturday 12 to 4",
    blocks,
    tasks: createStarterTasks(),
    sessions: [],
  });

  assert.equal(res.intent, 'rebalance_kitchen');
  assert.equal(res.usedLlm, false);
  assert.equal(res.requiresConfirmation, true);
  assert.ok(Array.isArray(res.proposedChanges));

  const kitchenChanges = res.proposedChanges.filter((c) => c.newCategorySlug === 'kitchen');
  const relocations = res.proposedChanges.filter((c) => c.newCategorySlug !== 'kitchen');

  // Fri 14-17 -> slots 3,4; Sat 12-16 -> slots 1,2,3 (5 total kitchen slots)
  assert.equal(kitchenChanges.length, 5);
  assert.ok(kitchenChanges.some((c) => c.dayOfWeek === 4 && c.slotIndex === 3 && c.isKitchenOverride));
  assert.ok(kitchenChanges.some((c) => c.dayOfWeek === 4 && c.slotIndex === 4 && c.isKitchenOverride));
  assert.ok(kitchenChanges.some((c) => c.dayOfWeek === 5 && c.slotIndex === 1 && c.isKitchenOverride));
  assert.ok(kitchenChanges.some((c) => c.dayOfWeek === 5 && c.slotIndex === 2 && c.isKitchenOverride));
  assert.ok(kitchenChanges.some((c) => c.dayOfWeek === 5 && c.slotIndex === 3 && c.isKitchenOverride));

  // Displaced Fri FYP & DFN - Dev Mode must be protected via relocations into open/buffer slots
  assert.ok(relocations.some((c) => c.newCategorySlug === 'fyp'));
  assert.ok(relocations.some((c) => c.newCategorySlug === 'dfn-dev'));
  for (const r of relocations) {
    assert.ok(['Free', 'Buffer', 'Outing', 'Fun', 'Rest', 'Chores'].includes(r.currentLabel));
  }
});

test('offline router: multi-task capture & single high-priority task auto-slotting', () => {
  const blocks = createDefaultBlocks();

  const single = runOfflineVoiceCommand({
    transcript: 'Add task finish FYP chapter 2 high priority',
    blocks,
    tasks: [],
    sessions: [],
  });
  assert.equal(single.intent, 'add_tasks');
  assert.equal(single.requiresConfirmation, true);
  assert.equal(single.proposedTasks.length, 1);
  assert.equal(single.proposedTasks[0].categorySlug, 'fyp');
  assert.equal(single.proposedTasks[0].priority, 'high');
  assert.ok(single.proposedTasks[0].scheduledDay >= 0 && single.proposedTasks[0].scheduledDay <= 6);
  assert.ok(single.proposedTasks[0].scheduledSlot >= 0 && single.proposedTasks[0].scheduledSlot <= 11);

  const multi = runOfflineVoiceCommand({
    transcript: 'Remind me to prep DFN pitch deck and submit Kaggle baseline',
    blocks,
    tasks: [],
    sessions: [],
  });
  assert.equal(multi.intent, 'add_tasks');
  assert.equal(multi.proposedTasks.length, 2);
  assert.equal(multi.proposedTasks[0].categorySlug, 'dfn-founder');
  assert.equal(multi.proposedTasks[1].categorySlug, 'competitions');
});

test('offline router: start focus timer, log session, query, and briefings', () => {
  const blocks = createBalancedTemplateBlocks();
  const tasks = createStarterTasks();
  const monMorning = new Date(2026, 4, 4, 10, 0, 0);

  // Start timer
  const timerRes = runOfflineVoiceCommand({
    transcript: 'Start a 50 minute focus timer for FYP',
    blocks,
    tasks,
    sessions: [],
    now: monMorning,
  });
  assert.equal(timerRes.intent, 'start_timer');
  assert.equal(timerRes.timerAction.durationMinutes, 50);
  assert.equal(timerRes.timerAction.categorySlug, 'fyp');

  // Focus on DFN dev mode
  const devTimer = runOfflineVoiceCommand({
    transcript: 'Focus on DFN dev mode for 45 minutes',
    blocks,
    tasks,
    sessions: [],
    now: monMorning,
  });
  assert.equal(devTimer.intent, 'start_timer');
  assert.equal(devTimer.timerAction.durationMinutes, 45);
  assert.equal(devTimer.timerAction.categorySlug, 'dfn-dev');

  // Log session
  const logRes = runOfflineVoiceCommand({
    transcript: 'Log 45 minutes of Study rating 5 finished algorithms',
    blocks,
    tasks,
    sessions: [],
    now: monMorning,
  });
  assert.equal(logRes.intent, 'log_session');
  assert.equal(logRes.sessionAction.durationMinutes, 45);
  assert.equal(logRes.sessionAction.categorySlug, 'study');
  assert.equal(logRes.sessionAction.focusRating, 5);
  assert.match(logRes.sessionAction.notes.toLowerCase(), /algorithms/);

  // Schedule query: what's next
  const nextRes = runOfflineVoiceCommand({
    transcript: "What's next?",
    blocks,
    tasks,
    sessions: [],
    now: monMorning,
  });
  assert.equal(nextRes.intent, 'query');
  assert.equal(nextRes.requiresConfirmation, false);
  assert.match(nextRes.spokenReply, /Study/);
  assert.match(nextRes.spokenReply, /Deep Work/);

  // Specific day query
  const friRes = runOfflineVoiceCommand({
    transcript: "What's on Friday?",
    blocks,
    tasks,
    sessions: [],
    now: monMorning,
  });
  assert.equal(friRes.intent, 'query');
  assert.match(friRes.spokenReply, /Friday/);

  // Morning & evening briefings
  const morningBrief = runOfflineVoiceCommand({
    transcript: 'Give me my morning brief',
    blocks,
    tasks,
    sessions: [],
    now: monMorning,
  });
  assert.equal(morningBrief.intent, 'daily_brief');
  assert.equal(morningBrief.requiresConfirmation, false);
  assert.match(morningBrief.briefing.title, /Morning/i);
  assert.ok(morningBrief.briefing.priorities.length > 0);

  // Flex days & notification category voice commands
  const flexCmd = runOfflineVoiceCommand({
    transcript: 'Make Friday and Saturday flex days',
    blocks,
    tasks,
    sessions: [],
    settings: { ...DEFAULT_SETTINGS, flexDays: [] },
    now: monMorning,
  });
  assert.equal(flexCmd.intent, 'set_flex_days');
  assert.deepEqual(flexCmd.proposedFlexDays, [4, 5]);
  assert.equal(flexCmd.requiresConfirmation, true);

  const notifyCmd = runOfflineVoiceCommand({
    transcript: 'Notify me only for Study and Deep Work',
    blocks,
    tasks,
    sessions: [],
    settings: DEFAULT_SETTINGS,
    now: monMorning,
  });
  assert.equal(notifyCmd.intent, 'update_notifications');
  assert.equal(notifyCmd.notificationPatch.notifyScope, 'custom');
  assert.deepEqual(notifyCmd.notificationPatch.notifyCategories, ['study', 'deep-work']);
  assert.equal(notifyCmd.requiresConfirmation, true);

  const eveningBrief = runOfflineVoiceCommand({
    transcript: 'Evening review',
    blocks,
    tasks,
    sessions: [],
    now: new Date(2026, 4, 4, 20, 0, 0),
  });
  assert.equal(eveningBrief.intent, 'daily_brief');
  assert.match(eveningBrief.briefing.title, /Evening/i);
});

// ---------------------------------------------------------------------------
// 3. Mocked Google AI Studio REST Calls (Gemma 4 + Gemini 2.5 Flash STT)
// ---------------------------------------------------------------------------

test('processVoiceCommand calls Google AI Studio Gemma 4 with x-goog-api-key, parses fenced JSON, and validates coordinates', async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = '';
  let capturedInit = null;

  globalThis.fetch = async (url, init) => {
    capturedUrl = String(url);
    capturedInit = init;
    const fencedJson = [
      '```json',
      JSON.stringify({
        intent: 'rebalance_kitchen',
        spokenReply: 'I updated Friday afternoon for kitchen duty and protected FYP on Sunday.',
        summary: 'Kitchen duty on Fri 2-5pm + FYP relocated to Sun 10pm',
        requiresConfirmation: true,
        proposedChanges: [
          {
            dayOfWeek: 4,
            slotIndex: 3,
            newLabel: 'Kitchen Duty',
            newCategorySlug: 'kitchen',
            notes: 'Friday afternoon shift',
            isKitchenOverride: true,
            reason: 'User requested Fri 2-4pm kitchen',
          },
          {
            dayOfWeek: 6,
            slotIndex: 10,
            newLabel: 'FYP',
            newCategorySlug: 'fyp',
            notes: 'Protected FYP block',
            isKitchenOverride: false,
            reason: 'Uses Sunday Free slot',
          },
          // Invalid entries that MUST be stripped by validator:
          {
            dayOfWeek: 9,
            slotIndex: 1,
            newLabel: 'Bad Day',
            newCategorySlug: 'study',
          },
          {
            dayOfWeek: 4,
            slotIndex: 99,
            newLabel: 'Bad Slot',
            newCategorySlug: 'study',
          },
          {
            dayOfWeek: 4,
            slotIndex: 1,
            newLabel: 'Bad Category',
            newCategorySlug: 'not-a-real-slug',
          },
        ],
      }),
      '```',
    ].join('\n');

    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      text: async () =>
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: fencedJson }] } }],
        }),
    };
  };

  try {
    const blocks = createBalancedTemplateBlocks();
    const result = await processVoiceCommand({
      transcript: "I'm in the kitchen Friday afternoon",
      blocks,
      tasks: createStarterTasks(),
      sessions: [],
      settings: {
        ...DEFAULT_SETTINGS,
        apiKey: 'AIzaTestKey123',
        model: 'gemma-4-26b-a4b-it',
        useGemma: true,
      },
    });

    assert.equal(
      capturedUrl,
      'https://generativelanguage.googleapis.com/v1beta/models/gemma-4-26b-a4b-it:generateContent'
    );
    assert.equal(capturedInit.headers['x-goog-api-key'], 'AIzaTestKey123');
    assert.equal(capturedInit.headers['Content-Type'], 'application/json');

    // Confirm Gemma compatibility: no top-level systemInstruction or responseMimeType
    const sentBody = JSON.parse(capturedInit.body);
    assert.equal(sentBody.systemInstruction, undefined);
    assert.equal(sentBody.generationConfig?.responseMimeType, undefined);
    assert.equal(sentBody.contents[0].role, 'user');

    assert.equal(result.usedLlm, true);
    assert.equal(result.model, 'gemma-4-26b-a4b-it');
    assert.equal(result.intent, 'rebalance_kitchen');
    assert.equal(result.proposedChanges.length, 3);
    assert.equal(result.proposedChanges[0].currentLabel, 'Deep Work');
    assert.equal(result.proposedChanges[1].currentLabel, 'Free');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// ---------------------------------------------------------------------------
// 5. QR Sync Encoder / Decoder & Matrix Generation
// ---------------------------------------------------------------------------

test('encodeSyncPayload and decodeSyncPayload round-trip blocks, tasks, and optional API key', () => {
  const blocks = createDefaultBlocks();
  blocks[0].label = 'Deep Study';
  blocks[0].categorySlug = 'study';
  blocks[4].label = 'Kitchen Duty';
  blocks[4].categorySlug = 'kitchen';
  blocks[4].isKitchenOverride = true;

  const tasks = [
    {
      id: 't1',
      title: 'Finish Chapter 3',
      categorySlug: 'fyp',
      status: 'todo',
      priority: 'high',
      estimateMinutes: 60,
      dueDate: '2026-12-20',
      scheduledDay: 0,
      scheduledSlot: 4,
    },
  ];

  const encodedWithoutKey = encodeSyncPayload({
    blocks,
    tasks,
    settings: { ...DEFAULT_SETTINGS, apiKey: 'AIzaSecretShouldNotLeak' },
    includeApiKey: false,
  });

  assert.ok(encodedWithoutKey.code.startsWith('CADENCE1:'));
  assert.ok(encodedWithoutKey.url.includes('?sync='));
  assert.equal(encodedWithoutKey.blockCount, 2);
  assert.equal(encodedWithoutKey.taskCount, 1);
  assert.equal(encodedWithoutKey.includesApiKey, false);

  const decodedFromUrl = decodeSyncPayload(encodedWithoutKey.url);
  assert.equal(decodedFromUrl.ok, true);
  assert.equal(decodedFromUrl.blocks.length, 84);
  assert.equal(decodedFromUrl.blocks[0].label, 'Deep Study');
  assert.equal(decodedFromUrl.blocks[4].isKitchenOverride, true);
  assert.equal(decodedFromUrl.tasks.length, 1);
  assert.equal(decodedFromUrl.tasks[0].title, 'Finish Chapter 3');
  assert.equal(decodedFromUrl.summary.hasApiKey, false);
  assert.equal(decodedFromUrl.settingsPatch.apiKey, undefined);

  const encodedWithKey = encodeSyncPayload({
    blocks,
    tasks,
    settings: { ...DEFAULT_SETTINGS, apiKey: 'AIzaSecretIncluded' },
    includeApiKey: true,
  });
  const decodedFromCode = decodeSyncPayload(encodedWithKey.code);
  assert.equal(decodedFromCode.summary.hasApiKey, true);
  assert.equal(decodedFromCode.settingsPatch.apiKey, 'AIzaSecretIncluded');
});

test('generateQrMatrix produces a square boolean matrix for sync URLs', () => {
  const { size, rows } = generateQrMatrix('https://cadence.app/?sync=test123');
  assert.ok(size >= 21);
  assert.equal(rows.length, size);
  assert.equal(rows[0].length, size);
  assert.equal(typeof rows[0][0], 'boolean');
});

// ---------------------------------------------------------------------------
// 7. Custom Block Timing, Fixed-Block Conflict Detection & Exact Importer
// ---------------------------------------------------------------------------

test('normalizeTimeHHMM parses 12h, 24h, and compact time strings', () => {
  assert.equal(normalizeTimeHHMM('7:30am'), '07:30');
  assert.equal(normalizeTimeHHMM('1:45 pm'), '13:45');
  assert.equal(normalizeTimeHHMM('12:00am'), '00:00');
  assert.equal(normalizeTimeHHMM('12:15pm'), '12:15');
  assert.equal(normalizeTimeHHMM('09:05'), '09:05');
  assert.equal(normalizeTimeHHMM('9am'), '09:00');
  assert.equal(normalizeTimeHHMM('invalid'), null);
  assert.equal(parseTimeToMinutes('07:30'), 450);
});

test('findFixedBlockConflict blocks overlap with fixed slots and allows Open or flexible slots', () => {
  const blocks = [
    {
      id: 'b-fixed',
      dayOfWeek: 0,
      startTime: '09:00',
      endTime: '12:00',
      label: 'Algorithms Lecture',
      categorySlug: 'study',
      isFlexible: false,
    },
    {
      id: 'b-open',
      dayOfWeek: 0,
      startTime: '12:00',
      endTime: '13:00',
      label: 'Open',
      categorySlug: 'personal',
      isFlexible: true,
    },
    {
      id: 'b-flex',
      dayOfWeek: 0,
      startTime: '14:00',
      endTime: '16:00',
      label: 'Deep Work',
      categorySlug: 'work',
      isFlexible: true,
    },
  ];

  // Overlaps fixed block 09:00-12:00 -> conflict
  const conflict = findFixedBlockConflict({
    blocks,
    dayOfWeek: 0,
    startTime: '10:30',
    endTime: '11:30',
  });
  assert.ok(conflict);
  assert.equal(conflict.id, 'b-fixed');
  assert.equal(conflict.label, 'Algorithms Lecture');

  // Excluding the same block when editing it -> no conflict
  const selfEdit = findFixedBlockConflict({
    blocks,
    dayOfWeek: 0,
    startTime: '09:00',
    endTime: '11:30',
    excludeBlockId: 'b-fixed',
  });
  assert.equal(selfEdit, null);

  // Overlapping Open or flexible block -> no conflict
  const overOpenAndFlex = findFixedBlockConflict({
    blocks,
    dayOfWeek: 0,
    startTime: '12:15',
    endTime: '15:00',
  });
  assert.equal(overOpenAndFlex, null);
});

test('parseOfflineTimetableText preserves exact custom time ranges from CSV/text rows', () => {
  const csv = [
    'Time,Mon,Tue',
    '7:30am - 8:45am,Morning Run & Stretch,',
    '10:15 - 11:45,Compilers Lab,',
  ].join('\n');

  const changes = parseOfflineTimetableText(csv);
  assert.equal(changes.length, 2);
  assert.equal(changes[0].dayOfWeek, 0);
  assert.equal(changes[0].startTime, '07:30');
  assert.equal(changes[0].endTime, '08:45');
  assert.equal(changes[0].durationMinutes, 75);
  assert.equal(changes[0].newLabel, 'Morning Run & Stretch');

  assert.equal(changes[1].dayOfWeek, 0);
  assert.equal(changes[1].startTime, '10:15');
  assert.equal(changes[1].endTime, '11:45');
  assert.equal(changes[1].durationMinutes, 90);
  assert.equal(changes[1].newLabel, 'Compilers Lab');
});

test('detectFlexDaysFromText and parseOfflineTimetableText extract flex days and fixed/flex block flags', () => {
  const csv = [
    'Time,Mon,Fri (Flex),Sat ~',
    '9:00am - 10:30am,Algorithms (Fixed),Study,Chores (Fixed)',
    '2:00pm - 3:00pm,Deep Work ~,Review,',
  ].join('\n');

  const flexDays = detectFlexDaysFromText(csv);
  assert.deepEqual(flexDays, [4, 5]);

  const changes = parseOfflineTimetableText(csv);
  const monMorning = changes.find((c) => c.dayOfWeek === 0 && c.startTime === '09:00');
  const monAfternoon = changes.find((c) => c.dayOfWeek === 0 && c.startTime === '14:00');
  const friMorning = changes.find((c) => c.dayOfWeek === 4 && c.startTime === '09:00');
  const satMorning = changes.find((c) => c.dayOfWeek === 5 && c.startTime === '09:00');

  assert.equal(monMorning.newLabel, 'Algorithms');
  assert.equal(monMorning.isFlexible, false);

  assert.equal(monAfternoon.newLabel, 'Deep Work');
  assert.equal(monAfternoon.isFlexible, true);

  assert.equal(friMorning.newLabel, 'Study');
  assert.equal(friMorning.isFlexible, true);

  assert.equal(satMorning.newLabel, 'Chores');
  assert.equal(satMorning.isFlexible, false);
});

test('processVoiceCommand seamlessly falls back offline when Google AI Studio errors', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: false,
    status: 429,
    statusText: 'Too Many Requests',
    text: async () => JSON.stringify({ error: { message: 'Quota exceeded' } }),
  });

  try {
    const result = await processVoiceCommand({
      transcript: 'Start a 50 minute focus timer for FYP',
      blocks: createDefaultBlocks(),
      tasks: [],
      sessions: [],
      settings: {
        ...DEFAULT_SETTINGS,
        apiKey: 'AIzaTestKey123',
        useGemma: true,
      },
    });

    assert.equal(result.usedLlm, false);
    assert.equal(result.intent, 'start_timer');
    assert.equal(result.timerAction.durationMinutes, 50);
    assert.match(result.fallbackError, /Quota exceeded/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// ---------------------------------------------------------------------------
// 5. QR Sync Encoder / Decoder & Matrix Generation
// ---------------------------------------------------------------------------

test('encodeSyncPayload and decodeSyncPayload round-trip blocks, tasks, and optional API key', () => {
  const blocks = createDefaultBlocks();
  blocks[0].label = 'Deep Study';
  blocks[0].categorySlug = 'study';
  blocks[4].label = 'Kitchen Duty';
  blocks[4].categorySlug = 'kitchen';
  blocks[4].isKitchenOverride = true;

  const tasks = [
    {
      id: 't1',
      title: 'Finish Chapter 3',
      categorySlug: 'fyp',
      status: 'todo',
      priority: 'high',
      estimateMinutes: 60,
      dueDate: '2026-12-20',
      scheduledDay: 0,
      scheduledSlot: 4,
    },
  ];

  const encodedWithoutKey = encodeSyncPayload({
    blocks,
    tasks,
    settings: { ...DEFAULT_SETTINGS, apiKey: 'AIzaSecretShouldNotLeak' },
    includeApiKey: false,
  });

  assert.ok(encodedWithoutKey.code.startsWith('CADENCE1:'));
  assert.ok(encodedWithoutKey.url.includes('?sync='));
  assert.equal(encodedWithoutKey.blockCount, 2);
  assert.equal(encodedWithoutKey.taskCount, 1);
  assert.equal(encodedWithoutKey.includesApiKey, false);

  const decodedFromUrl = decodeSyncPayload(encodedWithoutKey.url);
  assert.equal(decodedFromUrl.ok, true);
  assert.equal(decodedFromUrl.blocks.length, 84);
  assert.equal(decodedFromUrl.blocks[0].label, 'Deep Study');
  assert.equal(decodedFromUrl.blocks[4].isKitchenOverride, true);
  assert.equal(decodedFromUrl.tasks.length, 1);
  assert.equal(decodedFromUrl.tasks[0].title, 'Finish Chapter 3');
  assert.equal(decodedFromUrl.summary.hasApiKey, false);
  assert.equal(decodedFromUrl.settingsPatch.apiKey, undefined);

  const encodedWithKey = encodeSyncPayload({
    blocks,
    tasks,
    settings: { ...DEFAULT_SETTINGS, apiKey: 'AIzaSecretIncluded' },
    includeApiKey: true,
  });
  const decodedFromCode = decodeSyncPayload(encodedWithKey.code);
  assert.equal(decodedFromCode.summary.hasApiKey, true);
  assert.equal(decodedFromCode.settingsPatch.apiKey, 'AIzaSecretIncluded');
});

test('generateQrMatrix produces a square boolean matrix for sync URLs', () => {
  const { size, rows } = generateQrMatrix('https://cadence.app/?sync=test123');
  assert.ok(size >= 21);
  assert.equal(rows.length, size);
  assert.equal(rows[0].length, size);
  assert.equal(typeof rows[0][0], 'boolean');
});

// ---------------------------------------------------------------------------
// 7. Custom Block Timing, Fixed-Block Conflict Detection & Exact Importer
// ---------------------------------------------------------------------------

test('normalizeTimeHHMM parses 12h, 24h, and compact time strings', () => {
  assert.equal(normalizeTimeHHMM('7:30am'), '07:30');
  assert.equal(normalizeTimeHHMM('1:45 pm'), '13:45');
  assert.equal(normalizeTimeHHMM('12:00am'), '00:00');
  assert.equal(normalizeTimeHHMM('12:15pm'), '12:15');
  assert.equal(normalizeTimeHHMM('09:05'), '09:05');
  assert.equal(normalizeTimeHHMM('9am'), '09:00');
  assert.equal(normalizeTimeHHMM('invalid'), null);
  assert.equal(parseTimeToMinutes('07:30'), 450);
});

test('findFixedBlockConflict blocks overlap with fixed slots and allows Open or flexible slots', () => {
  const blocks = [
    {
      id: 'b-fixed',
      dayOfWeek: 0,
      startTime: '09:00',
      endTime: '12:00',
      label: 'Algorithms Lecture',
      categorySlug: 'study',
      isFlexible: false,
    },
    {
      id: 'b-open',
      dayOfWeek: 0,
      startTime: '12:00',
      endTime: '13:00',
      label: 'Open',
      categorySlug: 'personal',
      isFlexible: true,
    },
    {
      id: 'b-flex',
      dayOfWeek: 0,
      startTime: '14:00',
      endTime: '16:00',
      label: 'Deep Work',
      categorySlug: 'work',
      isFlexible: true,
    },
  ];

  // Overlaps fixed block 09:00-12:00 -> conflict
  const conflict = findFixedBlockConflict({
    blocks,
    dayOfWeek: 0,
    startTime: '10:30',
    endTime: '11:30',
  });
  assert.ok(conflict);
  assert.equal(conflict.id, 'b-fixed');
  assert.equal(conflict.label, 'Algorithms Lecture');

  // Excluding the same block when editing it -> no conflict
  const selfEdit = findFixedBlockConflict({
    blocks,
    dayOfWeek: 0,
    startTime: '09:00',
    endTime: '11:30',
    excludeBlockId: 'b-fixed',
  });
  assert.equal(selfEdit, null);

  // Overlapping Open or flexible block -> no conflict
  const overOpenAndFlex = findFixedBlockConflict({
    blocks,
    dayOfWeek: 0,
    startTime: '12:15',
    endTime: '15:00',
  });
  assert.equal(overOpenAndFlex, null);
});

test('parseOfflineTimetableText preserves exact custom time ranges from CSV/text rows', () => {
  const csv = [
    'Time,Mon,Tue',
    '7:30am - 8:45am,Morning Run & Stretch,',
    '10:15 - 11:45,Compilers Lab,',
  ].join('\n');

  const changes = parseOfflineTimetableText(csv);
  assert.equal(changes.length, 2);
  assert.equal(changes[0].dayOfWeek, 0);
  assert.equal(changes[0].startTime, '07:30');
  assert.equal(changes[0].endTime, '08:45');
  assert.equal(changes[0].durationMinutes, 75);
  assert.equal(changes[0].newLabel, 'Morning Run & Stretch');

  assert.equal(changes[1].dayOfWeek, 0);
  assert.equal(changes[1].startTime, '10:15');
  assert.equal(changes[1].endTime, '11:45');
  assert.equal(changes[1].durationMinutes, 90);
  assert.equal(changes[1].newLabel, 'Compilers Lab');
});

test('detectFlexDaysFromText and parseOfflineTimetableText extract flex days and fixed/flex block flags', () => {
  const csv = [
    'Time,Mon,Fri (Flex),Sat ~',
    '9:00am - 10:30am,Algorithms (Fixed),Study,Chores (Fixed)',
    '2:00pm - 3:00pm,Deep Work ~,Review,',
  ].join('\n');

  const flexDays = detectFlexDaysFromText(csv);
  assert.deepEqual(flexDays, [4, 5]);

  const changes = parseOfflineTimetableText(csv);
  const monMorning = changes.find((c) => c.dayOfWeek === 0 && c.startTime === '09:00');
  const monAfternoon = changes.find((c) => c.dayOfWeek === 0 && c.startTime === '14:00');
  const friMorning = changes.find((c) => c.dayOfWeek === 4 && c.startTime === '09:00');
  const satMorning = changes.find((c) => c.dayOfWeek === 5 && c.startTime === '09:00');

  assert.equal(monMorning.newLabel, 'Algorithms');
  assert.equal(monMorning.isFlexible, false);

  assert.equal(monAfternoon.newLabel, 'Deep Work');
  assert.equal(monAfternoon.isFlexible, true);

  assert.equal(friMorning.newLabel, 'Study');
  assert.equal(friMorning.isFlexible, true);

  assert.equal(satMorning.newLabel, 'Chores');
  assert.equal(satMorning.isFlexible, false);
});

test('transcribeAudioWithAIStudio posts inlineData to gemini-3.8-flash and returns clean transcript', async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = '';
  let capturedHeaders = null;
  let capturedBody = null;

  globalThis.fetch = async (url, init) => {
    capturedUrl = String(url);
    capturedHeaders = init.headers;
    capturedBody = JSON.parse(init.body);
    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      text: async () =>
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: '"I am in the kitchen Friday 2 to 5"' }],
              },
            },
          ],
        }),
    };
  };

  try {
    const stt = await transcribeAudioWithAIStudio({
      apiKey: 'AIzaVoiceKey999',
      audioBase64: 'AAAAIGZ0eXBtcDQy',
      mimeType: 'audio/mp4',
      sttModel: 'gemini-3.8-flash',
    });

    assert.equal(
      capturedUrl,
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent'
    );
    assert.equal(capturedHeaders['x-goog-api-key'], 'AIzaVoiceKey999');
    assert.equal(capturedBody.contents[0].parts[1].inlineData.mimeType, 'audio/mp4');
    assert.equal(capturedBody.contents[0].parts[1].inlineData.data, 'AAAAIGZ0eXBtcDQy');
    assert.equal(stt.transcript, 'I am in the kitchen Friday 2 to 5');
    assert.ok(stt.latencyMs >= 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// ---------------------------------------------------------------------------
// 5. QR Sync Encoder / Decoder & Matrix Generation
// ---------------------------------------------------------------------------

test('encodeSyncPayload and decodeSyncPayload round-trip blocks, tasks, and optional API key', () => {
  const blocks = createDefaultBlocks();
  blocks[0].label = 'Deep Study';
  blocks[0].categorySlug = 'study';
  blocks[4].label = 'Kitchen Duty';
  blocks[4].categorySlug = 'kitchen';
  blocks[4].isKitchenOverride = true;

  const tasks = [
    {
      id: 't1',
      title: 'Finish Chapter 3',
      categorySlug: 'fyp',
      status: 'todo',
      priority: 'high',
      estimateMinutes: 60,
      dueDate: '2026-12-20',
      scheduledDay: 0,
      scheduledSlot: 4,
    },
  ];

  const encodedWithoutKey = encodeSyncPayload({
    blocks,
    tasks,
    settings: { ...DEFAULT_SETTINGS, apiKey: 'AIzaSecretShouldNotLeak' },
    includeApiKey: false,
  });

  assert.ok(encodedWithoutKey.code.startsWith('CADENCE1:'));
  assert.ok(encodedWithoutKey.url.includes('?sync='));
  assert.equal(encodedWithoutKey.blockCount, 2);
  assert.equal(encodedWithoutKey.taskCount, 1);
  assert.equal(encodedWithoutKey.includesApiKey, false);

  const decodedFromUrl = decodeSyncPayload(encodedWithoutKey.url);
  assert.equal(decodedFromUrl.ok, true);
  assert.equal(decodedFromUrl.blocks.length, 84);
  assert.equal(decodedFromUrl.blocks[0].label, 'Deep Study');
  assert.equal(decodedFromUrl.blocks[4].isKitchenOverride, true);
  assert.equal(decodedFromUrl.tasks.length, 1);
  assert.equal(decodedFromUrl.tasks[0].title, 'Finish Chapter 3');
  assert.equal(decodedFromUrl.summary.hasApiKey, false);
  assert.equal(decodedFromUrl.settingsPatch.apiKey, undefined);

  const encodedWithKey = encodeSyncPayload({
    blocks,
    tasks,
    settings: { ...DEFAULT_SETTINGS, apiKey: 'AIzaSecretIncluded' },
    includeApiKey: true,
  });
  const decodedFromCode = decodeSyncPayload(encodedWithKey.code);
  assert.equal(decodedFromCode.summary.hasApiKey, true);
  assert.equal(decodedFromCode.settingsPatch.apiKey, 'AIzaSecretIncluded');
});

test('generateQrMatrix produces a square boolean matrix for sync URLs', () => {
  const { size, rows } = generateQrMatrix('https://cadence.app/?sync=test123');
  assert.ok(size >= 21);
  assert.equal(rows.length, size);
  assert.equal(rows[0].length, size);
  assert.equal(typeof rows[0][0], 'boolean');
});

// ---------------------------------------------------------------------------
// 7. Custom Block Timing, Fixed-Block Conflict Detection & Exact Importer
// ---------------------------------------------------------------------------

test('normalizeTimeHHMM parses 12h, 24h, and compact time strings', () => {
  assert.equal(normalizeTimeHHMM('7:30am'), '07:30');
  assert.equal(normalizeTimeHHMM('1:45 pm'), '13:45');
  assert.equal(normalizeTimeHHMM('12:00am'), '00:00');
  assert.equal(normalizeTimeHHMM('12:15pm'), '12:15');
  assert.equal(normalizeTimeHHMM('09:05'), '09:05');
  assert.equal(normalizeTimeHHMM('9am'), '09:00');
  assert.equal(normalizeTimeHHMM('invalid'), null);
  assert.equal(parseTimeToMinutes('07:30'), 450);
});

test('findFixedBlockConflict blocks overlap with fixed slots and allows Open or flexible slots', () => {
  const blocks = [
    {
      id: 'b-fixed',
      dayOfWeek: 0,
      startTime: '09:00',
      endTime: '12:00',
      label: 'Algorithms Lecture',
      categorySlug: 'study',
      isFlexible: false,
    },
    {
      id: 'b-open',
      dayOfWeek: 0,
      startTime: '12:00',
      endTime: '13:00',
      label: 'Open',
      categorySlug: 'personal',
      isFlexible: true,
    },
    {
      id: 'b-flex',
      dayOfWeek: 0,
      startTime: '14:00',
      endTime: '16:00',
      label: 'Deep Work',
      categorySlug: 'work',
      isFlexible: true,
    },
  ];

  // Overlaps fixed block 09:00-12:00 -> conflict
  const conflict = findFixedBlockConflict({
    blocks,
    dayOfWeek: 0,
    startTime: '10:30',
    endTime: '11:30',
  });
  assert.ok(conflict);
  assert.equal(conflict.id, 'b-fixed');
  assert.equal(conflict.label, 'Algorithms Lecture');

  // Excluding the same block when editing it -> no conflict
  const selfEdit = findFixedBlockConflict({
    blocks,
    dayOfWeek: 0,
    startTime: '09:00',
    endTime: '11:30',
    excludeBlockId: 'b-fixed',
  });
  assert.equal(selfEdit, null);

  // Overlapping Open or flexible block -> no conflict
  const overOpenAndFlex = findFixedBlockConflict({
    blocks,
    dayOfWeek: 0,
    startTime: '12:15',
    endTime: '15:00',
  });
  assert.equal(overOpenAndFlex, null);
});

test('parseOfflineTimetableText preserves exact custom time ranges from CSV/text rows', () => {
  const csv = [
    'Time,Mon,Tue',
    '7:30am - 8:45am,Morning Run & Stretch,',
    '10:15 - 11:45,Compilers Lab,',
  ].join('\n');

  const changes = parseOfflineTimetableText(csv);
  assert.equal(changes.length, 2);
  assert.equal(changes[0].dayOfWeek, 0);
  assert.equal(changes[0].startTime, '07:30');
  assert.equal(changes[0].endTime, '08:45');
  assert.equal(changes[0].durationMinutes, 75);
  assert.equal(changes[0].newLabel, 'Morning Run & Stretch');

  assert.equal(changes[1].dayOfWeek, 0);
  assert.equal(changes[1].startTime, '10:15');
  assert.equal(changes[1].endTime, '11:45');
  assert.equal(changes[1].durationMinutes, 90);
  assert.equal(changes[1].newLabel, 'Compilers Lab');
});

test('detectFlexDaysFromText and parseOfflineTimetableText extract flex days and fixed/flex block flags', () => {
  const csv = [
    'Time,Mon,Fri (Flex),Sat ~',
    '9:00am - 10:30am,Algorithms (Fixed),Study,Chores (Fixed)',
    '2:00pm - 3:00pm,Deep Work ~,Review,',
  ].join('\n');

  const flexDays = detectFlexDaysFromText(csv);
  assert.deepEqual(flexDays, [4, 5]);

  const changes = parseOfflineTimetableText(csv);
  const monMorning = changes.find((c) => c.dayOfWeek === 0 && c.startTime === '09:00');
  const monAfternoon = changes.find((c) => c.dayOfWeek === 0 && c.startTime === '14:00');
  const friMorning = changes.find((c) => c.dayOfWeek === 4 && c.startTime === '09:00');
  const satMorning = changes.find((c) => c.dayOfWeek === 5 && c.startTime === '09:00');

  assert.equal(monMorning.newLabel, 'Algorithms');
  assert.equal(monMorning.isFlexible, false);

  assert.equal(monAfternoon.newLabel, 'Deep Work');
  assert.equal(monAfternoon.isFlexible, true);

  assert.equal(friMorning.newLabel, 'Study');
  assert.equal(friMorning.isFlexible, true);

  assert.equal(satMorning.newLabel, 'Chores');
  assert.equal(satMorning.isFlexible, false);
});

test('testGoogleAIStudioKey pings selected Gemma model with maxOutputTokens=16', async () => {
  const originalFetch = globalThis.fetch;
  let capturedBody = null;

  globalThis.fetch = async (_url, init) => {
    capturedBody = JSON.parse(init.body);
    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      text: async () =>
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'OK' }] } }],
        }),
    };
  };

  try {
    const res = await testGoogleAIStudioKey('AIzaPingKey', 'gemma-4-31b-it');
    assert.equal(res.ok, true);
    assert.equal(capturedBody.generationConfig.maxOutputTokens, 16);
    assert.match(res.message, /gemma-4-31b-it/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// ---------------------------------------------------------------------------
// 5. QR Sync Encoder / Decoder & Matrix Generation
// ---------------------------------------------------------------------------

test('encodeSyncPayload and decodeSyncPayload round-trip blocks, tasks, and optional API key', () => {
  const blocks = createDefaultBlocks();
  blocks[0].label = 'Deep Study';
  blocks[0].categorySlug = 'study';
  blocks[4].label = 'Kitchen Duty';
  blocks[4].categorySlug = 'kitchen';
  blocks[4].isKitchenOverride = true;

  const tasks = [
    {
      id: 't1',
      title: 'Finish Chapter 3',
      categorySlug: 'fyp',
      status: 'todo',
      priority: 'high',
      estimateMinutes: 60,
      dueDate: '2026-12-20',
      scheduledDay: 0,
      scheduledSlot: 4,
    },
  ];

  const encodedWithoutKey = encodeSyncPayload({
    blocks,
    tasks,
    settings: { ...DEFAULT_SETTINGS, apiKey: 'AIzaSecretShouldNotLeak' },
    includeApiKey: false,
  });

  assert.ok(encodedWithoutKey.code.startsWith('CADENCE1:'));
  assert.ok(encodedWithoutKey.url.includes('?sync='));
  assert.equal(encodedWithoutKey.blockCount, 2);
  assert.equal(encodedWithoutKey.taskCount, 1);
  assert.equal(encodedWithoutKey.includesApiKey, false);

  const decodedFromUrl = decodeSyncPayload(encodedWithoutKey.url);
  assert.equal(decodedFromUrl.ok, true);
  assert.equal(decodedFromUrl.blocks.length, 84);
  assert.equal(decodedFromUrl.blocks[0].label, 'Deep Study');
  assert.equal(decodedFromUrl.blocks[4].isKitchenOverride, true);
  assert.equal(decodedFromUrl.tasks.length, 1);
  assert.equal(decodedFromUrl.tasks[0].title, 'Finish Chapter 3');
  assert.equal(decodedFromUrl.summary.hasApiKey, false);
  assert.equal(decodedFromUrl.settingsPatch.apiKey, undefined);

  const encodedWithKey = encodeSyncPayload({
    blocks,
    tasks,
    settings: { ...DEFAULT_SETTINGS, apiKey: 'AIzaSecretIncluded' },
    includeApiKey: true,
  });
  const decodedFromCode = decodeSyncPayload(encodedWithKey.code);
  assert.equal(decodedFromCode.summary.hasApiKey, true);
  assert.equal(decodedFromCode.settingsPatch.apiKey, 'AIzaSecretIncluded');
});

test('generateQrMatrix produces a square boolean matrix for sync URLs', () => {
  const { size, rows } = generateQrMatrix('https://cadence.app/?sync=test123');
  assert.ok(size >= 21);
  assert.equal(rows.length, size);
  assert.equal(rows[0].length, size);
  assert.equal(typeof rows[0][0], 'boolean');
});

// ---------------------------------------------------------------------------
// 7. Custom Block Timing, Fixed-Block Conflict Detection & Exact Importer
// ---------------------------------------------------------------------------

test('normalizeTimeHHMM parses 12h, 24h, and compact time strings', () => {
  assert.equal(normalizeTimeHHMM('7:30am'), '07:30');
  assert.equal(normalizeTimeHHMM('1:45 pm'), '13:45');
  assert.equal(normalizeTimeHHMM('12:00am'), '00:00');
  assert.equal(normalizeTimeHHMM('12:15pm'), '12:15');
  assert.equal(normalizeTimeHHMM('09:05'), '09:05');
  assert.equal(normalizeTimeHHMM('9am'), '09:00');
  assert.equal(normalizeTimeHHMM('invalid'), null);
  assert.equal(parseTimeToMinutes('07:30'), 450);
});

test('findFixedBlockConflict blocks overlap with fixed slots and allows Open or flexible slots', () => {
  const blocks = [
    {
      id: 'b-fixed',
      dayOfWeek: 0,
      startTime: '09:00',
      endTime: '12:00',
      label: 'Algorithms Lecture',
      categorySlug: 'study',
      isFlexible: false,
    },
    {
      id: 'b-open',
      dayOfWeek: 0,
      startTime: '12:00',
      endTime: '13:00',
      label: 'Open',
      categorySlug: 'personal',
      isFlexible: true,
    },
    {
      id: 'b-flex',
      dayOfWeek: 0,
      startTime: '14:00',
      endTime: '16:00',
      label: 'Deep Work',
      categorySlug: 'work',
      isFlexible: true,
    },
  ];

  // Overlaps fixed block 09:00-12:00 -> conflict
  const conflict = findFixedBlockConflict({
    blocks,
    dayOfWeek: 0,
    startTime: '10:30',
    endTime: '11:30',
  });
  assert.ok(conflict);
  assert.equal(conflict.id, 'b-fixed');
  assert.equal(conflict.label, 'Algorithms Lecture');

  // Excluding the same block when editing it -> no conflict
  const selfEdit = findFixedBlockConflict({
    blocks,
    dayOfWeek: 0,
    startTime: '09:00',
    endTime: '11:30',
    excludeBlockId: 'b-fixed',
  });
  assert.equal(selfEdit, null);

  // Overlapping Open or flexible block -> no conflict
  const overOpenAndFlex = findFixedBlockConflict({
    blocks,
    dayOfWeek: 0,
    startTime: '12:15',
    endTime: '15:00',
  });
  assert.equal(overOpenAndFlex, null);
});

test('parseOfflineTimetableText preserves exact custom time ranges from CSV/text rows', () => {
  const csv = [
    'Time,Mon,Tue',
    '7:30am - 8:45am,Morning Run & Stretch,',
    '10:15 - 11:45,Compilers Lab,',
  ].join('\n');

  const changes = parseOfflineTimetableText(csv);
  assert.equal(changes.length, 2);
  assert.equal(changes[0].dayOfWeek, 0);
  assert.equal(changes[0].startTime, '07:30');
  assert.equal(changes[0].endTime, '08:45');
  assert.equal(changes[0].durationMinutes, 75);
  assert.equal(changes[0].newLabel, 'Morning Run & Stretch');

  assert.equal(changes[1].dayOfWeek, 0);
  assert.equal(changes[1].startTime, '10:15');
  assert.equal(changes[1].endTime, '11:45');
  assert.equal(changes[1].durationMinutes, 90);
  assert.equal(changes[1].newLabel, 'Compilers Lab');
});

test('detectFlexDaysFromText and parseOfflineTimetableText extract flex days and fixed/flex block flags', () => {
  const csv = [
    'Time,Mon,Fri (Flex),Sat ~',
    '9:00am - 10:30am,Algorithms (Fixed),Study,Chores (Fixed)',
    '2:00pm - 3:00pm,Deep Work ~,Review,',
  ].join('\n');

  const flexDays = detectFlexDaysFromText(csv);
  assert.deepEqual(flexDays, [4, 5]);

  const changes = parseOfflineTimetableText(csv);
  const monMorning = changes.find((c) => c.dayOfWeek === 0 && c.startTime === '09:00');
  const monAfternoon = changes.find((c) => c.dayOfWeek === 0 && c.startTime === '14:00');
  const friMorning = changes.find((c) => c.dayOfWeek === 4 && c.startTime === '09:00');
  const satMorning = changes.find((c) => c.dayOfWeek === 5 && c.startTime === '09:00');

  assert.equal(monMorning.newLabel, 'Algorithms');
  assert.equal(monMorning.isFlexible, false);

  assert.equal(monAfternoon.newLabel, 'Deep Work');
  assert.equal(monAfternoon.isFlexible, true);

  assert.equal(friMorning.newLabel, 'Study');
  assert.equal(friMorning.isFlexible, true);

  assert.equal(satMorning.newLabel, 'Chores');
  assert.equal(satMorning.isFlexible, false);
});

test('extractJsonObject handles raw JSON, markdown fences, and surrounding prose', () => {
  assert.deepEqual(extractJsonObject('{"intent":"query"}'), { intent: 'query' });
  assert.deepEqual(
    extractJsonObject('Sure! ```json\n{"intent":"add_tasks","summary":"ok"}\n```'),
    { intent: 'add_tasks', summary: 'ok' }
  );
  assert.deepEqual(extractJsonObject('Here you go: {"intent":"daily_brief"} Thanks!'), {
    intent: 'daily_brief',
  });
});

test('pcmBase64ToWavBase64 wraps raw 24kHz PCM in a valid RIFF/WAVE header', () => {
  // 4 bytes of PCM (2 samples of 16-bit audio)
  const pcmB64 = Buffer.from([0x01, 0x02, 0x03, 0x04]).toString('base64');
  const wavB64 = pcmBase64ToWavBase64(pcmB64, 24000);
  const wavBuf = Buffer.from(wavB64, 'base64');

  assert.equal(wavBuf.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(wavBuf.readUInt32LE(4), 36 + 4);
  assert.equal(wavBuf.subarray(8, 12).toString('ascii'), 'WAVE');
  assert.equal(wavBuf.readUInt32LE(24), 24000);
  assert.equal(wavBuf.subarray(44, 48).toString('hex'), '01020304');
});

test('synthesizeSpeechWithAIStudio calls gemini-3.8-flash-tts and converts PCM to WAV', async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = '';
  let capturedBody = null;

  const samplePcmB64 = Buffer.from([0x10, 0x20, 0x30, 0x40]).toString('base64');
  globalThis.fetch = async (url, init) => {
    capturedUrl = String(url);
    capturedBody = JSON.parse(init.body);
    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      text: async () =>
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    inlineData: {
                      mimeType: 'audio/L16;codec=pcm;rate=24000',
                      data: samplePcmB64,
                    },
                  },
                ],
              },
            },
          ],
        }),
    };
  };

  try {
    const res = await synthesizeSpeechWithAIStudio({
      apiKey: 'AIzaSpeechKey',
      text: 'Focus timer started for 50 minutes.',
      voiceName: 'Aoede',
    });

    assert.equal(
      capturedUrl,
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash-tts:generateContent'
    );
    assert.deepEqual(capturedBody.generationConfig.responseModalities, ['AUDIO']);
    assert.equal(
      capturedBody.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName,
      'Aoede'
    );
    assert.equal(res.mimeType, 'audio/wav');
    const wavBuf = Buffer.from(res.audioBase64, 'base64');
    assert.equal(wavBuf.subarray(0, 4).toString('ascii'), 'RIFF');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// ---------------------------------------------------------------------------
// 5. QR Sync Encoder / Decoder & Matrix Generation
// ---------------------------------------------------------------------------

test('encodeSyncPayload and decodeSyncPayload round-trip blocks, tasks, and optional API key', () => {
  const blocks = createDefaultBlocks();
  blocks[0].label = 'Deep Study';
  blocks[0].categorySlug = 'study';
  blocks[4].label = 'Kitchen Duty';
  blocks[4].categorySlug = 'kitchen';
  blocks[4].isKitchenOverride = true;

  const tasks = [
    {
      id: 't1',
      title: 'Finish Chapter 3',
      categorySlug: 'fyp',
      status: 'todo',
      priority: 'high',
      estimateMinutes: 60,
      dueDate: '2026-12-20',
      scheduledDay: 0,
      scheduledSlot: 4,
    },
  ];

  const encodedWithoutKey = encodeSyncPayload({
    blocks,
    tasks,
    settings: { ...DEFAULT_SETTINGS, apiKey: 'AIzaSecretShouldNotLeak' },
    includeApiKey: false,
  });

  assert.ok(encodedWithoutKey.code.startsWith('CADENCE1:'));
  assert.ok(encodedWithoutKey.url.includes('?sync='));
  assert.equal(encodedWithoutKey.blockCount, 2);
  assert.equal(encodedWithoutKey.taskCount, 1);
  assert.equal(encodedWithoutKey.includesApiKey, false);

  const decodedFromUrl = decodeSyncPayload(encodedWithoutKey.url);
  assert.equal(decodedFromUrl.ok, true);
  assert.equal(decodedFromUrl.blocks.length, 84);
  assert.equal(decodedFromUrl.blocks[0].label, 'Deep Study');
  assert.equal(decodedFromUrl.blocks[4].isKitchenOverride, true);
  assert.equal(decodedFromUrl.tasks.length, 1);
  assert.equal(decodedFromUrl.tasks[0].title, 'Finish Chapter 3');
  assert.equal(decodedFromUrl.summary.hasApiKey, false);
  assert.equal(decodedFromUrl.settingsPatch.apiKey, undefined);

  const encodedWithKey = encodeSyncPayload({
    blocks,
    tasks,
    settings: { ...DEFAULT_SETTINGS, apiKey: 'AIzaSecretIncluded' },
    includeApiKey: true,
  });
  const decodedFromCode = decodeSyncPayload(encodedWithKey.code);
  assert.equal(decodedFromCode.summary.hasApiKey, true);
  assert.equal(decodedFromCode.settingsPatch.apiKey, 'AIzaSecretIncluded');
});

test('generateQrMatrix produces a square boolean matrix for sync URLs', () => {
  const { size, rows } = generateQrMatrix('https://cadence.app/?sync=test123');
  assert.ok(size >= 21);
  assert.equal(rows.length, size);
  assert.equal(rows[0].length, size);
  assert.equal(typeof rows[0][0], 'boolean');
});

// ---------------------------------------------------------------------------
// 7. Custom Block Timing, Fixed-Block Conflict Detection & Exact Importer
// ---------------------------------------------------------------------------

test('normalizeTimeHHMM parses 12h, 24h, and compact time strings', () => {
  assert.equal(normalizeTimeHHMM('7:30am'), '07:30');
  assert.equal(normalizeTimeHHMM('1:45 pm'), '13:45');
  assert.equal(normalizeTimeHHMM('12:00am'), '00:00');
  assert.equal(normalizeTimeHHMM('12:15pm'), '12:15');
  assert.equal(normalizeTimeHHMM('09:05'), '09:05');
  assert.equal(normalizeTimeHHMM('9am'), '09:00');
  assert.equal(normalizeTimeHHMM('invalid'), null);
  assert.equal(parseTimeToMinutes('07:30'), 450);
});

test('findFixedBlockConflict blocks overlap with fixed slots and allows Open or flexible slots', () => {
  const blocks = [
    {
      id: 'b-fixed',
      dayOfWeek: 0,
      startTime: '09:00',
      endTime: '12:00',
      label: 'Algorithms Lecture',
      categorySlug: 'study',
      isFlexible: false,
    },
    {
      id: 'b-open',
      dayOfWeek: 0,
      startTime: '12:00',
      endTime: '13:00',
      label: 'Open',
      categorySlug: 'personal',
      isFlexible: true,
    },
    {
      id: 'b-flex',
      dayOfWeek: 0,
      startTime: '14:00',
      endTime: '16:00',
      label: 'Deep Work',
      categorySlug: 'work',
      isFlexible: true,
    },
  ];

  // Overlaps fixed block 09:00-12:00 -> conflict
  const conflict = findFixedBlockConflict({
    blocks,
    dayOfWeek: 0,
    startTime: '10:30',
    endTime: '11:30',
  });
  assert.ok(conflict);
  assert.equal(conflict.id, 'b-fixed');
  assert.equal(conflict.label, 'Algorithms Lecture');

  // Excluding the same block when editing it -> no conflict
  const selfEdit = findFixedBlockConflict({
    blocks,
    dayOfWeek: 0,
    startTime: '09:00',
    endTime: '11:30',
    excludeBlockId: 'b-fixed',
  });
  assert.equal(selfEdit, null);

  // Overlapping Open or flexible block -> no conflict
  const overOpenAndFlex = findFixedBlockConflict({
    blocks,
    dayOfWeek: 0,
    startTime: '12:15',
    endTime: '15:00',
  });
  assert.equal(overOpenAndFlex, null);
});

test('parseOfflineTimetableText preserves exact custom time ranges from CSV/text rows', () => {
  const csv = [
    'Time,Mon,Tue',
    '7:30am - 8:45am,Morning Run & Stretch,',
    '10:15 - 11:45,Compilers Lab,',
  ].join('\n');

  const changes = parseOfflineTimetableText(csv);
  assert.equal(changes.length, 2);
  assert.equal(changes[0].dayOfWeek, 0);
  assert.equal(changes[0].startTime, '07:30');
  assert.equal(changes[0].endTime, '08:45');
  assert.equal(changes[0].durationMinutes, 75);
  assert.equal(changes[0].newLabel, 'Morning Run & Stretch');

  assert.equal(changes[1].dayOfWeek, 0);
  assert.equal(changes[1].startTime, '10:15');
  assert.equal(changes[1].endTime, '11:45');
  assert.equal(changes[1].durationMinutes, 90);
  assert.equal(changes[1].newLabel, 'Compilers Lab');
});

test('detectFlexDaysFromText and parseOfflineTimetableText extract flex days and fixed/flex block flags', () => {
  const csv = [
    'Time,Mon,Fri (Flex),Sat ~',
    '9:00am - 10:30am,Algorithms (Fixed),Study,Chores (Fixed)',
    '2:00pm - 3:00pm,Deep Work ~,Review,',
  ].join('\n');

  const flexDays = detectFlexDaysFromText(csv);
  assert.deepEqual(flexDays, [4, 5]);

  const changes = parseOfflineTimetableText(csv);
  const monMorning = changes.find((c) => c.dayOfWeek === 0 && c.startTime === '09:00');
  const monAfternoon = changes.find((c) => c.dayOfWeek === 0 && c.startTime === '14:00');
  const friMorning = changes.find((c) => c.dayOfWeek === 4 && c.startTime === '09:00');
  const satMorning = changes.find((c) => c.dayOfWeek === 5 && c.startTime === '09:00');

  assert.equal(monMorning.newLabel, 'Algorithms');
  assert.equal(monMorning.isFlexible, false);

  assert.equal(monAfternoon.newLabel, 'Deep Work');
  assert.equal(monAfternoon.isFlexible, true);

  assert.equal(friMorning.newLabel, 'Study');
  assert.equal(friMorning.isFlexible, true);

  assert.equal(satMorning.newLabel, 'Chores');
  assert.equal(satMorning.isFlexible, false);
});

// ---------------------------------------------------------------------------
// 4. Document-to-Timetable Import Engine (CSV offline, PDF Gemini, Gemma)
// ---------------------------------------------------------------------------

test('parseOfflineTimetableText parses CSV Mon..Sun columns and time rows into proposedChanges', () => {
  const blocks = createDefaultBlocks();
  const csv = [
    'Time,Mon,Tue,Wed,Thu,Fri,Sat,Sun',
    '9am-12pm,Study,Study,Deep Work,Study,Project,Open,Rest',
    '2pm-4pm,Deep Work,Research Lab,Deep Work,Career Prep,Kitchen Duty,Open,Open',
  ].join('\n');

  const changes = parseOfflineTimetableText(csv, blocks);
  assert.ok(changes.length >= 10);

  const monMorning = changes.find((c) => c.dayOfWeek === 0 && c.slotIndex === 0);
  assert.ok(monMorning);
  assert.equal(monMorning.newLabel, 'Study');
  assert.equal(monMorning.newCategorySlug, 'study');
  assert.equal(monMorning.currentLabel, 'Open');

  const friAfternoon = changes.find((c) => c.dayOfWeek === 4 && c.slotIndex === 3);
  assert.ok(friAfternoon);
  assert.equal(friAfternoon.newLabel, 'Kitchen Duty');
  assert.equal(friAfternoon.newCategorySlug, 'kitchen-duty');
  assert.equal(friAfternoon.isKitchenOverride, true);
});

test('importTimetableFromDocument sends PDF inlineData to gemini-3.8-flash and returns VoiceCommandResult', async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = '';
  let capturedBody = null;

  globalThis.fetch = async (url, init) => {
    capturedUrl = String(url);
    capturedBody = JSON.parse(init.body);
    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      text: async () =>
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      summary: 'Imported 2 blocks from semester.pdf.',
                      spokenReply: 'I extracted 2 timetable blocks from your PDF.',
                      proposedChanges: [
                        {
                          dayOfWeek: 0,
                          slotIndex: 0,
                          newLabel: 'Algorithms Lecture',
                          newCategorySlug: 'study',
                          notes: 'Room 101',
                          reason: 'Monday 9am-12pm',
                        },
                        {
                          dayOfWeek: 2,
                          slotIndex: 3,
                          newLabel: 'Capstone Lab',
                          newCategorySlug: 'fyp',
                          notes: 'Lab B',
                          reason: 'Wednesday 2pm-4pm',
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
    };
  };

  try {
    const res = await importTimetableFromDocument({
      fileName: 'semester.pdf',
      mimeType: 'application/pdf',
      base64: 'JVBERi0xLjQK',
      blocks: createDefaultBlocks(),
      settings: { ...DEFAULT_SETTINGS, apiKey: 'AIzaPdfKey123' },
    });

    assert.equal(
      capturedUrl,
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent'
    );
    assert.equal(capturedBody.contents[0].parts[1].inlineData.mimeType, 'application/pdf');
    assert.equal(capturedBody.contents[0].parts[1].inlineData.data, 'JVBERi0xLjQK');
    assert.equal(res.intent, 'rebalance_kitchen');
    assert.equal(res.usedLlm, true);
    assert.equal(res.requiresConfirmation, true);
    assert.equal(res.proposedChanges.length, 2);
    assert.equal(res.proposedChanges[0].newLabel, 'Algorithms Lecture');
    assert.equal(res.proposedChanges[1].newCategorySlug, 'fyp');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// ---------------------------------------------------------------------------
// 5. QR Sync Encoder / Decoder & Matrix Generation
// ---------------------------------------------------------------------------

test('encodeSyncPayload and decodeSyncPayload round-trip blocks, tasks, and optional API key', () => {
  const blocks = createDefaultBlocks();
  blocks[0].label = 'Deep Study';
  blocks[0].categorySlug = 'study';
  blocks[4].label = 'Kitchen Duty';
  blocks[4].categorySlug = 'kitchen';
  blocks[4].isKitchenOverride = true;

  const tasks = [
    {
      id: 't1',
      title: 'Finish Chapter 3',
      categorySlug: 'fyp',
      status: 'todo',
      priority: 'high',
      estimateMinutes: 60,
      dueDate: '2026-12-20',
      scheduledDay: 0,
      scheduledSlot: 4,
    },
  ];

  const encodedWithoutKey = encodeSyncPayload({
    blocks,
    tasks,
    settings: { ...DEFAULT_SETTINGS, apiKey: 'AIzaSecretShouldNotLeak' },
    includeApiKey: false,
  });

  assert.ok(encodedWithoutKey.code.startsWith('CADENCE1:'));
  assert.ok(encodedWithoutKey.url.includes('?sync='));
  assert.equal(encodedWithoutKey.blockCount, 2);
  assert.equal(encodedWithoutKey.taskCount, 1);
  assert.equal(encodedWithoutKey.includesApiKey, false);

  const decodedFromUrl = decodeSyncPayload(encodedWithoutKey.url);
  assert.equal(decodedFromUrl.ok, true);
  assert.equal(decodedFromUrl.blocks.length, 84);
  assert.equal(decodedFromUrl.blocks[0].label, 'Deep Study');
  assert.equal(decodedFromUrl.blocks[4].isKitchenOverride, true);
  assert.equal(decodedFromUrl.tasks.length, 1);
  assert.equal(decodedFromUrl.tasks[0].title, 'Finish Chapter 3');
  assert.equal(decodedFromUrl.summary.hasApiKey, false);
  assert.equal(decodedFromUrl.settingsPatch.apiKey, undefined);

  const encodedWithKey = encodeSyncPayload({
    blocks,
    tasks,
    settings: { ...DEFAULT_SETTINGS, apiKey: 'AIzaSecretIncluded' },
    includeApiKey: true,
  });
  const decodedFromCode = decodeSyncPayload(encodedWithKey.code);
  assert.equal(decodedFromCode.summary.hasApiKey, true);
  assert.equal(decodedFromCode.settingsPatch.apiKey, 'AIzaSecretIncluded');
});

test('generateQrMatrix produces a square boolean matrix for sync URLs', () => {
  const { size, rows } = generateQrMatrix('https://cadence.app/?sync=test123');
  assert.ok(size >= 21);
  assert.equal(rows.length, size);
  assert.equal(rows[0].length, size);
  assert.equal(typeof rows[0][0], 'boolean');
});

// ---------------------------------------------------------------------------
// 7. Custom Block Timing, Fixed-Block Conflict Detection & Exact Importer
// ---------------------------------------------------------------------------

test('normalizeTimeHHMM parses 12h, 24h, and compact time strings', () => {
  assert.equal(normalizeTimeHHMM('7:30am'), '07:30');
  assert.equal(normalizeTimeHHMM('1:45 pm'), '13:45');
  assert.equal(normalizeTimeHHMM('12:00am'), '00:00');
  assert.equal(normalizeTimeHHMM('12:15pm'), '12:15');
  assert.equal(normalizeTimeHHMM('09:05'), '09:05');
  assert.equal(normalizeTimeHHMM('9am'), '09:00');
  assert.equal(normalizeTimeHHMM('invalid'), null);
  assert.equal(parseTimeToMinutes('07:30'), 450);
});

test('findFixedBlockConflict blocks overlap with fixed slots and allows Open or flexible slots', () => {
  const blocks = [
    {
      id: 'b-fixed',
      dayOfWeek: 0,
      startTime: '09:00',
      endTime: '12:00',
      label: 'Algorithms Lecture',
      categorySlug: 'study',
      isFlexible: false,
    },
    {
      id: 'b-open',
      dayOfWeek: 0,
      startTime: '12:00',
      endTime: '13:00',
      label: 'Open',
      categorySlug: 'personal',
      isFlexible: true,
    },
    {
      id: 'b-flex',
      dayOfWeek: 0,
      startTime: '14:00',
      endTime: '16:00',
      label: 'Deep Work',
      categorySlug: 'work',
      isFlexible: true,
    },
  ];

  // Overlaps fixed block 09:00-12:00 -> conflict
  const conflict = findFixedBlockConflict({
    blocks,
    dayOfWeek: 0,
    startTime: '10:30',
    endTime: '11:30',
  });
  assert.ok(conflict);
  assert.equal(conflict.id, 'b-fixed');
  assert.equal(conflict.label, 'Algorithms Lecture');

  // Excluding the same block when editing it -> no conflict
  const selfEdit = findFixedBlockConflict({
    blocks,
    dayOfWeek: 0,
    startTime: '09:00',
    endTime: '11:30',
    excludeBlockId: 'b-fixed',
  });
  assert.equal(selfEdit, null);

  // Overlapping Open or flexible block -> no conflict
  const overOpenAndFlex = findFixedBlockConflict({
    blocks,
    dayOfWeek: 0,
    startTime: '12:15',
    endTime: '15:00',
  });
  assert.equal(overOpenAndFlex, null);
});

test('parseOfflineTimetableText preserves exact custom time ranges from CSV/text rows', () => {
  const csv = [
    'Time,Mon,Tue',
    '7:30am - 8:45am,Morning Run & Stretch,',
    '10:15 - 11:45,Compilers Lab,',
  ].join('\n');

  const changes = parseOfflineTimetableText(csv);
  assert.equal(changes.length, 2);
  assert.equal(changes[0].dayOfWeek, 0);
  assert.equal(changes[0].startTime, '07:30');
  assert.equal(changes[0].endTime, '08:45');
  assert.equal(changes[0].durationMinutes, 75);
  assert.equal(changes[0].newLabel, 'Morning Run & Stretch');

  assert.equal(changes[1].dayOfWeek, 0);
  assert.equal(changes[1].startTime, '10:15');
  assert.equal(changes[1].endTime, '11:45');
  assert.equal(changes[1].durationMinutes, 90);
  assert.equal(changes[1].newLabel, 'Compilers Lab');
});

test('detectFlexDaysFromText and parseOfflineTimetableText extract flex days and fixed/flex block flags', () => {
  const csv = [
    'Time,Mon,Fri (Flex),Sat ~',
    '9:00am - 10:30am,Algorithms (Fixed),Study,Chores (Fixed)',
    '2:00pm - 3:00pm,Deep Work ~,Review,',
  ].join('\n');

  const flexDays = detectFlexDaysFromText(csv);
  assert.deepEqual(flexDays, [4, 5]);

  const changes = parseOfflineTimetableText(csv);
  const monMorning = changes.find((c) => c.dayOfWeek === 0 && c.startTime === '09:00');
  const monAfternoon = changes.find((c) => c.dayOfWeek === 0 && c.startTime === '14:00');
  const friMorning = changes.find((c) => c.dayOfWeek === 4 && c.startTime === '09:00');
  const satMorning = changes.find((c) => c.dayOfWeek === 5 && c.startTime === '09:00');

  assert.equal(monMorning.newLabel, 'Algorithms');
  assert.equal(monMorning.isFlexible, false);

  assert.equal(monAfternoon.newLabel, 'Deep Work');
  assert.equal(monAfternoon.isFlexible, true);

  assert.equal(friMorning.newLabel, 'Study');
  assert.equal(friMorning.isFlexible, true);

  assert.equal(satMorning.newLabel, 'Chores');
  assert.equal(satMorning.isFlexible, false);
});

test('importTimetableFromDocument uses Gemma 4 for CSV when useGemma+apiKey are set, and falls back offline otherwise', async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = '';

  globalThis.fetch = async (url) => {
    capturedUrl = String(url);
    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      text: async () =>
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      summary: 'Gemma mapped 1 block from schedule.csv.',
                      spokenReply: 'Mapped 1 block using Gemma.',
                      proposedChanges: [
                        {
                          dayOfWeek: 1,
                          slotIndex: 1,
                          newLabel: 'Deep Work',
                          newCategorySlug: 'dfn-dev',
                          notes: '',
                          reason: 'Tuesday 12pm',
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
    };
  };

  try {
    const gemmaRes = await importTimetableFromDocument({
      fileName: 'schedule.csv',
      mimeType: 'text/csv',
      textContent: 'Time,Mon,Tue\n12pm,Open,Deep Work',
      blocks: createDefaultBlocks(),
      settings: {
        ...DEFAULT_SETTINGS,
        apiKey: 'AIzaGemmaKey',
        model: 'gemma-4-26b-a4b-it',
        useGemma: true,
      },
    });
    assert.equal(
      capturedUrl,
      'https://generativelanguage.googleapis.com/v1beta/models/gemma-4-26b-a4b-it:generateContent'
    );
    assert.equal(gemmaRes.usedLlm, true);
    assert.equal(gemmaRes.proposedChanges.length, 1);
    assert.equal(gemmaRes.proposedChanges[0].newCategorySlug, 'dfn-dev');

    const offlineRes = await importTimetableFromDocument({
      fileName: 'schedule.csv',
      mimeType: 'text/csv',
      textContent: 'Time,Mon,Tue\n12pm,Study,Deep Work',
      blocks: createDefaultBlocks(),
      settings: { ...DEFAULT_SETTINGS, apiKey: '' },
    });
    assert.equal(offlineRes.usedLlm, false);
    assert.equal(offlineRes.intent, 'rebalance_kitchen');
    assert.equal(offlineRes.proposedChanges.length, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// ---------------------------------------------------------------------------
// 5. QR Sync Encoder / Decoder & Matrix Generation
// ---------------------------------------------------------------------------

test('encodeSyncPayload and decodeSyncPayload round-trip blocks, tasks, and optional API key', () => {
  const blocks = createDefaultBlocks();
  blocks[0].label = 'Deep Study';
  blocks[0].categorySlug = 'study';
  blocks[4].label = 'Kitchen Duty';
  blocks[4].categorySlug = 'kitchen';
  blocks[4].isKitchenOverride = true;

  const tasks = [
    {
      id: 't1',
      title: 'Finish Chapter 3',
      categorySlug: 'fyp',
      status: 'todo',
      priority: 'high',
      estimateMinutes: 60,
      dueDate: '2026-12-20',
      scheduledDay: 0,
      scheduledSlot: 4,
    },
  ];

  const encodedWithoutKey = encodeSyncPayload({
    blocks,
    tasks,
    settings: { ...DEFAULT_SETTINGS, apiKey: 'AIzaSecretShouldNotLeak' },
    includeApiKey: false,
  });

  assert.ok(encodedWithoutKey.code.startsWith('CADENCE1:'));
  assert.ok(encodedWithoutKey.url.includes('?sync='));
  assert.equal(encodedWithoutKey.blockCount, 2);
  assert.equal(encodedWithoutKey.taskCount, 1);
  assert.equal(encodedWithoutKey.includesApiKey, false);

  const decodedFromUrl = decodeSyncPayload(encodedWithoutKey.url);
  assert.equal(decodedFromUrl.ok, true);
  assert.equal(decodedFromUrl.blocks.length, 84);
  assert.equal(decodedFromUrl.blocks[0].label, 'Deep Study');
  assert.equal(decodedFromUrl.blocks[4].isKitchenOverride, true);
  assert.equal(decodedFromUrl.tasks.length, 1);
  assert.equal(decodedFromUrl.tasks[0].title, 'Finish Chapter 3');
  assert.equal(decodedFromUrl.summary.hasApiKey, false);
  assert.equal(decodedFromUrl.settingsPatch.apiKey, undefined);

  const encodedWithKey = encodeSyncPayload({
    blocks,
    tasks,
    settings: { ...DEFAULT_SETTINGS, apiKey: 'AIzaSecretIncluded' },
    includeApiKey: true,
  });
  const decodedFromCode = decodeSyncPayload(encodedWithKey.code);
  assert.equal(decodedFromCode.summary.hasApiKey, true);
  assert.equal(decodedFromCode.settingsPatch.apiKey, 'AIzaSecretIncluded');
});

test('generateQrMatrix produces a square boolean matrix for sync URLs', () => {
  const { size, rows } = generateQrMatrix('https://cadence.app/?sync=test123');
  assert.ok(size >= 21);
  assert.equal(rows.length, size);
  assert.equal(rows[0].length, size);
  assert.equal(typeof rows[0][0], 'boolean');
});

// ---------------------------------------------------------------------------
// 7. Custom Block Timing, Fixed-Block Conflict Detection & Exact Importer
// ---------------------------------------------------------------------------

test('normalizeTimeHHMM parses 12h, 24h, and compact time strings', () => {
  assert.equal(normalizeTimeHHMM('7:30am'), '07:30');
  assert.equal(normalizeTimeHHMM('1:45 pm'), '13:45');
  assert.equal(normalizeTimeHHMM('12:00am'), '00:00');
  assert.equal(normalizeTimeHHMM('12:15pm'), '12:15');
  assert.equal(normalizeTimeHHMM('09:05'), '09:05');
  assert.equal(normalizeTimeHHMM('9am'), '09:00');
  assert.equal(normalizeTimeHHMM('invalid'), null);
  assert.equal(parseTimeToMinutes('07:30'), 450);
});

test('findFixedBlockConflict blocks overlap with fixed slots and allows Open or flexible slots', () => {
  const blocks = [
    {
      id: 'b-fixed',
      dayOfWeek: 0,
      startTime: '09:00',
      endTime: '12:00',
      label: 'Algorithms Lecture',
      categorySlug: 'study',
      isFlexible: false,
    },
    {
      id: 'b-open',
      dayOfWeek: 0,
      startTime: '12:00',
      endTime: '13:00',
      label: 'Open',
      categorySlug: 'personal',
      isFlexible: true,
    },
    {
      id: 'b-flex',
      dayOfWeek: 0,
      startTime: '14:00',
      endTime: '16:00',
      label: 'Deep Work',
      categorySlug: 'work',
      isFlexible: true,
    },
  ];

  // Overlaps fixed block 09:00-12:00 -> conflict
  const conflict = findFixedBlockConflict({
    blocks,
    dayOfWeek: 0,
    startTime: '10:30',
    endTime: '11:30',
  });
  assert.ok(conflict);
  assert.equal(conflict.id, 'b-fixed');
  assert.equal(conflict.label, 'Algorithms Lecture');

  // Excluding the same block when editing it -> no conflict
  const selfEdit = findFixedBlockConflict({
    blocks,
    dayOfWeek: 0,
    startTime: '09:00',
    endTime: '11:30',
    excludeBlockId: 'b-fixed',
  });
  assert.equal(selfEdit, null);

  // Overlapping Open or flexible block -> no conflict
  const overOpenAndFlex = findFixedBlockConflict({
    blocks,
    dayOfWeek: 0,
    startTime: '12:15',
    endTime: '15:00',
  });
  assert.equal(overOpenAndFlex, null);
});

test('parseOfflineTimetableText preserves exact custom time ranges from CSV/text rows', () => {
  const csv = [
    'Time,Mon,Tue',
    '7:30am - 8:45am,Morning Run & Stretch,',
    '10:15 - 11:45,Compilers Lab,',
  ].join('\n');

  const changes = parseOfflineTimetableText(csv);
  assert.equal(changes.length, 2);
  assert.equal(changes[0].dayOfWeek, 0);
  assert.equal(changes[0].startTime, '07:30');
  assert.equal(changes[0].endTime, '08:45');
  assert.equal(changes[0].durationMinutes, 75);
  assert.equal(changes[0].newLabel, 'Morning Run & Stretch');

  assert.equal(changes[1].dayOfWeek, 0);
  assert.equal(changes[1].startTime, '10:15');
  assert.equal(changes[1].endTime, '11:45');
  assert.equal(changes[1].durationMinutes, 90);
  assert.equal(changes[1].newLabel, 'Compilers Lab');
});

test('detectFlexDaysFromText and parseOfflineTimetableText extract flex days and fixed/flex block flags', () => {
  const csv = [
    'Time,Mon,Fri (Flex),Sat ~',
    '9:00am - 10:30am,Algorithms (Fixed),Study,Chores (Fixed)',
    '2:00pm - 3:00pm,Deep Work ~,Review,',
  ].join('\n');

  const flexDays = detectFlexDaysFromText(csv);
  assert.deepEqual(flexDays, [4, 5]);

  const changes = parseOfflineTimetableText(csv);
  const monMorning = changes.find((c) => c.dayOfWeek === 0 && c.startTime === '09:00');
  const monAfternoon = changes.find((c) => c.dayOfWeek === 0 && c.startTime === '14:00');
  const friMorning = changes.find((c) => c.dayOfWeek === 4 && c.startTime === '09:00');
  const satMorning = changes.find((c) => c.dayOfWeek === 5 && c.startTime === '09:00');

  assert.equal(monMorning.newLabel, 'Algorithms');
  assert.equal(monMorning.isFlexible, false);

  assert.equal(monAfternoon.newLabel, 'Deep Work');
  assert.equal(monAfternoon.isFlexible, true);

  assert.equal(friMorning.newLabel, 'Study');
  assert.equal(friMorning.isFlexible, true);

  assert.equal(satMorning.newLabel, 'Chores');
  assert.equal(satMorning.isFlexible, false);
});


// ---------------------------------------------------------------------------
// 8. OpenRouter Free Text Models & Fish Audio STT
// ---------------------------------------------------------------------------

test('processVoiceCommand uses OpenRouter chat/completions for sk-or keys and falls back to openrouter/free on 429', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, headers: init.headers, model: body.model });
    if (body.model === 'google/gemma-4-26b-a4b-it:free') {
      return {
        ok: false,
        status: 429,
        text: async () => JSON.stringify({ error: { message: 'Rate limited' } }),
      };
    }
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  intent: 'daily_brief',
                  spokenReply: 'Your focus window is ready.',
                  summary: 'Daily briefing via OpenRouter.',
                  requiresConfirmation: false,
                  briefing: {
                    title: 'Morning Brief',
                    priorities: ['Study block at 9am'],
                    warnings: [],
                    microAdjustments: [],
                  },
                }),
              },
            },
          ],
        }),
    };
  };

  try {
    const res = await processVoiceCommand({
      transcript: 'Give me my daily briefing',
      blocks: createDefaultBlocks(),
      tasks: [],
      sessions: [],
      checkins: [],
      settings: {
        ...DEFAULT_SETTINGS,
        apiKey: 'sk-or-v1-test-key',
        model: 'google/gemma-4-26b-a4b-it:free',
        useGemma: true,
      },
    });

    assert.equal(calls.length, 2);
    assert.equal(calls[0].url, 'https://openrouter.ai/api/v1/chat/completions');
    assert.equal(calls[0].headers.Authorization, 'Bearer sk-or-v1-test-key');
    assert.equal(calls[0].model, 'google/gemma-4-26b-a4b-it:free');
    assert.equal(calls[1].model, 'openrouter/free');
    assert.equal(res.usedLlm, true);
    assert.equal(res.model, 'openrouter/free');
    assert.equal(res.intent, 'daily_brief');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('transcribeAudioWithAIStudio routes non-AIza keys to OpenRouter fish-audio/transcribe-2-pro:free', async () => {
  const originalFetch = globalThis.fetch;
  let captured = null;
  globalThis.fetch = async (url, init) => {
    captured = { url, headers: init.headers, body: JSON.parse(init.body) };
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          text: 'Set Friday as a flex day',
          usage: { seconds: 2.1, cost: 0 },
        }),
    };
  };

  try {
    const res = await transcribeAudioWithAIStudio({
      apiKey: 'sk-or-v1-test-key',
      audioBase64: 'UklGRg==',
      mimeType: 'audio/mp4',
    });

    assert.equal(captured.url, 'https://openrouter.ai/api/v1/audio/transcriptions');
    assert.equal(captured.headers.Authorization, 'Bearer sk-or-v1-test-key');
    assert.equal(captured.body.model, 'fish-audio/transcribe-2-pro:free');
    assert.equal(captured.body.input_audio.format, 'm4a');
    assert.equal(res.transcript, 'Set Friday as a flex day');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('synthesizeSpeechWithOpenRouter calls OpenRouter /audio/speech with fish-audio/s3-pro:free', async () => {
  const { synthesizeSpeechWithOpenRouter } = await import('../src/services/gemmaStudio.js');
  const originalFetch = globalThis.fetch;
  let captured = null;
  globalThis.fetch = async (url, init) => {
    captured = { url, headers: init.headers, body: JSON.parse(init.body) };
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => new Uint8Array([73, 68, 51, 3]).buffer,
    };
  };

  try {
    const res = await synthesizeSpeechWithOpenRouter({
      apiKey: 'sk-or-v1-test-key',
      text: 'Focus session started',
      voiceName: 'Fenrir',
    });

    assert.equal(captured.url, 'https://openrouter.ai/api/v1/audio/speech');
    assert.equal(captured.headers.Authorization, 'Bearer sk-or-v1-test-key');
    assert.equal(captured.body.model, 'fish-audio/s3-pro:free');
    assert.equal(captured.body.voice, 'fenrir');
    assert.equal(res.mimeType, 'audio/mpeg');
    assert.ok(res.audioBase64.length > 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// ---------------------------------------------------------------------------
// 9. QR Sync Custom Categories & Empty Import Notes
// ---------------------------------------------------------------------------

test('encodeSyncPayload and decodeSyncPayload preserve custom categories and custom-timed blocks', () => {
  const blocks = createDefaultBlocks();
  blocks[0] = {
    ...blocks[0],
    label: 'Algorithms Lecture',
    categorySlug: 'algorithms',
    notes: '',
  };
  blocks.push({
    id: 'custom-run',
    dayOfWeek: 0,
    slotIndex: null,
    startTime: '07:30',
    endTime: '08:45',
    durationMinutes: 75,
    label: 'Morning Run',
    categorySlug: 'fitness',
    notes: '',
    isFlexible: false,
    isKitchenOverride: false,
  });

  const categories = [
    { slug: 'personal', name: 'Open', color: '#9CA3AF' },
    { slug: 'algorithms', name: 'Algorithms', color: '#2563EB' },
    { slug: 'fitness', name: 'Fitness', color: '#16A34A' },
  ];

  const encoded = encodeSyncPayload({ blocks, tasks: [], categories, settings: {} });
  const decoded = decodeSyncPayload(encoded.code);

  assert.equal(decoded.ok, true);
  assert.equal(decoded.categories.length, 2);
  assert.equal(decoded.categories[0].newCategorySlug, 'algorithms');
  assert.equal(decoded.categories[0].newCategoryName, 'Algorithms');
  assert.equal(decoded.categories[0].color, '#2563EB');

  const algoBlk = decoded.blocks.find((b) => b.dayOfWeek === 0 && b.slotIndex === 0);
  assert.equal(algoBlk.categorySlug, 'algorithms');

  const runBlk = decoded.blocks.find((b) => b.label === 'Morning Run');
  assert.ok(runBlk);
  assert.equal(runBlk.startTime, '07:30');
  assert.equal(runBlk.endTime, '08:45');
  assert.equal(runBlk.categorySlug, 'fitness');
});

test('parseOfflineTimetableText leaves imported block notes empty', () => {
  const csv = ['Time,Mon,Tue', '9am - 10am,Study,'].join('\n');
  const changes = parseOfflineTimetableText(csv);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].notes, '');
});
