/**
 * TENDON LAB — what E1 writes, and when (`pen_writing.ts`). Pure numbers, no three.js.
 *
 * Single-stroke capitals (simple vector letters, 21 units tall), laid out on the paper, then a timeline: poise above
 * the first stroke, lower the nib, draw at writing speed, lift, travel to the next stroke, and so on; after the last
 * stroke the pen lifts away so the word can be read, then returns to the start while the page clears.
 * `samplePen(tc)` gives the nib target at loop time `tc` and the ink laid so far, so the take is a pure function of time.
 */

/** One stroke: a polyline in glyph units (x right, y up). */
type Stroke = [number, number][];
const GLYPHS: Record<string, { w: number; s: Stroke[] }> = {
  M: { w: 24, s: [[[4, 0], [4, 21], [12, 0], [20, 21], [20, 0]]] },
  K: { w: 21, s: [[[4, 21], [4, 0]], [[18, 21], [4, 7]], [[9, 12], [18, 0]]] },
  '-': { w: 18, s: [[[4, 9], [14, 9]]] },
  I: { w: 8, s: [[[4, 21], [4, 0]]] },
  V: { w: 18, s: [[[1, 21], [9, 0], [17, 21]]] },
};

export const PEN_TEXT = 'MK-IV';
/** cm per glyph unit: letters 1.3 cm tall, inside the box the fingers can write without moving the hand (pen_grip.ts). */
const UNIT = 0.062;
const DRAW_CM_S = 2.4, TRAVEL_CM_S = 5.0, LOWER_S = 0.18, LIFT_S = 0.14, HOP_CM = 0.3;
/** Lift while the whole hand steps on to the next letter. */
const STEP_CM = 0.45;
const POISE_S = 1.9, POISE_LIFT_CM = 0.9, PRESENT_LIFT_CM = 2.6;

export interface PenSegment {
  t0: number; t1: number;
  /** Nib positions on the paper (cm, u right, v up the page) at t0 and t1. */
  a: [number, number]; b: [number, number];
  /** Nib height above the paper at t0 and t1 (0 = writing). */
  h0: number; h1: number;
  /** Where the hand is planted (the centre of the letter it is writing) at t0 and t1. */
  p0: [number, number]; p1: [number, number];
  ink: boolean;
}

function build() {
  const letters: { plant: [number, number]; strokes: [number, number][][] }[] = [];
  const width = [...PEN_TEXT].reduce((w, ch) => w + GLYPHS[ch].w, 0);
  let x = -width / 2;
  for (const ch of PEN_TEXT) {
    const g = GLYPHS[ch];
    const pts = g.s.flat(), lo = Math.min(...pts.map((p) => p[0])), hi = Math.max(...pts.map((p) => p[0]));
    letters.push({
      plant: [(x + (lo + hi) / 2) * UNIT, 0],
      strokes: g.s.map((s) => s.map(([u, v]) => [(x + u) * UNIT, (v - 10.5) * UNIT] as [number, number])),
    });
    x += g.w;
  }
  const segs: PenSegment[] = [];
  let t = 0;
  let plant = letters[0].plant;
  const push = (dt: number, a: [number, number], b: [number, number], h0: number, h1: number, ink: boolean, to = plant) => {
    segs.push({ t0: t, t1: t + dt, a, b, h0, h1, ink, p0: plant, p1: to });
    plant = to;
    t += dt;
  };
  const first = letters[0].strokes[0][0];
  push(POISE_S, first, first, POISE_LIFT_CM, POISE_LIFT_CM, false);
  push(LOWER_S * 2, first, first, POISE_LIFT_CM, 0, false);
  let at = first;
  letters.forEach((l, k) => l.strokes.forEach((s, n) => {
    if (k + n > 0) {
      // Inside a letter the nib hops; to the next letter the hand picks up and moves along.
      const next = n === 0, h = next ? STEP_CM : HOP_CM;
      const far = Math.max(Math.hypot(s[0][0] - at[0], s[0][1] - at[1]), Math.hypot(l.plant[0] - plant[0], l.plant[1] - plant[1]));
      push(LIFT_S, at, at, 0, h, false);
      push(Math.max(0.14, (1.5 * far) / TRAVEL_CM_S), at, s[0], h, h, false, l.plant);
      push(LOWER_S, s[0], s[0], h, 0, false);
    }
    for (let i = 1; i < s.length; i++) push(Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]) / DRAW_CM_S, s[i - 1], s[i], 0, 0, true);
    at = s[s.length - 1];
  }));
  const writtenAt = t;
  // Lift away towards the wrist so the word is in the clear, then back to the start while the page clears.
  const away: [number, number] = [plant[0] + 3.2, -0.6];
  push(1.0, at, [at[0] + 3.2, at[1] - 0.6], 0, PRESENT_LIFT_CM, false, away);
  push(1.6, [at[0] + 3.2, at[1] - 0.6], [at[0] + 3.2, at[1] - 0.6], PRESENT_LIFT_CM, PRESENT_LIFT_CM, false, away);
  const clearFrom = t;
  push(1.6, [at[0] + 3.2, at[1] - 0.6], first, PRESENT_LIFT_CM, POISE_LIFT_CM, false, letters[0].plant);
  return { segs, length: t, writtenAt, clearFrom };
}

export const PEN_PLAN = build();

const smooth = (x: number) => x * x * (3 - 2 * x);

/** Nib target, height above the paper, whether it is writing, the ink so far (polylines) and how visible the ink is. */
export function samplePen(tc: number) {
  const segs = PEN_PLAN.segs;
  let i = segs.findIndex((s) => tc < s.t1);
  if (i < 0) i = segs.length - 1;
  const s = segs[i];
  const k = Math.max(0, Math.min(1, (tc - s.t0) / Math.max(1e-6, s.t1 - s.t0)));
  const e = s.ink ? k : smooth(k);                        // strokes at even speed, everything else eases
  const uv: [number, number] = [s.a[0] + (s.b[0] - s.a[0]) * e, s.a[1] + (s.b[1] - s.a[1]) * e];
  const h = s.h0 + (s.h1 - s.h0) * e;
  const plant: [number, number] = [s.p0[0] + (s.p1[0] - s.p0[0]) * e, s.p0[1] + (s.p1[1] - s.p0[1]) * e];
  const ink: [number, number][][] = [];
  let cur: [number, number][] | null = null;
  for (let j = 0; j <= i; j++) {
    const g = segs[j];
    if (!g.ink) { cur = null; continue; }
    const end: [number, number] = j < i ? g.b : uv;
    if (!cur) { cur = [g.a]; ink.push(cur); }
    cur.push(end);
  }
  const fade = 1 - smooth(Math.max(0, Math.min(1, (tc - PEN_PLAN.clearFrom) / (PEN_PLAN.length - PEN_PLAN.clearFrom))));
  return { uv, plant, h, writing: s.ink, ink, inkAlpha: fade, phase: s.ink ? 'Write' : tc < segs[1].t0 ? 'Poise' : tc >= PEN_PLAN.clearFrom ? 'Next page' : tc >= PEN_PLAN.writtenAt ? 'Read' : 'Lift' };
}
