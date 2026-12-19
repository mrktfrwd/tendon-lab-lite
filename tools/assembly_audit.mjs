/**
 * TENDON LAB — plays every assembly scene at 60 Hz past its loop seam and gates it (`npm run audit:assembly`).
 *   - finished: the job is not done at the start and is done at the end, with the hands off it;
 *   - continuity: fingertips within 2 cm per frame; mounts within 22 cm/s and 2.2 rad/s, joints within 4.5 rad/s;
 *   - nothing moves by itself: a part at rest is still, and a held part never jumps (1.2 cm per frame);
 *   - clipping every other frame, both hands against the parts and each other: rigid 0.05 mm, pads 0.30 mm over-press;
 *   - N1 tube against the actual needle, bench props and finger hardware at 120 Hz;
 *   - the loop restarts in the dark.
 * Run `npm run build` first. `ONLY=G1,S1` limits the scenes. Starts/stops its own `vite preview` on :4390.
 */
import puppeteer from 'puppeteer-core';
import { CHROME, startPreview } from './lib/preview.mjs';

const { base, stop } = await startPreview(4390);
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, protocolTimeout: 900000, args: ['--use-angle=metal', '--ignore-gpu-blocklist'] });
const errors = [];
let needle = false;
let pass = true;
const check = (name, ok, detail) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${detail}`); if (!ok) pass = false; };
try {
  const page = await browser.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.setViewport({ width: 640, height: 360 });
  await page.goto(`${base}?test&clean`, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction('window.__lab && window.__lab.ready', { timeout: 120000 });
  for (const key of (process.env.ONLY ?? (await page.evaluate(() => window.__lab.assemblyReady.join()))).split(',')) {
    const r = await page.evaluate((key) => {
      const L = window.__lab, F = ['Thumb', 'Index', 'Middle', 'Ring', 'Little'], dt = 1 / 60;
      L.setPreset(key); L.setPaused(false); L.setTime(0);
      const { length, events, id } = L.assembly(), n = Math.round(length * 60) + 30;
      const w = Object.fromEntries(['tip', 'root', 'rot', 'joint', 'rigid', 'pad', 'seam', 'held'].map((k) => [k, { v: 0, t: 0, who: '' }]));
      const top = (o, v, t, who) => { if (v > o.v) { o.v = v; o.t = +t.toFixed(2); o.who = who; } }, dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      const ghost = [], clips = {}; let prev = null, start = null, end = null;
      for (let i = 0; i <= n; i++) {
        const t = (i * dt) % length; L.setTime(i * dt);
        const a = L.assembly(), f = a.frame, cur = { t, f, left: a.left, right: a.right, tips: ['holder', 'peeler'].flatMap((s) => F.map((k) => L.tipWorld(s, k).apex)) };
        if (i === 20) start = f.done;
        if (i === Math.round((length - 0.5) * 60)) end = { done: f.done, touching: (f.left?.forceN ?? 0) + (f.right?.forceN ?? 0), status: f.status };
        const seam = prev && t < prev.t;
        if (seam) top(w.seam, Math.max(f.fade, prev.f.fade), t, 'seam');
        if (prev) {
          for (const [s, o] of [['left', 0], ['right', 5]]) {
            if (!f[s] || !prev.f[s]) continue;
            for (let k = 0; k < 5; k++) top(w.tip, dist(cur.tips[o + k], prev.tips[o + k]), t, `${s} ${F[k]}`);
            const p = prev[s], q = cur[s];
            top(w.root, dist(p.pos, q.pos) * 60, t, s);
            top(w.rot, 2 * Math.acos(Math.min(1, Math.abs(p.quat.reduce((m, v, k) => m + v * q.quat[k], 0)))) * 60, t, s);
            q.joints.forEach((v, k) => top(w.joint, Math.abs(v - p.joints[k]) * 60, t, `${s} joint ${k}`));
          }
          if (!seam) f.parts.forEach((x, k) => {
            const y = prev.f.parts[k], d = dist(x.pos, y.pos);
            if (x.by === 'rest' && y.by === 'rest' && d > 1e-3) ghost.push(`${x.id} at ${t.toFixed(2)} s (${d.toFixed(3)} cm)`);
            if (x.by === 'hand') top(w.held, d, t, x.id);
          });
        }
        prev = cur;
        if (i % 2 === 0) {
          const c = L.auditCollisions();
          top(w.rigid, (c.rigidPenCm ?? 0) * 10, t, c.rigidOffender); top(w.pad, (c.contactPadOverPenCm ?? 0) * 10, t, c.worstOffender);
          if ((c.rigidPenCm ?? 0) > 0.005) { const k = String(c.rigidOffender).replace(/ \(.*$/, ''), e = clips[k] ??= { mm: 0, t0: t, t1: t }; e.mm = Math.max(e.mm, c.rigidPenCm * 10); e.t1 = t; }
        }
      }
      return { id, length, n, events, w, ghost, start, end, clips };
    }, key);
    if (r.id === 'needle') needle = true;
    const { w } = r, at = (o) => `at ${o.t} s (${o.who})`;
    console.log(`\n${key} · ${r.id} · ${r.length} s · ${r.events.map((e) => `${e.t.toFixed(1)} ${e.label}`).join(' · ')}`);
    check(`${key} finished, hands off`, r.start === 0 && r.end.done >= 0.999 && r.end.touching === 0, `${Math.round(r.start * 100)}% -> ${Math.round(r.end.done * 100)}% · ${r.end.status}`);
    check(`${key} fingertips continuous`, w.tip.v <= 2, `${w.tip.v.toFixed(2)} cm/frame ${at(w.tip)}`);
    check(`${key} mounts within 22 cm/s and 2.2 rad/s`, w.root.v <= 22 + 1e-6 && w.rot.v <= 2.2 + 1e-6, `${w.root.v.toFixed(1)} cm/s ${at(w.root)} · ${w.rot.v.toFixed(2)} rad/s ${at(w.rot)}`);
    check(`${key} joints within 4.5 rad/s`, w.joint.v <= 4.5 + 1e-6, `${w.joint.v.toFixed(2)} rad/s ${at(w.joint)}`);
    check(`${key} nothing moves by itself`, r.ghost.length === 0 && w.held.v <= 1.2, r.ghost.length ? `${r.ghost.length}, e.g. ${r.ghost.slice(0, 3).join('; ')}` : `held parts move at most ${w.held.v.toFixed(2)} cm/frame`);
    check(`${key} no rigid clipping`, w.rigid.v <= 0.05, w.rigid.v <= 0.05 ? `${w.rigid.v.toFixed(2)} mm` : Object.entries(r.clips).sort((a, b) => b[1].mm - a[1].mm).slice(0, 8).map(([k, e]) => `${k} ${e.mm.toFixed(1)} mm (${e.t0.toFixed(1)}-${e.t1.toFixed(1)} s)`).join(' | '));
    check(`${key} pads within over-press`, w.pad.v <= 0.3, `${w.pad.v.toFixed(2)} mm ${at(w.pad)}`);
    check(`${key} loop restarts in the dark`, w.seam.v < 0.02, `${(w.seam.v * 100).toFixed(1)}%`);
  }
} finally {
  await browser.close();
  stop();
}
if (needle) {
  const { auditNeedle } = await import('./needle_audit.mjs');
  await auditNeedle();
}
console.log(`\nconsole errors: ${errors.length}`); errors.slice(0, 5).forEach((e) => console.log('  ' + e));
if (errors.length) pass = false;
console.log(pass ? 'ASSEMBLY ALL PASS' : 'ASSEMBLY FAILED');
process.exit(pass ? 0 : 1);
