/**
 * TENDON LAB — AAA Precision Metrology PBR Material Library
 * Upgrades:
 *   - Honed Starrett black granite seamlessly masks out 2D shader holes inside the 3D recessed stainless M6 hero grid!
 *   - Radial lathe-turned anisotropic satin brass (`MeshPhysicalMaterial` anisotropy) for brass sphere, cradle, gear & pen section
 *   - Engraved 14k gold fountain pen nib (`pen_nib_nor.webp`) + black ribbed ebonite feed
 *   - Mitutoyo dial caliper face (`caliper_dial_diff.webp`) under clearcoated watch-crystal glass
 *   - Physical normal-perturbed brittle eggshell calcite fracture w/ chalk edge & glistening albumen seam
 *   - Live telemetry-coupled CRT oscilloscope waveform shader (reacts directly to capstan tension & grip kPa!)
 */
import {
  Color, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial,
  NoColorSpace, RepeatWrapping, ShaderMaterial, SRGBColorSpace, Texture, TextureLoader, Vector2,
} from 'three';

export interface BenchTextures {
  graniteNor: Texture;
  graniteRough: Texture;
  eggDiff: Texture;
  eggNor: Texture;
  tiBeadNor: Texture;
  carbonDiff: Texture;
  carbonNor: Texture;
  brushedNor: Texture;
  penNibNor: Texture;
  caliperDialDiff: Texture;
}

export interface BenchMaterials {
  granite: MeshPhysicalMaterial;
  m6Stainless: MeshPhysicalMaterial;
  m6Bore: MeshStandardMaterial;
  anodized: MeshStandardMaterial;
  stainless: MeshPhysicalMaterial;
  calipersDial: MeshPhysicalMaterial;
  titanium: MeshStandardMaterial;
  carbon: MeshStandardMaterial;
  brass: MeshPhysicalMaterial;
  brassGear: MeshPhysicalMaterial;
  copper: MeshStandardMaterial;
  ebonite: MeshStandardMaterial;
  goldNib: MeshPhysicalMaterial;
  egg: MeshStandardMaterial;
  silicone: MeshPhysicalMaterial;
  walnutBench: MeshStandardMaterial;
  workshopWall: MeshStandardMaterial;
  workshopLitWall: MeshBasicMaterial;
  workshopCabinet: MeshStandardMaterial;
  lampShade: MeshStandardMaterial;
  skylightPane: MeshBasicMaterial;
  lampBulb: MeshBasicMaterial;
  amberLed: MeshBasicMaterial;
  scopeScreen: ShaderMaterial;
  clay: MeshStandardMaterial;
  wire: MeshStandardMaterial;
  dispose(): void;
}

export async function loadBenchTextures(anisotropy = 8): Promise<BenchTextures> {
  const loader = new TextureLoader();
  const load = async (file: string, srgb: boolean, repeat = 1): Promise<Texture> => {
    const url = new URL(`tex/${file}`, document.baseURI).href;
    const t = await loader.loadAsync(url);
    t.wrapS = t.wrapT = RepeatWrapping;
    t.repeat.set(repeat, repeat);
    t.anisotropy = anisotropy;
    t.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
    t.needsUpdate = true;
    return t;
  };
  const [
    graniteNor, graniteRough, eggDiff, eggNor, tiBeadNor,
    carbonDiff, carbonNor, brushedNor, penNibNor, caliperDialDiff,
  ] = await Promise.all([
    load('granite_nor.webp', false, 1),
    load('granite_rough.webp', false, 1),
    load('egg_diff.webp', true, 1),
    load('egg_nor.webp', false, 1),
    load('ti_bead_nor.webp', false, 6),
    load('carbon_3k_diff.webp', true, 4),
    load('carbon_3k_nor.webp', false, 4),
    load('brushed_metal_nor.webp', false, 3),
    load('pen_nib_nor.webp', false, 1),
    load('caliper_dial_diff.webp', true, 1),
  ]);
  return { graniteNor, graniteRough, eggDiff, eggNor, tiBeadNor, carbonDiff, carbonNor, brushedNor, penNibNor, caliperDialDiff };
}

/**
 * Honed Starrett black-granite optical breadboard.
 * Inside `x in [-21.25..+21.25], z in [-11.25..+13.75]`, REAL 3D perforated holes + 3D countersunk stainless M6
 * threaded inserts carry all geometry; outside that hero region, AA shader counterbores extend the grid seamlessly!
 */
