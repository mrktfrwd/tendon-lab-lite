/**
 * TENDON LAB — AAA 24-DOF Articulated MK-IV Anthropomorphic Tendon Hand Controller
 * Upgrades:
 *   - Binds new CAD materials (`_Brushed`, `_Sapphire`, `_TipCore`) alongside baked BVH vertex crevice AO
 *   - Routes all 32 braided Dyneema tendons cleanly through forearm viewing bays, twin grooved tensioner idlers,
 *     8 sapphire-lined wrist fairleads, UNDER the curved monocoque dorsal carapace windows (zero carbon clipping!),
 *     and with analytical 3-point tangent wrapping over every satin-brass knuckle pulley!
 */
import { countBytes } from '../ui/boot';
import { Group, Mesh, Object3D, Quaternion, Vector2, Vector3, type Material } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createHandMaterials, loadHandTextures, type HandMaterials, type HandTextures } from './hand_mat';
import { TendonSystem, type TendonRoute } from './tendons';
import { sanitizeWorld, type SanitizeReport } from '../world/sanitize';

export type FingerName = 'Thumb' | 'Index' | 'Middle' | 'Ring' | 'Little';
export type HandSide = 'right' | 'left';
export type NailFinishMode = 'titanium' | 'bare' | 'sapphire';

export interface HandPose {
  wristFlex: number;
  wristDev: number;
  palmCup: number;
  thumb: [number, number, number, number, number];
  index: [number, number, number, number];
  middle: [number, number, number, number];
  ring: [number, number, number, number];
  little: [number, number, number, number];
}

export interface HandMeta {
  name: string;
  side?: HandSide;
  scale: string;
  dof: number;
  hasSapphireNailLip?: boolean;
  capstans: { id: number; pos: [number, number, number]; radius: number }[];
  idlers: { id: number; pos: [number, number, number]; radius: number }[];
  fingers: {
    name: FingerName;
    joints: string[];
    lengths: number[];
    pulleyRadii: number[];
    pad: { apexLocal: [number, number, number]; nailLocal?: [number, number, number]; radius: number };
  }[];
  meshes: number;
  polys: number;
}

export interface BoneCapsule {
  name: string;
  a: Vector3;
  b: Vector3;
  radius: number;
}

export interface MK4Hand {
  root: Group;
  side: HandSide;
  chiral: 1 | -1;
  meta: HandMeta;
  materials: HandMaterials;
  tendons: TendonSystem;
  sanitized: SanitizeReport;
  nodes: Record<string, Object3D>;
  capstans: Object3D[];
  pose: HandPose;
  applyPose(p: Partial<HandPose>): void;
  solveFingerIK(finger: FingerName, targetPosW: Vector3, targetNormalW?: Vector3, iters?: number): number;
  setPadContact(finger: FingerName, pointW: Vector3, normalW: Vector3, depth: number, radius?: number, shear?: Vector2, glow?: number): void;
  clearPadContacts(): void;
  setNailLipsVisible(on: boolean): void;
  setNailFinish(mode: NailFinishMode): void;
  getTipApexWorld(finger: FingerName, out?: Vector3): Vector3;
  getTipNormalWorld(finger: FingerName, out?: Vector3): Vector3;
  getNailEdgeWorld(finger: FingerName, out?: Vector3): Vector3;
  getNailForwardWorld(finger: FingerName, out?: Vector3): Vector3;
  /** Same as the *World getters without the whole-hand `root.updateMatrixWorld(true)`: only for callers that have
   *  already brought the finger's matrices up to date (IK cost evaluations after `node.updateMatrixWorld(true)`). */
  fast: {
    tipApex(finger: FingerName, out: Vector3): Vector3;
    tipNormal(finger: FingerName, out: Vector3): Vector3;
    nailEdge(finger: FingerName, out: Vector3): Vector3;
    nailForward(finger: FingerName, out: Vector3): Vector3;
  };
  getJointWorld(nodeName: string, out?: Vector3): Vector3;
  getBoneCapsulesWorld(): BoneCapsule[];
  setShade(mode: 'pbr' | 'clay' | 'ao' | 'wire'): void;
  dispose(): void;
}

export const ANAT_LIMITS = {
  wristFlex: [-0.85, 0.75] as const,
  wristDev: [-0.45, 0.45] as const,
  palmCup: [0.0, 0.36] as const,
  thumb: [
    [-0.20, 3.25],
    [-0.68, 0.95],
    [-1.20, 0.16],
    [-1.15, 0.08],
    [-1.28, 0.10],
  ] as const,
  finger: [
    [-0.28, 0.28],
    [-1.54, 0.08],
    [-1.76, -0.04],
    [-1.30, -0.02],
  ] as const,
};

