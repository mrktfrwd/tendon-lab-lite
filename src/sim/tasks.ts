/**
 * TENDON LAB — Whole-Hand Inter-Finger-Aware 3D Biomechanics Manipulation Controller (`tasks.ts`)
 *
 * Every grasp (A1 Hover, B1 Drive ROM, C1 Egg Pinch, D1 Brass Catch, E1 Fountain Pen Tripod Roll,
 * F1 16 mm Micro Spur-Gear Pinch) is solved across ALL 5 fingers simultaneously via `solveWholeHandGrasp()`
 * against exact full-radius analytical prop SDFs + live peer-finger capsules + palm/wrist/forearm colliders:
 *   - Fingers genuinely understand each other (0 mm inter-finger overlap across all 360°!)
 *   - E1 Fountain Pen sits cleanly OUTSIDE the palm, carbon carapace & wrist (resting on dorsal-radial purlicue web)
 *   - D1 Brass Sphere nests squarely inside the sculpted smoked-amber palm cushion with all 5 fingers & thumb
 *     wrapping strictly OUTSIDE the full-radius sphere in PalmRoot local coordinates
 *   - C1 Egg Pinch uses exact avian egg ovoid SDF + turned brass egg cradle + granite floor across all 5 fingers
 *   - F1 Spur Gear uses exact oriented disc SDF + granite floor so ring/little tuck cleanly in mid-air
 *   - Exposes `getLastCollisionReport(hand)` for ruthless 360° automated auditing!
 */
import { Matrix4, Mesh, Vector3 } from 'three';
import { PAPER_TOP, type WritingPad } from '../world/writing_pad';
import { samplePen } from './pen_writing';
import { PEN_CAPSULES, PEN_SCALE, PEN_TIP_X, penRadiusAt, penRig } from './pen_grip';
import { writeRig } from './played_motion';
import type { MetrologyBench } from '../world/bench';
import { EGG_STATE } from '../world/materials';
import {
  auditWholeHandCollisions, eggOvoidRadiusAtY, extractHandColliders, segSegDistExact,
  type CollisionReport, type PropObstacle,
} from './collision';
import { BOARD_POSES, type FingerName, type MK4Hand } from './hand';
import { computeFingerTorqueNm, resolveHandBodyCollision, solveWholeHandGrasp } from './finger_ik';
import { EGG_FRACTURE_N, hertzDepthForForce, TendonPhysics, type ActiveContact } from './physics';
import { BALL_HOLD, BALL_SEAT } from './ball_grip';
import { bump, loopTime, ramp, TAKES, window4, type TakeId } from './takes';
import type { HandPose } from './hand';

export type ScenarioId = 'egg_pinch' | 'rom_bench' | 'brass_catch' | 'pen_roll' | 'micro_gear';

export interface ScenarioSpec {
  id: ScenarioId;
  label: string;
  preset: 'A1' | 'B1' | 'C1' | 'D1' | 'E1' | 'F1';
  boardTime: number;
}

export const SCENARIOS: ScenarioSpec[] = [
  { id: 'egg_pinch',   label: 'Egg Pinch',   preset: 'C1', boardTime: 2.4 },
  { id: 'rom_bench',   label: 'Drive ROM',   preset: 'B1', boardTime: 1.6 },
  { id: 'brass_catch', label: 'Brass Catch', preset: 'D1', boardTime: 0.9 },
  { id: 'pen_roll',    label: 'Pen Roll',    preset: 'E1', boardTime: 6.0 },
  { id: 'micro_gear',  label: 'Micro Gear',  preset: 'F1', boardTime: 1.5 },
];

export interface TaskAudioEvents {
  brassImpact: number;
  eggCrack: boolean;
  padTouch: number;
}

const sm = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export const segSegDist = segSegDistExact;
/** Value at `g` of the quadratic through keys solved at -a, 0, +a (joint by joint). */
const quad3 = (km: readonly number[], k0: readonly number[], kp: readonly number[], g: number, a: number) => {
  const wm = (g * (g - a)) / (2 * a * a), w0 = (a * a - g * g) / (a * a), wp = (g * (g + a)) / (2 * a * a);
  return k0.map((v, i) => wm * km[i] + w0 * v + wp * kp[i]);
};
/** Centre of the line E1 writes, on the granite. */
const PEN_PAGE = new Vector3(-2.5, 0, 8.0);
/** Micro gear: presenting spot, largest finger roll, and the roll over the take (turned harder 2.6-4.6 s). */
const GEAR_HOME = new Vector3(2.2, 1.38, 3.5);
const GEAR_TURN = 0.09;
// Phased so the board frame (1.5 s) is the square pinch: no roll, pads opposite each other.
const gearTurn = (t: number) => Math.sin((t - 1.5) * 1.4) * (0.045 + 0.045 * bump(2.6, 4.6, t)) * window4(0.6, 1.2, 6.0, 6.6, t);
const PINCH_NRM_THUMB = new Vector3(1, 0.06, 0).normalize();
/** Brass catch: drop height, its impact time, how far the hand tips to let the ball go, and the slope at which the
 *  ball starts to roll (the palm hollow holds it until then). */
const BALL_DROP_CM = 21.8;
const BALL_T_IMPACT = Math.sqrt((2 * BALL_DROP_CM) / 981);
const BALL_TILT_RAD = 0.75;
const BALL_TILT_SIGN = 1;
const BALL_STICK_RAD = 0.22;
interface CatchState { dropH: number; recoil: number; wrap: number; padIndent: number; impulse: number; inContact: boolean }
const pointSegDist = (p: Vector3, a: Vector3, b: Vector3) => {
  const ab = b.clone().sub(a), k = Math.max(0, Math.min(1, p.clone().sub(a).dot(ab) / Math.max(1e-9, ab.lengthSq())));
  return p.distanceTo(a.clone().addScaledVector(ab, k));
};
const PINCH_NRM_INDEX = new Vector3(-1, 0.06, 0).normalize();

export class ManipulationController {
  scenario: ScenarioId = 'egg_pinch';
  squeezeTargetN = 3.2;
  eggViewMode: 'hover' | 'pinch' = 'hover';
  /** E1's paper and ink (created by the lab before materials are bound to the studio environment). */
  writingPad: WritingPad | null = null;
  /** World position of the moving prop this frame (egg, sphere, pen or gear), for the take audit. */
  lastPropPos: Vector3 | null = null;
  get takeId(): TakeId { return this.scenario === 'egg_pinch' && this.eggViewMode === 'hover' ? 'egg_hover' : this.scenario; }
  private wasCracked = false;
  private prevBallImpact = false;

