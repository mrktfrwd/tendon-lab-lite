/**
 * TENDON LAB — N1 · threading a needle (`needle.ts`). The left hand draws the needle up out of its cork, the right takes
 * the waxed thread out of its clip and steers it at the eye. The first try lands on the steel below the eye and the tip
 * bends away; it backs off, aims again and goes through. The right hand then lets go, reaches over to the far side,
 * takes the tip and draws the thread through, and the left stands the threaded needle back in its cork. Both hands end
 * where they started, so the loop has no jump. The waxed leader is guided, with the loose thread simulated by rope.ts.
 */
import { CylinderGeometry, ExtrudeGeometry, Group, MeshStandardMaterial, Path, Quaternion, Shape, Vector3 } from 'three';
import { extractHandColliders, type PropObstacle } from '../sim/collision';
import type { MK4Hand } from '../sim/hand';
import { readRig, writeRig } from '../sim/played_motion';
import { mirrorRig } from '../sim/peel_grips';
import { bezierV, ease, shift, Track } from '../sim/rig_track';
import type { RigState } from '../sim/pose_slew';
import { ramp, type TakeEvent } from '../sim/takes';
import type { BenchMaterials } from '../world/materials';
import grips from './grips/needle.json';
import { lathe, part } from './parts';
import { Rope, TubeMesh, type Hold } from './rope';
import { fadeAt, phaseOf, rigOf } from './timeline';
import type { AssemblyFrame, AssemblyScene } from './types';

/** Where the eye is held, and which way the thread goes through it. */
const EYE = new Vector3(4, 10.6, 3), D = new Vector3(-0.83, 0, -0.56).normalize();
const POINT = 6.2, R_THREAD = 0.042;
/** Free thread ahead of the pads, and how far from the eye they stop. */
const FREE = 2.4, STOP = 0.95, FEED_AT = 1.5, TAKE_AT = 1.25;
const THREAD = 26, NODES = 131, CORK_TOP = 2.8, SINK = 0.8, SPOOL = new Vector3(16.5, 0, 8);
/** The thread waits in a slotted clip this far behind the pads; the hand lifts it up out of the slot. */
const CLIP_D = 1.4, CLIP_R = 0.28, LIFT = 0.5;

