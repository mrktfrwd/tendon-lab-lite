/**
 * TENDON LAB — the peelable hard-boiled egg (`egg_peel_sim.ts`)
 *
 * Draws a five-layer egg coming apart, in 3 draw calls:
 *   1. `BatchedMesh`: 120 solid, watertight 0.34 mm shell shards (speckled cuticle outside, chalky fracture walls,
 *      matte inner face).
 *   2. The egg white: an opaque wet shader with a pre-integrated subsurface term, a moist rim along the peel front and
 *      fingertip dimples. Opaque on purpose, so the translucent silicone pads refract it and ambient occlusion sees it.
 *   3. The 70 um membrane: thin translucent ribbons spanning the gap between the bared egg and the lifting shell.
 *
 * WHAT IS COMPUTED AND WHAT IS AUTHORED
 *   `updateTake()` moves whole pieces of shell rigidly with the hand that grips them (schedule: peel_take.ts). It is
 *   authored motion: a pure function of time, so scrubbing is exact. Shell that is let go falls under gravity. The
 *   Kendall peel force in the telemetry is evaluated for the pose on screen; it is a readout and does not drive the
 *   shell. The force-driven law itself is in peel_mechanics.ts. See docs/EGG_PEELING.md.
 */
import { countBytes } from '../ui/boot';
import {
  BatchedMesh, BufferAttribute, BufferGeometry, Color, DoubleSide, Euler, Group, Matrix4,
  Mesh, MeshPhysicalMaterial, MeshStandardMaterial, NoColorSpace, Quaternion, RepeatWrapping,
  Texture, TextureLoader, Vector2, Vector3, Vector4,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { STUDIO } from '../world/env';
import type { PeelTakeFrame, PieceId, PieceState } from './peel_take';
import { sanitizeWorld } from '../world/sanitize';

export interface ShardMeta {
  id: number;
  name: string;
  restCenter: [number, number, number];
  restNormal: [number, number, number];
  restQuat: [number, number, number, number];
  memCenter: [number, number, number];
  memRing: [number, number, number][];
  areaCm2: number;
  poleZone: 'air_cell' | 'lower' | 'equator' | 'upper' | 'apex';
  neighbors: number[];
  edgeLengthsCm: Record<string, number>;
}

export interface PeelableEggMeta {
  scale: string;
  heightCm: number;
  maxRadiusCm: number;
  yComFromBaseCm: number;
  shellThicknessCm: number;
  membraneInsetCm: number;
  albumenInsetCm: number;
  shardCount: number;
  polys: number;
  shards: ShardMeta[];
}

export type PeelPhaseId = 'stabilize_crack' | 'nail_wedge' | 'ribbon_peel' | 'wet_cap_reveal';

export interface PeelAudioSignals {
  crackImpulse: number;       // 0..1 calcite brittle fracture burst
  membraneZipRate: number;    // 0..1 continuous viscoelastic peeling speed
  wetPop: number;             // 0..1 meniscus delamination release pop
  shardClatter: number;       // 0..1 detached calcite shard hitting M6 granite
}

export interface PeelTelemetry {
  phase: PeelPhaseId;
  peeledFraction: number;     // 0..1 fraction of shell area removed
  crackedEdges: number;       // total fractured Voronoi neighbor seams
  fallenShards: number;       // shards settled on M6 granite breadboard
  eggPH: number;              // 7.6 (fresh sticky) .. 9.2 (aged clean ribbon)
  adhesionJm2: number;        // effective G_c(v, pH) in J/m^2
  peelForceN: number;         // Kendall F_peel in Newtons
  peelAngleDeg: number;       // active Kendall peel angle theta
  albumenIntegrityPct: number;// 100% clean .. degrades if pH < 8.1 causes divot tearing
  wetContactActive: boolean;  // true when Left holder pads touch bare slippery albumen (mu = 0.22!)
  peelFrontWorld: Vector3[];  // 3D polyline along active delamination seam for [G] gizmo
  peelPinchPointW: Vector3;   // exact 3D world point where Right Thumb+Index pinch active ribbon/cap
  peelPinchNormalW: Vector3;  // outward normal of the pinched shell flap
}

/** A plate of shell inside one piece of the peel take: shards that stay together after the piece breaks up. */
interface Fragment {
  piece: PieceId;
  /** Under a pad: moves exactly with the hand until it is let go. */
  held: boolean;
  /** Seconds after the grip at which it tears off the membrane on its own; -1 = stays until the piece is dropped. */
  drop: number;
  hull: Vector3[];
  centre: Vector3;
  nrm: Vector3;
  hinge: Vector3;
  yaw: number;
  slide: number;
}

interface ShardRuntime {
  id: number;
  instId: number;
  meta: ShardMeta;
  restPos: Vector3;
  restNrm: Vector3;
  restQuat: Quaternion;
  /** Orientation this shard would lie in on the granite. */
  graniteQuat: Quaternion;
  /** Live world pose */
  curPos: Vector3;
  curQuat: Quaternion;
  cracked: number;            // 0 intact .. 1 fractured
  detached: number;           // 0 bonded .. 1 peeled off albumen
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const sm = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / Math.max(1e-5, b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** 3-Zone Calcite Shell Material: Outer speckled cuticle (uv1.x=1), 0.34 mm chalky fracture wall (0.5), matte white inner bowl (0.0). */
function makeCalciteShardMaterial(eggDiff: Texture, eggNor: Texture): { mat: MeshStandardMaterial; uCrackDark: { value: number } } {
  const uCrackDark = { value: 0.0 };
  const mat = new MeshStandardMaterial({
    color: 0xf8ebdd,
    map: eggDiff,
    normalMap: eggNor,
    normalScale: new Vector2(0.40, 0.40),
    roughness: 0.78,
    metalness: 0.0,
    envMapIntensity: 1.0,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uCrackDark = uCrackDark;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 uv1;\nvarying vec2 vShellZone;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvShellZone = uv1;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uCrackDark;\nvarying vec2 vShellZone;')
      .replace('#include <map_fragment>', /* glsl */ `
        #include <map_fragment>
        // Zone encoding from peelable_egg.py:
        //   vShellZone.x > 0.75 : outer matte speckled brown cuticle (keep egg_diff map!)
        //   0.25..0.75          : 0.34 mm fractured chalky-white crystalline calcite cross-section wall!
        //   < 0.25              : matte chalk-white porous inner mammillary shell bowl!
        float isOuter = smoothstep(0.68, 0.82, vShellZone.x);
        float isWall  = smoothstep(0.22, 0.36, vShellZone.x) * (1.0 - smoothstep(0.64, 0.78, vShellZone.x));
        vec3 innerChalk = vec3(0.87, 0.83, 0.75);
        vec3 wallCrystal = vec3(0.95, 0.92, 0.86);
        // Subtle fine chalky rim highlight right where outer cuticle meets a fractured edge
        float outerRimChalk = isOuter * smoothstep(0.88, 1.0, vShellZone.y) * uCrackDark * 0.28;
        vec3 baseInner = mix(innerChalk, wallCrystal, isWall);
        diffuseColor.rgb = mix(baseInner, mix(diffuseColor.rgb, wallCrystal, outerRimChalk), isOuter);
        // Subtle micro-shadow seam along broken Voronoi edges when cracked
        float seam = isOuter * smoothstep(0.94, 1.0, vShellZone.y) * uCrackDark;
        diffuseColor.rgb *= (1.0 - seam * 0.24);
      `)
      .replace('#include <roughnessmap_fragment>', /* glsl */ `
        #include <roughnessmap_fragment>
        float isOutR = smoothstep(0.68, 0.82, vShellZone.x);
        roughnessFactor = mix(0.88, 0.78, isOutR);
      `);
  };
  return { mat, uCrackDark };
}

/**
 * OPAQUE Wet-BSSRDF Coagulated Hard-Boiled Albumen Material (`AlbumenCore`):
 * Deliberately uses ZERO Three.js `transmission` so the translucent frosted smoked-amber silicone
 * fingertips genuinely refract the glowing silky white egg through `transmissionRenderTarget`!
 */
function makeAlbumenMaterial() {
  const MAX_ALB_C = 6;
  const contacts = Array.from({ length: MAX_ALB_C }, () => new Vector4(0, -999, 0, 0));
  const normals = Array.from({ length: MAX_ALB_C }, () => new Vector3(0, 1, 0));
  const uniforms = {
    uAlbContacts: { value: contacts },
    uAlbNormals: { value: normals },
    uPeelFrontCenter: { value: new Vector3(5.0, 5.2, 1.8) },
    uWetGloss: { value: 1.0 },
    uFreshTear: { value: 0.0 },
  };

  const mat = new MeshPhysicalMaterial({
    color: 0xf7f3e9,
    roughness: 0.14,
    metalness: 0.0,
    clearcoat: 0.96,
    clearcoatRoughness: 0.055,
    ior: 1.36,
    sheen: 0.16,
    sheenRoughness: 0.42,
    sheenColor: new Color(0xfff9ee),
    envMapIntensity: 1.0,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uKeyDir = STUDIO.uKeyDir;
    shader.uniforms.uRimDir = STUDIO.uRimDir;
    shader.uniforms.uAlbContacts = uniforms.uAlbContacts;
    shader.uniforms.uAlbNormals = uniforms.uAlbNormals;
    shader.uniforms.uPeelFrontCenter = uniforms.uPeelFrontCenter;
    shader.uniforms.uWetGloss = uniforms.uWetGloss;
    shader.uniforms.uFreshTear = uniforms.uFreshTear;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', /* glsl */ `
        #include <common>
        attribute vec2 uv1;
        uniform vec4 uAlbContacts[6];
        uniform vec3 uAlbNormals[6];
        uniform float uFreshTear;
        varying vec3 vAlbWPos;
        varying vec3 vAlbWNrm;
        varying vec2 vAlbThick;
        varying float vAlbTear;
        varying float vAlbIndent;
        float alb_h(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        float alb_n(vec3 x){
          vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(alb_h(i), alb_h(i+vec3(1,0,0)), f.x), mix(alb_h(i+vec3(0,1,0)), alb_h(i+vec3(1,1,0)), f.x), f.y),
                     mix(mix(alb_h(i+vec3(0,0,1)), alb_h(i+vec3(1,0,1)), f.x), mix(alb_h(i+vec3(0,1,1)), alb_h(i+vec3(1,1,1)), f.x), f.y), f.z);
        }
      `)
      .replace('#include <project_vertex>', /* glsl */ `
        vec4 awp = modelMatrix * vec4(transformed, 1.0);
        vec3 awn = normalize(mat3(modelMatrix) * objectNormal);
        float indAcc = 0.0;
        // Real-time soft-body viscoelastic albumen dimpling (E ~ 35 kPa, Poisson nu ~ 0.49!)
        for (int i = 0; i < 6; i++) {
          float dep = uAlbContacts[i].w;
          if (dep > 0.002) {
            vec3 d = awp.xyz - uAlbContacts[i].xyz;
            float r2 = dot(d, d);
            float g = exp(-r2 / 0.52);
            float push = min(dep * 0.85, 0.095) * g;
            awp.xyz -= uAlbNormals[i] * push;
            // Subtle incompressible shoulder swell around contact perimeter
            float ring = exp(-pow((sqrt(r2) - 0.82) * 2.4, 2.0)) * min(dep * 0.24, 0.028);
            awp.xyz += awn * ring;
            indAcc = max(indAcc, g * clamp(dep / 0.08, 0.0, 1.0));
          }
        }
        // Fresh-egg (pH < 8.1) cohesive tear micro-pockmarks on albumen surface
        float tearMask = 0.0;
        if (uFreshTear > 0.01) {
          float n1 = alb_n(position * 4.2 + 2.1);
          float n2 = alb_n(position * 11.5);
          tearMask = smoothstep(0.64, 0.82, n1 * 0.72 + n2 * 0.28) * uFreshTear;
          awp.xyz -= awn * (tearMask * 0.075);
        }
        vAlbWPos = awp.xyz;
        vAlbWNrm = awn;
        vAlbThick = uv1;
        vAlbTear = tearMask;
        vAlbIndent = indAcc;
        vec4 mvPosition = viewMatrix * awp;
        gl_Position = projectionMatrix * mvPosition;
      `);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */ `
        #include <common>
        uniform vec3 uKeyDir, uRimDir, uPeelFrontCenter;
        uniform float uWetGloss, uFreshTear;
        varying vec3 vAlbWPos;
        varying vec3 vAlbWNrm;
        varying vec2 vAlbThick;
        varying float vAlbTear;
        varying float vAlbIndent;
      `)
      .replace('#include <color_fragment>', /* glsl */ `
        #include <color_fragment>
        // Warm milky porcelain-ivory coagulated albumen with subtle internal golden-yolk depth tint!
        float thinToYolk = 1.0 - clamp(vAlbThick.x, 0.0, 1.0);
        vec3 milkWhite = vec3(0.955, 0.935, 0.885);
        vec3 yolkWarm  = vec3(0.975, 0.905, 0.765);
        diffuseColor.rgb = mix(milkWhite, yolkWarm, thinToYolk * 0.34);
        // Slightly rougher chalky-matte divot inside torn fresh-egg craters
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.88, 0.86, 0.81), vAlbTear * 0.32);
      `)
      .replace('#include <roughnessmap_fragment>', /* glsl */ `
        #include <roughnessmap_fragment>
        float dFront = length(vAlbWPos - uPeelFrontCenter);
        // Crisp glistening moisture meniscus band right along the live delamination front!
        float meniscus = exp(-dFront * dFront * 0.45) * uWetGloss;
        roughnessFactor = mix(0.16, 0.045, meniscus);
        roughnessFactor = mix(roughnessFactor, 0.48, vAlbTear * 0.75);
      `)
      .replace('#include <dithering_fragment>', /* glsl */ `
        // Physically inspired milky jade-like BSSRDF wrap scattering + warm translucent rim!
        vec3 aN = normalize(vAlbWNrm);
        vec3 aV = normalize(cameraPosition - vAlbWPos);
        float ndv = max(dot(aN, aV), 0.0);
        float wrapKey = max(0.0, (dot(aN, uKeyDir) + 0.58) / 1.58);
        float backRim = pow(max(dot(-aN, uRimDir), 0.0) * 0.55 + max(dot(aV, -uRimDir), 0.0) * 0.55, 1.75);
        float fres = pow(1.0 - ndv, 2.2);
        float thinK = 1.0 - clamp(vAlbThick.x, 0.0, 1.0);
        vec3 sssWarm = vec3(0.98, 0.87, 0.66) * (wrapKey * 0.095 + backRim * (0.14 + 0.14 * thinK));
        vec3 wetRim  = vec3(0.76, 0.86, 0.98) * fres * 0.11 * uWetGloss;
        gl_FragColor.rgb += sssWarm + wetRim;
        #include <dithering_fragment>
      `);
  };

  return { mat, uniforms };
}

/** Translucent 70 um Pearlescent Fibrous Inner Eggshell Membrane Material (DoubleSide, backlit collagen scatter!). */
function makeMembraneMaterial(memNor: Texture): MeshPhysicalMaterial {
  const mat = new MeshPhysicalMaterial({
    color: 0xf7f2e6,
    roughness: 0.34,
    metalness: 0.0,
    normalMap: memNor,
    normalScale: new Vector2(1.15, 1.15),
    transparent: true,
    opacity: 0.86,
    side: DoubleSide,
    depthWrite: false,
    clearcoat: 0.36,
    clearcoatRoughness: 0.22,
    sheen: 0.42,
    sheenRoughness: 0.44,
    sheenColor: new Color(0xfffaf0),
    envMapIntensity: 1.0,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRimDir = STUDIO.uRimDir;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vMemWPos;\nvarying vec3 vMemWNrm;\nvarying vec2 vMemUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvec4 mwp = modelMatrix * vec4(transformed, 1.0); vMemWPos = mwp.xyz; vMemWNrm = normalize(mat3(modelMatrix) * objectNormal); vMemUv = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRimDir;\nvarying vec3 vMemWPos;\nvarying vec3 vMemWNrm;\nvarying vec2 vMemUv;')
      .replace('#include <dithering_fragment>', /* glsl */ `
        vec3 mV = normalize(cameraPosition - vMemWPos);
        vec3 mN = normalize(vMemWNrm);
        float trans = pow(1.0 - abs(dot(mN, mV)), 1.45) * 0.45 + pow(max(dot(mV, -uRimDir), 0.0), 1.8) * 0.55;
        // Soft fibrous translucent parchment glow under 7200 K rim light + feathered thin edge!
        float edgeFade = smoothstep(0.0, 0.12, vMemUv.x) * smoothstep(1.0, 0.88, vMemUv.x);
        gl_FragColor.rgb += vec3(0.98, 0.91, 0.78) * trans * 0.55;
        gl_FragColor.a *= (0.45 + 0.55 * edgeFade);
        #include <dithering_fragment>
      `);
  };
  return mat;
}

export class PeelableEggSystem {
  readonly group = new Group();
  readonly eggLocalGroup = new Group();
  readonly meta: PeelableEggMeta;
  readonly shardBatch: BatchedMesh;
  readonly albumenMesh: Mesh;
  readonly yolkMesh: Mesh;
  readonly membraneMesh: Mesh;

  readonly telemetry: PeelTelemetry = {
    phase: 'stabilize_crack',
    peeledFraction: 0,
    crackedEdges: 0,
    fallenShards: 0,
    eggPH: 9.1,
    adhesionJm2: 3.4,
    peelForceN: 0,
    peelAngleDeg: 118,
    albumenIntegrityPct: 100,
    wetContactActive: false,
    peelFrontWorld: [],
    peelPinchPointW: new Vector3(5.0, 5.6, 1.8),
    peelPinchNormalW: new Vector3(1, 0.4, 0.2).normalize(),
  };

  private shards: ShardRuntime[] = [];
  private shardMat: MeshStandardMaterial;
  private shardCrackUniform: { value: number };
  private albumenMat: MeshPhysicalMaterial;
  private albumenUniforms: ReturnType<typeof makeAlbumenMaterial>['uniforms'];
  private membraneMat: MeshPhysicalMaterial;
  private yolkMat: MeshStandardMaterial;
  private clayMat: MeshStandardMaterial;
  private wireMat: MeshStandardMaterial;
  private memNorTex: Texture;

  // Dynamic single-draw-call membrane ribbon geometry (4 curled translucent ribbons: active peel + 3 dangling/fallen scraps!)
  private memGeom: BufferGeometry;
  private memPos: Float32Array;
  private memNrm: Float32Array;
  private memUv: Float32Array;
  private readonly RIBBON_COUNT = 5;
  private readonly RIBBON_SEGS_U = 14;
  private readonly RIBBON_SEGS_V = 4;

  // Audio state tracking for crisp discrete triggers
  private prevCrackedCount = 0;
  private prevFallenCount = 0;
  private prevPeeledFrac = 0;

  // Scratch math
  private _m4 = new Matrix4();
  private _v0 = new Vector3();
  private _v1 = new Vector3();
  private _q0 = new Quaternion();
  private _q1 = new Quaternion();
  private _eul = new Euler();
  private _scale1 = new Vector3(1, 1, 1);

  constructor(
    meta: PeelableEggMeta,
    shardGeoms: BufferGeometry[],
    albumenGeom: BufferGeometry,
    yolkGeom: BufferGeometry,
    eggDiff: Texture,
    eggNor: Texture,
    memNor: Texture,
  ) {
    this.meta = meta;
    this.memNorTex = memNor;
    this.group.name = 'PeelableEggWorld';
    this.eggLocalGroup.name = 'PeelableEggCore';
    this.group.add(this.eggLocalGroup);

    const smOut = makeCalciteShardMaterial(eggDiff, eggNor);
    this.shardMat = smOut.mat;
    this.shardCrackUniform = smOut.uCrackDark;

    const albOut = makeAlbumenMaterial();
    this.albumenMat = albOut.mat;
    this.albumenUniforms = albOut.uniforms;

    this.membraneMat = makeMembraneMaterial(memNor);
    this.yolkMat = new MeshStandardMaterial({ color: 0xe69f24, roughness: 0.65, metalness: 0.0 });
    this.clayMat = new MeshStandardMaterial({ color: 0xb9b4aa, roughness: 0.78, metalness: 0.0 });
    this.wireMat = new MeshStandardMaterial({ color: 0xd99b52, roughness: 0.5, metalness: 0.0, wireframe: true });

    // 1. Pack all 120 solid watertight calcite shards into ONE THREE.BatchedMesh (1 draw call!)
    let totalVerts = 0;
    let totalIndices = 0;
    for (const g of shardGeoms) {
      totalVerts += g.attributes.position.count;
      totalIndices += g.index ? g.index.count : g.attributes.position.count;
    }
    this.shardBatch = new BatchedMesh(shardGeoms.length, totalVerts + 64, totalIndices + 64, this.shardMat);
    this.shardBatch.name = 'CalciteShards120';
    this.shardBatch.castShadow = true;
    this.shardBatch.receiveShadow = true;
    this.shardBatch.frustumCulled = false;
    this.group.add(this.shardBatch);

    // 2. Opaque Wet-BSSRDF Coagulated Albumen Core & Hidden Yolk Core
    this.albumenMesh = new Mesh(albumenGeom, this.albumenMat);
    this.albumenMesh.name = 'HardBoiledAlbumen';
    this.albumenMesh.castShadow = true;
    this.albumenMesh.receiveShadow = true;
    this.yolkMesh = new Mesh(yolkGeom, this.yolkMat);
    this.yolkMesh.name = 'HardBoiledYolk';
    this.yolkMesh.visible = false; // Interior golden yolk (can be toggled in X-Ray)
    this.eggLocalGroup.add(this.albumenMesh, this.yolkMesh);

    // 3. Dynamic single-draw-call 70 um Translucent Fibrous Membrane Ribbon BufferGeometry
    const vertsPerRibbon = (this.RIBBON_SEGS_U + 1) * (this.RIBBON_SEGS_V + 1);
    const totalMemVerts = this.RIBBON_COUNT * vertsPerRibbon;
    this.memPos = new Float32Array(totalMemVerts * 3);
    this.memNrm = new Float32Array(totalMemVerts * 3);
    this.memUv = new Float32Array(totalMemVerts * 2);
    const memIdx: number[] = [];
    for (let r = 0; r < this.RIBBON_COUNT; r++) {
      const base = r * vertsPerRibbon;
      for (let u = 0; u < this.RIBBON_SEGS_U; u++) {
        for (let v = 0; v < this.RIBBON_SEGS_V; v++) {
          const a = base + u * (this.RIBBON_SEGS_V + 1) + v;
          const b = a + (this.RIBBON_SEGS_V + 1);
          memIdx.push(a, b, a + 1, a + 1, b, b + 1);
        }
      }
    }
    this.memGeom = new BufferGeometry();
    this.memGeom.setAttribute('position', new BufferAttribute(this.memPos, 3));
    this.memGeom.setAttribute('normal', new BufferAttribute(this.memNrm, 3));
    this.memGeom.setAttribute('uv', new BufferAttribute(this.memUv, 2));
    this.memGeom.setIndex(memIdx);
    this.membraneMesh = new Mesh(this.memGeom, this.membraneMat);
    this.membraneMesh.name = 'InnerEggshellMembrane70um';
    this.membraneMesh.frustumCulled = false;
    this.membraneMesh.renderOrder = 3;
    this.group.add(this.membraneMesh);

    // 4. Register all 120 shards into BatchedMesh & give each a resting orientation
    const rng = seededRand(20261209);
    const cradleCx = 5.0;
    const cradleCz = 0.6;
    const scatterSlots: { x: number; z: number; yaw: number; flip: boolean }[] = [];
    // Pre-generate 85 natural non-overlapping curved shard scatter landing zones on granite around the brass cradle (P4.jpg!)
    for (let k = 0; k < 95; k++) {
      const ring = k < 22 ? 0 : k < 56 ? 1 : 2;
      const baseR = ring === 0 ? 3.25 : ring === 1 ? 5.15 : 7.30;
      const rad = baseR + rng() * 1.65;
      // Bias slightly forward (+Z) and right (+X) toward camera macro zone matching P4.jpg!
      const ang = (k * 2.39996 + rng() * 0.35) % (Math.PI * 2);
      const sx = cradleCx + Math.cos(ang) * rad * 1.28 + (ring === 0 ? 0.45 : 0.6);
      const sz = cradleCz + Math.sin(ang) * rad * 0.86 + 0.55;
      scatterSlots.push({ x: sx, z: sz, yaw: rng() * Math.PI * 2, flip: rng() > 0.36 });
    }

    let slotCursor = 0;
    for (let i = 0; i < meta.shards.length; i++) {
      const smeta = meta.shards[i];
      const g = shardGeoms[i];
      const geoId = this.shardBatch.addGeometry(g);
      const instId = this.shardBatch.addInstance(geoId);
      const restPos = new Vector3(...smeta.restCenter);
      const restNrm = new Vector3(...smeta.restNormal).normalize();
      const restQuat = new Quaternion(...smeta.restQuat).normalize();

      const sl = scatterSlots[slotCursor++ % scatterSlots.length];
      const graniteQuat = new Quaternion().setFromEuler(
        new Euler(sl.flip ? Math.PI + (rng() - 0.5) * 0.22 : (rng() - 0.5) * 0.22, sl.yaw, (rng() - 0.5) * 0.22),
      );

      const rt: ShardRuntime = {
        id: smeta.id,
        instId,
        meta: smeta,
        restPos,
        restNrm,
        restQuat,
        graniteQuat,
        curPos: restPos.clone(),
        curQuat: restQuat.clone(),
        cracked: 0,
        detached: 0,
      };
      this.shards.push(rt);
    }

    sanitizeWorld(this.group);
  }

  setVisible(v: boolean) {
    this.group.visible = v;
  }

  setShade(mode: 'pbr' | 'clay' | 'ao' | 'wire') {
    if (mode === 'pbr' || mode === 'ao') {
      this.shardBatch.material = this.shardMat;
      this.albumenMesh.material = this.albumenMat;
      this.membraneMesh.material = this.membraneMat;
    } else if (mode === 'clay') {
      this.shardBatch.material = this.clayMat;
      this.albumenMesh.material = this.clayMat;
      this.membraneMesh.material = this.clayMat;
    } else {
      this.shardBatch.material = this.wireMat;
      this.albumenMesh.material = this.wireMat;
      this.membraneMesh.material = this.wireMat;
    }
  }

  resetAudioHistory() {
    this.prevCrackedCount = 0;
    this.prevFallenCount = 0;
    this.prevPeeledFrac = 0;
  }

  /** World centre of every shard this frame (audits). */
  shardPositions(): number[][] { return this.shards.map((s) => s.curPos.toArray()); }

  /** Write a curled translucent 70 um fibrous membrane ribbon into ribbon slot `slotIdx` (0..RIBBON_COUNT-1). */
  private writeMembraneRibbon(
    slotIdx: number,
    spine: Vector3[],
    widths: number[],
    sideDirs: Vector3[],
    curlAmp: number,
    visible: boolean,
  ) {
    const nu = this.RIBBON_SEGS_U;
    const nv = this.RIBBON_SEGS_V;
    const vertsPerRibbon = (nu + 1) * (nv + 1);
    const base = slotIdx * vertsPerRibbon;

    if (!visible || spine.length < 2) {
      for (let i = 0; i < vertsPerRibbon; i++) {
        const vi = (base + i) * 3;
        this.memPos[vi] = this.memPos[vi + 1] = this.memPos[vi + 2] = 0;
        this.memNrm[vi] = 0; this.memNrm[vi + 1] = 1; this.memNrm[vi + 2] = 0;
      }
      return;
    }

    const nSp = spine.length;
    const sampleVec = (arr: Vector3[], u: number, out: Vector3) => {
      const f = clamp(u, 0, 1) * (nSp - 1);
      const i0 = Math.floor(f);
      const i1 = Math.min(nSp - 1, i0 + 1);
      return out.lerpVectors(arr[i0], arr[i1], f - i0);
    };
    const sampleNum = (arr: number[], u: number) => {
      const f = clamp(u, 0, 1) * (nSp - 1);
      const i0 = Math.floor(f);
      const i1 = Math.min(nSp - 1, i0 + 1);
      return arr[i0] + (arr[i1] - arr[i0]) * (f - i0);
    };

    const pC = new Vector3();
    const pPrev = new Vector3();
    const pNext = new Vector3();
    const tan = new Vector3();
    const side = new Vector3();
    const nrm = new Vector3();

    for (let iu = 0; iu <= nu; iu++) {
      const u = iu / nu;
      sampleVec(spine, u, pC);
      sampleVec(spine, Math.max(0, u - 0.05), pPrev);
      sampleVec(spine, Math.min(1, u + 0.05), pNext);
      tan.subVectors(pNext, pPrev);
      if (tan.lengthSq() < 1e-8) tan.set(0, 1, 0);
      else tan.normalize();
      sampleVec(sideDirs, u, side);
      side.addScaledVector(tan, -side.dot(tan));
      if (side.lengthSq() < 1e-8) side.set(0, 0, 1);
      else side.normalize();
      nrm.crossVectors(tan, side).normalize();

      const halfW = sampleNum(widths, u) * 0.5;
      // Subtle crinkled organic edges on the stretched 70 um fibrous collagen strip!
      const crinkleU = Math.sin(u * 19.0 + slotIdx * 2.1) * 0.035;

      for (let iv = 0; iv <= nv; iv++) {
        const tv = (iv / nv) * 2.0 - 1.0; // -1..+1 across width
        const arch = (1.0 - tv * tv) * curlAmp + Math.sin(tv * 3.1 + u * 8.0) * 0.018;
        const px = pC.x + side.x * (tv * halfW) + nrm.x * (arch + crinkleU * Math.abs(tv));
        const py = pC.y + side.y * (tv * halfW) + nrm.y * (arch + crinkleU * Math.abs(tv));
        const pz = pC.z + side.z * (tv * halfW) + nrm.z * (arch + crinkleU * Math.abs(tv));
        const vi = base + iu * (nv + 1) + iv;
        this.memPos[vi * 3 + 0] = px;
        this.memPos[vi * 3 + 1] = py;
        this.memPos[vi * 3 + 2] = pz;
        this.memNrm[vi * 3 + 0] = nrm.x;
        this.memNrm[vi * 3 + 1] = nrm.y;
        this.memNrm[vi * 3 + 2] = nrm.z;
        this.memUv[vi * 2 + 0] = iv / nv;
        this.memUv[vi * 2 + 1] = u * 2.4;
      }
    }
  }

  /** Peel take (peel_take.ts): which piece and fragment each shard leaves with, and its place in the peel order. Built
   *  on first use. */
  private takeRig: {
    piece: PieceId[]; order: number[]; crumb: ({ at: Vector3; from: number } | null)[];
    frag: number[]; frags: Fragment[]; pieceHull: Record<PieceId, Vector3[]>;
  } | null = null;

  private buildTakeRig() {
    const piece = this.shards.map((s): PieceId => (s.restPos.y < -1.02 ? 'base' : s.restPos.y > 1.15 ? 'crown' : s.restPos.x < 0 ? 'left' : 'right'));
    // Peel order 0..1 inside a piece: from the thumb's edge, where the front starts, to the hinge under the index.
    const raw = this.shards.map((s, i) => {
      const p = s.restPos;
      if (piece[i] === 'crown') return -p.x;
      if (piece[i] === 'base') return -p.z;
      return -Math.atan2(p.z, Math.abs(p.x));
    });
    const order = raw.map((v, i) => {
      const same = raw.filter((_, k) => piece[k] === piece[i]);
      const lo = Math.min(...same), hi = Math.max(...same);
      return (v - lo) / Math.max(1e-6, hi - lo);
    });
    // A few small tiles on the seams come loose on their own when the front reaches them.
    const rng = seededRand(4127);
    const seam = this.shards.map((s, i) => ({ i, s, edge: s.meta.neighbors.some((n) => piece[n] !== piece[i]) }))
      .filter((x) => x.edge && x.s.meta.areaCm2 < 0.5 && Math.hypot(x.s.restPos.x, x.s.restPos.z) > 1.2)
      .sort((a, b) => a.s.meta.areaCm2 - b.s.meta.areaCm2).slice(0, 9);
    const crumb: ({ at: Vector3; from: number } | null)[] = this.shards.map(() => null);
    for (const { i, s } of seam) {
      const r = 2.75 + rng() * 1.5, a = Math.atan2(s.restPos.z, s.restPos.x) + (rng() - 0.5) * 0.5;
      crumb[i] = { at: new Vector3(Math.cos(a) * r, 0, Math.sin(a) * r), from: 0.1 + order[i] * 0.7 };
    }
    // Fragments: every piece is already cracked through, so it is a handful of plates on one membrane. The plates under
    // the two pads stay with the hand; the others sag on the membrane, and `drop` ones tear off while it is carried.
    const SEEDS: Record<PieceId, { at: [number, number, number]; held?: boolean; drop?: number }[]> = {
      crown: [{ at: [1.6, 1.6, 0.1], held: true }, { at: [-1.6, 1.6, 0], held: true }, { at: [0.1, 1.5, 1.6] }, { at: [0.2, 1.6, -1.5], drop: 2.15 }, { at: [0.1, 2.9, 0.1], held: true }],
      right: [{ at: [0.7, 0.6, 1.9], held: true }, { at: [0.2, 0.6, -2.1], held: true }, { at: [2.1, 0.4, 0.5] }, { at: [1.7, -0.7, -1.0], drop: 1.95 }],
      left: [{ at: [-0.8, -0.5, 1.9], held: true }, { at: [-0.3, -0.5, -2.1], held: true }, { at: [-2.1, 0.4, 0.4] }, { at: [-1.7, 0.4, -1.1], drop: 2.1 }],
      base: [{ at: [0.6, -1.4, 1.7], held: true }, { at: [0.1, -1.5, -1.7], held: true }, { at: [-1.7, -1.5, 0.2] }, { at: [1.6, -1.8, -0.2] }, { at: [0, -2.7, 0], held: true }],
    };
    const frags: Fragment[] = [], frag = this.shards.map(() => -1);
    for (const id of Object.keys(SEEDS) as PieceId[]) {
      const base = frags.length, v = new Vector3();
      for (const sd of SEEDS[id]) frags.push({ piece: id, held: !!sd.held, drop: sd.drop ?? -1, hull: [], centre: new Vector3(), nrm: new Vector3(), hinge: new Vector3(), yaw: (rng() - 0.5) * 1.6, slide: 0.7 + rng() * 0.9 });
      this.shards.forEach((s, i) => {
        if (piece[i] !== id || crumb[i]) return;
        let best = 0, bd = 1e9;
        SEEDS[id].forEach((sd, k) => { const d = v.set(...sd.at).distanceTo(s.restPos) + (sd.drop ? 0.35 : 0); if (d < bd) { bd = d; best = k; } });
        frag[i] = base + best;
        const f = frags[base + best];
        f.nrm.add(s.restNrm);
        for (const r of s.meta.memRing) f.hull.push(new Vector3(...r).addScaledVector(s.restNrm, 0.04), new Vector3(...r));
      });
      const held = new Vector3();
      let n = 0;
      for (let k = base; k < frags.length; k++) {
        const f = frags[k];
        f.hull.forEach((p) => f.centre.add(p));
        f.centre.multiplyScalar(1 / Math.max(1, f.hull.length));
        f.nrm.normalize();
        if (f.held) { held.add(f.centre); n++; }
      }
      held.multiplyScalar(1 / Math.max(1, n));
      // A sagging plate swings on its edge nearest the plates that are held.
      for (let k = base; k < frags.length; k++) {
        const f = frags[k];
        f.hinge.copy(f.hull.reduce((m, p) => (p.distanceToSquared(held) < m.distanceToSquared(held) ? p : m), f.hull[0] ?? held));
      }
    }
    const pieceHull = { crown: [], right: [], left: [], base: [] } as Record<PieceId, Vector3[]>;
    frags.forEach((f) => { if (f.drop < 0) pieceHull[f.piece].push(...f.hull); });
    this.takeRig = { piece, order, crumb, frag, frags, pieceHull };
    return this.takeRig;
  }

  /** Motion of one fragment (x -> q x + p on the shard's place on the egg) this frame, and whether it has landed. */
  private fragmentMove(f: Fragment, p: PieceState): { q: Quaternion; p: Vector3; landed: boolean } {
    const down = new Vector3(0, -1, 0), tmp = new Vector3();
    const lowest = (hull: Vector3[], q: Quaternion, t: Vector3) => hull.reduce((m, h) => Math.min(m, tmp.copy(h).add(p.from).applyQuaternion(q).y + t.y), 1e9);
    /** The piece's own motion plus this fragment's sag about its hinge, at a moment of the carry. */
    const carried = (age: number) => {
      const m = p.moveAt(age);
      if (f.held) return { q: m.q, p: m.p };
      const since = age - (p.dropAge * 0.42);
      const sag = since <= 0 ? 0 : 0.42 * (1 - Math.exp(-3.2 * since) * Math.cos(7.5 * since));
      const hinge = f.hinge.clone().add(p.from).applyQuaternion(m.q).add(m.p);
      const arm = f.centre.clone().add(p.from).applyQuaternion(m.q).add(m.p).sub(hinge);
      const axis = arm.clone().cross(down);
      if (axis.lengthSq() < 1e-6) return { q: m.q, p: m.p };
      const dq = new Quaternion().setFromAxisAngle(axis.normalize(), sag * (f.drop > 0 ? 1.5 : 1));
      return { q: dq.clone().multiply(m.q), p: m.p.clone().sub(hinge).applyQuaternion(dq).add(hinge) };
    };
    /** Free fall from a pose with downward speed v0, then slide and rock to the side it rests on. */
    const drop = (m: { q: Quaternion; p: Vector3 }, v0: number, t: number, away: Vector3) => {
      const c0 = f.centre.clone().add(p.from).applyQuaternion(m.q).add(m.p);
      const gap = Math.max(0, lowest(f.hull, m.q, m.p)), G = 981;
      const tHit = (-v0 + Math.sqrt(v0 * v0 + 2 * G * gap)) / G;
      let q = m.q.clone(), landed = false;
      const c = c0.clone();
      if (t < tHit) c.y -= v0 * t + 0.5 * G * t * t;
      else {
        landed = true;
        const n = f.nrm.clone().applyQuaternion(m.q), x = t - tHit;
        const face = new Vector3(0, n.y > -0.15 ? 1 : -1, 0).addScaledVector(away, 0.12).normalize();
        const rest = new Quaternion().setFromAxisAngle(down, f.yaw).multiply(new Quaternion().setFromUnitVectors(n, face)).multiply(m.q);
        q = m.q.clone().slerp(rest, 1 - Math.exp(-6 * x) * Math.cos(13 * x));
      }
      // Never against the foot of the cradle, which stands where the egg was gripped.
      const clear = 3.8 - Math.hypot(c0.x - p.from.x, c0.z - p.from.z);
      c.addScaledVector(away, Math.max(f.slide, clear) * (1 - Math.exp(-4.5 * t)));
      if (landed) {
        const low = f.hull.reduce((k, h) => Math.min(k, tmp.copy(h).sub(f.centre).applyQuaternion(q).y), 0);
        const hop = Math.abs(Math.sin(16 * (t - tHit))) * 0.35 * Math.exp(-11 * (t - tHit));
        c.y = -low + hop;
      }
      return { q, p: c.sub(f.centre.clone().add(p.from).applyQuaternion(q)), landed };
    };
    const outward = (m: { q: Quaternion; p: Vector3 }, from: Vector3) => {
      const v = f.centre.clone().add(p.from).applyQuaternion(m.q).add(m.p).sub(from).setY(0);
      return v.lengthSq() < 1e-4 ? new Vector3(1, 0, 0) : v.normalize();
    };
    if (f.drop > 0 && p.age >= f.drop) {
      const m = carried(f.drop);
      return drop(m, 0, p.age - f.drop, outward(m, p.from));
    }
    if (p.fallAge < 0) return { ...carried(p.age), landed: false };
    // Let go: the plates fall together, and the first edge to strike the granite shakes them apart.
    const rel = carried(p.dropAge);
    const body = this.takeRig!.frags.filter((x) => x.piece === f.piece && x.drop < 0);
    const gap = Math.max(0, lowest(this.takeRig!.pieceHull[f.piece], p.move.q, p.move.p)), tHit = Math.sqrt((2 * gap) / 981);
    if (p.fallAge < tHit) return { q: rel.q, p: rel.p.clone().setY(rel.p.y - 490.5 * p.fallAge ** 2), landed: false };
    const at = { q: rel.q, p: rel.p.clone().setY(rel.p.y - gap) };
    const mid = body.reduce((v, x) => v.add(x.centre), new Vector3()).multiplyScalar(1 / body.length).add(p.from).applyQuaternion(p.move.q).add(p.move.p);
    return drop(at, 981 * tHit * 0.25, p.fallAge - tHit, outward(at, mid));
  }

  /**
   * The peel take: shell pieces move with the hand that grips them. A shard joins its piece as the delamination front
   * reaches it, so each piece bends open from the gripped edge. A piece is several cracked plates on one membrane: they
   * sag, one may tear off on the way, and the rest shake apart when they land.
   */
  updateTake(f: PeelTakeFrame, eggPH: number, dt: number, albumenContacts: { posW: Vector3; normalW: Vector3; depthCm: number }[] = []): PeelAudioSignals {
    const rig = this.takeRig ?? this.buildTakeRig();
    this.eggLocalGroup.position.copy(f.eggPos);
    this.eggLocalGroup.quaternion.copy(f.eggQuat);
    this.eggLocalGroup.updateMatrixWorld(true);
    for (let i = 0; i < 6; i++) {
      const c = albumenContacts[i];
      if (c) {
        this.albumenUniforms.uAlbContacts.value[i].set(c.posW.x, c.posW.y, c.posW.z, c.depthCm);
        this.albumenUniforms.uAlbNormals.value[i].copy(c.normalW).normalize();
      } else this.albumenUniforms.uAlbContacts.value[i].set(0, -999, 0, 0);
    }
    this.shardCrackUniform.value = clamp(f.crack * 1.15, 0, 1);

    const moves = rig.frags.map((g) => (f.pieces[g.piece].peel > 0 ? this.fragmentMove(g, f.pieces[g.piece]) : null));

    let total = 0, bare = 0, cracked = 0, fallen = 0, active: PieceId | null = null;
    const front: { w: number; egg: Vector3; shell: Vector3; side: Vector3 }[] = [];
    this.shards.forEach((s, i) => {
      const id = rig.piece[i], p = f.pieces[id], crumb = rig.crumb[i];
      total += s.meta.areaCm2;
      // Cracks climb from the end that was struck.
      const height = (s.restPos.y + 2.76) / 5.75;
      const crackAmt = sm(height * 0.85, height * 0.85 + 0.15, f.crack);
      s.cracked = crackAmt;
      if (crackAmt > 0.35) cracked += Math.ceil(s.meta.neighbors.length * 0.5);
      const jitter = crackAmt * 0.018 * (s.id % 2 === 0 ? 1 : -1);
      this._eul.set(jitter, jitter * 0.5, -jitter * 0.7);
      const seat = p.peel > 0 ? f.pieces[id].from : f.eggPos;
      const eggQ = p.peel > 0 ? this._q0.identity() : this._q0.copy(f.eggQuat);
      const pos = this._v0.copy(s.restPos).addScaledVector(s.restNrm, crackAmt * 0.016).applyQuaternion(eggQ).add(seat);
      const quat = this._q1.copy(eggQ).multiply(s.restQuat).multiply(new Quaternion().setFromEuler(this._eul));
      const w = p.peel >= 1 ? 1 : sm(rig.order[i] * 0.45, rig.order[i] * 0.45 + 0.55, p.peel);
      s.detached = w;
      bare += s.meta.areaCm2 * w;

      if (crumb && p.peel > crumb.from) {
        // Loose tile: drops beside the cradle the moment the front passes it (timed by peel, so scrubbing is exact).
        const age = (p.peel - crumb.from) * 1.4, at = this._v1.copy(crumb.at).add(seat).setY(0.14);
        const u = clamp(age / Math.sqrt((2 * Math.max(0.3, pos.y - 0.14)) / 981) / 1.6, 0, 1);
        const y = pos.y + (at.y - pos.y) * u * u;
        s.curPos.set(pos.x + (at.x - pos.x) * u, y, pos.z + (at.z - pos.z) * u);
        s.curQuat.copy(quat).slerp(s.graniteQuat, sm(0, 1, u));
        if (u >= 1) fallen++;
      } else if (w > 0) {
        const m = moves[rig.frag[i]] ?? { ...p.move, landed: false };
        s.curPos.copy(pos).lerp(this._v1.copy(pos).applyQuaternion(m.q).add(m.p), w);
        s.curQuat.copy(quat).slerp(m.q.clone().multiply(quat), w);
        if (m.landed) fallen++;
        if (p.peel < 1) {
          active = id;
          if (w > 0.02 && w < 0.98) {
            const side = id === 'left' || id === 'right' ? new Vector3(0, 1, 0) : id === 'crown' ? new Vector3(0, 0, 1) : new Vector3(1, 0, 0);
            front.push({ w, egg: pos.clone().addScaledVector(s.restNrm, -0.05), shell: s.curPos.clone().addScaledVector(s.restNrm, -0.05), side });
          }
        }
      } else {
        s.curPos.copy(pos);
        s.curQuat.copy(quat);
      }
      this._m4.compose(s.curPos, s.curQuat, this._scale1);
      this.shardBatch.setMatrixAt(s.instId, this._m4);
    });

    // The 70 um membrane stretches across the opening between the bared egg and the shell.
    for (let r = 0; r < 5; r++) this.writeMembraneRibbon(r, [], [], [], 0, false);
    if (active && front.length >= 2) {
      const side = front[0].side, along = (x: typeof front[0]) => x.egg.dot(side);
      front.sort((a, b) => along(a) - along(b));
      const n = Math.min(4, front.length);
      for (let r = 0; r < n; r++) {
        const x = front[Math.floor(((r + 0.5) / n) * front.length)];
        const mid = x.egg.clone().lerp(x.shell, 0.5).addScaledVector(side, 0.03);
        if (x.egg.distanceTo(x.shell) > 0.05) this.writeMembraneRibbon(r, [x.egg, mid, x.shell], [0.5, 0.3, 0.46], [side, side, side], 0.03, true);
      }
    }
    for (const k of ['position', 'normal', 'uv']) (this.memGeom.attributes[k] as BufferAttribute).needsUpdate = true;

    const peeledFrac = clamp(bare / total, 0, 1);
    const speed = active ? 1.8 : 0, width = active === 'crown' || active === 'base' ? 2.4 : 2.1;
    const Gc = (3.0 + clamp((9.2 - eggPH) / 1.6, 0, 1) * 18.5) * (1 + Math.pow(speed / 2.2, 0.35));
    const tear = clamp((Gc - 13.5) / 10, 0, 1) * sm(0.08, 0.55, peeledFrac);
    const T = this.telemetry;
    const centreOf = front.reduce((v, x) => v.add(x.egg), new Vector3()).multiplyScalar(1 / Math.max(1, front.length));
    this.albumenUniforms.uFreshTear.value = tear;
    this.albumenUniforms.uWetGloss.value = clamp(0.45 + peeledFrac * 0.55, 0, 1);
    if (front.length) this.albumenUniforms.uPeelFrontCenter.value.copy(centreOf);
    T.phase = peeledFrac > 0.62 ? 'wet_cap_reveal' : peeledFrac > 0.3 ? 'ribbon_peel' : f.crack > 0.9 ? 'nail_wedge' : 'stabilize_crack';
    T.peeledFraction = peeledFrac;
    T.crackedEdges = cracked;
    T.fallenShards = fallen;
    T.eggPH = eggPH;
    T.adhesionJm2 = Gc;
    T.peelAngleDeg = 120;
    T.peelForceN = active ? (width * 0.01 * Gc) / (1 - Math.cos((120 * Math.PI) / 180)) + 0.14 : 0;
    T.albumenIntegrityPct = Math.round(clamp(100 - tear * 26, 65, 100));
    T.wetContactActive = f.leftHolds === 'egg' || f.rightHolds === 'egg';
    T.peelFrontWorld = front.map((x) => x.egg);
    const focus = front.length ? centreOf : f.eggPos;
    T.peelPinchPointW.copy(focus);
    T.peelPinchNormalW.copy(focus).sub(f.eggPos).normalize();

    const dCrack = Math.max(0, cracked - this.prevCrackedCount), dFall = Math.max(0, fallen - this.prevFallenCount);
    const dPeel = dt > 1e-5 ? Math.max(0, (peeledFrac - this.prevPeeledFrac) / dt) : 0;
    this.prevCrackedCount = cracked;
    this.prevFallenCount = fallen;
    this.prevPeeledFrac = peeledFrac;
    return {
      crackImpulse: dCrack > 4 ? clamp(dCrack / 28, 0.25, 1.0) : 0,
      membraneZipRate: clamp(dPeel * 8.0, 0, 1),
      wetPop: dPeel > 0.1 && dt > 0 && Math.floor(peeledFrac * 24) !== Math.floor((peeledFrac - dPeel * dt) * 24) ? 0.6 : 0,
      shardClatter: dFall > 0 ? clamp(dFall * 0.2, 0.3, 1.0) : 0,
    };
  }

  dispose() {
    this.shardBatch.dispose();
    this.albumenMesh.geometry.dispose();
    this.yolkMesh.geometry.dispose();
    this.memGeom.dispose();
    this.shardMat.dispose();
    this.albumenMat.dispose();
    this.membraneMat.dispose();
    this.yolkMat.dispose();
    this.clayMat.dispose();
    this.wireMat.dispose();
    this.memNorTex.dispose();
  }
}

export async function loadPeelableEgg(eggDiff: Texture, eggNor: Texture, anisotropy = 8): Promise<PeelableEggSystem> {
  const texLoader = new TextureLoader();
  const [meta, gltf, memNor] = await Promise.all([
    fetch(new URL('models/egg_peel_meta.json', document.baseURI).href).then((r) => r.json() as Promise<PeelableEggMeta>),
    new GLTFLoader().loadAsync(new URL('models/peelable_egg.glb', document.baseURI).href, countBytes('egg')),
    texLoader.loadAsync(new URL('tex/membrane_fibers_nor.webp', document.baseURI).href),
  ]);

  memNor.wrapS = memNor.wrapT = RepeatWrapping;
  memNor.anisotropy = anisotropy;
  memNor.colorSpace = NoColorSpace;
  memNor.needsUpdate = true;

  const meshByName = new Map<string, Mesh>();
  gltf.scene.traverse((o) => {
    const m = o as Mesh;
    if (m.isMesh) meshByName.set(m.name, m);
  });

  const shardGeoms: BufferGeometry[] = [];
  for (const s of meta.shards) {
    const m = meshByName.get(s.name);
    if (!m) throw new Error(`peelable_egg.glb missing ${s.name}`);
    shardGeoms.push(m.geometry);
  }
  const albMesh = meshByName.get('AlbumenCore');
  const yolkMesh = meshByName.get('YolkCore');
  if (!albMesh || !yolkMesh) throw new Error('peelable_egg.glb missing AlbumenCore or YolkCore');

  return new PeelableEggSystem(meta, shardGeoms, albMesh.geometry, yolkMesh.geometry, eggDiff, eggNor, memNor);
}
