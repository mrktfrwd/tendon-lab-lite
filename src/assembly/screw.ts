/**
 * TENDON LAB — S1 · starting a screw (`screw.ts`). A brass plate is held at one end only, so its free end stands proud of
 * the granite. The hand lifts a thumbscrew out of its block, feels for the hole, finds the thread and turns it in with
 * its fingertips: a twist, let go, turn back, take hold again. The screw sinks exactly one pitch (1 mm, M6) per turn and
 * the head draws the plate down flat.
 */
import { Group, Quaternion, Vector3 } from 'three';
import type { PropObstacle } from '../sim/collision';
import { mirrorRig } from '../sim/peel_grips';
import type { RigState } from '../sim/pose_slew';
import { about, bezierV, ease, mix, moved, shift, Track, type Rigid } from '../sim/rig_track';
import { ramp, type TakeEvent } from '../sim/takes';
import type { BenchMaterials } from '../world/materials';
import grips from './grips/screw.json';
import { gearGeometry, lathe, part, plateGeometry, threadGeometry } from './parts';
import { alongKeys, fadeAt, phaseOf, rigOf } from './timeline';
import type { AssemblyFrame, AssemblyScene } from './types';

const PITCH = 0.1;
/** Screw, from the height the pads hold it at: underside of the head, top of the head, shank length. */
const HEAD_R = 0.8, UNDER = -0.75, HEAD_TOP = 0.35, SHANK = 1.05;
const PLATE_T = 0.4, HOLE = new Vector3(7.5, 0, 5), FIXED = new Vector3(2.5, 0, 5);   // both on the bench's own 25 mm M6 grid
const BLOCK = new Vector3(14, 0, 7.5), BLOCK_H = 1.3;
/** How far the free end of the plate stands up, and the turns of thread from first bite to tight. */
const PROUD = 0.14, TURNS = 1.5;

