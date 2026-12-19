/** Loading screen: counts the bytes of the big models as they arrive, since they are nearly the whole download. */
const MODEL_BYTES = 28_595_384; // bench_props + peelable_egg + both tendon_hand files in public/models
const got = new Map<string, number>();

/** Pass as a loader's onProgress. */
export const countBytes = (name: string) => (e: ProgressEvent) => {
  got.set(name, Math.max(got.get(name) ?? 0, e.loaded));
  const bar = document.getElementById('bootBar');
  const sum = [...got.values()].reduce((a, b) => a + b, 0);
  if (bar) bar.style.width = `${Math.min(100, Math.round((sum / MODEL_BYTES) * 100))}%`;
};

export const bootDone = () => document.getElementById('boot')?.remove();

export function bootFailed() {
  const note = document.getElementById('bootNote');
  if (!note) return;
  note.textContent = document.createElement('canvas').getContext('webgl2')
    ? 'Something went wrong while loading. Please reload the page.'
    : 'This page needs WebGL2, which this browser or device does not offer.';
}
