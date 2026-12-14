/**
 * Local Notifications & Schedule Reminder Engine for Cadence Mobile.
 *
 * Uses `expo-notifications` on iOS/Android (including Expo Go) for:
 * 1. Weekly recurring timetable block reminders (with configurable lead time)
 * 2. Daily Morning Brief & Evening Review nudges
 * 3. Focus / Pomodoro timer completion alerts (even when backgrounded)
 *
 * Gracefully degrades to browser Notification API / no-op on Web.
 */

import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { getCategoryBySlug } from '../data/seed';

const FOCUS_NOTIFY_CATEGORIES = new Set([
  'study',
  'dfn-dev',
  'dfn-founder',
  'fyp',
  'career',
  'competitions',
  'asc',
  'kitchen',
]);

const SKIP_ALL_CATEGORIES = new Set(['meals']);

let activeTimerNotificationId = null;
let handlerConfigured = false;

export function configureNotifications() {
  if (handlerConfigured || Platform.OS === 'web') return;
  handlerConfigured = true;
  try {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
    });

    if (Platform.OS === 'android') {
      Notifications.setNotificationChannelAsync('cadence-schedule', {
        name: 'Timetable & Briefings',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 180, 120, 180],
        lightColor: '#0D9488',
      }).catch(() => {});

      Notifications.setNotificationChannelAsync('cadence-timer', {
        name: 'Focus Timer',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 250, 150, 250],
        lightColor: '#D97706',
      }).catch(() => {});
    }
  } catch {
    // Ignore in environments without notification support
  }
}

export async function getNotificationPermissionStatus() {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      return {
        granted: window.Notification.permission === 'granted',
        status: window.Notification.permission,
      };
    }
    return { granted: false, status: 'unsupported' };
  }

  try {
    const perms = await Notifications.getPermissionsAsync();
    return {
      granted: perms.status === 'granted',
      status: perms.status,
    };
  } catch {
    return { granted: false, status: 'unavailable' };
  }
}

export async function requestNotificationPermissions() {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      try {
        const res = await window.Notification.requestPermission();
        return { granted: res === 'granted', status: res };
      } catch {
        return { granted: false, status: 'denied' };
      }
    }
    return { granted: false, status: 'unsupported' };
  }

  try {
    configureNotifications();
    const existing = await Notifications.getPermissionsAsync();
    if (existing.status === 'granted') {
      return { granted: true, status: 'granted' };
    }
    const req = await Notifications.requestPermissionsAsync();
    return {
      granted: req.status === 'granted',
      status: req.status,
    };
  } catch {
    return { granted: false, status: 'unavailable' };
  }
}

function parseStartHourMinute(startTime) {
  const parts = String(startTime || '09:00').split(':');
  const h = parseInt(parts[0], 10);
  const m = parseInt(parts[1] || '0', 10);
  return {
    hour: Number.isNaN(h) ? 9 : h,
    minute: Number.isNaN(m) ? 0 : m,
  };
}

/**
 * Compute (cadenceDay, hour, minute) shifted earlier by `leadMinutes`,
 * wrapping cleanly across midnight if needed.
 */
function shiftWeeklyTime(dayOfWeek, hour, minute, leadMinutes) {
  let totalMin = hour * 60 + minute - Math.max(0, Number(leadMinutes) || 0);
  let shiftedDay = dayOfWeek;
  if (totalMin < 0) {
    totalMin += 24 * 60;
    shiftedDay = (dayOfWeek + 6) % 7;
  }
  return {
    dayOfWeek: shiftedDay,
    hour: Math.floor(totalMin / 60) % 24,
    minute: totalMin % 60,
  };
}

/**
 * Convert Cadence dayOfWeek (0=Mon..6=Sun) to Expo Notifications weekday (1=Sun, 2=Mon..7=Sat).
 */
function toExpoWeekday(dayOfWeek) {
  return dayOfWeek === 6 ? 1 : dayOfWeek + 2;
}

/**
 * Sync recurring weekly schedule reminders + Morning/Evening brief nudges.
 * Cancels any previous schedule notifications without touching active timer alerts.
 */
