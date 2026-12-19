/**
 * TENDON LAB — a soft line for the assembly scenes (`rope.ts`): thread, loose tendon. Position-based dynamics with a
 * little bending stiffness, gravity, the table, and places where it is held. The whole take is simulated once at a fixed
 * step and stored at 60 Hz, so a scene stays a pure function of time however it is scrubbed.
 */
import { BufferAttribute, BufferGeometry, Mesh, Vector3, type Material } from 'three';

/** The line is held at arc length `s` (cm from its tip) at point `p`. */
export interface Hold { s: number; p: Vector3 }
export interface RopeSpec {
  length: number; nodes: number; radius: number;
  seconds: number;
  floorY: number;
  /** 0 limp .. 1 springy. */
  stiffness: number;
  /** Air drag, 1/s. */
  drag: number;
  holds(t: number): Hold[];
  /** Round obstacles the line rests on (capsules). */
  solids?: (t: number) => { a: Vector3; b: Vector3; r: number }[];
  /** First shape, tip first. */
  start(s: number): Vector3;
}

export class Rope {
  private frames: Float32Array;
  readonly n: number;
  constructor(readonly spec: RopeSpec) {
    const { nodes: n, length, seconds } = spec, seg = length / (n - 1), SUB = 4, dt = 1 / (60 * SUB), count = Math.ceil(seconds * 60) + 1;
    this.n = n;
    this.frames = new Float32Array(count * n * 3);
    const x = Array.from({ length: n }, (_, i) => spec.start(i * seg)), old = x.map((p) => p.clone()), v = new Vector3(), d = new Vector3(), k = Math.exp(-spec.drag * dt);
    const ap = new Vector3();
    for (let f = 0; f < count; f++) {
      // The first frame settles from rest before it is stored.
      for (let s = 0, steps = f === 0 ? 500 : SUB; s < steps; s++) {
        const t = f === 0 ? 0 : (f - 1 + (s + 1) / SUB) / 60, holds = spec.holds(t), solids = spec.solids?.(t) ?? [];
        for (let i = 0; i < n; i++) {
          v.copy(x[i]).sub(old[i]).multiplyScalar(f === 0 ? 0.9 : k);
          if (v.length() > 60 * dt) v.setLength(60 * dt);
          old[i].copy(x[i]);
          x[i].add(v);
          x[i].y -= 981 * dt * dt * 0.6;
        }
        // Reuse nearby particles for all iterations of this substep. Include
        // room for constraint corrections and the maximum particle travel.
        const contacts = solids.map(({ a, b, r: radius }) => {
          const ab = b.clone().sub(a), r = radius + spec.radius, margin = r + seg + 60 * dt;
          const near = x.filter(p => {
            ap.subVectors(p, a);
            const u = Math.max(0, Math.min(1, ap.dot(ab) / Math.max(1e-9, ab.lengthSq())));
            return ap.addScaledVector(ab, -u).lengthSq() < margin * margin;
          });
          return { a, ab, inv: 1 / Math.max(1e-9, ab.lengthSq()), r, near };
        }).filter(c => c.near.length);
        for (let it = 0; it < 26; it++) {
          for (let i = 0; i < n - 1; i++) {
            d.copy(x[i + 1]).sub(x[i]);
            const L = d.length() || 1e-6;
            d.multiplyScalar((0.5 * (L - seg)) / L);
            x[i].add(d); x[i + 1].sub(d);
          }
          for (let i = 0; i < n - 2; i++) {
            d.copy(x[i + 2]).sub(x[i]);
            const L = d.length() || 1e-6, want = 2 * seg * 0.985;
            if (L < want) { d.multiplyScalar((0.5 * spec.stiffness * (L - want)) / L); x[i].add(d); x[i + 2].sub(d); }
          }
          for (const { a, ab, inv, r, near } of contacts) {
            for (const p of near) {
              ap.subVectors(p, a);
              const u = Math.max(0, Math.min(1, ap.dot(ab) * inv));
              d.copy(ap).addScaledVector(ab, -u);
              const L = d.length();
              if (L < r && L > 1e-6) p.addScaledVector(d, (r - L) / L);
            }
          }
          for (let i = 0; i < n; i++) if (x[i].y < spec.floorY + spec.radius) { x[i].y = spec.floorY + spec.radius; x[i].x += (old[i].x - x[i].x) * 0.35; x[i].z += (old[i].z - x[i].z) * 0.35; }
          for (const h of holds) {
            const q = Math.max(0, Math.min(n - 1.0001, h.s / seg)), i = Math.floor(q), w = q - i;
            d.copy(x[i]).multiplyScalar(1 - w).addScaledVector(x[i + 1], w).sub(h.p).multiplyScalar(-1 / ((1 - w) ** 2 + w ** 2));
            x[i].addScaledVector(d, 1 - w); x[i + 1].addScaledVector(d, w);
          }
        }
      }
      x.forEach((p, i) => p.toArray(this.frames, (f * n + i) * 3));
    }
  }
  /** Node positions at time `t`. */
  at(t: number, out: Vector3[]): Vector3[] {
    const n = this.n, last = this.frames.length / (n * 3) - 1, q = Math.max(0, Math.min(last - 1e-4, t * 60)), f = Math.floor(q), w = q - f;
    for (let i = 0; i < n; i++) {
      const a = (f * n + i) * 3, b = a + n * 3;
      (out[i] ??= new Vector3()).set(this.frames[a] * (1 - w) + this.frames[b] * w, this.frames[a + 1] * (1 - w) + this.frames[b + 1] * w, this.frames[a + 2] * (1 - w) + this.frames[b + 2] * w);
    }
    return out;
  }
}