function makeGraniteMaterial(tex: BenchTextures): MeshPhysicalMaterial {
  const mat = new MeshPhysicalMaterial({
    color: 0xffffff,
    roughness: 0.42,
    metalness: 0.04,
    specularIntensity: 0.34,
    normalMap: tex.graniteNor,
    normalScale: new Vector2(0.50, 0.50),
    roughnessMap: tex.graniteRough,
    // Measured 8 Dec: the PMREM dome, not any single light, set the table's tone (granite strip RGB 114/96/85 with
    // it, 58/52/52 without). The dome's rear wall carries the lamp and skylight cards, which a honed top smears
    // into a tan wash at the low camera angles; the board's granite reflects a dark room.
    envMapIntensity: 0.25,
  });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNrm;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvec4 tlW = modelMatrix * vec4(transformed, 1.0); vWPos = tlW.xyz; vWNrm = normalize(mat3(modelMatrix) * objectNormal);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */ `
        #include <common>
        varying vec3 vWPos;
        varying vec3 vWNrm;
        float tl_gh21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float tl_gn2(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(mix(tl_gh21(i), tl_gh21(i + vec2(1.0, 0.0)), u.x), mix(tl_gh21(i + vec2(0.0, 1.0)), tl_gh21(i + vec2(1.0, 1.0)), u.x), u.y); }
        struct M6Info { float hole; float cham; float outer; vec2 dir; float r; float aa; };
        M6Info tl_m6(vec3 wp, vec3 wn){
          // Disable 2D decal M6 inside the hero 3D recessed M6 insert zone so real 3D bores reign cleanly!
          float inHero3D = step(-21.25, wp.x) * step(wp.x, 21.25) * step(-11.25, wp.z) * step(wp.z, 13.75);
          float top = (1.0 - inHero3D) * smoothstep(0.82, 0.96, wn.y) * step(abs(wp.x), 38.8) * step(abs(wp.z + 2.0), 25.8);
          vec2 cell = mod(wp.xz + vec2(1.25, 1.25), 2.5) - 1.25;
          float r = length(cell);
          float fw = max(length(fwidth(wp.xz)), 0.008);
          float aa = clamp(1.0 - smoothstep(0.06, 0.24, fw), 0.10, 1.0);
          vec2 dir = r > 1e-4 ? cell / r : vec2(1.0, 0.0);
          float hole = (1.0 - smoothstep(0.18 - fw * 0.5, 0.21 + fw * 0.5, r)) * top;
          float cham = smoothstep(0.19 - fw * 0.4, 0.23 + fw * 0.4, r) * (1.0 - smoothstep(0.28 - fw * 0.4, 0.33 + fw * 0.4, r)) * top * aa;
          float outer = smoothstep(0.28, 0.32, r) * (1.0 - smoothstep(0.35, 0.40, r)) * top;
          return M6Info(hole, cham, outer, dir, r, aa);
        }
      `)
      .replace('#include <color_fragment>', /* glsl */ `
        #include <color_fragment>
        M6Info m6 = tl_m6(vWPos, vWNrm);
        float speckA = tl_gn2(vWPos.xz * 7.8);
        float speckB = tl_gn2(vWPos.xz * 28.0);
        float cloud = tl_gn2(vWPos.xz * 0.28 + 1.9);
        float crystal = smoothstep(0.75, 0.94, speckA * speckB * 1.48);
        vec2 gPool = (vWPos.xz - vec2(1.5, 2.0)) * vec2(0.042, 0.050);
        float gobo = mix(0.26, 1.0, exp(-dot(gPool, gPool)));
        vec3 baseG = mix(vec3(0.0042, 0.0050, 0.0068), vec3(0.013, 0.015, 0.019), speckA * 0.55 + cloud * 0.45) * gobo;
        baseG += vec3(0.028, 0.031, 0.038) * crystal * gobo;
        float thread = sin(m6.r * 140.0) * 0.5 + 0.5;
        diffuseColor.rgb = baseG;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.003, 0.004, 0.005), m6.outer * 0.72);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.15, 0.16, 0.185) * mix(0.50, 1.0, gobo), m6.cham * 0.60);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.002, 0.0025, 0.003) + vec3(0.025) * thread * smoothstep(0.10, 0.24, m6.r), m6.hole);
      `)
      .replace('#include <roughnessmap_fragment>', /* glsl */ `
        #include <roughnessmap_fragment>
        M6Info m6r = tl_m6(vWPos, vWNrm);
        float rgTex = texture2D(roughnessMap, vWPos.xz * 0.09).g;
        roughnessFactor = mix(0.32, 0.54, rgTex);
        roughnessFactor = mix(roughnessFactor, mix(0.56, 0.50, m6r.aa), m6r.cham);
        roughnessFactor = mix(roughnessFactor, 0.92, m6r.hole);
      `)
      .replace('#include <metalnessmap_fragment>', /* glsl */ `
        #include <metalnessmap_fragment>
        M6Info m6m = tl_m6(vWPos, vWNrm);
        metalnessFactor = mix(0.06, 0.82, m6m.cham);
        metalnessFactor = mix(metalnessFactor, 0.02, m6m.hole);
      `)
      .replace('#include <normal_fragment_maps>', /* glsl */ `
        #include <normal_fragment_maps>
        M6Info m6n = tl_m6(vWPos, vWNrm);
        if (m6n.cham > 0.01) {
          vec3 bevelW = normalize(vec3(-m6n.dir.x * 0.65, 0.76, -m6n.dir.y * 0.65));
          vec3 bevelV = normalize((viewMatrix * vec4(bevelW, 0.0)).xyz);
          normal = normalize(mix(normal, bevelV, m6n.cham * 0.75 * m6n.aa));
        }
      `);
  };
  return mat;
}

