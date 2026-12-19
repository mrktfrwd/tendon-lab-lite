/**
 * TENDON LAB — Whole-Hand Inter-Finger-Aware 3D Biomechanics Solver (`finger_ik.ts`)
 *
 * Upgrades every finger so ALL 5 fingers understand:
 *   1. EACH OTHER (live inter-finger capsule & bearing-cap repulsion — zero finger-on-finger clipping!)
 *   2. THE PALM, WRIST & FOREARM (zero self-clipping into palm chassis/pad!)
 *   3. EXACT ANALYTICAL PROPS (avian egg ovoid SDF, brass cradle, brass sphere, full 14.4 cm pen capsule,
 *      16 mm watch gear disc, granite table y=0) across proximal, middle, distal titanium hood, inner core,
 *      outer ±Z bearing caps, AND outer silicone dome!
 *   4. UNUSED FINGER PROTECTION: non-grasping fingers actively avoid eggs, cradles, pens, balls, gears & floor!
 */
import { Vector3 } from 'three';
import {
  capsulePropSDF, extractHandColliders, pointPropSDF, segSegDistExact,
  type HandCapsule, type PropObstacle,
} from './collision';
import { ANAT_LIMITS, type FingerName, type MK4Hand } from './hand';

export type Obstacle3D =
  | { kind: 'sphere'; center: Vector3; radius: number }
  | { kind: 'capsule'; a: Vector3; b: Vector3; radius: number }
  | { kind: 'floor'; y: number }
  | PropObstacle;

