/**
 * TENDON LAB — the lab's single-hand takes (`takes.ts`).
 *
 * Each lab scenario plays as a complete take that loops: the hand comes in, makes contact, carries the load, lets
 * go and leaves, instead of holding one pose and wobbling. A take is a pure function of time inside its loop, so
 * scrubbing, the frozen board frames (`boardTime`) and the invariant checks all see exactly the same pose.
 *
 * Timing rules used by every take (from watching real hands, not copied from any library):
 *   - reach first, then close: the hand arrives with the grip open and closes only once it is in place;
 *   - one digit leads: the thumb settles a beat before the index;
 *   - the load comes before the motion: the grip rises before the lift, and the wrist gives a little at lift-off;
 *   - the outer fingers tighten in sympathy before a lift and are the last to settle afterwards;
 *   - release before leaving: the force goes to zero, then the pads open, then the hand withdraws.
 * `npm run audit:takes` plays every take and gates continuity, clipping, contact timing and the loop seam.
 */

/** Smoothstep from 0 at `a` to 1 at `b`. */
import { PEN_PLAN } from './pen_writing';

export const ramp = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** 0 -> 1 -> 0 over [a, b], smooth at both ends and zero outside. */
export const bump = (a: number, b: number, x: number) => (x <= a || x >= b ? 0 : Math.sin(Math.PI * ramp(a, b, x)));
/** Up over [a, b], held, down over [c, d]. */
export const window4 = (a: number, b: number, c: number, d: number, x: number) => ramp(a, b, x) * (1 - ramp(c, d, x));

export interface TakeEvent { t: number; label: string }
export interface ContactWindow { fingers: string[]; from: number; to: number }
export interface TakeSpec {
  /** Loop length, seconds. */
  length: number;
  /** The frozen hero frame (look gates, invariants). */
  boardTime: number;
  /** Phase markers shown in the HUD and used by the audit. */
  events: TakeEvent[];
  /** When the pads are meant to touch the prop (contact telemetry must match, outside a short tolerance). */
  contacts: ContactWindow[];
}

export const TAKES = {
  egg_hover: {
    length: 6.4, boardTime: 2.0,
    events: [{ t: 0, label: 'Breathe in' }, { t: 1.6, label: 'Thumb eases' }, { t: 3.2, label: 'Breathe out' }, { t: 4.8, label: 'Outer fingers settle' }],
    contacts: [],
  },
  egg_pinch: {
    length: 6.9, boardTime: 2.4,
    events: [
      { t: 0.0, label: 'Rest' }, { t: 0.15, label: 'Reach' }, { t: 0.95, label: 'Close' }, { t: 1.55, label: 'Squeeze' },
      { t: 1.8, label: 'Lift' }, { t: 2.3, label: 'Hold' }, { t: 4.7, label: 'Lower' }, { t: 5.2, label: 'Release' },
      { t: 5.45, label: 'Open' }, { t: 5.8, label: 'Withdraw' }, { t: 6.6, label: 'Rest' },
    ],
    contacts: [{ fingers: ['Thumb', 'Index'], from: 1.55, to: 5.45 }],
  },
  rom_bench: {
    length: 7.2, boardTime: 1.4,
    events: [
      { t: 0.0, label: 'Index' }, { t: 0.9, label: 'Middle' }, { t: 1.8, label: 'Ring' }, { t: 2.7, label: 'Little' },
      { t: 3.6, label: 'Thumb' }, { t: 4.5, label: 'Fist' }, { t: 5.6, label: 'Spread' }, { t: 6.5, label: 'Rest' },
    ],
    contacts: [],
  },
  brass_catch: {
    length: 5.2, boardTime: 0.9,
    events: [
      { t: 0.0, label: 'Drop' }, { t: 0.21, label: 'Catch' }, { t: 0.7, label: 'Settle' }, { t: 2.3, label: 'Tip' },
      { t: 2.75, label: 'Roll off' }, { t: 3.3, label: 'Level' }, { t: 4.3, label: 'Ready' },
    ],
    contacts: [{ fingers: ['Thumb', 'Index', 'Middle', 'Ring', 'Little'], from: 0.58, to: 2.36 }],
  },
  pen_roll: {
    length: PEN_PLAN.length, boardTime: 6.0,
    events: [
      { t: 0, label: 'Poise' }, { t: PEN_PLAN.segs[1].t0, label: 'Write' }, { t: PEN_PLAN.writtenAt, label: 'Read' },
      { t: PEN_PLAN.clearFrom, label: 'Next page' },
    ],
    contacts: [{ fingers: ['Thumb', 'Index', 'Middle'], from: 0, to: 99 }],
  },
  micro_gear: {
    length: 7.6, boardTime: 1.5,
    events: [
      { t: 0.0, label: 'Carry in' }, { t: 1.0, label: 'Present' }, { t: 2.6, label: 'Turn' }, { t: 4.6, label: 'Present' },
      { t: 5.8, label: 'Carry out' },
    ],
    contacts: [{ fingers: ['Thumb', 'Index', 'Middle'], from: 0, to: 99 }],
  },
} satisfies Record<string, TakeSpec>;
export type TakeId = keyof typeof TAKES;

/** Time inside the loop. */
export const loopTime = (id: TakeId, t: number) => {
  const L = TAKES[id].length;
  return ((t % L) + L) % L;
};
/** Label of the phase playing at loop time `tc`. */
export function phaseAt(id: TakeId, tc: number): string {
  let label = TAKES[id].events[0]?.label ?? '';
  for (const e of TAKES[id].events) if (tc >= e.t) label = e.label;
  return label;
}
