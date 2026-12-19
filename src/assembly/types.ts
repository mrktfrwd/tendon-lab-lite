/**
 * TENDON LAB — assembly scenes (`src/assembly/`): parts that are put together by hand and then work.
 *
 * A scene is a pure function of time, like the egg peel: `at(t)` gives both rigs, the parts' places and what is being
 * held; `show(t)` poses the meshes. `npm run audit:assembly` plays every scene and gates it: the job must be finished,
 * nothing may move unless a hand or a mechanism moves it, and the hands stay inside their limits and clear of the parts.
 */
import type { MK4Hand } from '../sim/hand';
import type { Group } from 'three';
import type { PropObstacle } from '../sim/collision';
import type { FingerName } from '../sim/hand';
import type { RigState } from '../sim/pose_slew';
import type { TakeEvent } from '../sim/takes';

export type SceneId = 'gear_train' | 'screw' | 'needle' | 'repair' | 'watch';

export interface HandUse {
  rig: RigState;
  /** Pads on (or within a hair of) a part this moment: soft-pad rules apply to them in the audit. */
  pads: FingerName[];
  /** Force on each touching pad, N; 0 = not pressing. */
  forceN: number;
}
export interface AssemblyFrame {
  left: HandUse | null;
  right: HandUse | null;
  props: PropObstacle[];
  /** Parts a hand moves, and what moves each one now ('rest' parts must be still). */
  parts: { id: string; pos: [number, number, number]; by: 'hand' | 'rest' | 'fall' | 'machine' }[];
  /** 0 when the scene starts, 1 when the assembly works. */
  done: number;
  /** One line about the state of the job, for the HUD. */
  status: string;
  phase: string;
  fade: number;
  /** Sound events this frame: 0..1. */
  click: number;
  whirr: number;
}
export interface AssemblyScene {
  id: SceneId;
  group: Group;
  length: number;
  events: TakeEvent[];
  at(t: number): AssemblyFrame;
  /** Pose the meshes for time `t` (same clock as `at`). */
  show(t: number, left: MK4Hand): void;
}
