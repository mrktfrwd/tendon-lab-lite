/**
 * TENDON LAB — plays every single-hand lab take (A1-F1) frame by frame and gates it (`npm run audit:takes`).
 *
 * `npm run verify` checks one frozen frame per preset. A take can pass that and still teleport, clip, or touch the
 * prop at the wrong moment while it plays. This plays each loop at 60 Hz past its seam and checks:
 *   - continuity: fingertips within 2 cm per frame; the hand root within the MK-IV mount's 22 cm/s and 2.2 rad/s;
 *     joints within 4.5 rad/s (MK4_SLEW, src/sim/pose_slew.ts); the prop within 4 cm per frame (free flight included);
 *   - the loop seam: the step from the last frame to the first is held to the same limits;
 *   - clipping every other frame (30 Hz): rigid parts 0.05 mm, soft pads 0.30 mm over-press;
 *   - contact timing: pads touch the prop inside the take's contact windows and nowhere else (0.1 s grace at each edge).
 * Run `npm run build` first. Starts/stops its own `vite preview` on :4390. `ONLY=C1,D1` limits the presets.
 */
import puppeteer from 'puppeteer-core';
import { CHROME, startPreview } from './lib/preview.mjs';

const LIM = { tipCm: 2.0, rootCm: 22 / 60, rootRad: 2.2 / 60, jointRad: 4.5 / 60, propCm: 4.0, rigidMm: 0.05, padMm: 0.30, graceS: 0.1 };
const PRESETS = (process.env.ONLY ?? 'A1,B1,C1,D1,E1,F1').split(',');
const { base, stop } = await startPreview(4390);
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, protocolTimeout: 900000, args: ['--use-angle=metal', '--ignore-gpu-blocklist'] });
const errors = [];
let pass = true;
const check = (name, ok, detail) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${detail}`); if (!ok) pass = false; };
try {
  const page = await browser.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.setViewport({ width: 640, height: 360 });
  await page.goto(`${base}?test&clean`, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction('window.__lab && window.__lab.ready', { timeout: 120000 });
  for (const key of PRESETS) {
    const r = await page.evaluate((key) => {
      const L = window.__lab, F = ['Thumb', 'Index', 'Middle', 'Ring', 'Little'], dt = 1 / 60;
      L.setPreset(key); L.setPaused(false);
      const len = L.take().length, n = Math.ceil(len / dt) + 30;
      const worst = { tip: [0], root: [0], rot: [0], joint: [0], prop: [0] };
      const clips = { rigid: [0], pad: [0] };
      const contactMiss = [];
      let prev = null, samples = 0;
      const step = (k, v, t, who) => { if (v > worst[k][0]) worst[k] = [v, +t.toFixed(3), who]; };
      for (let i = 0; i <= n; i++) {
        const t = i * dt; L.setTime(t);
        const tk = L.take();
        const tips = F.map((f) => L.tipWorld('holder', f).apex);
        const cur = { tips, rig: tk.rig, prop: tk.prop };
        if (prev) {
          tips.forEach((p, j) => step('tip', Math.hypot(p[0] - prev.tips[j][0], p[1] - prev.tips[j][1], p[2] - prev.tips[j][2]), tk.tc, F[j]));
          const a = prev.rig, b = cur.rig;
          step('root', Math.hypot(b.pos[0] - a.pos[0], b.pos[1] - a.pos[1], b.pos[2] - a.pos[2]), tk.tc, 'root');
          const dot = Math.min(1, Math.abs(a.quat.reduce((s, q, j) => s + q * b.quat[j], 0)));
          step('rot', 2 * Math.acos(dot), tk.tc, 'root');
          b.joints.forEach((q, j) => step('joint', Math.abs(q - a.joints[j]), tk.tc, `joint ${j}`));
          if (a && cur.prop && prev.prop) step('prop', Math.hypot(...cur.prop.map((v, j) => v - prev.prop[j])), tk.tc, 'prop');
        }
        prev = cur;
        if (i % 2 === 0) {
          samples++;
          const au = L.auditCollisions();
          const rigid = (au.rigidPenCm ?? 0) * 10, pad = (au.contactPadOverPenCm ?? 0) * 10;
          if (rigid > clips.rigid[0]) clips.rigid = [rigid, +tk.tc.toFixed(2), au.rigidOffender];
          if (pad > clips.pad[0]) clips.pad = [pad, +tk.tc.toFixed(2), au.worstOffender];
          const inWin = (g) => tk.windows.some((w) => tk.tc >= w.from + g && tk.tc <= w.to - g);
          const want = inWin(0.1), maybe = inWin(-0.1);
          if ((want && tk.contacts === 0) || (!maybe && tk.contacts > 0)) contactMiss.push(`${tk.tc.toFixed(2)}s ${tk.phase}: ${tk.contacts} contacts`);
        }
      }
      return { len, n, samples, worst, clips, contactMiss, id: L.take().id };
    }, key);
    const f = (v, d = 2) => (+v).toFixed(d);
    const w = r.worst;
    console.log(`\n${key} · ${r.id} · ${f(r.len)} s loop · ${r.n} frames`);
    check(`${key} fingertips continuous`, w.tip[0] <= LIM.tipCm, `${f(w.tip[0])} cm/frame at ${w.tip[1]} s (${w.tip[2]})`);
    check(`${key} mount within 22 cm/s and 2.2 rad/s`, w.root[0] <= LIM.rootCm + 1e-6 && w.rot[0] <= LIM.rootRad + 1e-6,
      `${f(w.root[0] * 60, 1)} cm/s at ${w.root[1]} s · ${f(w.rot[0] * 60)} rad/s at ${w.rot[1]} s`);
    check(`${key} joints within 4.5 rad/s`, w.joint[0] <= LIM.jointRad + 1e-6, `${f(w.joint[0] * 60)} rad/s at ${w.joint[1]} s (${w.joint[2]})`);
    check(`${key} prop continuous`, w.prop[0] <= LIM.propCm, `${f(w.prop[0])} cm/frame at ${w.prop[1]} s`);
    check(`${key} no rigid clipping`, r.clips.rigid[0] <= LIM.rigidMm, `${f(r.clips.rigid[0])} mm at ${r.clips.rigid[1]} s ${r.clips.rigid[2] ?? ''}`);
    check(`${key} pads within over-press`, r.clips.pad[0] <= LIM.padMm, `${f(r.clips.pad[0])} mm at ${r.clips.pad[1]} s`);
    check(`${key} contact only inside its windows`, r.contactMiss.length === 0, r.contactMiss.length ? `${r.contactMiss.length}/${r.samples} samples, e.g. ${r.contactMiss.slice(0, 3).join('; ')}` : `${r.samples} samples`);
  }
} finally {
  await browser.close();
  stop();
}
console.log(`\nconsole errors: ${errors.length}`); errors.slice(0, 5).forEach((e) => console.log('  ' + e));
if (errors.length) pass = false;
console.log(pass ? 'LAB TAKES ALL PASS' : 'LAB TAKES FAILED');
process.exit(pass ? 0 : 1);
