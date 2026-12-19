/**
 * TENDON LAB — G1 · gear train (`gear_train.ts`). Four wheels on a plate, the second one missing. The right hand takes
 * it off its stand, finds the pin, sinks it until its teeth sit on its neighbours' teeth, turns it half a tooth and
 * feels it drop into mesh. The left hand then drags the big wheel round by its rim and the whole train runs: every
 * wheel turns at the speed its tooth count gives it.
 */
import { Group, Quaternion, Vector3 } from 'three';
import type { BenchMaterials } from '../world/materials';
import type { PropObstacle } from '../sim/collision';
import { mirrorRig } from '../sim/peel_grips';
import type { RigState } from '../sim/pose_slew';
import { about, bezierV, ease, relaxed, shift, Track, type Rigid } from '../sim/rig_track';
import { ramp, type TakeEvent } from '../sim/takes';
import grips from './grips/gear.json';
import { alongKeys, fadeAt, phaseOf, rigOf } from './timeline';
import { gearGeometry, jewelGeometry, lathe, meshAngle, part, pinGeometry, pitchR, plateGeometry, rubyMaterial, tipR, type GearSpec } from './parts';
import type { AssemblyFrame, AssemblyScene } from './types';

const M = 0.1, WIDTH = 0.5, BORE = 0.19;
const PLATE = new Vector3(3, 0, 3), PLATE_TOP = 0.6, PLANE = 2.0, PIN_TOP = 3.3;
const spec = (teeth: number, spokes: number): GearSpec => ({ teeth, module: M, width: WIDTH, bore: BORE, spokes, hub: 0.46 });
/** Wheels in order of drive, centres relative to the plate. */
const WHEELS = [
  { g: spec(48, 6), x: -3.6, z: 0.6 }, { g: spec(30, 5), x: 0, z: -0.9 }, { g: spec(20, 0), x: 2.0, z: 0.6 }, { g: spec(44, 6), x: 5.0, z: -0.513 },
];
const MISSING = 1;
const STAND = new Vector3(12.4, 0, 7.6);
/** How long the train coasts: it loses speed with this time constant. */
const COAST_S = 3.2;

const at3 = (w: { x: number; z: number }) => new Vector3(PLATE.x + w.x, PLANE, PLATE.z + w.z);

