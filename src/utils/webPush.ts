import { Capacitor } from '@capacitor/core';

const SUBSCRIPTION_KEY = 'iron_web_push_subscription_v1';
const MESSAGE_ID_KEY = 'iron_web_push_message_id_v1';

export interface WebPushConfig {
  configured: boolean;
  publicKey: string | null;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function isWebPushSupported(): boolean {
  return (
    !Capacitor.isNativePlatform() &&
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export function getSavedPushSubscription(): PushSubscriptionJSON | null {
  try {
    const raw = localStorage.getItem(SUBSCRIPTION_KEY);
    return raw ? (JSON.parse(raw) as PushSubscriptionJSON) : null;
  } catch {
    return null;
  }
}

export async function getWebPushConfig(): Promise<WebPushConfig> {
  if (!isWebPushSupported()) return { configured: false, publicKey: null };
  try {
    const res = await fetch('/api/push-schedule');
    if (!res.ok) return { configured: false, publicKey: null };
    return (await res.json()) as WebPushConfig;
  } catch {
    return { configured: false, publicKey: null };
  }
}

export async function subscribeWebPush(publicKey: string): Promise<PushSubscriptionJSON | null> {
  if (!isWebPushSupported()) return null;
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return null;

  const registration = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;

  const existing = await registration.pushManager.getSubscription();
  const subscription =
    existing ||
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey) as unknown as BufferSource,
    }));

  const json = subscription.toJSON();
  try {
    localStorage.setItem(SUBSCRIPTION_KEY, JSON.stringify(json));
  } catch {}
  return json;
}

export async function unsubscribeWebPush(): Promise<void> {
  try {
    localStorage.removeItem(SUBSCRIPTION_KEY);
  } catch {}
  if (!isWebPushSupported()) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration('/sw.js');
    const sub = await registration?.pushManager.getSubscription();
    await sub?.unsubscribe();
  } catch {}
}

export async function scheduleServerRestPush(at: number, title: string, body: string): Promise<boolean> {
  if (!isWebPushSupported()) return false;
  const subscription = getSavedPushSubscription();
  if (!subscription?.endpoint) return false;

  const delaySeconds = Math.max(1, Math.round((at - Date.now()) / 1000));
  try {
    await cancelServerRestPush();
    const res = await fetch('/api/push-schedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscription, title, body, delaySeconds }),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { messageId?: string | null };
    if (data.messageId) {
      try {
        localStorage.setItem(MESSAGE_ID_KEY, data.messageId);
      } catch {}
    }
    return true;
  } catch {
    return false;
  }
}

export async function cancelServerRestPush(): Promise<void> {
  if (typeof window === 'undefined') return;
  let messageId: string | null = null;
  try {
    messageId = localStorage.getItem(MESSAGE_ID_KEY);
    localStorage.removeItem(MESSAGE_ID_KEY);
  } catch {}
  if (!messageId) return;
  try {
    await fetch('/api/push-cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messageId }),
    });
  } catch {}
}
