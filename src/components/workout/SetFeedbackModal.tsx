import React, { useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import { TempoControl } from './TempoControl';
import { WorkoutSet, SetType, FailureType, SET_TYPES } from '../../types/workout';
import { t } from '../../i18n';
import { targetTempo } from '../../utils/adaptiveTraining';

export const SET_TYPE_LABELS: Record<SetType, string> = {
  WARMUP: '워밍업', ACTIVATION: '활성화', WORKING: '본세트', TOP_SET: '탑세트',
  BACK_OFF: '백오프', DROP_SET: '드롭세트', UNSPECIFIED: '미지정',
};
const failureTypes: FailureType[] = ['TECHNICAL', 'MUSCULAR', 'OTHER', 'NONE'];
const failures: Record<FailureType, string> = {
  NONE: '실패 없음', TECHNICAL: '자세 유지 한계', MUSCULAR: '근육 수행 한계', OTHER: '기타', UNKNOWN: '미기록',
};
const RPE_DESC: Record<number, string> = {
  6: '약 4회 이상 여유',
  6.5: '약 3~4회 여유',
  7: '약 3회 여유',
  7.5: '약 2~3회 여유',
  8: '약 2회 여유',
  8.5: '약 1~2회 여유',
  9: '약 1회 여유',
  9.5: '더 할 수 있을까 말까',
  10: '최대 강도 (0회 여유)',
};

export function SetFeedbackModal({ set, unit, onUpdate, onConfirm, onClose }: {
  set: WorkoutSet; unit: string; onUpdate: (set: WorkoutSet) => void;
  onConfirm: (set: WorkoutSet) => void; onClose: () => void;
}) {
  const field = 'mt-1 w-full min-h-[44px] rounded-xl px-3 py-2 bg-surface-muted text-ink-primary placeholder:text-ink-tertiary';
  const heading = 'block text-sm font-semibold text-ink-primary';
  const type = set.setType || 'UNSPECIFIED';
  const actualRpe = (set.provenance === 'recorded' || set.rpeSource === 'recorded') ? set.rpe ?? null : null;
  const derivedTargetRpe =
    typeof set.targetRpe === 'number'
      ? set.targetRpe
      : typeof set.targetRir === 'number'
      ? Math.max(6, Math.min(10, 10 - set.targetRir))
      : undefined;
  const hasTarget = derivedTargetRpe !== undefined;
  const canUseTargetButtons = hasTarget && derivedTargetRpe > 6 && derivedTargetRpe < 10;
  const [editingNumbers, setEditingNumbers] = useState(false);

  // Editing the performed tempo below must not move the target of a set that keeps it in `tempo`.
  const [target] = useState(() => targetTempo(set));
  const performedTempo = set.tempoSource === 'recorded' ? set.tempo : set.plannedTempo ?? set.tempo;
  const updateRpe = (rpe: number | null) =>
    onUpdate({
      ...set,
      legacyRpe: set.provenance !== 'recorded' ? set.legacyRpe ?? set.rpe : set.legacyRpe,
      rpe,
      rpeSource: 'recorded',
    });
  const stepRpe = (delta: number) => {
    if (actualRpe === null) return;
    const next = Math.max(6, Math.min(10, Math.round((actualRpe + delta) * 2) / 2));
    updateRpe(next);
  };
  const submit = (draft: WorkoutSet) =>
    onConfirm(
      draft.setType === 'DROP_SET' && draft.dropSegments?.length
        ? { ...draft, weight: draft.dropSegments[0].weight, reps: draft.dropSegments[0].reps }
        : draft,
    );

  const easyRpe = hasTarget ? Math.max(6, Math.round((derivedTargetRpe - 1) * 2) / 2) : 7;
  const exactRpe = hasTarget ? Math.max(6, Math.min(10, Math.round(derivedTargetRpe * 2) / 2)) : 8;
  const hardRpe = hasTarget ? Math.min(10, Math.round((derivedTargetRpe + 1) * 2) / 2) : 9;

  return (
    <div
      className="keyboard-aware-modal fixed inset-0 z-[70] bg-black/60 flex items-end sm:items-center justify-center p-3"
      role="dialog"
      aria-modal="true"
      aria-label={t('세트 피드백')}
    >
      <div className="set-feedback-sheet flex w-full max-w-md flex-col rounded-2xl bg-surface-base text-ink-primary">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line-subtle pl-4 pr-2">
          <div className="min-w-0 py-2">
            <h3 className="text-base font-bold leading-tight">#{set.setNumber} {t('세트 피드백')}</h3>
            <p className="text-xs text-ink-secondary mt-0.5 flex items-center gap-1.5 flex-wrap">
              <strong className="text-ink-primary tds-num">{set.weight}{unit} × {set.reps}{t('회')}</strong>
              {set.targetRpe !== undefined && <span className="text-amber-700 dark:text-amber-300 font-semibold" data-target-rpe>{t('목표 RPE')} {set.targetRpe}</span>}
              {target && <span className="text-cyan-700 dark:text-cyan-300 font-semibold" data-target-tempo>{target.eccentric}-{target.pause}-{target.concentric}{t('초')}</span>}
              <button
                type="button"
                onClick={() => setEditingNumbers(prev => !prev)}
                className="text-accent font-bold underline"
              >
                {t(editingNumbers ? '접기' : '수정')}
              </button>
            </p>
          </div>
          <button
            type="button"
            className="grid size-11 shrink-0 place-items-center rounded-xl text-ink-secondary"
            onClick={onClose}
            aria-label={t('닫기')}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain px-4 py-3">
          {editingNumbers && (
            <div className="grid grid-cols-2 gap-3">
              <label className={heading}>
                {t('무게')} ({unit})
                <input
                  aria-label={t('실제') + ' ' + t('무게')}
                  className={field}
                  type="number"
                  step="0.5"
                  value={set.weight}
                  onChange={e => onUpdate({ ...set, weight: Number(e.target.value) })}
                />
              </label>
              <label className={heading}>
                {t('횟수')}
                <input
                  aria-label={t('실제') + ' ' + t('횟수')}
                  className={field}
                  type="number"
                  min="0"
                  step="1"
                  value={set.reps}
                  onChange={e => onUpdate({ ...set, reps: Math.max(0, Math.floor(Number(e.target.value))) })}
                />
              </label>
            </div>
          )}

          {set.provenance === 'legacy-unknown' && (
            <p className="text-xs text-gray-500">
              {t('이전 기록의 입력 출처를 확인할 수 없습니다.')} RPE {set.rpe ?? set.legacyRpe ?? t('미기록')}
            </p>
          )}

          {/* Adaptive RPE section: 3-button Option B when 6 < target < 10, else Option A (zero duplicate RPE labels) */}
          <section className="space-y-2" aria-label={t('실제 RPE')}>
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-bold">
                {t(canUseTargetButtons ? '목표 대비 어땠나요?' : '체감 강도 (RPE)')}
              </h4>
              <span className={`text-xs font-extrabold ${actualRpe === null ? 'text-ink-secondary' : 'text-accent'}`}>
                {actualRpe === null ? t('미기록') : `RPE ${actualRpe}`}
              </span>
            </div>

            {canUseTargetButtons ? (
              <div className="grid grid-cols-3 gap-2" data-feedback-mode="target">
                {[
                  { label: '여유 있음', value: easyRpe, sub: `RPE ${easyRpe}` },
                  { label: '딱 알맞음', value: exactRpe, sub: `RPE ${exactRpe}` },
                  { label: '힘들었음', value: hardRpe, sub: `RPE ${hardRpe}` },
                ].map(option => {
                  const active = actualRpe === option.value;
                  return (
                    <button
                      key={option.label}
                      type="button"
                      aria-pressed={active}
                      onClick={() => updateRpe(option.value)}
                      className={`tds-pressable min-h-[58px] rounded-xl border px-2 py-2 text-center transition ${
                        active
                          ? 'bg-accent text-white border-accent'
                          : option.label === '딱 알맞음'
                          ? 'bg-accent/10 border-accent/40 text-ink-primary'
                          : 'bg-surface-base border-line-subtle text-ink-primary'
                      }`}
                    >
                      <span className="block text-xs font-extrabold">{t(option.label)}</span>
                      <span className={`block text-[11px] mt-0.5 ${active ? 'text-white/90' : 'text-ink-secondary'}`}>
                        {option.sub}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="grid grid-cols-5 gap-1.5" data-feedback-mode="free">
                {[6, 7, 8, 9, 10].map(val => {
                  const exact = actualRpe === val;
                  const near = actualRpe !== null && Math.floor(actualRpe) === val;
                  const isTarget = hasTarget && Math.round(derivedTargetRpe!) === val;
                  return (
                    <button
                      key={val}
                      type="button"
                      aria-pressed={exact}
                      onClick={() => updateRpe(val)}
                      className={`tds-pressable tds-num min-h-[46px] rounded-xl border text-sm font-extrabold transition ${
                        exact
                          ? 'bg-accent text-white border-accent'
                          : near
                          ? 'bg-accent/15 border-accent/50 text-ink-primary'
                          : isTarget
                          ? 'bg-accent/10 border-accent/40 text-ink-primary'
                          : 'bg-surface-base border-line-subtle text-ink-primary'
                      }`}
                    >
                      {val}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Fixed-height helper row to prevent any layout jump when selecting/clearing RPE */}
            <div className="flex min-h-[36px] items-center justify-between gap-2 pt-0.5">
              <span className="text-xs text-ink-secondary truncate">
                {actualRpe !== null ? t(RPE_DESC[actualRpe] || '') : t('버튼을 눌러 선택하세요')}
              </span>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  disabled={actualRpe === null || actualRpe <= 6}
                  onClick={() => stepRpe(-0.5)}
                  className="min-h-[34px] px-2.5 rounded-lg border border-line-subtle bg-surface-muted text-xs font-bold disabled:opacity-35"
                >
                  -0.5
                </button>
                <button
                  type="button"
                  disabled={actualRpe === null || actualRpe >= 10}
                  onClick={() => stepRpe(0.5)}
                  className="min-h-[34px] px-2.5 rounded-lg border border-line-subtle bg-surface-muted text-xs font-bold disabled:opacity-35"
                >
                  +0.5
                </button>
                <button
                  type="button"
                  disabled={actualRpe === null}
                  onClick={() => updateRpe(null)}
                  className="min-h-[34px] px-2 rounded-lg text-xs text-ink-secondary disabled:opacity-35"
                >
                  {t('지우기')}
                </button>
              </div>
            </div>
          </section>

          {/* Stimulus */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className={heading}>{t('자극 만족도')}</span>
              <span className="text-ink-secondary">{t('약함 → 최고')}</span>
            </div>
            <div className="grid grid-cols-5 gap-1.5" role="group" aria-label={t('자극 만족도')}>
              {[1, 2, 3, 4, 5].map(v => {
                const active = set.stimulusFeedback === v;
                return (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onUpdate({ ...set, stimulusFeedback: active ? undefined : v })}
                    className={`tds-pressable tds-num min-h-[42px] rounded-[12px] text-sm font-bold border transition ${
                      active
                        ? 'bg-accent text-white border-accent'
                        : 'bg-surface-base text-ink-secondary border-line-subtle'
                    }`}
                  >
                    {v}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Collapsible extra fields */}
          <details className="group rounded-xl bg-surface-muted px-3 open:pb-3" open={type === 'DROP_SET'}>
            <summary className="flex min-h-[44px] cursor-pointer items-center justify-between gap-2 text-xs font-bold text-ink-primary">
              <span>{t('추가 기록 (세트 유형 · 템포 · 실패 · 메모)')}</span>
              <ChevronDown size={16} aria-hidden="true" className="text-ink-secondary group-open:rotate-180" />
            </summary>

            <div className="space-y-3 pt-1">
              <div className="space-y-1.5">
                <span className={heading}>{t('세트 유형')}</span>
                <div className="grid grid-cols-4 gap-1.5" role="group" aria-label={t('세트 유형')}>
                  {Object.entries(SET_TYPE_LABELS).map(([code, label]) => {
                    const active = type === code;
                    return (
                      <button
                        key={code}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          const selected = SET_TYPES.find(key => key === code);
                          if (selected && selected in SET_TYPE_LABELS) onUpdate({ ...set, setType: selected });
                        }}
                        className={`tds-pressable px-2 py-1.5 rounded-[10px] text-[11px] font-bold border transition truncate ${
                          active
                            ? 'bg-accent text-white border-accent'
                            : 'bg-surface-base text-ink-secondary border-line-subtle'
                        }`}
                      >
                        {t(label)}
                      </button>
                    );
                  })}
                </div>
              </div>

              {type === 'DROP_SET' && (
                <div className="space-y-2">
                  {(set.dropSegments || []).map((segment, index) => (
                    <div className="flex gap-2" key={index}>
                      <label className="text-xs flex-1">
                        {t('무게')} {index + 1}
                        <input
                          className={field}
                          type="number"
                          step="0.5"
                          value={segment.weight}
                          onChange={e => onUpdate({ ...set, dropSegments: set.dropSegments?.map((part, i) => i === index ? { ...part, weight: Number(e.target.value) } : part) })}
                        />
                      </label>
                      <label className="text-xs flex-1">
                        {t('횟수')} {index + 1}
                        <input
                          className={field}
                          type="number"
                          min="0"
                          step="1"
                          value={segment.reps}
                          onChange={e => onUpdate({ ...set, dropSegments: set.dropSegments?.map((part, i) => i === index ? { ...part, reps: Math.max(0, Math.floor(Number(e.target.value))) } : part) })}
                        />
                      </label>
                      <button type="button" aria-label={t('세트 삭제')} className="px-2" onClick={() => onUpdate({ ...set, dropSegments: set.dropSegments?.filter((_, i) => i !== index) })}>×</button>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="min-h-[40px] text-accent text-xs font-bold"
                    onClick={() => onUpdate({ ...set, dropSegments: [...(set.dropSegments || []), { weight: set.weight, reps: set.reps }] })}
                  >
                    {t('드롭세트')} +
                  </button>
                </div>
              )}

              <details className="group/tempo rounded-xl bg-surface-base px-3 open:pb-3" data-feedback-tempo>
                <summary className="flex min-h-[40px] cursor-pointer items-center justify-between gap-2 text-xs font-semibold">
                  <span>{t('수행 템포 확인')}</span>
                  <span className="flex shrink-0 items-center gap-1.5 text-ink-secondary">
                    <span data-feedback-tempo-summary className="tds-num">
                      {performedTempo ? `${performedTempo.eccentric}–${performedTempo.pause}–${performedTempo.concentric}${t('초')}` : t('미기록')}
                    </span>
                    <ChevronDown size={14} aria-hidden="true" className="group-open/tempo:rotate-180" />
                  </span>
                </summary>
                <TempoControl
                  value={performedTempo}
                  target={target}
                  onChange={tempo => onUpdate({ ...set, tempo, tempoSource: 'recorded' })}
                  onReset={() => onUpdate({ ...set, plannedTempo: target, tempo: set.completed && set.plannedTempo ? { ...set.plannedTempo } : undefined, tempoSource: set.completed && set.plannedTempo ? 'prescribed' : undefined })}
                />
              </details>

              <div className="space-y-1.5" role="group" aria-label={t('실패 유형')}>
                <div className="flex items-center justify-between gap-2">
                  <span className={heading}>{t('실패 유형')}</span>
                  <button
                    type="button"
                    className="min-h-[36px] rounded-lg px-2 text-xs text-ink-secondary aria-pressed:font-bold"
                    aria-pressed={!set.failureType || set.failureType === 'UNKNOWN'}
                    onClick={() => onUpdate({ ...set, failureType: 'UNKNOWN' })}
                  >
                    {t('미기록')}
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {failureTypes.map(failureType => (
                    <button
                      key={failureType}
                      type="button"
                      aria-pressed={set.failureType === failureType}
                      onClick={() => onUpdate({ ...set, failureType })}
                      className="tds-pressable min-h-[40px] rounded-xl border border-line-subtle bg-surface-base px-2 py-1 text-xs font-semibold text-ink-secondary aria-pressed:border-accent/40 aria-pressed:bg-accent/10 aria-pressed:text-accent-strong dark:aria-pressed:text-accent-light"
                    >
                      {t(failures[failureType])}
                    </button>
                  ))}
                </div>
              </div>

              <label className={heading}>
                {t('세트 메모')}
                <textarea
                  aria-label={t('세트 메모')}
                  placeholder={t('통증, 불편감, 도움받은 반복 등을 자유롭게 적으세요.')}
                  className={`${field} bg-surface-base resize-none font-normal text-xs`}
                  maxLength={2000}
                  rows={2}
                  value={set.comment || ''}
                  onChange={e => onUpdate({ ...set, comment: e.target.value, commentSource: 'recorded' })}
                />
              </label>

              {(set.painFeedback || set.assistedReps !== undefined) && (
                <div className="text-xs text-gray-500 dark:text-gray-400" data-legacy-feedback>
                  {set.painFeedback && <p>{t('통증 부위')} · {set.painFeedback.location || t('미기록')} · {t('통증 강도')} {set.painFeedback.intensity}/10</p>}
                  {set.assistedReps !== undefined && <p>{t('보조 반복수')} {set.assistedReps}</p>}
                </div>
              )}
            </div>
          </details>
        </div>

        {/* Footer */}
        <div className={`shrink-0 gap-2 border-t border-line-subtle p-3 ${set.completed ? '' : 'grid grid-cols-[2fr_3fr]'}`}>
          {!set.completed && (
            <button
              type="button"
              className="min-h-[44px] rounded-xl bg-surface-muted px-2 py-1 text-sm font-semibold text-ink-secondary"
              onClick={() => submit({ ...set, rpe: null })}
            >
              {t('건너뛰고 완료')}
            </button>
          )}
          <button
            type="button"
            className="w-full min-h-[48px] rounded-xl bg-accent-strong px-2 py-1 text-sm font-bold text-white"
            onClick={() => submit(set)}
          >
            {t(set.completed ? '저장' : '저장하고 완료')}
          </button>
        </div>
      </div>
    </div>
  );
}
