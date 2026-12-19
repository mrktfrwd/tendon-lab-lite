/**
 * TENDON LAB — AAA Macro Hero Hand Material Suite
 * Dedicated physical shaders for the MK-IV Anthropomorphic Tendon Manipulator:
 *   - True Bead-Blasted Grade-5 Titanium (matte micro-sparkle + Blender BVH baked crevice AO, zero CG chrome!)
 *   - Gunmetal 7075 Anodized Aluminum, Recessed 6-Lobe Torx Stainless, Lathe-Turned Brushed Motor Cans (anisotropic!)
 *   - Lacquered Wound Copper Stator Coils (albedo + normal + crevice AO), Brushed Satin Brass Pulleys (anisotropic!)
 *   - Dry-Weave 3K Twill Carbon Fiber Monocoque, Sapphire-Lined Wrist Fairleads (real refractive transmission!)
 *   - Pearl-Ivory 8-Strand Braided Dyneema Tendons (with [V] live tension-heat tint)
 *   - TRUE TRANSLUCENT Frosted Smoked-Amber Medical Silicone Pads (`MeshPhysicalMaterial` real transmission + thickness +
 *     IOR 1.41 + blurred refraction revealing internal `TipCore` bone & recessed optical-tactile dot matrix + live GPU
 *     Hertzian flattening + Poisson radial bulge + physically recessed warm-amber internal GelSight LED illumination!)
 */
import {
  Color, MeshPhysicalMaterial, MeshStandardMaterial, NoColorSpace, RepeatWrapping,
  SRGBColorSpace, Texture, TextureLoader, Vector2, Vector3, type IUniform,
} from 'three';
import { STUDIO } from '../world/env';

export interface HandTextures {
  tiBeadNor: Texture;
  carbonDiff: Texture;
  carbonNor: Texture;
  copperDiff: Texture;
  copperCoilNor: Texture;
  braidDiff: Texture;
  braidNor: Texture;
  siliconeRidgeNor: Texture;
  brushedNor: Texture;
}

export interface SiliconeContactUniforms {
  uContactPoint: IUniform<Vector3>;
  uContactNormal: IUniform<Vector3>;
  uContactDepth: IUniform<number>;
  uContactRadius: IUniform<number>;
  uContactShear: IUniform<Vector2>;
  uTactileGlow: IUniform<number>;
}

export interface HandMaterials {
  titanium: MeshPhysicalMaterial;
  anodized: MeshStandardMaterial;
  stainless: MeshStandardMaterial;
  brushed: MeshPhysicalMaterial;
  copper: MeshStandardMaterial;
  brass: MeshPhysicalMaterial;
  carbon: MeshPhysicalMaterial;
  sapphire: MeshPhysicalMaterial;
  titaniumNail: MeshPhysicalMaterial;
  sapphireNail: MeshPhysicalMaterial;
  dyneema: MeshStandardMaterial;
  palmSilicone: MeshPhysicalMaterial;
  tipSilicone: Record<string, { mat: MeshPhysicalMaterial; contact: SiliconeContactUniforms }>;
  tipCore: Record<string, MeshStandardMaterial>;
  clay: MeshStandardMaterial;
  wire: MeshStandardMaterial;
  dispose(disposeTextures?: boolean): void;
}

export async function loadHandTextures(anisotropy = 8): Promise<HandTextures> {
  const loader = new TextureLoader();
  const load = async (file: string, srgb: boolean, rx = 1, ry = 1): Promise<Texture> => {
    const t = await loader.loadAsync(new URL(`tex/${file}`, document.baseURI).href);
    t.wrapS = t.wrapT = RepeatWrapping;
    t.repeat.set(rx, ry);
    t.anisotropy = anisotropy;
    t.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
    t.needsUpdate = true;
    return t;
  };
  const [
    tiBeadNor, carbonDiff, carbonNor, copperDiff, copperCoilNor,
    braidDiff, braidNor, siliconeRidgeNor, brushedNor,
  ] = await Promise.all([
    load('ti_bead_nor.webp', false, 8, 8),
    load('carbon_3k_diff.webp', true, 0.92, 0.92),
    load('carbon_3k_nor.webp', false, 0.92, 0.92),
    load('copper_coil_diff.webp', true, 3, 2),
    load('copper_coil_nor.webp', false, 3, 2),
    load('dyneema_braid_diff.webp', true, 1, 1),
    load('dyneema_braid_nor.webp', false, 1, 1),
    load('silicone_ridge_nor.webp', false, 1, 1),
    load('brushed_metal_nor.webp', false, 3, 3),
  ]);
  return { tiBeadNor, carbonDiff, carbonNor, copperDiff, copperCoilNor, braidDiff, braidNor, siliconeRidgeNor, brushedNor };
}

