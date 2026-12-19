/** Start `vite preview` on :4390 (unless URL is given) and return { base, stop }. Always call stop(). */
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

export async function startPreview(port = 4390) {
  if (process.env.URL) return { base: process.env.URL, stop: () => {} };
  const p = spawn(join(ROOT, 'node_modules', '.bin', 'vite'), ['preview', '--port', String(port), '--strictPort'], { cwd: ROOT, stdio: 'ignore' });
  const base = `http://localhost:${port}/`;
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(base); if (r.ok) return { base, stop: () => p.kill('SIGTERM') }; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  p.kill('SIGTERM');
  throw new Error(`vite preview did not start on :${port}`);
}
