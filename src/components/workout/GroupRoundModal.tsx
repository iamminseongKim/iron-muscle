import React, { useState } from 'react';
import { Check, ChevronRight, Flame, Play, X, Zap } from 'lucide-react';
import { FailureType, WorkoutExercise } from '../../types/workout';
import { displayExercise, t } from '../../i18n';
import { resolveRecordedExercise } from '../../utils/exerciseResolver';
import { targetTempo } from '../../utils/adaptiveTraining';
import { isAssistedExercise } from '../../utils/calculations';
import { currentRound, type GroupRound, type RoundItem, type RoundSurvey } from '../../utils/workoutGroups';
import { RpeSlider } from './RpeSlider';

interface GroupRoundModalProps {
  rounds: GroupRound[];
  askSurvey: boolean;
  onClose: () => void;
  onComplete: (round: number, values: Record<string, { weight: number; reps: number }>, survey: RoundSurvey | null, startedAt: Date) => void;
}

/** "슈퍼세트 A-1" names one member; the group is "슈퍼세트 A". */
export const groupTitle = (exercise: WorkoutExercise): string => exercise.groupLabel?.replace(/-\d+$/, '') ||
  t(exercise.groupType === 'superset' ? '슈퍼세트' : exercise.groupType === 'compound' ? '컴파운드세트' : '자이언트세트');

const FAILURE_OPTIONS: Array<{ code: FailureType; label: string }> = [
  { code: 'NONE', label: '실패 없음' },
  { code: 'TECHNICAL', label: '자세 유지 한계' },
  { code: 'MUSCULAR', label: '근육 수행 한계' },
  { code: 'OTHER', label: '기타' },
];

/** Shows the current round only. The parent closes it on completion and opens it again after the rest. */
export const GroupRoundModal: React.FC<GroupRoundModalProps> = ({ rounds, askSurvey, onClose, onComplete }) => {
  const [startedAt] = useState(() => new Date());
  const [step, setStep] = useState<'perform' | 'survey'>('perform');
  const [drafts, setDrafts] = useState<Record<string, { weight?: string; reps?: string }>>({});
  const [roundRpe, setRoundRpe] = useState<number | null>(null);
  const [stimulusFeedback, setStimulusFeedback] = useState<number | undefined>(undefined);
  const [failureType, setFailureType] = useState<FailureType>('NONE');
  const [roundComment, setRoundComment] = useState<string>('');

  const round = currentRound(rounds);
  if (!round) return null;

  const first = round.items[0].exercise;
  const isSuperset = first.groupType === 'superset';
  const title = groupTitle(first);
  const isLastRound = !rounds.some(item => item !== round && item.items.some(entry => !entry.set.completed));

  const assisted = (exercise: WorkoutExercise) => isAssistedExercise(resolveRecordedExercise(exercise));
  const draftOf = ({ exercise, set }: RoundItem) => ({
    // A weight carried over from another machine must be entered again.
    weight: drafts[set.id]?.weight ?? (set.weightNeedsConfirmation ? '' : String(assisted(exercise) ? Math.abs(set.weight) : set.weight)),
    reps: drafts[set.id]?.reps ?? String(set.reps),
  });
  const updateDraft = (setId: string, patch: { weight?: string; reps?: string }) =>
    setDrafts(previous => ({ ...previous, [setId]: { ...previous[setId], ...patch } }));
  const open = round.items.filter(item => !item.set.completed);
  const valid = open.every(item => {
    const { weight, reps } = draftOf(item);
    return weight.trim() !== '' && Math.abs(Number(weight)) <= 2000 && /^\d{1,4}$/.test(reps) && Number(reps) <= 1000;
  });

  const commitRound = (includeSurvey: boolean) => onComplete(round.number, Object.fromEntries(open.map(item => {
    const { weight, reps } = draftOf(item);
    const value = Number(weight);
    return [item.set.id, { weight: assisted(item.exercise) ? -Math.abs(value) : value, reps: Number(reps) }];
  })), includeSurvey ? { rpe: roundRpe, stimulusFeedback, failureType, comment: roundComment } : null, startedAt);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-group-round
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
              <h2 className="text-[16px] font-extrabold text-ink-primary truncate">{title}</h2>
              <p className="tds-num text-xs font-bold text-accent">
                {t('라운드')} {round.number} / {rounds[rounds.length - 1].number}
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
              {round.items.map((item, idx) => {
                const { exercise: ex, set } = item;
                const base = resolveRecordedExercise(ex);
                const unit = ex.weightUnit || 'kg';
                const draft = draftOf(item);
                const tempo = targetTempo(set);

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
                        <span className="text-sm font-bold text-ink-primary line-clamp-2 break-words">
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

                    {(set.targetRpe !== undefined || tempo) && (
                      <div className="flex flex-wrap gap-1 text-[11px] font-bold">
                        {set.targetRpe !== undefined && <span data-target-rpe className="rounded-md bg-amber-50 dark:bg-amber-950/40 px-1.5 py-0.5 text-amber-800 dark:text-amber-200">{t('목표 RPE')} {set.targetRpe}</span>}
                        {tempo && <span data-target-tempo className="rounded-md bg-cyan-50 dark:bg-cyan-950/40 px-1.5 py-0.5 text-cyan-800 dark:text-cyan-200">{t('목표 템포')} {tempo.eccentric}-{tempo.pause}-{tempo.concentric}{t('초')}</span>}
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-2.5">
                      <label className="block text-[11px] font-semibold text-ink-secondary">
                        {assisted(ex) ? t('보조 무게') : t('무게')} ({unit})
                        <input
                          type="number"
                          inputMode="decimal"
                          step="any"
                          disabled={set.completed}
                          value={draft.weight}
                          onChange={(e) => updateDraft(set.id, { weight: e.target.value })}
                          className="tds-num mt-1 w-full h-10 px-3 rounded-[12px] disabled:opacity-60 bg-surface-elevated border border-line-subtle text-sm font-bold text-ink-primary outline-none focus:border-accent"
                        />
                      </label>
                      <label className="block text-[11px] font-semibold text-ink-secondary">
                        {t('횟수')} ({t('회')})
                        <input
                          type="number"
                          inputMode="numeric"
                          min="0"
                          step="1"
                          disabled={set.completed}
                          value={draft.reps}
                          onChange={(e) => updateDraft(set.id, { reps: e.target.value })}
                          className="tds-num mt-1 w-full h-10 px-3 rounded-[12px] disabled:opacity-60 bg-surface-elevated border border-line-subtle text-sm font-bold text-ink-primary outline-none focus:border-accent"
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
                {t('이번 라운드의 컨디션과 자극을 기록하세요.')}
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
              disabled={!valid}
              onClick={() => askSurvey ? setStep('survey') : commitRound(false)}
              className="disabled:opacity-40 tds-pressable w-full min-h-[50px] rounded-[16px] bg-accent text-white font-bold text-[15px] flex items-center justify-center gap-1.5 shadow-[0_6px_18px_rgb(var(--accent-rgb)/0.24)]"
            >
              <Play size={16} />
              <span>{t(askSurvey ? '라운드 완료 및 설문' : '라운드 완료')}</span>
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
                  {t(isLastRound ? '저장하고 라운드 마침' : '저장하고 휴식하기')}
                </span>
              </button>
              <button
                type="button"
                onClick={() => commitRound(false)}
                className="tds-pressable w-full min-h-[40px] text-xs font-semibold text-ink-secondary hover:text-ink-primary"
              >
                {t('설문 건너뛰기')}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