/**
 * Create a TRUE TRANSLUCENT frosted smoked-amber medical silicone material (`Shore 00-30`):
 *   - Uses Three.js WebGL2 physical `transmission` + `thickness` + `ior: 1.41` + `attenuationColor` so the
 *     recessed internal titanium distal core (`TipCore`), subtle egg/gear silhouette, and backlit bokeh
 *     genuinely refract & scatter through the frosted elastomer!
 *   - Live GPU Hertzian contact flattening + incompressible radial Poisson bulge (`nu = 0.49`)
 *   - Fine concentric biometric micro-ridges + crisp parallaxed internal carbon optical-tactile dot matrix
 *   - Physically recessed warm-amber internal LED ring illumination (F1 & [V] Tactile Vision) + X-Ray inspection mode
 */
function makeSiliconePadMaterial(ridgeNor: Texture, isPalm: boolean): { mat: MeshPhysicalMaterial; contact: SiliconeContactUniforms } {
  const contact: SiliconeContactUniforms = {
    uContactPoint: { value: new Vector3(0, -999, 0) },
    uContactNormal: { value: new Vector3(0, 1, 0) },
    uContactDepth: { value: 0 },
    uContactRadius: { value: 1.05 },
    uContactShear: { value: new Vector2(0, 0) },
    uTactileGlow: { value: 0 },
  };

  const mat = new MeshPhysicalMaterial({
    // Palm (11 Dec visual pass, hand_turnaround_v1.jpg): frosted smoked amber that lets light into the mounds, a soft
    // sheen, and real dermal ridges (normal bump below) instead of an opaque matte tint.
    color: isPalm ? 0x8a6142 : 0xc6a58c,
    roughness: isPalm ? 0.36 : 0.29,
    metalness: 0.0,
    transmission: isPalm ? 0.24 : 0.88,
    thickness: isPalm ? 1.35 : 1.55,
    ior: 1.41,
    attenuationColor: new Color(isPalm ? 0x5a2f16 : 0x74472c),
    attenuationDistance: isPalm ? 1.25 : 1.85,
    normalMap: isPalm ? null : ridgeNor,
    normalScale: new Vector2(isPalm ? 0.30 : 1.18, isPalm ? 0.30 : 1.18),
    clearcoat: isPalm ? 0.12 : 0.14,
    clearcoatRoughness: isPalm ? 0.44 : 0.38,
    sheen: isPalm ? 0.16 : 0.08,
    sheenRoughness: isPalm ? 0.48 : 0.62,
    sheenColor: new Color(isPalm ? 0xd8b494 : 0xc8a48c),
    envMapIntensity: 1.0,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRimDir = STUDIO.uRimDir;
    shader.uniforms.uKeyDir = STUDIO.uKeyDir;
    shader.uniforms.uTactile = STUDIO.uTactile;
    shader.uniforms.uXrayGel = STUDIO.uXrayGel;
    shader.uniforms.uContactPoint = contact.uContactPoint;
    shader.uniforms.uContactNormal = contact.uContactNormal;
    shader.uniforms.uContactDepth = contact.uContactDepth;
    shader.uniforms.uContactRadius = contact.uContactRadius;
    shader.uniforms.uContactShear = contact.uContactShear;
    shader.uniforms.uTactileGlow = contact.uTactileGlow;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', /* glsl */ `
        #include <common>
        uniform vec3 uContactPoint, uContactNormal;
        uniform float uContactDepth, uContactRadius;
        varying vec3 vSPos;
        varying vec3 vSNrm;
        varying vec2 vSUv;
        varying vec3 vSLoc;
        varying float vPress;
      `)
      .replace('#include <beginnormal_vertex>', /* glsl */ `
        #include <beginnormal_vertex>
        vPress = 0.0;
        vSLoc = position;
      `)
      .replace('#include <project_vertex>', /* glsl */ `
        vec4 wPos = modelMatrix * vec4(transformed, 1.0);
        vec3 wNrm = normalize(mat3(modelMatrix) * objectNormal);
        if (uContactDepth > 0.001) {
          vec3 rel = wPos.xyz - uContactPoint;
          float sd = dot(rel, uContactNormal);
          vec3 radVec = rel - uContactNormal * sd;
          float rLat = length(radVec);
          float facing = smoothstep(0.08, 0.56, dot(wNrm, -uContactNormal));
          float latEnv = exp(-(rLat * rLat) / max(uContactRadius * uContactRadius * 1.55, 0.12));
          if (sd < 0.0 && facing > 0.01) {
            float push = min(-sd, 0.11);
            float wFlat = facing * latEnv;
            wPos.xyz += uContactNormal * push * wFlat;
            wNrm = normalize(mix(wNrm, -uContactNormal, smoothstep(0.0, 0.065, push) * wFlat * 0.82));
            vPress = clamp(push / max(uContactDepth, 0.04), 0.0, 1.0) * wFlat;
          }
          // Incompressible Poisson radial lip bulge around contact rim (nu = 0.49!)
          float bulgeBand = smoothstep(0.22, 0.85, rLat / max(uContactRadius, 0.22)) * exp(-pow((rLat / max(uContactRadius, 0.22) - 1.0) * 1.50, 2.0));
          float depthBand = exp(-pow((sd - 0.14) * 2.8, 2.0));
          vec3 radDir = rLat > 1e-4 ? radVec / rLat : vec3(0.0);
          wPos.xyz += radDir * (min(uContactDepth, 0.10) * 0.34 * bulgeBand * depthBand * (0.25 + 0.75 * facing));
        }
        vSPos = wPos.xyz;
        vSNrm = wNrm;
        vSUv = uv;
        vec4 mvPosition = viewMatrix * wPos;
        gl_Position = projectionMatrix * mvPosition;
      `)
      .replace('#include <worldpos_vertex>', /* glsl */ `
        #include <worldpos_vertex>
        #ifdef USE_TRANSMISSION
          vWorldPosition = vSPos;
        #endif
      `);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */ `
        #include <common>
        uniform vec3 uRimDir, uKeyDir;
        uniform float uTactile, uTactileGlow, uContactDepth, uXrayGel;
        uniform vec2 uContactShear;
        varying vec3 vSPos;
        varying vec3 vSNrm;
        varying vec2 vSUv;
        varying vec3 vSLoc;
        varying float vPress;
        // Palm dermal ridges: ~0.8 mm pitch across the palm (1 UV = 6.2 cm), gently meandering like friction ridges.
        float palmRidgePhase(vec2 uv) {
          return 560.0 * (uv.y + 0.010 * sin(uv.x * 19.0) + 0.006 * sin((uv.x + uv.y) * 37.0) + 0.03 * uv.x * uv.x);
        }
        // Fade before a ridge gets thinner than ~2 px so distant palms stay calm instead of shimmering.
        float palmRidgeFade(vec2 uv) {
          float cyclesPerPx = fwidth(palmRidgePhase(uv)) / 6.2831853;
          return 1.0 - smoothstep(0.18, 0.42, cyclesPerPx);
        }
      `)
      .replace('#include <color_fragment>', /* glsl */ `
        #include <color_fragment>
        vec2 duv = (vSUv - vec2(0.5)) * vec2(1.05, 1.32);
        float radR = length(duv);
        // Delicate biometric concentric micro-ridges (fingertips); flowing transverse dermal ridges on the palm.
        float ridge = ${isPalm ? '(sin(palmRidgePhase(vSUv)) * 0.5 + 0.5) * palmRidgeFade(vSUv)' : '(sin(radR * 235.0) * 0.16 + 0.5)'};

        // Crisp recessed dark optical-tactile micro-marker dot matrix suspended ~1.2 mm inside the frosted gel!
        vec3 sView = normalize(cameraPosition - vSPos);
        vec2 parallax = vec2(dot(sView, vec3(0.0, 0.0, 1.0)), dot(sView, vec3(1.0, 0.0, 0.0))) * 0.018;
        vec2 dotUv = vSUv + uContactShear * 0.09 + parallax;
        vec2 dg = fract(dotUv * ${isPalm ? '22.0' : '17.0'}) - 0.5;
        float dotMask = 1.0 - smoothstep(0.11, 0.18, length(dg));
        // Visible on central palmar contact dome AND along distal side slopes (matching C1 & F1 bible!)
        float gridArea = ${isPalm ? '(1.0 - smoothstep(0.16, 0.34, length(vSUv - vec2(0.5))))' : '(1.0 - smoothstep(0.28, 0.50, radR))'};

        // True smoked translucent glass-gel bulk (cool smoked taupe-amber so inner TipCore & backlit bokeh shine through!)
        float viewGraz = pow(1.0 - max(dot(normalize(vSNrm), sView), 0.0), 1.65);
        vec3 bulkCore = ${isPalm ? 'vec3(0.215, 0.125, 0.072)' : 'vec3(0.42, 0.34, 0.29)'};
        vec3 bulkEdge = ${isPalm ? 'vec3(0.40, 0.26, 0.17)' : 'vec3(0.64, 0.54, 0.48)'};
        diffuseColor.rgb = mix(bulkCore, bulkEdge, clamp(viewGraz * 0.65 + ${isPalm ? '0.10' : '0.24'} * ridge - 0.10 * vPress, 0.0, 1.0));
        // Crisp dark recessed optical-tactile micro-dots clearly readable at macro!
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012, 0.009, 0.008), dotMask * gridArea * ${isPalm ? '0.82' : '0.90'});
      `)
      .replace('#include <normal_fragment_maps>', /* glsl */ `
        #include <normal_fragment_maps>
        ${isPalm ? `{
          // Dermal ridges as a real bump (derivative bump mapping, as three's perturbNormalArb): subtle relief that
          // catches the softbox, flattens under contact pressure and fades out at distance (~15 um).
          float hR = sin(palmRidgePhase(vSUv)) * 0.5 * palmRidgeFade(vSUv) * (1.0 - vPress);
          vec3 vp = -vViewPosition;
          vec3 dpx = dFdx(vp), dpy = dFdy(vp);
          float dhx = dFdx(hR) * 0.0032, dhy = dFdy(hR) * 0.0032;
          vec3 r1 = cross(dpy, normal), r2 = cross(normal, dpx);
          float det = dot(dpx, r1);
          vec3 grad = sign(det) * (dhx * r1 + dhy * r2);
          normal = normalize(abs(det) * normal - grad);
        }` : ''}
      `)
      .replace('#include <roughnessmap_fragment>', /* glsl */ `
        #include <roughnessmap_fragment>
        // Compressed elastomer goes slightly clearer/glossier right on the flat contact patch; X-Ray makes gel crystal-clear!
        roughnessFactor = mix(roughnessFactor, 0.22, vPress);
        roughnessFactor = mix(roughnessFactor, 0.08, uXrayGel);
      `)
      .replace('#include <dithering_fragment>', /* glsl */ `
        vec3 sV = normalize(cameraPosition - vSPos);
        vec3 sN = normalize(vSNrm);
        float ndv = max(dot(sN, sV), 0.0);
        float fres = pow(1.0 - ndv, 2.1);
        // Backlit translucent smoked-amber SSS (cool skylight rim transmits warm amber through thin gel edges!)
        float wrapBack = pow(max(dot(-sN, uRimDir), 0.0) * 0.55 + max(dot(sV, -uRimDir), 0.0) * 0.60, 1.85);
        float thinTrans = pow(1.0 - ndv, 1.4) * (0.24 + 0.76 * wrapBack);
        vec3 rimFrost = vec3(0.46, 0.38, 0.34) * fres * 0.26;
        vec3 sss = vec3(0.88, 0.44, 0.18) * (thinTrans * 0.30 + wrapBack * 0.22);

        // Physically recessed warm-amber optical-tactile internal LED glow (F1 & [V] Tactile Vision!)
        // Localized cleanly inside the inner core & contact shoulder so outer gel stays smoky-translucent like board F1!
        float glowK = max(uTactileGlow, uTactile * (0.55 + 0.85 * vPress));
        float coreFocus = pow(ndv, 1.6) * (1.0 - smoothstep(0.18, 0.52, length(vSUv - vec2(0.5, 0.46))));
        float pressHot = 0.55 + 0.85 * vPress;
        vec3 tacCol = mix(vec3(1.65, 0.48, 0.06), vec3(2.45, 0.92, 0.20), clamp(vPress + 0.22 * ndv, 0.0, 1.0));
        gl_FragColor.rgb += rimFrost * 0.72 + sss * ${isPalm ? '0.48' : '0.78'} + tacCol * glowK * (coreFocus * 0.82 + fres * 0.18) * pressHot;
        #include <dithering_fragment>
      `);
  };
  return { mat, contact };
}

/** Internal titanium/LED carrier bone core seated strictly INSIDE each translucent silicone fingertip! */
function makeTipCoreMaterial(contact: SiliconeContactUniforms): MeshStandardMaterial {
  const mat = new MeshStandardMaterial({
    color: 0x30343c,
    roughness: 0.42,
    metalness: 0.76,
    envMapIntensity: 1.0,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTactile = STUDIO.uTactile;
    shader.uniforms.uTactileGlow = contact.uTactileGlow;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTactile, uTactileGlow;')
      .replace('#include <emissivemap_fragment>', /* glsl */ `
        #include <emissivemap_fragment>
        // Warm internal GelSight LED ring glowing directly ON the inner core carrier (refracted through frosted gel!)
        float coreGlow = max(uTactileGlow, uTactile * 0.85);
        totalEmissiveRadiance += vec3(5.6, 1.85, 0.24) * coreGlow;
      `);
  };
  return mat;
}

export function createHandMaterials(tex: HandTextures): HandMaterials {
  // Bead-blasted Grade-5 Titanium: authentic satin matte micro-grain + Blender baked BVH crevice AO!
  const titanium = new MeshPhysicalMaterial({
    color: 0xb6b9bc,
    roughness: 0.47, // bead-blasted satin: broad soft highlights, not mirror streaks
    metalness: 0.90,
    normalMap: tex.tiBeadNor,
    normalScale: new Vector2(0.46, 0.46),
    sheen: 0.12,
    sheenRoughness: 0.55,
    sheenColor: new Color(0xd8dde4),
    vertexColors: true,
    envMapIntensity: 1.0,
  });

  // Matte-satin dark gunmetal 7075-T6 anodized aluminum (bearing housings, bulkheads, idlers, palm frame)
  const anodized = new MeshStandardMaterial({
    color: 0x1e222a,
    roughness: 0.38,
    metalness: 0.84,
    normalMap: tex.tiBeadNor,
    normalScale: new Vector2(0.24, 0.24),
    vertexColors: true,
    envMapIntensity: 1.0,
  });

  // Recessed CNC 6-lobe Torx stainless fasteners (darkened star sockets via vertexColors!)
  const stainless = new MeshStandardMaterial({
    color: 0xd0d6de,
    roughness: 0.24,
    metalness: 0.95,
    normalMap: tex.tiBeadNor,
    normalScale: new Vector2(0.18, 0.18),
    vertexColors: true,
    envMapIntensity: 1.0,
  });

  // Anisotropic lathe-turned brushed stainless steel (forearm brushless capstan rotor bells in B1!)
  const brushed = new MeshPhysicalMaterial({
    color: 0xcfd4da,
    roughness: 0.28,
    metalness: 0.96,
    anisotropy: 0.78,
    anisotropyRotation: Math.PI * 0.5,
    normalMap: tex.brushedNor,
    normalScale: new Vector2(0.36, 0.36),
    vertexColors: true,
    envMapIntensity: 1.0,
  });

  // Lacquered wound copper stator windings (albedo crevice depth + coil normal + baked AO!)
  const copper = new MeshStandardMaterial({
    color: 0xe69868,
    map: tex.copperDiff,
    normalMap: tex.copperCoilNor,
    normalScale: new Vector2(1.05, 1.05),
    roughness: 0.26,
    metalness: 0.94,
    vertexColors: true,
    envMapIntensity: 1.0,
  });

  // Machined satin-turned C36000 brass (knuckle pulley drums & capstan hubs, anisotropic!)
  const brass = new MeshPhysicalMaterial({
    color: 0xdab25c,
    roughness: 0.24,
    metalness: 0.96,
    anisotropy: 0.62,
    normalMap: tex.brushedNor,
    normalScale: new Vector2(0.24, 0.24),
    vertexColors: true,
    envMapIntensity: 1.0,
  });

  // Dry-weave 3K matte twill carbon fiber monocoque (zero glossy clearcoat -> crisp woven 2x2 twill!)
  const carbon = new MeshPhysicalMaterial({
    map: tex.carbonDiff,
    normalMap: tex.carbonNor,
    normalScale: new Vector2(1.35, 1.35),
    roughness: 0.46,
    metalness: 0.18,
    clearcoat: 0.0,
    vertexColors: true,
    envMapIntensity: 1.0,
  });

  // Translucent synthetic sapphire/ceramic wrist cable fairlead rings
  const sapphire = new MeshPhysicalMaterial({
    color: 0xaac4eb,
    roughness: 0.12,
    metalness: 0.04,
    transmission: 0.68,
    ior: 1.76,
    thickness: 0.45,
    envMapIntensity: 1.0,
  });

  // MK-IV-N Matched Bead-Blasted Grade-5 Titanium Dorsal Anatomical Nail Lip (`Ti-6Al-4V`, seamless with TipHood!)
  // Subtle micro-chamfered machined sheen right on the leading 0.14 mm edge (vUv.y > 0.85) so it catches studio key cleanly!
  const titaniumNail = new MeshPhysicalMaterial({
    color: 0xb6b9bc,
    roughness: 0.37,
    metalness: 0.92,
    normalMap: tex.tiBeadNor,
    normalScale: new Vector2(0.42, 0.42),
    sheen: 0.14,
    sheenRoughness: 0.48,
    sheenColor: new Color(0xdce2ea),
    clearcoat: 0.12,
    clearcoatRoughness: 0.32,
    envMapIntensity: 1.0,
  });
  titaniumNail.onBeforeCompile = (shader) => {
    shader.uniforms.uRimDir = STUDIO.uRimDir;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vTiUv;\nvarying vec3 vTiWP;\nvarying vec3 vTiWN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTiUv = uv; vec4 tiwp = modelMatrix * vec4(transformed, 1.0); vTiWP = tiwp.xyz; vTiWN = normalize(mat3(modelMatrix) * objectNormal);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRimDir;\nvarying vec2 vTiUv;\nvarying vec3 vTiWP;\nvarying vec3 vTiWN;')
      .replace('#include <roughnessmap_fragment>', /* glsl */ `
        #include <roughnessmap_fragment>
        // Burnished CNC micro-bevel along the 0.14 mm leading fingernail edge (smooth transition from bead-blasted body!)
        float lipBevel = smoothstep(0.80, 0.99, vTiUv.y);
        roughnessFactor = mix(roughnessFactor, 0.18, lipBevel * 0.78);
      `)
      .replace('#include <dithering_fragment>', /* glsl */ `
        vec3 tiV = normalize(cameraPosition - vTiWP);
        vec3 tiN = normalize(vTiWN);
        float lipEdge = smoothstep(0.84, 1.0, vTiUv.y);
        float rimCatch = pow(1.0 - abs(dot(tiN, tiV)), 2.2) * (0.14 + 0.32 * lipEdge);
        gl_FragColor.rgb += vec3(0.84, 0.87, 0.92) * rimCatch * 0.24;
        #include <dithering_fragment>
      `);
  };

  // MK-IV-N Translucent Optical-Sapphire Dorsal Micro-Nail Wedge Lip (crystal clear beveled 0.14 mm edge, ior 1.77!)
  const sapphireNail = new MeshPhysicalMaterial({
    color: 0xd8ecff,
    roughness: 0.07,
    metalness: 0.04,
    transmission: 0.86,
    ior: 1.77,
    thickness: 0.28,
    attenuationColor: new Color(0x88b8ee),
    attenuationDistance: 1.4,
    clearcoat: 0.96,
    clearcoatRoughness: 0.04,
    sheen: 0.18,
    sheenColor: new Color(0xdceeff),
    envMapIntensity: 1.0,
  });
  sapphireNail.onBeforeCompile = (shader) => {
    shader.uniforms.uRimDir = STUDIO.uRimDir;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vNWP;\nvarying vec3 vNWN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvec4 nwp = modelMatrix * vec4(transformed, 1.0); vNWP = nwp.xyz; vNWN = normalize(mat3(modelMatrix) * objectNormal);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRimDir;\nvarying vec3 vNWP;\nvarying vec3 vNWN;')
      .replace('#include <dithering_fragment>', /* glsl */ `
        vec3 nV = normalize(cameraPosition - vNWP);
        vec3 nN = normalize(vNWN);
        float edgeGlint = pow(1.0 - abs(dot(nN, nV)), 2.2);
        float rimCatch = pow(max(dot(nN, uRimDir), 0.0), 2.4);
        gl_FragColor.rgb += vec3(0.72, 0.88, 1.0) * (edgeGlint * 0.42 + rimCatch * 0.22);
        #include <dithering_fragment>
      `);
  };

  // Pearl-ivory 8-strand braided UHMWPE (Dyneema) micro-tendon cables
  const dyneema = new MeshStandardMaterial({
    map: tex.braidDiff,
    normalMap: tex.braidNor,
    normalScale: new Vector2(1.12, 1.12),
    roughness: 0.58,
    metalness: 0.03,
    envMapIntensity: 1.0,
  });
  dyneema.onBeforeCompile = (shader) => {
    shader.uniforms.uTactile = STUDIO.uTactile;
    shader.uniforms.uRimDir = STUDIO.uRimDir;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aTension;\nvarying float vTens;\nvarying vec3 vTWPos;\nvarying vec3 vTWNrm;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTens = aTension; vec4 twp = modelMatrix * vec4(transformed, 1.0); vTWPos = twp.xyz; vTWNrm = normalize(mat3(modelMatrix) * objectNormal);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTactile;\nuniform vec3 uRimDir;\nvarying float vTens;\nvarying vec3 vTWPos;\nvarying vec3 vTWNrm;')
      .replace('#include <dithering_fragment>', /* glsl */ `
        vec3 tV = normalize(cameraPosition - vTWPos);
        vec3 tN = normalize(vTWNrm);
        float fiberRim = pow(1.0 - abs(dot(tN, tV)), 2.3);
        gl_FragColor.rgb += vec3(0.76, 0.84, 0.96) * fiberRim * 0.16;
        if (uTactile > 0.001) {
          vec3 heat = mix(vec3(0.22, 0.42, 0.72), vec3(1.45, 0.58, 0.12), clamp(vTens, 0.0, 1.0));
          gl_FragColor.rgb = mix(gl_FragColor.rgb, heat * (0.65 + 0.55 * fiberRim), uTactile * 0.88);
        }
        #include <dithering_fragment>
      `);
  };

  const palmSilicone = makeSiliconePadMaterial(tex.siliconeRidgeNor, true).mat;
  const tipSilicone: Record<string, { mat: MeshPhysicalMaterial; contact: SiliconeContactUniforms }> = {};
  const tipCore: Record<string, MeshStandardMaterial> = {};
  for (const f of ['Thumb', 'Index', 'Middle', 'Ring', 'Little']) {
    tipSilicone[f] = makeSiliconePadMaterial(tex.siliconeRidgeNor, false);
    tipCore[f] = makeTipCoreMaterial(tipSilicone[f].contact);
  }

  const clay = new MeshStandardMaterial({ color: 0xb9b4aa, roughness: 0.78, metalness: 0.0 });
  const wire = new MeshStandardMaterial({ color: 0xd99b52, roughness: 0.5, metalness: 0.0, wireframe: true });

  const all = [
    titanium, anodized, stainless, brushed, copper, brass, carbon, sapphire, titaniumNail, sapphireNail, dyneema, palmSilicone, clay, wire,
    ...Object.values(tipSilicone).map((t) => t.mat),
    ...Object.values(tipCore),
  ];

  return {
    titanium, anodized, stainless, brushed, copper, brass, carbon, sapphire, titaniumNail, sapphireNail, dyneema, palmSilicone, tipSilicone, tipCore, clay, wire,
    dispose(disposeTextures = true) {
      all.forEach((m) => m.dispose());
      if (disposeTextures) Object.values(tex).forEach((t) => t.dispose());
    },
  };
}
