/**
 * TENDON LAB — timeline for authored two-hand takes (`rig_track.ts`).
 *
 * A Track is one hand's schedule: moves through control rigs, waits, and carries (moving rigidly with an object, so a
 * pad cannot slide on what it holds). Every move is given at least the time the MK-IV's slew limits need. Takes built
 * from tracks are pure functions of time.
 */
import { Quaternion, Vector3 } from 'three';
import { MK4_SLEW, type RigState } from './pose_slew';

/** x -> q x + p, in world space. */
export interface Rigid { q: Quaternion; p: Vector3 }
export type Curve = (u: number) => RigState;
export interface Seg { t0: number; t1: number; f: Curve }
export const ease = (u: number) => u * u * (3 - 2 * u);
export const v3 = (a: readonly number[]) => new Vector3(a[0], a[1], a[2]);
export const qOf = (a: readonly number[]) => new Quaternion(a[0], a[1], a[2], a[3]);
export const shift = (r: RigState, x: number, y: number, z: number): RigState => ({ ...r, pos: [r.pos[0] + x, r.pos[1] + y, r.pos[2] + z] });
export const about = (pivot: Vector3, axis: Vector3, ang: number): Rigid => {
  const q = new Quaternion().setFromAxisAngle(axis, ang);
  return { q, p: pivot.clone().sub(pivot.clone().applyQuaternion(q)) };
};
/** `about`, sliding a little as it opens: the far edge slips along the egg instead of being ground into it. */
export const hinged = (pivot: Vector3, axis: Vector3, ang: number, slide: Vector3): Rigid => {
  const m = about(pivot, axis, ang);
  m.p.addScaledVector(slide, Math.abs(ang));
  return m;
};
/** `b` after `a`. */
export const then = (a: Rigid, b: Rigid): Rigid => ({ q: b.q.clone().multiply(a.q), p: a.p.clone().applyQuaternion(b.q).add(b.p) });
export const moved = (r: RigState, m: Rigid): RigState => {
  const p = v3(r.pos).applyQuaternion(m.q).add(m.p), q = m.q.clone().multiply(qOf(r.quat));
  return { pos: [p.x, p.y, p.z], quat: [q.x, q.y, q.z, q.w], joints: r.joints };
};
/** Relaxed open hand the fingers pass through between grips, so they never sweep through each other or the egg. */
const RELAXED = [0, 0, 0.08, 1.9, 0.1, -0.45, -0.2, -0.16, -0.14, -0.3, -0.42, -0.28, 0.03, -0.38, -0.5, -0.3, 0.1, -0.52, -0.7, -0.42, 0.18, -0.64, -0.8, -0.48];
export const relaxed = (r: RigState, k = 1): RigState => ({ ...r, joints: r.joints.map((v, i) => v + (RELAXED[i] - v) * k) });
export function mix(a: RigState, b: RigState, k: number): RigState {
  const q = qOf(a.quat).slerp(qOf(b.quat), k);
  return {
    pos: [0, 1, 2].map((i) => a.pos[i] + (b.pos[i] - a.pos[i]) * k) as RigState['pos'],
    quat: [q.x, q.y, q.z, q.w],
    joints: a.joints.map((v, i) => v + (b.joints[i] - v) * k),
  };
}
/** Bezier through control rigs: leaves the first and reaches the last, rounding the ones in between. */
export function bezier(pts: RigState[], u: number): RigState {
  let p = pts;
  while (p.length > 1) p = p.slice(1).map((b, i) => mix(p[i], b, u));
  return p[0];
}
export const bezierV = (pts: Vector3[], u: number): Vector3 => {
  let p = pts;
  while (p.length > 1) p = p.slice(1).map((b, i) => p[i].clone().lerp(b, u));
  return p[0].clone();
};

/** Shortest duration that keeps a curve (already eased) inside the slew limits, with a margin. */
export function minDuration(f: Curve): number {
  const N = 48;
  let need = 0, a = f(0);
  for (let i = 1; i <= N; i++) {
    const b = f(i / N);
    const d = Math.hypot(b.pos[0] - a.pos[0], b.pos[1] - a.pos[1], b.pos[2] - a.pos[2]);
    const dot = Math.min(1, Math.abs(a.quat.reduce((s, q, k) => s + q * b.quat[k], 0)));
    const j = b.joints.reduce((m, v, k) => Math.max(m, Math.abs(v - a.joints[k])), 0);
    need = Math.max(need, (d * N) / MK4_SLEW.rootCmPerS, (2 * Math.acos(dot) * N) / MK4_SLEW.rootRadPerS, (j * N) / MK4_SLEW.jointRadPerS);
    a = b;
  }
  return need * 1.12;
}

export class Track {
  segs: Seg[] = [];
  t = 0;
  constructor(public rig: RigState) {}
  /** Play a rig curve as it is (the caller shapes its speed). */
  push(f: Curve, dur: number) {
    const d = Math.max(dur, minDuration(f));
    this.segs.push({ t0: this.t, t1: this.t + d, f });
    this.t += d;
    this.rig = f(1);
    return this;
  }
  /** Move through control rigs to the last one. */
  path(pts: RigState[], dur = 0) { const all = [this.rig, ...pts]; return this.push((u) => bezier(all, ease(u)), dur); }
  /** Move rigidly with an object (u is not eased here). */
  carry(m: (u: number) => Rigid, dur: number) { const g = this.rig; return this.push((u) => moved(g, m(u)), dur); }
  wait(dur: number) { if (dur > 0) { const r = this.rig; this.segs.push({ t0: this.t, t1: this.t + dur, f: () => r }); this.t += dur; } return this; }
  until(t: number) { return this.wait(t - this.t); }
  at(t: number): RigState {
    for (const s of this.segs) if (t < s.t1) return s.f(Math.max(0, (t - s.t0) / (s.t1 - s.t0)));
    return this.rig;
  }
}
