/**
 * TENDON LAB — the writing grip of E1 (`pen_grip.ts`). Solved data, generated offline by
 * a search over the real hand model.
 *
 * The hand lies on its side with the little finger on the paper. Thumb, index and middle hold the brass section about
 * 120 degrees apart and the barrel rests by the base of the index, at about 52 degrees to the page. With the hand
 * planted, the three writing fingers alone carry the nib over a 1.4 cm box: KEYS holds their joints on a 5 x 5 grid of
 * nib places, all solved with the pads seated and clear of pen, paper and each other. Letters are drawn inside the box;
 * between letters the whole hand moves on.
 *
 * Canonical frame: the RIGHT-chirality hand coming from -X, origin on the paper, +Z towards the thumb side.
 */
import { Euler, Quaternion, Vector3 } from 'three';
import { mirrorRig } from './peel_grips';
import type { RigState } from './pose_slew';

/** Root [x, y, z, rx, ry, rz (ZYX)], wristFlex, wristDev, thumb x5, index x4, middle x4, ring spread/MCP/PIP, little spread/MCP/PIP. */
const BASE = [-17.5888, 3.1896, 0.2208, -0.8937, 0.5125, 0.0852, 0.1514, -0.0527, 2.8466, 0.0501, -1.1999, -0.2877, 0.013, 0.0727, -1.1711, -0.3975, -0.4427, 0.1074, -1.2514, -0.486, -0.5199, -0.0256, -1.4982, -1.4805, 0.2519, -0.5825, -1.5184];
/** Thumb x5, index x4, middle x4 for each nib place: rows dz, columns dx, from -1 to 1. */
const N = 5;
const KEYS = [
  [2.3328, -0.1284, -1.1997, -0.3525, -0.6659, 0.2785, -0.9466, -0.8148, -0.7695, 0.2871, -0.9541, -0.9399, -0.7691],
  [2.397, -0.0895, -1.2002, -0.3499, -0.5398, 0.2801, -0.9467, -0.7882, -0.6568, 0.2802, -0.9627, -0.8904, -0.7306],
  [2.5527, -0.0176, -1.2001, -0.3257, -0.4009, 0.2789, -0.956, -0.7258, -0.6066, 0.2802, -0.9728, -0.8434, -0.6903],
  [2.7943, 0.0585, -1.2001, -0.3492, -0.1926, 0.2775, -0.9641, -0.6536, -0.5926, 0.2801, -0.989, -0.7885, -0.6473],
  [3.044, 0.1432, -1.1998, -0.4142, 0.0074, 0.2798, -0.9787, -0.5681, -0.5886, 0.2802, -1.0108, -0.7289, -0.598],
  [2.2729, -0.151, -1.2001, -0.3326, -0.6777, 0.2803, -0.9916, -0.7718, -0.6909, 0.2786, -1.0053, -0.9113, -0.6575],
  [2.3728, -0.0962, -1.2003, -0.3012, -0.5667, 0.2357, -1.013, -0.7013, -0.6326, 0.2803, -1.0149, -0.8623, -0.6317],
  [2.5614, -0.0174, -1.2, -0.2645, -0.4396, 0.2221, -1.0204, -0.6356, -0.6086, 0.2802, -1.0306, -0.8045, -0.6043],
  [2.8201, 0.052, -1.1766, -0.2635, -0.1986, 0.2262, -1.0271, -0.5715, -0.5795, 0.2801, -1.0529, -0.7391, -0.5687],
  [3.0723, 0.1414, -1.1306, -0.2563, 0.0451, 0.2286, -1.0455, -0.4904, -0.5473, 0.2571, -1.0853, -0.6554, -0.5207],
  [2.2604, -0.1446, -1.2001, -0.2651, -0.7115, 0.2056, -1.0577, -0.6829, -0.6686, 0.1649, -1.058, -0.8866, -0.5487],
  [2.3983, -0.0804, -1.2001, -0.219, -0.6096, 0.172, -1.075, -0.6069, -0.6362, 0.2193, -1.0724, -0.8267, -0.5303],
  [2.6047, -0.0066, -1.2002, -0.1959, -0.4705, 0.1767, -1.0806, -0.5469, -0.6025, 0.2792, -1.0947, -0.7573, -0.5118],
  [2.8469, 0.0499, -1.1674, -0.202, -0.2048, 0.1792, -1.091, -0.486, -0.5537, 0.2626, -1.1289, -0.6686, -0.4755],
  [3.0827, 0.1294, -1.1047, -0.177, 0.0607, 0.1878, -1.1098, -0.4124, -0.4991, 0.2757, -1.1669, -0.5812, -0.4513],
  [2.3119, -0.1118, -1.2004, -0.1533, -0.7674, 0.0737, -1.1329, -0.5769, -0.6378, 0.049, -1.1199, -0.8706, -0.4198],
  [2.4364, -0.0623, -1.2003, -0.1388, -0.6383, 0.0953, -1.1391, -0.5105, -0.6219, 0.0769, -1.1403, -0.791, -0.4191],
  [2.6442, -0.001, -1.2001, -0.1405, -0.4777, 0.1109, -1.1465, -0.4545, -0.5733, 0.1724, -1.1731, -0.6907, -0.3997],
  [2.8753, 0.0513, -1.1739, -0.168, -0.205, 0.1306, -1.1597, -0.3924, -0.5135, 0.2317, -1.2084, -0.6023, -0.3844],
  [3.1046, 0.115, -1.1188, -0.167, 0.0584, 0.16, -1.1762, -0.3295, -0.4397, 0.2772, -1.2613, -0.4941, -0.3525],
  [2.3807, -0.076, -1.2012, -0.0434, -0.8083, 0.0377, -1.1974, -0.4626, -0.6429, 0.0434, -1.2088, -0.8091, -0.2941],
  [2.5241, -0.0346, -1.2001, -0.0512, -0.6601, 0.0539, -1.1999, -0.4199, -0.5878, 0.098, -1.2309, -0.7199, -0.2977],
  [2.7126, 0.0051, -1.2001, -0.0916, -0.4677, 0.0744, -1.2121, -0.3643, -0.5202, 0.1544, -1.2628, -0.623, -0.3003],
  [2.9206, 0.059, -1.2, -0.1687, -0.204, 0.0998, -1.2293, -0.2999, -0.4522, 0.2174, -1.3109, -0.5107, -0.2811],
  [3.1315, 0.0997, -1.1993, -0.2799, 0.0457, 0.1152, -1.233, -0.2568, -0.4016, 0.2825, -1.4049, -0.3275, -0.2183],
];
/** Centre of the letter box and its half size, cm. */
export const PEN_BOX = { x: -0.4, z: -0.4, half: 0.7 };
/** Where the barrel rests at the base of the index: the pen always passes through this point. */
const REST = [-3.9646, 6.9435, -3.5712];
export const PEN_SCALE = 0.95;
/** Nib point on the pen's own X axis (model units), and its outline as capsules [from, to, radius]. */
export const PEN_TIP_X = 7.08;
export const PEN_CAPSULES: [number, number, number][] = [[-6.7, 2.4, 0.64], [2.4, 3.1, 0.63], [3.1, 4.75, 0.52], [4.75, 5.9, 0.47], [5.9, 6.8, 0.3]];
const PROFILE: [number, number][] = [[-6.8, 0.5], [-6, 0.6], [-2.4, 0.64], [2.8, 0.63], [3.2, 0.54], [4, 0.48], [4.4, 0.52], [4.75, 0.5], [5.2, 0.46], [6, 0.42], [6.4, 0.29], [7.08, 0.06]];