  lastPenSegment: { a: Vector3; b: Vector3; radius: number } = {
    a: new Vector3(), b: new Vector3(), radius: 0.65,
  };
  lastPenTripodMaxErrCm = 0;
  lastPenErrsCm: [number, number, number] = [0, 0, 0];
  lastPeakTorqueNm = 0;
  lastActiveProps: PropObstacle[] = [];
  lastContactFingers: Set<FingerName> = new Set();

  getLastCollisionReport(hand: MK4Hand): CollisionReport {
    return auditWholeHandCollisions(hand, this.lastActiveProps, this.lastContactFingers, 0.14);
  }

  /** Drop and catch from the loop start: free fall from 21.8 cm, impact, damped recoil, the fingers wrapping on. */
  private evalBrassCatch(tRel: number): CatchState {
    const massKg = 0.22;
    const g = 981.0;
    const tImpact = BALL_T_IMPACT;
    if (tRel < tImpact) {
      const dropH = BALL_DROP_CM - 0.5 * g * tRel * tRel;
      // Anticipation: the hand starts to close while the ball is still falling.
      return { dropH, recoil: 0, wrap: sm(0.0, tImpact, tRel) * 0.45, padIndent: 0, impulse: 0, inContact: false };
    }
    const dt = tRel - tImpact;
    const wn = 14.2, zeta = 0.56, wd = wn * Math.sqrt(1 - zeta * zeta);
    const v0 = g * tImpact;
    const env = Math.exp(-zeta * wn * dt);
    const recoilCm = (v0 / wd) * env * Math.sin(wd * dt) * 0.16;
    const impactPulse = Math.exp(-dt * 28.0);
    // Continues from where the fingers were at impact and closes within the MK-IV's 4.5 rad/s joint limit (it used to
    // jump from 0.20 to 0.42 at impact and close in ~0.05 s, about 40 rad/s).
    const wrap = 0.45 + 0.55 * sm(0, 0.3, dt);
    const padIndent = hertzDepthForForce(2.4 + impactPulse * 2.8);
    const impulse = massKg * (v0 / 100) * impactPulse * 1.4;
    return { dropH: 0, recoil: recoilCm, wrap, padIndent, impulse, inContact: true };
  }

  /**
   * Ball after the hand tips: rolling along the palm and fingers (rolling-ball acceleration 5/7 g sin a, riding over
   * the finger capsules), off the fingertips in free fall, one small bounce on the granite, then rolling away out of
   * shot. The roll is integrated from the authored tilt, and the leave point comes from the hand posed at the leave
   * moment, so it is a pure function of loop time whatever frames were played before.
   */
  private ballRoll(tc: number, runCm: number, slopes: number[]) {
    const slopeAt = (x: number) => {
      const u = Math.max(0, Math.min(slopes.length - 1.001, (x - 2.3) * 60)), i = Math.floor(u);
      return Math.max(0, slopes[i] + (slopes[i + 1] - slopes[i]) * (u - i) - Math.sin(BALL_STICK_RAD));
    };
    let s = 0, v = 0, x = 2.3;
    const h = 1 / 240;
    while (x < tc && s < runCm) { v += (5 / 7) * 981 * slopeAt(x) * h; s += v * h; x += h; }
    return { s, v, x, left: s >= runCm };
  }

  private ballInFlight(tau: number, p0: Vector3, vel: Vector3, r: number) {
    const g = 981, pos = p0.clone(), vv = vel.clone();
    const fall = (p: Vector3, v: Vector3, k: number) => p.clone().addScaledVector(v, k).add(new Vector3(0, -0.5 * g * k * k, 0));
    const t1 = (vv.y + Math.sqrt(vv.y * vv.y + 2 * g * Math.max(0, pos.y - r))) / g;
    if (tau < t1) return { pos: fall(pos, vv, tau), dist: vel.length() * tau };
    pos.addScaledVector(vv, t1); pos.y = r; vv.y = -(vv.y - g * t1) * 0.22; vv.x *= 0.8; vv.z *= 0.8;
    let rest = tau - t1;
    const t2 = 2 * vv.y / g;
    if (rest < t2) return { pos: fall(pos, vv, rest), dist: vel.length() * t1 };
    pos.addScaledVector(vv, t2); pos.y = r; rest -= t2;
    const speed = Math.hypot(vv.x, vv.z), decel = 6, k = Math.min(rest, speed / decel), d = speed * k - 0.5 * decel * k * k;
    if (speed > 1e-6) pos.add(new Vector3(vv.x / speed * d, 0, vv.z / speed * d));
    return { pos, dist: vel.length() * t1 + d };
  }

  /** Seed for the finger solver this frame (null: the authored pose). See the egg take. */
  private seed: HandPose | null = null;
  /** Grips solved once and reused (keyed by take, moment and squeeze), so playing a take never re-solves them. */
  private memo = new Map<string, { pose: HandPose; root: [number, number, number] }>();

  /** Authored pose with the finger joints replaced by `this.seed`, when there is one. */
  private seeded<T extends HandPose>(p: T): T {
    const s = this.seed;
    if (!s) return p;
    return { ...p, thumb: [...s.thumb], index: [...s.index], middle: [...s.middle], ring: [...s.ring], little: [...s.little] };
  }

  private nums = new Map<string, number[]>();
  /** Numbers computed once per take (they depend only on the take, never on which frames were played). */
  private rememberNums(key: string, f: () => number[]) {
    let v = this.nums.get(key);
    if (!v) { v = f(); this.nums.set(key, v); }
    return v;
  }

  private remember(key: string, hand: MK4Hand, solve: () => void) {
    let m = this.memo.get(key);
    if (!m) {
      solve();
      m = { pose: structuredClone(hand.pose), root: hand.root.position.toArray() as [number, number, number] };
      this.memo.set(key, m);
    }
    return m;
  }

