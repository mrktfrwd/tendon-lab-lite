/**
 * TENDON LAB — M3 3D Biomechanics & Tactile Contact Gizmos ([G] toggle, zero cost when hidden)
 * Draws live scientific telemetry directly in 3D over the real silicone contact patches:
 *   - Translucent Coulomb Friction Cones (half-angle atan(mu_silicone) = 40.4 deg)
 *   - Normal Force F_N arrows (cool cyan-white) & Tangential Shear F_t arrows (warm amber)
 *   - Force-Closure Grasp Polygon linking active opposing contacts
 */
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, ConeGeometry, CylinderGeometry, DoubleSide,
  Group, Line, LineBasicMaterial, Mesh, MeshBasicMaterial, Quaternion, Vector3,
} from 'three';
import { MU_SILICONE, MU_WET_ALBUMEN, type ActiveContact } from './physics';

const MAX_CONTACTS = 12;
const MAX_PEEL_FRONT_PTS = 32;
const UP = new Vector3(0, 1, 0);

interface ContactGizmoSlot {
  cone: Mesh;
  coneMat: MeshBasicMaterial;
  fnShaft: Mesh;
  ftShaft: Mesh;
}

export class TactileGizmos {
  readonly group = new Group();
  private slots: ContactGizmoSlot[] = [];
  private closureLine: Line;
  private closurePos: Float32Array;
  private peelFrontLine: Line;
  private peelFrontPos: Float32Array;
  private _q = new Quaternion();
  private _v = new Vector3();

  constructor() {
    this.group.name = 'TactileGizmos';
    this.group.visible = false;

    const coneH = 1.65;
    const coneR = coneH * MU_SILICONE;
    const coneGeom = new ConeGeometry(coneR, coneH, 24, 1, true);
    coneGeom.translate(0, coneH * 0.5, 0);
    coneGeom.rotateX(Math.PI);
    coneGeom.translate(0, coneH, 0);

    const shaftGeom = new CylinderGeometry(0.032, 0.032, 1.0, 8);
    shaftGeom.translate(0, 0.5, 0);
    const fnMat = new MeshBasicMaterial({ color: 0x9ce3ff });
    const ftMat = new MeshBasicMaterial({ color: 0xffa842 });

    for (let i = 0; i < MAX_CONTACTS; i++) {
      const coneMat = new MeshBasicMaterial({
        color: 0x6cb8ff,
        transparent: true,
        opacity: 0.22,
        wireframe: false,
        side: DoubleSide,
        depthWrite: false,
        blending: AdditiveBlending,
      });
      const cone = new Mesh(coneGeom, coneMat);
      const fnShaft = new Mesh(shaftGeom, fnMat);
      const ftShaft = new Mesh(shaftGeom, ftMat);
      cone.visible = fnShaft.visible = ftShaft.visible = false;
      this.group.add(cone, fnShaft, ftShaft);
      this.slots.push({ cone, coneMat, fnShaft, ftShaft });
    }

    this.closurePos = new Float32Array((MAX_CONTACTS + 1) * 3);
    const cGeom = new BufferGeometry();
    cGeom.setAttribute('position', new BufferAttribute(this.closurePos, 3));
    this.closureLine = new Line(cGeom, new LineBasicMaterial({ color: 0xf5b856 }));
    this.closureLine.frustumCulled = false;
    this.group.add(this.closureLine);

    // 3D Kendall Peel-Front Delamination Arc visualizer!
    this.peelFrontPos = new Float32Array(MAX_PEEL_FRONT_PTS * 3);
    const pfGeom = new BufferGeometry();
    pfGeom.setAttribute('position', new BufferAttribute(this.peelFrontPos, 3));
    this.peelFrontLine = new Line(pfGeom, new LineBasicMaterial({ color: 0xffe49e }));
    this.peelFrontLine.frustumCulled = false;
    this.peelFrontLine.visible = false;
    this.group.add(this.peelFrontLine);

  }

