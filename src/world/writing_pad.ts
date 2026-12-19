/**
 * TENDON LAB — a sheet of cotton paper on the granite and the fountain-pen ink laid on it (E1).
 * Create it before the lab binds materials to the studio environment (see bindStudioEnv in src/world/env.ts).
 */
import { BoxGeometry, BufferAttribute, BufferGeometry, DoubleSide, Group, Mesh, MeshStandardMaterial, Vector3 } from 'three';

const MAX_PTS = 1200;
export const PAPER_TOP = 0.06;   // cm above the granite

export interface WritingPad {
  group: Group;
  /** Paper position on the granite (the writing origin) and the page axes in world space. */
  origin: Vector3;
  u: Vector3;
  v: Vector3;
  /** Lay ink polylines given in page coordinates (cm). `alpha` fades the whole page (next sheet). */
  setInk(lines: [number, number][][], alpha: number): void;
  /** Move the sheet so the page origin sits at `o` (x, z on the granite). */
  place(o: Vector3): void;
}

/** A broad nib changes width at once at a sharp turn: lay the two sides as separate strokes that overlap a little. */
function splitCorners(line: [number, number][]): [number, number][][] {
  const pts = line.filter((p, i) => i === 0 || Math.hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1]) > 1e-4);
  const out: [number, number][][] = [];
  let cur = pts.slice(0, 1);
  for (let i = 1; i < pts.length; i++) {
    cur.push(pts[i]);
    if (i === pts.length - 1) break;
    const [ax, ay] = [pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]], [bx, by] = [pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]];
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    if ((ax * bx + ay * by) / (la * lb) > 0.85) continue;
    cur[cur.length - 1] = [pts[i][0] + (ax / la) * 0.02, pts[i][1] + (ay / la) * 0.02];
    out.push(cur);
    cur = [[pts[i][0] - (bx / lb) * 0.02, pts[i][1] - (by / lb) * 0.02]];
  }
  out.push(cur);
  return out;
}

export function createWritingPad(origin: Vector3): WritingPad {
  const group = new Group();
  group.name = 'WritingPad';
  const paperMat = new MeshStandardMaterial({ color: 0xe9e1cc, roughness: 0.93, metalness: 0.0, envMapIntensity: 0.35 });
  const paper = new Mesh(new BoxGeometry(10.5, PAPER_TOP, 6.6), paperMat);
  paper.position.set(origin.x, PAPER_TOP / 2, origin.z);
  paper.receiveShadow = true;
  paper.name = 'CottonPaper';
  // Wet iron-gall blue-black: a little gloss where it is fresh.
  const inkMat = new MeshStandardMaterial({ color: 0x0c1226, roughness: 0.38, metalness: 0.0, transparent: true, side: DoubleSide, envMapIntensity: 0.35 });
  const pos = new Float32Array(MAX_PTS * 2 * 3);
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(pos, 3));
  geo.setAttribute('normal', new BufferAttribute(new Float32Array(MAX_PTS * 2 * 3).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  const idx = new Uint32Array((MAX_PTS - 1) * 6);
  geo.setIndex(new BufferAttribute(idx, 1));
  geo.setDrawRange(0, 0);
  const ink = new Mesh(geo, inkMat);
  ink.frustumCulled = false;
  ink.name = 'FountainInk';
  ink.renderOrder = 2;
  group.add(paper, ink);

  const u = new Vector3(1, 0, 0), v = new Vector3(0, 0, -1);
  const y = PAPER_TOP + 0.004;
  return {
    group, origin, u, v,
    place(o) {
      origin.set(o.x, 0, o.z);
      paper.position.set(o.x, PAPER_TOP / 2, o.z);
    },
    setInk(lines, alpha) {
      let n = 0, tri = 0;
      for (const line of lines.flatMap(splitCorners)) {
        if (line.length < 2) continue;
        const start = n;
        for (let i = 0; i < line.length && n < MAX_PTS; i++) {
          const [a, b] = line[Math.max(0, i - 1)], [c, d] = line[Math.min(line.length - 1, i + 1)];
          let tx = c - a, ty = d - b;
          const L = Math.hypot(tx, ty) || 1;
          tx /= L; ty /= L;
          // Italic nib held at 45 degrees: broad on strokes across it, fine along it.
          const w = 0.026 + 0.034 * Math.abs(tx * 0.7071 + ty * 0.7071);
          const [pu, pv] = line[i];
          const wx = origin.x + pu * u.x + pv * v.x, wz = origin.z + pu * u.z + pv * v.z;
          const nx = -ty, ny = tx;                                 // page-space normal
          const ox = (nx * u.x + ny * v.x) * w, oz = (nx * u.z + ny * v.z) * w;
          pos.set([wx + ox, y, wz + oz, wx - ox, y, wz - oz], n * 6);
          if (n > start) {
            const a0 = (n - 1) * 2;
            idx.set([a0, a0 + 1, a0 + 2, a0 + 1, a0 + 3, a0 + 2], tri * 6);
            tri++;
          }
          n++;
        }
      }
      geo.attributes.position.needsUpdate = true;
      geo.index!.needsUpdate = true;
      geo.setDrawRange(0, tri * 6);
      inkMat.opacity = alpha;
      ink.visible = tri > 0 && alpha > 0.01;
    },
  };
}