const clampVal = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export function clampAnatomicalPose(p: HandPose): void {
  p.wristFlex = clampVal(p.wristFlex, ANAT_LIMITS.wristFlex[0], ANAT_LIMITS.wristFlex[1]);
  p.wristDev = clampVal(p.wristDev, ANAT_LIMITS.wristDev[0], ANAT_LIMITS.wristDev[1]);
  p.palmCup = clampVal(p.palmCup, ANAT_LIMITS.palmCup[0], ANAT_LIMITS.palmCup[1]);
  for (let i = 0; i < 5; i++) p.thumb[i] = clampVal(p.thumb[i], ANAT_LIMITS.thumb[i][0], ANAT_LIMITS.thumb[i][1]);
  for (const key of ['index', 'middle', 'ring', 'little'] as const) {
    for (let i = 0; i < 4; i++) p[key][i] = clampVal(p[key][i], ANAT_LIMITS.finger[i][0], ANAT_LIMITS.finger[i][1]);
  }
}

export const NEUTRAL_POSE: HandPose = {
  wristFlex: -0.06,
  wristDev: 0.0,
  palmCup: 0.04,
  thumb: [0.55, 0.35, -0.32, -0.18, -0.16],
  index: [0.06, -0.22, -0.26, -0.18],
  middle: [0.0, -0.20, -0.24, -0.16],
  ring: [-0.04, -0.22, -0.26, -0.18],
  little: [-0.10, -0.24, -0.28, -0.20],
};

export const BOARD_POSES: Record<string, HandPose> = {
  A1: {
    wristFlex: 0.06,
    wristDev: 0.02,
    palmCup: 0.06,
    thumb: [0.34, 0.12, -0.74, -0.26, -0.20],
    index: [0.06, -0.34, -0.62, -0.44],
    middle: [0.0, -0.28, -0.58, -0.42],
    ring: [-0.04, -0.22, -0.48, -0.36],
    little: [-0.08, -0.16, -0.38, -0.28],
  },
  B1: {
    wristFlex: 0.14,
    wristDev: -0.06,
    palmCup: 0.10,
    thumb: [0.72, 0.42, -0.45, -0.32, -0.28],
    index: [0.05, -0.42, -0.55, -0.38],
    middle: [0.0, -0.38, -0.50, -0.34],
    ring: [-0.04, -0.34, -0.46, -0.32],
    little: [-0.08, -0.30, -0.42, -0.28],
  },
  C1: {
    wristFlex: -0.10,
    wristDev: 0.02,
    palmCup: 0.12,
    thumb: [1.18, 0.56, -0.56, -0.28, -0.22],
    index: [0.08, -0.42, -0.56, -0.24],
    middle: [-0.04, -0.16, -0.22, -0.16],
    ring: [-0.08, -0.12, -0.18, -0.14],
    little: [-0.12, -0.10, -0.16, -0.12],
  },
  D1: {
    wristFlex: 0.12,
    wristDev: 0.0,
    palmCup: 0.28,
    thumb: [1.05, 0.62, -0.42, -0.36, -0.38],
    index: [0.10, -0.46, -0.62, -0.44],
    middle: [0.02, -0.48, -0.66, -0.48],
    ring: [-0.05, -0.46, -0.64, -0.46],
    little: [-0.12, -0.42, -0.58, -0.40],
  },
  E1: {
    wristFlex: -0.06,
    wristDev: 0.04,
    palmCup: 0.10,
    thumb: [0.95, 0.50, -0.50, -0.28, -0.24],
    index: [0.10, -0.30, -0.48, -0.30],
    middle: [0.02, -0.36, -0.52, -0.34],
    ring: [-0.05, -0.42, -0.56, -0.38],
    little: [-0.12, -0.48, -0.58, -0.36],
  },
  F1: {
    wristFlex: -0.18,
    wristDev: 0.0,
    palmCup: 0.14,
    thumb: [1.22, 0.42, -0.66, -0.34, -0.32],
    index: [0.06, -0.54, -0.74, -0.48],
    middle: [-0.04, -0.50, -0.68, -0.42],
    ring: [-0.08, -0.32, -0.44, -0.28],
    little: [-0.12, -0.24, -0.34, -0.22],
  },
};

