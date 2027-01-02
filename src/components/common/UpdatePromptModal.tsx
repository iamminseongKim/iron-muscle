import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Download, RefreshCw, X } from 'lucide-react';
import packageJson from '../../../package.json';
import { t } from '../../i18n';
import { AppRelease, AppUpdater, checkLatestRelease, isNewerVersion } from '../../services/updates/releases';

interface UpdatePromptModalProps {
  hasActiveSession?: boolean;
}

const DISMISS_KEY = 'iron_update_prompt_dismissed_v1';

function isDismissed(token: string): boolean {
  try {
    return sessionStorage.getItem(DISMISS_KEY) === token;
  } catch {
    return false;
  }
}

function markDismissed(token: string): void {
  try {
    sessionStorage.setItem(DISMISS_KEY, token);
  } catch {}
}

export const UpdatePromptModal: React.FC<UpdatePromptModalProps> = ({ hasActiveSession = false }) => {
  const isAndroid = Capacitor.getPlatform() === 'android';
  const [nativeRelease, setNativeRelease] = useState<AppRelease | null>(null);
  const [pwaRegistration, setPwaRegistration] = useState<ServiceWorkerRegistration | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const checkingRef = useRef(false);
  const reloadingRef = useRef(false);

  const dismissToken = nativeRelease ? `native:${nativeRelease.version}` : pwaRegistration ? 'pwa:waiting' : '';

  const handleClose = useCallback(() => {
    if (dismissToken) markDismissed(dismissToken);
    setOpen(false);
  }, [dismissToken]);

  // 1. Android 네이티브 앱: 실행 및 포그라운드 복귀 시 최신 릴리즈 버전 확인
  useEffect(() => {
    if (!isAndroid) return;
    let live = true;

    const runCheck = async () => {
      if (checkingRef.current || !navigator.onLine) return;
      checkingRef.current = true;
      try {
        const latest = await checkLatestRelease();
        if (!live) return;
        if (isNewerVersion(latest.version, packageJson.version) && !isDismissed(`native:${latest.version}`)) {
          setNativeRelease(latest);
          setMessage('');
          setOpen(true);
        }
      } catch {
        // 오프라인/네트워크 오류 시에는 조용히 넘어감
      } finally {
        checkingRef.current = false;
      }
    };

    void runCheck();
    const onVisibility = () => {
      if (!document.hidden) void runCheck();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [isAndroid]);

  // 2. PWA / 웹: 대기 중인 새 서비스워커 감지 시 모달 오픈
  useEffect(() => {
    if (Capacitor.isNativePlatform()) return;

    const onPwaUpdate = (event: Event) => {
      const detail = (event as CustomEvent<{ registration?: ServiceWorkerRegistration }>).detail;
      if (isDismissed('pwa:waiting')) return;
      setPwaRegistration(detail?.registration ?? null);
      setMessage('');
      setOpen(true);
    };

    window.addEventListener('iron_pwa_update_available', onPwaUpdate);
    return () => window.removeEventListener('iron_pwa_update_available', onPwaUpdate);
  }, []);

  // Escape 키 닫기
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, handleClose]);

  const handleRefreshPwa = () => {
    if (reloadingRef.current) return;
    reloadingRef.current = true;
    setBusy(true);

    const waiting = pwaRegistration?.waiting;
    if (!waiting || !('serviceWorker' in navigator)) {
      window.location.reload();
      return;
    }

    let done = false;
    const reloadOnce = () => {
      if (done) return;
      done = true;
      window.location.reload();
    };

    navigator.serviceWorker.addEventListener('controllerchange', reloadOnce, { once: true });
    waiting.postMessage({ type: 'SKIP_WAITING' });
    window.setTimeout(reloadOnce, 800);
  };

  const handleDownloadApk = async () => {
    if (!nativeRelease?.apkUrl || busy) return;
    setBusy(true);
    setMessage('');
    try {
      await AppUpdater.openInBrowser({ url: nativeRelease.apkUrl });
      setMessage('브라우저에서 다운로드를 진행한 뒤 APK를 열어 설치하세요.');
    } catch {
      setMessage('브라우저를 열지 못했습니다. 다시 시도하세요.');
    } finally {
      setBusy(false);
    }
  };

  if (!open) return null;

  const isNativeMode = Boolean(nativeRelease);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="update-prompt-title"
      data-update-prompt-modal
      className="fixed inset-0 z-[75] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      onClick={event => {
        if (event.target === event.currentTarget) handleClose();
      }}
    >
      <div className="w-full max-w-sm rounded-3xl bg-surface-elevated text-ink-primary border border-line-subtle shadow-2xl p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="size-10 shrink-0 rounded-2xl bg-accent/15 text-accent flex items-center justify-center">
              {isNativeMode ? <Download size={20} aria-hidden="true" /> : <RefreshCw size={20} aria-hidden="true" />}
            </span>
            <h2 id="update-prompt-title" className="text-lg font-extrabold leading-snug">
              {t('새 버전이 있습니다.')}
            </h2>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label={t('닫기')}
            className="size-11 -mr-2 -mt-2 shrink-0 rounded-full flex items-center justify-center text-ink-tertiary hover:text-ink-primary hover:bg-surface-muted"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-2 text-sm text-ink-secondary leading-relaxed">
          <p>{t(isNativeMode ? '새 버전으로 업데이트해 주세요.' : '새 버전을 사용하려면 새로고침해 주세요.')}</p>
          {isNativeMode && nativeRelease && (
            <p className="tds-num text-xs font-bold text-ink-primary bg-surface-base border border-line-subtle rounded-xl px-3 py-2">
              {t('현재 버전')} v{packageJson.version} → {t('최신 버전')} v{nativeRelease.version}
            </p>
          )}
          {hasActiveSession && (
            <p className="text-xs font-semibold text-accent">
              {t('진행 중인 운동 기록은 자동 저장됩니다.')}
            </p>
          )}
          {isNativeMode && nativeRelease?.notes && (
            <details className="rounded-xl bg-surface-base border border-line-subtle px-3 py-2 text-xs">
              <summary className="cursor-pointer font-bold text-ink-primary min-h-[32px] flex items-center">
                {t('업데이트 내용')}
              </summary>
              <p className="mt-2 whitespace-pre-wrap break-words max-h-48 overflow-y-auto overscroll-contain text-ink-secondary">
                {nativeRelease.notes}
              </p>
            </details>
          )}
          {isNativeMode && !nativeRelease?.apkUrl && (
            <p className="text-xs text-ink-secondary">
              {t('설치 파일이 아직 준비되지 않았습니다. 잠시 후 다시 확인하세요.')}
            </p>
          )}
          {message && <p className="text-xs text-ink-primary font-semibold">{t(message)}</p>}
          {isNativeMode && (
            <p className="text-xs text-ink-tertiary">
              {t('설치는 Android 확인 화면에서 직접 승인합니다. 기존 앱을 삭제하지 말고 업데이트로 설치하세요.')}
            </p>
          )}
        </div>

        <div className="flex flex-col gap-2 pt-1">
          {isNativeMode ? (
            nativeRelease?.apkUrl && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDownloadApk()}
                className="tds-pressable w-full min-h-[48px] rounded-2xl bg-accent text-white text-sm font-extrabold flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <Download size={16} aria-hidden="true" />
                {t('브라우저에서 APK 다운로드')}
              </button>
            )
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={handleRefreshPwa}
              className="tds-pressable w-full min-h-[48px] rounded-2xl bg-accent text-white text-sm font-extrabold flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <RefreshCw size={16} aria-hidden="true" />
              {t('지금 새로고침')}
            </button>
          )}
          <button
            type="button"
            onClick={handleClose}
            className="tds-pressable w-full min-h-[44px] rounded-2xl bg-surface-muted text-ink-secondary text-sm font-bold"
          >
            {t('나중에')}
          </button>
        </div>
      </div>
    </div>
  );
};
