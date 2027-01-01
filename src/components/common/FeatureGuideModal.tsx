import React, { useEffect, useLayoutEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { t } from '../../i18n';

export const GUIDE_VERSION = '3.53.0';
const GUIDE_SEEN_KEY = 'iron_guide_seen_version_v1';

export type GuideTab = 'workout' | 'history' | 'analytics' | 'explore' | 'my';

export function shouldAutoShowGuide(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof navigator !== 'undefined' && navigator.webdriver) return false;
  try {
    return localStorage.getItem(GUIDE_SEEN_KEY) !== GUIDE_VERSION;
  } catch {
    return false;
  }
}

export function markGuideSeen(): void {
  try {
    localStorage.setItem(GUIDE_SEEN_KEY, GUIDE_VERSION);
  } catch {}
}

interface FeatureGuideModalProps {
  open: boolean;
  onClose: () => void;
  onSelectTab?: (tab: GuideTab) => void;
}

interface TourStep {
  tab: GuideTab;
  selectors: string[];
  badge: string;
  title: string;
  description: string;
}

const TOUR_STEPS: TourStep[] = [
  {
    tab: 'workout',
    selectors: ['[data-workout-target-card]', '[data-workout-exercise]'],
    badge: 'STEP 1 · 빠른 시작',
    title: '부위만 고르면 바로 시작',
    description: '오늘 운동할 부위를 선택하고 시작 버튼을 누르세요. 이전 운동을 그대로 반복하거나 AI 루틴을 붙여넣어 바로 시작할 수도 있습니다.',
  },
  {
    tab: 'workout',
    selectors: ['[data-workout-start-section]', '[data-workout-exercise]'],
    badge: 'STEP 2 · 세트 & 라운드',
    title: '세트 기록과 슈퍼세트 라운드 설문',
    description: '무게·횟수를 입력해 세트를 완료하면 휴식 타이머가 자동으로 켜집니다. 묶음 운동은 [라운드 진행]에서 라운드별 RPE와 자극 감도까지 한 번에 기록하세요.',
  },
  {
    tab: 'workout',
    selectors: ['[data-bottom-navigation]'],
    badge: 'STEP 4 · 성장 & 백업',
    title: '1RM 성장 추적과 안전한 데이터 보관',
    description: '[통계 & 성장] 탭에서 부위별 1RM 추이를 확인하고, [MY > 복구함 · 백업]에서 운동 기록을 언제든 안전하게 백업하고 복원하세요.',
  },
  {
    tab: 'my',
    selectors: ['[data-guide-my-settings]', '[data-bottom-navigation]'],
    badge: 'STEP 3 · 잠금 화면 알림',
    title: '화면이 꺼져도 놓치지 않는 휴식 알림',
    description: 'Android는 [MY > 정확한 알람] 허용으로 지연 없이, iPhone은 Safari [홈 화면에 추가] 후 [MY > 푸시 켜기]로 잠금 화면에서도 휴식 종료 알림을 받을 수 있습니다.',
  },
];

interface RectBox {
  top: number;
  left: number;
  width: number;
  height: number;
}

