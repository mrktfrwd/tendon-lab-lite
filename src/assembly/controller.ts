/**
 * TENDON LAB — plays the assembly scenes in the lab (`controller.ts`): writes both rigs from the scene's frame, poses the
 * parts, feeds the pads' contacts to the tendon physics, and keeps the last frame for the audit and the HUD.
 */
import { Vector3 } from 'three';
import { auditBimanualCollisions, type CollisionReport } from '../sim/collision';
import type { FingerName, MK4Hand } from '../sim/hand';
import { hertzDepthForForce, MU_SILICONE, type ActiveContact, type TendonPhysics } from '../sim/physics';
import { writeRig } from '../sim/played_motion';
import type { AssemblyFrame, AssemblyScene, HandUse, SceneId } from './types';

export class AssemblyController {
  frame: AssemblyFrame | null = null;
  active: AssemblyScene | null = null;
  constructor(readonly scenes: Record<SceneId, AssemblyScene>) {}

  hide() {
    for (const s of Object.values(this.scenes)) s.group.visible = false;
    this.active = this.frame = null;
  }

  evaluate(id: SceneId, left: MK4Hand, right: MK4Hand, physL: TendonPhysics, physR: TendonPhysics, t: number, dt: number): ActiveContact[] {
    const scene = this.scenes[id], f = scene.at(t);
    for (const s of Object.values(this.scenes)) s.group.visible = s === scene;
    this.active = scene;
    this.frame = f;
    scene.show(t, left);
    const use = (hand: MK4Hand, phys: TendonPhysics, u: HandUse | null, side: 'left' | 'right') => {
      hand.root.visible = !!u;
      if (!u) return [];
      hand.setNailLipsVisible(false);
      writeRig(hand, u.rig);
      const out = u.forceN <= 0 ? [] : u.pads.map((fn) => phys.solveHertzianPad(
        fn, hand.getTipApexWorld(fn), hand.getTipNormalWorld(fn).negate(), hertzDepthForForce(u.forceN), 0.7, u.forceN * 0.2, new Vector3(0, -1, 0), 0.3, dt, MU_SILICONE, side));
      phys.commitFrame(hand, out, out.length ? 0.1 : 0, dt, 0, false, null);
      return out;
    };
    return [...use(left, physL, f.left, 'left'), ...use(right, physR, f.right, 'right')];
  }

  audit(left: MK4Hand, right: MK4Hand): CollisionReport {
    const f = this.frame!, set = (u: HandUse | null) => new Set<FingerName>(u?.pads ?? []);
    // A hand that is not in the scene is parked out of the way by the caller's visibility; move it far off for the test.
    if (!f.left) { left.root.position.set(0, 500, 0); left.root.updateMatrixWorld(true); }
    if (!f.right) { right.root.position.set(0, 900, 0); right.root.updateMatrixWorld(true); }
    return auditBimanualCollisions(left, right, f.props, set(f.left), set(f.right), 0.14);
  }
}
