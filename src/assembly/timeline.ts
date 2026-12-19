/** Small shared pieces of the assembly schedules (`timeline.ts`). */
import type { RigState } from '../sim/pose_slew';
import { ramp, type TakeEvent } from '../sim/takes';

export const FADE_S = 0.45;
export const fadeAt = (t: number, length: number) => Math.min(ramp(0, FADE_S, t), 1 - ramp(length - FADE_S, length, t));
export const phaseOf = (events: TakeEvent[], t: number) => events.reduce((p, e) => (t >= e.t ? e.label : p), events[0].label);
export const rigOf = (r: { pos: number[]; quat: number[]; joints: number[] }): RigState =>
  ({ pos: r.pos as RigState['pos'], quat: r.quat as RigState['quat'], joints: r.joints });

/** Catmull-Rom weights of `n` evenly spaced keys at `u` in 0..1. */
export function keyWeights(u: number, n: number): number[] {
  const t = Math.max(0, Math.min(1, u)) * (n - 1), i = Math.min(n - 2, Math.floor(t)), f = t - i, w = Array<number>(n).fill(0);
  const add = (k: number, v: number) => { if (k < 0) { w[0] += 2 * v; w[1] -= v; } else if (k > n - 1) { w[n - 1] += 2 * v; w[n - 2] -= v; } else w[k] += v; };
  add(i - 1, (-f + 2 * f * f - f ** 3) / 2);
  add(i, (2 - 5 * f * f + 3 * f ** 3) / 2);
  add(i + 1, (f + 4 * f * f - 3 * f ** 3) / 2);
  add(i + 2, (-f * f + f ** 3) / 2);
  return w;
}
/** Fingers interpolated through solved keys that share one wrist pose. */
export const alongKeys = (keys: RigState[], u: number): RigState => {
  const w = keyWeights(u, keys.length);
  return { ...keys[0], joints: keys[0].joints.map((_, j) => keys.reduce((s, k, i) => s + w[i] * k.joints[j], 0)) };
};