export const FeatureGuideModal: React.FC<FeatureGuideModalProps> = ({
  open,
  onClose,
  onSelectTab,
}) => {
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<RectBox | null>(null);

  useEffect(() => {
    if (open) setStepIndex(0);
  }, [open]);

  const handleDismiss = () => {
    markGuideSeen();
    onClose();
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleDismiss();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const current = TOUR_STEPS[stepIndex];

  useLayoutEffect(() => {
    if (!open) return;
    onSelectTab?.(current.tab);

    let cancelled = false;
    let attempts = 0;

    const measure = () => {
      if (cancelled) return;
      let found: HTMLElement | null = null;
      for (const selector of current.selectors) {
        const el = document.querySelector<HTMLElement>(selector);
        if (el && el.getBoundingClientRect().height > 0) {
          found = el;
          break;
        }
      }

      if (!found && attempts < 15) {
        attempts++;
        requestAnimationFrame(() => setTimeout(measure, 40));
        return;
      }

      if (found) {
        found.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setTimeout(() => {
          if (cancelled || !found) return;
          const r = found.getBoundingClientRect();
          const pad = 6;
          setTargetRect({
            top: Math.max(8, r.top - pad),
            left: Math.max(8, r.left - pad),
            width: Math.min(window.innerWidth - 16, r.width + pad * 2),
            height: r.height + pad * 2,
          });
        }, 160);
      } else {
        setTargetRect(null);
      }
    };

    const raf = requestAnimationFrame(measure);
    window.addEventListener('resize', measure);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', measure);
    };
  }, [open, stepIndex, current.tab]);

  if (!open) return null;

  const isLast = stepIndex >= TOUR_STEPS.length - 1;
  const placeTooltipAbove =
    targetRect !== null && targetRect.top + targetRect.height > window.innerHeight * 0.56;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('앱 사용 가이드')}
      className="fixed inset-0 z-[75] pointer-events-auto"
    >
      {/* Backdrop or Spotlight Cutout */}
      {targetRect ? (
        <div
          aria-hidden="true"
          onClick={handleDismiss}
          className="fixed rounded-[22px] ring-[3px] ring-accent transition-all duration-300 pointer-events-auto"
          style={{
            top: targetRect.top,
            left: targetRect.left,
            width: targetRect.width,
            height: targetRect.height,
            boxShadow: '0 0 0 9999px rgba(10, 14, 22, 0.62)',
          }}
        />
      ) : (
        <div
          aria-hidden="true"
          onClick={handleDismiss}
          className="fixed inset-0 bg-black/60 backdrop-blur-[2px]"
        />
      )}

      {/* Floating Coachmark Card */}
      <div
        className="fixed left-1/2 -translate-x-1/2 w-[calc(100%-28px)] max-w-md max-h-[calc(100dvh-32px)] overflow-y-auto bg-surface-elevated text-ink-primary rounded-[24px] p-5 shadow-2xl border border-line-subtle space-y-3 transition-all duration-200"
        style={
          targetRect
            ? placeTooltipAbove
              ? {
                  bottom: `calc(env(safe-area-inset-bottom, 0px) + ${Math.max(16, window.innerHeight - targetRect.top + 14)}px)`,
                  maxHeight: `${Math.max(180, targetRect.top - 28)}px`,
                }
              : {
                  top: `${Math.min(Math.max(16, window.innerHeight - 196), targetRect.top + targetRect.height + 14)}px`,
                  maxHeight: `${Math.max(180, window.innerHeight - (targetRect.top + targetRect.height + 28))}px`,
                }
            : { top: '50%', transform: 'translate(-50%, -50%)' }
        }
      >
        <div className="flex items-center justify-between gap-2">
          <span className="tds-num inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-accent/12 text-accent text-[11px] font-bold">
            {stepIndex + 1} / {TOUR_STEPS.length} · {t(current.badge)}
          </span>
          <button
            type="button"
            onClick={handleDismiss}
            aria-label={t('닫기')}
            className="tds-pressable p-1.5 -mr-1.5 rounded-full text-ink-tertiary hover:text-ink-primary hover:bg-surface-muted"
          >
            <X size={17} />
          </button>
        </div>

        <div className="space-y-1">
          <h2 className="text-[18px] font-extrabold leading-snug text-ink-primary tracking-tight">
            {t(current.title)}
          </h2>
          <p className="text-[13px] text-ink-secondary leading-relaxed">
            {t(current.description)}
          </p>
        </div>

        <div className="pt-1 flex items-center gap-2">
          {stepIndex > 0 && (
            <button
              type="button"
              onClick={() => setStepIndex((prev) => Math.max(0, prev - 1))}
              className="tds-pressable min-h-[44px] px-3.5 rounded-[14px] bg-surface-muted text-ink-secondary font-bold text-xs flex items-center justify-center gap-1"
            >
              <ChevronLeft size={15} />
              <span>{t('이전')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (isLast) handleDismiss();
              else setStepIndex((prev) => Math.min(TOUR_STEPS.length - 1, prev + 1));
            }}
            className="tds-pressable flex-1 min-h-[44px] px-4 rounded-[14px] bg-accent text-white font-bold text-sm flex items-center justify-center gap-1 shadow-[0_6px_16px_rgb(var(--accent-rgb)/0.24)]"
          >
            <span>{isLast ? t('시작하기') : t('다음')}</span>
            {!isLast && <ChevronRight size={16} />}
          </button>
        </div>
      </div>
    </div>
  );
};
