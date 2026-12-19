/**
 * TENDON LAB — the bimanual peel as one complete take (`peel_take.ts`).
 *
 * The left hand taps a hard-boiled egg on the granite until the shell is crazed and sets it back in the cradle. The
 * two hands then take the shell off in four pieces, each steadying the egg while the other works: crown, right half,
 * left half, and, with the egg lifted clear of the cradle, the base cup. The bare egg is shown and set down whole.
 *
 * A pure function of time, like the single-hand takes (takes.ts): the schedule is built once from the solved grips
 * (peel_grips.ts), and every move is given the time it needs to stay inside the MK-IV's slew limits. While a hand
 * holds a piece of shell or the egg, its rig is that object's rigid motion applied to the grip, so a pad can never
 * slide on what it holds.
 *
 * This is authored motion, not a force simulation. The force law for the peel front is in peel_mechanics.ts.
 */
import { Quaternion, Vector3 } from 'three';
import { gripRig } from './peel_grips';
import type { RigState } from './pose_slew';
import { about, bezierV, ease, hinged, moved, relaxed, shift, then, Track, v3, type Rigid } from './rig_track';
export type { Rigid } from './rig_track';
import { ramp, type TakeEvent } from './takes';

export type PieceId = 'crown' | 'right' | 'left' | 'base';
export const PIECES: PieceId[] = ['crown', 'right', 'left', 'base'];

export interface PieceState {
  /** 0 bonded .. 1 the delamination front has crossed the whole piece. */
  peel: number;
  /** Motion of the piece since it was gripped (identity while bonded). */
  move: Rigid;
  /** Seconds since the hand let go of it, or -1. */
  fallAge: number;
  /** Seconds since it was gripped (negative before), when it is let go on that clock, and its motion at any moment of it. */
  age: number;
  dropAge: number;
  moveAt(age: number): Rigid;
  /** Centre of the egg when the piece was gripped: `move` applies to the piece as it sat there. */
  from: Vector3;
}
export interface PeelTakeFrame {
  left: RigState;
  right: RigState;
  eggPos: Vector3;
  eggQuat: Quaternion;
  /** Crack front: 0 none .. 1 the whole shell is crazed; it climbs from the tapped end. */
  crack: number;
  pieces: Record<PieceId, PieceState>;
  /** Pad force commanded on each hand (N); 0 = not touching. */
  leftN: number;
  rightN: number;
  /** Pads are on, closing onto or just leaving the surface (soft-pad rules apply in the audit). */
  leftPads: boolean;
  rightPads: boolean;
  leftHolds: 'shell' | 'egg' | 'none';
  rightHolds: 'shell' | 'egg' | 'none';
  /** Exposure factor for the cut at the loop seam. */
  fade: number;
  phase: string;
}

interface EggSeg { t0: number; t1: number; f: (u: number) => { p: Vector3; yaw: number } }

const TAP_LIFT = 1.0;
const FADE_S = 0.45;
/** Lift that clears the base cup of the cradle, and how far each hinge opens before the piece leaves the egg. */
export const PEEL_LIFT_CM = 3.4;
const HINGE_RAD = { crown: 0.5, right: 0.5, left: 0.5, base: 0.17 };

interface PieceTrack { from: Vector3; t0: number; tPeeled: number; tDrop: number; segs: { t0: number; t1: number; f: (u: number) => Rigid }[]; end: Rigid }
interface Hold { from: number; to: number; on: 'shell' | 'egg'; n: number }

