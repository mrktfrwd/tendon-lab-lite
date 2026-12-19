/**
 * Enough of a browser for three.js loaders to run in Node (no pixels): used by needle_audit.mjs to load the real hand
 * models headless. PUB = the public/ folder.
 */
import { ImageBitmapLoader, ImageLoader, Texture, TextureLoader } from 'three';
import { readFileSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
const PUB = process.env.PUB;
const noop = () => {};
const ctx2d = new Proxy({}, { get: (t, k) => (k === 'getImageData' || k === 'createImageData') ? ((w=1,h=1)=>({ data: new Uint8ClampedArray(4*w*h), width:w, height:h })) : (k === 'createLinearGradient' || k === 'createRadialGradient' || k === 'createPattern') ? (() => ({ addColorStop: noop })) : (k === 'measureText' ? () => ({ width: 10 }) : (typeof k === 'string' ? noop : undefined)), set: () => true });
const mkEl = () => ({ getContext: () => ctx2d, width: 1, height: 1, style: {}, addEventListener: noop, removeEventListener: noop, setAttribute: noop, toDataURL: () => '' , set src(v){ setTimeout(()=>this.onload&&this.onload(),0); } });
globalThis.document = { baseURI: pathToFileURL(PUB + '/').href, createElement: mkEl, getElementById: () => null, createElementNS: (_, __) => mkEl(), body: { classList: { add: noop, toggle: noop } } };
globalThis.window = globalThis;
globalThis.self = globalThis;
const realFetch = globalThis.fetch;
globalThis.fetch = async (u, o) => {
  const s = typeof u === 'string' ? u : (u && u.url) ? u.url : String(u);
  if (s.startsWith('file:')) { const buf = readFileSync(fileURLToPath(s)); return new Response(buf, { status: 200 }); }
  return realFetch(u, o);
};
globalThis.ProgressEvent = class ProgressEvent { constructor(type, o = {}) { this.type = type; Object.assign(this, o); } };

TextureLoader.prototype.load = function (_u, onLoad) { const t = new Texture(); setTimeout(() => onLoad && onLoad(t), 0); return t; };
TextureLoader.prototype.loadAsync = async function () { return new Texture(); };
ImageLoader.prototype.load = function (_u, onLoad) { const img = { width: 1, height: 1 }; setTimeout(() => onLoad && onLoad(img), 0); return img; };
ImageBitmapLoader.prototype.load = function (_u, onLoad) { const img = { width: 1, height: 1, close() {} }; setTimeout(() => onLoad && onLoad(img), 0); return img; };