export interface SmartFingerGoal {
  finger: FingerName;
  /** Optional 3D target for silicone tip apex; omit for unused fingers that only need to avoid obstacles & peers! */
  targetPosW?: Vector3;
  targetNormalW?: Vector3;
  normalWeight?: number;
  /** Preferred relaxed joint angles (used as gentle spring attractor when targetPosW is omitted!) */
  restPose?: number[];
  obstacles?: Obstacle3D[];
  /** Peer capsules of the OTHER 4 fingers + palm body so fingers understand each other! */
  peerCapsules?: HandCapsule[];
  /** Whether this finger's silicone tip pad is intentionally touching `targetPropName` (allows Hertzian compression only on that prop!) */
  targetPropName?: string;
  /** Target silicone dome center (`_tipCtr`) instead of palmar apex (for lateral cradle support like Middle on a fountain pen!) */
  useDomeCenter?: boolean;
  /** Target translucent synthetic sapphire dorsal micro-nail wedge lip (`getNailEdgeWorld` + `getNailForwardWorld`)! */
  useNailEdge?: boolean;
  boneMarginCm?: number;
  iters?: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

const _tip = new Vector3();
const _nrm = new Vector3();
const _p0 = new Vector3();
const _p1 = new Vector3();
const _p2 = new Vector3();
const _pDistMid = new Vector3();
const _pCoreEnd = new Vector3();
const _tipCtr = new Vector3();
const _cap1R = new Vector3();
const _cap1U = new Vector3();
const _cap2R = new Vector3();
const _cap2U = new Vector3();
const _fc = new Vector3();
const _fPts = [_p0, _p1, _p2, _pDistMid, _pCoreEnd, _tipCtr, _cap1R, _cap1U, _cap2R, _cap2U];

function toPropObstacle(obs: Obstacle3D): PropObstacle {
  if ('name' in obs) return obs;
  if (obs.kind === 'floor') return { kind: 'floor', name: 'GraniteFloor', y: obs.y };
  if (obs.kind === 'sphere') return { kind: 'sphere', name: 'SphereObs', center: obs.center, radius: obs.radius };
  return { kind: 'capsule', name: 'CapsuleObs', a: obs.a, b: obs.b, radius: obs.radius };
}

/**
 * Evaluate full 3D volumetric barrier penalty for ONE finger against:
 *   - All prop obstacles (proximal, middle, distal titanium hood, inner TipCore, ±Z PIP/DIP bearing caps, AND outer tip pad!)
 *   - All peer finger capsules + palm body (inter-finger self-awareness!)
 */
export function evalFullFingerPenalty(
  hand: MK4Hand,
  finger: FingerName,
  obstacles: PropObstacle[],
  peers: HandCapsule[],
  targetPropName: string | undefined,
  margin: number,
): number {
  const fm = hand.meta.fingers.find((f) => f.name === finger);
  if (!fm) return 0;
  const j0 = hand.nodes[fm.joints[0]];
  const j1 = hand.nodes[fm.joints[1]];
  const j2 = hand.nodes[fm.joints[2]];
  if (!j0 || !j1 || !j2) return 0;

  j0.getWorldPosition(_p0);
  j1.getWorldPosition(_p1);
  j2.getWorldPosition(_p2);

  const r0 = fm.pulleyRadii[0] / 0.78;
  const r1 = fm.pulleyRadii[1] / 0.76;
  const r2 = fm.pulleyRadii[2] / 0.74;
  const rTip = fm.pad.radius;
  const l3 = fm.lengths[2];

  _pDistMid.set(l3 * 0.44, 0, 0).applyMatrix4(j2.matrixWorld);
  _pCoreEnd.set(l3 * 0.70, 0, 0).applyMatrix4(j2.matrixWorld);
  _tipCtr.set(l3 * 0.66, -rTip * 0.06, 0).applyMatrix4(j2.matrixWorld);

  // Exact lateral ±Z outer anodized bearing cap envelopes (matching CAD flat-disc half-extent `jRad*1.05 + 0.16`)
  const rCap1Base = r1 * 0.85;
  const rCap2Base = r2 * 0.85;
  const span1 = Math.max(0.02, r1 * 1.05 + 0.16 - rCap1Base);
  const span2 = Math.max(0.02, r2 * 1.05 + 0.16 - rCap2Base);
  _cap1R.set(0, 0, span1).applyMatrix4(j1.matrixWorld);
  _cap1U.set(0, 0, -span1).applyMatrix4(j1.matrixWorld);
  _cap2R.set(0, 0, span2).applyMatrix4(j2.matrixWorld);
  _cap2U.set(0, 0, -span2).applyMatrix4(j2.matrixWorld);

  const rProx = Math.max(r0, r1) * 0.90 + margin;
  const rMid = Math.max(r1, r2) * 0.90 + margin;
  const rHood = rTip * 0.98 + margin;
  const rCore = rTip * 0.60 + margin * 0.5;
  const rCap1 = rCap1Base + margin * 0.6;
  const rCap2 = rCap2Base + margin * 0.6;
  const rPad = rTip * 0.98 + margin * 0.5;

  let pen = 0;

  // 1. Prop / Cradle / Floor volumetric avoidance across EVERY segment of this finger!
  for (const obs of obstacles) {
    const isTargetProp = targetPropName !== undefined && obs.name === targetPropName;
    const dProx = capsulePropSDF(_p0, _p1, rProx, obs);
    const dMid = capsulePropSDF(_p1, _p2, rMid, obs);
    const dHood = capsulePropSDF(_p2, _pDistMid, rHood, obs);
    const dCore = capsulePropSDF(_pDistMid, _pCoreEnd, rCore, obs);
    const dCap1 = capsulePropSDF(_cap1R, _cap1U, rCap1, obs);
    const dCap2 = capsulePropSDF(_cap2R, _cap2U, rCap2, obs);

    if (dProx < 0) pen += 42 * dProx * dProx;
    if (dMid < 0) pen += 48 * dMid * dMid;
    if (dHood < 0) pen += 56 * dHood * dHood;
    if (dCore < 0) pen += 68 * dCore * dCore;
    if (dCap1 < 0) pen += 50 * dCap1 * dCap1;
    if (dCap2 < 0) pen += 60 * dCap2 * dCap2;

    // Outer silicone pad: if NOT intentionally pinching this prop, strictly forbid ANY penetration!
    // If pinching this prop, strictly forbid indenting deeper than 0.11 cm (Hertzian compliance limit)!
    const dTip = pointPropSDF(_tipCtr, obs) - (isTargetProp ? (rTip * 0.96 - 0.11) : rPad);
    if (dTip < 0) pen += (isTargetProp ? 55 : 72) * dTip * dTip;
  }

  // 2. Inter-finger, Palm & Cross-Hand self-collision avoidance (fingers genuinely understand BOTH hands!)
  // Broad phase: every finger segment below lies inside the sphere (_fc, rF) around its end points, and a peer
  // segment inside (its midpoint, half length). The exact segment distance is at least the gap between the two
  // spheres, so a peer further than the largest clearance threshold cannot add a term (terms only add when
  // negative): skipping it leaves `pen` bit-identical. The 1e-6 cm slack covers rounding in the bound itself.
  _fc.copy(_p0).add(_pCoreEnd).multiplyScalar(0.5);
  let rF = 0;
  for (let k = 0; k < _fPts.length; k++) rF = Math.max(rF, _fc.distanceTo(_fPts[k]));
  const rSegMax = Math.max(rMid, rHood, rCap2, rTip * 0.96, rCap1, rProx);
  for (const peer of peers) {
    if (peer.handTag === hand.side && peer.group === finger) continue;
    if (!peer.handTag && peer.group === finger) continue;
    const isOtherHand = peer.handTag !== undefined && peer.handTag !== hand.side;
    const isBody = peer.group === 'Palm' || peer.group === 'Wrist' || peer.group === 'Forearm';
    const minGap = isOtherHand ? 0.08 : (isBody ? 0.04 : 0.06);
    {
      const ax = peer.a.x, ay = peer.a.y, az = peer.a.z, bx = peer.b.x, by = peer.b.y, bz = peer.b.z;
      const mx = (ax + bx) * 0.5 - _fc.x, my = (ay + by) * 0.5 - _fc.y, mz = (az + bz) * 0.5 - _fc.z;
      const half = 0.5 * Math.sqrt((bx - ax) * (bx - ax) + (by - ay) * (by - ay) + (bz - az) * (bz - az));
      if (Math.sqrt(mx * mx + my * my + mz * mz) - rF - half > rSegMax + peer.radius + minGap + 1e-6) continue;
    }

    const dMidP = segSegDistExact(_p1, _p2, peer.a, peer.b) - (rMid + peer.radius + minGap);
    const dDistP = segSegDistExact(_p2, _pCoreEnd, peer.a, peer.b) - (rHood + peer.radius + minGap);
    const dCap2P = segSegDistExact(_cap2R, _cap2U, peer.a, peer.b) - (rCap2 + peer.radius + minGap);
    const dTipP = segSegDistExact(_tipCtr, _tipCtr, peer.a, peer.b) - (rTip * 0.96 + peer.radius + minGap);

    if (dMidP < 0) pen += 52 * dMidP * dMidP;
    if (dDistP < 0) pen += 64 * dDistP * dDistP;
    if (dCap2P < 0) pen += 58 * dCap2P * dCap2P;
    if (dTipP < 0) pen += 75 * dTipP * dTipP;

    // PIP bearing caps against any other finger, its proximal phalanx included (the audit checks cap vs prox; only
    // prox vs prox at the shared knuckle line is exempt). Leaving the neighbour's proximal phalanx out let a finger
    // sweep its PIP cap straight through it.
    if (isOtherHand || !isBody) {
      const dCap1P = segSegDistExact(_cap1R, _cap1U, peer.a, peer.b) - (rCap1 + peer.radius + minGap);
      if (dCap1P < 0) pen += 46 * dCap1P * dCap1P;
    }
    // This finger's own proximal phalanx against the other fingers' middle/distal segments and caps (and anything on
    // the other hand). Previously the proximal phalanx was never checked against peers at all, so e.g. Middle_Prox
    // could pass through Ring_PIP_Caps without any cost while the audit flagged it.
    if (isOtherHand || (!isBody && peer.part !== 'prox')) {
      const dProxP = segSegDistExact(_p0, _p1, peer.a, peer.b) - (rProx + peer.radius + minGap);
      if (dProxP < 0) pen += 44 * dProxP * dProxP;
    }
  }

  return pen;
}

/**
 * Intelligent 3D Finger & Thumb Biomechanics Solver with full inter-finger + prop + palm self-awareness.
 */
export function solveSmartFinger(hand: MK4Hand, goal: SmartFingerGoal): number {
  const {
    finger,
    targetPosW,
    targetNormalW,
    normalWeight = 0.42,
    restPose,
    obstacles = [],
    peerCapsules = [],
    targetPropName,
    useDomeCenter = false,
    useNailEdge = false,
    boneMarginCm = 0.08,
    iters = 28,
  } = goal;

  const propObs = obstacles.map(toPropObstacle);
  const isThumb = finger === 'Thumb';
  const ch = hand.chiral;
  const key = finger.toLowerCase() as 'thumb' | 'index' | 'middle' | 'ring' | 'little';
  const arr = hand.pose[key] as number[];
  const lims = isThumb ? ANAT_LIMITS.thumb : ANAT_LIMITS.finger;
  const baseNode = hand.nodes[isThumb ? 'Thumb_CMC' : `${finger}_MCP`];
  const fm = hand.meta.fingers.find((f) => f.name === finger);
  const distNode = fm ? hand.nodes[fm.joints[2]] : undefined;
  if (!baseNode) return 999;

  const getEvalPoint = (out: Vector3) => {
    if (useNailEdge) return hand.getNailEdgeWorld(finger, out);
    if (useDomeCenter && fm && distNode) {
      return out.set(fm.lengths[2] * 0.66, -fm.pad.radius * 0.06, 0).applyMatrix4(distNode.matrixWorld);
    }
    return hand.getTipApexWorld(finger, out);
  };

  // Inside evalCost the matrices are current (root updated once below, then syncSingleFinger updates this finger's
  // subtree), so skip the getters' whole-hand updateMatrixWorld: identical values, a fraction of the cost.
  const F = hand.fast;
  const evalPointFast = (out: Vector3) => {
    if (useNailEdge) return F.nailEdge(finger, out);
    if (useDomeCenter && fm && distNode) {
      return out.set(fm.lengths[2] * 0.66, -fm.pad.radius * 0.06, 0).applyMatrix4(distNode.matrixWorld);
    }
    return F.tipApex(finger, out);
  };
  const evalNormalFast = (out: Vector3) => (useNailEdge ? F.nailForward(finger, out) : F.tipNormal(finger, out));

  const rest = restPose ? [...restPose] : [...arr];

  const syncSingleFinger = () => {
    if (isThumb) {
      baseNode.rotation.order = 'ZYX';
      baseNode.rotation.set(arr[0] * ch, arr[1] * ch, arr[2]);
      const mcp = hand.nodes.Thumb_MCP;
      const ip = hand.nodes.Thumb_IP;
      if (mcp) mcp.rotation.z = arr[3];
      if (ip) ip.rotation.z = arr[4];
    } else {
      const flexFrac = clamp(-arr[1] / 1.54, 0, 1);
      const maxAbd = 0.26 * (1.0 - 0.42 * flexFrac);
      arr[0] = clamp(arr[0], -maxAbd, maxAbd);
      baseNode.rotation.order = 'YZX';
      baseNode.rotation.set(0, arr[0] * ch, arr[1]);
      const pip = hand.nodes[`${finger}_PIP`];
      const dip = hand.nodes[`${finger}_DIP`];
      if (pip) pip.rotation.z = arr[2];
      if (dip) dip.rotation.z = arr[3];
    }
    baseNode.updateMatrixWorld(true);
  };

  hand.root.updateMatrixWorld(true);

  const evalCost = () => {
    syncSingleFinger();
    let cost = 0;
    if (targetPosW) {
      evalPointFast(_tip);
      cost += _tip.distanceToSquared(targetPosW);
      if (targetNormalW) {
        evalNormalFast(_nrm);
        const nd = 1.0 - _nrm.dot(targetNormalW);
        cost += normalWeight * nd * nd;
      }
    } else {
      // Unused finger mode: stay near ergonomic rest pose unless repelled by prop / floor / peer finger!
      for (let d = 0; d < arr.length; d++) {
        const dq = arr[d] - rest[d];
        cost += 0.14 * dq * dq;
      }
    }
    if (!isThumb) {
      const syn = arr[3] - arr[2] * 0.64;
      cost += 0.022 * syn * syn;
      const arch = Math.max(0, arr[2] + 0.16);
      cost += 0.035 * arch * arch;
    }
    if (propObs.length || peerCapsules.length) {
      cost += evalFullFingerPenalty(hand, finger, propObs, peerCapsules, targetPropName, boneMarginCm);
    }
    return cost;
  };

  const eps = 0.012;
  let curCost = evalCost();
  for (let it = 0; it < iters && curCost > 0.0004; it++) {
    let improved = false;
    for (let d = 0; d < arr.length; d++) {
      const q0 = arr[d];
      const [lo, hi] = lims[d];
      const qP = clamp(q0 + eps, lo, hi);
      const qM = clamp(q0 - eps, lo, hi);
      if (qP === qM) continue;
      arr[d] = qP;
      const cP = evalCost();
      arr[d] = qM;
      const cM = evalCost();
      const grad = (cP - cM) / (qP - qM);
      const curv = Math.max(0.28, (cP + cM - 2 * curCost) / (eps * eps));
      const step = clamp(-grad / (curv + 0.85), -0.16, 0.16);
      arr[d] = clamp(q0 + step, lo, hi);
      const cNext = evalCost();
      if (cNext < curCost) {
        curCost = cNext;
        improved = true;
      } else {
        arr[d] = q0;
      }
    }
    if (!improved) break;
  }

  hand.applyPose(hand.pose);
  hand.root.updateMatrixWorld(true);
  return targetPosW ? getEvalPoint(_tip).distanceTo(targetPosW) : 0;
}

/**
 * Coordinated Whole-Hand Inter-Finger-Aware Grasp Solver!
 * Runs multi-pass Gauss-Seidel across ALL 5 fingers (both active grasping fingers AND unused fingers),
 * refreshing live peer-finger capsules between every finger solve so fingers genuinely understand each other
 * and NEVER clip into props, cradles, floor, palm, or neighboring fingers!
 */
export function solveWholeHandGrasp(
  hand: MK4Hand,
  goals: Partial<Record<FingerName, Omit<SmartFingerGoal, 'finger' | 'obstacles' | 'peerCapsules'>>>,
  obstacles: PropObstacle[],
  passes = 2,
  extraPeers: HandCapsule[] = [],
): Record<FingerName, number> {
  const order: FingerName[] = ['Thumb', 'Index', 'Middle', 'Ring', 'Little'];
  const errs: Record<FingerName, number> = { Thumb: 0, Index: 0, Middle: 0, Ring: 0, Little: 0 };

  for (let p = 0; p < passes; p++) {
    for (const fn of order) {
      const peers = extraPeers.length
        ? [...extractHandColliders(hand, hand.side), ...extraPeers]
        : extractHandColliders(hand, hand.side);
      const g = goals[fn];
      errs[fn] = solveSmartFinger(hand, {
        finger: fn,
        targetPosW: g?.targetPosW,
        targetNormalW: g?.targetNormalW,
        normalWeight: g?.normalWeight ?? 0.42,
        restPose: g?.restPose,
        targetPropName: g?.targetPropName,
        useDomeCenter: g?.useDomeCenter,
        useNailEdge: g?.useNailEdge,
        boneMarginCm: g?.boneMarginCm ?? 0.08,
        iters: g?.iters ?? (g?.targetPosW ? 26 : 18),
        obstacles,
        peerCapsules: peers,
      });
    }
  }
  return errs;
}

/**
 * Hard whole-hand rigid-body push-out guard:
 * If the user lowers or moves `hand.root` so the Palm, Wrist, Forearm, or rigid finger bones would penetrate
 * an obstacle (egg ovoid, brass cradle, granite table), smoothly pushes `hand.root` out along the obstacle normal!
 */
export function resolveHandBodyCollision(
  hand: MK4Hand,
  obstacles: PropObstacle[],
  maxIters = 5,
): number {
  const nrm = new Vector3();
  let totalPush = 0;
  for (let it = 0; it < maxIters; it++) {
    const cols = extractHandColliders(hand);
    let maxPen = 0;
    const pushVec = new Vector3();

    for (const hc of cols) {
      // Only push whole hand root for rigid structural parts (Palm, Wrist, Forearm, Proximal knuckles & floor)
      const isStructural = hc.group === 'Palm' || hc.group === 'Wrist' || hc.group === 'Forearm' || hc.part === 'prox' || hc.part === 'cap';
      if (!isStructural) continue;
      for (const obs of obstacles) {
        const sd = capsulePropSDF(hc.a, hc.b, hc.radius + 0.06, obs);
        if (sd < 0) {
          const pen = -sd;
          const mid = hc.a.clone().add(hc.b).multiplyScalar(0.5);
          pointPropSDF(mid, obs, nrm);
          // For egg/cradle, bias lift cleanly upward when hand approaches from above
          if ((obs.kind === 'egg' || obs.kind === 'cylinderY') && nrm.y < 0.25 && mid.y > 4.0) {
            nrm.y = Math.max(nrm.y, 0.45);
            nrm.normalize();
          }
          if (pen > maxPen) {
            maxPen = pen;
            pushVec.copy(nrm).multiplyScalar(pen);
          }
        }
      }
    }
    if (maxPen < 0.005) break;
    hand.root.position.add(pushVec);
    hand.root.updateMatrixWorld(true);
    totalPush += maxPen;
  }
  if (totalPush > 0) hand.applyPose(hand.pose);
  return totalPush;
}

/**
 * Compute real 3D Jacobian contact joint torques (`tau = |(r_tip - r_joint) x F_world|`)
 * for a fingertip applying world force `forceN` along `normalW` (Nm).
 */
export function computeFingerTorqueNm(hand: MK4Hand, finger: FingerName, forceN: number, normalW: Vector3): number {
  const fm = hand.meta.fingers.find((f) => f.name === finger);
  if (!fm) return 0;
  const mcp = hand.nodes[fm.joints[0]];
  if (!mcp) return 0;
  mcp.getWorldPosition(_p0);
  hand.getTipApexWorld(finger, _tip);
  const leverM = _tip.sub(_p0).multiplyScalar(0.01);
  const forceV = normalW.clone().multiplyScalar(forceN);
  return leverM.cross(forceV).length();
}
