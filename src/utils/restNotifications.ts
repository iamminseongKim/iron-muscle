import { Capacitor, registerPlugin } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { openHealthSettings } from '../services/health/healthService';
import { t } from '../i18n';
import { loadAdaptiveSettings } from './adaptiveSettings';
import { cancelServerRestPush, getSavedPushSubscription, scheduleServerRestPush } from './webPush';

type RestTimerNotificationBridge = {
  show(opts: { endAt: number; title: string; body: string }): Promise<void>;
  cancel(): Promise<void>;
  checkExactAlarm(): Promise<{ granted: boolean }>;
  openExactAlarmSettings(): Promise<void>;
  openNotificationSettings(): Promise<void>;
  openCountdownSettings(opts: { title: string }): Promise<void>;
};

const restTimer = registerPlugin<RestTimerNotificationBridge>('RestTimerNotification');
export type NotificationAccess = 'granted' | 'denied' | 'prompt' | 'unknown';

export async function checkRestNotificationPermission(): Promise<NotificationAccess> {
  try {
    const { display } = await LocalNotifications.checkPermissions();
    return display === 'prompt-with-rationale' ? 'prompt' : display;
  } catch {
    return 'unknown';
  }
}

export async function enableRestNotifications(): Promise<void> {
  const status = await checkRestNotificationPermission();
  if (status === 'prompt') {
    await LocalNotifications.requestPermissions();
    return;
  }
  if (Capacitor.getPlatform() === 'android') await restTimer.openNotificationSettings();
  // On iOS the existing health bridge opens UIApplication.openSettingsURLString.
  else if (Capacitor.getPlatform() === 'ios') await openHealthSettings();
}

export async function openRestCountdownSettings(): Promise<void> {
  await restTimer.openCountdownSettings({ title: t('휴식 카운트다운') });
}

const id = 29001;
let revision = 0;
let queue: Promise<unknown> = Promise.resolve();
let webTimer: ReturnType<typeof setTimeout> | null = null;

function clearWebTimer() {
  if (webTimer !== null) {
    clearTimeout(webTimer);
    webTimer = null;
  }
}

export async function checkExactAlarmStatus(): Promise<NotificationAccess> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return 'granted';
  try {
    const { granted } = await restTimer.checkExactAlarm();
    return granted === true ? 'granted' : granted === false ? 'denied' : 'unknown';
  } catch {
    return 'unknown';
  }
}

export async function openExactAlarmSettings(): Promise<void> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return;
  await restTimer.openExactAlarmSettings();
}

/** Serialize native operations so a late permission response cannot restore a cancelled alarm. */
export function scheduleRestNotification(at: number, title: string, body: string, exerciseName = ''): Promise<boolean> {
  const request = ++revision;
  clearWebTimer();
  const result = queue.then(async () => {
    if (request !== revision || at <= Date.now()) return false;
    if (!Capacitor.isNativePlatform()) {
      const hasWebPush = Boolean(getSavedPushSubscription()?.endpoint);
      if (hasWebPush) {
        void scheduleServerRestPush(at, title, body);
      }
      if (typeof window === 'undefined' || !('Notification' in window)) return hasWebPush;
      let perm = Notification.permission;
      if (perm === 'default' && !hasWebPush) {
        try { perm = await Notification.requestPermission(); } catch { return hasWebPush; }
      }
      if (perm !== 'granted' || request !== revision || at <= Date.now()) return hasWebPush;
      const delay = Math.max(0, at - Date.now());
      webTimer = setTimeout(() => {
        webTimer = null;
        try { new Notification(title, { body, tag: 'iron-rest-complete' }); } catch {}
      }, delay);
      return request === revision;
    }
    await LocalNotifications.cancel({ notifications: [{ id }] }).catch(() => {});
    if (request !== revision) return false;
    let permission = await LocalNotifications.checkPermissions();
    if (permission.display === 'prompt' || permission.display === 'prompt-with-rationale') {
      permission = await LocalNotifications.requestPermissions();
    }
    if (permission.display !== 'granted' || request !== revision || at <= Date.now()) return false;
    const settings = loadAdaptiveSettings();
    const channelId = `rest-complete-s${Number(settings.sound)}-v${Number(settings.vibration)}`;
    if (Capacitor.getPlatform() === 'android') {
      await restTimer.show({ endAt: at, title: t('휴식 카운트다운'), body: exerciseName }).catch(() => {});
      if (request !== revision || at <= Date.now()) return false;
      await LocalNotifications.createChannel({ id: channelId, name: title, importance: 5,
        visibility: 1,
        vibration: settings.vibration, sound: settings.sound ? 'rest_complete.wav' : 'rest_silent.wav' });
    }
    if (request !== revision || at <= Date.now()) return false;
    await LocalNotifications.schedule({ notifications: [{ id, title, body,
      channelId, ...(settings.sound ? { sound: 'default' } : {}),
      schedule: { at: new Date(at), allowWhileIdle: true },
    }] });
    return request === revision;
  }).catch(() => false);
  queue = result;
  return result;
}

export function cancelRestNotification() {
  ++revision;
  clearWebTimer();
  if (!Capacitor.isNativePlatform()) {
    void cancelServerRestPush();
  }
  queue = queue.then(async () => {
    if (Capacitor.isNativePlatform()) {
      await LocalNotifications.cancel({ notifications: [{ id }] }).catch(() => {});
      if (Capacitor.getPlatform() === 'android') {
        await restTimer.cancel().catch(() => {});
      }
    }
  }).catch(() => {});
}
