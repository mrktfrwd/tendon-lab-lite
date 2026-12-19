/**
 * Geometry sanitizer (synthesized from Colosseum round 30):
 * Drops zero-area degenerate CAD bevel triangles and repairs zero-length vertex normals before upload so
 * MSAA + Bloom never turn a single degenerate chamfer sliver into a NaN black blotch.
 */
import { BufferAttribute, type BufferGeometry, type Mesh, type Object3D } from 'three';

export interface SanitizeReport {
  geometries: number;
  trianglesDropped: number;
  normalsFixed: number;
}

const done = new WeakSet<BufferGeometry>();

export function sanitizeGeometry(g: BufferGeometry, rep: SanitizeReport): void {
  if (done.has(g)) return;
  done.add(g);
  const P = g.getAttribute('position');
  const N = g.getAttribute('normal');
  if (!P || !N || P.itemSize !== 3 || N.itemSize !== 3) return;
  const zero = (i: number) => {
    const x = N.getX(i), y = N.getY(i), z = N.getZ(i);
    const l = x * x + y * y + z * z;
    return !(l > 1e-8) || !Number.isFinite(l);
  };
  let any = false;
  for (let i = 0; i < N.count && !any; i++) any = zero(i);
  if (!any) return;
  rep.geometries++;
  const I = g.getIndex();
  const triCount = (I ? I.count : P.count) / 3;
  const vi = (t: number, k: number) => (I ? I.getX(t * 3 + k) : t * 3 + k);
  const keep: number[] = [];
  const faceN = new Float32Array(N.count * 3);
  const has = new Uint8Array(N.count);
  for (let t = 0; t < triCount; t++) {
    const a = vi(t, 0), b = vi(t, 1), c = vi(t, 2);
    const ux = P.getX(b) - P.getX(a), uy = P.getY(b) - P.getY(a), uz = P.getZ(b) - P.getZ(a);
    const vx = P.getX(c) - P.getX(a), vy = P.getY(c) - P.getY(a), vz = P.getZ(c) - P.getZ(a);
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (!(l > 1e-9)) { rep.trianglesDropped++; continue; }
    keep.push(a, b, c);
    for (const v of [a, b, c]) {
      if (!has[v]) {
        has[v] = 1;
        faceN[v * 3] = nx / l;
        faceN[v * 3 + 1] = ny / l;
        faceN[v * 3 + 2] = nz / l;
      }
    }
  }
  if (I && keep.length !== I.count) g.setIndex(keep);
  if (!I && keep.length !== P.count) {
    const kept = new Set(keep);
    for (let t = 0; t < triCount; t++) {
      if (!kept.has(t * 3)) {
        const a = t * 3;
        for (let k = 1; k < 3; k++) P.setXYZ(a + k, P.getX(a), P.getY(a), P.getZ(a));
      }
    }
    (P as BufferAttribute).needsUpdate = true;
  }
  for (let i = 0; i < N.count; i++) {
    if (!zero(i)) continue;
    rep.normalsFixed++;
    if (has[i]) N.setXYZ(i, faceN[i * 3], faceN[i * 3 + 1], faceN[i * 3 + 2]);
    else N.setXYZ(i, 0, 1, 0);
  }
  (N as BufferAttribute).needsUpdate = true;
}

export function sanitizeWorld(root: Object3D): SanitizeReport {
  const rep: SanitizeReport = { geometries: 0, trianglesDropped: 0, normalsFixed: 0 };
  root.traverse((o) => {
    const m = o as Mesh;
    if (m.isMesh && m.geometry) sanitizeGeometry(m.geometry, rep);
  });
  return rep;
}
