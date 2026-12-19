/**
 * TENDON LAB — puts the peel take on the rig (`peel_choreography.ts`).
 *
 * Both hands, the egg and the shell come from one function of time (peel_take.ts), so no motion solver runs here and
 * scrubbing lands on exactly the played pose. The contact model then reads the pads' commanded force: indentation,
 * pressure, friction (dry shell or wet egg white) and the cable tensions shown in the HUD.
 */
import { Vector3 } from 'three';
import type { MetrologyBench } from '../world/bench';
import { auditBimanualCollisions, type CollisionReport, type PropObstacle } from './collision';
import type { FingerName, MK4Hand, NailFinishMode } from './hand';
import { hertzDepthForForce, MU_SILICONE, MU_WET_ALBUMEN, TendonPhysics, type ActiveContact } from './physics';
import type { PeelAudioSignals, PeelableEggSystem } from './egg_peel_sim';
import { writeRig } from './played_motion';
import { peelTake, type PeelTakeFrame } from './peel_take';

export type PeelPresetKey = 'P1' | 'P2' | 'P3' | 'P4';

export interface BimanualStepResult {
  allContacts: ActiveContact[];
  peelAudio: PeelAudioSignals;
}

export class BimanualPeelController {
  eggPH = 9.1; // 7.6 (fresh, sticky: the white tears) .. 9.2 (aged: the shell comes away clean)
  nailFinish: NailFinishMode = 'titanium';

  /** The frame on screen. */
  takeFrame: PeelTakeFrame | null = null;

  private props: PropObstacle[] = [];
  private leftTouching = new Set<FingerName>();
  private rightTouching = new Set<FingerName>();

  cycleNailFinish(): NailFinishMode {
    this.nailFinish = this.nailFinish === 'titanium' ? 'bare' : this.nailFinish === 'bare' ? 'sapphire' : 'titanium';
    return this.nailFinish;
  }

  /** Clipping audit of the last evaluated frame: both hands against themselves, each other and the props. */
  audit(holderHand: MK4Hand, peelerHand: MK4Hand): CollisionReport {
    return auditBimanualCollisions(holderHand, peelerHand, this.props, this.leftTouching, this.rightTouching, 0.14);
  }

  evaluate(
    holderHand: MK4Hand, peelerHand: MK4Hand, peelEgg: PeelableEggSystem, bench: MetrologyBench,
    holderPhysics: TendonPhysics, peelerPhysics: TendonPhysics, t: number, dt: number,
  ): BimanualStepResult {
    const f = peelTake(bench.meta.eggCenter).at(t);
    this.takeFrame = f;
    holderHand.setNailLipsVisible(false);
    peelerHand.setNailFinish(this.nailFinish);
    writeRig(holderHand, f.left);
    writeRig(peelerHand, f.right);
    const [cx, , cz] = bench.meta.eggCradlePos;
    this.props = [
      { kind: 'egg', name: 'PeelEgg', baseCenter: new Vector3(f.eggPos.x, f.eggPos.y - peelEgg.meta.yComFromBaseCm, f.eggPos.z), height: peelEgg.meta.heightCm, maxRadius: peelEgg.meta.maxRadiusCm },
      { kind: 'cylinderY', name: 'BrassEggCradle', baseCenter: new Vector3(cx, 0, cz), height: 2.40, radius: 1.98 },
      { kind: 'floor', name: 'GraniteFloor', y: 0 },
    ];
    this.leftTouching = new Set<FingerName>(f.leftPads ? ['Thumb', 'Index'] : []);
    this.rightTouching = new Set<FingerName>(f.rightPads ? ['Thumb', 'Index'] : []);

    const down = new Vector3(0, -1, 0);
    const press = (hand: MK4Hand, physics: TendonPhysics, forceN: number, on: PeelTakeFrame['leftHolds'], side: 'left' | 'right') => {
      if (forceN <= 0) return [];
      const wet = on === 'egg';
      return (['Thumb', 'Index'] as const).map((fn) => physics.solveHertzianPad(
        fn, hand.getTipApexWorld(fn), hand.getTipNormalWorld(fn).negate(), hertzDepthForForce(forceN), 0.86,
        Math.min(0.3, forceN * 0.2), down, wet ? 0.6 : 0.22, dt, wet ? MU_WET_ALBUMEN : MU_SILICONE, side));
    };
    const leftContacts = press(holderHand, holderPhysics, f.leftN, f.leftHolds, 'left');
    const rightContacts = press(peelerHand, peelerPhysics, f.rightN, f.rightHolds, 'right');
    const peelAudio = peelEgg.updateTake(f, this.eggPH, dt, [
      ...(f.leftHolds === 'egg' ? leftContacts : []), ...(f.rightHolds === 'egg' ? rightContacts : []),
    ].map((c) => ({ posW: c.pointW, normalW: c.normalW, depthCm: c.depthCm })));
    holderPhysics.commitFrame(holderHand, leftContacts, f.leftN > 0 ? 0.58 : 0, dt, 0, false, null);
    peelerPhysics.commitFrame(peelerHand, rightContacts, f.rightN > 0 ? 0.15 : 0, dt, 0, false, null);
    return { allContacts: [...leftContacts, ...rightContacts], peelAudio };
  }
}
