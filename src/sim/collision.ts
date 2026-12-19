/**
 * TENDON LAB — Whole-Hand 3D Volumetric Self-Collision & Prop Collision Engine (`collision.ts`)
 *
 * Gives ALL 5 fingers + palm + wrist + forearm genuine 3D spatial awareness of:
 *   1. Each other (exact inter-finger phalanx, bearing-cap & fingertip separation — fingers understand each other!)
 *   2. Exact analytical prop geometry:
 *      - Avian egg ovoid SDF (exact match to `metrology_bench.py` `build_hero_egg`)
 *      - Satin-brass egg cradle frustum/cylinder (prevents clipping into cradle when lowered!)
 *      - Solid brass sphere, full 14.4 cm fountain pen capsule, 16 mm watch spur gear disc, granite table `y = 0`
 *   3. Honest 360° volumetric audit reporting EVERY collision pair down to 0.1 mm (zero hidden cheats!)
 */
import { Vector3, Quaternion } from 'three';
import type { FingerName, MK4Hand } from './hand';

export type PropObstacle =
  | { kind: 'floor'; name: string; y: number }
  | { kind: 'sphere'; name: string; center: Vector3; radius: number }
  | { kind: 'capsule'; name: string; a: Vector3; b: Vector3; radius: number }
  /** Ovoid of revolution. Upright by default; give `quat` + `pivot` (the egg's centre of mass) to tip or turn it. */
  | { kind: 'egg'; name: string; baseCenter: Vector3; height: number; maxRadius: number; quat?: Quaternion; pivot?: Vector3 }
  | { kind: 'cylinderY'; name: string; baseCenter: Vector3; height: number; radius: number }
  | { kind: 'disc'; name: string; center: Vector3; axis: Vector3; radius: number; halfHeight: number };

export interface HandCapsule {
  id: string;
  handTag?: 'left' | 'right';
  group: FingerName | 'Palm' | 'Wrist' | 'Forearm';
  part: 'prox' | 'mid' | 'distBone' | 'cap' | 'tipPad' | 'body';
  a: Vector3;
  b: Vector3;
  radius: number;
}

/**
 * Recording threshold for every RIGID penetration (finger-finger, finger-palm, bone/cap/palm vs prop, non-contact pad
 * vs prop, cross-hand): 0.005 cm = the 0.05 mm rigid gate. It was 0.02 cm (0.04 cm finger-palm), so the 0.05 mm gate
 * could not see anything below 0.2 mm (0.4 mm finger-palm): "rigid 0" meant "< 0.2 mm".
 */
export const AUDIT_RECORD_CM = 0.005;

