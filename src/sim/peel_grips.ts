/**
 * TENDON LAB — the five two-pad grips of the peel take (`peel_grips.ts`). Solved data, generated offline by
 * a search over the real hand model: wrist and fingers searched together (CMA-ES) so that both pads sit on the
 * shell 0.5 mm deep and facing it, with every rigid part at least ~1 mm clear of the egg, the cradle, the granite and
 * the other hand in the grip it holds at that moment.
 *
 * Every grip is written for the RIGHT-chirality hand coming from -X, relative to the egg's centre of mass; the other
 * hand uses the exact mirror image (the egg is a solid of revolution, so the contacts mirror with it).
 * Layout: [x, y, z, rx, ry, rz (order ZYX), wristFlex, wristDev, thumb x5, index x4, middle spread/MCP/PIP, ring curl, little curl].
 */
import { Euler, Quaternion } from 'three';
import type { RigState } from './pose_slew';

export type GripId = 'over' | 'low' | 'high' | 'crown' | 'bowl';

const GRIPS: Record<GripId, { closed: number[]; open: number[] }> = {
  /** Over-the-top pinch at the equator (pads left and right): tapping the egg on the granite, lifting the bare egg. */
  over: {
    closed: [-14.5948, 8.5888, -0.2893, -0.2224, 0.3047, -0.0087, -0.283, -0.0442, 3.2305, 0.1965, -0.8931, 0.0784, -0.1389, -0.0932, -0.6934, -0.0895, -0.7835, -0.0593, -0.2262, -0.9482, 0.9126, 0.0119],
    open: [-14.5948, 8.5888, -0.2893, -0.2224, 0.3047, -0.0087, -0.283, -0.0442, 3.2473, 0.2567, -1.1999, -0.1305, -0.5566, -0.1327, -0.7154, -0.0399, -0.1604, -0.0593, -0.2262, -0.9482, 0.9126, 0.0119],
  },
  /** Side hold below the equator, palm upright, thumb in front and index behind: steadies the seated egg, then peels its own half. */
  low: {
    closed: [-14.9313, 2.0654, 7.8144, -1.2121, 0.9616, -0.2639, 0.1254, -0.1151, 3.2497, 0.0055, -1.2005, 0.0792, -0.3606, 0.2045, -0.7497, -0.8447, -0.019, 0.0053, -1.2288, -1.1311, 0.7642, 0.7278],
    open: [-14.9313, 2.0654, 7.8144, -1.2121, 0.9616, -0.2639, 0.1254, -0.1151, 3.1662, 0.0047, -1.202, 0.0804, 0.1, 0.28, -0.6238, -0.8373, -0.02, 0.0053, -1.2288, -1.1311, 0.7642, 0.7278],
  },
  /** Same hold above the equator, solved with the other hand in `low`: peels its half, then steadies the bare egg. */
  high: {
    closed: [-16.4013, 6.0492, 5.3705, -0.3182, 0.4646, 0.0304, 0.0487, 0.277, 2.3427, -0.1229, -0.901, 0.0791, -0.0434, 0.28, -0.5744, -0.8299, -0.0205, 0.0613, -1.0889, -1.1553, 0.3877, 0.988],
    open: [-16.4013, 6.0492, 5.3705, -0.3182, 0.4646, 0.0304, 0.0487, 0.277, 2.3308, -0.4038, -1.1983, -0.2963, -0.5191, 0.2801, -0.4282, -0.8845, -0.0203, 0.0613, -1.0889, -1.1553, 0.3877, 0.988],
  },
  /** Over-the-top pinch on the crown, solved with the other hand in `low`: takes the cap off like a lid. */
  crown: {
    closed: [-13.8283, 9.946, 0.1752, 0.4158, -0.0707, 0.0771, -0.1352, -0.0604, 3.2491, 0.1433, -1.0902, 0.0719, 0.1005, 0.0404, -1.0736, -0.1693, -0.243, 0.1526, -0.2155, -0.8929, 0.6073, 0.6969],
    open: [-13.8283, 9.946, 0.1752, 0.4158, -0.0707, 0.0771, -0.1352, -0.0604, 3.2506, 0.1835, -1.1851, 0.08, 0.1029, 0.0403, -0.9247, -0.1986, -0.3035, 0.1526, -0.2155, -0.8929, 0.6073, 0.6969],
  },
  /** Side hold on the base shell of a lifted egg, solved with the other hand in `over`: draws the cup off downwards. */
  bowl: {
    closed: [-15.1802, 4.493, 5.2851, -1.2315, 0.6224, -0.4406, 0.2968, 0.0015, 3.1468, 0.0353, -1.2002, -0.0098, -0.2348, 0.2099, -0.6223, -1.0949, -0.017, 0.1094, -0.3664, -1.4259, 0.4719, 0.4765],
    open: [-15.1802, 4.493, 5.2851, -1.2315, 0.6224, -0.4406, 0.2968, 0.0015, 3.2358, 0.0537, -1.2305, 0.0813, 0.0816, 0.1873, -0.5626, -0.985, -0.0127, 0.1094, -0.3664, -1.4259, 0.4719, 0.4765],
  },
};

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const LIMITS: [number, number][] = [
  [-0.3, 0.3], [-0.3, 0.3], [-0.2, 3.25], [-0.68, 0.95], [-1.2, 0.16], [-1.15, 0.08], [-1.28, 0.1],
  [-0.28, 0.28], [-1.54, 0.08], [-1.76, -0.04], [-1.3, -0.02], [-0.2, 0.2], [-1.5, 0.05], [-1.7, -0.06], [0, 1], [0, 1],
];

function toRig(x: number[]): RigState {
  const q = new Quaternion().setFromEuler(new Euler(x[3], x[4], x[5], 'ZYX'));
  const j = x.slice(6).map((v, i) => clamp(v, LIMITS[i][0], LIMITS[i][1]));
  return {
    pos: [x[0], x[1], x[2]],
    quat: [q.x, q.y, q.z, q.w],
    joints: [
      j[0], j[1], 0.1, ...j.slice(2, 7), ...j.slice(7, 11), j[11], j[12], j[13], j[13] * 0.6,
      0.06, -0.15 - 1.2 * j[14], -0.2 - 1.3 * j[14], -0.15 - 0.7 * j[14],
      0.12, -0.15 - 1.25 * j[15], -0.2 - 1.35 * j[15], -0.15 - 0.75 * j[15],
    ],
  };
}

/** The same grip for the hand on the other side (mirror across the egg's YZ plane). */
export function mirrorRig(r: RigState): RigState {
  // World mirror across X, hand mirror across its own Z: conjugate the rotation, then half a turn about Y.
  const q = new Quaternion(r.quat[0], -r.quat[1], -r.quat[2], r.quat[3]).multiply(new Quaternion(0, 1, 0, 0));
  return { pos: [-r.pos[0], r.pos[1], r.pos[2]], quat: [q.x, q.y, q.z, q.w], joints: [...r.joints] };
}

/** Rig of a grip relative to the egg centre. `side` is the side of the egg the hand works from. */
export function gripRig(id: GripId, side: 'left' | 'right', open = false): RigState {
  const r = toRig(GRIPS[id][open ? 'open' : 'closed']);
  return side === 'left' ? r : mirrorRig(r);
}