export function createNeedle(mats: BenchMaterials): AssemblyScene {
  const group = new Group();
  group.name = 'NeedleAndThread';
  const needle = new Group();
  group.add(needle);
  part(lathe([[0, -POINT], [0.012, -POINT + 0.02], [0.05, -POINT + 1.1], [0.085, -POINT + 2.4], [0.1, -2.2], [0.1, -0.75], [0.065, -0.62], [0.045, -0.57], [0, -0.55]], 28), mats.stainless, needle, 'NeedleShaft');
  // The eye: a flattened head with a long slot through it, facing along the thread.
  const head = new Shape(), slot = new Path();
  head.moveTo(-0.085, -0.62); head.bezierCurveTo(-0.17, -0.3, -0.19, 0.2, -0.07, 0.5); head.absarc(0, 0.5, 0.07, Math.PI, 0, true); head.bezierCurveTo(0.19, 0.2, 0.17, -0.3, 0.085, -0.62); head.closePath();
  slot.absellipse(0, 0.02, 0.085, 0.34, 0, Math.PI * 2, true);
  head.holes.push(slot);
  const eyeGeo = new ExtrudeGeometry(head, { depth: 0.1, bevelEnabled: true, bevelThickness: 0.025, bevelSize: 0.02, bevelSegments: 2, curveSegments: 24 });
  eyeGeo.translate(0, 0, -0.05);
  part(eyeGeo, mats.stainless, needle, 'NeedleEye').quaternion.setFromUnitVectors(new Vector3(0, 0, 1), D);
  const cork = new MeshStandardMaterial({ color: 0x9a6b3f, roughness: 0.95, metalness: 0, envMapIntensity: 0.4 });
  const red = new MeshStandardMaterial({ color: 0x8e1420, roughness: 0.62, metalness: 0, envMapIntensity: 0.7 });
  const stand = new Vector3(EYE.x, 0, EYE.z);
  part(lathe([[0, 0], [1.25, 0], [1.4, 0.12], [1.3, CORK_TOP - 0.1], [1.2, CORK_TOP], [0, CORK_TOP]], 40), cork, group, 'Cork').position.copy(stand);
  part(lathe([[1.34, 0.5], [1.46, 0.52], [1.46, 0.82], [1.34, 0.84]], 40), mats.brass, group, 'CorkBand').position.copy(stand);
  const spool = new Group();
  spool.position.copy(SPOOL);
  group.add(spool);
  part(lathe([[0, 0], [1.1, 0], [1.1, 0.18], [0.5, 0.3], [0.5, 2.1], [1.1, 2.22], [1.1, 2.4], [0.25, 2.4], [0.25, 2.2], [0, 2.2]], 40), mats.walnutBench, spool, 'SpoolBody');
  for (let i = 0; i < 20; i++) { const w = part(new CylinderGeometry(0.86 + 0.02 * Math.sin(i * 2.4), 0.86, 0.085, 36, 1), red, spool, 'SpoolThread'); w.position.y = 0.36 + i * 0.084; }
  const SPOOL_HOLD = new Vector3(SPOOL.x - 0.86, 1.9, SPOOL.z);

  // ---- Hands -----------------------------------------------------------------------------------------------------
  const hold = rigOf(grips.hold.closed), holdOpen = rigOf(grips.hold.open);
  const feed = mirrorRig(rigOf(grips.feed.closed)), feedOpen = mirrorRig(rigOf(grips.feed.open)), pull = mirrorRig(rigOf(grips.pull.closed)), pullOpen = mirrorRig(rigOf(grips.pull.open));
  const at3 = (r: typeof hold, c: Vector3) => shift(r, c.x, c.y, c.z);
  /** In transit the fingers fan out loosely and the thumb uncurls, so nothing sweeps through anything. */
  const FAN = [-0.14, -0.3, -0.42, -0.28, 0.03, -0.38, -0.5, -0.3, 0.1, -0.52, -0.7, -0.42, 0.18, -0.64, -0.8, -0.48];
  const transit = (r: RigState): RigState => ({ ...r, joints: [...r.joints.slice(0, 5), -0.25, -0.15, -0.05, ...FAN] });
  const events: TakeEvent[] = [{ t: 0, label: 'Pick them up' }], mark = (t: number, label: string) => events.push({ t, label });
  type S<T> = { t0: number; t1: number; f: (u: number) => T };
  const find = <T>(segs: S<T>[], t: number, first: T) => { let v = first; for (const s of segs) { if (t >= s.t1) v = s.f(1); else if (t >= s.t0) return s.f((t - s.t0) / (s.t1 - s.t0)); } return v; };
  const ID = new Quaternion();

  // Where each hand leaves the take; it starts there too, so the loop seam does not jump.
  const home = EYE.clone().setY(CORK_TOP - SINK + POINT), homeUp = home.clone().add(new Vector3(0, 0.9, 0));
  const lEnd = shift(at3(holdOpen, home), -8, 2.5, 3);
  const p0 = EYE.clone().addScaledVector(D, TAKE_AT), pts = [p0, p0.clone().add(new Vector3(-0.8, 0.6, -0.6)), EYE.clone().add(new Vector3(-1.6, 5.2, -2.6))];
  const pEnd = pts[2].clone(), opened = shift(at3(pullOpen, EYE), pEnd.x - p0.x, pEnd.y - p0.y, pEnd.z - p0.z);
  const rEnd = shift(opened, 12, 1, 4);

  // Left: takes the needle out of its cork and lifts it straight up until the eye is at EYE.
  const eyeSegs: S<Vector3>[] = [];
  const L = new Track(lEnd);
  const moveEye = (pts: Vector3[], dur: number) => { const t0 = L.t; L.carry((u) => ({ q: ID, p: bezierV(pts, ease(u)).sub(pts[0]) }), dur); eyeSegs.push({ t0, t1: L.t, f: (u) => bezierV(pts, ease(u)) }); };
  L.until(0.3).path([shift(at3(holdOpen, home), -3, 0.5, 1.5), at3(holdOpen, home)]).path([at3(hold, home)], 0.35);
  const lGrip = L.t;
  L.wait(0.15);
  mark(L.t, 'Bring them together');
  moveEye([home, homeUp], 0.7); moveEye([homeUp, EYE], 0.9);
  const lReady = L.t;

  // Right: `c` is where its pads hold the thread; the solved grip has them FEED_AT short of the eye.
  const feedRig = (c: Vector3) => at3(feed, c.clone().addScaledVector(D, FEED_AT));
  const feedOpenRig = (c: Vector3) => at3(feedOpen, c.clone().addScaledVector(D, FEED_AT));
  const cSegs: S<Vector3>[] = [], short = (d: number, y = 0) => EYE.clone().addScaledVector(D, -(FREE + d)).add(new Vector3(0, y, 0));
  const c0 = short(6, 1).add(new Vector3(2, 0, 1)), clip = c0.clone().addScaledVector(D, -CLIP_D);
  // The clip: a brass post with a split head; the thread lies in the slot between the jaws.
  part(lathe([[0, 0], [0.8, 0], [0.8, 0.12], [0.6, 0.2], [0, 0.2]], 40), mats.stainless, group, 'ClipFoot').position.copy(clip).setY(0);
  part(lathe([[0, 0], [0.1, 0], [0.1, clip.y - 0.35], [0, clip.y - 0.35]], 20), mats.brass, group, 'ClipPost').position.copy(clip).setY(0);
  const jaw = new Shape();
  jaw.moveTo(CLIP_R, 0); jaw.absarc(0, 0, CLIP_R, 0, Math.PI, false); jaw.closePath();
  const jawGeo = new ExtrudeGeometry(jaw, { depth: 0.5, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.02, bevelSegments: 2, curveSegments: 20 });
  jawGeo.rotateX(-Math.PI / 2);
  const jaws = new Group();
  jaws.position.copy(clip).setY(clip.y - 0.35);
  jaws.rotation.y = Math.atan2(-D.z, D.x);
  group.add(jaws);
  for (const side of [-1, 1]) { const m = part(jawGeo, mats.brass, jaws, 'ClipJaw'); m.position.z = side * 0.07; m.rotation.y = side > 0 ? Math.PI : 0; }
  let c = c0.clone();
  const R = new Track(rEnd);
  R.until(0.3).path([transit(shift(rEnd, -3, 1.5, -1)), transit(shift(feedOpenRig(c0), 3, 4, 2)), shift(feedOpenRig(c0), 0, 1.6, 0), feedOpenRig(c0)]).path([feedRig(c0)], 0.35);
  const rGrip = R.t;
  R.wait(0.15);
  const moveC = (pts: Vector3[], dur: number, e = ease) => { const t0 = R.t, all = [c, ...pts]; R.carry((u) => ({ q: ID, p: bezierV(all, e(u)).sub(all[0]) }), dur); cSegs.push({ t0, t1: R.t, f: (u) => bezierV(all, e(u)) }); c = bezierV(all, 1); };
  moveC([c0.clone().add(new Vector3(0, LIFT, 0))], 0.45);
  const lifted = R.t;
  R.until(Math.max(R.t, lReady - 0.7)); moveC([short(2.5, 0.3), short(0.6, -0.5)], 1.4);
  R.wait(0.25);
  const miss = R.t;
  mark(miss, 'First try');
  moveC([short(-0.35, -0.5)], 0.55);
  R.wait(0.3);
  mark(R.t, 'Missed. Back off');
  moveC([short(0.9, -0.2)], 0.5);
  R.wait(0.2);
  mark(R.t, 'Aim again');
  moveC([short(0.45, 0.12)], 0.6); moveC([short(0.3, 0)], 0.45);
  R.wait(0.25);
  const enter = R.t;
  mark(enter, 'Through the eye');
  moveC([EYE.clone().addScaledVector(D, -STOP)], 1.5);
  const through = R.t;
  R.wait(0.25);
  const release = R.t;
  const atC = c.clone().addScaledVector(D, FEED_AT);
  R.path([at3(feedOpen, atC)], 0.3);
  mark(R.t, 'Reach over');
  R.path([shift(at3(feedOpen, atC), 2.5, 0.5, 2.5), transit(shift(at3(feedOpen, atC), 5, 4, 2)), transit(shift(at3(pullOpen, EYE), 4, 6, 1)), shift(at3(pullOpen, EYE), 0, 3.6, 0)]);
  R.path([at3(pullOpen, EYE)], 0.4).path([at3(pull, EYE)], 0.35);
  const take = R.t;
  R.wait(0.2);
  mark(R.t, 'Draw it through');
  const pullFrom = R.t;
  R.carry((u) => ({ q: ID, p: bezierV(pts, ease(u)).sub(p0) }), 1.6);
  const drawn = R.t;
  R.wait(0.5);
  const drop = R.t;
  mark(drop, 'Stand it up');
  R.path([opened], 0.35).path([shift(opened, 4, 2.5, 1), rEnd]);
  L.until(drop + 0.5);
  moveEye([EYE, homeUp], 0.7); moveEye([homeUp, home], 0.8);
  const stood = L.t;
  L.wait(0.2);
  L.path([at3(holdOpen, home)], 0.35).path([shift(at3(holdOpen, home), -3, 0.5, 1.5), lEnd]);
  mark(stood + 0.3, 'Threaded');
  const length = Math.ceil(Math.max(L.t, R.t) + 2);
  const wrap = (t: number) => ((t % length) + length) % length;

  // ---- Thread ----------------------------------------------------------------------------------------------------
  const eyeAt = (t: number) => find(eyeSegs, t, home), padAt = (t: number) => find(cSegs, t, c0);
  const tipAt = (t: number) => bezierV(pts, ease(Math.max(0, Math.min(1, (t - pullFrom) / (drawn - pullFrom)))));
  // Keep a straight section on both sides of the bevel so the interpolated
  // tube cannot turn through the steel. Measure the pull from the far guide.
  const GUIDE = 0.35, tail = FREE - STOP - TAKE_AT;
  const exit = EYE.clone().addScaledVector(D, GUIDE);
  const throughAt = (t: number) => {
    if (t < enter) return -1;
    if (t < through) return FREE - padAt(t).distanceTo(EYE);
    if (t < pullFrom) return FREE - STOP;
    return tail + GUIDE + tipAt(t).distanceTo(exit);
  };
  const ropeStart = (s: number) => (s <= FREE + CLIP_D ? clip.clone().addScaledVector(D, FREE + CLIP_D - s) : clip.clone().lerp(SPOOL_HOLD, (s - FREE - CLIP_D) / (THREAD - FREE - CLIP_D)));
  const holds = (t: number): Hold[] => {
    const h: Hold[] = [
      { s: THREAD, p: SPOOL_HOLD },
      { s: THREAD - 0.4, p: SPOOL_HOLD.clone().add(new Vector3(-0.4, 0, 0)) },
    ];
    if (t < release) {
      // The waxed end leaves the clip and then the pinch along D. On the miss
      // it bends down in a circular arc of unchanged length against the shaft.
      const pad = padAt(t), reach = EYE.clone().sub(pad).dot(D) - 0.1 - R_THREAD;
      let angle = 0;
      if (t >= miss && t < enter && reach < FREE) {
        let lo = 0, hi = Math.PI / 2;
        for (let i = 0; i < 20; i++) {
          angle = (lo + hi) / 2;
          if (FREE * Math.sin(angle) > reach * angle) lo = angle;
          else hi = angle;
        }
      }
      const end = FREE + 0.6 + (t <= lifted ? CLIP_D : 0);
      const spacing = THREAD / (NODES - 1);
      for (let i = 0; i <= Math.round(end / spacing); i++) {
        const s = i * spacing, u = FREE - s;
        const p = pad.clone();
        if (angle && u > 0) {
          const r = FREE / angle;
          p.addScaledVector(D, r * Math.sin(u / r));
          p.y -= r * (1 - Math.cos(u / r));
        } else p.addScaledVector(D, u);
        h.push({ s, p });
      }
    } else {
      const s = throughAt(t), eye = eyeAt(t).clone();
      const slack = ramp(release + 0.1, release + 0.35, t) * (1 - ramp(take - 0.35, take, t));
      const sag = slack + ramp(drop, drop + 0.25, t);
      eye.y -= 0.18 * sag;
      for (const off of [-GUIDE, -GUIDE / 2, 0, GUIDE / 2, GUIDE]) {
        h.push({ s: s - off, p: eye.clone().addScaledVector(D, off) });
      }
      // The short waxed end stays presented for the far-side pinch until it
      // closes. Never snap a dangling tip up to the pads on the pickup frame.
      if (t < drop) {
        const end = tipAt(t).addScaledVector(D, -0.03 * slack);
        end.y -= 0.4 * slack;
        h.push({ s: tail, p: end });
        if (t < pullFrom) {
          // Hold the stiff length straight to the exit while the pads swap sides.
          for (let i = 1; i <= 4; i++) {
            h.push({ s: tail + i * 0.2, p: end.clone().lerp(eye.clone().addScaledVector(D, GUIDE), i * 0.2 / (TAKE_AT - GUIDE)) });
          }
        }
      }
    }
    return h;
  };
  let rope: Rope | null = null;
  const bake = (left: MK4Hand) => {
    const bench = [
      { a: stand, b: stand.clone().setY(CORK_TOP), r: 1.47 },
      { a: clip.clone().setY(0), b: clip.clone().setY(clip.y - 0.45), r: 0.15 },
      { a: clip.clone().setY(0), b: clip.clone().setY(0), r: 0.83 },
      { a: SPOOL, b: SPOOL.clone().setY(2.4), r: 1.13 },
    ];
    const saved = readRig(left);
    try {
      return new Rope({
        length: THREAD, nodes: NODES, radius: R_THREAD, seconds: length, floorY: 0, stiffness: 0.9, drag: 5, holds, start: ropeStart,
        solids: (t) => {
          const e = eyeAt(t);
          const solids = [...bench, { a: e.clone().setY(e.y - POINT), b: e.clone().setY(e.y - 0.5), r: 0.18 }];
          if (t > lifted) solids.push({ a: clip.clone().setY(clip.y - 0.35), b: clip.clone().setY(clip.y + 0.15), r: CLIP_R + 0.1 });
          // Loose ends fall across the holding fingers as the needle is lowered.
          if (t >= release && t < L.t) {
            writeRig(left, L.at(t));
            for (const c of extractHandColliders(left)) {
              if (c.group === 'Thumb' || c.group === 'Index') solids.push({ a: c.a, b: c.b, r: c.radius + (c.part === 'distBone' ? 0.18 : 0.26) });
            }
          }
          return solids;
        },
      });
    } finally {
      writeRig(left, saved);
    }
  };
  const tube = new TubeMesh(NODES, 8, R_THREAD, red, 3, 3, THREAD), line: Vector3[] = [];
  tube.mesh.name = 'WaxedThread';
  group.add(tube.mesh);

  const axis = new Vector3(0, 1, 0);
  const at = (time: number): AssemblyFrame => {
    const t = wrap(time), e = eyeAt(t), s = throughAt(t), rHold = (t >= rGrip && t < release) || (t >= take && t < drop), lHold = t >= lGrip && t < stood + 0.2;
    return {
      left: { rig: L.at(t), pads: ['Thumb', 'Index'], forceN: lHold ? 1.3 : 0 },
      right: { rig: R.at(t), pads: ['Thumb', 'Index'], forceN: rHold ? 0.7 * (t >= take ? ramp(take, take + 0.1, t) : 1) : 0 },
      props: [
        { kind: 'capsule', name: 'Needle', a: e.clone().add(new Vector3(0, 0.45, 0)), b: e.clone().add(new Vector3(0, -POINT + 0.3, 0)), radius: 0.1 },
        { kind: 'disc', name: 'Cork', center: stand.clone().setY(CORK_TOP / 2), axis, radius: 1.45, halfHeight: CORK_TOP / 2 },
        { kind: 'disc', name: 'Spool', center: SPOOL.clone().setY(1.2), axis, radius: 1.1, halfHeight: 1.2 },
        { kind: 'capsule', name: 'ThreadClip', a: clip.clone().setY(0), b: clip.clone().add(new Vector3(0, 0.15, 0)), radius: CLIP_R },
        { kind: 'floor', name: 'GraniteFloor', y: 0 },
      ] as PropObstacle[],
      parts: [{ id: 'needle', pos: [e.x, e.y, e.z], by: lHold ? 'hand' : 'rest' }],
      done: t < enter ? 0 : t < through ? 0.4 * ((t - enter) / (through - enter)) : t < drawn ? 0.4 + 0.4 * ramp(pullFrom, drawn, t) : t < stood ? 0.8 : 1,
      status: t < enter ? 'EYE 1.7 X 6.8 MM' : s < 0.05 ? 'ENTERING' : `${Math.round(s * 10)} MM THROUGH`,
      phase: phaseOf(events, t), fade: fadeAt(t, length), click: 0, whirr: t > pullFrom && t < drawn ? 0.25 : 0,
    };
  };
  const show = (time: number, left: MK4Hand) => {
    const t = wrap(time);
    needle.position.copy(eyeAt(t));
    tube.update((rope ??= bake(left)).at(t, line));
  };
  return { id: 'needle', group, length, events, at, show };
}
