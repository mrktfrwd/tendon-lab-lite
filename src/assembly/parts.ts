/**
 * TENDON LAB — machined parts for the assembly scenes (`parts.ts`), built in code so tooth counts, pitches and phases
 * in the picture are the ones the mechanism is computed from.
 */
import {
  BufferGeometry, Curve, CylinderGeometry, ExtrudeGeometry, Group, LatheGeometry, Mesh, MeshPhysicalMaterial, MeshStandardMaterial,
  Path, Shape, TubeGeometry, Vector2, Vector3, type Material,
} from 'three';

export interface GearSpec { teeth: number; module: number; width: number; bore: number; spokes?: number; hub?: number }
export const pitchR = (g: GearSpec) => (g.teeth * g.module) / 2;
export const tipR = (g: GearSpec) => pitchR(g) + g.module;

/** Spur gear about +Y, centred on its mid plane, with a tooth centred on +X. */
export function gearGeometry(g: GearSpec): BufferGeometry {
  const r = pitchR(g), ra = r + g.module * 0.96, rf = r - 1.22 * g.module, N = g.teeth, s = new Shape();
  // Involute flanks (20 degrees), a little thin at the pitch line so meshing teeth do not touch.
  const rb = r * Math.cos((20 * Math.PI) / 180), inv = (a: number) => Math.tan(a) - a, half0 = (Math.PI / (2 * N)) * 0.94 + inv((20 * Math.PI) / 180);
  const halfAt = (q: number) => half0 - (q > rb ? inv(Math.acos(rb / q)) : 0);
  const radii = [0, 0.3, 0.6, 1].map((k) => Math.max(rf, rb * 1.0005) + (ra - Math.max(rf, rb * 1.0005)) * k);
  const pts: [number, number][] = [];
  for (let i = 0; i < N; i++) {
    const c = (2 * Math.PI * i) / N, P = (q: number, a: number) => pts.push([q * Math.cos(c + a), q * Math.sin(c + a)]);
    P(rf, -halfAt(radii[0]) - 0.1 / N);
    radii.forEach((q) => P(q, -halfAt(q)));
    [...radii].reverse().forEach((q) => P(q, halfAt(q)));
    P(rf, halfAt(radii[0]) + 0.1 / N);
  }
  pts.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  s.closePath();
  const bore = new Path();
  bore.absarc(0, 0, g.bore, 0, Math.PI * 2, true);
  s.holes.push(bore);
  const spokes = g.spokes ?? 0, hub = g.hub ?? g.bore * 2.4, rim = rf - Math.max(0.16, g.module * 1.6);
  if (spokes && rim - hub > 0.25) {
    for (let i = 0; i < spokes; i++) {
      const a0 = (2 * Math.PI * i) / spokes, gapO = 0.11 / rim + 0.06, gapI = 0.11 / hub + 0.06, a1 = a0 + (2 * Math.PI) / spokes, h = new Path();
      h.absarc(0, 0, rim, a0 + gapO, a1 - gapO, false);
      h.absarc(0, 0, hub, a1 - gapI, a0 + gapI, true);
      h.closePath();
      s.holes.push(h);
    }
  }
  const b = Math.min(0.03, g.module * 0.28);
  const geo = new ExtrudeGeometry(s, { depth: g.width - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b * 0.8, bevelOffset: -b * 0.8, bevelSegments: 1, curveSegments: 28 });
  geo.translate(0, 0, -(g.width - 2 * b) / 2);
  geo.rotateX(Math.PI / 2);            // shape X stays +X, shape Y becomes +Z
  return geo;
}

/** Turned part about +Y from a profile of [radius, height] points. */
export const lathe = (profile: [number, number][], seg = 48) => new LatheGeometry(profile.map(([r, y]) => new Vector2(r, y)), seg);

/** Chamfered pin standing on `y0`. */
export const pinGeometry = (r: number, y0: number, y1: number) => lathe([[0, y0], [r, y0], [r, y1 - 0.12], [r * 0.45, y1], [0, y1]], 32);

/** Rounded plate with chamfered edge, top at y = `top`. */
export function plateGeometry(w: number, d: number, h: number, top: number, radius = 0.6, holes: { x: number; z: number; r: number }[] = []): BufferGeometry {
  const s = new Shape(), x = w / 2, y = d / 2, r = radius;
  s.moveTo(-x + r, -y); s.lineTo(x - r, -y); s.absarc(x - r, -y + r, r, -Math.PI / 2, 0, false); s.lineTo(x, y - r); s.absarc(x - r, y - r, r, 0, Math.PI / 2, false);
  s.lineTo(-x + r, y); s.absarc(-x + r, y - r, r, Math.PI / 2, Math.PI, false); s.lineTo(-x, -y + r); s.absarc(-x + r, -y + r, r, Math.PI, 1.5 * Math.PI, false);
  for (const k of holes) { const p = new Path(); p.absarc(k.x, k.z, k.r, 0, Math.PI * 2, true); s.holes.push(p); }
  const b = 0.05, geo = new ExtrudeGeometry(s, { depth: h - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 2, curveSegments: 20 });
  geo.rotateX(Math.PI / 2);
  geo.translate(0, top - b, 0);
  return geo;
}

export const rubyMaterial = () => new MeshPhysicalMaterial({ color: 0xb0122a, roughness: 0.12, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.08, emissive: 0x3a0208, emissiveIntensity: 0.5, envMapIntensity: 1.2 });
export const blueSteelMaterial = () => new MeshStandardMaterial({ color: 0x1b3f9c, roughness: 0.22, metalness: 0.95, envMapIntensity: 1.3 });

export function part(geo: BufferGeometry, mat: Material, parent: Group, name: string): Mesh {
  const m = new Mesh(geo, mat);
  m.name = name;
  m.castShadow = m.receiveShadow = true;
  parent.add(m);
  return m;
}
/** Jewel bearing: a red ring with a polished cup, lying at height y. */
export const jewelGeometry = (r: number, h = 0.1) => lathe([[0.07, h * 0.4], [r * 0.5, h], [r * 0.92, h], [r, h * 0.7], [r, 0], [0.07, 0]], 32);
export const discGeometry = (r: number, h: number, seg = 48) => new CylinderGeometry(r, r, h, seg);

/** Pitch-line phase of a gear meshing with a driver: angles measured atan2(z, x), `theta` from driver to driven. */
export const meshAngle = (driver: number, theta: number, rDriver: number, rDriven: number, module: number) =>
  theta + Math.PI - ((driver - theta) * rDriver + (Math.PI * module) / 2) / rDriven;

/** Helical ridge of a screw thread about +Y: `turns` of `pitch`, starting at y0. */
export function threadGeometry(r: number, pitch: number, turns: number, y0: number, wire = 0.035): BufferGeometry {
  class Helix extends Curve<Vector3> {
    constructor() { super(); }
    getPoint(u: number, out = new Vector3()) {
      const a = u * turns * Math.PI * 2, fade = Math.min(1, u * turns * 1.5, (1 - u) * turns * 1.5);
      return out.set(Math.cos(a) * (r - wire * (1.2 - fade)), y0 + u * turns * pitch, -Math.sin(a) * (r - wire * (1.2 - fade)));
    }
  }
  return new TubeGeometry(new Helix(), Math.ceil(turns * 40), wire, 5);
}
