/**
 * TENDON LAB — peel mechanics that are computed, not choreographed (`peel_mechanics.ts`).
 *
 * Two pieces, both pure (plain numbers, no three.js) and tested by `npm run test:mechanics`:
 *
 * 1. PEEL FRONT. Kendall's peel law with a rate-dependent adhesion energy, used as a cause instead of a readout:
 *      (F - F_bend) (1 - cos theta) / b  =  G_c0(pH) * (1 + (v / v_ref)^n)
 *    Given the tension actually transmitted to the shell tab and the angle it is pulled at, this yields the speed
 *    at which the delamination front advances (zero below threshold). The tension itself comes from membrane
 *    stretch and is capped by what the pinch can hold through friction, so a light pinch lets the tab slip.
 *
 * 2. GRASP FORCES. Given contact points, inward normals and friction coefficients on an object plus the external
 *    wrench on it (weight, and the peeling hand's pull), find contact forces inside their friction cones that
 *    balance it with the least total squeeze, subject to per-contact ceilings (bruise / fracture limits). This is
 *    what couples two hands: the holder's grip is whatever balances the peeler's pull, and when no admissible
 *    forces exist the grasp is reported as failing instead of being declared closed.
 *
 * Nothing in the lab's playing scenes calls this module: the peel you see is authored (peel_take.ts). It is the solver
 * core, published on its own so it can be read, tested and reused. Walkthrough: docs/EGG_PEELING.md.
 *
 * Units: cm, N, radians. Adhesion energy in J/m^2.
 */
import { exactCoulombFeasible } from './lp';
export interface V3 { x: number; y: number; z: number }

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const dot = (a: V3, b: V3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: V3, b: V3): V3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const sub = (a: V3, b: V3): V3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const add = (a: V3, b: V3): V3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const scale = (a: V3, k: number): V3 => ({ x: a.x * k, y: a.y * k, z: a.z * k });
const len = (a: V3) => Math.hypot(a.x, a.y, a.z);
const unit = (a: V3): V3 => { const l = len(a); return l > 1e-9 ? scale(a, 1 / l) : { x: 0, y: 1, z: 0 }; };

/* ------------------------------------------------------------------------------------------------------------ *
 * 1. Peel front
 * ------------------------------------------------------------------------------------------------------------ */
export const PEEL = {
  vRefCmS: 2.2,          // reference front speed in G_c(v)
  rateExp: 0.35,         // viscoelastic rate exponent
  bendN: 0.14,           // elastic bending work of the shell+membrane strip, as a force offset
  widthCm: 1.6,          // active strip width b
  membraneKNPerCm: 6.0,  // E*A/L for a 70 um x 1.6 cm x 1.5 cm collagen membrane strip at E = 8 MPa
  tabMu: 0.60,           // silicone pad on the shell/membrane tab (one face dry shell, one face damp membrane)
  maxFrontCmS: 9.0,      // membrane tears rather than delaminates beyond this
} as const;

/** Membrane-albumen adhesion energy at rest (J/m^2): ~3 for an aged / ice-bathed egg (pH 9.2), ~21.5 fresh (pH 7.6). */
export function adhesionGc0(pH: number): number {
  return 3.0 + clamp((9.2 - pH) / 1.6, 0, 1) * 18.5;
}

/**
 * Peel angle theta (0..pi) between the pulled strip and the still-bonded surface.
 * @param pullDir       unit direction the tab is being pulled
 * @param surfaceNormal unit outward normal at the front
 * @param intoBonded    unit in-surface direction from the peeled side toward the bonded side
 * 90 deg = straight off the surface, >90 deg = folded back over the peeled area (efficient), <90 deg = dragged
 * along the shell toward the bonded side (inefficient). Pushing into the surface returns 0: it cannot peel.
 */
export function peelAngleRad(pullDir: V3, surfaceNormal: V3, intoBonded: V3): number {
  const out = dot(pullDir, surfaceNormal);
  if (out <= 0) return 0;
  return Math.atan2(out, dot(pullDir, intoBonded));
}

