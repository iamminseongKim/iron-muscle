import type { SetProgress } from '../../utils/adaptiveTraining';
import { getExerciseEquipment } from '../../utils/equipment';
import { displayExercise, displayMuscle, displayExerciseInstructions, getLanguage as exerciseLanguage } from '../../i18n';
import { t } from '../../i18n';
import { lazy, Suspense } from 'react';
import React, { useState, useEffect, useMemo } from 'react';
import { 
  ChevronDown, ChevronRight, ArrowLeftRight, Trash2, Plus, Dumbbell, Shield, HelpCircle,
  Settings2, Trophy, Eye, Sparkles, Link2, Unlink, Zap, Flame, Check, Tag, Ruler, Lightbulb, Camera, ListOrdered, Play
} from 'lucide-react';
import { WorkoutExercise, WorkoutSet, Exercise, POPULAR_MACHINE_BRANDS, EquipmentType, WeightUnit } from '../../types/workout';
import { EXERCISES_DATABASE } from '../../data/exercises';
import { SetRow } from './SetRow';
import { ExerciseFeedbackPanel } from './ExerciseFeedbackPanel';
import { QuickSetEditor } from './QuickSetEditor';
import { BottomSheet } from '../common/BottomSheet';
import { ListRow } from '../common/ListRow';
import { getExerciseRecords, convertWeight, isAssistedExercise } from '../../utils/calculations';
const HumanMuscle3DViewer = lazy(() => import('../3d/HumanMuscle3DViewer').then(module => ({default: module.HumanMuscle3DViewer})));
import { resolveRecordedExercise } from '../../utils/exerciseResolver';
import { applyGymMachineConfig } from '../../utils/gymWorkout';
import { loadGymProfile, saveGymProfile, getExerciseConfigs, withGymConfigs, sharedEquipmentKey, GYM_EQUIPMENT_CHANGE_EVENT } from '../../utils/gymStorage';

interface ExerciseCardProps {
  exerciseItem: WorkoutExercise;
  restAfterSets?: ReadonlyMap<string, number>;
  weightUnit?: WeightUnit;
  onToggleWeightUnit?: () => void;
  onUpdate: (updated: WorkoutExercise) => void;
  onDelete: () => void;
  onStartSet?: (setId: string) => void;
  onCancelSetStart?: (setId: string) => void;
  getSetProgress?: (setId: string) => SetProgress;
  onTriggerRestTimer: (exerciseName: string, setId: string, setNumber: number, isLastSetOfExercise: boolean) => void;
  onOpenRpeGuide: () => void;
  onOpenGroupModal?: () => void;
  onUnlinkGroup?: () => void;
  onOpenRoundRunner?: () => void;
  isDark?: boolean;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  onReplace?: () => void;
}

