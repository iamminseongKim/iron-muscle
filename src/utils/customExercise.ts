import { t } from '../i18n';
import type { Category, EquipmentType, Exercise, LoadType, MovementPlane, MuscleTarget } from '../types/workout';

const DEFAULT_PLANE: Record<Category, MovementPlane> = {
  legs: 'squat-pattern', chest: 'flat-press', back: 'horizontal-row', shoulders: 'overhead-press',
  arms: 'arm-isolation', core: 'core', fullbody: 'squat-pattern',
};

export function buildCustomExercise(input: {
  id: string; name: string; nameEn?: string; category: Category; equipment: EquipmentType; loadType?: LoadType;
  primaryMuscles: MuscleTarget[]; secondaryMuscles: MuscleTarget[];
}): Exercise {
  const { id, name, category, equipment } = input;
  return {
    id, name, nameEn: input.nameEn?.trim() || name, category, categories: [category], equipment,
    loadType: equipment === 'smith' ? 'plate-loaded' : equipment === 'machine' ? input.loadType : equipment,
    movementPlane: DEFAULT_PLANE[category],
    primaryMuscles: [...input.primaryMuscles],
    secondaryMuscles: [...input.secondaryMuscles],
    description: `${t('사용자 정의 커스텀 운동:')} ${name}`,
    instructions: [t('바른 자세와 통제된 템포로 안전하게 운동을 수행하세요.')],
    tips: [t('목표 근육에 긴장을 유지하며 점진적 과부하를 적용하세요.')],
    isPopular: true,
    aliases: [name.replace(/\s+/g, '')],
  };
}
