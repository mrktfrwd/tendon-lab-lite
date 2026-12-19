/**
 * TENDON LAB — the workshop behind the granite (`backdrop.ts`): one room for every scene.
 *
 * The far wall is a photographic plate (an AI-generated image made for this set: shelves of gauges and cases, two
 * lamps, the twilight window) standing where the bench's counter meets it, so the real 3D rear bench runs up to it. Its
 * drawers carry on along the front of that bench. The lamps are brighter than white, so they bloom and turn into bokeh
 * with a wide lens, and the oscilloscope's screen is live: it still traces tendon tension and pad pressure.
 */
import {
  BoxGeometry, Color, Group, LinearFilter, LinearMipmapLinearFilter, Mesh, MeshStandardMaterial, MirroredRepeatWrapping, PlaneGeometry, ShaderMaterial, SRGBColorSpace,
  TextureLoader, type Material,
} from 'three';

import { shadeGroup, type ShadeMode } from './shade';

/** The plate is 2720 px wide for 170 cm, standing on the counter at y = COUNTER, its middle at X. */
const CM_PER_PX = 170 / 2720, X = 10, Z = -60, COUNTER = 6.4, ROWS = 1112, DRAWER_ROWS = 104;
/** Round oscilloscope screen on the plate: centre and radius in plate pixels. */
const SCOPE = { x: 932, y: 1017, r: 41 };

function plateMaterial(url: string, gain: number, fade: boolean): ShaderMaterial {
  const map = new TextureLoader().load(url);
  map.colorSpace = SRGBColorSpace;
  map.minFilter = LinearMipmapLinearFilter;
  map.magFilter = LinearFilter;
  map.anisotropy = 8;
  return new ShaderMaterial({
    uniforms: { uMap: { value: map }, uGain: { value: gain }, uEdge: { value: fade ? 1 : 0 }, uWall: { value: new Color(0x07080a) } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap; uniform float uGain, uEdge; uniform vec3 uWall; varying vec2 vUv;
      void main(){
        vec3 c = texture2D(uMap, vUv).rgb;
        float lum = dot(c, vec3(0.3, 0.55, 0.15));
        c *= uGain * (1.0 + 6.0 * pow(smoothstep(0.45, 1.0, lum), 3.0));          // lamp filaments are light sources, not paint
        float e = smoothstep(0.0, 0.10, vUv.x) * smoothstep(1.0, 0.985, vUv.x) * smoothstep(1.0, 0.80, vUv.y);
        gl_FragColor = vec4(mix(uWall, c, mix(1.0, e, uEdge)), 1.0);
      }`,
  });
}

export interface Backdrop { group: Group; setShade(mode: ShadeMode): void }

export function createBackdrop(scopeScreen: Material, clay: Material, wire: Material): Backdrop {
  const group = new Group();
  group.name = 'WorkshopBackdrop';
  const w = 2720 * CM_PER_PX, h = ROWS * CM_PER_PX, dh = DRAWER_ROWS * CM_PER_PX;
  const add = (geo: PlaneGeometry, mat: Material, name: string, x: number, y: number, z: number) => {
    const m = new Mesh(geo, mat);
    m.name = name;
    m.position.set(x, y, z);
    group.add(m);
    return m;
  };
  const base = document.baseURI;
  const wall = plateMaterial(new URL('tex/workshop_wall.webp', base).href, 0.56, true);
  add(new PlaneGeometry(w, h, 34, 14), wall, 'BackdropWall', X, COUNTER + h / 2, Z);
  add(new PlaneGeometry(w, dh, 34, 2), plateMaterial(new URL('tex/workshop_drawers.webp', base).href, 0.4, false), 'BackdropDrawers', X, 3.95 - dh / 2, -37.9);
  // Counter top and nosing in the same walnut as the rest of the room, over the modelled bench.
  const walnut = new TextureLoader().load(new URL('tex/workshop_walnut.webp', base).href);
  walnut.colorSpace = SRGBColorSpace;
  walnut.wrapS = walnut.wrapT = MirroredRepeatWrapping;
  walnut.repeat.set(1.6, 1);
  walnut.anisotropy = 8;
  const wood = new MeshStandardMaterial({ map: walnut, color: 0x8a8480, roughness: 0.5, metalness: 0, envMapIntensity: 0.5 });
  const bench = new Mesh(new BoxGeometry(w + 40, 2.5, 23), wood);
  bench.name = 'BackdropCounter';
  bench.position.set(X, COUNTER - 1.25, -49);
  bench.receiveShadow = true;
  group.add(bench);
  // Plain dark wall and floor around it, for wide orbits.
  const dark = new MeshStandardMaterial({ color: 0x07080a, roughness: 0.95, metalness: 0, envMapIntensity: 0.4 });
  add(new PlaneGeometry(520, 260), dark, 'BackdropSurround', X, 60, Z - 0.6);
  add(new PlaneGeometry(520, 240), dark, 'BackdropFloor', X, -30, 20).rotation.x = -Math.PI / 2;
  const px = (x: number, y: number) => [X + (x - 1360) * CM_PER_PX, COUNTER + (ROWS - y) * CM_PER_PX] as const;
  const [sx, sy] = px(SCOPE.x, SCOPE.y), s = SCOPE.r * 2 * CM_PER_PX;
  add(new PlaneGeometry(s * 0.98, s * 0.82), scopeScreen, 'BackdropScope', sx, sy, Z + 0.05);
  return {
    group,
    setShade: (mode) => shadeGroup(group, mode, clay, wire),
  };
}
