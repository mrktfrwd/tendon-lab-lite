/**
 * Persisted UI state (collapsed panels, preview position, auto-dim ...) in one localStorage object.
 * Never throws: private mode / blocked storage just means nothing persists.
 */
const KEY = 'tendonlab.ui.v1';
let mem: Record<string, unknown> | null = null;

function load(): Record<string, unknown> {
  if (mem) return mem;
  try {
    const raw = localStorage.getItem(KEY);
    const v = raw ? JSON.parse(raw) : {};
    mem = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch { mem = {}; }
  return mem;
}

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(mem ?? {})); } catch { /* storage unavailable */ }
}

export const prefs = {
  get<T>(key: string, fallback: T): T {
    const v = load()[key];
    return v === undefined ? fallback : (v as T);
  },
  set(key: string, value: unknown) { load()[key] = value; save(); },
  remove(key: string) { delete load()[key]; save(); },
  /** Forget every saved UI preference (panels, preview position, ...). */
  clear() { mem = {}; try { localStorage.removeItem(KEY); } catch { /* ignore */ } },
};