export async function syncWeeklyScheduleNotifications(blocks, settings) {
  if (Platform.OS === 'web') {
    return { scheduled: 0, reason: 'web' };
  }

  configureNotifications();

  try {
    const existing = await Notifications.getAllScheduledNotificationsAsync();
    for (const item of existing) {
      if (item?.content?.data?.kind === 'cadence-schedule') {
        await Notifications.cancelScheduledNotificationAsync(item.identifier);
      }
    }
  } catch {
    // Continue cleanly
  }

  if (!settings?.notificationsEnabled) {
    return { scheduled: 0, reason: 'disabled' };
  }

  const perm = await getNotificationPermissionStatus();
  if (!perm.granted) {
    return { scheduled: 0, reason: 'no-permission' };
  }

  const leadMin = Number(settings.notifyLeadMinutes ?? 5);
  const scope = settings.notifyScope || 'all';
  const customCats = new Set(
    Array.isArray(settings.notifyCategories) ? settings.notifyCategories : []
  );
  const weeklyTriggerType =
    Notifications.SchedulableTriggerInputTypes?.WEEKLY || 'weekly';

  let scheduled = 0;

  for (const block of blocks || []) {
    const isOpen = String(block.label || '').trim().toLowerCase() === 'open';
    if (isOpen) continue;

    if (scope === 'custom') {
      if (!customCats.has(block.categorySlug)) continue;
    } else if (scope === 'focus') {
      if (!FOCUS_NOTIFY_CATEGORIES.has(block.categorySlug)) continue;
    } else if (SKIP_ALL_CATEGORIES.has(block.categorySlug)) {
      continue;
    }

    const { hour, minute } = parseStartHourMinute(block.startTime);
    const shifted = shiftWeeklyTime(block.dayOfWeek, hour, minute, leadMin);
    const cat = getCategoryBySlug(block.categorySlug);
    const leadLabel = leadMin > 0 ? `in ${leadMin} min` : 'starting now';

    try {
      await Notifications.scheduleNotificationAsync({
        content: {
          title: `${block.label} ${leadLabel}`,
          body: `${cat.name} · ${block.startTime}–${block.endTime}${
            block.isKitchenOverride ? ' (Kitchen Mode)' : ''
          }`,
          sound: true,
          data: {
            kind: 'cadence-schedule',
            blockId: block.id,
            categorySlug: block.categorySlug,
          },
          ...(Platform.OS === 'android' ? { channelId: 'cadence-schedule' } : {}),
        },
        trigger: {
          type: weeklyTriggerType,
          weekday: toExpoWeekday(shifted.dayOfWeek),
          hour: shifted.hour,
          minute: shifted.minute,
        },
      });
      scheduled += 1;
    } catch {
      // Skip individual failures without aborting the sync
    }
  }

  const dailyTriggerType =
    Notifications.SchedulableTriggerInputTypes?.DAILY || 'daily';

  if (settings.notifyMorningBrief !== false) {
    try {
      await Notifications.scheduleNotificationAsync({
        content: {
          title: 'Morning Launchpad Ready',
          body: 'Tap Cadence to hear your Morning Brief and lock in today’s top priority.',
          sound: true,
          data: { kind: 'cadence-schedule', brief: 'morning' },
          ...(Platform.OS === 'android' ? { channelId: 'cadence-schedule' } : {}),
        },
        trigger: {
          type: dailyTriggerType,
          hour: 8,
          minute: 50,
        },
      });
      scheduled += 1;
    } catch {
      // Ignore
    }
  }

  if (settings.notifyEveningReview !== false) {
    try {
      await Notifications.scheduleNotificationAsync({
        content: {
          title: 'Evening Review & Founder Check-in',
          body: 'Wrap up your day, log your wins, and check tomorrow’s blocks.',
          sound: true,
          data: { kind: 'cadence-schedule', brief: 'evening' },
          ...(Platform.OS === 'android' ? { channelId: 'cadence-schedule' } : {}),
        },
        trigger: {
          type: dailyTriggerType,
          hour: 21,
          minute: 5,
        },
      });
      scheduled += 1;
    } catch {
      // Ignore
    }
  }

  return { scheduled, reason: 'ok' };
}

/**
 * Schedule a one-shot notification for when a Focus / Pomodoro session finishes.
 */
export async function scheduleTimerCompletionNotification(seconds, label) {
  await cancelTimerCompletionNotification();
  const sec = Math.max(1, Math.round(Number(seconds) || 0));
  if (Platform.OS === 'web' || sec <= 0) return null;

  const perm = await getNotificationPermissionStatus();
  if (!perm.granted) return null;

  configureNotifications();
  const timeIntervalType =
    Notifications.SchedulableTriggerInputTypes?.TIME_INTERVAL || 'timeInterval';

  try {
    const id = await Notifications.scheduleNotificationAsync({
      content: {
        title: `${label || 'Focus'} session complete`,
        body: 'Nice deep work. Tap to rate your focus and log this session.',
        sound: true,
        data: { kind: 'cadence-timer' },
        ...(Platform.OS === 'android' ? { channelId: 'cadence-timer' } : {}),
      },
      trigger: {
        type: timeIntervalType,
        seconds: sec,
      },
    });
    activeTimerNotificationId = id;
    return id;
  } catch {
    return null;
  }
}

export async function cancelTimerCompletionNotification() {
  if (!activeTimerNotificationId || Platform.OS === 'web') {
    activeTimerNotificationId = null;
    return;
  }
  try {
    await Notifications.cancelScheduledNotificationAsync(activeTimerNotificationId);
  } catch {
    // Ignore
  }
  activeTimerNotificationId = null;
}

/**
 * Fire an immediate test notification so the user can verify alerts on their phone or browser.
 */
export async function sendTestNotification() {
  const perm = await requestNotificationPermissions();
  if (!perm.granted) {
    return {
      sent: false,
      message: 'Notification permission was denied. Enable notifications in device settings.',
    };
  }

  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      try {
        new window.Notification('Cadence Reminder Test', {
          body: 'Notifications are active — you’ll get alerts before blocks & when timers finish.',
        });
        return { sent: true, message: 'Test notification sent!' };
      } catch {
        return { sent: false, message: 'Browser blocked the notification.' };
      }
    }
    return { sent: false, message: 'Browser notifications are not supported here.' };
  }

  const timeIntervalType =
    Notifications.SchedulableTriggerInputTypes?.TIME_INTERVAL || 'timeInterval';
  try {
    await Notifications.scheduleNotificationAsync({
      content: {
        title: 'Cadence Reminder Test',
        body: 'Notifications are active — you’ll get alerts before blocks & when timers finish.',
        sound: true,
        data: { kind: 'cadence-test' },
        ...(Platform.OS === 'android' ? { channelId: 'cadence-schedule' } : {}),
      },
      trigger: {
        type: timeIntervalType,
        seconds: 2,
      },
    });
    return { sent: true, message: 'Test notification will arrive in 2 seconds.' };
  } catch (err) {
    return {
      sent: false,
      message: err?.message || 'Unable to schedule test notification.',
    };
  }
}