function buildTendonRoutes(nodes: Record<string, Object3D>, meta: HandMeta, chiral: 1 | -1): TendonRoute[] {
  const routes: TendonRoute[] = [];
  const bay = nodes.ForearmBay;
  const wrist = nodes.WristFlex;
  const palm = nodes.PalmRoot;
  if (!bay || !wrist || !palm) return routes;

  const fingerSpecs: {
    name: FingerName; jNames: [string, string, string];
    zFairlead: number; zWindow: number; zOff: number; capFlex: number; capExt: number; rDist: number;
  }[] = [
    { name: 'Thumb',  jNames: ['Thumb_CMC', 'Thumb_MCP', 'Thumb_IP'], zFairlead:  1.55 * chiral, zWindow:  2.05 * chiral, zOff:  2.45 * chiral, capFlex: 2, capExt: 0, rDist: 0.78 },
    { name: 'Index',  jNames: ['Index_MCP', 'Index_PIP', 'Index_DIP'], zFairlead:  1.55 * chiral, zWindow:  1.88 * chiral, zOff:  2.20 * chiral, capFlex: 6, capExt: 4, rDist: 0.64 },
    { name: 'Middle', jNames: ['Middle_MCP', 'Middle_PIP', 'Middle_DIP'], zFairlead:  0.55 * chiral, zWindow:  0.12 * chiral, zOff:  0.80 * chiral, capFlex: 6, capExt: 4, rDist: 0.66 },
    { name: 'Ring',   jNames: ['Ring_MCP', 'Ring_PIP', 'Ring_DIP'], zFairlead: -0.55 * chiral, zWindow: -0.14 * chiral, zOff: -0.82 * chiral, capFlex: 7, capExt: 5, rDist: 0.62 },
    { name: 'Little', jNames: ['Little_MCP', 'Little_PIP', 'Little_DIP'], zFairlead: -1.55 * chiral, zWindow: -1.86 * chiral, zOff: -2.20 * chiral, capFlex: 3, capExt: 1, rDist: 0.56 },
  ];

  for (const fs of fingerSpecs) {
    const j0 = nodes[fs.jNames[0]];
    const j1 = nodes[fs.jNames[1]];
    const j2 = nodes[fs.jNames[2]];
    const fm = meta.fingers.find((f) => f.name === fs.name);
    if (!j0 || !j1 || !j2 || !fm) continue;

    const [l1, l2, l3] = fm.lengths;
    const [pr0, pr1, pr2] = fm.pulleyRadii;
    const capF = meta.capstans[fs.capFlex];
    const capE = meta.capstans[fs.capExt];
    const zSign = fs.zOff >= 0 ? 1 : -1;

    routes.push({
      name: `${fs.name}_FlexorDeep`,
      capstanIdx: fs.capFlex,
      side: 'flex',
      radius: 0.082,
      restLen: 0, curLen: 0, tensionN: 4.5,
      anchors: [
        { node: bay, local: new Vector3(capF.pos[0] + 1.38, capF.pos[1] - 0.65, capF.pos[2] + zSign * 0.25) },
        { node: bay, local: new Vector3(3.15, -1.04, fs.zFairlead) },
        { node: bay, local: new Vector3(4.12, -1.04, fs.zFairlead) },
        { node: wrist, local: new Vector3(0.42, -0.68, fs.zFairlead * 0.92) },
        { node: palm, local: new Vector3(2.8, -0.32, fs.zOff * 0.80) },
        { node: palm, local: new Vector3(6.5, -0.42, fs.zOff * 0.94) },
        { node: j0, local: new Vector3(0, -pr0, 0.08 * chiral), pulley: { radius: pr0, sideY: -1, zOff: 0.08 * chiral, arcDeg: 28 } },
        { node: j0, local: new Vector3(l1 * 0.50, -pr0 * 0.88, 0.06 * chiral) },
        { node: j1, local: new Vector3(0, -pr1, 0.06 * chiral), pulley: { radius: pr1, sideY: -1, zOff: 0.06 * chiral, arcDeg: 28 } },
        { node: j1, local: new Vector3(l2 * 0.50, -pr1 * 0.84, 0.04 * chiral) },
        { node: j2, local: new Vector3(0, -pr2, 0.04 * chiral), pulley: { radius: pr2, sideY: -1, zOff: 0.04 * chiral, arcDeg: 26 } },
        { node: j2, local: new Vector3(l3 * 0.34, -fs.rDist * 0.52, 0.0) },
      ],
    });

    routes.push({
      name: `${fs.name}_FlexorSup`,
      capstanIdx: fs.capFlex,
      side: 'flex',
      radius: 0.076,
      restLen: 0, curLen: 0, tensionN: 3.2,
      anchors: [
        { node: bay, local: new Vector3(capF.pos[0] + 1.38, capF.pos[1] - 0.72, capF.pos[2] + zSign * 0.12) },
        { node: bay, local: new Vector3(4.12, -1.08, fs.zFairlead * 0.94) },
        { node: wrist, local: new Vector3(0.42, -0.72, fs.zFairlead * 0.88) },
        { node: palm, local: new Vector3(2.8, -0.36, fs.zOff * 0.76) },
        { node: palm, local: new Vector3(6.5, -0.45, fs.zOff * 0.90) },
        { node: j0, local: new Vector3(0, -pr0, -0.09 * chiral), pulley: { radius: pr0, sideY: -1, zOff: -0.09 * chiral, arcDeg: 26 } },
        { node: j1, local: new Vector3(0, -pr1, -0.08 * chiral), pulley: { radius: pr1, sideY: -1, zOff: -0.08 * chiral, arcDeg: 26 } },
        { node: j1, local: new Vector3(l2 * 0.34, -pr1 * 0.78, -0.05 * chiral) },
      ],
    });

    routes.push({
      name: `${fs.name}_ExtensorCentral`,
      capstanIdx: fs.capExt,
      side: 'ext',
      radius: 0.088,
      restLen: 0, curLen: 0, tensionN: 3.8,
      anchors: [
        { node: bay, local: new Vector3(capE.pos[0] + 1.38, capE.pos[1] + 0.68, capE.pos[2] + zSign * 0.20) },
        { node: bay, local: new Vector3(4.12, 1.46, fs.zFairlead) },
        { node: wrist, local: new Vector3(0.45, 1.24, fs.zFairlead * 0.96) },
        { node: palm, local: new Vector3(1.55, 0.76, fs.zWindow) },
        { node: palm, local: new Vector3(4.20, 0.72, fs.zWindow) },
        { node: palm, local: new Vector3(6.45, 0.72, fs.zOff * 0.96) },
        { node: j0, local: new Vector3(0, pr0, 0.08 * chiral), pulley: { radius: pr0, sideY: 1, zOff: 0.08 * chiral, arcDeg: 28 } },
        { node: j0, local: new Vector3(l1 * 0.50, pr0 * 0.88, 0.06 * chiral) },
        { node: j1, local: new Vector3(0, pr1, 0.06 * chiral), pulley: { radius: pr1, sideY: 1, zOff: 0.06 * chiral, arcDeg: 28 } },
        { node: j1, local: new Vector3(l2 * 0.50, pr1 * 0.84, 0.04 * chiral) },
        { node: j2, local: new Vector3(0, pr2, 0.04 * chiral), pulley: { radius: pr2, sideY: 1, zOff: 0.04 * chiral, arcDeg: 24 } },
        { node: j2, local: new Vector3(l3 * 0.32, fs.rDist * 0.74, 0.0) },
      ],
    });

    routes.push({
      name: `${fs.name}_ExtensorLat`,
      capstanIdx: fs.capExt,
      side: 'ext',
      radius: 0.080,
      restLen: 0, curLen: 0, tensionN: 2.6,
      anchors: [
        { node: bay, local: new Vector3(capE.pos[0] + 1.38, capE.pos[1] + 0.76, capE.pos[2] + zSign * 0.06) },
        { node: bay, local: new Vector3(4.12, 1.50, fs.zFairlead * 0.92) },
        { node: wrist, local: new Vector3(0.45, 1.28, fs.zFairlead * 0.90) },
        { node: palm, local: new Vector3(1.55, 0.74, fs.zWindow * 0.92) },
        { node: palm, local: new Vector3(4.20, 0.70, fs.zWindow * 0.92) },
        { node: palm, local: new Vector3(6.45, 0.70, fs.zOff * 0.90) },
        { node: j0, local: new Vector3(0, pr0, -0.09 * chiral), pulley: { radius: pr0, sideY: 1, zOff: -0.09 * chiral, arcDeg: 26 } },
        { node: j1, local: new Vector3(0, pr1, -0.08 * chiral), pulley: { radius: pr1, sideY: 1, zOff: -0.08 * chiral, arcDeg: 26 } },
        { node: j1, local: new Vector3(l2 * 0.34, pr1 * 0.82, -0.05 * chiral) },
      ],
    });
  }

  const bundleSpecs: { name: string; cap: number; zSign: number; yIdler: number; yLane: number; zFair: number; yFair: number }[] = [
    { name: 'ForearmIdler_R0', cap: 0, zSign:  1, yIdler:  0.62, yLane:  0.34, zFair:  1.55, yFair:  1.46 },
    { name: 'ForearmIdler_R1', cap: 0, zSign:  1, yIdler:  0.62, yLane:  0.14, zFair:  0.55, yFair:  1.46 },
    { name: 'ForearmIdler_R2', cap: 2, zSign:  1, yIdler: -0.62, yLane: -0.14, zFair:  1.55, yFair: -1.04 },
    { name: 'ForearmIdler_R3', cap: 2, zSign:  1, yIdler: -0.62, yLane: -0.34, zFair:  0.55, yFair: -1.04 },
    { name: 'ForearmIdler_R4', cap: 4, zSign:  1, yIdler:  0.62, yLane:  0.54, zFair:  1.55, yFair:  1.46 },
    { name: 'ForearmIdler_R5', cap: 6, zSign:  1, yIdler: -0.62, yLane: -0.54, zFair:  1.55, yFair: -1.04 },
    { name: 'ForearmIdler_U0', cap: 1, zSign: -1, yIdler:  0.62, yLane:  0.34, zFair: -1.55, yFair:  1.46 },
    { name: 'ForearmIdler_U1', cap: 1, zSign: -1, yIdler:  0.62, yLane:  0.14, zFair: -0.55, yFair:  1.46 },
    { name: 'ForearmIdler_U2', cap: 3, zSign: -1, yIdler: -0.62, yLane: -0.14, zFair: -1.55, yFair: -1.04 },
    { name: 'ForearmIdler_U3', cap: 3, zSign: -1, yIdler: -0.62, yLane: -0.34, zFair: -0.55, yFair: -1.04 },
    { name: 'ForearmIdler_U4', cap: 5, zSign: -1, yIdler:  0.62, yLane:  0.54, zFair: -1.55, yFair:  1.46 },
    { name: 'ForearmIdler_U5', cap: 7, zSign: -1, yIdler: -0.62, yLane: -0.54, zFair: -1.55, yFair: -1.04 },
  ];
  for (const b of bundleSpecs) {
    const zS = b.zSign * chiral;
    const zF = b.zFair * chiral;
    const zOut = zS * 2.86;
    const ySign = b.yIdler > 0 ? 1 : -1;
    routes.push({
      name: b.name,
      capstanIdx: b.cap,
      side: ySign > 0 ? 'ext' : 'flex',
      radius: 0.092,
      restLen: 0, curLen: 0, tensionN: 5.2,
      anchors: [
        { node: bay, local: new Vector3(-4.42, b.yIdler + ySign * 0.25, zS * 2.42) },
        { node: bay, local: new Vector3(-3.32, b.yIdler + ySign * 0.50, zS * 2.76) },
        { node: bay, local: new Vector3(-2.85, b.yIdler + ySign * 0.52, zS * 2.76) },
        { node: bay, local: new Vector3(-1.45, b.yLane, zOut) },
        { node: bay, local: new Vector3( 1.65, b.yLane, zOut) },
        { node: bay, local: new Vector3( 3.15, b.yLane * 0.96, zS * 2.95) },
        { node: bay, local: new Vector3( 4.05, b.yFair * 0.86, zS * 2.78) },
        { node: wrist, local: new Vector3(0.45, b.yFair > 0 ? 1.26 : -0.72, zF * 0.94) },
        { node: palm, local: new Vector3(1.85, b.yFair > 0 ? 0.74 : -0.36, zF * 1.10) },
      ],
    });
  }

  return routes;
}