/** Shared egg fracture uniform (driven live by Egg Pinch over-torque > 18 N). */
export const EGG_STATE = {
  uCrack: { value: 0.0 },
  uCrackPos: { value: new Vector2(0.5, 0.5) },
};

/** Natural matte speckled brown hen's egg with physically normal-perturbed calcite fracture + glistening albumen seam. */
function makeEggMaterial(tex: BenchTextures): MeshStandardMaterial {
  const mat = new MeshStandardMaterial({
    color: 0xf8ebdd,
    map: tex.eggDiff,
    normalMap: tex.eggNor,
    normalScale: new Vector2(0.36, 0.36),
    roughness: 0.78,
    metalness: 0.0,
    envMapIntensity: 1.0,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uCrack = EGG_STATE.uCrack;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vEggL;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvEggL = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */ `
        #include <common>
        uniform float uCrack;
        varying vec3 vEggL;
        float egg_h2(vec2 p){ p = fract(p * vec2(127.1, 311.7)); p += dot(p, p + 19.19); return fract(p.x * p.y); }
        float egg_n1(float x){ float i = floor(x), f = fract(x); return mix(egg_h2(vec2(i, 3.1)), egg_h2(vec2(i + 1.0, 3.1)), f); }
        vec2 egg_crackField(vec3 p){
          // Jagged calcite brittle fracture radiating from the equatorial pinch zone (y ~ 4.45 cm)
          vec2 q = vec2(atan(p.z, p.x) * 1.45, (p.y - 4.45) * 0.80);
          float r = length(q);
          float ang = atan(q.y, q.x);
          float zig = (egg_n1(r * 16.0 + ang * 2.0) - 0.5) * 0.22 + (egg_n1(r * 38.0 - ang * 3.0) - 0.5) * 0.08;
          float a2 = ang + zig;
          float dRay = 1.0;
          for (int k = 0; k < 5; k++) {
            float fk = float(k);
            float baseA = -2.6 + fk * 1.28 + egg_h2(vec2(fk, 7.3)) * 0.35;
            float da = abs(mod(a2 - baseA + 3.14159, 6.28318) - 3.14159);
            dRay = min(dRay, da * max(r, 0.18));
          }
          float ring = abs(r - 0.54 - zig * 0.65);
          float branch = min(dRay, ring + 0.008);
          float mask = smoothstep(1.38, 0.10, r);
          float core = (1.0 - smoothstep(0.006, 0.020, branch)) * mask;
          float lip  = smoothstep(0.012, 0.028, branch) * (1.0 - smoothstep(0.028, 0.068, branch)) * mask;
          return vec2(core, lip);
        }
      `)
      .replace('#include <color_fragment>', /* glsl */ `
        #include <color_fragment>
        if (uCrack > 0.01) {
          vec2 cf = egg_crackField(vEggL) * uCrack;
          // Chalky white micro-fractured calcite shoulder + deep shadowed inner membrane seam
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.76, 0.68, 0.58), cf.y * 0.52);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.032, 0.020, 0.015), cf.x * 0.90);
        }
      `)
      .replace('#include <roughnessmap_fragment>', /* glsl */ `
        #include <roughnessmap_fragment>
        if (uCrack > 0.01) {
          vec2 cfR = egg_crackField(vEggL) * uCrack;
          // Glistening hairline albumen moisture bead right along fresh shell fracture
          roughnessFactor = mix(roughnessFactor, 0.08, clamp(cfR.x * 0.9 + cfR.y * 0.45, 0.0, 1.0));
        }
      `)
      .replace('#include <normal_fragment_maps>', /* glsl */ `
        #include <normal_fragment_maps>
        if (uCrack > 0.01) {
          // Finite-difference micro-ridge normal perturbation so the fractured calcite lip catches crisp oblique speculars!
          float c0 = egg_crackField(vEggL).x;
          float cx = egg_crackField(vEggL + vec3(0.015, 0.0, 0.0)).x - c0;
          float cy = egg_crackField(vEggL + vec3(0.0, 0.015, 0.0)).x - c0;
          normal = normalize(normal + vec3(cx, cy, 0.0) * (1.8 * uCrack));
        }
      `);
  };
  return mat;
}