export function createScrew(mats: BenchMaterials): AssemblyScene {
  const group = new Group();
  group.name = 'ThumbScrew';
  const makeScrew = () => {
    const g = new Group();
    const head = part(gearGeometry({ teeth: 56, module: (2 * HEAD_R) / 58, width: 0.8, bore: 0.02 }), mats.stainless, g, 'ScrewKnurl');
    head.position.y = HEAD_TOP - 0.5;
    part(lathe([[0, HEAD_TOP], [0.52, HEAD_TOP], [0.7, HEAD_TOP - 0.06], [0.74, HEAD_TOP - 0.12], [0.74, UNDER + 0.14], [0.62, UNDER], [0.3, UNDER], [0.265, UNDER - 0.04], [0.265, UNDER - SHANK + 0.1], [0.18, UNDER - SHANK], [0, UNDER - SHANK]]), mats.stainless, g, 'ScrewBody');
    part(threadGeometry(0.29, PITCH, (SHANK - 0.2) / PITCH, UNDER - SHANK + 0.08, 0.034), mats.stainless, g, 'ScrewThread');
    // A turned ring and a witness dot, so every bit of rotation can be read from above.
    part(lathe([[0.3, HEAD_TOP + 0.001], [0.34, HEAD_TOP + 0.012], [0.38, HEAD_TOP + 0.001]]), mats.brass, g, 'ScrewRing');
    const dot = part(lathe([[0, 0.02], [0.06, 0.02], [0.07, 0], [0, 0]], 20), mats.anodized, g, 'ScrewDot');
    dot.position.set(0.5, HEAD_TOP, 0);
    group.add(g);
    return g;
  };
  const plate = new Group();
  group.add(plate);
  const span = HOLE.x - FIXED.x;
  part(plateGeometry(span + 3.2, 2.7, PLATE_T, PLATE_T, 0.5, [{ x: -span / 2, z: 0, r: 0.34 }, { x: span / 2, z: 0, r: 0.34 }]), mats.brass, plate, 'ClampPlate').position.x = span / 2;
  plate.position.copy(FIXED);
  const fixed = makeScrew(), screw = makeScrew();
  fixed.position.set(FIXED.x, PLATE_T - UNDER, FIXED.z);
  part(plateGeometry(3, 3, BLOCK_H, BLOCK_H, 0.35, [{ x: 0, z: 0, r: 0.34 }]), mats.anodized, group, 'ScrewBlock').position.copy(BLOCK);

  const seatY = PLATE_T - UNDER, up = (c: Vector3, y: number) => new Vector3(c.x, y, c.z);
  const stored = up(BLOCK, BLOCK_H - UNDER), bite = seatY + TURNS * PITCH + 0.02;
  const keys = grips.on.map((k) => mirrorRig(rigOf(k))), mid = mirrorRig(rigOf(grips.mid)), off = mirrorRig(rigOf(grips.off)), open = mirrorRig(rigOf(grips.open));
  const lift = off.joints.map((v, i) => v - mid.joints[i]);
  const on = (r: RigState, c: Vector3) => shift(r, c.x, c.y, c.z), Y = new Vector3(0, 1, 0);
  const deg = grips.deg.map((d) => (d * Math.PI) / 180), fingerTurn = deg[deg.length - 1] - deg[0], wristTurn = 0.34;
  // Solved for the hand on the other side: its twist runs the other way round once mirrored.
  /** Hand on the screw at `u` of a tightening stroke (0 wound back, 1 wound on), pads `free` off the head. */
  const twist = (c: Vector3, u: number, free = 0): RigState => {
    const k = alongKeys(keys, 1 - u), r = on({ ...k, joints: k.joints.map((v, i) => v + lift[i] * free) }, c);
    return moved(r, about(c, Y, -(u - 0.5) * wristTurn));
  };

  const R = new Track(on(shift(open, 6, 5, -1), stored)), events: TakeEvent[] = [{ t: 0, label: 'Reach' }], mark = (t: number, label: string) => events.push({ t, label });
  const clicks: { t: number; v: number }[] = [];
  type S = { t0: number; t1: number; f: (u: number) => { p: Vector3; turn: number } };
  const segs: S[] = [], holds: [number, number][] = [];
  R.until(0.5).path([on(shift(open, 0.5, 3.4, 0), stored), on(open, stored)]).path([twist(stored, 0)], 0.4);
  let from = R.t, cur = { p: stored.clone(), turn: 0 };
  R.wait(0.12);
  const go = (pts: Vector3[], dur: number, e = ease) => {
    const t0 = R.t, a = pts[0];
    R.carry((u): Rigid => ({ q: new Quaternion(), p: bezierV(pts, e(u)).sub(a) }), dur);
    const turn = cur.turn, f = (u: number) => ({ p: bezierV(pts, e(u)), turn });
    segs.push({ t0, t1: R.t, f });
    cur = f(1);
  };
  mark(R.t, 'Carry');
  const aside = new Vector3(-0.16, 0, 0.12), lip = PLATE_T + PROUD + SHANK - UNDER;
  go([stored, up(stored, 5.2), up(HOLE, 6).add(aside), up(HOLE, lip + 0.5).add(aside)], 1.4);
  mark(R.t, 'Find the hole');
  go([cur.p, up(HOLE, lip).add(aside)], 0.35);
  clicks.push({ t: R.t, v: 0.3 });
  { const t0 = R.t, p0 = cur.p.clone(), f = (u: number) => { const k = 1 - ease(u), a = u * 6.5, o = new Vector3(aside.x * Math.cos(a) - aside.z * Math.sin(a), 0, aside.x * Math.sin(a) + aside.z * Math.cos(a)); return { p: up(HOLE, lip).add(o.multiplyScalar(k)), turn: 0 }; };
    R.carry((u) => ({ q: new Quaternion(), p: f(u).p.sub(p0) }), 0.9); segs.push({ t0, t1: R.t, f }); cur = f(1); }
  go([cur.p, up(HOLE, bite)], 0.3);
  clicks.push({ t: R.t, v: 0.5 });
  R.wait(0.2);
  mark(R.t, 'Turn it in');
  const stroke = fingerTurn + wristTurn, total = TURNS * Math.PI * 2, n = Math.ceil(total / stroke);
  const yAt = (turn: number) => Math.max(seatY, bite - 0.02 - (turn / (2 * Math.PI)) * PITCH);
  let turn = 0;
  for (let i = 0; i < n; i++) {
    const t0 = R.t, a = turn, b = Math.min(total, turn + stroke), k = (b - a) / stroke;
    // The last two twists are slow: the plate is pulling back.
    const heavy = i >= n - 2 ? 0.75 + 0.35 * (i - n + 2) : 0;
    const f = (u: number) => { const q = a + (b - a) * ease(u); return { p: up(HOLE, yAt(q)), turn: q }; };
    R.push((u) => twist(f(u).p, k * ease(u)), Math.max(0.3, heavy));
    segs.push({ t0, t1: R.t, f });
    cur = f(1); turn = b;
    if (i === n - 1) break;
    holds.push([from, R.t]);
    const p = cur.p;
    R.push((u) => mix(twist(p, k), twist(p, k, 1), ease(u)), 0.09);
    R.push((u) => twist(p, k * (1 - ease(u)), 1), 0.2);
    R.push((u) => mix(twist(p, 0, 1), twist(p, 0), ease(u)), 0.09);
    from = R.t;
    if (i === n - 4) mark(R.t, 'Draw it down');
  }
  const tight = R.t;
  clicks.push({ t: tight, v: 1 });
  mark(tight, 'Tight');
  R.wait(0.4);
  holds.push([from, R.t]);
  const letGo = R.t;
  R.path([on(open, cur.p)], 0.35).path([on(shift(open, 0.5, 3.6, 0), cur.p), on(shift(open, 5, 4.5, -1), up(HOLE, 3)), on(shift(open, 6, 5, -1), stored)]);
  const length = Math.ceil(R.t + 1.6);

  const stateAt = (t: number) => {
    let g = { p: stored, turn: 0 };
    for (const s of segs) { if (t >= s.t1) g = s.f(1); else if (t >= s.t0) { g = s.f((t - s.t0) / (s.t1 - s.t0)); break; } }
    return g;
  };
  /** Height of the plate at its free hole: its own spring until the head presses it down. */
  const plateLift = (headY: number, over: boolean) => Math.max(0, over ? Math.min(PROUD, headY + UNDER - PLATE_T) : PROUD);
  const wrap = (t: number) => ((t % length) + length) % length;
  const over = (p: Vector3) => Math.hypot(p.x - HOLE.x, p.z - HOLE.z) < 0.02;
  const at = (time: number): AssemblyFrame => {
    const t = wrap(time), g = stateAt(t), h = holds.find(([a, b]) => t >= a - 1e-6 && t <= b + 1e-6);
    const done = Math.min(1, g.turn / total), top = PLATE_T + plateLift(g.p.y, over(g.p));
    return {
      left: null,
      right: { rig: R.at(t), pads: ['Thumb', 'Index'], forceN: h && t < letGo ? (done > 0.85 ? 3.4 : 1.8) * ramp(h[0], h[0] + 0.05, t + 0.03) : 0 },
      props: [
        { kind: 'disc', name: 'ScrewHead', center: g.p.clone().setY(g.p.y + (HEAD_TOP + UNDER) / 2), axis: Y, radius: HEAD_R, halfHeight: (HEAD_TOP - UNDER) / 2 },
        { kind: 'disc', name: 'FixedScrew', center: new Vector3(FIXED.x, seatY + (HEAD_TOP + UNDER) / 2, FIXED.z), axis: Y, radius: HEAD_R, halfHeight: (HEAD_TOP - UNDER) / 2 },
        { kind: 'disc', name: 'ClampPlate', center: new Vector3(HOLE.x, top / 2, HOLE.z), axis: Y, radius: 1.35, halfHeight: top / 2 },
        { kind: 'disc', name: 'ScrewBlock', center: new Vector3(BLOCK.x, BLOCK_H / 2, BLOCK.z), axis: Y, radius: 1.5, halfHeight: BLOCK_H / 2 },
        { kind: 'floor', name: 'GraniteFloor', y: 0 },
      ] as PropObstacle[],
      parts: [{ id: 'screw', pos: [g.p.x, g.p.y, g.p.z], by: h ? 'hand' : 'rest' }],
      done: t >= tight ? 1 : done * 0.99,
      status: t >= tight ? 'PLATE FLAT' : g.turn > 0 ? `${(g.turn / (2 * Math.PI)).toFixed(1)} TURNS · ${((bite - 0.02 - g.p.y) * 10).toFixed(1)} MM IN` : 'PLATE LOOSE',
      phase: phaseOf(events, t), fade: fadeAt(t, length),
      click: clicks.reduce((m, c) => (t >= c.t && t < c.t + 0.05 ? Math.max(m, c.v) : m), 0), whirr: 0,
    };
  };
  const show = (time: number) => {
    const g = stateAt(wrap(time));
    screw.position.copy(g.p);
    screw.rotation.y = -g.turn - 0.6;
    fixed.rotation.y = 1.1;
    plate.rotation.z = Math.asin(plateLift(g.p.y, over(g.p)) / span);
  };
  return { id: 'screw', group, length, events, at, show };
}