export async function loadMK4Hand(anisotropy = 8, side: HandSide = 'right', sharedTex?: HandTextures): Promise<MK4Hand> {
  const chiral: 1 | -1 = side === 'right' ? 1 : -1;
  const metaFile = side === 'right' ? 'models/hand_meta.json' : 'models/hand_left_meta.json';
  const glbFile = side === 'right' ? 'models/tendon_hand.glb' : 'models/tendon_hand_left.glb';

  const [tex, meta, gltf] = await Promise.all([
    sharedTex ? Promise.resolve(sharedTex) : loadHandTextures(anisotropy),
    fetch(new URL(metaFile, document.baseURI).href).then((r) => r.json() as Promise<HandMeta>),
    new GLTFLoader().loadAsync(new URL(glbFile, document.baseURI).href, countBytes(glbFile)),
  ]);

  const materials = createHandMaterials(tex);
  const root = new Group();
  root.name = side === 'right' ? 'MK4HandAssembly_R' : 'MK4HandAssembly_L';
  root.add(gltf.scene);

  const nodes: Record<string, Object3D> = {};
  const originals = new Map<Mesh, Material>();
  const nailMeshes: Mesh[] = [];

  gltf.scene.traverse((o) => {
    if (o.name) nodes[o.name] = o;
    const m = o as Mesh;
    if (!m.isMesh) return;
    const n = m.name;
    let mat: Material = materials.titanium;
    if (n.endsWith('_Anodized')) mat = materials.anodized;
    else if (n.endsWith('_Stainless')) mat = materials.stainless;
    else if (n.endsWith('_Brushed')) mat = materials.brushed;
    else if (n.endsWith('_Copper')) mat = materials.copper;
    else if (n.endsWith('_Brass')) mat = materials.brass;
    else if (n.endsWith('_Carbon')) mat = materials.carbon;
    else if (n.startsWith('TipNail_') && n.endsWith('_Sapphire')) {
      mat = materials.titaniumNail; // Default: Matched Bead-Blasted Grade-5 Titanium anatomical micro-nail!
      nailMeshes.push(m);
      m.visible = false; // Enabled automatically in peeling scenarios or via [N] cycle so A1-F1 stays 100% locked!
    } else if (n.endsWith('_Sapphire')) mat = materials.sapphire;
    else if (n.endsWith('_TipCore')) {
      const coreMatch = /^TipCore_(Thumb|Index|Middle|Ring|Little)_TipCore$/.exec(n);
      mat = coreMatch ? materials.tipCore[coreMatch[1]] : materials.anodized;
    } else if (n.endsWith('_Silicone')) {
      const tipMatch = /^TipPad_(Thumb|Index|Middle|Ring|Little)_Silicone$/.exec(n);
      mat = tipMatch ? materials.tipSilicone[tipMatch[1]].mat : materials.palmSilicone;
    } else if (n.endsWith('_Titanium')) {
      mat = materials.titanium;
    }
    m.material = mat;
    m.castShadow = !n.endsWith('_TipCore');
    m.receiveShadow = true;
    originals.set(m, mat);
  });

  const sanitized = sanitizeWorld(root);
  const capstans = meta.capstans.map((c) => nodes[`Capstan_${c.id}`]).filter(Boolean);

  const routes = buildTendonRoutes(nodes, meta, chiral);
  const tendons = new TendonSystem(routes, materials.dyneema);
  root.add(tendons.mesh);
  originals.set(tendons.mesh, materials.dyneema);

  const pose: HandPose = structuredClone(NEUTRAL_POSE);

  const applyJointNodesOnly = () => {
    clampAnatomicalPose(pose);
    if (nodes.WristFlex) nodes.WristFlex.rotation.z = pose.wristFlex;
    if (nodes.WristDev) nodes.WristDev.rotation.y = pose.wristDev * chiral;
    if (nodes.PalmCupArch) nodes.PalmCupArch.rotation.x = pose.palmCup * chiral;

    if (nodes.Thumb_CMC) {
      nodes.Thumb_CMC.rotation.order = 'ZYX';
      nodes.Thumb_CMC.rotation.set(pose.thumb[0] * chiral, pose.thumb[1] * chiral, pose.thumb[2]);
    }
    if (nodes.Thumb_MCP) nodes.Thumb_MCP.rotation.z = pose.thumb[3];
    if (nodes.Thumb_IP) nodes.Thumb_IP.rotation.z = pose.thumb[4];

    const setFinger = (prefix: string, v: [number, number, number, number]) => {
      const mcp = nodes[`${prefix}_MCP`];
      const pip = nodes[`${prefix}_PIP`];
      const dip = nodes[`${prefix}_DIP`];
      if (mcp) { mcp.rotation.order = 'YZX'; mcp.rotation.set(0, v[0] * chiral, v[1]); }
      if (pip) pip.rotation.z = v[2];
      if (dip) dip.rotation.z = v[3];
    };
    setFinger('Index', pose.index);
    setFinger('Middle', pose.middle);
    setFinger('Ring', pose.ring);
    setFinger('Little', pose.little);
  };

  const applyPoseInternal = (captureRest: boolean) => {
    applyJointNodesOnly();
    tendons.update(root, captureRest);
    if (!captureRest) {
      const capDelta = new Float32Array(capstans.length);
      const capCounts = new Uint8Array(capstans.length);
      for (const r of tendons.routes) {
        if (r.capstanIdx < capstans.length) {
          capDelta[r.capstanIdx] += r.curLen - r.restLen;
          capCounts[r.capstanIdx]++;
        }
      }
      for (let i = 0; i < capstans.length; i++) {
        if (capCounts[i] > 0) {
          const avgDl = capDelta[i] / capCounts[i];
          const rad = meta.capstans[i]?.radius ?? 0.92;
          capstans[i].rotation.x = avgDl / rad;
        }
      }
    }
  };

  applyPoseInternal(true);
  Object.assign(pose, structuredClone(BOARD_POSES.A1));
  applyPoseInternal(false);
  tendons.flushMesh(); // real tube geometry before the first draw (bounding sphere, sanitize-free start)

  const tipApexMap = new Map<FingerName, { node: Object3D; local: Vector3; nailLocal: Vector3 }>();
  for (const fm of meta.fingers) {
    const distJoint = nodes[fm.joints[2]];
    if (distJoint) {
      const nl = fm.pad.nailLocal ?? [fm.lengths[2] * 1.08, fm.pad.radius * 0.14, 0];
      tipApexMap.set(fm.name, {
        node: distJoint,
        local: new Vector3(...fm.pad.apexLocal),
        nailLocal: new Vector3(...nl),
      });
    }
  }
  const tmpQ = new Quaternion();
  const tmpV = new Vector3();
  const tmpN = new Vector3();

  const getTipApexFast = (finger: FingerName, out = new Vector3()) => {
    const entry = tipApexMap.get(finger);
    if (!entry) return out.set(0, 0, 0);
    return out.copy(entry.local).applyMatrix4(entry.node.matrixWorld);
  };

  const getTipNormalFast = (finger: FingerName, out = new Vector3()) => {
    const entry = tipApexMap.get(finger);
    if (!entry) return out.set(0, -1, 0);
    entry.node.getWorldQuaternion(tmpQ);
    return out.set(0, -1, 0).applyQuaternion(tmpQ).normalize();
  };

  const getNailEdgeFast = (finger: FingerName, out = new Vector3()) => {
    const entry = tipApexMap.get(finger);
    if (!entry) return out.set(0, 0, 0);
    return out.copy(entry.nailLocal).applyMatrix4(entry.node.matrixWorld);
  };

  const getNailForwardFast = (finger: FingerName, out = new Vector3()) => {
    const entry = tipApexMap.get(finger);
    if (!entry) return out.set(1, 0, 0);
    entry.node.getWorldQuaternion(tmpQ);
    return out.set(1, -0.18, 0).normalize().applyQuaternion(tmpQ).normalize();
  };

  const solveFingerIK = (finger: FingerName, targetPosW: Vector3, targetNormalW?: Vector3, iters = 28): number => {
    const isThumb = finger === 'Thumb';
    const key = finger.toLowerCase() as 'thumb' | 'index' | 'middle' | 'ring' | 'little';
    const arr = pose[key] as number[];
    const lims = isThumb ? ANAT_LIMITS.thumb : ANAT_LIMITS.finger;
    const baseNode = nodes[isThumb ? 'Thumb_CMC' : `${finger}_MCP`];
    if (!baseNode) return 999;

    root.updateMatrixWorld(true);
    const evalCost = () => {
      applyJointNodesOnly();
      baseNode.updateMatrixWorld(true);
      getTipApexFast(finger, tmpV);
      let cost = tmpV.distanceToSquared(targetPosW);
      if (targetNormalW) {
        getTipNormalFast(finger, tmpN);
        const nd = 1.0 - tmpN.dot(targetNormalW);
        cost += 0.32 * nd * nd;
      }
      if (!isThumb) {
        const syn = arr[3] - arr[2] * 0.62;
        cost += 0.015 * syn * syn;
      }
      return cost;
    };

    const eps = 0.012;
    let curCost = evalCost();
    for (let it = 0; it < iters && curCost > 0.0004; it++) {
      let improved = false;
      for (let d = 0; d < arr.length; d++) {
        const q0 = arr[d];
        const [lo, hi] = lims[d];
        const qP = clampVal(q0 + eps, lo, hi);
        const qM = clampVal(q0 - eps, lo, hi);
        if (qP === qM) continue;
        arr[d] = qP;
        const cP = evalCost();
        arr[d] = qM;
        const cM = evalCost();
        const grad = (cP - cM) / (qP - qM);
        const curv = Math.max(0.25, (cP + cM - 2 * curCost) / (eps * eps));
        const step = clampVal(-grad / (curv + 0.8), -0.14, 0.14);
        arr[d] = clampVal(q0 + step, lo, hi);
        const cNext = evalCost();
        if (cNext < curCost) {
          curCost = cNext;
          improved = true;
        } else {
          arr[d] = q0;
        }
      }
      if (!improved) break;
    }
    applyPoseInternal(false);
    root.updateMatrixWorld(true);
    return getTipApexFast(finger, tmpV).distanceTo(targetPosW);
  };

  return {
    root,
    side,
    chiral,
    meta,
    materials,
    tendons,
    sanitized,
    nodes,
    capstans,
    pose,
    applyPose(p) {
      if (p.wristFlex !== undefined) pose.wristFlex = p.wristFlex;
      if (p.wristDev !== undefined) pose.wristDev = p.wristDev;
      if (p.palmCup !== undefined) pose.palmCup = p.palmCup;
      if (p.thumb) pose.thumb = [...p.thumb] as HandPose['thumb'];
      if (p.index) pose.index = [...p.index] as HandPose['index'];
      if (p.middle) pose.middle = [...p.middle] as HandPose['middle'];
      if (p.ring) pose.ring = [...p.ring] as HandPose['ring'];
      if (p.little) pose.little = [...p.little] as HandPose['little'];
      applyPoseInternal(false);
    },
    solveFingerIK,
    setPadContact(finger, pointW, normalW, depth, radius = 1.05, shear = new Vector2(0, 0), glow = 0) {
      const entry = materials.tipSilicone[finger];
      if (!entry) return;
      entry.contact.uContactPoint.value.copy(pointW);
      entry.contact.uContactNormal.value.copy(normalW).normalize();
      entry.contact.uContactDepth.value = depth;
      entry.contact.uContactRadius.value = radius;
      entry.contact.uContactShear.value.copy(shear);
      entry.contact.uTactileGlow.value = glow;
    },
    clearPadContacts() {
      for (const entry of Object.values(materials.tipSilicone)) {
        entry.contact.uContactDepth.value = 0;
        entry.contact.uTactileGlow.value = 0;
        entry.contact.uContactShear.value.set(0, 0);
      }
    },
    setNailLipsVisible(on: boolean) {
      for (const nm of nailMeshes) nm.visible = on;
    },
    setNailFinish(mode: NailFinishMode) {
      const mat = mode === 'sapphire' ? materials.sapphireNail : materials.titaniumNail;
      for (const nm of nailMeshes) {
        nm.visible = mode !== 'bare';
        originals.set(nm, mat);
        if (nm.material !== materials.clay && nm.material !== materials.wire) {
          nm.material = mat;
        }
      }
    },
    getTipApexWorld(finger, out = new Vector3()) {
      root.updateMatrixWorld(true);
      return getTipApexFast(finger, out);
    },
    getTipNormalWorld(finger, out = new Vector3()) {
      root.updateMatrixWorld(true);
      return getTipNormalFast(finger, out);
    },
    getNailEdgeWorld(finger, out = new Vector3()) {
      root.updateMatrixWorld(true);
      return getNailEdgeFast(finger, out);
    },
    getNailForwardWorld(finger, out = new Vector3()) {
      root.updateMatrixWorld(true);
      return getNailForwardFast(finger, out);
    },
    fast: { tipApex: getTipApexFast, tipNormal: getTipNormalFast, nailEdge: getNailEdgeFast, nailForward: getNailForwardFast },
    getJointWorld(nodeName, out = new Vector3()) {
      const n = nodes[nodeName];
      if (!n) return out.set(0, 0, 0);
      root.updateMatrixWorld(true);
      return n.getWorldPosition(out);
    },
    getBoneCapsulesWorld(): BoneCapsule[] {
      root.updateMatrixWorld(true);
      const caps: BoneCapsule[] = [];
      const palm = nodes.PalmRoot;
      if (palm) {
        for (const [tag, zOff] of [['Carapace_R', 2.4 * chiral], ['Carapace_M', 0.0], ['Carapace_U', -2.4 * chiral]] as const) {
          const a = new Vector3(1.2, 0.95, zOff).applyMatrix4(palm.matrixWorld);
          const b = new Vector3(6.8, 0.95, zOff).applyMatrix4(palm.matrixWorld);
          caps.push({ name: tag, a, b, radius: 0.48 });
        }
      }
      for (const fm of meta.fingers) {
        const j0 = nodes[fm.joints[0]], j1 = nodes[fm.joints[1]], j2 = nodes[fm.joints[2]];
        if (!j0 || !j1 || !j2) continue;
        const p0 = j0.getWorldPosition(new Vector3());
        const p1 = j1.getWorldPosition(new Vector3());
        const p2 = j2.getWorldPosition(new Vector3());
        const p3 = new Vector3(fm.lengths[2], 0, 0).applyMatrix4(j2.matrixWorld);
        caps.push(
          { name: `${fm.name}_Prox`, a: p0, b: p1, radius: fm.pulleyRadii[0] * 0.92 },
          { name: `${fm.name}_Mid`,  a: p1, b: p2, radius: fm.pulleyRadii[1] * 0.92 },
          { name: `${fm.name}_Dist`, a: p2, b: p3, radius: fm.pulleyRadii[2] * 0.85 },
        );
      }
      return caps;
    },
    setShade(mode) {
      originals.forEach((orig, mesh) => {
        if (mode === 'pbr' || mode === 'ao') mesh.material = orig;
        else if (mode === 'clay') mesh.material = materials.clay;
        else if (mode === 'wire') mesh.material = materials.wire;
      });
    },
    dispose() {
      tendons.dispose();
      materials.dispose(!sharedTex);
    },
  };
}
