/**
 * Document-to-Timetable Import Engine for Cadence Mobile.
 * Supports .pdf (Gemini 2.5 Flash multimodal), .docx (JSZip XML extraction),
 * .xlsx / .xls (SheetJS), and .csv / .tsv / .txt (Gemma 4 or offline parser).
 *
 * Pure ES6 JavaScript (zero React Native imports) so it runs in Expo & Node tests.
 */

import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import {
  DAYS,
  SLOTS,
  formatCategoryDisplayName,
  normalizeTimeHHMM,
  parseTimeToMinutes,
  slugifyCategory,
} from '../data/seed.js';
import {
  AI_STUDIO_BASE_URL,
  callOpenRouterChat,
  extractJsonObject,
  isGoogleAIStudioKey,
} from './gemmaStudio.js';

const DAY_ALIASES = {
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

const CATEGORY_HINTS = [
  ['kitchen', ['kitchen', 'cook', 'cooking', 'meal prep', 'dishes']],
  ['meals', ['lunch', 'dinner', 'breakfast', 'brunch', 'supper', 'meal']],
  ['dfn-founder', ['founder', 'strategy', 'pitch', 'roadmap', 'investor', 'outreach']],
  ['dfn-dev', ['deep work', 'dev mode', 'dfn', 'coding', 'code', 'software', 'api', 'backend', 'frontend', 'build']],
  ['fyp', ['fyp', 'project', 'thesis', 'dissertation', 'research', 'lab']],
  ['study', ['study', 'lecture', 'class', 'course', 'exam', 'revision', 'homework', 'assignment', 'tutorial']],
  ['competitions', ['competition', 'practice', 'kaggle', 'hackathon', 'contest', 'leetcode']],
  ['career', ['career', 'interview', 'resume', 'cv', 'internship', 'job', 'portfolio']],
  ['asc', ['community', 'club', 'society', 'meeting', 'committee', 'asc']],
  ['reading', ['reading', 'read', 'book', 'paper', 'article']],
  ['buffer', ['buffer', 'admin', 'catch up', 'catch-up', 'cleanup']],
];

function inferCategorySlug(label) {
  const lower = String(label || '').trim().toLowerCase();
  if (!lower || ['open', 'free', 'none', 'empty', '-'].includes(lower)) {
    return 'personal';
  }
  return slugifyCategory(label);
}

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function decodeBase64ToUtf8(base64) {
  let raw = String(base64 || '').trim();
  if (raw.startsWith('data:')) {
    const b64Idx = raw.indexOf(';base64,');
    if (b64Idx !== -1) {
      raw = raw.slice(b64Idx + 8);
    } else {
      const commaIdx = raw.indexOf(',');
      if (commaIdx !== -1) {
        try {
          return decodeURIComponent(raw.slice(commaIdx + 1));
        } catch {
          return raw.slice(commaIdx + 1);
        }
      }
    }
  }
  const clean = raw.replace(/\s+/g, '');
  if (!clean) return '';
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(clean, 'base64').toString('utf8');
  }
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

/**
 * Extract table rows (<w:tr>) and paragraphs (<w:p>) from a .docx base64 archive.
 */
export async function extractDocxText(base64) {
  const zip = await JSZip.loadAsync(String(base64 || ''), { base64: true });
  const docFile = zip.file('word/document.xml');
  if (!docFile) {
    throw new Error('Invalid .docx file: missing word/document.xml');
  }
  const xml = await docFile.async('string');
  const lines = [];

  // Extract <w:tr> table rows first
  const rowMatches = xml.match(/<w:tr[\s>][\s\S]*?<\/w:tr>/g) || [];
  for (const rowXml of rowMatches) {
    const cellMatches = rowXml.match(/<w:tc[\s>][\s\S]*?<\/w:tc>/g) || [];
    const cells = cellMatches.map((cellXml) => {
      const textParts = [];
      const tMatches = cellXml.match(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g) || [];
      for (const t of tMatches) {
        const inner = t.replace(/<w:t(?:\s[^>]*)?>/, '').replace(/<\/w:t>$/, '');
        textParts.push(decodeXmlEntities(inner));
      }
      return textParts.join(' ').replace(/\s+/g, ' ').trim();
    });
    if (cells.some(Boolean)) {
      lines.push(cells.join(' | '));
    }
  }

  // Also extract standalone paragraphs outside tables
  const xmlWithoutTables = xml.replace(/<w:tbl[\s>][\s\S]*?<\/w:tbl>/g, '');
  const pMatches = xmlWithoutTables.match(/<w:p[\s>][\s\S]*?<\/w:p>/g) || [];
  for (const pXml of pMatches) {
    const textParts = [];
    const tMatches = pXml.match(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g) || [];
    for (const t of tMatches) {
      const inner = t.replace(/<w:t(?:\s[^>]*)?>/, '').replace(/<\/w:t>$/, '');
      textParts.push(decodeXmlEntities(inner));
    }
    const line = textParts.join('').replace(/\s+/g, ' ').trim();
    if (line) lines.push(line);
  }

  return lines.join('\n');
}

/**
 * Extract CSV/text rows from an .xlsx or .xls base64 workbook using SheetJS.
 */
export function extractSpreadsheetText(base64) {
  const wb = XLSX.read(String(base64 || ''), { type: 'base64' });
  const parts = [];
  for (const sheetName of wb.SheetNames || []) {
    const sheet = wb.Sheets[sheetName];
    if (!sheet) continue;
    const csv = XLSX.utils.sheet_to_csv(sheet, { blankrows: false });
    if (csv && csv.trim()) {
      if (wb.SheetNames.length > 1) {
        parts.push(`# ${sheetName}\n${csv.trim()}`);
      } else {
        parts.push(csv.trim());
      }
    }
  }
  return parts.join('\n\n');
}

function splitDelimitedRow(line, delimiter) {
  if (delimiter !== ',') {
    return line.split(delimiter).map((c) => c.trim());
  }
  const cells = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function detectDayIndex(token) {
  const clean = String(token || '')
    .trim()
    .toLowerCase()
    .replace(/\((?:flex|flexible|fixed|core)\)/g, '')
    .replace(/\[(?:flex|flexible|fixed|core)\]/g, '')
    .replace(/\b(?:flex|flexible|fixed|core)\b/g, '')
    .replace(/[^a-z]/g, '');
  return DAY_ALIASES[clean] ?? null;
}

function hourToSlotIndex(hour24) {
  if (hour24 >= 9 && hour24 <= 11) return 0;
  if (hour24 === 12) return 1;
  if (hour24 === 13) return 2;
  if (hour24 === 14 || hour24 === 15) return 3;
  if (hour24 === 16) return 4;
  if (hour24 === 17) return 5;
  if (hour24 === 18) return 6;
  if (hour24 === 19) return 7;
  if (hour24 === 20) return 8;
  if (hour24 === 21) return 9;
  if (hour24 === 22) return 10;
  if (hour24 === 23) return 11;
  return null;
}

function parseHourToken(raw, merHint = null) {
  const m = String(raw || '')
    .trim()
    .toLowerCase()
    .match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const mer = m[3] || merHint;
  if (mer === 'pm' && h < 12) h += 12;
  if (mer === 'am' && h === 12) h = 0;
  return h;
}

function parseTimeToSlotIndices(timeText) {
  const clean = String(timeText || '')
    .trim()
    .toLowerCase()
    .replace(/[–—]/g, '-');
  if (!clean) return [];

  const rangeMatch = clean.match(
    /(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*(?:-|to)\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)/
  );
  if (rangeMatch) {
    const endMer = rangeMatch[2].match(/(am|pm)/)?.[1] || null;
    let startH = parseHourToken(rangeMatch[1], endMer);
    let endH = parseHourToken(rangeMatch[2], null);
    if (startH !== null && endH !== null) {
      if (endH === 0) endH = 24;
      if (endH < startH && endH <= 12) endH += 12;
      const slots = new Set();
      for (let h = startH; h < endH; h += 1) {
        const s = hourToSlotIndex(h);
        if (s !== null) slots.add(s);
      }
      if (slots.size > 0) return Array.from(slots);
    }
  }

  const singleMatch = clean.match(/(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)/);
  if (singleMatch) {
    let h = parseHourToken(singleMatch[1], null);
    if (h !== null) {
      if (h >= 1 && h <= 8 && !singleMatch[1].includes('am')) {
        h += 12;
      }
      const s = hourToSlotIndex(h);
      if (s !== null) return [s];
    }
  }

  return [];
}

function parseTimeRangeExact(timeText) {
  const clean = String(timeText || '')
    .trim()
    .toLowerCase()
    .replace(/[–—]/g, '-');
  if (!clean) return null;

  const rangeMatch = clean.match(
    /(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*(?:-|to)\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)/
  );
  if (rangeMatch) {
    const endMer = rangeMatch[2].match(/(am|pm)/)?.[1] || null;
    let startStr = rangeMatch[1].trim();
    if (endMer && !/(am|pm)/.test(startStr)) {
      startStr = `${startStr}${endMer}`;
    }
    let startTime = normalizeTimeHHMM(startStr);
    let endTime = normalizeTimeHHMM(rangeMatch[2]);
    if (startTime && endTime) {
      let startMin = parseTimeToMinutes(startTime);
      let endMin = parseTimeToMinutes(endTime);
      if (endMin === 0) {
        endTime = '24:00';
        endMin = 24 * 60;
      }
      if (endMin <= startMin && endMin <= 12 * 60) {
        endMin += 12 * 60;
        const eh = Math.floor(endMin / 60);
        const em = endMin % 60;
        endTime = `${String(eh).padStart(2, '0')}:${String(em).padStart(2, '0')}`;
      }
      if (endMin > startMin) {
        const startH = Math.floor(startMin / 60);
        const matchingSlot = SLOTS.find(
          (s) => s.startTime === startTime && s.endTime === endTime
        );
        return {
          startTime,
          endTime,
          durationMinutes: endMin - startMin,
          slotIndex: matchingSlot ? matchingSlot.slotIndex : hourToSlotIndex(startH),
        };
      }
    }
  }

  const singleMatch = clean.match(/(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)/);
  if (singleMatch) {
    let startTime = normalizeTimeHHMM(singleMatch[1]);
    if (startTime) {
      let startMin = parseTimeToMinutes(startTime);
      if (startMin >= 60 && startMin <= 8 * 60 && !singleMatch[1].includes('am')) {
        startMin += 12 * 60;
        const sh = Math.floor(startMin / 60);
        const sm = startMin % 60;
        startTime = `${String(sh).padStart(2, '0')}:${String(sm).padStart(2, '0')}`;
      }
      const startH = Math.floor(startMin / 60);
      const slotIdx = hourToSlotIndex(startH);
      const endMin = Math.min(24 * 60, startMin + 60);
      const eh = Math.floor(endMin / 60);
      const em = endMin % 60;
      return {
        startTime,
        endTime: `${String(eh).padStart(2, '0')}:${String(em).padStart(2, '0')}`,
        durationMinutes: endMin - startMin,
        slotIndex: slotIdx,
      };
    }
  }

  return null;
}

function isSkippableCell(label) {
  const lower = String(label || '').trim().toLowerCase();
  return !lower || lower === '-' || lower === '—' || lower === 'n/a' || lower === 'none' || lower === 'open';
}

function parseFlexAndLabel(rawText, defaultFlex = false) {
  let text = String(rawText || '').trim();
  let isFlexible = Boolean(defaultFlex);

  if (/(\((?:flex|flexible)\)|\[(?:flex|flexible)\]|~$|\s~$|^~)/i.test(text)) {
    isFlexible = true;
    text = text
      .replace(/\((?:flex|flexible)\)/gi, '')
      .replace(/\[(?:flex|flexible)\]/gi, '')
      .replace(/~/g, '')
      .trim();
  } else if (/(\((?:fixed|core)\)|\[(?:fixed|core)\]|🔒)/i.test(text)) {
    isFlexible = false;
    text = text
      .replace(/\((?:fixed|core)\)/gi, '')
      .replace(/\[(?:fixed|core)\]/gi, '')
      .replace(/🔒/g, '')
      .trim();
  }

  return { label: text, isFlexible };
}

export function detectFlexDaysFromText(text) {
  const flexDays = new Set();
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of lines) {
    const delimiter = line.includes('|')
      ? '|'
      : line.includes('\t')
      ? '\t'
      : line.includes(',')
      ? ','
      : null;
    if (delimiter) {
      const cells = splitDelimitedRow(line, delimiter);
      const dayMatches = cells.filter((c) => detectDayIndex(c) !== null);
      if (dayMatches.length >= 2) {
        cells.forEach((cell) => {
          const d = detectDayIndex(cell);
          if (d !== null && /(\bflex\b|\bflexible\b|~|\*)/i.test(cell)) {
            flexDays.add(d);
          }
        });
      }
    }
    const lineFlex = line.match(
      /^flex(?:ible)?\s*days?\s*[:\-]\s*(.+)$/i
    );
    if (lineFlex) {
      lineFlex[1].split(/[,;\s]+/).forEach((tok) => {
        const d = detectDayIndex(tok);
        if (d !== null) flexDays.add(d);
      });
    }
  }
  return Array.from(flexDays).sort((a, b) => a - b);
}

/**
 * Deterministic offline parser for CSV, TSV, pipe-delimited tables, and day+time lines.
 * Preserves exact custom startTime & endTime ranges.
 */
export function parseOfflineTimetableText(text, currentBlocks = []) {
  const lines = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const byKey = new Map(currentBlocks.map((b) => [`${b.dayOfWeek}-${b.slotIndex}`, b]));
  const changesByKey = new Map();

  let headerDayColumns = null; // Map colIndex -> dayOfWeek (0..6)
  const detectedFlexDays = new Set(detectFlexDaysFromText(text));

  for (const line of lines) {
    const delimiter = line.includes('|')
      ? '|'
      : line.includes('\t')
      ? '\t'
      : line.includes(',')
      ? ','
      : null;

    if (delimiter) {
      const cells = splitDelimitedRow(line, delimiter);
      const detectedCols = new Map();
      cells.forEach((cell, idx) => {
        const d = detectDayIndex(cell);
        if (d !== null) detectedCols.set(idx, d);
      });
      if (detectedCols.size >= 2) {
        headerDayColumns = detectedCols;
        continue;
      }

      if (headerDayColumns && cells.length >= 2) {
        const parsedRange = parseTimeRangeExact(cells[0]);
        if (parsedRange) {
          for (const [colIdx, dayOfWeek] of headerDayColumns.entries()) {
            const { label: rawLabel, isFlexible } = parseFlexAndLabel(
              cells[colIdx] || '',
              detectedFlexDays.has(dayOfWeek)
            );
            if (isSkippableCell(rawLabel)) continue;
            const cat = inferCategorySlug(rawLabel);
            const cur =
              typeof parsedRange.slotIndex === 'number'
                ? byKey.get(`${dayOfWeek}-${parsedRange.slotIndex}`)
                : null;
            const key = `${dayOfWeek}-${parsedRange.startTime}-${parsedRange.endTime}`;
            changesByKey.set(key, {
              dayOfWeek,
              slotIndex: parsedRange.slotIndex,
              startTime: parsedRange.startTime,
              endTime: parsedRange.endTime,
              durationMinutes: parsedRange.durationMinutes,
              currentLabel: cur?.label || 'Open',
              newLabel: rawLabel,
              newCategorySlug: cat,
              newCategoryName: rawLabel,
              notes: '',
              isFlexible,
              isKitchenOverride: cat.includes('kitchen'),
              reason: `Mapped ${DAYS[dayOfWeek].short} ${parsedRange.startTime}–${parsedRange.endTime}`,
            });
          }
          continue;
        }
      }
    }

    // Fallback: line-based format e.g. "Monday 7:30am-8:45am: Morning Run"
    const lineMatch = line.match(
      /^(mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b[,:\s]+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?(?:\s*(?:-|to)\s*\d{1,2}(?::\d{2})?\s*(?:am|pm)?)?)\s*[:|,\-–—]?\s*(.+)$/i
    );
    if (lineMatch) {
      const dayOfWeek = detectDayIndex(lineMatch[1]);
      const parsedRange = parseTimeRangeExact(lineMatch[2]);
      const { label: rawLabel, isFlexible } = parseFlexAndLabel(
        lineMatch[3],
        dayOfWeek !== null ? detectedFlexDays.has(dayOfWeek) : false
      );
      if (dayOfWeek !== null && parsedRange && !isSkippableCell(rawLabel)) {
        const cat = inferCategorySlug(rawLabel);
        const cur =
          typeof parsedRange.slotIndex === 'number'
            ? byKey.get(`${dayOfWeek}-${parsedRange.slotIndex}`)
            : null;
        const key = `${dayOfWeek}-${parsedRange.startTime}-${parsedRange.endTime}`;
        changesByKey.set(key, {
          dayOfWeek,
          slotIndex: parsedRange.slotIndex,
          startTime: parsedRange.startTime,
          endTime: parsedRange.endTime,
          durationMinutes: parsedRange.durationMinutes,
          currentLabel: cur?.label || 'Open',
          newLabel: rawLabel,
          newCategorySlug: cat,
          newCategoryName: rawLabel,
          notes: '',
          isFlexible,
          isKitchenOverride: cat.includes('kitchen'),
          reason: `Parsed ${DAYS[dayOfWeek].short} ${parsedRange.startTime}–${parsedRange.endTime}`,
        });
      }
    }
  }

  return Array.from(changesByKey.values()).sort(
    (a, b) =>
      a.dayOfWeek - b.dayOfWeek ||
      parseTimeToMinutes(a.startTime) - parseTimeToMinutes(b.startTime)
  );
}

function buildImportPrompt(extractedText = null) {
  const slotList = SLOTS.map((s) => `${s.slotIndex}: ${s.startTime}-${s.endTime}`).join(', ');
  const lines = [
    'You are Cadence, a timetable import assistant.',
    'Extract the weekly schedule from the provided document and respond with ONE raw JSON object only (no markdown fences).',
    '',
    'RULES:',
    '- Set newCategorySlug to a clean kebab-case slug matching the activity (e.g. "study", "deep-work", "gym", "calculus-ii"). Use "personal" only for Open/Free/Rest slots.',
    '- dayOfWeek is integer 0..6 (Mon=0, Tue=1, Wed=2, Thu=3, Fri=4, Sat=5, Sun=6).',
    '- Always output exact "startTime" and "endTime" in 24h "HH:MM" format (e.g. "07:30", "08:45", "14:15", "16:00") matching the document.',
    `- Optional slotIndex (0..11) if it matches a standard slot (${slotList}), otherwise null.`,
    '- Skip empty or "Open" slots; only include slots that have an activity.',
    '- Set "isFlexible": true if the slot or day is marked flexible (e.g. "(Flex)", "~", "optional"), otherwise false (fixed/core).',
    '- Optional: if the document marks certain days as flexible, include "proposedFlexDays": [int].',
    '',
    'JSON SCHEMA:',
    '{',
    '  "summary": string,',
    '  "spokenReply": string,',
    '  "proposedFlexDays": [int],',
    '  "proposedChanges": [{"dayOfWeek": int, "startTime": "HH:MM", "endTime": "HH:MM", "slotIndex": int|null, "newLabel": string, "newCategorySlug": string, "isFlexible": boolean, "notes": string, "reason": string}]',
    '}',
  ];
  if (extractedText) {
    lines.push('', 'EXTRACTED DOCUMENT TEXT:', extractedText.slice(0, 14000));
  }
  return lines.join('\n');
}

function normalizeLlmProposedChanges(rawChanges, blocks) {
  const byKey = new Map(blocks.map((b) => [`${b.dayOfWeek}-${b.slotIndex}`, b]));
  const seen = new Set();
  const valid = [];
  for (const ch of Array.isArray(rawChanges) ? rawChanges : []) {
    if (!ch || typeof ch !== 'object') continue;
    const d = Number(ch.dayOfWeek);
    if (!Number.isInteger(d) || d < 0 || d > 6) continue;

    const rawSlot = ch.slotIndex;
    const s =
      rawSlot !== null && rawSlot !== undefined && Number.isInteger(Number(rawSlot)) && Number(rawSlot) >= 0 && Number(rawSlot) <= 11
        ? Number(rawSlot)
        : null;

    let startTime = normalizeTimeHHMM(ch.startTime);
    let endTime = normalizeTimeHHMM(ch.endTime);
    if ((!startTime || !endTime) && s !== null) {
      startTime = SLOTS[s].startTime;
      endTime = SLOTS[s].endTime;
    }
    if (!startTime || !endTime) continue;
    const dur = parseTimeToMinutes(endTime) - parseTimeToMinutes(startTime);
    if (dur <= 0) continue;

    const key = `${d}-${startTime}-${endTime}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const rawCat = String(ch.newCategorySlug || '').trim();
    const newLabel = String(ch.newLabel || '').trim();
    const cat =
      rawCat && rawCat.toLowerCase() !== 'personal'
        ? slugifyCategory(rawCat)
        : inferCategorySlug(newLabel);
    const cur = s !== null ? byKey.get(`${d}-${s}`) : null;
    valid.push({
      dayOfWeek: d,
      slotIndex: s,
      startTime,
      endTime,
      durationMinutes: dur,
      currentLabel: cur?.label || 'Open',
      newLabel: newLabel || formatCategoryDisplayName(cat),
      newCategorySlug: cat,
      newCategoryName: newLabel || formatCategoryDisplayName(cat),
      notes:
        ch.notes && String(ch.notes).trim().toLowerCase() !== 'imported from document'
          ? String(ch.notes).trim()
          : '',
      ...(typeof ch.isFlexible === 'boolean' ? { isFlexible: ch.isFlexible } : {}),
      isKitchenOverride: cat.includes('kitchen'),
      reason: String(ch.reason || `Imported ${DAYS[d].short} ${startTime}–${endTime}`).trim(),
    });
  }
  return valid;
}

async function callAIStudio({ apiKey, model, parts }) {
  const url = `${AI_STUDIO_BASE_URL}/${encodeURIComponent(model)}:generateContent`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': String(apiKey || '').trim(),
    },
    body: JSON.stringify({
      contents: [{ role: 'user', parts }],
      generationConfig: { temperature: 0.15, maxOutputTokens: 4096 },
    }),
  });
  const raw = await res.text();
  const parsed = raw ? JSON.parse(raw) : null;
  if (!res.ok) {
    throw new Error(parsed?.error?.message || `HTTP ${res.status} ${res.statusText || ''}`.trim());
  }
  const text = (parsed?.candidates?.[0]?.content?.parts || [])
    .map((p) => (typeof p?.text === 'string' ? p.text : ''))
    .join('')
    .trim();
  return extractJsonObject(text);
}

function getFileExtension(fileName, mimeType) {
  const match = String(fileName || '').toLowerCase().match(/\.([a-z0-9]+)$/);
  if (match) return match[1];
  const mime = String(mimeType || '').toLowerCase();
  if (mime.includes('pdf')) return 'pdf';
  if (mime.includes('wordprocessingml') || mime.includes('docx')) return 'docx';
  if (mime.includes('spreadsheetml') || mime.includes('xlsx')) return 'xlsx';
  if (mime.includes('ms-excel')) return 'xls';
  if (mime.includes('csv')) return 'csv';
  if (mime.includes('tab-separated')) return 'tsv';
  return 'txt';
}

/**
 * Import a timetable from .pdf, .docx, .xlsx, .xls, .csv, .tsv, or .txt.
 * Returns a VoiceCommandResult compatible with ActionCard & executeCommandResult.
 */
export async function importTimetableFromDocument({
  fileName = 'timetable',
  mimeType = '',
  base64 = '',
  textContent = '',
  blocks = [],
  settings = {},
}) {
  const t0 = Date.now();
  const ext = getFileExtension(fileName, mimeType);
  const apiKey = String(settings?.apiKey || '').trim();

  if (ext === 'pdf') {
    if (!apiKey) {
      return {
        intent: 'query',
        usedLlm: false,
        model: 'local-offline',
        latencyMs: Date.now() - t0,
        transcript: `Import ${fileName}`,
        spokenReply:
          'Add your OpenRouter API key in Settings to import PDF timetables, or upload a CSV, Excel, or Word file for instant offline import.',
        summary: 'API key required for PDF timetable extraction.',
        requiresConfirmation: false,
        needsApiKey: true,
      };
    }

    let json;
    let pdfModelUsed = 'gemini-3.8-flash';
    if (isGoogleAIStudioKey(apiKey)) {
      json = await callAIStudio({
        apiKey,
        model: 'gemini-3.8-flash',
        parts: [
          { text: buildImportPrompt() },
          { inlineData: { mimeType: 'application/pdf', data: base64 } },
        ],
      });
    } else {
      const targetModel = settings?.model || 'openrouter/free';
      const { data, usedModel } = await callOpenRouterChat({
        apiKey,
        model: targetModel,
        timeoutMs: 45000,
        maxTokens: 4096,
        temperature: 0.15,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: buildImportPrompt() },
              {
                type: 'file',
                file: {
                  filename: fileName,
                  file_data: `data:application/pdf;base64,${base64}`,
                },
              },
            ],
          },
        ],
      });
      pdfModelUsed = usedModel;
      const content = data?.choices?.[0]?.message?.content;
      const rawText = Array.isArray(content)
        ? content.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('')
        : String(content || '');
      json = extractJsonObject(rawText);
    }
    const proposedChanges = normalizeLlmProposedChanges(json.proposedChanges, blocks);
    const proposedFlexDays = Array.isArray(json.proposedFlexDays)
      ? json.proposedFlexDays.filter((d) => Number.isInteger(Number(d)) && Number(d) >= 0 && Number(d) <= 6).map(Number)
      : undefined;
    const summary =
      json.summary ||
      `Extracted ${proposedChanges.length} timetable block${proposedChanges.length === 1 ? '' : 's'} from ${fileName}.`;
    return {
      intent: 'rebalance_kitchen',
      usedLlm: true,
      model: pdfModelUsed,
      latencyMs: Date.now() - t0,
      transcript: `Imported ${fileName}`,
      proposedChanges,
      ...(proposedFlexDays ? { proposedFlexDays } : {}),
      requiresConfirmation: true,
      summary,
      spokenReply: json.spokenReply || summary,
    };
  }

  let extractedText = String(textContent || '');
  if (!extractedText) {
    if (ext === 'docx') {
      extractedText = await extractDocxText(base64);
    } else if (ext === 'xlsx' || ext === 'xls') {
      extractedText = extractSpreadsheetText(base64);
    } else {
      extractedText = decodeBase64ToUtf8(base64);
    }
  }

  if (settings?.useGemma && apiKey && extractedText.trim()) {
    const model = settings.model || 'openrouter/free';
    try {
      let json;
      let usedModel = model;
      if (isGoogleAIStudioKey(apiKey)) {
        json = await callAIStudio({
          apiKey,
          model,
          parts: [{ text: buildImportPrompt(extractedText) }],
        });
      } else {
        const res = await callOpenRouterChat({
          apiKey,
          model,
          timeoutMs: 35000,
          maxTokens: 4096,
          temperature: 0.15,
          messages: [{ role: 'user', content: buildImportPrompt(extractedText) }],
        });
        usedModel = res.usedModel;
        const content = res.data?.choices?.[0]?.message?.content;
        const rawText = Array.isArray(content)
          ? content.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('')
          : String(content || '');
        json = extractJsonObject(rawText);
      }
      const proposedChanges = normalizeLlmProposedChanges(json.proposedChanges, blocks);
      if (proposedChanges.length > 0) {
        const proposedFlexDays = Array.isArray(json.proposedFlexDays)
          ? json.proposedFlexDays
              .filter((d) => Number.isInteger(Number(d)) && Number(d) >= 0 && Number(d) <= 6)
              .map(Number)
          : undefined;
        const summary =
          json.summary ||
          `Extracted ${proposedChanges.length} timetable block${proposedChanges.length === 1 ? '' : 's'} from ${fileName}.`;
        return {
          intent: 'rebalance_kitchen',
          usedLlm: true,
          model: usedModel,
          latencyMs: Date.now() - t0,
          transcript: `Imported ${fileName}`,
          proposedChanges,
          ...(proposedFlexDays ? { proposedFlexDays } : {}),
          requiresConfirmation: true,
          summary,
          spokenReply: json.spokenReply || summary,
        };
      }
    } catch {
      // Fall back to deterministic offline parser
    }
  }

  const proposedChanges = parseOfflineTimetableText(extractedText, blocks);
  const detectedFlex = detectFlexDaysFromText(extractedText);
  const summary =
    proposedChanges.length > 0
      ? `Parsed ${proposedChanges.length} timetable block${proposedChanges.length === 1 ? '' : 's'} from ${fileName}.`
      : `No timetable slots matched in ${fileName}. Check that days (Mon–Sun) and times (9am–11pm) are included.`;

  return {
    intent: proposedChanges.length > 0 ? 'rebalance_kitchen' : 'query',
    usedLlm: false,
    model: 'local-offline',
    latencyMs: Date.now() - t0,
    transcript: `Imported ${fileName}`,
    proposedChanges,
    ...(detectedFlex.length > 0 ? { proposedFlexDays: detectedFlex } : {}),
    requiresConfirmation: proposedChanges.length > 0,
    summary,
    spokenReply: summary,
  };
}