  update(contacts: ActiveContact[], peelFrontWorld?: Vector3[]) {
    if (!this.group.visible) return;
    const n = Math.min(contacts.length, MAX_CONTACTS);
    for (let i = 0; i < MAX_CONTACTS; i++) {
      const sl = this.slots[i];
      if (i >= n) {
        sl.cone.visible = sl.fnShaft.visible = sl.ftShaft.visible = false;
        continue;
      }
      const c = contacts[i];
      sl.cone.visible = sl.fnShaft.visible = true;
      const scaleF = Math.max(0.45, Math.min(2.2, 0.45 + c.normalForceN * 0.28));
      const mu = c.frictionMu ?? MU_SILICONE;
      const isWet = mu < 0.45;
      const muScale = Math.max(0.24, mu / MU_SILICONE);
      sl.coneMat.color.setHex(isWet ? 0xffa63d : 0x6cb8ff);
      sl.coneMat.opacity = isWet ? 0.34 : 0.22;

      this._q.setFromUnitVectors(UP, c.normalW);
      sl.cone.position.copy(c.pointW);
      sl.cone.quaternion.copy(this._q);
      // Narrow steep cone when wet (12.4° vs 40.4° dry) — honest 3D visualization of friction-cone collapse!
      const sY = scaleF * 0.65;
      sl.cone.scale.set(sY * muScale, sY, sY * muScale);

      sl.fnShaft.position.copy(c.pointW);
      sl.fnShaft.quaternion.copy(this._q);
      sl.fnShaft.scale.set(1, scaleF * 1.4, 1);

      if (c.shearForceN > 0.01 && c.shearDirW.lengthSq() > 1e-4) {
        sl.ftShaft.visible = true;
        this._v.copy(c.shearDirW).normalize();
        this._q.setFromUnitVectors(UP, this._v);
        sl.ftShaft.position.copy(c.pointW);
        sl.ftShaft.quaternion.copy(this._q);
        sl.ftShaft.scale.set(1, Math.max(0.35, c.shearForceN * 1.6), 1);
      } else {
        sl.ftShaft.visible = false;
      }
    }

    if (n >= 2) {
      this.closureLine.visible = true;
      for (let i = 0; i < n; i++) {
        this.closurePos[i * 3 + 0] = contacts[i].pointW.x;
        this.closurePos[i * 3 + 1] = contacts[i].pointW.y;
        this.closurePos[i * 3 + 2] = contacts[i].pointW.z;
      }
      this.closurePos[n * 3 + 0] = contacts[0].pointW.x;
      this.closurePos[n * 3 + 1] = contacts[0].pointW.y;
      this.closurePos[n * 3 + 2] = contacts[0].pointW.z;
      this.closureLine.geometry.setDrawRange(0, n + 1);
      (this.closureLine.geometry.attributes.position as BufferAttribute).needsUpdate = true;
    } else {
      this.closureLine.visible = false;
    }

    if (peelFrontWorld && peelFrontWorld.length >= 2) {
      const m = Math.min(peelFrontWorld.length, MAX_PEEL_FRONT_PTS);
      for (let i = 0; i < m; i++) {
        this.peelFrontPos[i * 3 + 0] = peelFrontWorld[i].x;
        this.peelFrontPos[i * 3 + 1] = peelFrontWorld[i].y;
        this.peelFrontPos[i * 3 + 2] = peelFrontWorld[i].z;
      }
      this.peelFrontLine.geometry.setDrawRange(0, m);
      (this.peelFrontLine.geometry.attributes.position as BufferAttribute).needsUpdate = true;
      this.peelFrontLine.visible = true;
    } else {
      this.peelFrontLine.visible = false;
    }

  }

  dispose() {
    this.closureLine.geometry.dispose();
    this.peelFrontLine.geometry.dispose();
    void MU_WET_ALBUMEN;
  }
}
