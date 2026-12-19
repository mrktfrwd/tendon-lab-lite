/** Audit the animated N1 tube itself. The hand/prop audit doesn't see thread. */
import { build } from 'esbuild';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Matrix4, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { ROOT } from './lib/preview.mjs';

export async function auditNeedle() {
  process.env.PUB ??= join(ROOT, 'public');
  const tmp = mkdtempSync(join(tmpdir(), 'tendon-needle-'));
  try {
    const outfile = join(tmp, 'needle.mjs');
    await build({
      stdin: { resolveDir: ROOT, contents: `
        import './tools/lib/node_dom.mjs';
        export { loadHandTextures } from './src/sim/hand_mat.ts';
        export { loadMK4Hand } from './src/sim/hand.ts';
        export { writeRig } from './src/sim/played_motion.ts';
        export { createNeedle } from './src/assembly/needle.ts';
      ` },
      outfile, bundle: true, platform: 'node', format: 'esm',
      define: { 'import.meta.env': '{"DEV":false,"PROD":true}' },
      loader: { '.glsl': 'text', '.vert': 'text', '.frag': 'text' },
    });
    const { loadHandTextures, loadMK4Hand, writeRig, createNeedle } = await import(pathToFileURL(outfile));
    const tex = await loadHandTextures(1);
    const left = await loadMK4Hand(1, 'right', tex), right = await loadMK4Hand(1, 'left', tex);
    const scene = createNeedle({}), eye = scene.group.getObjectByName('NeedleEye');
    const thread = scene.group.getObjectByName('WaxedThread'), tube = thread.geometry;
    const targets = [];
    const add = (m) => targets.push([m, new MeshBVH(m.geometry)]);
    scene.group.traverse((m) => {
      // The end deliberately joins the wound thread on the spool.
      if (m.isMesh && m !== thread && m.name !== 'SpoolThread') add(m);
    });
    for (const hand of [left, right]) {
      hand.setNailLipsVisible(false);
      hand.root.traverseVisible((m) => {
        // Silicone pads compress on contact in the vertex shader.
        if (m.isMesh && /TipHood|TipCore|_Mid_|_DIP_|_IP_/.test(m.name)) add(m);
      });
    }
    const local = new Matrix4(), tip = new Vector3(), opposite = new Vector3(), prev = new Vector3();
    const pos = tube.attributes.position, uv = tube.attributes.uv;
    let sides = 1;
    while (sides < uv.count && uv.getX(sides) < 1) sides++;
    const center = (offset, out) => out.fromBufferAttribute(pos, offset)
      .lerp(opposite.fromBufferAttribute(pos, offset + sides / 2), 0.5).applyMatrix4(local);
    const inEye = (p) => Math.abs(p.x) < 0.03 && Math.abs(p.y) < 0.24;
    const a = new Vector3(), b = new Vector3();
    const hz = 120, samples = scene.length * hz;
    let crossed = false, maxStep = 0;
    for (let i = 0; i < samples; i++) {
      const t = i / hz, f = scene.at(t);
      scene.show(t, left);
      scene.group.updateMatrixWorld(true);
      writeRig(left, f.left.rig);
      writeRig(right, f.right.rig);
      tube.computeBoundingBox();
      if (!i) tube.boundsTree = new MeshBVH(tube);
      else tube.boundsTree.refit();
      for (const [mesh, tree] of targets) {
        local.copy(mesh.matrixWorld).invert().multiply(thread.matrixWorld);
        if (tree.intersectsGeometry(tube, local)) throw Error(`N1 thread intersects ${mesh.name} at ${t.toFixed(3)} s`);
      }
      // Check the actual tip crosses the aperture once, without a jump to the eye.
      local.copy(eye.matrixWorld).invert().multiply(thread.matrixWorld);
      center(0, tip);
      if (!Number.isFinite(tip.lengthSq())) throw Error(`Invalid thread tip at ${t} s`);
      if (i && !crossed) maxStep = Math.max(maxStep, tip.distanceTo(prev));
      if (!crossed && tip.z >= 0) {
        if (!inEye(tip)) throw Error(`N1 missed aperture at ${t} s`);
        crossed = true;
      }
      // After release the tip can swing around the shaft. The strand itself
      // must still cross the plane inside the eye, not just somewhere on it.
      if (crossed) {
        let threaded = false;
        a.copy(tip);
        for (let r = sides + 1; r < pos.count; r += sides + 1) {
          center(r, b);
          if (a.z >= 0 && b.z < 0 && inEye(a.lerp(b, a.z / (a.z - b.z)))) {
            threaded = true;
            break;
          }
          a.copy(b);
        }
        if (!threaded) throw Error(`N1 lost thread at ${t} s`);
      }
      prev.copy(tip);
    }
    if (!crossed || maxStep > 0.3) throw Error(`N1 approach failed, crossed=${crossed}, peak step ${maxStep} cm`);
    console.log(`PASS N1 thread through eye · ${samples} samples at ${hz} Hz · peak approach step ${(10 * maxStep).toFixed(2)} mm`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
