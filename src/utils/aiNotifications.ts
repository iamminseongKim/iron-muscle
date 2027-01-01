import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';

const NOTIFIED_KEY = 'iron_ai_notified_ids_v1';
const BASE_ID = 29100;
let seq = 0;

function readNotifiedIds(): string[] {
  try {
    const raw = localStorage.getItem(NOTIFIED_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export function hasNotifiedAiEvent(eventId: string): boolean {
  return readNotifiedIds().includes(eventId);
}

function markNotifiedAiEvent(eventId: string): void {
  try {
    const next = [eventId, ...readNotifiedIds().filter(id => id !== eventId)].slice(0, 50);
    localStorage.setItem(NOTIFIED_KEY, JSON.stringify(next));
  } catch {}
}

/**
 * Posts a local/browser notification when an AI agent executes a command or sends a workout draft.
 * Only sends if notification permission is already granted (never prompts unexpectedly in the background).
 * Deduplicates by eventId so reloads/retries never spam the user.
 */
export async function notifyAiEvent(eventId: string, title: string, body: string, tag = 'iron-ai-event'): Promise<boolean> {
  if (!eventId || hasNotifiedAiEvent(eventId)) return false;
  markNotifiedAiEvent(eventId);

  try {
    if (Capacitor.isNativePlatform()) {
      const permission = await LocalNotifications.checkPermissions();
      if (permission.display !== 'granted') return false;
      const id = BASE_ID + (seq++ % 100);
      await LocalNotifications.schedule({
        notifications: [{
          id,
          title,
          body,
          schedule: { at: new Date(Date.now() + 200), allowWhileIdle: true },
        }],
      });
      return true;
    }

    if (typeof window === 'undefined' || !('Notification' in window)) return false;
    if (Notification.permission !== 'granted') return false;
    new Notification(title, { body, tag });
    return true;
  } catch {
    return false;
  }
}
