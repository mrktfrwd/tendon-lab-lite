/**
 * TENDON LAB — actuator slew limits for played motion (`pose_slew.ts`).
 *
 * The peel choreography solves each frame independently from a fixed seed. That keeps frozen frames exact, but when
 * the cycle plays, a phase change or an IK basin flip makes fingertips teleport (measured 8 Dec 2026: up to 8.3 cm in
 * one frame at the P1->P2 boundary). Real tendon actuators have finite speed. This limiter moves the rig from where
 * it was toward the newly solved pose at no more than a set joint speed and root speed per frame, so every
 * transition becomes a short, continuous reach.
 *
 * Pure (plain numbers in, plain numbers out) so it can be tested from Node.
 */
export interface RigState {
  /** Hand root position, cm. */
  pos: [number, number, number];
  /** Hand root orientation quaternion (x, y, z, w), unit length. */
  quat: [number, number, number, number];
  /** All joint angles in a fixed order, radians. */
  joints: number[];
}

export interface SlewLimits {
  jointRadPerS: number;
  rootCmPerS: number;
  rootRadPerS: number;
}

/** MK-IV figures for deliberate manipulation: ~260 deg/s finger joints, 22 cm/s and ~125 deg/s at the wrist mount. */
export const MK4_SLEW: SlewLimits = { jointRadPerS: 4.5, rootCmPerS: 22.0, rootRadPerS: 2.2 };

export function cloneRig(s: RigState): RigState {
  return { pos: [...s.pos], quat: [...s.quat], joints: [...s.joints] };
}

/**
 * Step `prev` toward `target` without exceeding the limits over `dt` seconds.
 * Returns the new state and whether any limit was active (the rig is still catching up).
 */
export function slewToward(prev: RigState, target: RigState, dt: number, lim: SlewLimits = MK4_SLEW): { state: RigState; limited: boolean } {
  let limited = false;
  const out = cloneRig(target);

  const maxJ = lim.jointRadPerS * dt;
  for (let i = 0; i < out.joints.length; i++) {
    const d = target.joints[i] - prev.joints[i];
    if (Math.abs(d) > maxJ) { out.joints[i] = prev.joints[i] + Math.sign(d) * maxJ; limited = true; }
  }

  const dx = target.pos[0] - prev.pos[0], dy = target.pos[1] - prev.pos[1], dz = target.pos[2] - prev.pos[2];
  const dist = Math.hypot(dx, dy, dz);
  const maxP = lim.rootCmPerS * dt;
  if (dist > maxP) {
    const k = maxP / dist;
    out.pos = [prev.pos[0] + dx * k, prev.pos[1] + dy * k, prev.pos[2] + dz * k];
    limited = true;
  }

  // Shortest-arc rotation from prev to target, clamped by angle.
  let [ax, ay, az, aw] = prev.quat;
  let [bx, by, bz, bw] = target.quat;
  let dotq = ax * bx + ay * by + az * bz + aw * bw;
  if (dotq < 0) { bx = -bx; by = -by; bz = -bz; bw = -bw; dotq = -dotq; }
  const ang = 2 * Math.acos(Math.min(1, dotq));
  const maxA = lim.rootRadPerS * dt;
  if (ang > maxA && ang > 1e-6) {
    const t = maxA / ang;
    const half = ang / 2, s = Math.sin(half);
    const wa = Math.sin((1 - t) * half) / s, wb = Math.sin(t * half) / s;
    const q: [number, number, number, number] = [ax * wa + bx * wb, ay * wa + by * wb, az * wa + bz * wb, aw * wa + bw * wb];
    const n = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
    out.quat = [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
    limited = true;
  } else {
    out.quat = [bx, by, bz, bw];
  }
  return { state: out, limited };
}
