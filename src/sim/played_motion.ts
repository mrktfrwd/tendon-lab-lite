/** Read a hand's whole rig (mount pose and 24 joints) as plain numbers, and write it back (`played_motion.ts`). */
import type { MK4Hand } from './hand';
import type { RigState } from './pose_slew';

export function readRig(h: MK4Hand): RigState {
  const p = h.pose;
  return {
    pos: [h.root.position.x, h.root.position.y, h.root.position.z],
    quat: [h.root.quaternion.x, h.root.quaternion.y, h.root.quaternion.z, h.root.quaternion.w],
    joints: [p.wristFlex, p.wristDev, p.palmCup, ...p.thumb, ...p.index, ...p.middle, ...p.ring, ...p.little],
  };
}

export function writeRig(h: MK4Hand, r: RigState) {
  h.root.position.set(r.pos[0], r.pos[1], r.pos[2]);
  h.root.quaternion.set(r.quat[0], r.quat[1], r.quat[2], r.quat[3]);
  const j = r.joints;
  h.applyPose({
    wristFlex: j[0], wristDev: j[1], palmCup: j[2],
    thumb: [j[3], j[4], j[5], j[6], j[7]],
    index: [j[8], j[9], j[10], j[11]], middle: [j[12], j[13], j[14], j[15]],
    ring: [j[16], j[17], j[18], j[19]], little: [j[20], j[21], j[22], j[23]],
  });
  h.root.updateMatrixWorld(true);
}