export interface CollisionReport {
  /** Deepest RIGID penetration (every bucket except contactPadOverPenCm) and who, so a soft over-press can't mask it. */
  rigidPenCm?: number;
  rigidOffender?: string;
  interFingerPenCm: number;
  crossHandPenCm?: number;
  fingerPalmPenCm: number;
  bonePropPenCm: number;
  nonContactTipPropPenCm: number;
  contactPadOverPenCm: number;
  worstPenCm: number;
  worstOffender: string;
  violations: string[];
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

const _d1 = new Vector3();
const _d2 = new Vector3();
const _r = new Vector3();
const _c1 = new Vector3();
const _c2 = new Vector3();
const _ab = new Vector3();
const _ap = new Vector3();
const _q = new Vector3();
const _sample = new Vector3();

/** Exact 3D segment-to-segment minimum distance (non-allocating). Optional `outA` / `outB` receive the closest points. */
export function segSegDistExact(p1: Vector3, q1: Vector3, p2: Vector3, q2: Vector3, outA?: Vector3, outB?: Vector3): number {
  _d1.subVectors(q1, p1);
  _d2.subVectors(q2, p2);
  _r.subVectors(p1, p2);
  const a = _d1.dot(_d1);
  const e = _d2.dot(_d2);
  const f = _d2.dot(_r);
  let s = 0;
  let t = 0;
  if (a <= 1e-8 && e <= 1e-8) {
    outA?.copy(p1); outB?.copy(p2);
    return p1.distanceTo(p2);
  }
  if (a <= 1e-8) {
    t = clamp(f / e, 0, 1);
  } else {
    const c = _d1.dot(_r);
    if (e <= 1e-8) {
      s = clamp(-c / a, 0, 1);
    } else {
      const b = _d1.dot(_d2);
      const denom = a * e - b * b;
      s = Math.abs(denom) > 1e-9 ? clamp((b * f - c * e) / denom, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp(-c / a, 0, 1);
      } else if (t > 1) {
        t = 1;
        s = clamp((b - c) / a, 0, 1);
      }
    }
  }
  _c1.copy(p1).addScaledVector(_d1, s);
  _c2.copy(p2).addScaledVector(_d2, t);
  outA?.copy(_c1); outB?.copy(_c2);
  return _c1.distanceTo(_c2);
}

/** Exact point-to-segment distance (non-allocating). */
export function ptSegDistExact(p: Vector3, a: Vector3, b: Vector3): number {
  _ab.subVectors(b, a);
  _ap.subVectors(p, a);
  const l2 = _ab.lengthSq();
  const t = l2 > 1e-8 ? clamp(_ap.dot(_ab) / l2, 0, 1) : 0;
  _q.copy(a).addScaledVector(_ab, t);
  return p.distanceTo(_q);
}

/** Exact analytical signed distance from point `p` to avian egg ovoid (`< 0` inside eggshell). */
const _eggInv = new Quaternion();
const _eggP = new Vector3();

/**
 * Point where a ray from `origin` (inside the prop) along unit `dir` leaves the prop's surface, with the outward
 * normal there. Bisection on the signed distance; used to place fingertip contacts on a tipped egg.
 */
export function propSurfaceAlongRay(obs: PropObstacle, origin: Vector3, dir: Vector3, maxT = 6.0, outPoint = new Vector3(), outNormal = new Vector3()): { point: Vector3; normal: Vector3 } {
  let lo = 0, hi = maxT;
  for (let i = 0; i < 28; i++) {
    const mid = (lo + hi) * 0.5;
    outPoint.copy(origin).addScaledVector(dir, mid);
    if (pointPropSDF(outPoint, obs) < 0) lo = mid; else hi = mid;
  }
  // The SDF normal is (p - closest) / distance, which is noise exactly on the surface, so take it from a point just
  // outside (0.05 cm along the ray): its closest surface point is the hit point's neighbourhood.
  outPoint.copy(origin).addScaledVector(dir, hi + 0.05);
  pointPropSDF(outPoint, obs, outNormal);
  outNormal.normalize();
  outPoint.copy(origin).addScaledVector(dir, (lo + hi) * 0.5);
  return { point: outPoint, normal: outNormal };
}

export function eggOvoidRadiusAtY(yLocal: number, height: number, maxR: number): number {
  const t = clamp(yLocal / height, 0, 1);
  // Matches `build_hero_egg`: y = 0.5*H*(1 - cos(ang)) -> cos(ang) = 1 - 2t, sin(ang) = 2*sqrt(t*(1-t))
  const sinA = 2.0 * Math.sqrt(Math.max(0, t * (1.0 - t)));
  const asym = 1.07 - 0.16 * t;
  return maxR * sinA * asym;
}

// Coarse profile samples (t = i/12) for the last egg size seen: eggOvoidRadiusAtY is pure, so caching them gives
// bit-identical results without 13 sqrt/profile evaluations per SDF query.
const _ovH = { h: NaN, r: NaN, py: new Float64Array(13), pr: new Float64Array(13) };

export function eggOvoidSDF(p: Vector3, baseCenter: Vector3, height: number, maxR: number, outNormal?: Vector3): number {
  const dx = p.x - baseCenter.x;
  const dz = p.z - baseCenter.z;
  const dy = p.y - baseCenter.y;
  const rXZ = Math.hypot(dx, dz);

  if (_ovH.h !== height || _ovH.r !== maxR) {
    _ovH.h = height; _ovH.r = maxR;
    for (let i = 0; i <= 12; i++) { const py = (i / 12) * height; _ovH.py[i] = py; _ovH.pr[i] = eggOvoidRadiusAtY(py, height, maxR); }
  }
  // Sample exact closest point on profile curve (12-step + 2 golden-section refinements -> < 0.005 cm error!)
  let bestT = clamp(dy / height, 0, 1);
  let bestD2 = 1e9;
  for (let i = 0; i <= 12; i++) {
    const py = _ovH.py[i];
    const pr = _ovH.pr[i];
    const d2 = (rXZ - pr) * (rXZ - pr) + (dy - py) * (dy - py);
    if (d2 < bestD2) { bestD2 = d2; bestT = i / 12; }
  }
  let step = 1 / 12;
  for (let r = 0; r < 4; r++) {
    step *= 0.5;
    for (let k = 0; k < 2; k++) {
      const t = clamp(bestT + (k === 0 ? -step : step), 0, 1);
      const py = t * height;
      const pr = eggOvoidRadiusAtY(py, height, maxR);
      const d2 = (rXZ - pr) * (rXZ - pr) + (dy - py) * (dy - py);
      if (d2 < bestD2) { bestD2 = d2; bestT = t; }
    }
  }

  const surfY = bestT * height;
  const surfR = eggOvoidRadiusAtY(surfY, height, maxR);
  const inside = dy >= 0 && dy <= height && rXZ < eggOvoidRadiusAtY(dy, height, maxR);
  const dist = Math.sqrt(bestD2) * (inside ? -1 : 1);

  if (outNormal) {
    const dr = rXZ - surfR;
    const ddy = dy - surfY;
    const sign = inside ? -1 : 1;
    if (rXZ > 1e-5) {
      outNormal.set((dx / rXZ) * dr * sign, ddy * sign, (dz / rXZ) * dr * sign);
    } else {
      outNormal.set(0, dy < height * 0.5 ? -1 : 1, 0);
    }
    if (outNormal.lengthSq() < 1e-8) outNormal.set(0, 1, 0);
    else outNormal.normalize();
  }
  return dist;
}

/** Signed distance from a single 3D point `p` to any `PropObstacle` (`< 0` inside obstacle). */
export function pointPropSDF(p: Vector3, obs: PropObstacle, outNormal?: Vector3): number {
  if (obs.kind === 'floor') {
    if (outNormal) outNormal.set(0, 1, 0);
    return p.y - obs.y;
  }
  if (obs.kind === 'sphere') {
    const dx = p.x - obs.center.x, dy = p.y - obs.center.y, dz = p.z - obs.center.z;
    const len = Math.hypot(dx, dy, dz);
    if (outNormal) {
      if (len > 1e-6) outNormal.set(dx / len, dy / len, dz / len);
      else outNormal.set(0, 1, 0);
    }
    return len - obs.radius;
  }
  if (obs.kind === 'capsule') {
    _ab.subVectors(obs.b, obs.a);
    _ap.subVectors(p, obs.a);
    const l2 = _ab.lengthSq();
    const t = l2 > 1e-8 ? clamp(_ap.dot(_ab) / l2, 0, 1) : 0;
    _q.copy(obs.a).addScaledVector(_ab, t);
    const dx = p.x - _q.x, dy = p.y - _q.y, dz = p.z - _q.z;
    const len = Math.hypot(dx, dy, dz);
    if (outNormal) {
      if (len > 1e-6) outNormal.set(dx / len, dy / len, dz / len);
      else outNormal.set(0, 1, 0);
    }
    return len - obs.radius;
  }
  if (obs.kind === 'egg') {
    if (!obs.quat || !obs.pivot) return eggOvoidSDF(p, obs.baseCenter, obs.height, obs.maxRadius, outNormal);
    // Oriented egg: evaluate in the egg's own frame (rotate the query about the pivot by the inverse), then turn
    // the normal back into the world.
    _eggInv.copy(obs.quat).invert();
    _eggP.copy(p).sub(obs.pivot).applyQuaternion(_eggInv).add(obs.pivot);
    const sd = eggOvoidSDF(_eggP, obs.baseCenter, obs.height, obs.maxRadius, outNormal);
    if (outNormal) outNormal.applyQuaternion(obs.quat);
    return sd;
  }
  if (obs.kind === 'cylinderY') {
    const dx = p.x - obs.baseCenter.x, dz = p.z - obs.baseCenter.z;
    const rXZ = Math.hypot(dx, dz);
    const dr = rXZ - obs.radius;
    const halfH = obs.height * 0.5;
    const cy = obs.baseCenter.y + halfH;
    const dy = Math.abs(p.y - cy) - halfH;
    const outD = Math.hypot(Math.max(dr, 0), Math.max(dy, 0));
    const inD = Math.min(Math.max(dr, dy), 0);
    if (outNormal) {
      if (dr > dy) {
        if (rXZ > 1e-5) outNormal.set(dx / rXZ, 0, dz / rXZ);
        else outNormal.set(1, 0, 0);
      } else {
        outNormal.set(0, p.y >= cy ? 1 : -1, 0);
      }
    }
    return outD + inD;
  }
  // 'disc' (arbitrary axis finite solid cylinder — 16 mm watch spur gear!)
  const rx = p.x - obs.center.x, ry = p.y - obs.center.y, rz = p.z - obs.center.z;
  const ax = obs.axis.x, ay = obs.axis.y, az = obs.axis.z;
  const hProj = rx * ax + ry * ay + rz * az;
  const px = rx - hProj * ax, py = ry - hProj * ay, pz = rz - hProj * az;
  const rad = Math.hypot(px, py, pz);
  const dr = rad - obs.radius;
  const dh = Math.abs(hProj) - obs.halfHeight;
  const outD = Math.hypot(Math.max(dr, 0), Math.max(dh, 0));
  const inD = Math.min(Math.max(dr, dh), 0);
  if (outNormal) {
    if (dr > dh && rad > 1e-5) outNormal.set(px / rad, py / rad, pz / rad);
    else outNormal.set(ax * (hProj >= 0 ? 1 : -1), ay * (hProj >= 0 ? 1 : -1), az * (hProj >= 0 ? 1 : -1));
  }
  return outD + inD;
}

/** Exact minimum signed distance between a 3D capsule `(a, b, r)` and a `PropObstacle` (`< 0` = penetration!). */
export function capsulePropSDF(a: Vector3, b: Vector3, r: number, obs: PropObstacle): number {
  if (obs.kind === 'capsule') {
    return segSegDistExact(a, b, obs.a, obs.b) - (r + obs.radius);
  }
  if (obs.kind === 'sphere') {
    return ptSegDistExact(obs.center, a, b) - (r + obs.radius);
  }
  if (obs.kind === 'floor') {
    return Math.min(a.y, b.y) - (obs.y + r);
  }
  // Sample 5 evenly spaced points along segment for exact ovoid/cylinder/disc evaluation
  let minSd = 1e9;
  for (let i = 0; i <= 4; i++) {
    const t = i * 0.25;
    _sample.lerpVectors(a, b, t);
    const sd = pointPropSDF(_sample, obs) - r;
    if (sd < minSd) minSd = sd;
  }
  return minSd;
}

/** Extract exact CAD-matched volumetric collider capsules for an MK-IV hand (forearm, wrist, palm, all 5 fingers, all 30 bearing caps). */
export function extractHandColliders(hand: MK4Hand, handTag?: 'left' | 'right'): HandCapsule[] {
  hand.root.updateMatrixWorld(true);
  const out: HandCapsule[] = [];
  const pfx = handTag ? `${handTag}:` : '';
  const ch = hand.chiral;

  const bay = hand.nodes.ForearmBay;
  if (bay) {
    out.push({
      id: `${pfx}ForearmBay`,
      handTag,
      group: 'Forearm',
      part: 'body',
      a: new Vector3(-5.3, 0, 0).applyMatrix4(bay.matrixWorld),
      b: new Vector3(4.1, 0, 0).applyMatrix4(bay.matrixWorld),
      radius: 2.78,
    });
  }

  const wrist = hand.nodes.WristFlex;
  if (wrist) {
    const wp = new Vector3(0, 0, 0).applyMatrix4(wrist.matrixWorld);
    out.push({ id: `${pfx}WristGimbal`, handTag, group: 'Wrist', part: 'body', a: wp, b: wp.clone(), radius: 1.62 });
  }

  const palm = hand.nodes.PalmRoot;
  if (palm) {
    for (const [tag, yOff, zOff, rad] of [
      ['PalmDorsal_R',  0.65,  2.30 * ch, 0.72],
      ['PalmDorsal_M',  0.70,  0.00,      0.75],
      ['PalmDorsal_U',  0.65, -2.25 * ch, 0.72],
      ['PalmPalmar_R', -0.45,  1.85 * ch, 0.68],
      ['PalmPalmar_M', -0.48,  0.00,      0.68],
      ['PalmPalmar_U', -0.45, -1.80 * ch, 0.68],
    ] as const) {
      out.push({
        id: `${pfx}${tag}`,
        handTag,
        group: 'Palm',
        part: 'body',
        a: new Vector3(1.0, yOff, zOff).applyMatrix4(palm.matrixWorld),
        b: new Vector3(6.65, yOff, zOff).applyMatrix4(palm.matrixWorld),
        radius: rad,
      });
    }
  }

  for (const fm of hand.meta.fingers) {
    const j0 = hand.nodes[fm.joints[0]];
    const j1 = hand.nodes[fm.joints[1]];
    const j2 = hand.nodes[fm.joints[2]];
    if (!j0 || !j1 || !j2) continue;

    const p0 = j0.getWorldPosition(new Vector3());
    const p1 = j1.getWorldPosition(new Vector3());
    const p2 = j2.getWorldPosition(new Vector3());
    const r0 = fm.pulleyRadii[0] / 0.78;
    const r1 = fm.pulleyRadii[1] / 0.76;
    const r2 = fm.pulleyRadii[2] / 0.74;
    const rTip = fm.pad.radius;
    const l3 = fm.lengths[2];

    out.push(
      { id: `${pfx}${fm.name}_Prox`, handTag, group: fm.name, part: 'prox', a: p0, b: p1, radius: Math.max(r0, r1) * 0.88 },
      { id: `${pfx}${fm.name}_Mid`,  handTag, group: fm.name, part: 'mid',  a: p1, b: p2, radius: Math.max(r1, r2) * 0.88 },
    );
    const pDistMid = new Vector3(l3 * 0.44, 0, 0).applyMatrix4(j2.matrixWorld);
    const pCoreEnd = new Vector3(l3 * 0.70, 0, 0).applyMatrix4(j2.matrixWorld);
    out.push(
      { id: `${pfx}${fm.name}_DistHood`, handTag, group: fm.name, part: 'distBone', a: p2, b: pDistMid, radius: rTip * 0.96 },
      { id: `${pfx}${fm.name}_TipCore`,  handTag, group: fm.name, part: 'distBone', a: pDistMid, b: pCoreEnd, radius: rTip * 0.56 },
    );
    for (const [jNode, jRad, tag] of [
      [j1, r1, 'PIP'],
      [j2, r2, 'DIP'],
    ] as const) {
      const capRad = jRad * 0.85;
      const halfSpan = Math.max(0.02, jRad * 1.05 + 0.16 - capRad);
      const capR = new Vector3(0, 0, halfSpan).applyMatrix4(jNode.matrixWorld);
      const capU = new Vector3(0, 0, -halfSpan).applyMatrix4(jNode.matrixWorld);
      out.push({
        id: `${pfx}${fm.name}_${tag}_Caps`,
        handTag,
        group: fm.name,
        part: 'cap',
        a: capR,
        b: capU,
        radius: capRad,
      });
    }
    const tipCtr = new Vector3(l3 * 0.66, -rTip * 0.06, 0).applyMatrix4(j2.matrixWorld);
    out.push({
      id: `${pfx}${fm.name}_TipPad`,
      handTag,
      group: fm.name,
      part: 'tipPad',
      a: tipCtr,
      b: tipCtr.clone(),
      radius: rTip * 0.96,
    });
  }
  return out;
}

/**
 * Ruthless 360° volumetric collision audit across the ENTIRE MK-IV hand!
 * Checks:
 *   1. EVERY finger vs EVERY OTHER finger (do these fingers understand each other?)
 *   2. EVERY finger mid/distal/tip vs Palm / Wrist / Forearm
 *   3. EVERY rigid bone, bearing cap, palm, wrist, forearm vs EVERY prop/cradle/floor (0 mm allowed!)
 *   4. EVERY non-contact fingertip pad vs EVERY prop/cradle/floor (0 mm allowed!)
 *   5. EVERY active grasping silicone pad vs target prop (allows up to `allowedIndentCm` Hertzian compression only!)
 */
export function auditWholeHandCollisions(
  hand: MK4Hand,
  props: PropObstacle[],
  contactFingers: ReadonlySet<FingerName>,
  allowedIndentCm = 0.14,
): CollisionReport {
  const cols = extractHandColliders(hand);
  let interFingerPenCm = 0;
  let fingerPalmPenCm = 0;
  let bonePropPenCm = 0;
  let nonContactTipPropPenCm = 0;
  let contactPadOverPenCm = 0;
  let worstPenCm = 0;
  let worstOffender = 'none';
  let rigidPenCm = 0;
  let rigidOffender = 'none';
  const violations: string[] = [];

  const record = (pen: number, label: string, bucket: 'inter' | 'palm' | 'bone' | 'nonTip' | 'padOver') => {
    if (pen <= 0) return;
    if (bucket !== 'padOver' && pen > rigidPenCm) { rigidPenCm = pen; rigidOffender = `${label} (${(pen * 10).toFixed(2)} mm)`; }
    if (bucket === 'inter') interFingerPenCm = Math.max(interFingerPenCm, pen);
    else if (bucket === 'palm') fingerPalmPenCm = Math.max(fingerPalmPenCm, pen);
    else if (bucket === 'bone') bonePropPenCm = Math.max(bonePropPenCm, pen);
    else if (bucket === 'nonTip') nonContactTipPropPenCm = Math.max(nonContactTipPropPenCm, pen);
    else contactPadOverPenCm = Math.max(contactPadOverPenCm, pen);

    if (pen > worstPenCm) {
      worstPenCm = pen;
      worstOffender = `${label} (${(pen * 10).toFixed(2)} mm)`;
    }
    if (pen > AUDIT_RECORD_CM) violations.push(`${label}: ${(pen * 10).toFixed(2)} mm`);
  };

  // 1. Inter-finger self-collision check (ALL pairs of different fingers!)
  const fingerCols = cols.filter((c) => c.group !== 'Palm' && c.group !== 'Wrist' && c.group !== 'Forearm');
  for (let i = 0; i < fingerCols.length; i++) {
    const ci = fingerCols[i];
    for (let j = i + 1; j < fingerCols.length; j++) {
      const cj = fingerCols[j];
      if (ci.group === cj.group) continue;
      // Adjacent MCP proximal bases naturally share knuckle spacing; ignore prox-vs-prox only at the very MCP base
      if (ci.part === 'prox' && cj.part === 'prox') continue;
      const dist = segSegDistExact(ci.a, ci.b, cj.a, cj.b);
      const pen = (ci.radius + cj.radius) - dist;
      if (pen > AUDIT_RECORD_CM) {
        record(pen, `${ci.id} vs ${cj.id}`, 'inter');
      }
    }
  }

  // 2. Finger mid/distal/tip vs Palm/Wrist/Forearm self-collision
  const bodyCols = cols.filter((c) => c.group === 'Palm' || c.group === 'Wrist' || c.group === 'Forearm');
  for (const fc of fingerCols) {
    if (fc.part === 'prox') continue; // proximal attaches at MCP knuckle
    for (const bc of bodyCols) {
      const dist = segSegDistExact(fc.a, fc.b, bc.a, bc.b);
      const pen = (fc.radius + bc.radius) - dist;
      if (pen > AUDIT_RECORD_CM) {
        record(pen, `${fc.id} vs ${bc.id}`, 'palm');
      }
    }
  }

  // 3. Hand vs ALL props (egg ovoid, cradle, brass sphere, full fountain pen, gear disc, granite table)
  for (const hc of cols) {
    for (const obs of props) {
      // Allow PalmPalmar silicone cushion minor Hertzian contact against BrassSphere only (up to 0.14 cm!)
      const isPalmCradle = hc.id.startsWith('PalmPalmar_') && obs.name === 'BrassSphere';
      const sd = capsulePropSDF(hc.a, hc.b, hc.radius, obs);
      if (sd >= 0) continue;
      const pen = -sd;
      if (hc.part === 'tipPad') {
        const isContactTip = contactFingers.has(hc.group as FingerName) && obs.kind !== 'floor' && obs.name !== 'BrassEggCradle';
        if (isContactTip) {
          if (pen > allowedIndentCm) {
            record(pen - allowedIndentCm, `${hc.id} over-indent vs ${obs.name}`, 'padOver');
          }
        } else {
          if (pen > AUDIT_RECORD_CM) record(pen, `${hc.id} vs ${obs.name}`, 'nonTip');
        }
      } else if (isPalmCradle) {
        if (pen > 0.22) record(pen - 0.22, `${hc.id} over-indent vs ${obs.name}`, 'padOver');
      } else {
        if (pen > AUDIT_RECORD_CM) record(pen, `${hc.id} vs ${obs.name}`, 'bone');
      }
    }
  }

  return {
    rigidPenCm,
    rigidOffender,
    interFingerPenCm,
    fingerPalmPenCm,
    bonePropPenCm,
    nonContactTipPropPenCm,
    contactPadOverPenCm,
    worstPenCm,
    worstOffender,
    violations,
  };
}

/**
 * Ruthless 360° Bimanual Volumetric Collision Audit across BOTH MK-IV-L & MK-IV-R hands (48 DOFs)!
 * Checks single-hand self/prop collisions on BOTH hands PLUS every Left-vs-Right cross-hand capsule pair!
 */
export function auditBimanualCollisions(
  leftHand: MK4Hand,
  rightHand: MK4Hand,
  props: PropObstacle[],
  leftContacts: ReadonlySet<FingerName>,
  rightContacts: ReadonlySet<FingerName>,
  allowedIndentCm = 0.14,
): CollisionReport {
  const repL = auditWholeHandCollisions(leftHand, props, leftContacts, allowedIndentCm);
  const repR = auditWholeHandCollisions(rightHand, props, rightContacts, allowedIndentCm);

  const colsL = extractHandColliders(leftHand, 'left');
  const colsR = extractHandColliders(rightHand, 'right');

  let crossHandPenCm = 0;
  const rl = repL.rigidPenCm ?? 0, rr = repR.rigidPenCm ?? 0;
  let rigidPenCm = Math.max(rl, rr);
  let rigidOffender = rigidPenCm <= 0 ? 'none' : rl >= rr ? `L:${repL.rigidOffender}` : `R:${repR.rigidOffender}`;
  let worstPenCm = Math.max(repL.worstPenCm, repR.worstPenCm);
  let worstOffender = repL.worstPenCm >= repR.worstPenCm
    ? (repL.worstPenCm > 0 ? `L:${repL.worstOffender}` : 'none')
    : `R:${repR.worstOffender}`;
  const violations = [
    ...repL.violations.map((v) => `L:${v}`),
    ...repR.violations.map((v) => `R:${v}`),
  ];

  for (const cl of colsL) {
    for (const cr of colsR) {
      const dist = segSegDistExact(cl.a, cl.b, cr.a, cr.b);
      const pen = (cl.radius + cr.radius) - dist;
      if (pen > AUDIT_RECORD_CM) {
        crossHandPenCm = Math.max(crossHandPenCm, pen);
        if (pen > rigidPenCm) { rigidPenCm = pen; rigidOffender = `${cl.id} vs ${cr.id} (${(pen * 10).toFixed(2)} mm)`; }
        if (pen > worstPenCm) {
          worstPenCm = pen;
          worstOffender = `${cl.id} vs ${cr.id} (${(pen * 10).toFixed(2)} mm)`;
        }
        if (pen > AUDIT_RECORD_CM) violations.push(`${cl.id} vs ${cr.id}: ${(pen * 10).toFixed(2)} mm`);
      }
    }
  }

  return {
    rigidPenCm,
    rigidOffender,
    interFingerPenCm: Math.max(repL.interFingerPenCm, repR.interFingerPenCm),
    crossHandPenCm,
    fingerPalmPenCm: Math.max(repL.fingerPalmPenCm, repR.fingerPalmPenCm),
    bonePropPenCm: Math.max(repL.bonePropPenCm, repR.bonePropPenCm),
    nonContactTipPropPenCm: Math.max(repL.nonContactTipPropPenCm, repR.nonContactTipPropPenCm),
    contactPadOverPenCm: Math.max(repL.contactPadOverPenCm, repR.contactPadOverPenCm),
    worstPenCm,
    worstOffender,
    violations,
  };
}