/** Fold-back angle used when the ribbon wraps over the bare surface (a finite fold radius, not a perfect 180). */
export const WRAP_ANGLE_RAD = (165 * Math.PI) / 180;

/**
 * Peel angle at a front shard from positions alone: the tab runs from the shard to the fingertip, and "into
 * bonded" points away from the centroid of what is already peeled, within the shard's tangent plane.
 * On a convex egg a fingertip a centimetre or two back along the surface lies BELOW the shard's tangent plane;
 * if it is over the peeled side the ribbon simply wraps back over the bare albumen (WRAP_ANGLE_RAD). Only a tip on
 * the bonded side, or pressing in before anything is peeled, cannot peel (0).
 */
export function frontPeelAngleRad(shardPos: V3, normal: V3, tip: V3, peeledCentroid: V3 | null): number {
  const toTip = sub(tip, shardPos);
  const dLen = len(toTip);
  if (dLen < 1e-4) return 0;
  const d = scale(toTip, 1 / dLen);
  const out = dot(d, normal);
  if (!peeledCentroid) return out > 0 ? Math.PI / 2 : 0;
  let ib = sub(shardPos, peeledCentroid);
  ib = sub(ib, scale(normal, dot(ib, normal)));
  if (len(ib) < 1e-4) return out > 0 ? Math.PI / 2 : 0;
  ib = unit(ib);
  if (out > 0) return peelAngleRad(d, normal, ib);
  return dot(d, ib) < 0 ? WRAP_ANGLE_RAD : 0;
}

/** Tension needed to hold the front at rest on the verge of advancing. */
export function kendallThresholdN(gc0: number, thetaRad: number, widthCm: number = PEEL.widthCm): number {
  const k = 1 - Math.cos(thetaRad);
  if (k < 1e-4) return Infinity;
  return ((widthCm / 100) * gc0) / k + PEEL.bendN;
}

/** Steady front speed (cm/s) for a given transmitted tension; 0 below threshold. */
export function kendallFrontSpeedCmS(tensionN: number, gc0: number, thetaRad: number, widthCm: number = PEEL.widthCm): number {
  const k = 1 - Math.cos(thetaRad);
  if (k < 1e-4 || tensionN <= PEEL.bendN) return 0;
  const G = ((tensionN - PEEL.bendN) * k) / (widthCm / 100);      // energy release rate, J/m^2
  const ratio = G / gc0 - 1;
  if (ratio <= 0) return 0;
  return Math.min(PEEL.maxFrontCmS, PEEL.vRefCmS * Math.pow(ratio, 1 / PEEL.rateExp));
}

export interface TabPull {
  /** Tension actually transmitted to the front, N. */
  tensionN: number;
  /** Tension the stretched membrane asks for before the grip limit, N. */
  demandN: number;
  /** Most the pinch can transmit through friction on both faces of the tab, N. */
  gripLimitN: number;
  /** True when the demand exceeds the grip limit: the tab is sliding out of the fingers. */
  slipping: boolean;
}

/**
 * Tension in the tab from how far the pinch has been pulled beyond the free (already peeled) length, capped by
 * friction: two pad faces at `tabMu` under the pinch force.
 */
export function tabPull(stretchCm: number, pinchN: number): TabPull {
  const demandN = Math.max(0, stretchCm) * PEEL.membraneKNPerCm;
  const gripLimitN = 2 * PEEL.tabMu * Math.max(0, pinchN);
  return { tensionN: Math.min(demandN, gripLimitN), demandN, gripLimitN, slipping: demandN > gripLimitN + 1e-9 };
}

/* ------------------------------------------------------------------------------------------------------------ *
 * 2. Grasp force distribution
 * ------------------------------------------------------------------------------------------------------------ */
export interface GraspContact {
  name: string;
  /** Contact point, cm (same frame as `com`). */
  p: V3;
  /** Unit normal pointing INTO the object (the direction the contact can push). */
  n: V3;
  mu: number;
  /** Ceiling on normal force, N (bruise or fracture limit, or actuator limit). */
  maxN: number;
}