export function createGearTrain(mats: BenchMaterials): AssemblyScene {
  const group = new Group();
  group.name = 'GearTrain';
  const centres = WHEELS.map(at3), ruby = rubyMaterial();
  part(plateGeometry(14.4, 7.2, PLATE_TOP, PLATE_TOP, 0.8), mats.anodized, group, 'TrainPlate').position.set(PLATE.x + 0.7, 0, PLATE.z);
  const meshes = WHEELS.map((w, i) => {
    const c = centres[i];
    part(pinGeometry(0.18, PLATE_TOP, PIN_TOP), mats.stainless, group, 'TrainPin').position.set(c.x, 0, c.z);
    part(lathe([[0.2, 0], [0.62, 0], [0.62, 0.16], [0.36, 0.3], [0.36, PLANE - WIDTH / 2 - PLATE_TOP - 0.02], [0.2, PLANE - WIDTH / 2 - PLATE_TOP - 0.02]]), mats.brass, group, 'TrainCollar').position.set(c.x, PLATE_TOP, c.z);
    const m = part(gearGeometry(w.g), mats.brassGear, group, `TrainWheel${i}`);
    const j = part(jewelGeometry(0.34, 0.12), ruby, group, 'TrainJewel');
    j.position.y = WIDTH / 2;
    m.add(j);
    m.position.copy(c);
    return m;
  });
  part(lathe([[0, 0], [1.5, 0], [1.5, 0.18], [1.36, 0.3], [0.42, 0.42], [0.42, PLANE - WIDTH / 2 - 0.02], [0.18, PLANE - WIDTH / 2 - 0.02], [0.18, PIN_TOP - 0.5], [0.08, PIN_TOP - 0.38], [0, PIN_TOP - 0.38]]), mats.brass, group, 'GearStand').position.copy(STAND);
  for (const [x, z] of [[-6, -2.9], [7.4, -2.9], [-6, 2.9], [7.4, 2.9]]) part(lathe([[0, 0.3], [0.16, 0.3], [0.2, 0.14], [0.4, 0.2], [0.46, 0.12], [0.46, 0], [0, 0]], 28), mats.stainless, group, 'PlateScrew').position.set(PLATE.x + x, PLATE_TOP, PLATE.z + z);

  // ---- Schedule --------------------------------------------------------------------------------------------------
  const home = centres[MISSING], stand = STAND.clone().setY(PLANE);
  const closed = mirrorRig(rigOf(grips.place.closed)), open = mirrorRig(rigOf(grips.place.open));
  const on = (r: RigState, c: Vector3) => shift(r, c.x, c.y, c.z);
  const restR = relaxed(shift(on(open, stand), 5, 4.5, -1));
  const R = new Track(restR), events: TakeEvent[] = [{ t: 0, label: 'Reach' }], mark = (t: number, label: string) => events.push({ t, label });
  const clicks: { t: number; v: number }[] = [];
  type GearSeg = { t0: number; t1: number; f: (u: number) => { p: Vector3; yaw: number } };
  const gearSegs: GearSeg[] = [];
  const up = (c: Vector3, y: number) => new Vector3(c.x, y, c.z);
  R.until(0.5).path([shift(on(open, stand), 0.5, 3.4, 0), on(open, stand)]).path([on(closed, stand)], 0.35);
  const grabbed = R.t;
  R.wait(0.12);
  let cur = { p: stand.clone(), yaw: 0 };
  /** Move the held wheel: the hand turns and travels with it as one body. */
  const carry = (f: (u: number) => { p: Vector3; yaw: number }, dur: number) => {
    const t0 = R.t, a = cur;
    R.carry((u): Rigid => {
      const b = f(u), m = about(a.p, new Vector3(0, 1, 0), a.yaw - b.yaw);   // yaw is measured atan2(z, x), opposite to +Y
      m.p.add(b.p).sub(a.p);
      return m;
    }, dur);
    gearSegs.push({ t0, t1: R.t, f });
    cur = f(1);
  };
  const go = (pts: Vector3[], dur: number, yaw = cur.yaw, e = ease) => { const y0 = cur.yaw; carry((u) => ({ p: bezierV(pts, e(u)), yaw: y0 + (yaw - y0) * ease(u) }), dur); };
  const TOOTH = (2 * Math.PI) / WHEELS[MISSING].g.teeth, off = new Vector3(0.2, 0, 0.14);
  mark(R.t, 'Carry');
  go([stand, up(stand, 5.4), up(home, 6.2).add(off), up(home, 4.5).add(off)], 1.5, 0.42 * TOOTH);
  mark(R.t, 'Find the pin');
  const touch = PIN_TOP + WIDTH / 2;
  go([cur.p, up(home, touch).add(off)], 0.45);
  clicks.push({ t: R.t, v: 0.25 });
  // Feeling for the hole: a small closing spiral on top of the pin until the bore finds it.
  { const c = up(home, touch); carry((u) => { const k = 1 - ease(u), a = u * 7.5; return { p: c.clone().add(new Vector3(off.x * Math.cos(a) - off.z * Math.sin(a), 0, off.x * Math.sin(a) + off.z * Math.cos(a)).multiplyScalar(k)), yaw: 0.42 * TOOTH }; }, 1.1); }
  clicks.push({ t: R.t, v: 0.35 });
  const blocked = PLANE + WIDTH;
  go([cur.p, up(home, blocked)], 0.5);
  clicks.push({ t: R.t, v: 0.45 });
  R.wait(0.25); 
  mark(R.t, 'Feel for the teeth');
  // Teeth on teeth. Turn one way, overshoot, come back; it drops when tooth meets gap.
  { const y0 = cur.yaw, p = cur.p.clone(); carry((u) => ({ p, yaw: y0 + 0.16 * TOOTH * Math.sin(Math.PI * 2 * u) }), 0.7); }
  go([cur.p, cur.p], 0.6, 0);
  go([cur.p, up(home, PLANE)], 0.16, 0, (u) => u * u);
  const seated = R.t;
  clicks.push({ t: seated, v: 1 });
  mark(seated, 'In mesh');
  R.wait(0.35);
  const letGo = R.t;
  R.path([on(open, home)], 0.35).path([shift(on(open, home), 0.5, 3.8, 0), shift(on(open, home), 7, 5.5, -1), restR]);

  // ---- The left hand drags the big wheel round --------------------------------------------------------------------
  const big = centres[0], keys = grips.stroke.map((k) => on(rigOf(k), big)), degs = grips.stroke.map((k) => (k.deg * Math.PI) / 180);
  const N = keys.length;
  /** Rig with the pad `u` (0..1) along the stroke: from the far side (small angle) towards the palm. */
  const strokeRig = (u: number): RigState => alongKeys(keys, 1 - u);
  const a0 = degs[N - 1], a1 = degs[0], off1 = (r: RigState) => shift(r, 0, 0.1, 1.0);
  const restL = shift(off1(strokeRig(0)), -5, 4, 1);
  const L = new Track(restL), strokes: { t0: number; t1: number }[] = [];
  L.until(letGo - 0.4).path([shift(off1(strokeRig(0)), -1.5, 1.5, 1), off1(strokeRig(0))]);
  L.until(letGo + 0.9);
  for (let i = 0; i < 5; i++) {
    L.path([strokeRig(0)], 0.16);
    const t0 = L.t;
    if (i === 0) mark(t0, 'Drive it');
    // Starts slow the first time, then catches the turning wheel; always leaves it at full speed.
    L.push((u) => strokeRig(i === 0 ? u * u : 0.45 * u + 0.55 * u * u), i === 0 ? 0.55 : 0.3);
    strokes.push({ t0, t1: L.t });
    L.path([off1(strokeRig(1))], 0.12);
    if (i < 4) L.path([off1(strokeRig(0))], 0.2);
  }
  const letRun = L.t;
  mark(letRun, 'Running');
  L.path([shift(off1(strokeRig(1)), -2, 2, 1), restL]);
  const length = Math.ceil(Math.max(R.t, letRun + 5.2));

  // Wheel angle: the pad drives it while it is the faster of the two; otherwise it coasts. Integrated once.
  const H = 1 / 480, spin = new Float32Array(Math.ceil(length / H) + 2), speed = new Float32Array(spin.length);
  for (let i = 1, v = 0; i < spin.length; i++) {
    const t = i * H, s = strokes.find((x) => t > x.t0 && t <= x.t1);
    v *= Math.exp(-H / COAST_S);
    v = Math.max(0, v - 0.12 * H);
    if (s) {
      const k = strokes.indexOf(s), g = (q: number) => { const u = Math.max(0, Math.min(1, (q - s.t0) / (s.t1 - s.t0))); return a0 + (a1 - a0) * (k === 0 ? u * u : 0.45 * u + 0.55 * u * u); };
      v = Math.max(v, (g(t) - g(t - H)) / H);
    }
    spin[i] = spin[i - 1] + v * H;
    speed[i] = v;
  }
  const sample = (a: Float32Array, t: number) => { const k = Math.max(0, Math.min(a.length - 2, t / H)), i = Math.floor(k); return a[i] + (a[i + 1] - a[i]) * (k - i); };

  // Phases at rest: wheel 1 in mesh at yaw 0, its neighbours cut to fit it, the last wheel to fit the third.
  const r = WHEELS.map((w) => pitchR(w.g)), dirTo = (a: number, b: number) => Math.atan2(centres[b].z - centres[a].z, centres[b].x - centres[a].x);
  const rest = [meshAngle(0, dirTo(1, 0), r[1], r[0], M), 0, meshAngle(0, dirTo(1, 2), r[1], r[2], M), 0];
  rest[3] = meshAngle(rest[2], dirTo(2, 3), r[2], r[3], M);

  const gearAt = (t: number) => {
    let g = { p: stand, yaw: 0 };
    for (const s of gearSegs) { if (t >= s.t1) g = s.f(1); else if (t >= s.t0) { g = s.f((t - s.t0) / (s.t1 - s.t0)); break; } }
    return g;
  };
  const wrap = (t: number) => ((t % length) + length) % length;
  const pins: PropObstacle[] = [...centres.map((c) => ({ kind: 'capsule' as const, name: 'TrainPin', a: new Vector3(c.x, PLATE_TOP, c.z), b: new Vector3(c.x, PIN_TOP - 0.18, c.z), radius: 0.18 })),
    { kind: 'capsule', name: 'GearStand', a: new Vector3(STAND.x, 0.2, STAND.z), b: new Vector3(STAND.x, PIN_TOP - 0.6, STAND.z), radius: 0.2 }, { kind: 'floor', name: 'TrainPlate', y: PLATE_TOP }];
  const axis = new Vector3(0, 1, 0);

  const at = (time: number): AssemblyFrame => {
    const t = wrap(time), g = gearAt(t), held = t >= grabbed - 1e-6 && t <= letGo + 1e-6;
    const s = strokes.find((x) => t >= x.t0 && t <= x.t1), v = sample(speed, t);
    return {
      left: { rig: L.at(t), pads: t > letGo ? ['Index'] : [], forceN: s ? 1.6 : 0 },
      right: { rig: R.at(t), pads: ['Thumb', 'Index'], forceN: held ? 1.4 * ramp(grabbed, grabbed + 0.1, t + 0.02) : 0 },
      props: [...centres.map((c, i): PropObstacle => ({ kind: 'disc', name: `Wheel${i}`, center: i === MISSING ? g.p : c, axis, radius: tipR(WHEELS[i].g), halfHeight: WIDTH / 2 })), ...pins],
      parts: [{ id: 'wheel', pos: [g.p.x, g.p.y, g.p.z], by: held ? 'hand' : 'rest' }],
      done: t >= seated ? 0.5 + 0.5 * Math.min(1, sample(spin, t) / (2 * Math.PI)) : 0,
      status: v > 0.05 ? `${((v * 60) / (2 * Math.PI)).toFixed(0)} RPM IN · ${((v * 60 * r[0]) / (2 * Math.PI * r[2])).toFixed(0)} RPM OUT` : t >= seated ? 'IN MESH' : 'WHEEL 2 OF 4 OUT',
      phase: phaseOf(events, t), fade: fadeAt(t, length),
      click: clicks.reduce((m, c) => (t >= c.t && t < c.t + 0.05 ? Math.max(m, c.v) : m), 0), whirr: Math.min(1, v / 6),
    };
  };
  const q = new Quaternion();
  const show = (time: number) => {
    const t = wrap(time), g = gearAt(t), s = sample(spin, t);
    // Meshed wheels turn opposite ways, at speeds in inverse proportion to their size.
    const turn = [s, (-s * r[0]) / r[1], (s * r[0]) / r[2], (-s * r[0]) / r[3]];
    meshes.forEach((m, i) => {
      m.position.copy(i === MISSING ? g.p : centres[i]);
      m.quaternion.copy(q.setFromAxisAngle(axis, -(rest[i] + turn[i] + (i === MISSING ? g.yaw : 0))));
    });
  };
  return { id: 'gear_train', group, length, events, at, show };
}
