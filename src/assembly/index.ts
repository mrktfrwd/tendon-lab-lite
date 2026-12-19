import type { BenchMaterials } from '../world/materials';
import { AssemblyController } from './controller';
import { createGearTrain } from './gear_train';
import { createNeedle } from './needle';
import { createScrew } from './screw';
import type { AssemblyScene, SceneId } from './types';

/** Presets of the assembly scenes, in the order they appear in the dock, with their keyboard key. */
export const ASSEMBLY_PRESETS = { G1: 'gear_train', S1: 'screw', N1: 'needle' } as const satisfies Record<string, SceneId>;
export type AssemblyPresetKey = keyof typeof ASSEMBLY_PRESETS;

export function createAssembly(mats: BenchMaterials): AssemblyController {
  const scenes = { gear_train: createGearTrain(mats), screw: createScrew(mats), needle: createNeedle(mats) } as Record<SceneId, AssemblyScene>;
  return new AssemblyController(scenes);
}
