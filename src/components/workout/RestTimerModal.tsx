import { t } from '../../i18n';
import React, { useEffect, useState, useRef } from 'react';
import { Play, Pause, RotateCcw, Plus, Minus, X, Check, Bell, Minimize2, GripHorizontal } from 'lucide-react';
import { RestClock } from '../../utils/restClock';
import { scheduleRestNotification, cancelRestNotification } from '../../utils/restNotifications';
import { soundManager } from '../../utils/audio';

interface RestTimerModalProps {
  isOpen: boolean;
  storageKey?: string;
  initialSeconds?: number;
  initialElapsedSeconds?: number;
  exerciseName?: string;
  setNumber?: number;
  isLastSetOfExercise?: boolean;
  nextExerciseName?: string;
  onNextExercise?: () => void;
  onClose: (actualElapsedSeconds: number) => void;
  onFinishAndSave: (actualElapsedSeconds: number) => void;
}

export const RestTimerModal: React.FC<RestTimerModalProps> = ({
  isOpen,
  storageKey,
  initialSeconds = 90,
  initialElapsedSeconds = 0,
  exerciseName = '',
  setNumber = 1,
  isLastSetOfExercise = false,
  nextExerciseName,
  onNextExercise,
  onClose,
  onFinishAndSave,
}) => {
  const [targetSeconds, setTargetSeconds] = useState<number>(initialSeconds);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(initialSeconds);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [isActive, setIsActive] = useState<boolean>(true);
  const [isMinimized, setIsMinimized] = useState<boolean>(false);
  const [undoBackup, setUndoBackup] = useState<{
    remainingSeconds: number;
    targetSeconds: number;
    elapsedSeconds: number;
    isActive: boolean;
  } | null>(null);

  const clockRef = useRef(new RestClock(initialSeconds));
  const completedRef = useRef(false);
  const nativeAlarmRef = useRef(false);
  const alarmRevisionRef = useRef(0);
  const armAlarm = () => {
    const revision = ++alarmRevisionRef.current;
    nativeAlarmRef.current = false;
    cancelRestNotification();
    const clock = clockRef.current;
    if (!clock.running || clock.remaining <= 0) return;
    void scheduleRestNotification(Date.now() + clock.remaining * 1000,
      t('휴식 시간 완료!'), t('{exerciseName} - 다음 세트를 시작하세요.').replace('{exerciseName}', exerciseName), exerciseName)
      .then(scheduled => { if (revision === alarmRevisionRef.current) nativeAlarmRef.current = scheduled; });
  };
  const sample = () => {
    const value = clockRef.current.sample();
    if (storageKey) {
      try { localStorage.setItem(storageKey, JSON.stringify({ at: Date.now(), remaining: clockRef.current.remaining, elapsed: clockRef.current.elapsed, running: clockRef.current.running, target: targetSeconds, notified: completedRef.current || value.remaining === 0 })); } catch {}
    }
    setRemainingSeconds(value.remaining);
    setElapsedSeconds(value.elapsed);
    if (value.remaining === 0 && !completedRef.current) {
      completedRef.current = true;
      if (!nativeAlarmRef.current) soundManager.playTimerComplete();
    }
    return value;
  };

  // 1. 최소화 상태 플로팅 캡슐의 드래그 위치 (화면 우측 하단 기본)
  const [floatingPos, setFloatingPos] = useState<{ x: number; y: number } | null>(null);
  const capsuleRef = useRef<HTMLDivElement>(null);
  const isDraggingRef = useRef(false);
  const dragStartTouchRef = useRef({ x: 0, y: 0 });
  const elementStartPosRef = useRef({ x: 0, y: 0 });
  const capsuleSizeRef = useRef({ width: 320, height: 64 });
  const hasMovedRef = useRef(false);

  // 2. 대형 모달 아래로 쓸어내리기(Swipe Down) 제스처 추적
  const swipeStartYRef = useRef<number | null>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const [dragOffsetVisualY, setDragOffsetVisualY] = useState<number>(0);

  // Keep the workout at its original position while the expanded timer owns gestures.
  useEffect(() => {
    if (!isOpen || isMinimized) return;
    const body = document.body;
    const root = document.documentElement;
    const { scrollX, scrollY } = window;
    const previous = { position: body.style.position, top: body.style.top,
      left: body.style.left, width: body.style.width, overflow: body.style.overflow,
      rootOverflow: root.style.overflow };
    body.style.position = 'fixed';
    body.style.top = `-${scrollY}px`;
    body.style.left = `-${scrollX}px`;
    body.style.width = '100%';
    body.style.overflow = 'hidden';
    root.style.overflow = 'hidden';

    const modal = modalRef.current;
    // React touch listeners can be passive. Cancel native vertical panning before
    // it takes over a downward minimize gesture, while allowing tall content to scroll.
    const preventSwipeScroll = (event: TouchEvent) => {
      if (event.touches.length === 1 && swipeStartYRef.current !== null &&
          modal && modal.scrollTop <= 0 && event.touches[0].clientY > swipeStartYRef.current) {
        if (event.cancelable) event.preventDefault();
      }
    };
    modal?.addEventListener('touchmove', preventSwipeScroll, { passive: false });
    return () => {
      modal?.removeEventListener('touchmove', preventSwipeScroll);
      Object.assign(body.style, { position: previous.position, top: previous.top,
        left: previous.left, width: previous.width, overflow: previous.overflow });
      root.style.overflow = previous.rootOverflow;
      const behavior = root.style.scrollBehavior;
      root.style.scrollBehavior = 'auto';
      window.scrollTo(scrollX, scrollY);
      root.style.scrollBehavior = behavior;
      swipeStartYRef.current = null;
    };
  }, [isOpen, isMinimized]);

  useEffect(() => {
    if (isOpen) {
      // 안드로이드/iOS 웹뷰 커서 및 물방울 핸들 잔존 방지
      if (document.activeElement && (document.activeElement as HTMLElement).blur) {
        (document.activeElement as HTMLElement).blur();
      }
      window.getSelection()?.removeAllRanges();

      let clock = new RestClock(Math.max(0, initialSeconds - initialElapsedSeconds), initialElapsedSeconds);
      let target = initialSeconds;
      let notified = false;
      if (storageKey) {
        try {
          const saved = JSON.parse(localStorage.getItem(storageKey) || 'null');
          if (saved && [saved.at, saved.remaining, saved.elapsed, saved.target].every(v => typeof v === 'number' && Number.isFinite(v)) && typeof saved.running === 'boolean') {
            const delta = saved.running ? Math.max(0, (Date.now() - saved.at) / 1000) : 0;
            clock = new RestClock(Math.max(0, saved.remaining - delta), saved.elapsed + delta, saved.running);
            target = saved.target;
            notified = saved.notified || clock.remaining <= 0;
          }
        } catch {}
      }
      clockRef.current = clock;
      completedRef.current = notified;
      armAlarm();
      setTargetSeconds(target);
      setRemainingSeconds(Math.ceil(clock.remaining));
      setElapsedSeconds(Math.floor(clock.elapsed));
      setIsActive(clock.running);
      setIsMinimized(false);
      setDragOffsetVisualY(0);
      setUndoBackup(null);
    }
    return () => { ++alarmRevisionRef.current; cancelRestNotification(); };
  }, [isOpen, initialSeconds, initialElapsedSeconds, storageKey]);

  // 기본 위치는 CSS(right/bottom)로 고정해 캡슐 실제 너비와 무관하게 화면 밖으로 나가지 않게 한다.

  useEffect(() => {
    if (!isOpen) return;
    const refresh = () => { sample(); };
    const interval = window.setInterval(refresh, 250);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [isOpen, targetSeconds, storageKey]);

  if (!isOpen) return null;

  const togglePlay = () => {
    const clock = clockRef.current;
    if (clock.running) clock.pause(); else clock.resume();
    setIsActive(clock.running);
    sample();
    armAlarm();
  };

  const resetTimer = () => {
    const value = sample();
    if (value.elapsed > 0) setUndoBackup({ remainingSeconds: clockRef.current.remaining,
      targetSeconds, elapsedSeconds: clockRef.current.elapsed, isActive: clockRef.current.running });
    clockRef.current = new RestClock(targetSeconds);
    completedRef.current = false;
    setIsActive(true);
    sample();
    armAlarm();
  };

  const handleUndoReset = () => {
    if (!undoBackup) return;
    clockRef.current = new RestClock(undoBackup.remainingSeconds, undoBackup.elapsedSeconds, undoBackup.isActive);
    completedRef.current = undoBackup.remainingSeconds <= 0;
    setTargetSeconds(undoBackup.targetSeconds);
    setIsActive(undoBackup.isActive);
    setUndoBackup(null);
    sample();
    armAlarm();
  };

  const adjustRemaining = (delta: number) => {
    sample();
    clockRef.current.remaining = Math.max(0, clockRef.current.remaining + delta);
    setTargetSeconds(prev => Math.max(10, prev + delta));
    if (clockRef.current.remaining > 0) completedRef.current = false;
    sample();
    armAlarm();
  };

  const finish = (save: boolean) => {
    if (storageKey) localStorage.removeItem(storageKey);
    const value = clockRef.current.sample();
    ++alarmRevisionRef.current;
    cancelRestNotification();
    if (save) soundManager.playSuccessSound();
    (save ? onFinishAndSave : onClose)(value.elapsed);
  };
  const handleFinish = () => finish(true);
  const handleDismiss = () => finish(false);

  const formatTime = (secs: number) => {
    const mins = Math.floor(secs / 60);
    const s = secs % 60;
    return `${mins < 10 ? '0' : ''}${mins}:${s < 10 ? '0' : ''}${s}`;
  };

  // 원형 프로그레스 링 계산
  const radius = 95;
  const circumference = 2 * Math.PI * radius;
  const progress = targetSeconds > 0 ? Math.min(1, (targetSeconds - remainingSeconds) / targetSeconds) : 0;
  const strokeDashoffset = circumference - progress * circumference;
  const isCompleted = remainingSeconds === 0;
  const overtimeSeconds = elapsedSeconds > targetSeconds ? elapsedSeconds - targetSeconds : 0;

  // ----------------------------------------------------
  // 👉 1) 대형 모달 아래로 쓸어내리기 (Swipe Down) 핸들러
  // ----------------------------------------------------
  const handleModalTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1 || (modalRef.current?.scrollTop ?? 0) > 0) {
      swipeStartYRef.current = null;
      return;
    }
    swipeStartYRef.current = e.touches[0].clientY;
  };

  const handleModalTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) {
      swipeStartYRef.current = null;
      setDragOffsetVisualY(0);
      return;
    }
    if (swipeStartYRef.current === null) return;
    const currentY = e.touches[0].clientY;
    const diff = currentY - swipeStartYRef.current;
    if (diff > 0) {
      // 아래로 끌 때만 시각적 피드백
      setDragOffsetVisualY(Math.min(180, diff));
    }
  };

  const handleModalTouchEnd = (e: React.TouchEvent) => {
    if (swipeStartYRef.current !== null) {
      const endY = e.changedTouches[0].clientY;
      const diff = endY - swipeStartYRef.current;
      if (diff > 70) {
        // 70px 이상 아래로 쓸어내리면 최소화!
        setIsMinimized(true);
      }
    }
    swipeStartYRef.current = null;
    setDragOffsetVisualY(0);
  };

  // ----------------------------------------------------
  // 👉 2) 최소화 플로팅 캡슐 터치 드래그 앤 드롭 핸들러
  // ----------------------------------------------------
  const handleFloatingTouchStart = (e: React.TouchEvent) => {
    if (isDraggingRef.current || e.touches.length !== 1) return;
    isDraggingRef.current = true;
    hasMovedRef.current = false;
    const touch = e.touches[0];
    dragStartTouchRef.current = { x: touch.clientX, y: touch.clientY };
    const rect = capsuleRef.current?.getBoundingClientRect();
    if (rect) {
      capsuleSizeRef.current = { width: rect.width, height: rect.height };
      elementStartPosRef.current = { x: rect.left, y: rect.top };
    } else if (floatingPos) {
      elementStartPosRef.current = { ...floatingPos };
    }
  };

  const handleFloatingTouchMove = (e: React.TouchEvent) => {
    if (!isDraggingRef.current) return;
    const touch = e.touches[0];
    const dx = touch.clientX - dragStartTouchRef.current.x;
    const dy = touch.clientY - dragStartTouchRef.current.y;

    if (Math.abs(dx) > 6 || Math.abs(dy) > 6) {
      hasMovedRef.current = true;
    }

    const newX = elementStartPosRef.current.x + dx;
    const newY = elementStartPosRef.current.y + dy;

    const { width, height } = capsuleSizeRef.current;
    const margin = 12;
    const maxX = Math.max(margin, window.innerWidth - width - margin);
    const maxY = Math.max(60, window.innerHeight - height - margin);
    const clampedX = Math.max(margin, Math.min(maxX, newX));
    const clampedY = Math.max(60, Math.min(maxY, newY));

    setFloatingPos({ x: clampedX, y: clampedY });
  };

  const handleFloatingTouchEnd = () => {
    isDraggingRef.current = false;
  };

  const handleCapsuleClick = (e: React.MouseEvent) => {
    // 손가락으로 드래그 이동한 것이 아니라 단순 탭한 경우만 대형 모달 복원
    if (!hasMovedRef.current) {
      setIsMinimized(false);
    }
  };

  // ----------------------------------------------------
  // 모드 A: 최소화된 드래그 가능 컴팩트 플로팅 캡슐 모드
  // ----------------------------------------------------
  if (isMinimized) {
    const posStyle = floatingPos
      ? { left: `${floatingPos.x}px`, top: `${floatingPos.y}px` }
      : { right: '12px', bottom: 'calc(env(safe-area-inset-bottom, 0px) + 84px)' };

    return (
      <div
        ref={capsuleRef}
        style={posStyle}
        onTouchStart={handleFloatingTouchStart}
        onTouchMove={handleFloatingTouchMove}
        onTouchEnd={handleFloatingTouchEnd}
        onTouchCancel={handleFloatingTouchEnd}
        data-rest-timer-capsule
        className="fixed z-50 touch-none select-none cursor-move animate-fade-in max-w-[calc(100vw-24px)]"
      >
        <div className="bg-surface-elevated/95 backdrop-blur-xl border border-line-subtle rounded-[22px] px-3.5 py-2.5 shadow-2xl flex items-center gap-2.5 min-w-[270px] sm:min-w-[310px] max-w-full ring-1 ring-black/5 dark:ring-white/10">
          {/* 드래그 핸들 아이콘 */}
          <div className="text-ink-tertiary hover:text-ink-primary shrink-0">
            <GripHorizontal size={16} />
          </div>

          {/* 타이머 텍스트 (탭 시 복원) */}
          <button
            type="button"
            onClick={handleCapsuleClick}
            className="flex items-center gap-2.5 text-left flex-1 min-w-0 outline-none"
            title={t("탭하여 크게 보기")}
          >
            <div className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
              isCompleted ? 'bg-accent-bright/20 text-accent-bright' : 'bg-[#FF9500]/15 text-[#FF9500]'
            }`}>
              <Bell size={16} className={isCompleted ? 'animate-bounce' : ''} />
            </div>
            <div className="min-w-0 leading-tight">
              <span className={`tds-num text-[20px] font-black font-mono block leading-none ${
                isCompleted ? 'text-accent-bright' : 'text-ink-primary'
              }`}>
                {isCompleted ? `${t("완료!")} ${elapsedSeconds}s` : formatTime(remainingSeconds)}
              </span>
              <span className="text-[11px] font-bold text-ink-secondary block mt-1 truncate max-w-[130px]">
                {isCompleted ? t('휴식 완료') : `${exerciseName || t('운동')} #${setNumber}`}
              </span>
            </div>
          </button>

          {/* 원터치 시간 추가 / 종료 & 닫기 버튼 */}
          <div className="flex items-center gap-1.5 shrink-0">
            {!isCompleted && (
              <button
                type="button"
                onClick={() => adjustRemaining(15)}
                className="tds-pressable tds-num min-h-[36px] px-2.5 bg-surface-muted text-ink-primary rounded-full text-xs font-bold"
              >
                +15s
              </button>
            )}
            <button
              type="button"
              onClick={handleFinish}
              className="tds-pressable min-h-[36px] px-3.5 bg-accent-bright text-white rounded-full text-xs font-extrabold shadow-sm"
              title={t('휴식 타이머 닫기')}
            >
              {t("종료")}
            </button>
            <button
              type="button"
              onClick={handleDismiss}
              className="tds-pressable p-2 text-ink-tertiary hover:text-ink-primary rounded-full"
              title={t("타이머 닫기")}
            >
              <X size={16} />
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ----------------------------------------------------
  // 모드 B: 대형 원형 타이머 모달 모드 (스와이프 다운 제스처 지원)
  // ----------------------------------------------------
  return (
    <div
      data-rest-timer-overlay
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 dark:bg-black/80 backdrop-blur-md animate-fade-in"
      onClick={(e) => {
        if (e.target === e.currentTarget) setIsMinimized(true);
      }}
    >
      <div
        ref={modalRef}
        data-rest-timer-dialog
        onTouchStart={handleModalTouchStart}
        onTouchMove={handleModalTouchMove}
        onTouchEnd={handleModalTouchEnd}
        onTouchCancel={() => { swipeStartYRef.current = null; setDragOffsetVisualY(0); }}
        style={{
          transform: dragOffsetVisualY > 0 ? `translateY(${dragOffsetVisualY}px)` : undefined,
          transition: dragOffsetVisualY === 0 ? 'transform 0.2s ease-out' : 'none',
        }}
        className="bg-white dark:bg-[#1C1C1E] border border-black/10 dark:border-white/10 rounded-3xl w-full max-w-sm max-h-[90dvh] overflow-y-auto flex flex-col shadow-2xl p-6 text-center select-none"
      >
        {/* iOS 감성 풀다운 손잡이 바 (아래로 쓸어내리면 최소화) */}
        <div
          onClick={() => setIsMinimized(true)}
          className="w-12 h-1.5 bg-gray-300 dark:bg-gray-600 hover:bg-gray-400 rounded-full mx-auto mb-3 cursor-pointer transition"
          title={t("아래로 쓸어내려 최소화")}
        />

        {/* 상단 컨트롤 & 라벨 */}
        <div className="flex items-center justify-between mb-2">
          <button
            type="button"
            onClick={() => setIsMinimized(true)}
            className="p-2 rounded-xl text-gray-400 hover:bg-black/5 dark:hover:bg-white/5 transition flex items-center gap-1 text-xs"
            title={t("화면 아래로 최소화")}
          >
            <Minimize2 size={16} />
            <span className="text-[11px] font-bold">{t("최소화")}</span>
          </button>

          <div className="min-w-0 flex-1 px-2">
            <span className="text-xs font-bold text-gray-400 uppercase tracking-wider block">{t("휴식 시간")}</span>
            <h3 className="font-extrabold text-sm text-[#1D1D1F] dark:text-white flex items-center justify-center gap-1 min-w-0">
              <span className="truncate min-w-0">{exerciseName || t('운동')}</span>
              <span className="shrink-0 whitespace-nowrap">#{setNumber}{t("세트")} {t("휴식")}</span>
            </h3>
          </div>

          <button
            type="button"
            onClick={handleDismiss}
            className="p-2 rounded-xl text-gray-400 hover:bg-black/5 dark:hover:bg-white/5 transition"
            title={t("닫기")}
          >
            <X size={18} />
          </button>
        </div>

        {isLastSetOfExercise && (
          <div className="my-2 flex flex-col gap-2">
            <span className="text-xs font-bold text-accent">{t('종목 완료! 다음 운동 준비')}</span>
            <button type="button" onClick={() => adjustRemaining(60)} className="rounded-xl bg-orange-500/10 p-2 text-sm font-bold text-orange-600">
              {t('+60초 (기구 정리/이동)')}
            </button>
            <button type="button" onClick={() => { setIsMinimized(true); onNextExercise?.(); }} className="rounded-xl bg-accent-600 p-2 text-sm font-bold text-white">
              {nextExerciseName ? t('다음 종목: {name}으로 이동').replace('{name}', nextExerciseName) : t('+ 다음 운동 추가')}
            </button>
          </div>
        )}

        {/* 스와이프 다운 힌트 */}
        <p className="text-[10px] text-gray-400 -mt-1 mb-2">
          {t("창을 아래로 쓸어내리면 작은 플로팅 타이머로 변경됩니다")}
        </p>

        {/* 리셋 실수 방지용 직전 시간 복구 (Undo) 배너 */}
        {undoBackup && (
          <div className="mb-2 animate-fade-in">
            <button
              type="button"
              onClick={handleUndoReset}
              className="w-full py-2 px-3 rounded-2xl bg-indigo-500/10 border border-indigo-500/20 text-indigo-600 dark:text-indigo-400 text-xs font-bold flex items-center justify-center gap-1.5 hover:bg-indigo-500/15 transition active:scale-98 shadow-xs"
            >
              <RotateCcw size={13} className="rotate-180 text-indigo-500 shrink-0" />
              <span>{t("실수로 리셋하셨나요? 방금 전")} <strong>{Math.floor(undoBackup.elapsedSeconds)}{t("초 복구")}</strong></span>
            </button>
          </div>
        )}

        {/* 대형 원형 프로그레스 링 & 타이머 디스플레이 */}
        <div className="relative my-2 flex items-center justify-center">
          <svg width="240" height="240" className="transform -rotate-90">
            {/* 배경 원 */}
            <circle
              cx="120"
              cy="120"
              r={radius}
              stroke="currentColor"
              strokeWidth="10"
              fill="transparent"
              className="text-gray-100 dark:text-[#2C2C2E]"
            />
            {/* 게이지 원 */}
            <circle
              cx="120"
              cy="120"
              r={radius}
              stroke={isCompleted ? 'rgb(var(--accent-bright-rgb))' : '#FF9500'}
              strokeWidth="10"
              strokeLinecap="round"
              fill="transparent"
              style={{
                strokeDasharray: circumference,
                strokeDashoffset: isCompleted ? 0 : strokeDashoffset,
                transition: 'stroke-dashoffset 0.5s ease, stroke 0.3s ease',
              }}
            />
          </svg>

          {/* 중앙 거대한 숫자 */}
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            {isCompleted ? (
              <div className="flex flex-col items-center justify-center animate-fade-in">
                <span className="text-xs font-black px-2.5 py-0.5 rounded-full bg-accent-bright/15 text-accent-bright mb-1 animate-pulse">
                  {t("목표 휴식 완료")}
                </span>
                <span className="text-4xl font-black font-mono tabular-nums tracking-tighter text-accent-bright">
                  {formatTime(targetSeconds)}
                </span>
                <span className="text-xs font-semibold text-gray-500 dark:text-gray-400 mt-1">
                  {t("총 쉰 시간:")} <strong className="text-accent dark:text-accent-light font-bold">{elapsedSeconds}s</strong>
                  {overtimeSeconds > 0 && (
                    <span className="text-[#FF9500] font-bold ml-1">(+{overtimeSeconds}s)</span>
                  )}
                </span>
              </div>
            ) : (
              <>
                <span className="text-5xl font-black font-mono tabular-nums tracking-tighter text-[#1D1D1F] dark:text-white">
                  {formatTime(remainingSeconds)}
                </span>
                <span className="text-xs font-semibold text-gray-400 mt-1">
                  {t('타이머 경과')} <strong className="text-[#FF9500] font-bold">{elapsedSeconds}s</strong>
                </span>
              </>
            )}
          </div>
        </div>

        {/* 퀵 시간 조절 버튼 */}
        <div className="flex items-center justify-center gap-2 mb-5">
          <button
            type="button"
            onClick={() => adjustRemaining(-15)}
            className="px-3 py-1.5 rounded-full bg-gray-100 dark:bg-[#2C2C2E] text-xs font-bold text-gray-700 dark:text-gray-300 hover:opacity-80 active:scale-95 transition"
          >
            -15s
          </button>
          <button
            type="button"
            onClick={() => adjustRemaining(15)}
            className="px-3 py-1.5 rounded-full bg-gray-100 dark:bg-[#2C2C2E] text-xs font-bold text-gray-700 dark:text-gray-300 hover:opacity-80 active:scale-95 transition"
          >
            +15s
          </button>
          <button
            type="button"
            onClick={() => adjustRemaining(30)}
            className="px-3 py-1.5 rounded-full bg-gray-100 dark:bg-[#2C2C2E] text-xs font-bold text-gray-700 dark:text-gray-300 hover:opacity-80 active:scale-95 transition"
          >
            +30s
          </button>
          <button
            type="button"
            onClick={resetTimer}
            className="p-1.5 rounded-full bg-gray-100 dark:bg-[#2C2C2E] text-gray-500 hover:text-[#1D1D1F] dark:hover:text-white active:scale-95 transition"
            title={t("초기화")}
          >
            <RotateCcw size={16} />
          </button>
        </div>

        {/* 메인 동작 버튼 (일시정지/재개 & 세트에 휴식시간 기록 완료) */}
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={togglePlay}
            aria-label={isActive ? t("일시정지") : t("재개")}
            className={`p-3.5 rounded-2xl font-bold flex items-center justify-center transition ${
              isActive
                ? 'bg-gray-100 dark:bg-[#2C2C2E] text-gray-700 dark:text-gray-300'
                : 'bg-[#FF9500] text-white shadow-md'
            }`}
          >
            {isActive ? <Pause size={20} /> : <Play size={20} />}
          </button>

          <button
            type="button"
            onClick={handleFinish}
            className={`flex-1 py-3.5 bg-accent-bright hover:opacity-90 active:scale-98 text-white rounded-2xl font-extrabold text-sm flex items-center justify-center gap-2 shadow-lg transition ${
              isCompleted ? 'shadow-accent-500/30 ring-2 ring-accent-bright/40' : 'shadow-accent-500/20'
            }`}
          >
            <Check size={18} strokeWidth={2.5} />
            {t('휴식 타이머 닫기')} ({elapsedSeconds}s)
          </button>
        </div>
      </div>
    </div>
  );
};