/** Round tube drawn through a moving line of points (Catmull-Rom between them). */
export class TubeMesh {
  readonly mesh: Mesh;
  private pos: Float32Array;
  private nrm: Float32Array;
  private rings: number;
  constructor(nodes: number, private sides: number, private radius: number, mat: Material, private sub = 3, uvPerCm = 2, length = 1) {
    this.rings = (nodes - 1) * sub + 1;
    const g = new BufferGeometry(), V = this.rings * (sides + 1), uv = new Float32Array(V * 2), idx: number[] = [];
    this.pos = new Float32Array(V * 3); this.nrm = new Float32Array(V * 3);
    for (let r = 0; r < this.rings; r++) for (let s = 0; s <= sides; s++) {
      uv.set([s / sides, (r / (this.rings - 1)) * length * uvPerCm], (r * (sides + 1) + s) * 2);
      if (r < this.rings - 1 && s < sides) { const a = r * (sides + 1) + s, b = a + sides + 1; idx.push(a, a + 1, b, b, a + 1, b + 1); }
    }
    g.setAttribute('position', new BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new BufferAttribute(uv, 2));
    g.setIndex(idx);
    this.mesh = new Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = this.mesh.receiveShadow = true;
  }
  update(p: Vector3[]) {
    const c = new Vector3(), tan = new Vector3(), n = new Vector3(0.3, 1, 0.2), b = new Vector3(), prev = new Vector3(), next = new Vector3();
    const pt = (r: number, out: Vector3) => {
      const q = Math.max(0, Math.min(p.length - 1.00001, r / this.sub)), i = Math.floor(q), f = q - i, P = (k: number) => p[Math.max(0, Math.min(p.length - 1, k))];
      return out.copy(P(i - 1)).multiplyScalar((-f + 2 * f * f - f ** 3) / 2).addScaledVector(P(i), (2 - 5 * f * f + 3 * f ** 3) / 2).addScaledVector(P(i + 1), (f + 4 * f * f - 3 * f ** 3) / 2).addScaledVector(P(i + 2), (-f * f + f ** 3) / 2);
    };
    for (let r = 0; r < this.rings; r++) {
      pt(r, c); pt(r - 1, prev); pt(r + 1, next);
      tan.copy(next).sub(prev);
      if (tan.lengthSq() < 1e-12) tan.set(0, 1, 0);
      tan.normalize();
      n.addScaledVector(tan, -n.dot(tan));
      if (n.lengthSq() < 1e-6) n.set(1, 0, 0).addScaledVector(tan, -tan.x);
      n.normalize();
      b.crossVectors(tan, n);
      for (let s = 0; s <= this.sides; s++) {
        const a = (s / this.sides) * Math.PI * 2, k = (r * (this.sides + 1) + s) * 3, nx = n.x * Math.cos(a) + b.x * Math.sin(a), ny = n.y * Math.cos(a) + b.y * Math.sin(a), nz = n.z * Math.cos(a) + b.z * Math.sin(a);
        this.pos[k] = c.x + nx * this.radius; this.pos[k + 1] = c.y + ny * this.radius; this.pos[k + 2] = c.z + nz * this.radius;
        this.nrm[k] = nx; this.nrm[k + 1] = ny; this.nrm[k + 2] = nz;
      }
    }
    this.mesh.geometry.attributes.position.needsUpdate = true;
    this.mesh.geometry.attributes.normal.needsUpdate = true;
  }
}