export interface GraspSolution {
  /** Force and torque balance achieved within tolerance, inside every friction cone and ceiling. */
  feasible: boolean;
  /** Unbalanced force on the object, N (what would accelerate it). */
  residualForce: V3;
  residualN: number;
  /** Unbalanced torque about the centre of mass, N*cm. */
  residualTorqueNcm: number;
  /** Normal force per contact, N (same order as the input). */
  normalN: number[];
  /** Tangential (friction) force magnitude per contact, N. */
  shearN: number[];
  /** Fraction of the friction cone used per contact (shear / (mu * normal)), 0..1. */
  coneUse: number[];
  /** Fraction of each contact's ceiling used. */
  ceilingUse: number[];
  totalSqueezeN: number;
}

/** Optional second check of a feasible answer with the exact linear program in lp.ts. Off by default. */
export const SOLVER = { exactCoulomb: false };

const TORQUE_LEN_CM = 2.5;     // torques are divided by this so they weigh like forces in the balance

/**
 * Distribute contact forces to balance `extForce` (N) applied at `extPoint` plus `weightN` acting down at `com`.
 * `safety` shrinks every friction coefficient (1.35 = keep 35% margin to slip).
 *
 * Method: each contact carries (normal, two tangential) components constrained to its friction cone
 * |f_t| <= (mu / safety) f_n and ceiling 0 <= f_n <= maxN. Minimise  1/2 |G f + w|^2 + eps * sum(f_n)  by
 * accelerated projected gradient (FISTA) with the exact second-order-cone projection per contact. The small
 * `eps` selects the lightest grip among all force sets that balance the wrench.
 * (A first version used friction-pyramid edges with coordinate descent; it stalled against the ceiling and
 * reported feasible wet grasps as failing.)
 */
