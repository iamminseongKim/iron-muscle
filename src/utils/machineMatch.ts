import type { Exercise, LoadType, WeightUnit } from '../types/workout';
import { POPULAR_MACHINE_BRANDS } from '../types/workout';
import type { ImportedExercise, ImportedWorkout } from './aiRoutineImport';
import { getExerciseConfigs, type GymEquipmentProfile, type GymMachineConfig, type MultiGymState } from './gymStorage';

export type MachineIssueReason = 'no_machine_registered' | 'brand_not_registered' | 'unit_mismatch' | 'load_type_mismatch' | 'ambiguous_machine';
export interface MachineChoice { machineConfigId: string; brand?: string; weightUnit?: WeightUnit; loadType?: LoadType; machineSetting?: string }
export interface MachineIssue { index: number; name: string; reason: MachineIssueReason; message: string; machines: MachineChoice[] }

const plain = (text: string) => text.toLowerCase().replace(/[\s\-_.·]/g, '');
/** "NewTech (뉴텍)" can be written in full or as either of its two names. */
function names(brand: string): string[] {
  const match = brand.match(/^(.*?)\(([^()]*)\)\s*$/);
  return [brand, ...(match ? [match[1], match[2]] : [])].map(plain).filter(Boolean);
}
const KNOWN = POPULAR_MACHINE_BRANDS.slice(0, -1).map(names);

export function sameBrand(a: string | undefined, b: string | undefined): boolean {
  if (!a?.trim() || !b?.trim()) return false;
  const [left, right] = [names(a), names(b)];
  return left.some(name => right.includes(name)) || KNOWN.some(known => left.some(name => known.includes(name)) && right.some(name => known.includes(name)));
}

/** Backups can hold the current list of gyms or the single gym of older versions. */
export function activeGym(stored: unknown): GymEquipmentProfile | undefined {
  const value = stored as (Partial<MultiGymState> & Partial<GymEquipmentProfile>) | null | undefined;
  const gym = Array.isArray(value?.gyms) ? value!.gyms!.find(item => item?.id === value!.activeGymId) || value!.gyms![0] : value;
  return gym?.machines && typeof gym.machines === 'object' ? { ...gym, id: gym.id || 'gym-1' } as GymEquipmentProfile : undefined;
}

const describe = ({ brand, weightUnit, loadType, machineSetting }: MachineChoice) => [brand || 'no brand', weightUnit, loadType, machineSetting].filter(Boolean).join(' ');

function find(row: ImportedExercise, gym: GymEquipmentProfile | undefined, equipment?: string): { config: GymMachineConfig } | { reason: MachineIssueReason; machines: GymMachineConfig[] } {
  const all = getExerciseConfigs(gym, row.exerciseId!, row.equipmentType || equipment);
  if (!all.length) return { reason: 'no_machine_registered', machines: all };
  const brands = row.machineBrand ? all.filter(config => sameBrand(config.brand, row.machineBrand)) : all;
  const exact = brands.find(config => `${gym!.id}:${config.id}` === row.machineConfigId);
  if (!brands.length) return { reason: 'brand_not_registered', machines: all };
  // A machine saved without a unit or load type does not rule anything out.
  const units = brands.filter(config => !config.weightUnit || config.weightUnit === row.weightUnit);
  if (!units.length) return { reason: 'unit_mismatch', machines: brands };
  const loads = units.filter(config => !row.loadType || !config.loadType || config.loadType === row.loadType);
  if (!loads.length) return { reason: 'load_type_mismatch', machines: units };
  if (exact && loads.includes(exact)) return { config: exact };
  const settings = row.machineSetting ? loads.filter(config => config.machineSetting === row.machineSetting) : [];
  const left = settings.length ? settings : loads;
  return left.length === 1 ? { config: left[0] } : { reason: 'ambiguous_machine', machines: left };
}

const MESSAGES: Record<MachineIssueReason, string> = {
  no_machine_registered: 'no machine is registered for this exercise in the active gym',
  brand_not_registered: 'this brand is not registered for this exercise in the active gym',
  unit_mismatch: 'the machine of this brand uses another weightUnit',
  load_type_mismatch: 'the machine of this brand has another loadType',
  ambiguous_machine: 'several registered machines match; add weightUnit, loadType, machineSetting, or machineConfigId',
};

/**
 * Ties exercises that name a machine to one registered in the active gym. Exercises that name none are left
 * alone, so a brand is never assigned on its own. Without a match only the brand text stays.
 */
export function matchMachines(draft: ImportedWorkout, stored: unknown, catalog: Exercise[]): { draft: ImportedWorkout; issues: MachineIssue[] } {
  const gym = activeGym(stored);
  const issues: MachineIssue[] = [];
  const exercises = draft.exercises.map((row, index) => {
    if (!row.exerciseId) return row;
    const equipment = row.equipmentType || catalog.find(item => item.id === row.exerciseId)?.equipment;
    if (!(row.machineBrand?.trim() || row.machineConfigId)) {
      // Auto-link a unique registered shared equipment config (cable / smith) without auto-assigning a brand.
      if (gym && (equipment === 'cable' || equipment === 'smith')) {
        const shared = getExerciseConfigs(gym, row.exerciseId, equipment);
        if (shared.length === 1) {
          const [config] = shared;
          const unitOk = !config.weightUnit || config.weightUnit === row.weightUnit;
          const loadOk = !row.loadType || !config.loadType || config.loadType === row.loadType;
          if (unitOk && loadOk) {
            return {
              ...row,
              machineConfigId: `${gym.id}:${config.id}`,
              machineSetting: row.machineSetting || config.machineSetting,
              loadType: row.loadType || config.loadType || (equipment === 'cable' ? 'cable' : undefined),
            };
          }
        }
      }
      return row;
    }
    const found = find(row, gym, equipment);
    if ('config' in found) {
      const { config } = found;
      return { ...row, machineConfigId: `${gym!.id}:${config.id}`, machineBrand: config.brand || row.machineBrand, machineSetting: row.machineSetting || config.machineSetting, loadType: row.loadType || config.loadType };
    }
    const machines = found.machines.map(config => ({ machineConfigId: `${gym!.id}:${config.id}`, brand: config.brand, weightUnit: config.weightUnit, loadType: config.loadType, machineSetting: config.machineSetting }));
    issues.push({ index, name: row.sourceName, reason: found.reason, machines, message: `${MESSAGES[found.reason]}${machines.length ? `. Registered: ${machines.map(describe).join(', ')}` : ''}` });
    return { ...row, machineConfigId: undefined };
  });
  return { draft: { ...draft, exercises }, issues };
}
