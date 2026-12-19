/**
 * TENDON LAB — Apple M4 Metal GPU verification (run `npm run build` first).
 * Starts/stops its own `vite preview` on :4390.
 * Checks per board-ready preset at 1920x1080: 0 console/WebGL errors, 0 NaN/black pixels,
 * GPU frame time < 15 ms, plus physical & tactile invariants.
 */
import puppeteer from 'puppeteer-core';
import { CHROME, startPreview } from './lib/preview.mjs';

const { base, stop } = await startPreview(4390);
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  protocolTimeout: 300000,
  args: ['--use-angle=metal', '--ignore-gpu-blocklist'],
});
const errors = [];
const results = [];
let pass = true;
let invariants = [];

try {
  const page = await browser.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.setViewport({ width: 1920, height: 1080 });
  await page.goto(`${base}?test&clean`, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction('window.__lab && window.__lab.ready', { timeout: 120000 });
  const keys = await page.evaluate(() => [...window.__lab.boardReady, ...(window.__lab.peelReady ?? [])]);
  for (const k of keys) {
    const r = await page.evaluate((key) => {
      window.__lab.setPreset(key);
      const msF = window.__lab.timeFrames(30);
      const c = document.getElementById('c');
      const gl = c.getContext('webgl2');
      const w = c.width, h = c.height, px = new Uint8Array(4 * 64 * 64);
      gl.readPixels((w >> 1) - 32, (h >> 1) - 32, 64, 64, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let black = 0;
      for (let i = 0; i < px.length; i += 4) if (px[i] + px[i + 1] + px[i + 2] === 0) black++;
      return { key, ms: +msF.toFixed(2), blackPx: black, ...window.__lab.stats() };
    }, k);
    const ok = r.ms < 15 && r.blackPx === 0 && r.bvhTris > 500;
    pass &&= ok;
    results.push({ ...r, ok });
  }
  invariants = await page.evaluate(() => (window.__lab.invariants ? window.__lab.invariants() : []));
  for (const iv of invariants) pass &&= iv.ok;
  await page.close();
} finally {
  await browser.close();
  stop();
}

for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.key}: ${r.ms} ms @1080p · blackPx ${r.blackPx} · ${r.calls} dc · ${(r.tris / 1e3).toFixed(1)}k tris · mesh ${(r.bvhTris / 1e3).toFixed(1)}k`);
}
for (const iv of invariants) console.log(`${iv.ok ? 'PASS' : 'FAIL'} ${iv.name}: ${iv.value}`);
console.log(`console errors: ${errors.length}`);
errors.slice(0, 8).forEach((e) => console.log('  ' + e));
if (errors.length) pass = false;
console.log(pass ? 'ALL PASS' : 'FAILED');
process.exitCode = pass ? 0 : 1;
