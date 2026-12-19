/**
 * TENDON LAB — AAA Twilight Metrology Studio Lighting & Continuous 360° HDR Studio Dome PMREM
 * Combines:
 *   1. True LTC Rectangular Area Lights (RectAreaLightUniformsLib):
 *      - Overhead-left warm-neutral cinema softbox (4800 K) for elongated titanium/carbon/brass ribbons
 *      - Rear-right cool north-window skylight panel (7200 K) for translucent silicone SSS & tendon rim
 *      - Low rear-right warm 2700 K bench lamp practical for deep warm micro-reflections
 *   2. Aligned hero-fitted 2048px soft shadow DirectionalLight (drives shadows + macro contact shadows)
 *   3. Continuous Analytic 360° Spherical HDR Studio Dome rendered directly into GPU FP16 PMREM:
 *      - Zero box corners or pole pinching, infinite angular resolution, < 1 ms startup
 *      - Overhead-left 4800 K softbox with woven scrim texture & smooth super-elliptical cosine falloff
 *      - Twin watch-photography graduated silver-warm & silver-cool reflector cards (smooth metallic bevels!)
 *      - Architectural rear-right 7200 K twilight skylight with mullions & dusk sky gradient
 *      - Warm 2700 K bench lamp reflector + rear workshop amber bokeh glows & Leica obsidian negative-fill bands
 */
import {
  BackSide, Color, DirectionalLight, Group, HemisphereLight, Mesh,
  PMREMGenerator, RectAreaLight, Scene, ShaderMaterial, SphereGeometry, Vector3,
  type Material, type MeshStandardMaterial, type Object3D, type WebGLRenderer, type Texture,
} from 'three';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';

let ltcReady = false;

export const STUDIO = {
  uKeyDir: { value: new Vector3(-0.38, 0.84, 0.38).normalize() },
  uRimDir: { value: new Vector3(0.58, 0.52, -0.62).normalize() },
  uKeyAmt: { value: 1.0 },
  uTactile: { value: 0.0 },
  uXrayGel: { value: 0.0 },
};

export interface StudioRig {
  group: Group;
  keySoftbox: RectAreaLight;
  rimWindow: RectAreaLight;
  practicalLamp: RectAreaLight;
  shadowKey: DirectionalLight;
  hemi: HemisphereLight;
  envMap: Texture;
  dispose(): void;
}

