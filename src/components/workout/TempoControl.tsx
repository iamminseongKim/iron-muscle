import type { Tempo } from '../../types/workout';
import { t } from '../../i18n';

const phases = [['eccentric', '이완'], ['pause', '정지'], ['concentric', '수축']] as const;
const emptyTempo: Tempo = { eccentric: 0, pause: 0, concentric: 0 };
const presets: Tempo[] = [
  { eccentric: 2, pause: 0, concentric: 1 },
  { eccentric: 3, pause: 1, concentric: 1 },
  { eccentric: 4, pause: 2, concentric: 1 },
];

export function TempoControl({ value, target, onChange, onReset }: {
  value?: Tempo; target?: Tempo; onChange: (tempo: Tempo) => void; onReset: () => void;
}) {
  const draft = value ?? emptyTempo;
  const button = 'min-h-[44px] min-w-[44px] rounded-lg border border-line-subtle bg-surface-base disabled:opacity-30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent';
  return <div className="space-y-2" data-tempo-control>
    <div className="flex flex-wrap gap-2" role="group" aria-label={t('템포 프리셋')}>
      {presets.map(preset => {
        const selected = phases.every(([phase]) => preset[phase] === draft[phase]);
        const label = `${preset.eccentric}-${preset.pause}-${preset.concentric}`;
        return <button key={label} type="button" aria-pressed={selected} className={`${button} px-3 text-sm font-bold tabular-nums ${selected ? 'text-cyan-800 dark:text-cyan-200 bg-cyan-50 dark:bg-cyan-950/40 border-cyan-300 dark:border-cyan-700' : 'text-gray-600 dark:text-gray-300'}`} onClick={() => onChange({ ...preset })}>{label}</button>;
      })}
      {(target || value) && <button type="button" className={`${button} px-3 text-xs text-ink-secondary`} onClick={onReset}>
        {t(target ? '목표 템포로 복원' : '템포 지우기')}
      </button>}
    </div>
    <div className="divide-y divide-line-subtle rounded-xl bg-surface-base px-2">
      {phases.map(([phase, label]) => <div key={phase} className="min-w-0 flex items-center justify-between gap-2">
        <p className="min-w-0 flex-1 text-sm text-ink-secondary">{t(label)}</p>
        <output data-tempo-phase={phase} aria-live="polite" className="min-w-[44px] text-center text-sm font-bold tabular-nums text-ink-primary">{draft[phase]}<span className="ml-0.5 text-xs font-normal">{t('초')}</span></output>
        <div className="flex shrink-0 justify-center gap-1">
          <button type="button" aria-label={`${t(label)} ${t('0.5초 줄이기')}`} className={`${button} border-transparent text-base`} disabled={draft[phase] <= 0} onClick={() => onChange({ ...draft, [phase]: Math.max(0, Number((draft[phase] - 0.5).toFixed(10))) })}>−</button>
          <button type="button" aria-label={`${t(label)} ${t('0.5초 늘리기')}`} className={`${button} border-transparent text-base`} disabled={draft[phase] >= 30} onClick={() => onChange({ ...draft, [phase]: Math.min(30, Number((draft[phase] + 0.5).toFixed(10))) })}>+</button>
        </div>
      </div>)}
    </div>
  </div>;
}