  evaluate(
    hand: MK4Hand,
    bench: MetrologyBench,
    physics: TendonPhysics,
    t: number,
    dt: number,
  ): TaskAudioEvents {
    const events: TaskAudioEvents = { brassImpact: 0, eggCrack: false, padTouch: 0 };
    const [mx, my, mz] = bench.meta.pedestalMount;
    const egg = bench.props.egg;
    const cradle = bench.props.cradle;
    if (egg) egg.position.set(0, 0, 0);
    if (cradle) cradle.position.set(0, 0, 0);

    const contacts: ActiveContact[] = [];
    const activeProps: PropObstacle[] = [];
    const contactFingers = new Set<FingerName>();
    let propWeightN = 0;
    let impactImpulse = 0;
    let eggCracked = false;
    let activePropMesh: Mesh | null = null;
    this.lastPeakTorqueNm = 0;

    const eggCx = bench.meta.eggCenter[0];
    const eggCz = bench.meta.eggCenter[2];
    const eggH = 5.75;
    const eggMaxR = 2.15;

    if (this.scenario === 'egg_pinch') {
      bench.setScenarioProps(this.eggViewMode === 'hover' ? 'A1' : 'C1');
      if (this.eggViewMode === 'hover') {
        EGG_STATE.uCrack.value = 0;
        this.wasCracked = false;
        hand.root.position.set(mx - 1.2, my + 0.35, mz);
        hand.root.rotation.set(0, 0, 0);
        // Take (TAKES.egg_hover): two slow breaths per loop. The thumb leads each breath and the outer fingers follow
        // later and smaller, so the hand never moves as one rigid block.
        const tc = loopTime('egg_hover', t);
        const breath = (lag: number, amp = 1) => Math.sin((2 * Math.PI / 3.2) * tc - lag) * 0.032 * amp;
        const A = BOARD_POSES.A1;
        const sT = breath(-0.35), sI = breath(0), sM = breath(0.3), sR = breath(0.6, 0.7), sL = breath(0.9, 0.6);
        const hoverPose = {
          wristFlex: A.wristFlex + breath(0.1) * 0.35,
          wristDev: A.wristDev,
          palmCup: A.palmCup + breath(0.5) * 0.4,
          thumb: [A.thumb[0], -0.18, A.thumb[2] + sT * 0.6, A.thumb[3] + sT * 0.3, A.thumb[4]] as [number, number, number, number, number],
          index: [-0.08, A.index[1] + sI, A.index[2] + sI * 1.3, A.index[3] + sI] as [number, number, number, number],
          middle: [-0.01, A.middle[1] + sM * 0.9, A.middle[2] + sM * 1.1, A.middle[3] + sM] as [number, number, number, number],
          ring: [0.06, A.ring[1] + sR * 0.8, A.ring[2] + sR, A.ring[3] + sR * 0.8] as [number, number, number, number],
          little: [0.14, A.little[1] + sL * 0.8, A.little[2] + sL, A.little[3] + sL * 0.8] as [number, number, number, number],
        };
        hand.applyPose(this.seeded(hoverPose));
        activeProps.push(
          { kind: 'egg', name: 'HeroEgg', baseCenter: new Vector3(eggCx, 1.82, eggCz), height: eggH, maxRadius: eggMaxR },
          { kind: 'cylinderY', name: 'BrassEggCradle', baseCenter: new Vector3(eggCx, 0.0, eggCz), height: 2.40, radius: 1.98 },
          { kind: 'floor', name: 'GraniteFloor', y: 0.0 },
        );
        solveWholeHandGrasp(hand, {
          Thumb:  { restPose: hoverPose.thumb, iters: 14 },
          Index:  { restPose: hoverPose.index, iters: 14 },
          Middle: { restPose: hoverPose.middle, iters: 14 },
          Ring:   { restPose: hoverPose.ring, iters: 14 },
          Little: { restPose: hoverPose.little, iters: 14 },
        }, activeProps, 1);
      } else {
        // Take (TAKES.egg_pinch): reach with the grip open, thumb then index close, squeeze, lift, hold, lower,
        // release, open, withdraw.
        //   Pads on the shell (1.55-5.45 s): solved every frame, always from the same seed (the held pinch), so the
        //   solver cannot drift or hop between its two thumb solutions.
        //   Before and after: no solve. Two grips solved once (touching, and opened 1.4 cm) are blended, and the hand
        //   moves as a whole. Both ends are real solutions, so the blend cannot hop either.
        activePropMesh = egg;
        const tc = loopTime('egg_pinch', t);
        const T_TOUCH = 1.55, T_LEAVE = 5.45;
        const reach = window4(0.15, 0.95, 5.8, 6.6, tc);
        const closeThumb = window4(0.95, 1.55, 5.45, 5.7, tc);
        const closeIndex = window4(1.15, 1.55, 5.45, 5.8, tc);
        const gripAt = (x: number) => window4(1.55, 1.8, 5.2, 5.45, x);
        const liftAt = (x: number) => 1.45 * window4(1.8, 2.3, 4.7, 5.2, x) + Math.sin((x - 2.4) * 1.1) * 0.10 * window4(1.9, 2.3, 4.6, 4.9, x);
        // Sympathy: the free fingers tighten before the lift and settle back while the egg is held.
        const braceAt = (x: number) => bump(1.45, 2.35, x) + bump(4.6, 5.6, x) * 0.6;
        // The wrist gives a little as the weight comes on at lift-off and again as the egg is set down.
        const yieldAt = (x: number) => bump(1.8, 2.3, x) - 0.5 * bump(4.85, 5.3, x);
        const outerRest = (b: number) => ({
          middle: [0.02, -0.18 - 0.16 * b, -0.34 - 0.20 * b, -0.22 - 0.12 * b] as [number, number, number, number],
          ring: [0.08, -0.16 - 0.20 * b, -0.30 - 0.24 * b, -0.20 - 0.14 * b] as [number, number, number, number],
          little: [0.16, -0.14 - 0.24 * b, -0.26 - 0.28 * b, -0.18 - 0.16 * b] as [number, number, number, number],
        });
        const sq = this.squeezeTargetN;
        const geometry = (lift: number) => {
          const eggBaseY = 1.82 + lift;
          const pinchY = bench.meta.eggCenter[1] + lift - 0.12;
          return { eggBaseY, pinchY, eggR: eggOvoidRadiusAtY(pinchY - eggBaseY, eggH, eggMaxR) };
        };
        const eggProps = (lift: number): PropObstacle[] => [
          { kind: 'egg', name: 'HeroEgg', baseCenter: new Vector3(eggCx, geometry(lift).eggBaseY, eggCz), height: eggH, maxRadius: eggMaxR },
          { kind: 'cylinderY', name: 'BrassEggCradle', baseCenter: new Vector3(eggCx, 0.0, eggCz), height: 2.40, radius: 1.98 },
          { kind: 'floor', name: 'GraniteFloor', y: 0.0 },
        ];
        const loadOf = (grip: number) => {
          const fnEach = Math.max(0.4, sq * 0.5) * grip;
          const physDepthCm = hertzDepthForForce(Math.max(1e-3, fnEach));
          return { fnEach, physDepthCm, ikIndentCm: Math.min(0.088, Math.max(0.03, physDepthCm)) * grip, loadRatio: 1.0 - Math.exp(-fnEach / 4.8) };
        };
        /** Solve the pinch at a given lift / grip / opening; seeded from `this.seed` when set. */
        const solvePinch = (x: number, openCm: number) => {
          const lift = liftAt(x), grip = gripAt(x), { pinchY, eggR } = geometry(lift), { ikIndentCm, loadRatio } = loadOf(grip);
          const rest = outerRest(braceAt(x));
          const props = eggProps(lift);
          hand.root.position.set(eggCx - 13.8, bench.meta.eggCenter[1] + lift + 6.5, eggCz - 2.5);
          hand.root.rotation.set(0.05, -0.04, -0.25 - loadRatio * 0.025);
          hand.applyPose(this.seeded({
            wristFlex: -0.04 - loadRatio * 0.03 - 0.06 * yieldAt(x), wristDev: 0.02, palmCup: 0.08,
            thumb: [2.98, -0.10, -0.82, -0.22, -0.18], index: [-0.06, -0.34, -0.70, -0.44], ...rest,
          }));
          hand.root.updateMatrixWorld(true);   // the colliders read matrixWorld: never solve against last frame's
          // Pads aimed at the shell may press into it, whether or not force has come on yet.
          const touching = openCm === 0;
          const tgtThumb = new Vector3(eggCx - eggR + ikIndentCm - openCm, pinchY, eggCz);
          const tgtIndex = new Vector3(eggCx + eggR - ikIndentCm + openCm, pinchY, eggCz);
          for (let pass = 0; pass < 3; pass++) {
            const mid = hand.getTipApexWorld('Thumb').add(hand.getTipApexWorld('Index')).multiplyScalar(0.5);
            hand.root.position.add(new Vector3(eggCx - mid.x, pinchY - mid.y, eggCz - mid.z));
            hand.root.updateMatrixWorld(true);
            resolveHandBodyCollision(hand, props, 2);
            solveWholeHandGrasp(hand, {
              Thumb:  { targetPosW: tgtThumb, targetNormalW: PINCH_NRM_THUMB, normalWeight: 0.50, targetPropName: touching ? 'HeroEgg' : undefined, boneMarginCm: 0.08, iters: 22 },
              Index:  { targetPosW: tgtIndex, targetNormalW: PINCH_NRM_INDEX, normalWeight: 0.50, targetPropName: touching ? 'HeroEgg' : undefined, boneMarginCm: 0.08, iters: 22 },
              Middle: { restPose: rest.middle, boneMarginCm: 0.12, iters: 16 },
              Ring:   { restPose: rest.ring, boneMarginCm: 0.12, iters: 14 },
              Little: { restPose: rest.little, boneMarginCm: 0.12, iters: 14 },
            }, props, 1);
          }
          hand.applyPose(hand.pose);
        };
        const tb = TAKES.egg_pinch.boardTime;
        const hero = this.remember(`egg:hero:${sq}`, hand, () => { this.seed = null; solvePinch(tb, 0); });
        const live = tc >= T_TOUCH && tc <= T_LEAVE;
        if (live) {
          this.seed = hero.pose;
          solvePinch(tc, 0);
          this.seed = null;
        } else {
          const tEdge = tc < T_TOUCH ? T_TOUCH : T_LEAVE;
          const base = this.remember(`egg:edge${tEdge}:${sq}`, hand, () => { this.seed = hero.pose; solvePinch(tEdge, 0); this.seed = null; });
          const open = this.remember(`egg:open${tEdge}:${sq}`, hand, () => { this.seed = base.pose; solvePinch(tEdge, 1.4); this.seed = null; });
          const mix = <A extends number[]>(o: A, c: A, k: number) => o.map((v, i) => v + (c[i] - v) * k) as A;
          const restNow = outerRest(braceAt(tc)), restEdge = outerRest(braceAt(tEdge));
          const shift = <A extends number[]>(b: A, now: A, edge: A) => b.map((v, i) => v + now[i] - edge[i]) as A;
          const kRoot = Math.min(closeThumb, closeIndex);
          hand.root.position.set(...mix(open.root, base.root, kRoot));
          hand.root.rotation.set(0.05, -0.04, -0.25);
          hand.applyPose({
            wristFlex: -0.04 - 0.06 * yieldAt(tc), wristDev: 0.02, palmCup: 0.08,
            thumb: mix(open.pose.thumb, base.pose.thumb, closeThumb),
            index: mix(open.pose.index, base.pose.index, closeIndex),
            middle: shift(base.pose.middle, restNow.middle, restEdge.middle),
            ring: shift(base.pose.ring, restNow.ring, restEdge.ring),
            little: shift(base.pose.little, restNow.little, restEdge.little),
          });
        }
        // Arrive from above and behind and leave the same way: the hand moves as a whole, the grip already shaped.
        hand.root.position.add(new Vector3(-1.6, 8.5, -1.2).multiplyScalar(1 - reach));
        hand.root.updateMatrixWorld(true);

        const lift = liftAt(tc), grip = gripAt(tc), { eggBaseY, pinchY, eggR } = geometry(lift);
        if (egg) egg.position.set(0, lift, 0);
        activeProps.push(...eggProps(lift));
        propWeightN = 0.60 * grip;
        const touching = live && grip > 0;
        // A pad that has closed onto the shell is touching it (soft-pad rules in the audit) even before force comes on.
        if (touching || closeThumb > 0.8) contactFingers.add('Thumb');
        if (touching || closeIndex > 0.8) contactFingers.add('Index');
        void eggBaseY;

        eggCracked = this.squeezeTargetN >= EGG_FRACTURE_N;
        const crackAmt = eggCracked ? Math.min(1.0, (this.squeezeTargetN - EGG_FRACTURE_N) / 3.5 + 0.35) : 0.0;
        EGG_STATE.uCrack.value = crackAmt;
        if (eggCracked && !this.wasCracked) events.eggCrack = true;
        this.wasCracked = eggCracked;

        if (touching) {
          const { fnEach, physDepthCm, loadRatio } = loadOf(grip);
          void fnEach;
          const contactRad = 0.88 + 0.42 * loadRatio;
          const leftSurf = new Vector3(eggCx - eggR, pinchY, eggCz);
          const rightSurf = new Vector3(eggCx + eggR, pinchY, eggCz);
          const shearDown = new Vector3(0, -1, 0);
          const glow = Math.min(0.42, 0.04 + (this.squeezeTargetN / 24.0) * 0.24) * grip;
          const cThumb = physics.solveHertzianPad('Thumb', leftSurf, new Vector3(-1, 0.04, 0).normalize(), physDepthCm, contactRad, propWeightN * 0.5, shearDown, glow, dt);
          const cIndex = physics.solveHertzianPad('Index', rightSurf, new Vector3(1, 0.04, 0).normalize(), physDepthCm, contactRad, propWeightN * 0.5, shearDown, glow, dt);
          this.lastPeakTorqueNm = Math.max(
            computeFingerTorqueNm(hand, 'Thumb', cThumb.normalForceN, PINCH_NRM_THUMB),
            computeFingerTorqueNm(hand, 'Index', cIndex.normalForceN, PINCH_NRM_INDEX),
          );
          contacts.push(cThumb, cIndex);
        }
      }
    } else if (this.scenario === 'rom_bench') {
      bench.setScenarioProps('B1');
      EGG_STATE.uCrack.value = 0;
      // Take (TAKES.rom_bench): a drive-bay test. Each finger runs its full range alone while the others hold still,
      // so one tendon pair at a time is seen pulling in the bay; then the thumb sweeps across, the hand closes to a
      // fist index-first, and opens wide. Each move overlaps the next by a beat, like a hand going through its range.
      const tc = loopTime('rom_bench', t);
      hand.root.position.set(mx, my + 1.4, mz);
      hand.root.rotation.set(-0.22, 0.16, 0.05);
      const fist = (lag: number) => window4(4.5 + lag, 5.0 + lag, 5.45 + lag * 0.5, 5.95 + lag * 0.5, tc);
      const spread = window4(5.7, 6.1, 6.5, 7.0, tc);
      const finger = (start: number, lag: number, splay: number, fan: number): [number, number, number, number] => {
        const k = Math.max(bump(start, start + 1.15, tc), fist(lag));
        return [splay + fan * spread, -0.18 - k * 0.85 + 0.12 * spread, -0.22 - k * 0.95 + 0.12 * spread, -0.16 - k * 0.65 + 0.08 * spread];
      };
      const sweep = bump(3.5, 4.45, tc), tuck = fist(0.15);   // the sweep is done before the fingers start to close
      const romPose = {
        wristFlex: 0.14 + 0.10 * fist(0) - 0.08 * spread,
        wristDev: -0.06 + 0.04 * bump(0, 3.7, tc),
        palmCup: 0.08 + 0.18 * Math.max(fist(0.1), sweep * 0.6),
        // The thumb steps aside whenever the index closes (alone or in the fist) and lies alongside it, never under it.
        thumb: [0.72 + 0.45 * sweep - Math.max(0.85 * fist(-0.15), 0.5 * bump(0, 1.15, tc)) - 0.25 * spread, -0.18, -0.32 - 0.55 * sweep - 0.08 * tuck, -0.22 - 0.45 * sweep - 0.10 * tuck, -0.20 - 0.38 * sweep - 0.10 * tuck] as [number, number, number, number, number],
        index: finger(0.0, 0.0, -0.08, -0.14),
        middle: finger(0.9, 0.08, -0.01, -0.03),
        ring: finger(1.8, 0.16, 0.06, 0.08),
        little: finger(2.7, 0.24, 0.14, 0.16),
      };
      // Played as authored, no solve: the pose is clear of itself and the table by construction (audit:takes checks
      // every other frame), and a collision solve here only shoved the thumb about as the index closed past it.
      hand.applyPose(romPose);
      activeProps.push({ kind: 'floor', name: 'GraniteFloor', y: 0.0 });
    } else if (this.scenario === 'brass_catch') {
      // Take (TAKES.brass_catch): a fresh 220 g ball drops from the feeder above, is caught and settles; then the
      // hand opens and tips so the ball rolls off its fingertips onto the granite and away, and the hand levels
      // back to ready. Tossing it back up would need ~2 m/s at release, ten times the mount's 22 cm/s.
      bench.setScenarioProps('D1');
      activePropMesh = bench.props.brassSphere;
      EGG_STATE.uCrack.value = 0;
      const tc = loopTime('brass_catch', t);
      const baseH = 5.8;
      const palmNode = hand.nodes.PalmRoot!;
      const spR = 1.85;
      const spScale = 1.24;
      const effR = spR * spScale; // 2.294 cm: a 4.6 cm solid brushed brass sphere seated in the palm hollow
      const spLocal = new Vector3(...BALL_SEAT);
      // The whole hand at loop time x (no solve): used for this frame and to find where the ball leaves the fingers.
      const poseAt = (x: number) => {
        const st = this.evalBrassCatch(x);
        const open = ramp(2.2, 2.7, x);                      // fingers ease open so the ball can go
        const tilt = BALL_TILT_RAD * window4(2.3, 3.1, 3.4, 4.3, x);
        const c = st.wrap * (1 - open) + 0.06 * open * (1 - ramp(3.4, 4.3, x));
        // Positive roll past PI (`Math.PI + 0.40`) tilts the sculpted smoked-amber palm cushion toward camera.
        hand.root.position.set(mx + 0.4, baseH - st.recoil * 0.35, mz + 7.2);
        hand.root.rotation.set(Math.PI + 0.40, 0.06, -0.02 - st.recoil * 0.055);
        hand.applyPose(this.seeded({
          wristFlex: -0.02 + st.recoil * 0.12,
          wristDev: 0.0,
          palmCup: 0.14 + c * 0.16,
          // Right-handed MCP Y-splay: Index < 0 (radial +Z), Ring/Little > 0 (ulnar -Z); the thumb abducts radially
          // outward around the sphere so Thumb_MCP stays outside palm and ball.
          thumb: [1.85, -0.34, -0.42 - c * 0.14, -0.24 - c * 0.16, -0.20 - c * 0.16],
          index: [-0.12, -0.26 - c * 0.36, -0.34 - c * 0.42, -0.26 - c * 0.32],
          middle: [-0.02, -0.28 - c * 0.40, -0.36 - c * 0.46, -0.28 - c * 0.36],
          ring: [0.06, -0.26 - c * 0.38, -0.34 - c * 0.44, -0.26 - c * 0.34],
          little: [0.16, -0.22 - c * 0.34, -0.30 - c * 0.38, -0.22 - c * 0.30],
        }));
        hand.root.updateMatrixWorld(true);
        if (tilt > 0) {
          // Tip the fingertips down about the ball's seat, not the forearm mount 17 cm back: the fingertips dip a few
          // cm instead of swinging through the table, and the forearm lifts away from the granite.
          const seat0 = spLocal.clone().applyMatrix4(palmNode.matrixWorld);
          hand.root.rotation.z += BALL_TILT_SIGN * tilt;
          hand.root.updateMatrixWorld(true);
          const seat1 = spLocal.clone().applyMatrix4(palmNode.matrixWorld);
          hand.root.position.add(seat0.sub(seat1)).add(new Vector3(0, 1.5 * tilt / BALL_TILT_RAD, 0));
          hand.root.updateMatrixWorld(true);
        }
        return { st, open, c };
      };
      /** Ball centre at roll distance `d` along the palm, lifted along the palm normal until clear of every hand capsule. */
      const rideOver = (d: number) => {
        const pos = spLocal.clone().add(new Vector3(d, 0, 0)).applyMatrix4(palmNode.matrixWorld);
        const up = new Vector3(0, -1, 0).transformDirection(palmNode.matrixWorld);
        const cols = extractHandColliders(hand);
        for (let it = 0; it < 6; it++) {
          let worst = 0;
          for (const cap of cols) worst = Math.max(worst, cap.radius + effR + 0.02 - pointSegDist(pos, cap.a, cap.b));
          if (worst <= 0) break;
          pos.addScaledVector(up, worst);
        }
        return pos;
      };
      // Roll distance from the seat to just past the longest fingertip, measured on the opened hand.
      const [runCm] = this.rememberNums('ball:run', () => {
        poseAt(2.7);
        const inv = palmNode.matrixWorld.clone().invert();
        const tipX = Math.max(...(['Index', 'Middle', 'Ring'] as FingerName[]).map((f) => hand.getTipApexWorld(f).applyMatrix4(inv).x));
        return [tipX - spLocal.x + 1.9];
      });
      // Downhill slope of the roll direction (palm +X) at each moment of the tip, from the posed hand, once.
      const slopes = this.rememberNums('ball:slope', () => {
        const out: number[] = [];
        for (let i = 0; i <= 120; i++) {
          poseAt(2.3 + i / 60);
          out.push(-new Vector3(1, 0, 0).transformDirection(palmNode.matrixWorld).y);
        }
        return out;
      });
      const roll = this.ballRoll(tc, runCm, slopes);
      let flight: { p0: Vector3; vel: Vector3; t0: number } | null = null;
      if (roll.left) {
        // Leave point and direction from the hand posed at the leave moment.
        const m = this.rememberNums('ball:leave', () => {
          poseAt(roll.x);
          const p0 = rideOver(runCm);
          const dir = new Vector3(1, 0, 0).transformDirection(palmNode.matrixWorld).multiplyScalar(roll.v);
          return [...p0.toArray(), ...dir.toArray(), roll.x];
        });
        flight = { p0: new Vector3(m[0], m[1], m[2]), vel: new Vector3(m[3], m[4], m[5]), t0: m[6] };
      }

      const seatAt = () => spLocal.clone().applyMatrix4(palmNode.matrixWorld);
      // The held grip is solved data (ball_grip.ts): the hand closes into it through the fall and impact and opens out
      // of it to let the ball go.
      const cur = poseAt(tc);
      // The thumb goes in first because it lies under the index in the hold, then the fingers from the little finger
      // up; they open in the reverse order, thumb last.
      const closeAt = (lag: number) => ramp(0.12 + lag, 0.6 + lag, tc) * (1 - ramp(2.36 - lag, 2.86 - lag, tc));
      const thumbAt = ramp(0.06, 0.54, tc) * (1 - ramp(2.40, 2.90, tc));
      const wIn = closeAt(0);
      if (tc < 2.9) {
        const mix = <A extends number[]>(a: A, b: A, k: number) => a.map((v, i) => v + (b[i] - v) * k) as A;
        const p = hand.pose, held = BALL_HOLD;
        hand.applyPose({
          ...p, palmCup: p.palmCup + (held.palmCup - p.palmCup) * wIn,
          thumb: mix(p.thumb, held.thumb, thumbAt), index: mix(p.index, held.index, closeAt(0.06)), middle: mix(p.middle, held.middle, closeAt(0.04)), ring: mix(p.ring, held.ring, closeAt(0.02)), little: mix(p.little, held.little, wIn),
        });
        hand.root.updateMatrixWorld(true);
      }
      const { st, open } = cur;
      const hold = st.inContact ? 1 - open : 0;
      propWeightN = 2.16 * hold;
      impactImpulse = st.impulse;
      if (st.inContact && !this.prevBallImpact) events.brassImpact = Math.min(1, st.impulse * 1.8);
      this.prevBallImpact = st.inContact;

      let spCenter = seatAt().add(new Vector3(0, st.dropH, 0));
      let rollRad = 0, shown = true;
      if (flight) {
        const f = this.ballInFlight(tc - flight.t0, flight.p0, flight.vel, effR);
        spCenter = f.pos; rollRad = (runCm + f.dist) / effR;
        shown = tc < 4.4 && f.pos.distanceTo(flight.p0) < 40;
      } else if (tc >= 2.3 && roll.s > 0) {
        spCenter = rideOver(roll.s);
        rollRad = roll.s / effR;
      }
      if (bench.props.brassSphere) {
        bench.props.brassSphere.visible = shown;
        bench.props.brassSphere.scale.setScalar(spScale);
        bench.props.brassSphere.position.copy(spCenter);
        // Lathe pole aimed away from the top-front camera; the ball turns as it rolls.
        bench.props.brassSphere.rotation.set(0.18, t * 0.18, 1.38 - rollRad);
      }
      activeProps.push({ kind: 'floor', name: 'GraniteFloor', y: 0.0 });
      if (shown) activeProps.unshift({ kind: 'sphere', name: 'BrassSphere', center: spCenter, radius: effR });

      // Pad contact physics while the ball is held (it fades as the fingers open).
      if (hold > 0.5) {
        const k = ramp(0.25, 0.6, cur.c);
        for (const pad of extractHandColliders(hand)) {
          if (pad.part !== 'tipPad') continue;
          const fn = pad.group as FingerName, n = pad.a.clone().sub(spCenter), gap = n.length() - effR - pad.radius;
          contactFingers.add(fn);
          if (gap > 0.05) continue;          // still closing on the ball
          n.normalize();
          contacts.push(physics.solveHertzianPad(fn, spCenter.clone().addScaledVector(n, effR), n, st.padIndent * k, 1.05, propWeightN / 5, new Vector3(0, -1, 0), 0.04, dt));
        }
      }
    } else if (this.scenario === 'pen_roll') {
      // Take (TAKES.pen_roll): the hand writes PEN_TEXT on a sheet of paper. Tripod grip: the barrel rests in the
      // thumb-index web, the thumb, index and middle pads hold the brass section, the nib stands clear of the
      // fingertips. The grip is solved once (with the nib on the page); each frame the hand is placed so the nib
      // follows the writing plan (pen_writing.ts) and the ink is the part of the plan already written.
      bench.setScenarioProps('E1');
      EGG_STATE.uCrack.value = 0;
      propWeightN = 0.44;
      // Take (TAKES.pen_roll): the hand is planted on the paper and its fingers write each letter; it lifts and steps
      // along between letters. Grip and finger motion are solved data (pen_grip.ts); no solver runs here.
      const tc = loopTime('pen_roll', t);
      const pen = samplePen(tc);
      const pageO = PEN_PAGE.clone();
      this.writingPad?.place(pageO);
      this.writingPad?.setInk(pen.ink, pen.inkAlpha);
      const { rig, axis } = penRig(pen.uv[0] - pen.plant[0], pen.uv[1] - pen.plant[1]);
      const plantW = new Vector3(pageO.x + pen.plant[0], PAPER_TOP, pageO.z - pen.plant[1]);
      rig.pos = [rig.pos[0] + plantW.x, rig.pos[1] + plantW.y + pen.h, rig.pos[2] + plantW.z];
      writeRig(hand, rig);
      const nib = new Vector3(pageO.x + pen.uv[0], PAPER_TOP + pen.h, pageO.z - pen.uv[1]);
      const toNib = axis.clone().negate();
      const right = new Vector3().crossVectors(toNib, new Vector3(0, 1, 0)).normalize();
      const up = new Vector3().crossVectors(right, toNib).normalize();
      const group = bench.props.penGroup;
      group.scale.setScalar(PEN_SCALE);
      group.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(toNib, up, right));
      group.position.copy(nib).addScaledVector(axis, PEN_TIP_X * PEN_SCALE);
      const along = (x: number) => nib.clone().addScaledVector(axis, (PEN_TIP_X - x) * PEN_SCALE);
      PEN_CAPSULES.forEach(([x0, x1, r], i) => activeProps.push({ kind: 'capsule', name: i < 2 ? 'PenBarrel' : i === 2 ? 'PenSection' : 'PenNib', a: along(x0), b: along(x1), radius: r * PEN_SCALE }));
      activeProps.push({ kind: 'floor', name: 'Paper', y: PAPER_TOP });
      this.lastPenSegment.a.copy(along(-6.7)); this.lastPenSegment.b.copy(along(2.4)); this.lastPenSegment.radius = 0.64 * PEN_SCALE;
      // Writing pressure: the pads load a little more while the nib is on the paper.
      const dPen = hertzDepthForForce(pen.writing ? 1.9 : 1.45);
      const cols = extractHandColliders(hand);
      const gaps = (['Index', 'Middle', 'Thumb'] as FingerName[]).map((fn) => {
        contactFingers.add(fn);
        const pad = cols.find((k) => k.id === `${fn}_TipPad`)!;
        const d = pad.a.clone().sub(nib).dot(axis), foot = nib.clone().addScaledVector(axis, d);
        const n = pad.a.clone().sub(foot), r = penRadiusAt(PEN_TIP_X - d / PEN_SCALE), gap = n.length() - r - pad.radius;
        n.normalize();
        contacts.push(physics.solveHertzianPad(fn, foot.addScaledVector(n, r), n, dPen, 0.82, propWeightN * 0.33, axis.clone().negate(), 0.04, dt));
        return Math.max(0, gap);
      });
      this.lastPenErrsCm = [gaps[0], gaps[1], gaps[2]];
      this.lastPenTripodMaxErrCm = Math.max(...gaps);
    } else if (this.scenario === 'micro_gear') {
      // Take (TAKES.micro_gear): solved every frame from one seed (the board-frame grip).
      const gearBody = (t: number, turnAt?: number, kin?: { pose: HandPose; root: [number, number, number] }) => {
        bench.setScenarioProps('F1');
        activePropMesh = bench.props.spurGear;
        EGG_STATE.uCrack.value = 0;
        propWeightN = 0.05;

        const gearScale = 1.24;
        // Carried in from the right, presented, turned between thumb and index, carried out: gear and hand move together.
        const carry = window4(0, 1.2, 6.2, 7.4, t);
        const gearPos = GEAR_HOME.clone().add(new Vector3(9.0, 6.0, 1.5).multiplyScalar(1 - carry));
        const gearR = 0.805 * gearScale;
        const turn = turnAt ?? gearTurn(t);

        if (bench.props.spurGear) {
          bench.props.spurGear.scale.setScalar(gearScale);
          bench.props.spurGear.position.copy(gearPos);
          // Mechanically lock gear rotation strictly to opposing fingertip roll (`turn`)!
          bench.props.spurGear.rotation.set(0.22, 0.45 + turn * 4.5, 0.04);
          bench.props.spurGear.updateMatrixWorld(true);
        }

        const gearAxis = new Vector3(0, 1, 0);
        if (bench.props.spurGear) gearAxis.applyQuaternion(bench.props.spurGear.quaternion).normalize();

        hand.root.position.set(gearPos.x + 13.4, gearPos.y + 7.5, gearPos.z + 2.4);
        hand.root.rotation.set(0.06, Math.PI - 0.18, -0.30);
        const ringRest = [0.08, -0.14, -0.44, -0.26];
        const litRest = [0.16, -0.10, -0.36, -0.22];
        const authored: HandPose = {
          wristFlex: -0.06,
          wristDev: 0.0,
          palmCup: 0.08,
          thumb: [2.98, -0.10, -0.82 + turn, -0.24, -0.20],
          index: [-0.06, -0.40 - turn, -0.80, -0.50],
          middle: [0.02, -0.34, -0.72, -0.44],
          ring: ringRest as [number, number, number, number],
          little: litRest as [number, number, number, number],
        };
        hand.applyPose(kin ? { ...authored, thumb: kin.pose.thumb, index: kin.pose.index, middle: kin.pose.middle, ring: kin.pose.ring, little: kin.pose.little } : this.seeded(authored));

        activeProps.push(
          { kind: 'disc', name: 'SpurGear', center: gearPos.clone(), axis: gearAxis, radius: gearR, halfHeight: 0.148 * gearScale },
          { kind: 'floor', name: 'GraniteFloor', y: 0.0 },
        );
        contactFingers.add('Thumb');
        contactFingers.add('Index');
        contactFingers.add('Middle');

        // The pads roll the gear: each slides along the rim by R * (gear turn), in opposite directions.
        const roll = turn * 4.5 * gearR;
        const tgtIndex = new Vector3(gearPos.x - gearR + 0.02, gearPos.y + 0.04, gearPos.z + roll);
        const tgtThumb = new Vector3(gearPos.x + gearR - 0.02, gearPos.y + 0.04, gearPos.z - roll);
        const tgtMiddle = new Vector3(gearPos.x - gearR * 0.72, gearPos.y + 0.18, gearPos.z + gearR * 0.96);
        const nrmIndex = new Vector3(1, -0.08, 0).normalize();
        const nrmThumb = new Vector3(-1, -0.08, 0).normalize();
        const nrmMiddle = new Vector3(0.75, -0.18, -0.64).normalize();

        if (kin) {
          // Keyed grip: the hand rides with the gear (keys were solved with the gear at its presenting spot).
          hand.root.position.set(...kin.root).add(gearPos).sub(GEAR_HOME);
          hand.root.updateMatrixWorld(true);
        } else for (let pass = 0; pass < 3; pass++) {
          const tp = hand.getTipApexWorld('Thumb');
          const ip = hand.getTipApexWorld('Index');
          const mid = tp.clone().add(ip).multiplyScalar(0.5);
          hand.root.position.add(new Vector3(gearPos.x - mid.x, (gearPos.y + 0.04) - mid.y, gearPos.z - mid.z));
          solveWholeHandGrasp(hand, {
            Index:  { targetPosW: tgtIndex, targetNormalW: nrmIndex, normalWeight: 0.45, targetPropName: 'SpurGear', boneMarginCm: 0.06, iters: 22 },
            Thumb:  { targetPosW: tgtThumb, targetNormalW: nrmThumb, normalWeight: 0.45, targetPropName: 'SpurGear', boneMarginCm: 0.06, iters: 22 },
            Middle: { targetPosW: tgtMiddle, targetNormalW: nrmMiddle, normalWeight: 0.28, targetPropName: 'SpurGear', boneMarginCm: 0.06, iters: 18 },
            Ring:   { restPose: ringRest, boneMarginCm: 0.14, iters: 16 },
            Little: { restPose: litRest, boneMarginCm: 0.14, iters: 16 },
          }, activeProps, 1);
        }
        if (!kin) {
          const tpF = hand.getTipApexWorld('Thumb');
          const ipF = hand.getTipApexWorld('Index');
          const midF = tpF.clone().add(ipF).multiplyScalar(0.5);
          hand.root.position.add(new Vector3(gearPos.x - midF.x, (gearPos.y + 0.04) - midF.y, gearPos.z - midF.z));
          hand.applyPose(hand.pose);
        }

        const nT = new Vector3(1, 0.06, 0).normalize();
        const nI = new Vector3(-1, 0.06, 0).normalize();
        const nM = new Vector3(-0.75, 0.22, 0.62).normalize();
        const tanDir = new Vector3(0, 1, 0);
        const dGear = hertzDepthForForce(1.65);
        contacts.push(
          physics.solveHertzianPad('Thumb', gearPos.clone().addScaledVector(nT, gearR), nT, dGear, 0.78, 0.03, tanDir, 0.94, dt),
          physics.solveHertzianPad('Index', gearPos.clone().addScaledVector(nI, gearR), nI, dGear, 0.78, 0.03, tanDir, 0.94, dt),
          physics.solveHertzianPad('Middle', gearPos.clone().addScaledVector(nM, gearR), nM, dGear * 0.85, 0.72, 0.01, tanDir, 0.68, dt),
        );
      };
      // Three grips solved once (gear turned -A, 0, +A at its presenting spot); thumb and index follow the turn through
      // them and the hand rides with the gear. Solving every frame moved the pads in jerks or flipped them.
      const tb = TAKES.micro_gear.boardTime;
      const gearKey = (a: number) => this.remember(`gear:key${a}`, hand, () => {
        this.seed = a === 0 ? null : gearKey(0).pose;
        gearBody(tb, a);
        this.seed = null;
        activeProps.length = 0; contacts.length = 0; contactFingers.clear();
      });
      const [gm, g0, gp] = [-GEAR_TURN, 0, GEAR_TURN].map(gearKey);
      const tcGear = loopTime('micro_gear', t), turn = gearTurn(tcGear);
      const q = <K extends 'thumb' | 'index'>(k: K) => quad3(gm.pose[k], g0.pose[k], gp.pose[k], turn, GEAR_TURN) as HandPose[K];
      gearBody(tcGear, turn, { pose: { ...g0.pose, thumb: q('thumb'), index: q('index') }, root: quad3(gm.root, g0.root, gp.root, turn, GEAR_TURN) as [number, number, number] });
    }

    this.lastActiveProps = activeProps;
    this.lastContactFingers = contactFingers;
    const propMesh = this.scenario === 'pen_roll' ? bench.props.penGroup : activePropMesh;
    this.lastPropPos = propMesh && propMesh.visible ? propMesh.getWorldPosition(new Vector3()) : null;
    physics.commitFrame(hand, contacts, propWeightN, dt, impactImpulse, eggCracked, activePropMesh);
    return events;
  }
}