function makeSiliconeMaterial(): MeshPhysicalMaterial {
  return new MeshPhysicalMaterial({
    color: 0xb68158,
    roughness: 0.42,
    metalness: 0.0,
    transmission: 0.45,
    thickness: 1.0,
    ior: 1.41,
  });
}

/** Live telemetry-driven phosphor-green CRT oscilloscope screen shader (visible in soft E1 bokeh!). */
function makeScopeScreenMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uTension: { value: 0.35 },
      uPressure: { value: 0.25 },
    },
    vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv; uniform float uTime, uTension, uPressure;
      void main(){
        vec2 p = vUv * 2.0 - 1.0;
        // Trace 1: live capstan tension harmonic; Trace 2: subtle amber fingertip kPa contact trace!
        float amp1 = 0.28 + clamp(uTension, 0.0, 1.0) * 0.34;
        float yWave1 = amp1 * sin(p.x * 5.2 + uTime * 2.6) + 0.08 * sin(p.x * 13.0 - uTime * 5.2);
        float d1 = abs(p.y - yWave1);
        float tr1 = exp(-d1 * 16.0) * 2.4 + exp(-d1 * 5.5) * 0.45;
        float yWave2 = -0.32 + clamp(uPressure, 0.0, 1.0) * 0.45 * exp(-pow((p.x - sin(uTime * 1.1) * 0.45) * 2.6, 2.0));
        float d2 = abs(p.y - yWave2);
        float tr2 = exp(-d2 * 18.0) * 1.1;
        float grid = (smoothstep(0.95, 1.0, abs(sin(vUv.x * 31.4))) + smoothstep(0.95, 1.0, abs(sin(vUv.y * 25.1)))) * 0.06;
        vec3 col = vec3(0.015, 0.045, 0.028) + vec3(0.18, 0.96, 0.40) * (tr1 + grid) + vec3(0.95, 0.62, 0.18) * tr2;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
}