/** Barrel radius (cm) at a place along the pen's own axis. */
export function penRadiusAt(x: number): number {
  for (let i = 1; i < PROFILE.length; i++) {
    if (x > PROFILE[i][0]) continue;
    const [a, b] = [PROFILE[i - 1], PROFILE[i]];
    return (a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0])) * PEN_SCALE;
  }
  return PROFILE[PROFILE.length - 1][1] * PEN_SCALE;
}

/** Catmull-Rom weights of the N grid lines at -1..1 (the pads were checked at every place in between). */
function weights(u: number): number[] {
  const t = Math.max(0, Math.min(N - 1, ((u + 1) / 2) * (N - 1))), i = Math.min(N - 2, Math.floor(t)), f = t - i, w = Array<number>(N).fill(0);
  const add = (k: number, v: number) => {
    if (k < 0) { w[0] += 2 * v; w[1] -= v; } else if (k > N - 1) { w[N - 1] += 2 * v; w[N - 2] -= v; } else w[k] += v;
  };
  add(i - 1, (-f + 2 * f * f - f ** 3) / 2);
  add(i, (2 - 5 * f * f + 3 * f ** 3) / 2);
  add(i + 1, (f + 4 * f * f - 3 * f ** 3) / 2);
  add(i + 2, (-f * f + f ** 3) / 2);
  return w;
}

/**
 * The hand on the far (right) side of the page, with the nib `du`, `dv` cm right of and up from the letter centre.
 * Positions are relative to the letter centre on the paper. `axis` points from the nib up the barrel.
 */
export function penRig(du: number, dv: number): { rig: RigState; axis: Vector3 } {
  // Seen from the other side: right on the page is back towards the wrist, up the page is away from the thumb.
  const kx = weights(-du / PEN_BOX.half), kz = weights(-dv / PEN_BOX.half);
  const j = KEYS[0].map((_, n) => kz.reduce((s, wz, r) => s + kx.reduce((q, wx, c) => q + wz * wx * KEYS[r * N + c][n], 0), 0));
  const b = BASE, q = new Quaternion().setFromEuler(new Euler(b[3], b[4], b[5], 'ZYX'));
  const rig = mirrorRig({
    pos: [b[0] - PEN_BOX.x, b[1], b[2] - PEN_BOX.z], quat: [q.x, q.y, q.z, q.w],
    joints: [b[6], b[7], 0.16, ...j, b[21], b[22], b[23], b[23] * 0.6, b[24], b[25], b[26], b[26] * 0.6],
  });
  const axis = new Vector3(-(REST[0] - PEN_BOX.x), REST[1], REST[2] - PEN_BOX.z).sub(new Vector3(du, 0, -dv)).normalize();
  return { rig, axis };
}