export const ExerciseCard: React.FC<ExerciseCardProps> = ({
  exerciseItem,
  restAfterSets,
  weightUnit: fallbackUnit = 'kg',
  onToggleWeightUnit: externalToggle,
  onUpdate,
  onDelete,
  onStartSet,
  onCancelSetStart,
  getSetProgress,
  onTriggerRestTimer,
  onOpenRpeGuide,
  onOpenGroupModal,
  onUnlinkGroup,
  onOpenRoundRunner,
  isDark = false,
  collapsed = false,
  onToggleCollapsed,
  onReplace,
}) => {
  // 이 종목 고유의 단위 (없으면 기본값 'kg')
  const currentUnit: WeightUnit = exerciseItem.weightUnit || fallbackUnit;

  // 해당 종목만의 단위 토글 및 기존 세트 중량 스마트 자동 환산
  const handleToggleExerciseUnit = () => {
    const nextUnit: WeightUnit = currentUnit === 'kg' ? 'lbs' : 'kg';
    const updatedSets = exerciseItem.sets.map((s) => ({
      ...s,
      weight: convertWeight(s.weight, currentUnit, nextUnit),
      plannedWeight: s.plannedWeight === undefined ? undefined : convertWeight(s.plannedWeight, s.plannedWeightUnit || currentUnit, nextUnit),
      plannedWeightUnit: s.plannedWeight === undefined ? s.plannedWeightUnit : nextUnit,
      dropSegments: s.dropSegments?.map(segment => ({ ...segment, weight: convertWeight(segment.weight, currentUnit, nextUnit) })),
      previousWeight: s.previousWeight !== undefined ? convertWeight(s.previousWeight, currentUnit, nextUnit) : undefined,
    }));
    onUpdate({
      ...exerciseItem,
      weightUnit: nextUnit,
      weightIncrement: exerciseItem.weightIncrement === undefined ? undefined : convertWeight(exerciseItem.weightIncrement, currentUnit, nextUnit),
      sets: updatedSets,
    });
  };
  const [show3DViewer, setShow3DViewer] = useState(false);
  const [viewerMode, setViewerMode] = useState<'3d' | 'photos'>('3d');
  const [isCustomBrand, setIsCustomBrand] = useState(false);
  const [isBrandSheetOpen, setIsBrandSheetOpen] = useState(false);
  const [customBrandDraft, setCustomBrandDraft] = useState(exerciseItem.machineBrand || '');
  const [showMachineSetting, setShowMachineSetting] = useState(false);
  const [showQuickSets, setShowQuickSets] = useState(false);

  const [gymProfile, setGymProfile] = useState(() => loadGymProfile());
  useEffect(() => {
    const refresh = () => setGymProfile(loadGymProfile());
    window.addEventListener(GYM_EQUIPMENT_CHANGE_EVENT, refresh);
    return () => window.removeEventListener(GYM_EQUIPMENT_CHANGE_EVENT, refresh);
  }, []);

  // 안전한 종목 해석 (구버전 ID 및 오타 자동 복구)
  const baseExercise: Exercise = resolveRecordedExercise(exerciseItem);
  const gymConfigs = getExerciseConfigs(gymProfile, baseExercise.id, getExerciseEquipment(baseExercise));
  const isMachineEquipment = ['machine', 'smith'].includes(exerciseItem.equipmentType);
  const isSmithEquipment = exerciseItem.equipmentType === 'smith' || getExerciseEquipment(baseExercise) === 'smith';
  const isAssisted = isAssistedExercise(baseExercise);
  const currentLoadType = exerciseItem.loadType || baseExercise.loadType || 'plate-loaded';
  const exerciseName = displayExercise(baseExercise);
  const exerciseNameEn = baseExercise.nameEn || '';
  const isDumbbellEquipment = exerciseItem.equipmentType === 'dumbbell' || baseExercise.equipment === 'dumbbell' || exerciseName.includes(t("덤벨")) || exerciseNameEn.toLowerCase().includes('dumbbell');
  const canRegisterInGym = ['machine', 'smith', 'cable'].includes(getExerciseEquipment(baseExercise));

  const handleRegisterInGym = () => {
    const activeGym = loadGymProfile();
    if (getExerciseConfigs(activeGym, baseExercise.id, getExerciseEquipment(baseExercise)).length > 0) return;
    const equipment = getExerciseEquipment(baseExercise);
    const key = equipment === 'smith' || equipment === 'cable' ? sharedEquipmentKey(equipment) : baseExercise.id;
    saveGymProfile(withGymConfigs(activeGym, key, [{
      id: `config-${Date.now()}-1`, exerciseId: key,
      loadType: currentLoadType, weightUnit: currentUnit,
    }]));
  };

  // ID가 보정된 경우 부모 상태 자동 동기화
  useEffect(() => {
    if (exerciseItem.exerciseId !== baseExercise.id) {
      onUpdate({ ...exerciseItem, exerciseId: baseExercise.id });
    }
  }, [exerciseItem.exerciseId, baseExercise.id]);

  const records = getExerciseRecords(exerciseItem.sets);

  const handleAddSet = () => {
    const lastSet = exerciseItem.sets[exerciseItem.sets.length - 1];
    const defaultWeight = isAssisted ? -20 : 20;
    const newSet: WorkoutSet = {
      id: 'set-' + Date.now(),
      setNumber: exerciseItem.sets.length + 1,
      weight: lastSet ? lastSet.weight : defaultWeight,
      reps: lastSet ? lastSet.reps : 10,
      completed: false,
      rpe: null,
      provenance: 'recorded',
      setType: lastSet?.setType || 'UNSPECIFIED',
      plannedRestSeconds: lastSet?.plannedRestSeconds,
      plannedWeight: lastSet?.plannedWeight,
      plannedWeightUnit: lastSet?.plannedWeightUnit,
      weightNeedsConfirmation: lastSet?.weightNeedsConfirmation,
      plannedReps: lastSet?.plannedReps,
      plannedRepRange: lastSet?.plannedRepRange ? { ...lastSet.plannedRepRange } : undefined,
      plannedSetType: lastSet?.plannedSetType ?? lastSet?.setType,
      targetRpe: lastSet?.targetRpe,
      targetRir: lastSet?.targetRir,
      plannedTempo: lastSet?.plannedTempo ? { ...lastSet.plannedTempo } : undefined,
      plannedNotes: lastSet?.plannedNotes,
      previousWeight: lastSet?.weight,
      previousReps: lastSet?.reps,
      side: lastSet?.side || (exerciseItem.executionMode === 'unilateral' ? 'left' : 'both'),
    };
    onUpdate({
      ...exerciseItem,
      sets: [...exerciseItem.sets, newSet],
    });
  };

  const handleUpdateSet = (index: number, updatedSet: WorkoutSet) => {
    const newSets = [...exerciseItem.sets];
    newSets[index] = updatedSet;
    onUpdate({
      ...exerciseItem,
      sets: newSets,
    });
  };

  const handleDeleteSet = (index: number) => {
    const newSets = exerciseItem.sets.filter((_, i) => i !== index).map((s, i) => ({
      ...s,
      setNumber: i + 1,
    }));
    onUpdate({
      ...exerciseItem,
      sets: newSets,
    });
  };

  const handleEquipmentChange = (eq: EquipmentType) => {
    onUpdate({
      ...exerciseItem,
      equipmentType: eq,
      machineBrand: eq === 'machine' ? (exerciseItem.machineBrand || '') : undefined,
      loadType: eq === 'machine' ? currentLoadType : undefined,
    });
  };

  const handleBrandSelect = (val: string) => {
    if (val === '기타 (직접 입력)') {
      setIsCustomBrand(true);
      onUpdate({ ...exerciseItem, machineBrand: '' });
    } else {
      setIsCustomBrand(false);
      onUpdate({ ...exerciseItem, machineBrand: val });
    }
  };

  const isGrouped = Boolean(exerciseItem.groupId);

  return (
    <div id={`exercise-${exerciseItem.id}`} className={`scroll-mt-24 bg-white dark:bg-[#1E1B24] rounded-2xl border border-black/8 dark:border-white/10 shadow-xs hover:shadow-sm overflow-hidden transition-all ${
      isGrouped
        ? exerciseItem.groupType === 'superset'
          ? 'border-l-4 border-l-accent-strong'
          : 'border-l-4 border-l-[#F47750]'
        : ''
    }`}>
      {/* 묶음(슈퍼세트/컴파운드세트) 상단 배너 */}
      {isGrouped && (
        <div className={`px-4 py-1.5 flex items-center justify-between text-xs font-black text-white ${
          exerciseItem.groupType === 'superset'
            ? 'bg-accent-strong'
            : 'bg-[#D76F47]'
        }`}>
          <span className="flex items-center gap-1.5 tracking-tight">
            {exerciseItem.groupType === 'superset' ? <Zap size={13} /> : <Flame size={13} />}
            {exerciseItem.groupLabel || (exerciseItem.groupType === 'superset' ? t("슈퍼세트") : t("컴파운드세트"))}
          </span>
          <div className="flex items-center gap-1.5">
            {onOpenRoundRunner && (
              <button
                type="button"
                onClick={onOpenRoundRunner}
                className="px-2.5 py-0.5 rounded-full bg-white/20 hover:bg-white/30 text-[10px] font-bold transition flex items-center gap-1"
              >
                <Play size={10} />
                {t("라운드 진행")}
              </button>
            )}
            <button
              type="button"
              onClick={onUnlinkGroup}
              className="px-2 py-0.5 rounded-full bg-black/20 hover:bg-black/40 text-[10px] transition flex items-center gap-1"
            >
              <Unlink size={10} />
              {t("묶음 해제")}
            </button>
          </div>
        </div>
      )}

      {/* Main Header */}
      <div data-exercise-header className="border-b border-black/5 dark:border-white/5">
        <div className="flex items-start justify-between gap-2 px-3 pt-3 pb-2">
          <div className="min-w-0 flex-1">
            <h3 className="select-none w-full text-base font-extrabold text-[#1D1D1F] dark:text-white tracking-tight">
              <button type="button" onClick={onToggleCollapsed} aria-expanded={!collapsed} className="w-full text-left flex items-start gap-1.5 min-h-[28px] hover:text-accent transition">
                {collapsed ? <ChevronRight size={14} className="shrink-0 mt-1 text-gray-400" /> : <ChevronDown size={14} className="shrink-0 mt-1 text-gray-400" />}
                <span className="min-w-0 break-words">{exerciseName}</span>
              </button>
            </h3>
            <div className="pl-5 mt-0.5">
              <span className="text-xs text-gray-400">{exerciseItem.sets.filter(set => set.completed).length}/{exerciseItem.sets.length}{t("세트 완료")}{records.maxWeight > 0 ? ` · ${t("최고")} ${records.maxWeight}${currentUnit}` : ''}</span>
            </div>
          </div>
          {/* 액션 버튼: 대체 교체, 묶기, 3D 해부도, 삭제 */}
          <div data-exercise-actions className="px-1 py-0.5 flex items-center justify-end gap-1 rounded-xl bg-gray-100/70 dark:bg-white/5 shrink-0">

          {onReplace && (
            <button
              type="button"
              onClick={onReplace}
              className="min-w-[32px] min-h-[32px] justify-center px-1.5 rounded-xl text-xs font-bold transition flex items-center text-gray-500 dark:text-gray-400 hover:text-accent hover:bg-black/5 dark:hover:bg-white/5"
              title={t("다른 종목으로 교체 (기구 사용 중/대체)")}
              aria-label={`${exerciseName} ${t("종목 교체")}`}
            >
              <ArrowLeftRight size={14} className="text-gray-400 hover:text-accent" />
              <span className="sr-only">{t("종목 교체")}</span>
            </button>
          )}

          {onOpenGroupModal && !isGrouped && (
            <button
              type="button"
              onClick={onOpenGroupModal}
              className="min-w-[36px] min-h-[36px] justify-center px-2 rounded-xl text-xs font-bold transition flex items-center gap-1 text-gray-500 dark:text-gray-400 hover:bg-black/5 dark:hover:bg-white/5"
              title={t("다른 종목과 슈퍼세트/컴파운드세트로 묶기")}
            >
              <Link2 size={13} className="text-gray-400" />
              <span className="sr-only">{t("묶기")}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => { if (collapsed) onToggleCollapsed?.(); setShow3DViewer(!show3DViewer); }}
            className={`min-w-[36px] min-h-[36px] justify-center px-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${
              show3DViewer
                ? 'bg-accent/15 text-accent ring-1 ring-accent/30'
                : 'text-gray-500 dark:text-gray-400 hover:bg-black/5 dark:hover:bg-white/5'
            }`}
            title={t("타겟 근육 근육 해부도 및 3D 회전 모델 보기")}
          >
            <Eye size={13} className={show3DViewer ? 'text-accent' : 'text-gray-400'} />
            <span className="sr-only">{t("근육 보기")}</span>
          </button>

          <button
            type="button"
            onClick={onDelete}
            aria-label={`${exerciseName} ${t("삭제")}`}
            className="min-w-[36px] min-h-[36px] flex items-center justify-center p-1.5 text-gray-300 dark:text-gray-600 hover:text-red-500 rounded-xl transition"
          >
            <Trash2 size={16} />
          </button>
        </div>
        </div>
        {(canRegisterInGym || (!collapsed && (exerciseItem.machineBrand || exerciseItem.machineSetting || isDumbbellEquipment || isSmithEquipment))) && <div data-exercise-equipment className="px-3 py-2.5 space-y-2">
          <div className="flex items-center gap-2 flex-wrap">
            {canRegisterInGym && (gymConfigs.length > 0 ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-accent dark:text-accent-300">
                <Check size={13} /> {t('헬스장에 등록됨')}
              </span>
            ) : (
              <button
                type="button"
                onClick={handleRegisterInGym}
                title={gymProfile.name}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-accent/30 px-2 text-[11px] font-semibold text-accent dark:text-accent-300 hover:bg-accent/10"
              >
                <Plus size={13} /> {t('내 헬스장에 등록')}
              </button>
            ))}
            {(!collapsed && exerciseItem.machineBrand) && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-accent/10 text-accent dark:text-accent-light text-[10px] font-bold">
                <Tag size={11} /> {exerciseItem.machineBrand}
              </span>
            )}
            {(!collapsed && exerciseItem.machineSetting) && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded bg-gray-100 dark:bg-white/10 text-gray-500 text-[10px] font-medium truncate max-w-[150px]">
                <Ruler size={11} /> {exerciseItem.machineSetting}
              </span>
            )}
            {(!collapsed && isDumbbellEquipment) && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#FF9500]/10 text-[#FF9500] dark:bg-[#FF9500]/20 text-[10px] font-bold tracking-tight">
                <Lightbulb size={11} /> {t("덤벨: 한쪽(편측) 무게 기준")}
              </span>
            )}
            {(!collapsed && isSmithEquipment) && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-accent/10 text-accent dark:bg-accent/20 text-[10px] font-bold tracking-tight">
                <Lightbulb size={11} /> {t("스미스머신: 봉 무게 제외 (원판 무게만 기록)")}
              </span>
            )}
          </div>

          {/* 등록된 머신이 2대 이상일 때 머신 정보 아래 빠른 전환 칩 */}
          {!collapsed && gymConfigs.length > 1 && (
            <div className="flex items-center gap-1.5 flex-wrap mt-1.5 pt-1 border-t border-black/5 dark:border-white/5">
              <span className="text-[10px] font-bold text-gray-400 shrink-0">{t('머신 전환')}:</span>
              {exerciseItem.sets.some(set => set.completed) && <span className="text-[10px] text-gray-500">{t('완료한 세트가 있으면 다른 머신은 종목을 추가해 기록하세요.')}</span>}
              {gymConfigs.map((gc, idx) => {
                const isCurrent = exerciseItem.machineConfigId === `${gymProfile.id}:${gc.id}`;
                const locked = exerciseItem.sets.some(set => set.completed);
                return (
                  <button
                    key={gc.id || idx}
                    type="button"
                    aria-pressed={isCurrent}
                    disabled={locked}
                    onClick={() => {
                      onUpdate(applyGymMachineConfig(exerciseItem, gc, gymProfile.id, currentUnit));
                    }}
                    className={`min-h-[36px] disabled:opacity-50 px-2 py-0.5 rounded-md text-[10px] font-bold transition flex items-center gap-1 ${
                      isCurrent
                        ? 'bg-accent text-white shadow-2xs'
                        : 'bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-gray-300 hover:bg-gray-200'
                    }`}
                  >
                    <span>{idx + 1}{t('호기')}</span>
                    {gc.brand && <span className="opacity-90">({gc.brand})</span>}
                  </button>
                );
              })}
            </div>
          )}
        </div>}
      </div>

      <div hidden={collapsed}>
      {exerciseItem.notes && <p data-exercise-notes className="mx-3 my-2.5 px-3 py-2 rounded-xl bg-white/50 dark:bg-white/5 text-xs whitespace-pre-wrap break-words text-gray-600 dark:text-gray-300">{t('메모')} · {exerciseItem.notes}</p>}
      <details className="mx-3 mb-2 rounded-xl bg-white/40 dark:bg-white/5 overflow-hidden">
        <summary className="px-3 py-2 cursor-pointer text-xs text-gray-500 dark:text-gray-400 marker:text-gray-400">
          <span className="font-bold text-gray-500 dark:text-gray-400">{t("운동 설정")}</span>
          <span className="ml-2">{exerciseItem.executionMode === 'unilateral' ? t('편측') : t('양측')} · {currentUnit}{isMachineEquipment ? ` · ${currentLoadType === 'pin-loaded' ? t('핀머신') : t('원판')} · ${exerciseItem.machineBrand?.split(' (')[0] || t('브랜드 미지정')}` : ''}</span>
        </summary>
        <p className="px-3 text-xs text-gray-400">{exerciseNameEn}</p>
        <div className="px-3 py-1 flex items-center gap-2"><span className="text-xs text-gray-500">{t("장비")}</span>
            {/* 세련된 세그먼트 컨트롤 (프리 vs 머신) */}
            <div className="flex items-center bg-[#F2F2F7] dark:bg-[#2C2C2E] rounded-xl p-0.5 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => handleEquipmentChange('barbell')}
                className={`px-2.5 py-0.5 rounded-lg transition-all ${
                  !isMachineEquipment ? 'bg-white dark:bg-[#1C1C1E] text-[#1D1D1F] dark:text-white shadow-sm' : 'text-gray-400'
                }`}
              >
                {t("프리")}
              </button>
              <button
                type="button"
                onClick={() => handleEquipmentChange(getExerciseEquipment(baseExercise) === 'smith' ? 'smith' : 'machine')}
                className={`px-2.5 py-0.5 rounded-lg transition-all ${
                  isMachineEquipment ? 'bg-white dark:bg-[#1C1C1E] text-[#1D1D1F] dark:text-white shadow-sm' : 'text-gray-400'
                }`}
              >{t("머신")}</button>
            </div>
        </div>
      {/* 🚀 퀵 듀얼 토글 바: [편측성: 투암 ⇋ 원암] & [부하방식: 플레이트 ⇋ 핀로드] */}
      <div className="px-4 py-2 bg-[#F9F9FB] dark:bg-[#18181A] border-b border-black/5 dark:border-white/5 flex flex-wrap items-center justify-between gap-2 text-xs">
        {/* 편측성 토글: 투암 vs 원암 */}
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] text-gray-400 font-bold">{t("수행방식:")}</span>
          <div className="flex bg-[#E5E5EA] dark:bg-[#2C2C2E] p-0.5 rounded-xl text-[10px] font-bold">
            <button
              type="button"
              onClick={() => onUpdate({ ...exerciseItem, executionMode: 'bilateral' })}
              className={`px-2 py-0.5 rounded-lg transition ${
                (exerciseItem.executionMode || 'bilateral') === 'bilateral'
                  ? 'bg-white dark:bg-[#1C1C1E] text-black dark:text-white shadow-xs'
                  : 'text-gray-500 hover:text-black dark:hover:text-white'
              }`}
            >
              {t("투암 (양측)")}
            </button>
            <button
              type="button"
              onClick={() => onUpdate({ ...exerciseItem, executionMode: 'unilateral' })}
              className={`px-2 py-0.5 rounded-lg transition ${
                exerciseItem.executionMode === 'unilateral'
                  ? 'bg-accent text-white shadow-xs'
                  : 'text-gray-500 hover:text-black dark:hover:text-white'
              }`}
            >
              {t("원암 (편측 L/R)")}
            </button>
          </div>
        </div>

        {/* 종목별 무게 단위 토글: kg vs lb (머신별 독립 설정) */}
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] text-gray-400 font-bold">{t("단위:")}</span>
          <div className="flex bg-[#E5E5EA] dark:bg-[#2C2C2E] p-0.5 rounded-xl text-[10px] font-bold">
            <button
              type="button"
              onClick={() => {
                if (currentUnit !== 'kg') handleToggleExerciseUnit();
              }}
              className={`px-2 py-0.5 rounded-lg transition font-black ${
                currentUnit === 'kg'
                  ? 'bg-white dark:bg-[#1C1C1E] text-accent shadow-xs'
                  : 'text-gray-500 hover:text-black dark:hover:text-white'
              }`}
            >
              kg
            </button>
            <button
              type="button"
              onClick={() => {
                if (currentUnit !== 'lbs') handleToggleExerciseUnit();
              }}
              className={`px-2 py-0.5 rounded-lg transition font-black ${
                currentUnit === 'lbs'
                  ? 'bg-accent text-white shadow-xs'
                  : 'text-gray-500 hover:text-black dark:hover:text-white'
              }`}
            >
              {t("lb (파운드)")}
            </button>
          </div>
        </div>

        {/* 부하 방식 토글 (머신일 경우): 플레이트 vs 핀로드 */}
        {isMachineEquipment && (
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-gray-400 font-bold">{t("부하방식:")}</span>
            <div className="flex bg-[#E5E5EA] dark:bg-[#2C2C2E] p-0.5 rounded-xl text-[10px] font-bold">
              <button
                type="button"
                onClick={() => onUpdate({ ...exerciseItem, loadType: 'plate-loaded' })}
                className={`px-2 py-0.5 rounded-lg transition ${
                  currentLoadType === 'plate-loaded'
                    ? 'bg-[#FF9500] text-white shadow-xs'
                    : 'text-gray-500 hover:text-black dark:hover:text-white'
                }`}
              >
                {t("플레이트(원판)")}
              </button>
              <button
                type="button"
                onClick={() => onUpdate({ ...exerciseItem, loadType: 'pin-loaded' })}
                className={`px-2 py-0.5 rounded-lg transition ${
                  currentLoadType === 'pin-loaded'
                    ? 'bg-accent-bright text-white shadow-xs'
                    : 'text-gray-500 hover:text-black dark:hover:text-white'
                }`}
              >
                {t("핀머신")}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 머신 선택 시 브랜드 & 세팅 바 */}
      {isMachineEquipment && (
        <div className="px-4 py-2 bg-[#F9F9FB] dark:bg-[#18181A] border-b border-black/5 dark:border-white/5 flex flex-wrap items-center gap-2 text-xs">
          <div className="flex items-center gap-1.5 text-gray-500 dark:text-gray-400 font-bold">
            <Settings2 size={14} className="text-[#FF9500]" />
            <span>{t("머신 브랜드:")}</span>
          </div>

          <button
            type="button"
            aria-label={t("머신 브랜드")}
            onClick={() => {
              setCustomBrandDraft(exerciseItem.machineBrand || '');
              setIsCustomBrand(false);
              setIsBrandSheetOpen(true);
            }}
            className="tds-pressable inline-flex items-center gap-1.5 bg-surface-elevated text-[#FF9500] font-bold rounded-[12px] px-3 py-1.5 text-xs border border-line-subtle"
          >
            <span>{exerciseItem.machineBrand || t("브랜드 선택")}</span>
            <ChevronDown size={13} className="text-ink-tertiary" />
          </button>

          <button
            type="button"
            onClick={() => setShowMachineSetting(!showMachineSetting)}
            className="text-[11px] text-gray-400 hover:text-accent underline ml-auto"
          >
            {exerciseItem.machineSetting ? `${t("세팅:")} ${exerciseItem.machineSetting}` : t('+ 세팅(의자높이 등)')}
          </button>

          {showMachineSetting && (
            <div className="w-full mt-1">
              <input
                type="text"
                value={exerciseItem.machineSetting || ''}
                placeholder={t("예: 의자 4단, 발판 중간, 등받이 각도 2단계")}
                onChange={(e) => onUpdate({ ...exerciseItem, machineSetting: e.target.value })}
                className="w-full bg-white dark:bg-[#2C2C2E] text-gray-800 dark:text-gray-200 rounded-xl px-3 py-1.5 text-xs border border-black/10 dark:border-white/10 outline-none"
              />
            </div>
          )}
        </div>
      )}

      </details>

      {/* 해부학 & 3D 모델 인라인 펼침 */}
      {show3DViewer && (
        <div className="p-3 bg-[#F2F2F7] dark:bg-[#151516] border-b border-black/5 dark:border-white/5 space-y-3">
          {/* 통합 해부도와 운동 동작 사진 */}
          <div className="flex items-center justify-between flex-wrap gap-2 min-w-0">
            <div className="flex items-center gap-1.5">
              <Sparkles size={13} className="text-accent" />
              <span className="text-xs font-bold text-gray-700 dark:text-gray-200">
                {exerciseName} {t("자극 부위")}
              </span>
            </div>

            <div className="flex flex-wrap bg-[#E5E5EA] dark:bg-[#2C2C2E] p-0.5 rounded-xl text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setViewerMode('3d')}
                className={`px-2 py-1 rounded-lg transition-all ${
                  viewerMode === '3d'
                    ? 'bg-white dark:bg-[#1C1C1E] text-[#1D1D1F] dark:text-white shadow-xs'
                    : 'text-gray-500 hover:text-black dark:hover:text-white'
                }`}
              >
                {t("근육 해부도")}
              </button>
              {baseExercise.images && baseExercise.images.length > 0 && (
                <button
                  type="button"
                  onClick={() => setViewerMode('photos')}
                  className={`px-2 py-1 rounded-lg transition-all ${
                    viewerMode === 'photos'
                      ? 'bg-white dark:bg-[#1C1C1E] text-[#1D1D1F] dark:text-white shadow-xs'
                      : 'text-gray-500 hover:text-black dark:hover:text-white'
                  }`}
                >
                  <span className="inline-flex items-center gap-1"><Camera size={13} />{t("실물 사진")}</span>
                </button>
              )}
            </div>
          </div>

          {/* 뷰어 컴포넌트 렌더링 */}
          {viewerMode === '3d' ? (
            <div className="rounded-3xl overflow-hidden shadow-lg border border-black/5 dark:border-white/10">
              <Suspense fallback={<div className="h-48 flex items-center justify-center" role="status">3D…</div>}><HumanMuscle3DViewer
                primaryMuscles={baseExercise.primaryMuscles || []}
                secondaryMuscles={baseExercise.secondaryMuscles || []}
                height="380px"
                showControls={true}
                isDark={isDark}
              /></Suspense>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="grid grid-cols-2 gap-2">
                {baseExercise.images?.slice(0, 2).map((imgUrl, i) => (
                  <div key={i} className="relative rounded-2xl overflow-hidden bg-black/5 dark:bg-[#2C2C2E] border border-black/5 dark:border-white/5 aspect-square flex items-center justify-center">
                    <img
                      src={imgUrl}
                      alt={`${exerciseName} ${t("동작")} ${i + 1}`}
                      className="w-full h-full object-cover"
                      loading="lazy"
                    />
                    <span className="absolute bottom-1.5 left-2 px-2 py-0.5 rounded-md bg-black/70 text-white text-[10px] font-bold">
                      {i === 0 ? t('1. 시작 자세') : t('2. 정점 수축')}
                    </span>
                  </div>
                ))}
              </div>
              {displayExerciseInstructions(baseExercise).length > 0 && (
                <div className="p-3 rounded-2xl bg-white dark:bg-[#1C1C1E] border border-black/5 dark:border-white/5 text-xs space-y-1.5">
                  <span className="font-bold text-gray-700 dark:text-gray-300 inline-flex items-center gap-1"><ListOrdered size={13} />{t("올바른 운동 순서")}</span>
                  {displayExerciseInstructions(baseExercise).slice(0, 4).map((step, idx) => (
                    <p key={idx} className="text-gray-600 dark:text-gray-400 text-[11px] leading-relaxed flex items-start gap-1.5">
                      <span className="tds-num w-4 h-4 rounded-full bg-accent/15 text-accent text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                        {idx + 1}
                      </span>
                      <span>{step}</span>
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 타겟 근육 안내 */}
          <div className="bg-white/80 dark:bg-[#1C1C1E]/80 backdrop-blur-md rounded-2xl p-2.5 border border-black/5 dark:border-white/5 text-xs space-y-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="w-2 h-2 rounded-full bg-accent shadow-xs shrink-0" />
              <span className="font-bold text-gray-700 dark:text-gray-300">{t("주동근")}:</span>
              <span className="text-accent font-semibold">
                {baseExercise.primaryMuscles?.map(displayMuscle).join(', ') || displayMuscle('full_body')}
              </span>
            </div>
            {baseExercise.secondaryMuscles && baseExercise.secondaryMuscles.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="w-2 h-2 rounded-full bg-[#FF9F0A] shadow-xs shrink-0" />
                <span className="font-bold text-gray-700 dark:text-gray-300">{t("협응근")}:</span>
                <span className="text-[#FF9F0A] font-semibold">
                  {baseExercise.secondaryMuscles.map(displayMuscle).join(', ')}
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Set Header */}
      <button type="button" onClick={() => setShowQuickSets(v => !v)} aria-expanded={showQuickSets} className="m-2 px-3 py-2 rounded-lg text-xs font-bold text-accent bg-accent/10 flex items-center gap-1"><Zap size={14} />{t("세트 퀵 설정")}</button>
      {showQuickSets && <QuickSetEditor key={currentUnit} item={exerciseItem} unit={currentUnit} onApply={onUpdate} onClose={() => setShowQuickSets(false)} />}
      <div className="px-[15px] py-1 flex items-center gap-1.5 text-[11px] font-bold text-gray-400 border-b border-black/5 dark:border-white/5">
        <span className="w-6 shrink-0 text-center">{t("세트")}</span>
        <span className="hidden min-[380px]:block w-12 shrink-0 text-center">{t("이전")}</span>
        <button
          type="button"
          onClick={handleToggleExerciseUnit}
          className="flex-1 text-center font-bold text-gray-500 dark:text-gray-400 hover:opacity-80 transition flex items-center justify-center gap-1"
          title={t("클릭하여 이 종목의 중량 단위(kg ⇋ lb) 즉시 전환")}
        >
          <span>{isAssisted ? `${t("보조 무게")} (-${currentUnit})` : `${t("무게")} (${currentUnit})`}</span>

        </button>
        <span className="flex-1 text-center font-bold">{t("횟수")}</span>
        <span className="w-20 shrink-0 text-center">{t("진행")}</span>
        <span className="w-7 shrink-0 text-center">{t("옵션")}</span>
      </div>

      {/* Sets List */}
      <div className="px-1.5 pb-1 bg-white dark:bg-[#1C1C1E]">
        {exerciseItem.sets.map((set, idx) => (
          <SetRow
            key={set.id}
            set={set}
            restAfterSeconds={restAfterSets?.get(set.id)}
            index={idx}
            executionMode={exerciseItem.executionMode || 'bilateral'}
            weightUnit={currentUnit}
            isAssisted={isAssisted}
            onUpdate={(updated) => handleUpdateSet(idx, updated)}
            onDelete={() => handleDeleteSet(idx)}
            onStart={onStartSet ? () => onStartSet(set.id) : undefined}
            previousSet={exerciseItem.sets[idx - 1]}
            progress={getSetProgress?.(set.id)}
            onCancelStart={onCancelSetStart ? () => onCancelSetStart(set.id) : undefined}
            onCompleteToggle={(comp, setId, setNum) => {
              if (comp) onTriggerRestTimer(exerciseName, setId, setNum,
                idx === exerciseItem.sets.length - 1 || exerciseItem.sets.every(s => s.id === setId || s.completed));
            }}
            onOpenRpeGuide={onOpenRpeGuide}
          />
        ))}

        <label className="block text-xs text-gray-500 px-3 py-2">{t('중량 증가 단위')} ({currentUnit})<input aria-label={t('중량 증가 단위')} type="number" min="0.1" step="0.5" value={exerciseItem.weightIncrement ?? (currentUnit === 'lbs' ? 5 : 2.5)} className="ml-2 rounded-lg p-2 w-20 bg-black/5 dark:bg-white/10" onChange={e => { const increment = Number(e.target.value); if (increment > 0 && Number.isFinite(increment)) onUpdate({ ...exerciseItem, weightIncrement: increment }); }} /></label>
      <ExerciseFeedbackPanel value={exerciseItem.feedback} onChange={feedback => onUpdate({ ...exerciseItem, feedback })} />
        {/* Add Set Button */}
        <button
          type="button"
          onClick={handleAddSet}
          className="w-full py-1.5 mt-0.5 bg-white dark:bg-[#1C1C1E] hover:bg-gray-50 dark:hover:bg-[#252528] text-xs font-bold text-accent rounded-lg flex items-center justify-center gap-1 transition active:scale-98"
        >
          <Plus size={14} />
          <span>{t("세트 추가")}</span>
        </button>
      </div>

      {/* Card Footer: Records / 1RM Summary */}
      {records.maxWeight > 0 && (
        <div className="px-4 py-2 bg-[#F2F2F7]/50 dark:bg-[#1F1F21] border-t border-black/5 dark:border-white/5 flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
          <div className="flex items-center gap-1.5 font-bold">
            <Trophy size={13} className="text-[#FF9500]" />
            <span className="tds-num">{t("최고 중량:")} {records.maxWeight}{currentUnit}</span>
          </div>
          <div className="flex items-center gap-1 font-semibold text-[11px]">
            <span>{t("추정 1RM:")}</span>
            <span className="tds-num font-extrabold text-accent">{records.max1RM}{currentUnit}</span>
          </div>
        </div>
      )}
      </div>

      <BottomSheet
        open={isBrandSheetOpen}
        onClose={() => setIsBrandSheetOpen(false)}
        title={t("머신 브랜드")}
        closeLabel={t("닫기")}
      >
        <div className="space-y-3">
          {/* 직접 입력 영역 */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onUpdate({ ...exerciseItem, machineBrand: customBrandDraft.trim() || undefined });
              setIsBrandSheetOpen(false);
            }}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              value={customBrandDraft}
              onChange={(e) => setCustomBrandDraft(e.target.value)}
              placeholder={t("머신 브랜드 직접 입력")}
              className="flex-1 min-w-0 h-11 px-3.5 rounded-[14px] bg-surface-base border border-line-subtle text-sm font-semibold text-ink-primary placeholder-ink-tertiary outline-none focus:border-accent"
            />
            <button
              type="submit"
              className="tds-pressable h-11 px-4 rounded-[14px] bg-accent text-white text-sm font-bold shrink-0"
            >
              {t("저장")}
            </button>
          </form>

          {/* 브랜드 목록 */}
          <div className="divide-y divide-line-subtle rounded-[16px] bg-surface-base overflow-hidden">
            <ListRow
              left={
                <span className="w-5 flex items-center justify-center">
                  {!exerciseItem.machineBrand && <Check size={16} className="text-accent" />}
                </span>
              }
              title={<span className={!exerciseItem.machineBrand ? 'text-accent' : ''}>{t("브랜드 선택")}</span>}
              onClick={() => {
                onUpdate({ ...exerciseItem, machineBrand: undefined });
                setIsBrandSheetOpen(false);
              }}
            />
            {POPULAR_MACHINE_BRANDS.filter((b) => b !== '기타 (직접 입력)').map((brand) => {
              const selected = exerciseItem.machineBrand === brand;
              return (
                <ListRow
                  key={brand}
                  left={
                    <span className="w-5 flex items-center justify-center">
                      {selected && <Check size={16} className="text-accent" />}
                    </span>
                  }
                  title={<span className={selected ? 'text-accent' : ''}>{brand}</span>}
                  onClick={() => {
                    onUpdate({ ...exerciseItem, machineBrand: brand });
                    setIsBrandSheetOpen(false);
                  }}
                />
              );
            })}
          </div>
        </div>
      </BottomSheet>
    </div>
  );
};