function build(seat: Vector3) {
  const world = (r: RigState, dy = 0): RigState => shift(r, seat.x, seat.y + dy, seat.z);
  const g = (id: Parameters<typeof gripRig>[0], side: 'left' | 'right', open = false, dy = 0) => world(gripRig(id, side, open), dy);

  const restL = relaxed(shift(g('over', 'left', true), -5.0, 3.0, 0));
  const restR = relaxed(shift(g('crown', 'right', true), 11.0, 3.4, 0));
  const L = new Track(restL), R = new Track(restR);
  const events: TakeEvent[] = [{ t: 0, label: 'Reach' }];
  const mark = (t: number, label: string) => events.push({ t, label });
  const holdsL: Hold[] = [], holdsR: Hold[] = [];
  const egg: EggSeg[] = [];
  const taps: number[] = [];
  const pieces = {} as Record<PieceId, PieceTrack>;

  // ---- 1. Crack: pinch, carry to the open granite, tap three times, carry back ----------------------------------
  const overOpen = g('over', 'left', true), overUp = shift(overOpen, -0.5, 4.2, 0);
  L.until(0.5).path([overUp, overOpen]).path([g('over', 'left')], 0.4);
  let gripAt = L.t;
  L.wait(0.15);
  const eggMove = (pts: Vector3[], dur: number, eased = ease) => {
    const t0 = L.t, g0 = pts[0];
    L.carry((u) => ({ q: new Quaternion(), p: bezierV(pts, eased(u)).sub(g0) }), dur);
    egg.push({ t0, t1: L.t, f: (u) => ({ p: bezierV(pts, eased(u)), yaw: 0 }) });
  };
  const tapAt = new Vector3(seat.x - 0.4, 2.765, seat.z + 5.4), tapUp = tapAt.clone().setY(tapAt.y + TAP_LIFT);
  const over = (p: Vector3, y: number) => p.clone().setY(p.y + y);
  mark(L.t, 'Crack');
  eggMove([seat, over(seat, 3.4), over(tapUp, 2.4), tapUp], 0.9);
  for (let i = 0; i < 3; i++) {
    eggMove([tapUp, tapAt], 0.13, (u) => u * u);
    taps.push(L.t);
    if (i < 2) { L.wait(0.05); eggMove([tapAt, tapUp], 0.24); L.wait(0.06); }
  }
  L.wait(0.25);
  eggMove([tapAt, over(tapUp, 2.4), over(seat, 3.4), seat], 1.0);
  L.wait(0.1);
  holdsL.push({ from: gripAt, to: L.t, on: 'shell', n: 2.6 });
  L.path([g('over', 'left', true)], 0.3);

  // ---- 2. The left hand changes to the side hold; the right takes the crown off like a lid ------------------------
  const lowOpen = g('low', 'left', true);
  const lowOut = shift(lowOpen, -6.5, 0.6, 0);
  L.path([shift(overOpen, -1, 5, 0), relaxed(shift(lowOut, -1, 4, 0)), lowOut]).path([lowOpen]);
  L.path([g('low', 'left')], 0.35);
  const leftSteady = L.t;
  mark(leftSteady - 0.4, 'Lift the crown');

  /** Grip is closed on `id`: hinge it open, then carry it to `drop` (centre of mass offset from the egg) and let go. */
  const peel = (T: Track, id: PieceId, hinge: (a: number) => Rigid, via: Vector3[], opts: { peelS: number; turn?: Rigid }) => {
    const t0 = T.t, segs: PieceTrack['segs'] = [];
    const run = (f: (u: number) => Rigid, base: Rigid, dur: number) => {
      const s0 = T.t;
      // `carry` composes from the rig at its start, so hand it the motion relative to that start.
      const inv: Rigid = { q: base.q.clone().invert(), p: base.p.clone().negate().applyQuaternion(base.q.clone().invert()) };
      T.carry((u) => then(inv, f(u)), dur);
      segs.push({ t0: s0, t1: T.t, f });
    };
    const ID: Rigid = { q: new Quaternion(), p: new Vector3() };
    run((u) => hinge(HINGE_RAD[id] * ease(u)), ID, opts.peelS);
    const tPeeled = T.t, open = hinge(HINGE_RAD[id]);
    const pts = [new Vector3(), ...via];
    run((u) => { const d = bezierV(pts, ease(u)); return { q: open.q, p: open.p.clone().add(d) }; }, open, 0.8);
    T.wait(0.12);
    pieces[id] = { from: id === 'base' ? over(seat, PEEL_LIFT_CM) : seat, t0, tPeeled, tDrop: T.t, segs, end: segs[1].f(1) };
  };

  const crownOpen = g('crown', 'right', true);
  const reachCrown = new Track(restR).path([crownOpen]).t;
  R.until(Math.max(0.3, leftSteady - reachCrown - 0.15)).path([crownOpen]).path([g('crown', 'right')], 0.35);
  gripAt = R.t;
  R.wait(0.15);
  // Hinge at the index pad (far side): the thumb side of the cap rises first.
  peel(R, 'crown', (a) => hinged(new Vector3(seat.x - 1.62, seat.y + 1.5, seat.z), new Vector3(0, 0, 1), a, new Vector3(-0.6, 2.3, 0)),
    [new Vector3(0.6, 2.4, 0.2), new Vector3(8.4, 2.6, 6.2), new Vector3(8.4, -3.1, 6.2)], { peelS: 1.3 });
  holdsR.push({ from: gripAt, to: R.t, on: 'shell', n: 1.5 });
  R.path([moved(g('crown', 'right', true), pieces.crown.end)], 0.3);

  // ---- 3. Right half: the right hand comes back with the side hold and opens the half from the front ---------------
  const highOpen = g('high', 'right', true), highOut = shift(highOpen, 6.5, 1.0, 0);
  R.path([shift(R.rig, 1.0, 4.5, -1), relaxed(shift(highOut, 1, 3, 0)), highOut]).path([highOpen]).path([g('high', 'right')], 0.35);
  mark(R.t - 0.35, 'Peel the right half');
  gripAt = R.t;
  R.wait(0.12);
  peel(R, 'right', (a) => hinged(new Vector3(seat.x + 0.15, seat.y, seat.z - 2.12), new Vector3(0, 1, 0), a, new Vector3(0.6, 0, 0)),
    [new Vector3(3.4, 0.2, 0.3), new Vector3(6.4, 1.6, 1.6), new Vector3(7.0, -0.9, 1.2)], { peelS: 1.5 });
  holdsR.push({ from: gripAt, to: R.t, on: 'shell', n: 1.6 });
  R.path([moved(highOpen, pieces.right.end)], 0.3);

  // ---- 4. Change of roles: the right hand steadies the bare side, the left opens its half ---------------------------
  R.path([shift(R.rig, 2.0, 2.6, -0.6), highOut]).path([highOpen]).path([g('high', 'right')], 0.4);
  gripAt = R.t;
  mark(R.t - 0.4, 'Peel the left half');
  L.until(R.t + 0.12);
  const leftHalfAt = L.t;
  peel(L, 'left', (a) => hinged(new Vector3(seat.x - 0.23, seat.y, seat.z - 2.12), new Vector3(0, 1, 0), -a, new Vector3(-0.6, 0, 0)),
    [new Vector3(-3.4, 0.4, 0.3), new Vector3(-6.4, 2.6, 3.0), new Vector3(-6.8, 1.3, 3.0)], { peelS: 1.5 });
  holdsL.push({ from: leftSteady, to: L.t, on: 'shell', n: 1.3 });
  holdsR.push({ from: gripAt, to: pieces.left.tPeeled + 0.35, on: 'egg', n: 0.9 });
  void leftHalfAt;
  L.path([moved(lowOpen, pieces.left.end)], 0.3);
  R.until(pieces.left.tPeeled + 0.35).path([highOpen], 0.35);

  // ---- 5. Lift the bare egg; the right hand draws the base cup off downwards ----------------------------------------
  const bowlWide = g('bowl', 'right', true, PEEL_LIFT_CM);
  const bowlOpen = { ...bowlWide, joints: bowlWide.joints.map((v, i) => (i === 13 ? v + 0.1 : v)) }, bowlOut = shift(bowlOpen, 7, 1.5, 0);
  R.path([highOut]).path([relaxed(shift(highOut, 1, 0, 0)), bowlOut]);
  L.path([shift(L.rig, -2, 4.5, -1), relaxed(shift(overUp, -2, 2, 0)), overUp]).path([overOpen]).path([g('over', 'left')], 0.45);
  const leftPinch = L.t;
  L.wait(0.2);
  const up = over(seat, PEEL_LIFT_CM);
  // The middle finger tucks out of the way of the hand that is coming in underneath.
  const tucked = { ...L.rig, joints: L.rig.joints.map((v, i) => (i === 13 ? 0.04 : i === 14 ? -1.62 : i === 15 ? -0.8 : v)) };
  L.path([tucked], 0.3);
  mark(L.t, 'Lift');
  eggMove([seat, up], 1.0);
  R.until(L.t - 0.35).path([bowlOpen]).path([g('bowl', 'right', false, PEEL_LIFT_CM)], 0.4);
  mark(R.t - 0.4, 'Draw off the base');
  gripAt = R.t;
  R.wait(0.12);
  peel(R, 'base', (a) => hinged(new Vector3(up.x, up.y - 1.5, up.z - 1.9), new Vector3(1, 0, 0), a, new Vector3(0, -6.0, 0)),
    [new Vector3(0, -2.2, 0.2), new Vector3(2.6, -1.6, 2.5), new Vector3(2.6, -0.9, 7.2)], { peelS: 1.3 });
  holdsR.push({ from: gripAt, to: R.t, on: 'shell', n: 1.3 });
  R.path([moved(bowlOpen, pieces.base.end)], 0.3).path([shift(R.rig, 4, 4, -1), restR]);

  // ---- 6. Show the bare egg, set it down, leave -------------------------------------------------------------------
  L.until(pieces.base.tPeeled + 0.9);
  mark(L.t, 'Show');
  const show = over(up, 0.8);
  {
    const t0 = L.t, yawAt = (u: number) => 0.42 * Math.sin(2 * Math.PI * u) * ramp(0, 0.12, u) * (1 - ramp(0.88, 1, u));
    const f = (u: number) => ({ p: up.clone().lerp(show, Math.sin(Math.PI * u) ** 2), yaw: yawAt(u) });
    L.carry((u) => { const e = f(u), m = about(up, new Vector3(0, 1, 0), e.yaw); m.p.add(e.p).sub(up); return m; }, 3.2);
    egg.push({ t0, t1: L.t, f });
  }
  mark(L.t, 'Set down');
  eggMove([up, seat], 1.1);
  L.wait(0.15);
  holdsL.push({ from: leftPinch, to: L.t, on: 'egg', n: 1.5 });
  L.path([overOpen], 0.4).path([overUp, restL]);
  mark(L.t - 0.6, 'Peeled');
  const length = Math.ceil(Math.max(L.t, R.t) + 2.2);

  const spans = (h: Hold[], t: number) => h.find((x) => t >= x.from - 1e-9 && t <= x.to + 1e-9);
  const ID: Rigid = { q: new Quaternion(), p: new Vector3() };
  const pieceAt = (p: PieceTrack, t: number): PieceState => {
    const moveAt = (age: number): Rigid => {
      const x = p.t0 + age;
      for (const s of p.segs) if (x >= s.t0 && x < s.t1) return s.f((x - s.t0) / (s.t1 - s.t0));
      return x < p.t0 ? ID : p.end;
    };
    return {
      from: p.from, peel: Math.max(0, Math.min(1, (t - p.t0) / (p.tPeeled - p.t0))), move: moveAt(t - p.t0), moveAt,
      age: t - p.t0, dropAge: p.tDrop - p.t0, fallAge: t >= p.tDrop ? t - p.tDrop : -1,
    };
  };

  const at = (time: number): PeelTakeFrame => {
    const t = ((time % length) + length) % length;
    let e = { p: seat.clone(), yaw: 0 };
    for (const s of egg) {
      if (t >= s.t1) e = s.f(1);
      else if (t >= s.t0) { e = s.f((t - s.t0) / (s.t1 - s.t0)); break; }
    }
    const hl = spans(holdsL, t), hr = spans(holdsR, t);
    const near = (h: Hold[]) => h.some((x) => t >= x.from - 0.5 && t <= x.to + 0.5);
    const soft = (h: Hold) => h.n * ramp(h.from, h.from + 0.12, t + 0.06) * (1 - 0.6 * ramp(h.to - 0.1, h.to, t));
    // Each tap drives the cracks further up from the struck end.
    const crack = taps.reduce((c, tk, i) => Math.max(c, ((i + ramp(0, 0.12, t - tk)) / taps.length) * (t >= tk ? 1 : 0)), 0);
    let phase = events[0].label;
    for (const ev of events) if (t >= ev.t) phase = ev.label;
    return {
      left: L.at(t), right: R.at(t),
      eggPos: e.p, eggQuat: new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), e.yaw), crack,
      pieces: Object.fromEntries(PIECES.map((id) => [id, pieceAt(pieces[id], t)])) as Record<PieceId, PieceState>,
      leftN: hl ? soft(hl) : 0, rightN: hr ? soft(hr) : 0,
      leftPads: near(holdsL), rightPads: near(holdsR),
      leftHolds: hl ? hl.on : 'none', rightHolds: hr ? hr.on : 'none',
      fade: Math.min(ramp(0, FADE_S, t), 1 - ramp(length - FADE_S, length, t)),
      phase,
    };
  };
  return { length, events, taps, pieces, holdsL, holdsR, at };
}

export type PeelTake = ReturnType<typeof build>;
let cached: { key: string; take: PeelTake } | null = null;
/** The take for an egg whose centre of mass rests at `seat` (built once). */
export function peelTake(seat: readonly number[]): PeelTake {
  const key = seat.join();
  if (cached?.key !== key) cached = { key, take: build(v3(seat)) };
  return cached!.take;
}
