/**
 * TENDON LAB — plays the whole bimanual peel take at 60 Hz and gates it (`npm run audit:cycle`).
 *
 * `npm run verify` checks four frozen board frames. This plays the take (src/sim/peel_take.ts) past its loop seam the
 * way the live loop does and checks what frozen frames cannot show:
 *   - the job is finished: every piece of shell comes off, and the egg ends bare, upright, back in the cradle;
 *   - continuity: fingertips within 2 cm per frame; both mounts within 22 cm/s and 2.2 rad/s, joints within 4.5 rad/s;
 *   - nothing moves by itself: the egg only moves while a hand holds it, a piece of shell only while held or falling;
 *   - clipping every other frame: rigid parts 0.05 mm, pads 0.30 mm over-press, shell against the egg white and granite;
 *   - the loop seam (a new egg) is hidden: the picture is black on both sides of it.
 * Run `npm run build` first. Starts/stops its own `vite preview` on :4390.
 */
import puppeteer from 'puppeteer-core';
import { CHROME, startPreview } from './lib/preview.mjs';

const LIM = { tipCm: 2.0, rootCmS: 22, rootRadS: 2.2, jointRadS: 4.5, rigidMm: 0.05, padMm: 0.30, shellMm: 1.0 };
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
  const r = await page.evaluate(() => {
    const L = window.__lab, F = ['Thumb', 'Index', 'Middle', 'Ring', 'Little'], dt = 1 / 60;
    L.setPreset('P1'); L.setPaused(false); L.setTime(0);
    const { length, events } = L.peelTake(), n = Math.round(length * 60) + 30;
    const top = (o, v, t, who) => { if (v > o.v) { o.v = v; o.t = +t.toFixed(2); o.who = who; } };
    const w = Object.fromEntries(['tip', 'root', 'rot', 'joint', 'rigid', 'pad', 'deep', 'sunk', 'seamFade'].map((k) => [k, { v: 0, t: 0, who: '' }]));
    const ghost = [];           // the egg or a shard moving with nothing holding it
    let prev = null, end = null, whole = null, samples = 0;
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    for (let i = 0; i <= n; i++) {
      const t = (i * dt) % length;
      L.setTime(i * dt);
      const tk = L.peelTake(), f = tk.frame, tele = L.peelTelemetry();
      const cur = { f, shards: tk.shards, tips: ['holder', 'peeler'].flatMap((s) => F.map((k) => L.tipWorld(s, k).apex)), t };
      if (i === 30) whole = tele.peeledFraction;
      if (i === Math.round((length - 0.6) * 60)) end = { peeled: tele.peeledFraction, egg: f.egg, held: f.leftHolds !== 'none' || f.rightHolds !== 'none', resting: Object.values(f.pieces).every((p) => p.fallAge > 1) };
      const seam = prev && t < prev.t;
      if (seam) top(w.seamFade, Math.max(f.fade, prev.f.fade), t, 'seam');
      if (prev) {
        cur.tips.forEach((p, k) => top(w.tip, dist(p, prev.tips[k]), t, `${k < 5 ? 'left' : 'right'} ${F[k % 5]}`));
        for (const s of ['left', 'right']) {
          const a = prev.f[s], b = f[s];
          top(w.root, dist(a.pos, b.pos) * 60, t, s);
          top(w.rot, 2 * Math.acos(Math.min(1, Math.abs(a.quat.reduce((m, q, k) => m + q * b.quat[k], 0)))) * 60, t, s);
          b.joints.forEach((q, k) => top(w.joint, Math.abs(q - a.joints[k]) * 60, t, `${s} joint ${k}`));
        }
        if (!seam) {
          const held = f.leftHolds !== 'none' || f.rightHolds !== 'none';
          if (dist(f.egg, prev.f.egg) > 1e-4 && !held) ghost.push(`egg at ${t.toFixed(2)} s`);
          // With no peel running, nothing held and no piece in the air, the shell must be still.
          const quiet = !held && Object.values(f.pieces).every((p) => p.fallAge < 0 ? p.peel === 0 || p.peel === 1 : p.fallAge > 2.5);
          if (quiet) tk.shards.forEach((p, k) => { if (dist(p, prev.shards[k]) > 0.02) ghost.push(`shard ${k} at ${t.toFixed(2)} s`); });
        }
      }
      prev = cur;
      if (i % 2 === 0) {
        samples++;
        const a = L.auditCollisions();
        top(w.rigid, (a.rigidPenCm ?? 0) * 10, t, a.rigidOffender);
        top(w.pad, (a.contactPadOverPenCm ?? 0) * 10, t, a.worstOffender);
        tk.shards.forEach((p, k) => {
          top(w.sunk, -p[1] * 10, t, `shard ${k}`);
          // Depth of a shard's centre below the surface it was bonded to (ellipsoid through the egg's own section).
          const y = p[1] - f.egg[1] + 2.76, R = y <= 0 || y >= 5.75 ? 0 : L.eggRadiusAt(y);
          top(w.deep, (R - 0.06 - Math.hypot(p[0] - f.egg[0], p[2] - f.egg[2])) * 10 * (y > 0.6 && y < 5.2 ? 1 : 0), t, `shard ${k}`);
        });
      }
    }
    L.setPaused(true); L.setPreset('P1');
    return { length, n, samples, events, w, ghost, end, whole };
  });
  const { w, end } = r, at = (o) => `at ${o.t} s (${o.who})`;
  console.log(`peel take · ${r.length} s loop · ${r.n} frames · ${r.events.map((e) => `${e.t.toFixed(1)} ${e.label}`).join(' · ')}`);
  check('the peel is finished', r.whole === 0 && end.peeled > 0.9999 && end.resting, `${Math.round(r.whole * 100)}% at the start, ${(end.peeled * 100).toFixed(1)}% bare at the end, all pieces at rest: ${end.resting}`);
  check('the bare egg is back in the cradle, hands off', !end.held && Math.abs(end.egg[1] - 4.58) < 0.01, `egg centre y ${end.egg[1].toFixed(2)} cm, held: ${end.held}`);
  check('fingertips continuous, loop seam included', w.tip.v <= LIM.tipCm, `${w.tip.v.toFixed(2)} cm/frame ${at(w.tip)}`);
  check('mounts within 22 cm/s and 2.2 rad/s', w.root.v <= LIM.rootCmS + 1e-6 && w.rot.v <= LIM.rootRadS + 1e-6, `${w.root.v.toFixed(1)} cm/s ${at(w.root)} · ${w.rot.v.toFixed(2)} rad/s ${at(w.rot)}`);
  check('joints within 4.5 rad/s', w.joint.v <= LIM.jointRadS + 1e-6, `${w.joint.v.toFixed(2)} rad/s ${at(w.joint)}`);
  check('nothing moves by itself', r.ghost.length === 0, r.ghost.length ? `${r.ghost.length}, e.g. ${r.ghost.slice(0, 3).join('; ')}` : 'egg and shell move only when held or falling');
  check('no rigid clipping, both hands', w.rigid.v <= LIM.rigidMm, `${w.rigid.v.toFixed(2)} mm ${at(w.rigid)} · ${r.samples} samples`);
  check('pads within over-press', w.pad.v <= LIM.padMm, `${w.pad.v.toFixed(2)} mm ${at(w.pad)}`);
  check('shell stays out of the egg white and the granite', w.deep.v <= LIM.shellMm && w.sunk.v <= 0, `egg ${w.deep.v.toFixed(2)} mm ${at(w.deep)} · granite ${w.sunk.v.toFixed(2)} mm`);
  check('the new egg arrives in the dark', w.seamFade.v < 0.02, `exposure ${(w.seamFade.v * 100).toFixed(1)}% at the seam`);
} finally {
  await browser.close();
  stop();
}
console.log(`console errors: ${errors.length}`);
errors.slice(0, 6).forEach((e) => console.log('  ' + e));
if (errors.length) pass = false;
console.log(pass ? 'PEEL TAKE ALL PASS' : 'PEEL TAKE FAILED');
process.exitCode = pass ? 0 : 1;