export function solveGraspForces(
  contacts: GraspContact[],
  com: V3,
  weightN: number,
  extForce: V3 = { x: 0, y: 0, z: 0 },
  extPoint: V3 = com,
  safety = 1.35,
): GraspSolution {
  const C = contacts.length;
  const fExt = add(extForce, { x: 0, y: -weightN, z: 0 });
  const tExt = cross(sub(extPoint, com), extForce);
  const w = [fExt.x, fExt.y, fExt.z, tExt.x / TORQUE_LEN_CM, tExt.y / TORQUE_LEN_CM, tExt.z / TORQUE_LEN_CM];

  // Per contact: local frame (n, t1, t2) and the 6x3 block mapping (f_n, f_t1, f_t2) to the object wrench.
  const frames: { n: V3; t1: V3; t2: V3; m: number }[] = [];
  const G: number[][] = Array.from({ length: 6 }, () => new Array(C * 3).fill(0));
  let frob = 0;
  for (let i = 0; i < C; i++) {
    const c = contacts[i];
    const n = unit(c.n);
    const ref = Math.abs(n.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
    const t1 = unit(cross(n, ref)), t2 = cross(n, t1);
    frames.push({ n, t1, t2, m: c.mu / safety });
    const arm = sub(c.p, com);
    [n, t1, t2].forEach((d, k) => {
      const tq = cross(arm, d), j = i * 3 + k;
      const col = [d.x, d.y, d.z, tq.x / TORQUE_LEN_CM, tq.y / TORQUE_LEN_CM, tq.z / TORQUE_LEN_CM];
      for (let r = 0; r < 6; r++) { G[r][j] = col[r]; frob += col[r] * col[r]; }
    });
  }

  const eps = 0.001;
  const step = 1 / Math.max(1e-6, frob);
  const nv = C * 3;
  // Flat Float64 buffers, reused across iterations (the loop runs up to 4000 times per call and is called thousands
  // of times when a planner searches over grasps).
  const Gf = new Float64Array(6 * nv);
  for (let row = 0; row < 6; row++) for (let j = 0; j < nv; j++) Gf[row * nv + j] = G[row][j];
  let x = new Float64Array(nv), next = new Float64Array(nv);
  const y = new Float64Array(nv), rr = new Float64Array(6);
  let tk = 1;
  const residualInto = (v: Float64Array, r: Float64Array) => {
    for (let row = 0; row < 6; row++) { let a = w[row]; const o = row * nv; for (let j = 0; j < nv; j++) a += Gf[o + j] * v[j]; r[row] = a; }
    return r;
  };
  const residual = (v: Float64Array) => Array.from(residualInto(v, new Float64Array(6)));
  const project = (v: Float64Array) => {
    for (let i = 0; i < C; i++) {
      const m = frames[i].m, cap = contacts[i].maxN;
      let fn = v[i * 3]; const a = v[i * 3 + 1], b = v[i * 3 + 2];
      let tn = Math.hypot(a, b), k = 1;
      if (tn > m * fn) {
        if (m * tn <= -fn) { fn = 0; k = 0; tn = 0; }
        else { const s2 = (m * tn + fn) / (m * m + 1); k = tn > 1e-12 ? (m * s2) / tn : 0; fn = s2; tn = m * s2; }
      }
      if (fn > cap) { fn = cap; if (tn > m * cap) { k *= (m * cap) / tn; } }
      if (fn < 0) { fn = 0; k = 0; }
      v[i * 3] = fn; v[i * 3 + 1] = a * k; v[i * 3 + 2] = b * k;
    }
    return v;
  };
  for (let it = 0; it < 4000; it++) {
    const r = residualInto(y, rr);
    for (let j = 0; j < nv; j++) {
      let g = j % 3 === 0 ? eps : 0;
      for (let row = 0; row < 6; row++) g += Gf[row * nv + j] * r[row];
      next[j] = y[j] - step * g;
    }
    project(next);
    const tNext = (1 + Math.sqrt(1 + 4 * tk * tk)) / 2;
    let change = 0;
    for (let j = 0; j < nv; j++) { change = Math.max(change, Math.abs(next[j] - x[j])); y[j] = next[j] + ((tk - 1) / tNext) * (next[j] - x[j]); }
    const old = x; x = next; next = old; tk = tNext;
    if (change < 1e-9 && it > 50) break;
  }

  const r = residual(x);
  const normalN: number[] = [], shearN: number[] = [], coneUse: number[] = [], ceilingUse: number[] = [];
  let total = 0;
  for (let i = 0; i < C; i++) {
    const fn = x[i * 3], ft = Math.hypot(x[i * 3 + 1], x[i * 3 + 2]);
    normalN.push(fn); shearN.push(ft);
    coneUse.push(fn > 1e-6 ? clamp(ft / (contacts[i].mu * fn), 0, 1) : 0);
    ceilingUse.push(contacts[i].maxN > 0 ? fn / contacts[i].maxN : 0);
    total += fn;
  }
  const residualForce = { x: r[0], y: r[1], z: r[2] };
  const residualN = len(residualForce);
  const residualTorqueNcm = Math.hypot(r[3], r[4], r[5]) * TORQUE_LEN_CM;
  const load = Math.max(0.2, len(fExt));
  const tol = 0.03 * load + 0.01;
  let feasible = residualN < tol && residualTorqueNcm < tol * TORQUE_LEN_CM * 2;
  // SOLVER.exactCoulomb: exact Coulomb feasibility (32-edge inscribed friction pyramid solved by phase-1 simplex),
  // eliminating FISTA's optimistic `0.03 * load + 0.01 N` acceptance slack so `safety` is the real margin.
  if (SOLVER.exactCoulomb && feasible && (residualN > 1e-6 || residualTorqueNcm > 1e-6)) {
    feasible = exactCoulombFeasible(contacts, com, weightN, extForce, extPoint, safety).feasible;
  }
  return { feasible, residualForce, residualN, residualTorqueNcm, normalN, shearN, coneUse, ceilingUse, totalSqueezeN: total };
}
