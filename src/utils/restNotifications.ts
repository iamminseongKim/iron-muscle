import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { loadAdaptiveSettings } from './adaptiveSettings';
import { cancelServerRestPush, getSavedPushSubscription, scheduleServerRestPush } from './webPush';

type RestTimerNotificationBridge = {
  show(opts: { endAt: number; title: string; body: string }): Promise<void>;
  cancel(): Promise<void>;
};

function getRestTimerNotificationPlugin(): RestTimerNotificationBridge | undefined {
  return (Capacitor as unknown as { Plugins?: { RestTimerNotification?: RestTimerNotificationBridge } })
    .Plugins?.RestTimerNotification;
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

type ExactAlarmPlugin = typeof LocalNotifications & {
  checkExactNotificationSetting?: () => Promise<{ exact_alarm?: string }>;
  changeExactNotificationSetting?: () => Promise<void>;
};

export async function checkExactAlarmStatus(): Promise<'granted' | 'denied' | 'prompt'> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return 'granted';
  try {
    const plugin = LocalNotifications as ExactAlarmPlugin;
    if (!plugin.checkExactNotificationSetting) return 'granted';
    const res = await plugin.checkExactNotificationSetting();
    return res.exact_alarm === 'granted' ? 'granted' : 'denied';
  } catch {
    return 'granted';
  }
}

export async function openExactAlarmSettings(): Promise<void> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return;
  try {
    const plugin = LocalNotifications as ExactAlarmPlugin;
    await plugin.changeExactNotificationSetting?.();
  } catch {}
}

/** Serialize native operations so a late permission response cannot restore a cancelled alarm. */
export function scheduleRestNotification(at: number, title: string, body: string): Promise<boolean> {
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
    await LocalNotifications.cancel({ notifications: [{ id }] });
    let permission = await LocalNotifications.checkPermissions();
    if (permission.display === 'prompt' || permission.display === 'prompt-with-rationale') {
      permission = await LocalNotifications.requestPermissions();
    }
    if (permission.display !== 'granted' || request !== revision || at <= Date.now()) return false;
    const settings = loadAdaptiveSettings();
    const channelId = `rest-complete-s${Number(settings.sound)}-v${Number(settings.vibration)}`;
    if (Capacitor.getPlatform() === 'android') {
      await LocalNotifications.createChannel({ id: channelId, name: title, importance: 5,
        visibility: 1,
        vibration: settings.vibration, sound: settings.sound ? 'rest_complete.wav' : 'rest_silent.wav' });
      void getRestTimerNotificationPlugin()?.show({ endAt: at, title, body }).catch(() => {});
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
      await LocalNotifications.cancel({ notifications: [{ id }] });
      if (Capacitor.getPlatform() === 'android') {
        await getRestTimerNotificationPlugin()?.cancel().catch(() => {});
      }
    }
  }).catch(() => {});
}
