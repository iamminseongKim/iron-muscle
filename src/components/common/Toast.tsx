import React, { useEffect, useState } from 'react';
import { CheckCircle2, AlertCircle, Info, AlertTriangle } from 'lucide-react';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

interface ToastPayload {
  id: number;
  message: string;
  tone: ToastTone;
  durationMs: number;
}

const TOAST_EVENT = 'iron_toast_show';
let nextToastId = 1;

export function showToast(message: string, tone: ToastTone = 'info', durationMs = 2600): void {
  if (typeof window === 'undefined' || !message) return;
  window.dispatchEvent(
    new CustomEvent<ToastPayload>(TOAST_EVENT, {
      detail: { id: nextToastId++, message, tone, durationMs },
    })
  );
}

const TONE_ICON: Record<ToastTone, React.ReactNode> = {
  info: <Info size={16} className="text-accent-bright shrink-0" aria-hidden="true" />,
  success: <CheckCircle2 size={16} className="text-status-positive shrink-0" aria-hidden="true" />,
  warning: <AlertTriangle size={16} className="text-status-warning shrink-0" aria-hidden="true" />,
  error: <AlertCircle size={16} className="text-status-danger shrink-0" aria-hidden="true" />,
};

export const ToastViewport: React.FC = () => {
  const [toast, setToast] = useState<ToastPayload | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onShow = (event: Event) => {
      const detail = (event as CustomEvent<ToastPayload>).detail;
      if (!detail) return;
      setToast(detail);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        setToast((current) => (current?.id === detail.id ? null : current));
      }, detail.durationMs);
    };
    window.addEventListener(TOAST_EVENT, onShow);
    return () => {
      window.removeEventListener(TOAST_EVENT, onShow);
      if (timer) clearTimeout(timer);
    };
  }, []);

  if (!toast) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-24 sm:bottom-28 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-32px)] max-w-sm pointer-events-none flex justify-center"
      style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      <div className="pointer-events-auto flex items-center gap-2.5 px-4 py-3 rounded-full bg-[#191F28]/95 dark:bg-[#2C2E35]/95 text-white text-sm font-medium shadow-[0_8px_24px_rgba(0,0,0,0.22)] backdrop-blur-md border border-white/10">
        {TONE_ICON[toast.tone]}
        <span className="leading-snug">{toast.message}</span>
      </div>
    </div>
  );
};
