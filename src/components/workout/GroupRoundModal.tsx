import React, { useMemo, useState } from 'react';
import { Check, ChevronRight, Flame, Play, X, Zap } from 'lucide-react';
import { FailureType, WorkoutExercise, WorkoutSet } from '../../types/workout';
import { displayExercise, t } from '../../i18n';
import { resolveRecordedExercise } from '../../utils/exerciseResolver';
import { completeWorkoutSet } from '../../utils/adaptiveTraining';
import { RpeSlider } from './RpeSlider';
import { soundManager } from '../../utils/audio';

interface GroupRoundModalProps {
  isOpen: boolean;
  groupExercises: WorkoutExercise[];
  onClose: () => void;
  onSaveRound: (updates: Array<{ exerciseId: string; sets: WorkoutSet[] }>) => void;
  onTriggerRest?: (exerciseName: string, setId: string, setNumber: number, isLastRound: boolean, exerciseId: string) => void;
}

const FAILURE_OPTIONS: Array<{ code: FailureType; label: string }> = [
  { code: 'NONE', label: '실패 없음' },
  { code: 'TECHNICAL', label: '자세 유지 한계' },
  { code: 'MUSCULAR', label: '근육 수행 한계' },
  { code: 'OTHER', label: '기타' },
];

export const GroupRoundModal: React.FC<GroupRoundModalProps> = ({
  isOpen,
  groupExercises,
  onClose,
  onSaveRound,
  onTriggerRest,
}) => {
  const totalRounds = useMemo(
    () => Math.max(1, ...groupExercises.map((ex) => ex.sets.length)),
    [groupExercises]
  );

  // 첫 미완료 라운드를 기본 라운드로 설정
  const initialRound = useMemo(() => {
    for (let r = 0; r < totalRounds; r++) {
      const hasIncomplete = groupExercises.some((ex) => ex.sets[r] && !ex.sets[r].completed);
      if (hasIncomplete) return r;
    }
    return Math.max(0, totalRounds - 1);
  }, [groupExercises, totalRounds]);

  const [roundIndex, setRoundIndex] = useState<number>(initialRound);
  const [step, setStep] = useState<'perform' | 'survey'>('perform');

  // 라운드 내 각 종목의 무게/횟수 임시 편집 상태
  const [draftValues, setDraftValues] = useState<Record<string, { weight: number; reps: number }>>({});

  // 라운드 설문 상태 (RPE, 자극 감도, 실패 유형, 메모)
  const [roundRpe, setRoundRpe] = useState<number | null>(null);
  const [stimulusFeedback, setStimulusFeedback] = useState<number | undefined>(undefined);
  const [failureType, setFailureType] = useState<FailureType>('NONE');
  const [roundComment, setRoundComment] = useState<string>('');

  if (!isOpen || groupExercises.length === 0) return null;

  const first = groupExercises[0];
  const isSuperset = first.groupType === 'superset';
  const groupTitle =
    first.groupLabel ||
    (isSuperset ? t('슈퍼세트') : first.groupType === 'compound' ? t('컴파운드세트') : t('자이언트세트'));

  const getDraft = (ex: WorkoutExercise, set: WorkoutSet) =>
    draftValues[ex.id] ?? { weight: set.weight, reps: set.reps };

  const updateDraft = (exId: string, set: WorkoutSet, patch: Partial<{ weight: number; reps: number }>) => {
    setDraftValues((prev) => ({
      ...prev,
      [exId]: { ...(prev[exId] ?? { weight: set.weight, reps: set.reps }), ...patch },
    }));
  };

  const resetSurveyForNextRound = () => {
    setDraftValues({});
    setRoundRpe(null);
    setStimulusFeedback(undefined);
    setFailureType('NONE');
    setRoundComment('');
  };

  const commitRound = (includeSurvey: boolean) => {
    const now = new Date();
    const updates = groupExercises.map((ex) => {
      const targetSet = ex.sets[roundIndex];
      if (!targetSet) return { exerciseId: ex.id, sets: ex.sets };

      const draft = getDraft(ex, targetSet);
      const nextSet: WorkoutSet = completeWorkoutSet(
        {
          ...targetSet,
          weight: draft.weight,
          reps: draft.reps,
          weightNeedsConfirmation: false,
          ...(includeSurvey
            ? {
                rpe: roundRpe,
                rpeSource: 'recorded',
                stimulusFeedback,
                failureType,
                comment: roundComment.trim() ? roundComment.trim() : targetSet.comment,
                commentSource: roundComment.trim() ? 'recorded' : targetSet.commentSource,
              }
            : {}),
        },
        now
      );

      return {
        exerciseId: ex.id,
        sets: ex.sets.map((s, idx) => (idx === roundIndex ? nextSet : s)),
      };
    });

    onSaveRound(updates);
    soundManager.playSuccessSound();

    const isLastRound = roundIndex >= totalRounds - 1;
    const lastEx = groupExercises[groupExercises.length - 1];
    const lastSet = lastEx.sets[roundIndex];

    if (isLastRound) {
      onClose();
      return;
    }

    if (onTriggerRest && lastSet) {
      onTriggerRest(
        groupTitle,
        lastSet.id,
        roundIndex + 1,
        isLastRound,
        lastEx.id
      );
    }

    resetSurveyForNextRound();
    setRoundIndex((prev) => Math.min(totalRounds - 1, prev + 1));
    setStep('perform');
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={groupTitle}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="keyboard-aware-modal fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-[2px] p-0 sm:p-4"
    >
      <div className="w-full max-w-md bg-surface-elevated text-ink-primary rounded-t-[24px] sm:rounded-[24px] shadow-2xl border border-line-subtle flex flex-col max-h-[90dvh] overflow-hidden">
        {/* Mobile grabber */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
          <span className="w-9 h-1 rounded-full bg-ink-tertiary/30" aria-hidden="true" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 pt-3 pb-3 border-b border-line-subtle shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`w-7 h-7 rounded-full flex items-center justify-center text-white shrink-0 ${
                isSuperset ? 'bg-accent-strong' : 'bg-[#D76F47]'
              }`}
            >
              {isSuperset ? <Zap size={14} /> : <Flame size={14} />}
            </span>
            <div className="min-w-0">
              <h2 className="text-[16px] font-extrabold text-ink-primary truncate">{groupTitle}</h2>
              <p className="tds-num text-xs font-bold text-accent">
                {t('라운드')} {roundIndex + 1} / {totalRounds}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('닫기')}
            className="tds-pressable p-2 -mr-2 rounded-full text-ink-tertiary hover:text-ink-primary hover:bg-surface-muted"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4 min-h-0">
          {step === 'perform' ? (
            <div className="space-y-3">
              {groupExercises.map((ex, idx) => {
                const set = ex.sets[roundIndex];
                const base = resolveRecordedExercise(ex);
                const unit = ex.weightUnit || 'kg';
                if (!set) return null;
                const draft = getDraft(ex, set);

                return (
                  <div
                    key={ex.id}
                    className="p-3.5 rounded-[16px] bg-surface-base border border-line-subtle space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="tds-num w-5 h-5 rounded-full bg-accent/15 text-accent text-[11px] font-extrabold flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                        <span className="text-sm font-bold text-ink-primary truncate">
                          {displayExercise(base)}
                        </span>
                      </div>
                      {set.completed && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-status-positive shrink-0">
                          <Check size={12} />
                          {t('완료됨')}
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      <label className="block text-[11px] font-semibold text-ink-secondary">
                        {t('무게')} ({unit})
                        <input
                          type="number"
                          inputMode="decimal"
                          step="0.5"
                          value={draft.weight}
                          onChange={(e) =>
                            updateDraft(ex.id, set, { weight: Number(e.target.value) || 0 })
                          }
                          className="tds-num mt-1 w-full h-10 px-3 rounded-[12px] bg-surface-elevated border border-line-subtle text-sm font-bold text-ink-primary outline-none focus:border-accent"
                        />
                      </label>
                      <label className="block text-[11px] font-semibold text-ink-secondary">
                        {t('횟수')} ({t('회')})
                        <input
                          type="number"
                          inputMode="numeric"
                          min="0"
                          step="1"
                          value={draft.reps}
                          onChange={(e) =>
                            updateDraft(ex.id, set, {
                              reps: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                            })
                          }
                          className="tds-num mt-1 w-full h-10 px-3 rounded-[12px] bg-surface-elevated border border-line-subtle text-sm font-bold text-ink-primary outline-none focus:border-accent"
                        />
                      </label>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="space-y-4">
              <p className="text-xs text-ink-secondary leading-relaxed">
                {t('다음 라운드 전에 컨디션과 자극을 기록하세요.')}
              </p>

              {/* RPE 슬라이더 */}
              <section className="space-y-2" aria-label={t('체감 강도 (RPE)')}>
                <h4 className="text-sm font-bold text-ink-primary">{t('체감 강도 (RPE)')}</h4>
                <RpeSlider value={roundRpe} onCommit={setRoundRpe} />
              </section>

              {/* 자극 만족도(감도) 1-5 칩 */}
              <div className="space-y-2">
                <span className="text-xs font-bold text-ink-primary block">{t('자극 만족도')}</span>
                <div className="grid grid-cols-5 gap-1.5">
                  {[1, 2, 3, 4, 5].map((score) => (
                    <button
                      key={score}
                      type="button"
                      aria-pressed={stimulusFeedback === score}
                      onClick={() =>
                        setStimulusFeedback((prev) => (prev === score ? undefined : score))
                      }
                      className={`tds-pressable tds-num h-10 rounded-[12px] text-sm font-bold border transition ${
                        stimulusFeedback === score
                          ? 'bg-accent text-white border-accent'
                          : 'bg-surface-base text-ink-secondary border-line-subtle'
                      }`}
                    >
                      {score}
                    </button>
                  ))}
                </div>
              </div>

              {/* 실패 유형 칩 */}
              <div className="space-y-2">
                <span className="text-xs font-bold text-ink-primary block">{t('실패 유형')}</span>
                <div className="grid grid-cols-2 gap-1.5">
                  {FAILURE_OPTIONS.map((opt) => (
                    <button
                      key={opt.code}
                      type="button"
                      aria-pressed={failureType === opt.code}
                      onClick={() => setFailureType(opt.code)}
                      className={`tds-pressable min-h-[40px] px-3 py-2 rounded-[12px] text-xs font-bold border transition ${
                        failureType === opt.code
                          ? 'bg-accent/12 text-accent border-accent/40'
                          : 'bg-surface-base text-ink-secondary border-line-subtle'
                      }`}
                    >
                      {t(opt.label)}
                    </button>
                  ))}
                </div>
              </div>

              {/* 라운드 메모 */}
              <label className="block space-y-1.5">
                <span className="text-xs font-bold text-ink-primary block">{t('세트 메모')}</span>
                <textarea
                  rows={2}
                  maxLength={500}
                  value={roundComment}
                  onChange={(e) => setRoundComment(e.target.value)}
                  placeholder={t('통증, 불편감, 도움받은 반복 등을 자유롭게 적으세요.')}
                  className="w-full rounded-[12px] p-3 bg-surface-base border border-line-subtle text-sm text-ink-primary placeholder-ink-tertiary outline-none focus:border-accent"
                />
              </label>
            </div>
          )}
        </div>

        {/* Sticky Footer CTA */}
        <div className="px-5 pt-3 pb-4 border-t border-line-subtle bg-surface-elevated shrink-0 pb-safe space-y-2">
          {step === 'perform' ? (
            <button
              type="button"
              onClick={() => setStep('survey')}
              className="tds-pressable w-full min-h-[50px] rounded-[16px] bg-accent text-white font-bold text-[15px] flex items-center justify-center gap-1.5 shadow-[0_6px_18px_rgb(var(--accent-rgb)/0.24)]"
            >
              <Play size={16} />
              <span>{t('라운드 완료 및 설문')}</span>
              <ChevronRight size={16} />
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => commitRound(true)}
                className="tds-pressable w-full min-h-[50px] rounded-[16px] bg-accent text-white font-bold text-[15px] flex items-center justify-center gap-1.5 shadow-[0_6px_18px_rgb(var(--accent-rgb)/0.24)]"
              >
                <Check size={17} />
                <span>
                  {roundIndex >= totalRounds - 1
                    ? t('저장하고 라운드 마침')
                    : t('저장하고 다음 라운드로')}
                </span>
              </button>
              <button
                type="button"
                onClick={() => commitRound(false)}
                className="tds-pressable w-full min-h-[40px] text-xs font-semibold text-ink-secondary hover:text-ink-primary"
              >
                {t('건너뛰고 다음 라운드로')}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