export function createBenchMaterials(tex: BenchTextures): BenchMaterials {
  const granite = makeGraniteMaterial(tex);

  // Real 3D countersunk stainless steel M6 threaded insert collar material (bright machined chamfer + dark inner threads!)
  // Board inserts are small dark threaded holes with a thin satin rim, not chrome studs: darker, rougher, and a
  // restrained dome response so defocused foreground inserts stop blooming into white discs.
  const m6Stainless = new MeshPhysicalMaterial({
    // 11 Dec first-person pass: from the robot's eye the 45° chamfers face the overhead softbox and read as a field of
    // chrome rivets. Satin, darker, rougher: a fine rim around a dark hole, as on A1/E1.
    color: 0x575d66,
    roughness: 0.56,
    metalness: 0.88,
    anisotropy: 0.3,
    normalMap: tex.brushedNor,
    normalScale: new Vector2(0.22, 0.22),
    envMapIntensity: 0.24,
  });

  const m6Bore = new MeshStandardMaterial({
    color: 0x050608,
    roughness: 0.95,
    metalness: 0.1,
    envMapIntensity: 0.1,
  });

  const anodized = new MeshStandardMaterial({
    color: 0x181c24,
    roughness: 0.36,
    metalness: 0.85,
    normalMap: tex.tiBeadNor,
    normalScale: new Vector2(0.22, 0.22),
    envMapIntensity: 1.0,
  });

  const stainless = new MeshPhysicalMaterial({
    color: 0xa6adb6,
    roughness: 0.28,
    metalness: 0.93,
    anisotropy: 0.62,
    normalMap: tex.brushedNor,
    normalScale: new Vector2(0.28, 0.28),
    envMapIntensity: 1.0,
  });

  const calipersDial = new MeshPhysicalMaterial({
    map: tex.caliperDialDiff,
    roughness: 0.24,
    metalness: 0.04,
    clearcoat: 0.88,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.0,
  });

  const titanium = new MeshStandardMaterial({
    color: 0xb2b6b8,
    roughness: 0.38,
    metalness: 0.90,
    normalMap: tex.tiBeadNor,
    normalScale: new Vector2(0.38, 0.38),
    envMapIntensity: 1.0,
  });

  const carbon = new MeshStandardMaterial({
    map: tex.carbonDiff,
    normalMap: tex.carbonNor,
    normalScale: new Vector2(0.72, 0.72),
    roughness: 0.36,
    metalness: 0.24,
    envMapIntensity: 1.0,
  });

  // Lathe-turned anisotropic C36000 satin brass (220g brass sphere, egg cradle, pen section!)
  const brass = new MeshPhysicalMaterial({
    color: 0xe2be74,
    roughness: 0.26,
    metalness: 0.95,
    anisotropy: 0.82,
    anisotropyRotation: 0.0,
    normalMap: tex.brushedNor,
    normalScale: new Vector2(0.32, 0.32),
    envMapIntensity: 1.0,
  });

  // Swiss-horology precision-milled bright satin brass for 16 mm watch spur gear (brighter top catch in F1!)
  const brassGear = new MeshPhysicalMaterial({
    color: 0xf0ce82,
    roughness: 0.22,
    metalness: 0.94,
    anisotropy: 0.74,
    normalMap: tex.brushedNor,
    normalScale: new Vector2(0.28, 0.28),
    envMapIntensity: 1.0,
  });

  const copper = new MeshStandardMaterial({
    color: 0xc26534,
    roughness: 0.26,
    metalness: 0.95,
    normalMap: tex.tiBeadNor,
    normalScale: new Vector2(0.25, 0.25),
    envMapIntensity: 1.0,
  });

  const ebonite = new MeshPhysicalMaterial({
    color: 0x0f1116,
    roughness: 0.20,
    metalness: 0.04,
    clearcoat: 0.45,
    clearcoatRoughness: 0.16,
    envMapIntensity: 1.0,
  });

  // Ornate engraved 14k gold fountain pen nib (`pen_nib_nor.webp`!)
  const goldNib = new MeshPhysicalMaterial({
    color: 0xedc25e,
    roughness: 0.18,
    metalness: 0.98,
    normalMap: tex.penNibNor,
    normalScale: new Vector2(0.95, 0.95),
    envMapIntensity: 1.0,
  });

  const egg = makeEggMaterial(tex);
  const silicone = makeSiliconeMaterial();

  const walnutBench = new MeshStandardMaterial({ color: 0x2d1d12, roughness: 0.60, metalness: 0.04, envMapIntensity: 1.0 });
  const workshopWall = new MeshStandardMaterial({ color: 0x13171f, roughness: 0.90, metalness: 0.02, envMapIntensity: 1.0 });
  const workshopLitWall = new MeshBasicMaterial({ color: new Color(0.088, 0.130, 0.182) });
  const workshopCabinet = new MeshStandardMaterial({ color: 0x0d1016, roughness: 0.72, metalness: 0.18, envMapIntensity: 1.0 });
  const lampShade = new MeshStandardMaterial({ color: 0x101217, roughness: 0.40, metalness: 0.65 });

  const skylightPane = new MeshBasicMaterial({ color: new Color(0.25, 0.39, 0.60) });
  const lampBulb = new MeshBasicMaterial({ color: new Color(5.2, 2.6, 0.72) }); // dimmer and more amber: board bokeh is tungsten, not cream
  const amberLed = new MeshBasicMaterial({ color: new Color(3.2, 1.5, 0.30) });
  const scopeScreen = makeScopeScreenMaterial();

  const clay = new MeshStandardMaterial({ color: 0xb9b4aa, roughness: 0.78, metalness: 0.0 });
  const wire = new MeshStandardMaterial({ color: 0xd99b52, roughness: 0.5, metalness: 0.0, wireframe: true });

  const all = [
    granite, m6Stainless, m6Bore, anodized, stainless, calipersDial, titanium, carbon, brass, brassGear, copper, ebonite, goldNib, egg, silicone,
    walnutBench, workshopWall, workshopLitWall, workshopCabinet, lampShade, skylightPane, lampBulb, amberLed, scopeScreen, clay, wire,
  ];

  return {
    granite, m6Stainless, m6Bore, anodized, stainless, calipersDial, titanium, carbon, brass, brassGear, copper, ebonite, goldNib, egg, silicone,
    walnutBench, workshopWall, workshopLitWall, workshopCabinet, lampShade, skylightPane, lampBulb, amberLed, scopeScreen, clay, wire,
    dispose() {
      all.forEach((m) => m.dispose());
      Object.values(tex).forEach((t) => t.dispose());
    },
  };
}
