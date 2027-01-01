import React, { Suspense, useMemo, useState } from 'react';
import { Activity } from 'lucide-react';
import { displayMuscle, getLanguage, t } from '../../i18n';
import type { Exercise, MuscleTarget, WorkoutSession } from '../../types/workout';
import {
  ALL_MUSCLE_TARGETS,
  calculateMuscleRecoveryStats,
  getRecoveryHeatColor,
  getVolumeHeatColor,
  type VolumeTier,
} from '../../utils/muscleRecovery';

const HumanMuscle3DViewer = React.lazy(() =>
  import('../3d/HumanMuscle3DViewer').then(mod => ({ default: mod.HumanMuscle3DViewer })),
);

type HeatmapMode = 'recovery' | 'volume';

const VOLUME_TIER_LABEL: Record<VolumeTier, string> = {
  low: '최소 미만',
  high_efficiency: '고효율',
  optimal: '표준 권장',
  high_volume: '고볼륨',
  overreach: '과볼륨 주의',
};

export function MuscleRecoveryHeatmap({
  history,
  catalog,
}: {
  history: WorkoutSession[];
  catalog: Exercise[];
}) {
  const [mode, setMode] = useState<HeatmapMode>('recovery');
  const [selectedMuscle, setSelectedMuscle] = useState<MuscleTarget | null>(null);
  const [viewerOpen, setViewerOpen] = useState(false);

  const stats = useMemo(() => calculateMuscleRecoveryStats(history, catalog), [history, catalog]);

  const muscleColors = useMemo(() => {
    const map: Partial<Record<MuscleTarget, string>> = {};
    for (const muscle of ALL_MUSCLE_TARGETS) {
      const stat = stats[muscle];
      map[muscle] = mode === 'recovery'
        ? getRecoveryHeatColor(stat.recoveryPercent)
        : getVolumeHeatColor(stat.volumeTier);
    }
    return map;
  }, [stats, mode]);

  const selectedStat = selectedMuscle ? stats[selectedMuscle] : null;
  const isDark = typeof document !== 'undefined' && document.documentElement.classList.contains('dark');

  return (
    <section data-muscle-recovery-heatmap className="soft-surface p-4 bg-white dark:bg-[#1E1B24] space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="p-1.5 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
            <Activity size={16} />
          </div>
          <div className="min-w-0">
            <h3 className="font-extrabold text-sm text-[#1D1D1F] dark:text-white truncate">{t('근육 회복도 · 주간 볼륨')}</h3>
            <p className="text-[11px] text-gray-400 truncate">{t('최근 7일 유효 세트(주동근 1.0, 보조근 0.5) 기준')}</p>
          </div>
        </div>
        <div className="flex rounded-xl bg-black/5 dark:bg-white/5 p-0.5 shrink-0">
          <button
            type="button"
            aria-pressed={mode === 'recovery'}
            onClick={() => setMode('recovery')}
            className={`px-2.5 py-1 text-[11px] font-bold rounded-lg transition ${mode === 'recovery' ? 'bg-white dark:bg-[#333338] text-ink-primary shadow-sm' : 'text-gray-500'}`}
          >
            {t('회복도')}
          </button>
          <button
            type="button"
            aria-pressed={mode === 'volume'}
            onClick={() => setMode('volume')}
            className={`px-2.5 py-1 text-[11px] font-bold rounded-lg transition ${mode === 'volume' ? 'bg-white dark:bg-[#333338] text-ink-primary shadow-sm' : 'text-gray-500'}`}
          >
            {t('주간 볼륨')}
          </button>
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-gray-500 dark:text-gray-300">
        {mode === 'recovery' ? (
          <>
            <span><span className="text-[#22c55e]">●</span> {t('훈련 가능 (85%+)')}</span>
            <span><span className="text-[#eab308]">●</span> {t('회복 중 (60~84%)')}</span>
            <span><span className="text-[#f97316]">●</span> {t('피로 (30~59%)')}</span>
            <span><span className="text-[#ef4444]">●</span> {t('휴식 권장 (<30%)')}</span>
          </>
        ) : (
          <>
            <span><span className="text-[#94a3b8]">●</span> {t('최소 미만 (<4)')}</span>
            <span><span className="text-[#86efac]">●</span> {t('고효율 (4~10)')}</span>
            <span><span className="text-[#16a34a]">●</span> {t('표준 권장 (11~18)')}</span>
            <span><span className="text-[#f97316]">●</span> {t('고볼륨 (19~29)')}</span>
            <span><span className="text-[#ef4444]">●</span> {t('과볼륨 주의 (30+)')}</span>
          </>
        )}
      </div>

      {/* Compact muscle chips for fast glancing & keyboard access */}
      <div className="flex flex-wrap gap-1.5">
        {ALL_MUSCLE_TARGETS.map(muscle => {
          const stat = stats[muscle];
          const color = muscleColors[muscle] || '#94a3b8';
          const active = selectedMuscle === muscle;
          return (
            <button
              key={muscle}
              type="button"
              aria-pressed={active}
              onClick={() => setSelectedMuscle(prev => prev === muscle ? null : muscle)}
              className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition flex items-center gap-1.5 ${
                active
                  ? 'border-accent bg-accent/10 text-ink-primary'
                  : 'border-black/5 dark:border-white/10 bg-[#F9F9FB] dark:bg-[#252528] text-gray-700 dark:text-gray-200'
              }`}
            >
              <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: color }} aria-hidden="true" />
              <span>{displayMuscle(muscle)}</span>
              <span className="text-[10px] opacity-75">
                {mode === 'recovery' ? `${stat.recoveryPercent}%` : `${stat.weeklySets}`}
              </span>
            </button>
          );
        })}
      </div>

      {selectedStat && (
        <div className="rounded-2xl bg-[#F9F9FB] dark:bg-[#252528] p-3 text-xs space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="font-extrabold text-ink-primary">{displayMuscle(selectedStat.muscle)}</span>
            <span className="font-bold text-accent">{t(VOLUME_TIER_LABEL[selectedStat.volumeTier])}</span>
          </div>
          <div className="grid grid-cols-2 gap-2 text-[11px] text-gray-600 dark:text-gray-300 pt-1">
            <div>{t('회복도 추정')}: <strong>{selectedStat.recoveryPercent}%</strong> ({selectedStat.recoveryWindowHours}h)</div>
            <div>{t('주간 유효 세트')}: <strong>{selectedStat.weeklySets}</strong> ({selectedStat.directSets}+{selectedStat.indirectSets}×0.5)</div>
            <div>{t('마지막 운동')}: <strong>{selectedStat.lastTrainedAt ? new Date(selectedStat.lastTrainedAt).toLocaleDateString(getLanguage()) : t('기록 없음')}</strong></div>
            <div>{t('직전 평균 RPE')}: <strong>{selectedStat.lastSessionRpe ?? '—'}</strong></div>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => setViewerOpen(prev => !prev)}
        className="w-full min-h-[38px] rounded-xl bg-black/5 dark:bg-white/5 text-xs font-bold text-ink-primary hover:bg-black/10 dark:hover:bg-white/10 transition"
      >
        {t(viewerOpen ? '3D 히트맵 닫기' : '3D 히트맵 열기')}
      </button>

      {viewerOpen && (
        <Suspense fallback={<div className="h-[340px] rounded-2xl bg-[#F3F5F8] dark:bg-[#151519] flex items-center justify-center text-xs text-gray-400">{t('3D 해부학 모델을 불러오는 중…')}</div>}>
          <HumanMuscle3DViewer
            muscleColors={muscleColors}
            hideDefaultLegend
            activeMuscleFilter={selectedMuscle}
            onSelectMuscle={muscle => setSelectedMuscle(prev => prev === muscle ? null : muscle)}
            height="340px"
            isDark={isDark}
          />
        </Suspense>
      )}

      <p className="text-[10px] text-gray-400 leading-relaxed">
        {t('회복도는 경과 시간·볼륨·RPE를 반영한 추정치이며 수면·영양·스트레스는 별도로 고려해 주세요.')}
      </p>
    </section>
  );
}
