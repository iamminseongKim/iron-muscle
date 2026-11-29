import React, { useEffect, useState } from 'react';
import { Bell, BarChart2, ChevronLeft, ChevronRight, Dumbbell, Sparkles, X, Zap } from 'lucide-react';
import { t } from '../../i18n';

export const GUIDE_VERSION = '3.51.0';
const GUIDE_SEEN_KEY = 'iron_guide_seen_version_v1';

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
}

const GUIDE_STEPS = [
  {
    badge: 'STEP 1 · 빠른 시작',
    title: '부위만 고르면 바로 시작',
    description: '오늘 운동할 부위를 선택하고 시작 버튼을 누르세요. 이전 운동을 그대로 반복하거나 AI 루틴을 붙여넣어 바로 시작할 수도 있습니다.',
    icon: Dumbbell,
    toneClass: 'bg-accent/12 text-accent',
  },
  {
    badge: 'STEP 2 · 세트 & 라운드',
    title: '세트 기록과 슈퍼세트 라운드 설문',
    description: '무게·횟수를 입력해 세트를 완료하면 휴식 타이머가 자동으로 켜집니다. 묶음 운동은 [라운드 진행]에서 라운드별 RPE와 자극 감도까지 한 번에 기록하세요.',
    icon: Zap,
    toneClass: 'bg-[#FF9500]/15 text-[#FF9500]',
  },
  {
    badge: 'STEP 3 · 잠금 화면 알림',
    title: '화면이 꺼져도 놓치지 않는 휴식 알림',
    description: 'Android는 [MY > 정확한 알람] 허용으로 지연 없이, iPhone은 Safari [홈 화면에 추가] 후 [MY > 푸시 켜기]로 잠금 화면에서도 휴식 종료 알림을 받을 수 있습니다.',
    icon: Bell,
    toneClass: 'bg-status-positive/15 text-status-positive',
  },
  {
    badge: 'STEP 4 · 성장 & 백업',
    title: '1RM 성장 추적과 안전한 데이터 보관',
    description: '[통계 & 성장] 탭에서 부위별 1RM 추이를 확인하고, [MY > 복구함 · 백업]에서 운동 기록을 언제든 안전하게 백업하고 복원하세요.',
    icon: BarChart2,
    toneClass: 'bg-accent/12 text-accent',
  },
] as const;

export const FeatureGuideModal: React.FC<FeatureGuideModalProps> = ({ open, onClose }) => {
  const [stepIndex, setStepIndex] = useState(0);

  useEffect(() => {
    if (open) setStepIndex(0);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleDismiss();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  if (!open) return null;

  const current = GUIDE_STEPS[stepIndex];
  const Icon = current.icon;
  const isLast = stepIndex >= GUIDE_STEPS.length - 1;

  const handleDismiss = () => {
    markGuideSeen();
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('앱 사용 가이드')}
      onClick={(e) => {
        if (e.target === e.currentTarget) handleDismiss();
      }}
      className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-[2px] p-0 sm:p-4"
    >
      <div className="w-full max-w-md bg-surface-elevated text-ink-primary rounded-t-[28px] sm:rounded-[28px] shadow-2xl overflow-hidden flex flex-col">
        {/* Grabber */}
        <div className="sm:hidden flex justify-center pt-3 pb-1">
          <span className="w-9 h-1 rounded-full bg-ink-tertiary/30" aria-hidden="true" />
        </div>

        {/* Top bar */}
        <div className="flex items-center justify-between px-6 pt-3 pb-2">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-accent/10 text-accent text-[11px] font-bold">
            <Sparkles size={12} />
            v{GUIDE_VERSION} {t('앱 사용 가이드')}
          </span>
          <button
            type="button"
            onClick={handleDismiss}
            aria-label={t('닫기')}
            className="tds-pressable p-2 -mr-2 rounded-full text-ink-tertiary hover:text-ink-primary hover:bg-surface-muted"
          >
            <X size={18} />
          </button>
        </div>

        {/* Step Content */}
        <div className="px-6 py-5 space-y-4">
          <div className={`w-12 h-12 rounded-[16px] flex items-center justify-center ${current.toneClass}`}>
            <Icon size={24} />
          </div>

          <div className="space-y-1.5">
            <p className="tds-num text-xs font-bold text-accent">{t(current.badge)}</p>
            <h2 className="text-[21px] font-extrabold leading-snug text-ink-primary tracking-tight">
              {t(current.title)}
            </h2>
            <p className="text-[14px] text-ink-secondary leading-relaxed pt-1">
              {t(current.description)}
            </p>
          </div>

          {/* Step dots */}
          <div className="flex items-center gap-1.5 pt-2" aria-hidden="true">
            {GUIDE_STEPS.map((_, idx) => (
              <span
                key={idx}
                className={`h-1.5 rounded-full transition-all duration-200 ${
                  idx === stepIndex ? 'w-5 bg-accent' : 'w-1.5 bg-ink-tertiary/30'
                }`}
              />
            ))}
          </div>
        </div>

        {/* Footer CTA */}
        <div className="px-6 pt-2 pb-5 pb-safe flex items-center gap-2">
          {stepIndex > 0 && (
            <button
              type="button"
              onClick={() => setStepIndex((prev) => Math.max(0, prev - 1))}
              className="tds-pressable min-h-[50px] px-4 rounded-[16px] bg-surface-muted text-ink-secondary font-bold text-sm flex items-center justify-center gap-1"
            >
              <ChevronLeft size={16} />
              <span>{t('이전')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (isLast) handleDismiss();
              else setStepIndex((prev) => Math.min(GUIDE_STEPS.length - 1, prev + 1));
            }}
            className="tds-pressable flex-1 min-h-[50px] px-5 rounded-[16px] bg-accent text-white font-bold text-[15px] flex items-center justify-center gap-1.5 shadow-[0_6px_18px_rgb(var(--accent-rgb)/0.24)]"
          >
            <span>{isLast ? t('시작하기') : t('다음')}</span>
            {!isLast && <ChevronRight size={17} />}
          </button>
        </div>
      </div>
    </div>
  );
};
