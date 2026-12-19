/**
 * TENDON LAB — how the hand holds the brass ball in D1 (`ball_grip.ts`). Solved data, generated offline by
 * a search over the real hand model: the ball rests on the palm pads and all five fingertip pads close on it past
 * its widest point, the thumb opposing the fingers, with every rigid part clear of it.
 */
import type { HandPose } from './hand';

/** Ball centre in the palm frame (PalmRoot: +X along the fingers, +Y dorsal, +Z towards the thumb), cm. */
export const BALL_SEAT = [4.7096, -3.3427, -0.2548] as const;
export const BALL_HOLD: Pick<HandPose, 'palmCup' | 'thumb' | 'index' | 'middle' | 'ring' | 'little'> = {
  palmCup: 0.14,
  thumb: [1.5441, -0.2685, -0.4182, -1.1501, -0.4117],
  index: [-0.2788, -1.1976, -1.6279, -0.0158],
  middle: [0.0036, -1.1398, -1.5754, -0.0261],
  ring: [-0.0194, -1.5127, -0.8386, -0.9358],
  little: [0.2831, -1.5324, -0.7858, -0.794],
};
