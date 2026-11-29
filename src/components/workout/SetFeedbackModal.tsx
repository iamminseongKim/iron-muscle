import { ChevronDown, X } from 'lucide-react';
import { RpeSlider } from './RpeSlider';
import { TempoControl } from './TempoControl';
import { WorkoutSet, SetType, FailureType, SET_TYPES } from '../../types/workout';
import { t } from '../../i18n';

export const SET_TYPE_LABELS: Record<SetType, string> = {
  WARMUP: '워밍업', ACTIVATION: '활성화', WORKING: '본세트', TOP_SET: '탑세트',
  BACK_OFF: '백오프', DROP_SET: '드롭세트', UNSPECIFIED: '미지정',
};
const failureTypes: FailureType[] = ['TECHNICAL', 'MUSCULAR', 'OTHER', 'NONE'];
const failures: Record<FailureType, string> = {
  NONE: '실패 없음', TECHNICAL: '자세 유지 한계', MUSCULAR: '근육 수행 한계', OTHER: '기타', UNKNOWN: '미기록',
};

export function SetFeedbackModal({ set, unit, onUpdate, onConfirm, onClose }: {
  set: WorkoutSet; unit: string; onUpdate: (set: WorkoutSet) => void;
  onConfirm: (set: WorkoutSet) => void; onClose: () => void;
}) {
  const field = 'mt-1 w-full min-h-[44px] rounded-xl px-3 py-2 bg-surface-muted text-ink-primary placeholder:text-ink-tertiary';
  const heading = 'block text-sm font-semibold text-ink-primary';
  const type = set.setType || 'UNSPECIFIED';
  const actualRpe = (set.provenance === 'recorded' || set.rpeSource === 'recorded') ? set.rpe ?? null : null;
  const performedTempo = set.tempoSource === 'recorded' ? set.tempo : set.plannedTempo ?? set.tempo;
  const updateRpe = (rpe: number | null) => onUpdate({ ...set, legacyRpe: set.provenance !== 'recorded' ? set.legacyRpe ?? set.rpe : set.legacyRpe, rpe, rpeSource: 'recorded' });
  const submit = (draft: WorkoutSet) => onConfirm(draft.setType === 'DROP_SET' && draft.dropSegments?.length ? { ...draft, weight: draft.dropSegments[0].weight, reps: draft.dropSegments[0].reps } : draft);
  return <div className="keyboard-aware-modal fixed inset-0 z-[70] bg-black/60 flex items-end sm:items-center justify-center p-3" role="dialog" aria-modal="true" aria-label={t('세트 피드백')}>
    <div className="set-feedback-sheet flex w-full max-w-md flex-col rounded-2xl bg-surface-base text-ink-primary">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line-subtle pl-4 pr-2">
        <h3 className="text-base font-bold">#{set.setNumber} {t('세트 피드백')}</h3>
        <button type="button" className="grid size-11 shrink-0 place-items-center rounded-xl text-ink-secondary" onClick={onClose} aria-label={t('닫기')}><X size={18} aria-hidden="true" /></button>
      </div>
      <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain px-4 py-3">
        <div className="grid grid-cols-2 gap-3">
          <label className={heading}>{t('무게')} ({unit})<input aria-label={t('실제') + ' ' + t('무게')} className={field} type="number" step="0.5" value={set.weight} onChange={e => onUpdate({ ...set, weight: Number(e.target.value) })} /></label>
          <label className={heading}>{t('횟수')}<input aria-label={t('실제') + ' ' + t('횟수')} className={field} type="number" min="0" step="1" value={set.reps} onChange={e => onUpdate({ ...set, reps: Math.max(0, Math.floor(Number(e.target.value))) })} /></label>
        </div>
        <div className="space-y-1.5">
          <span className={heading}>{t('세트 유형')}</span>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('세트 유형')}>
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
                  className={`tds-pressable px-2.5 py-1.5 rounded-[10px] text-xs font-bold border transition ${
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
        {type === 'DROP_SET' && <div className="space-y-2">
          {(set.dropSegments || []).map((segment, index) => <div className="flex gap-2" key={index}>
            <label className="text-xs flex-1">{t('무게')} {index + 1}<input className={field} type="number" step="0.5" value={segment.weight} onChange={e => onUpdate({ ...set, dropSegments: set.dropSegments?.map((part, i) => i === index ? { ...part, weight: Number(e.target.value) } : part) })} /></label>
            <label className="text-xs flex-1">{t('횟수')} {index + 1}<input className={field} type="number" min="0" step="1" value={segment.reps} onChange={e => onUpdate({ ...set, dropSegments: set.dropSegments?.map((part, i) => i === index ? { ...part, reps: Math.max(0, Math.floor(Number(e.target.value))) } : part) })} /></label>
            <button type="button" aria-label={t('세트 삭제')} className="px-2" onClick={() => onUpdate({ ...set, dropSegments: set.dropSegments?.filter((_, i) => i !== index) })}>×</button>
          </div>)}
          <button type="button" className="min-h-[44px] text-accent text-sm" onClick={() => onUpdate({ ...set, dropSegments: [...(set.dropSegments || []), { weight: set.weight, reps: set.reps }] })}>{t('드롭세트')} +</button>
        </div>}
        {set.provenance === 'legacy-unknown' && <p className="text-xs text-gray-500">{t('이전 기록의 입력 출처를 확인할 수 없습니다.')} RPE {set.rpe ?? set.legacyRpe ?? t('미기록')}</p>}
        {(set.targetRpe !== undefined || set.plannedTempo) && <div className="flex flex-wrap gap-2" data-feedback-targets>
          {set.targetRpe !== undefined && <p className="rounded-lg px-2 py-1 bg-amber-50 dark:bg-amber-950/40 text-xs font-bold text-amber-800 dark:text-amber-200" data-target-rpe>{t('목표 RPE')} {set.targetRpe}</p>}
          {set.plannedTempo && <p className="rounded-lg px-2 py-1 bg-cyan-50 dark:bg-cyan-950/40 text-xs font-bold text-cyan-800 dark:text-cyan-200" data-target-tempo>{t('목표 템포')} {set.plannedTempo.eccentric}-{set.plannedTempo.pause}-{set.plannedTempo.concentric}{t('초')}</p>}
        </div>}
        <details className="group rounded-xl bg-surface-muted px-3 open:pb-3" data-feedback-tempo>
          <summary className="flex min-h-[44px] cursor-pointer items-center justify-between gap-2 text-sm font-semibold">
            <span>{t('수행 템포 확인')}</span>
            <span className="flex shrink-0 items-center gap-2 text-ink-secondary">
              <span data-feedback-tempo-summary className="tds-num">{performedTempo ? `${performedTempo.eccentric}–${performedTempo.pause}–${performedTempo.concentric}${t('초')}` : t('미기록')}</span>
              <ChevronDown size={16} aria-hidden="true" className="group-open:rotate-180" />
            </span>
          </summary>
          <TempoControl value={performedTempo} target={set.plannedTempo} onChange={tempo => onUpdate({ ...set, tempo, tempoSource: 'recorded' })} onReset={() => onUpdate({ ...set, tempo: set.completed && set.plannedTempo ? { ...set.plannedTempo } : undefined, tempoSource: set.completed && set.plannedTempo ? 'prescribed' : undefined })} />
        </details>
        <section className="space-y-2" aria-label={t('실제 RPE')}><h4 className="text-sm font-bold">{t(set.targetRpe === undefined ? '체감 강도 (RPE)' : '실제 RPE')}</h4>
          <RpeSlider value={actualRpe} onCommit={updateRpe} />
        </section>
        <div className="space-y-3">
          <div className="space-y-1.5" role="group" aria-label={t('실패 유형')}>
            <div className="flex items-center justify-between gap-2">
              <span className={heading}>{t('실패 유형')}</span>
              <button type="button" className="min-h-[44px] rounded-lg px-2 text-xs text-ink-secondary aria-pressed:font-bold"
                aria-pressed={!set.failureType || set.failureType === 'UNKNOWN'} onClick={() => onUpdate({ ...set, failureType: 'UNKNOWN' })}>
                {t('미기록')}
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {failureTypes.map(failureType => (
                <button key={failureType} type="button" aria-pressed={set.failureType === failureType}
                  onClick={() => onUpdate({ ...set, failureType })}
                  className="tds-pressable min-h-[44px] rounded-xl border border-line-subtle px-2 py-1 text-sm font-semibold text-ink-secondary aria-pressed:border-accent/40 aria-pressed:bg-accent/10 aria-pressed:text-accent-strong dark:aria-pressed:text-accent-light">
                  {t(failures[failureType])}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-1.5">
            <span className={heading}>{t('자극 만족도')}</span>
            <div className="grid grid-cols-5 gap-1.5" role="group" aria-label={t('자극 만족도')}>
              {[1, 2, 3, 4, 5].map(v => {
                const active = set.stimulusFeedback === v;
                return (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onUpdate({ ...set, stimulusFeedback: active ? undefined : v })}
                    className={`tds-pressable tds-num min-h-[44px] rounded-[12px] text-sm font-bold border transition ${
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
          <label className={heading}>{t('세트 메모')}<textarea aria-label={t('세트 메모')} placeholder={t('통증, 불편감, 도움받은 반복 등을 자유롭게 적으세요.')} className={`${field} resize-none font-normal`} maxLength={2000} rows={2} value={set.comment || ''} onChange={e => onUpdate({ ...set, comment: e.target.value, commentSource: 'recorded' })} /></label>
          {(set.painFeedback || set.assistedReps !== undefined) && <div className="text-xs text-gray-500 dark:text-gray-400" data-legacy-feedback>
            {set.painFeedback && <p>{t('통증 부위')} · {set.painFeedback.location || t('미기록')} · {t('통증 강도')} {set.painFeedback.intensity}/10</p>}
            {set.assistedReps !== undefined && <p>{t('보조 반복수')} {set.assistedReps}</p>}
          </div>}
        </div>
      </div>
      <div className={`shrink-0 gap-2 border-t border-line-subtle p-3 ${set.completed ? '' : 'grid grid-cols-[2fr_3fr]'}`}>
        {!set.completed && <button type="button" className="min-h-[44px] rounded-xl bg-surface-muted px-2 py-1 text-sm font-semibold text-ink-secondary" onClick={() => submit({ ...set, rpe: null })}>{t('건너뛰고 완료')}</button>}
        <button type="button" className="w-full min-h-[48px] rounded-xl bg-accent-strong px-2 py-1 text-sm font-bold text-white" onClick={() => submit(set)}>{t(set.completed ? '저장' : '저장하고 완료')}</button>
      </div>
    </div>
  </div>;
}
