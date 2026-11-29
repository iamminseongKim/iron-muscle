import { t } from '../../i18n';
import React from 'react';
import { Sun, Moon, Play, Pause } from 'lucide-react';

interface HeaderProps {
  activeTab: 'workout' | 'history' | 'analytics' | 'explore' | 'my';
  isDark: boolean;
  onToggleTheme: () => void;
  totalWorkoutSeconds?: number;
  isWorkoutTimerRunning?: boolean;
  onToggleWorkoutTimer?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  isDark,
  onToggleTheme,
  totalWorkoutSeconds,
  isWorkoutTimerRunning = true,
  onToggleWorkoutTimer,
}) => {
  const formatDuration = (secs: number = 0) => {
    const hrs = Math.floor(secs / 3600);
    const mins = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    if (hrs > 0) {
      return `${hrs}:${mins < 10 ? '0' : ''}${mins}:${s < 10 ? '0' : ''}${s}`;
    }
    return `${mins < 10 ? '0' : ''}${mins}:${s < 10 ? '0' : ''}${s}`;
  };

  return (
    <header
      className="sticky top-0 z-30 bg-surface-canvas/90 backdrop-blur-xl border-b border-line-subtle px-4 pb-3"
      style={{ paddingTop: 'max(10px, env(safe-area-inset-top, 0px))' }}
    >
      <div className="max-w-lg md:max-w-5xl lg:max-w-7xl mx-auto flex items-center justify-between gap-2 min-h-[40px]">
        <div className="flex items-center gap-2 shrink-0">
          <img src="/brand-mark.svg" alt="" className="w-8 h-8 shrink-0"/>
          <div>
            <h1 className={`font-bold text-sm tracking-[0.02em] text-ink-primary items-center gap-1 whitespace-nowrap ${totalWorkoutSeconds === undefined ? 'flex' : 'hidden sm:flex'}`}>
              IRON <span className="text-accent">MUSCLE</span>
            </h1>
          </div>
        </div>

        {/* 타이머 1: 총 운동 시간 상시 표시 위젯 (어느 탭에서도 유지, 터치 시 즉시 일시정지/재개) */}
        {totalWorkoutSeconds !== undefined && (
          <button
            type="button"
            onClick={onToggleWorkoutTimer}
            className={`header-control flex items-center gap-2 rounded-xl border px-3 py-1.5 cursor-pointer ${
              isWorkoutTimerRunning
                ? 'border-accent/20 bg-accent/10 text-accent-strong dark:text-accent-light'
                : 'border-orange-500/40 bg-orange-500/10 text-orange-700 dark:text-orange-300'
            }`}
            title={isWorkoutTimerRunning ? t('터치하여 운동 시간 일시정지 및 화면 잠금') : t('터치하여 운동 시간 재개')}
          >
            <span className="text-[11px] font-semibold">{isWorkoutTimerRunning ? t('총운동') : t('일시정지')}</span>
            <span className="tds-num text-xl font-extrabold leading-none whitespace-nowrap">{formatDuration(totalWorkoutSeconds)}</span>
            {isWorkoutTimerRunning ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}
          </button>
        )}

        <div className="flex items-center gap-1.5 shrink-0">
          {/* 라이트 / 다크 모드 토글 스위처 */}
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={t(isDark ? '라이트' : '다크')}
            title={t(isDark ? '라이트' : '다크')}
            className="header-control flex items-center gap-1 px-2.5 py-1 rounded-full bg-white dark:bg-[#1C1C1E] border border-black/10 dark:border-white/10 text-xs font-semibold text-gray-700 dark:text-gray-200 shadow-xs"
          >
            {isDark ? (
              <>
                <Sun size={13} className="text-amber-400" />
                <span className="header-theme-label text-[11px]">{t("라이트")}</span>
              </>
            ) : (
              <>
                <Moon size={13} className="text-indigo-500" />
                <span className="header-theme-label text-[11px]">{t("다크")}</span>
              </>
            )}
          </button>
        </div>
      </div>
    </header>
  );
};