/** Synthesize a continuous 360° photographic twilight metrology studio HDR dome into GPU PMREM. */
function buildStudioPMREM(gl: WebGLRenderer): Texture {
  const pmrem = new PMREMGenerator(gl);
  pmrem.compileEquirectangularShader();

  const envScene = new Scene();
  envScene.background = new Color(0x020306);

  const domeMat = new ShaderMaterial({
    side: BackSide,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;

      // Soft super-elliptical photographic studio light card on unit sphere
      vec2 cardUV(vec3 d, vec3 center, vec3 upRef) {
        vec3 fwd = normalize(center);
        vec3 right = normalize(cross(upRef, fwd));
        vec3 up = cross(fwd, right);
        float z = dot(d, fwd);
        if (z <= 0.05) return vec2(99.0);
        return vec2(dot(d, right), dot(d, up)) / z;
      }

      float softBoxMask(vec2 uv, vec2 halfSize, float feather) {
        vec2 q = abs(uv) / halfSize;
        float box = max(q.x, q.y);
        float radial = length(q * vec2(0.85, 0.92));
        float edge = smoothstep(1.0 + feather, 1.0 - feather, box);
        float cosFall = pow(clamp(1.0 - radial * radial * 0.55, 0.0, 1.0), 1.25);
        return edge * cosFall;
      }

      void main() {
        vec3 d = normalize(vDir);

        // 0. Base twilight workshop ambient enclosure (deep Leica obsidian granite floor -> dark slate walls -> charcoal ceiling)
        float h = d.y * 0.5 + 0.5;
        vec3 floorCol = vec3(0.006, 0.007, 0.009);
        vec3 wallCol  = vec3(0.018, 0.022, 0.032);
        vec3 ceilCol  = vec3(0.010, 0.014, 0.022);
        vec3 col = h < 0.48
          ? mix(floorCol, wallCol, smoothstep(0.14, 0.48, h))
          : mix(wallCol, ceilCol, smoothstep(0.48, 0.92, h));

        // Subtle architectural vertical wall banding (workshop cabinets & structural piers)
        float az = atan(d.z, d.x);
        float wallBand = 0.5 + 0.5 * sin(az * 7.0 + 0.4);
        col *= mix(0.72, 1.15, wallBand * smoothstep(0.75, 0.05, abs(d.y)));

        // 1. Primary Overhead-Left 4800 K Cinema Softbox (crisp elongated ribbon on titanium, brass & carbon without washing black granite!)
        vec2 uvKey = cardUV(d, vec3(-0.38, 0.84, 0.38), vec3(0.0, 0.0, -1.0));
        float mKey = softBoxMask(uvKey, vec2(0.54, 0.24), 0.22);
        float scrim = 0.94 + 0.06 * sin(uvKey.x * 28.0) * sin(uvKey.y * 28.0);
        float coreHot = exp(-dot(uvKey, uvKey) * 3.2);
        col += vec3(6.8, 5.9, 4.9) * mKey * scrim * (0.48 + 0.65 * coreHot);

        // 2. Overhead-Center Subtle Silk Fill Strip (gentle metallic graduation across curved phalanges & brass sphere)
        vec2 uvTop = cardUV(d, vec3(0.10, 0.94, 0.30), vec3(0.0, 0.0, -1.0));
        float mTop = softBoxMask(uvTop, vec2(0.48, 0.16), 0.30);
        col += vec3(1.15, 1.12, 1.14) * mTop;

        // 3. Watch-Photography Controlled Fill Cards (keeps titanium bevels modeled while preserving rich dark shadow contrast!)
        vec2 uvR = cardUV(d, vec3(0.72, 0.28, 0.62), vec3(0.0, 1.0, 0.0));
        float mR = softBoxMask(uvR, vec2(0.44, 0.32), 0.32);
        float gradR = smoothstep(-0.55, 0.55, uvR.y);
        col += mix(vec3(0.16, 0.19, 0.24), vec3(0.82, 0.84, 0.92), gradR) * mR;

        vec2 uvL = cardUV(d, vec3(-0.74, 0.25, 0.62), vec3(0.0, 1.0, 0.0));
        float mL = softBoxMask(uvL, vec2(0.42, 0.30), 0.32);
        float gradL = smoothstep(-0.50, 0.50, uvL.y);
        col += mix(vec3(0.14, 0.13, 0.12), vec3(0.68, 0.63, 0.56), gradL) * mL;

        // 4. Low Granite-Bench Subtle Reflection Bounce
        vec2 uvBot = cardUV(d, vec3(0.04, -0.44, 0.88), vec3(0.0, 1.0, 0.0));
        float mBot = softBoxMask(uvBot, vec2(0.72, 0.28), 0.40);
        col += vec3(0.18, 0.17, 0.16) * mBot;

        // 5. Rear-Right Architectural Twilight North Skylight (7200 K steel-blue w/ structural mullions & dusk horizon!)
        vec2 uvSky = cardUV(d, vec3(0.46, 0.48, -0.75), vec3(0.0, 1.0, 0.0));
        float mSky = softBoxMask(uvSky, vec2(0.42, 0.40), 0.14);
        float mulX = smoothstep(0.025, 0.048, abs(uvSky.x - 0.04));
        float mulY = smoothstep(0.025, 0.048, abs(uvSky.y + 0.06));
        float skyV = smoothstep(-0.48, 0.48, uvSky.y);
        vec3 skyCol = mix(vec3(0.75, 1.45, 2.55), vec3(2.4, 3.7, 5.9), skyV);
        col += skyCol * mSky * mix(0.14, 1.0, mulX * mulY);

        // 6. Low Rear-Right 2700 K Articulated Desk Lamp + Workshop Amber Specular Pinpoints!
        vec2 uvLamp = cardUV(d, vec3(0.40, 0.24, -0.88), vec3(0.0, 1.0, 0.0));
        float rLamp = length(uvLamp);
        float lampGlow = exp(-rLamp * rLamp * 12.0) * 6.8 + exp(-rLamp * rLamp * 2.4) * 0.22; // wide halo was 0.65: a ±33° amber wall, not a desk lamp
        col += vec3(1.0, 0.48, 0.14) * lampGlow * step(0.0, dot(d, normalize(vec3(0.40, 0.24, -0.88))));

        vec2 uvBokL = cardUV(d, vec3(-0.28, 0.18, -0.94), vec3(0.0, 1.0, 0.0));
        float rBokL = length(uvBokL);
        col += vec3(1.0, 0.56, 0.20) * exp(-rBokL * rBokL * 16.0) * 2.0 * step(0.0, dot(d, normalize(vec3(-0.28, 0.18, -0.94))));

        // 7. Crisp Dark Negative-Fill Gobo Flag (camera-left-rear) for Leica metallic contrast sculpting!
        vec2 uvFlag = cardUV(d, vec3(-0.68, 0.46, -0.56), vec3(0.0, 1.0, 0.0));
        float mFlag = softBoxMask(uvFlag, vec2(0.52, 0.46), 0.18);
        col *= mix(1.0, 0.05, mFlag);

        gl_FragColor = vec4(col, 1.0);
      }`,
  });

  const dome = new Mesh(new SphereGeometry(100, 64, 32), domeMat);
  envScene.add(dome);

  const rt = pmrem.fromScene(envScene, 0.015);
  dome.geometry.dispose();
  domeMat.dispose();
  pmrem.dispose();
  return rt.texture;
}

/**
 * Make per-material `envMapIntensity` real.
 *
 * three 0.181 ignores `material.envMapIntensity` when the environment comes from `scene.environment`
 * (`WebGLRenderer` overwrites the uniform with `scene.environmentIntensity`), so until 8 Dec 2026 every material in
 * the lab reflected the studio dome at 1.0 whatever it asked for. Binding the PMREM texture to each material
 * directly makes the material's own value apply. Authored values were reset to 1.0 at the same time, so the
 * picture only changes where a value is now set on purpose.
 */
export interface StudioEnvBinding {
  /** Bind any materials created or swapped in later (shade modes, nail finishes). */
  bind(target: Object3D | Material | Material[]): void;
  /** Bind every material found in a material-set object (walks plain objects and arrays two levels deep). */
  bindSet(set: unknown): void;
  /** Global multiplier over every bound material (look-dev diagnostics). */
  setScale(k: number): void;
}

export function bindStudioEnv(envMap: Texture): StudioEnvBinding {
  const bound = new Map<MeshStandardMaterial, number>();
  let scale = 1;
  const one = (m: Material) => {
    const sm = m as MeshStandardMaterial;
    if (!sm.isMeshStandardMaterial || bound.has(sm)) return;
    if (sm.envMap && sm.envMap !== envMap) return;
    sm.envMap = envMap;
    bound.set(sm, sm.envMapIntensity);
    sm.envMapIntensity *= scale;
    sm.needsUpdate = true;
  };
  return {
    bind(target) {
      if (Array.isArray(target)) target.forEach(one);
      else if ((target as Object3D).isObject3D) {
        (target as Object3D).traverse((o) => {
          const mat = (o as Mesh).material as Material | Material[] | undefined;
          if (Array.isArray(mat)) mat.forEach(one); else if (mat) one(mat);
        });
      } else one(target as Material);
    },
    bindSet(set) {
      const walk = (v: unknown, depth: number) => {
        if (!v || typeof v !== 'object') return;
        if ((v as Material).isMaterial) { one(v as Material); return; }
        if (depth <= 0 || (v as Object3D).isObject3D || (v as Texture).isTexture) return;
        Object.values(v as Record<string, unknown>).forEach((c) => walk(c, depth - 1));
      };
      walk(set, 3);
    },
    setScale(k) {
      scale = k;
      bound.forEach((base, m) => { m.envMapIntensity = base * k; });
    },
  };
}

export function createStudioRig(gl: WebGLRenderer, shadowSize = 2048): StudioRig {
  if (!ltcReady) {
    RectAreaLightUniformsLib.init();
    ltcReady = true;
  }

  const group = new Group();
  group.name = 'StudioLightRig';

  // 1. Primary overhead-left 4800 K LTC rectangular cinema softbox
  const keySoftbox = new RectAreaLight(0xffedd4, 6.8, 44, 18);
  keySoftbox.position.set(-16, 32, 18);
  keySoftbox.lookAt(-1, 6, 0);
  group.add(keySoftbox);

  // 2. Cool 7200 K north-window skylight rim LTC panel (backlights translucent silicone & braided tendons)
  const rimWindow = new RectAreaLight(0x9bc8ff, 4.6, 30, 28);
  rimWindow.position.set(26, 26, -30);
  rimWindow.lookAt(2, 8, 0);
  group.add(rimWindow);

  // 3. Warm 2700 K rear practical bench lamp LTC accent
  const practicalLamp = new RectAreaLight(0xffa44c, 1.8, 13, 11);
  practicalLamp.position.set(16, 12, -24);
  practicalLamp.lookAt(4, 5, 0);
  group.add(practicalLamp);

  // 4. Tight hero-fitted directional shadow caster aligned with keySoftbox center
  const shadowKey = new DirectionalLight(0xffecd4, 1.48);
  shadowKey.position.copy(STUDIO.uKeyDir.value).multiplyScalar(55);
  shadowKey.target.position.set(-2, 6, 0);
  shadowKey.castShadow = true;
  shadowKey.shadow.mapSize.set(shadowSize, shadowSize);
  shadowKey.shadow.camera.near = 10;
  shadowKey.shadow.camera.far = 115;
  const d = 28;
  shadowKey.shadow.camera.left = -d;
  shadowKey.shadow.camera.right = d;
  shadowKey.shadow.camera.top = d;
  shadowKey.shadow.camera.bottom = -d;
  shadowKey.shadow.bias = -0.00025;
  shadowKey.shadow.normalBias = 0.028;
  shadowKey.shadow.radius = 2.8;
  group.add(shadowKey, shadowKey.target);

  // 5. Controlled twilight ambient fill (keeps Leica obsidian shadow depth)
  const hemi = new HemisphereLight(0x415066, 0x070609, 0.19);
  group.add(hemi);

  const envMap = buildStudioPMREM(gl);

  return {
    group,
    keySoftbox,
    rimWindow,
    practicalLamp,
    shadowKey,
    hemi,
    envMap,
    dispose() {
      envMap.dispose();
    },
  };
}
