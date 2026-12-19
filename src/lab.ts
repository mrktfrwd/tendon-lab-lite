/**
 * TENDON LAB — the lab page: loads the bench, both hands and the props, plays the scenes, wires the interface.
 *
 * Scenes: A1-F1 single hand (sim/tasks.ts, sim/takes.ts) · P1-P4 the two-handed egg peel (sim/peel_take.ts) ·
 * G1, S1, N1 assembly (assembly/). Every scene is a pure function of time, so it can be paused, stepped and looped.
 * `window.__lab` is the contract the audits in tools/ drive.
 */
import { PerspectiveCamera, Scene, Vector3 } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Renderer } from './core/render';
import { resolveQuality } from './core/quality';
import { bindStudioEnv, createStudioRig, STUDIO } from './world/env';
import { loadMetrologyBench } from './world/bench';
import { createWritingPad } from './world/writing_pad';
import { EGG_STATE } from './world/materials';
import { createDustMotes } from './world/dust';
import { loadMK4Hand, type NailFinishMode } from './sim/hand';
import { loadHandTextures } from './sim/hand_mat';
import { TendonPhysics } from './sim/physics';
import { ManipulationController, segSegDist, type ScenarioId } from './sim/tasks';
import { loopTime, phaseAt, TAKES } from './sim/takes';
import { peelTake } from './sim/peel_take';
import { shadeGroup, type ShadeMode } from './world/shade';
import { ASSEMBLY_PRESETS, createAssembly, type AssemblyPresetKey } from './assembly';
import { eggOvoidRadiusAtY } from './sim/collision';
import { readRig } from './sim/played_motion';
import { loadPeelableEgg } from './sim/egg_peel_sim';
import { BimanualPeelController, type PeelPresetKey } from './sim/peel_choreography';
import { TactileGizmos } from './sim/gizmos';
import { IndustrialAudio } from './sim/audio';
import { hudIsHot, hydrateIcons, iconBtn, initHelp, initHideHud, initIdleDim, initSections, initTooltips, resetSections, segmented, setBtnIcon, setOn } from './ui/hud';
import { prefs } from './ui/prefs';

export type PresetKey = 'A1' | 'B1' | 'C1' | 'D1' | 'E1' | 'F1' | 'P1' | 'P2' | 'P3' | 'P4' | AssemblyPresetKey;
const ASSEMBLY_KEYS = Object.keys(ASSEMBLY_PRESETS) as AssemblyPresetKey[];
/** Keyboard keys of the assembly scenes, in dock order. */
const ASSEMBLY_HOTKEYS = ['q', 'w', 'e', 't', 'y'];
const isAssembly = (k: PresetKey): k is AssemblyPresetKey => k in ASSEMBLY_PRESETS;

const isPeelPreset = (k: PresetKey): k is PeelPresetKey => k === 'P1' || k === 'P2' || k === 'P3' || k === 'P4';

interface CamPreset {
  label: string;
  lens: string;
  scenario: ScenarioId | 'bimanual_peel' | 'assembly';
  eggMode?: 'hover' | 'pinch';
  boardTime: number;
  defaultRate: number;
  pos: [number, number, number];
  target: [number, number, number];
  up?: [number, number, number];
  fov: number;
  focusDist: number;
  dofAmt: number;   // interactive default: bokeh fully down
  boardDof: number; // the shot's reference macro lens, used when scoring against the board
  dofMaxR: number;
  exposure: number;
  lookPow: number;
  lookSat: number;
}

const PRESETS: Record<PresetKey, CamPreset> = {
  // A1: Low 85mm f/2.8 establishing bench profile — bokeh defaulted to 0.0 for full optical clarity!
  A1: {
    label: 'Bench Profile', lens: '85mm f/2.8', scenario: 'egg_pinch', eggMode: 'hover', boardTime: 2.0, defaultRate: 1.0,
    pos: [-0.9, 9.9, 43.8], target: [-1.4, 8.2, -1.8], fov: 27, focusDist: 44.2, dofAmt: 0.0, boardDof: 0.66, dofMaxR: 24, exposure: 1.12, lookPow: 1.03, lookSat: 1.14,
  },
  // B1: 90mm macro forearm drive bay — copper capstans, twin black idlers w/ Torx bolts, sapphire wrist!
  B1: {
    label: 'Drive Bay', lens: '90mm macro', scenario: 'rom_bench', boardTime: 1.4, defaultRate: 1.0,
    pos: [-3.2, 16.4, 18.8], target: [-7.0, 13.5, -0.4], up: [-0.48, 0.88, 0.0], fov: 25, focusDist: 19.6, dofAmt: 0.0, boardDof: 0.72, dofMaxR: 26, exposure: 1.16, lookPow: 1.02, lookSat: 1.12,
  },
  // C1: 100mm 2:1 extreme macro egg pinch — symmetric frosted silicone flattening & concentric ridges
  C1: {
    label: 'Egg Pinch', lens: '100mm 2:1', scenario: 'egg_pinch', eggMode: 'pinch', boardTime: 2.4, defaultRate: 0.5,
    pos: [5.0, 4.45, 16.4], target: [5.0, 5.55, 0.6], fov: 23, focusDist: 15.8, dofAmt: 0.0, boardDof: 0.84, dofMaxR: 30, exposure: 1.14, lookPow: 1.03, lookSat: 1.08,
  },
  // D1: 85mm f/3.2 0.05x ballistic 220 g brass sphere catch in upward-facing cupped palm above black granite
  D1: {
    label: 'Brass Catch', lens: '85mm f/3.2', scenario: 'brass_catch', boardTime: 0.9, defaultRate: 0.15,
    pos: [-0.4, 11.4, 35.6], target: [-0.2, 7.9, 7.6], fov: 25, focusDist: 28.4, dofAmt: 0.0, boardDof: 0.64, dofMaxR: 24, exposure: 1.04, lookPow: 1.03, lookSat: 1.06,
  },
  // E1: 90mm macro from the writer's front left: the tripod grip, the nib on the page and the word as it is written.
  E1: {
    label: 'Pen Writing', lens: '90mm macro', scenario: 'pen_roll', boardTime: 6.0, defaultRate: 1.0,
    pos: [-11.5, 11.2, 27.0], target: [0.4, 3.0, 7.4], fov: 27, focusDist: 23.0, dofAmt: 0.0, boardDof: 0.66, dofMaxR: 24, exposure: 1.05, lookPow: 1.03, lookSat: 1.04,
  },
  // F1: 100mm macro 16 mm milled brass spur-gear tripod pinch right above 3D recessed M6 granite holes w/ glowing tactile pads!
  F1: {
    label: 'Micro Gear', lens: '100mm macro', scenario: 'micro_gear', boardTime: 1.5, defaultRate: 0.5,
    pos: [1.6, 2.75, 19.2], target: [1.9, 2.15, 3.5], fov: 23, focusDist: 15.8, dofAmt: 0.0, boardDof: 0.72, dofMaxR: 24, exposure: 1.02, lookPow: 1.04, lookSat: 1.12,
  },
  // P1: Dual MK-IV-N Bimanual Metrology Rig Establishing (85mm f/2.8, twin optical pedestals + 48 DOF + 64 tendons!)
  P1: {
    label: 'Dual Peel Rig', lens: '85mm f/2.8', scenario: 'bimanual_peel', boardTime: 3.2, defaultRate: 1.0,
    pos: [5.0, 10.6, 56.0], target: [5.0, 8.6, 0.4], fov: 27, focusDist: 55.6, dofAmt: 0.0, boardDof: 0.54, dofMaxR: 22, exposure: 1.12, lookPow: 1.03, lookSat: 1.10,
  },
  // P2: 2:1 Extreme Macro Air-Cell Crack & 18° Bead-Blasted Grade-5 Ti Micro-Nail Wedge Entry (100mm 2:1)
  P2: {
    label: 'Crown Lift', lens: '100mm 2:1', scenario: 'bimanual_peel', boardTime: 7.4, defaultRate: 0.5,
    pos: [5.2, 6.8, 17.8], target: [5.1, 6.5, 1.2], fov: 22, focusDist: 16.6, dofAmt: 0.0, boardDof: 0.80, dofMaxR: 28, exposure: 1.14, lookPow: 1.03, lookSat: 1.08,
  },
  // P3: Hero Killer Shot — Real Fingertip Pulp-to-Pulp Ribbon Peel + Matched Grade-5 Ti Nails (100mm 2:1)
  P3: {
    label: 'Half Shells', lens: '100mm 2:1', scenario: 'bimanual_peel', boardTime: 13.0, defaultRate: 0.5,
    pos: [6.0, 6.4, 21.0], target: [5.8, 6.0, 1.0], fov: 23, focusDist: 20.0, dofAmt: 0.0, boardDof: 0.76, dofMaxR: 26, exposure: 1.12, lookPow: 1.03, lookSat: 1.08,
  },
  // P4: Hero Lock — Wet Albumen Slip-Controlled Tactile Grip (mu=0.22), Lifted Brown Cap, Dangling Membrane & Granite Shards!
  P4: {
    label: 'Wet Reveal', lens: '90mm macro', scenario: 'bimanual_peel', boardTime: 22.0, defaultRate: 0.5,
    pos: [5.4, 5.8, 28.4], target: [5.6, 5.2, 1.0], fov: 25, focusDist: 27.4, dofAmt: 0.0, boardDof: 0.58, dofMaxR: 22, exposure: 1.10, lookPow: 1.03, lookSat: 1.10,
  },
  // G1: the train from the front, low enough to see the teeth meet, high enough to see every wheel turn.
  G1: {
    label: 'Gear Train', lens: '90mm macro', scenario: 'assembly', boardTime: 8.0, defaultRate: 1.0,
    pos: [-1.5, 13.0, 25.5], target: [4.2, 2.4, 3.2], fov: 30, focusDist: 24.0, dofAmt: 0.0, boardDof: 0.6, dofMaxR: 24, exposure: 1.1, lookPow: 1.03, lookSat: 1.08,
  },
  // S1: low macro on the free end of the plate, so the gap under it can be seen closing.
  S1: {
    label: 'Start a Screw', lens: '100mm macro', scenario: 'assembly', boardTime: 9.0, defaultRate: 1.0,
    pos: [2.2, 7.6, 19.5], target: [7.4, 1.6, 5.0], fov: 30, focusDist: 16.5, dofAmt: 0.0, boardDof: 0.7, dofMaxR: 24, exposure: 1.1, lookPow: 1.03, lookSat: 1.08,
  },
  // N1: eye level with the needle, framing both hands, the cork stand and the live oscilloscope behind.
  N1: {
    label: 'Thread a Needle', lens: '100mm macro', scenario: 'assembly', boardTime: 9.6, defaultRate: 1.0,
    pos: [5.0, 10.8, 28.5], target: [5.6, 7.2, 3.2], fov: 29, focusDist: 25.5, dofAmt: 0.0, boardDof: 0.7, dofMaxR: 24, exposure: 1.12, lookPow: 1.03, lookSat: 1.1,
  },
};

export interface LookOverrides {
  exposure?: number;
  sharp?: number;
  dofAmt?: number;
  dofMaxR?: number;
  focusDist?: number;
  lookPow?: number;
  lookSat?: number;
  key?: number;
  rim?: number;
  lamp?: number;
  sun?: number;       // shadow-casting directional aligned with the key
  practical?: number; // rear warm LTC panel
  hemi?: number;      // twilight ambient fill
  env?: number;       // PMREM environment reflection/irradiance scale
  tactile?: number;
}

/** Scenes are composed for a wide screen. On one narrower than this, the lens opens up so the same width still fits. */
const FIT_ASPECT = 1.25;
const fitFov = (fov: number, aspect: number) =>
  aspect >= FIT_ASPECT ? fov : (Math.atan(Math.tan((fov * Math.PI) / 360) * (FIT_ASPECT / aspect)) * 360) / Math.PI;

export async function startLab() {
  const qs = new URLSearchParams(location.search);
  const testMode = qs.has('test');
  const cleanMode = qs.has('clean');
  if (cleanMode) document.body.classList.add('clean');

  const canvas = document.getElementById('c') as HTMLCanvasElement;
  const quality = resolveQuality(location.search, matchMedia('(pointer: coarse)').matches ? 'medium' : 'high');

  const renderer = new Renderer(canvas, testMode);
  renderer.msaa = quality.msaa;
  renderer.pixelCap = quality.pixelCap;
  renderer.ao = quality.ao;
  renderer.contact = quality.contact;
  renderer.post.uSharp.value = quality.sharpen;

  const world = new Scene();
  const fx = new Scene();
  const studio = createStudioRig(renderer.gl, quality.shadowSize);
  world.add(studio.group);
  world.environment = studio.envMap;

  const maxAniso = Math.min(16, renderer.gl.capabilities.getMaxAnisotropy());
  const sharedHandTex = await loadHandTextures(maxAniso);
  const [bench, hand, peelerHand] = await Promise.all([
    loadMetrologyBench(maxAniso),
    loadMK4Hand(maxAniso, 'right', sharedHandTex),
    loadMK4Hand(maxAniso, 'left', sharedHandTex),
  ]);
  const peelEgg = await loadPeelableEgg(bench.materials.egg.map!, bench.materials.egg.normalMap!, maxAniso);
  bench.props.m1StandIn.visible = false;
  peelerHand.root.visible = false;
  peelEgg.setVisible(false);
  world.add(bench.group, hand.root, peelerHand.root, peelEgg.group);
  // E1's paper and ink: added before the studio dome is bound so their materials get it too.
  const writingPad = createWritingPad(new Vector3(4, 0, 7));
  writingPad.group.visible = false;
  const assembly = createAssembly(bench.materials);
  assembly.hide();
  world.add(writingPad.group, ...Object.values(assembly.scenes).map((x) => x.group));
  // Per-material environment response only applies once the dome is bound to each material (see bindStudioEnv).
  const studioEnv = bindStudioEnv(studio.envMap);
  studioEnv.bind(world);
  [bench.materials, hand.materials, peelerHand.materials].forEach((set) => studioEnv.bindSet(set));

  const dust = createDustMotes(220);
  const gizmos = new TactileGizmos();
  fx.add(dust.points, gizmos.group);

  const physics = new TendonPhysics();
  const peelerPhysics = new TendonPhysics();
  const tasks = new ManipulationController();
  const peelCtrl = new BimanualPeelController();
  const audio = new IndustrialAudio();

  const cam = new PerspectiveCamera(27, 1, 0.25, 320);
  const controls = new OrbitControls(cam, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 3.5;
  controls.maxDistance = 120;

  let activePreset: PresetKey = 'A1';
  let shade: ShadeMode = 'pbr';
  let simTime = 2.0;
  let simRate = 1.0;
  let paused = testMode;
  let lastMs = 0;

  const syncSliders = () => {
    const set = (id: string, outId: string, val: number, d = 2, suffix = '') => {
      const inp = document.getElementById(id) as HTMLInputElement | null;
      const out = document.getElementById(outId);
      if (inp) inp.value = String(val);
      if (out) out.textContent = val.toFixed(d) + suffix;
    };
    set('slSq', 'oSq', tasks.squeezeTargetN, 1, ' N');
    set('slPh', 'oPh', peelCtrl.eggPH, 1, ' pH');
    set('slExp', 'oExp', renderer.post.uExposure.value as number, 2);
    set('slDof', 'oDof', renderer.post.uDofAmt.value as number, 2);
    set('slFoc', 'oFoc', renderer.post.uFocusDist.value as number, 1);
    set('slKey', 'oKey', studio.keySoftbox.intensity, 1);
    set('slRim', 'oRim', studio.rimWindow.intensity, 1);
  };

  /** The hand playing a single-hand preset. E1 is written by the one on the right, so the word appears in reading order. */
  const soloHand = () => (activePreset === 'E1' ? peelerHand : hand);

  const evalSim = (dt: number) => {
    writingPad.group.visible = activePreset === 'E1';
    if (isAssembly(activePreset)) {
      bench.setScenarioProps(activePreset);
      peelEgg.setVisible(false);
      const contacts = assembly.evaluate(ASSEMBLY_PRESETS[activePreset], hand, peelerHand, physics, peelerPhysics, simTime, dt);
      gizmos.update(contacts);
      const f = assembly.frame!;
      if (!testMode) audio.update(physics.telemetry, { brassImpact: f.click * 0.35, eggCrack: false, padTouch: 0 }, simRate, { crackImpulse: 0, membraneZipRate: f.whirr * 0.4, wetPop: 0, shardClatter: 0 });
      return;
    }
    assembly.hide();
    if (isPeelPreset(activePreset)) {
      bench.setScenarioProps(activePreset);
      peelerHand.root.visible = hand.root.visible = true;
      peelEgg.setVisible(true);
      const res = peelCtrl.evaluate(hand, peelerHand, peelEgg, bench, physics, peelerPhysics, simTime, dt);
      gizmos.update(res.allContacts, peelEgg.telemetry.peelFrontWorld);
      if (!testMode) {
        audio.update(physics.telemetry, { brassImpact: 0, eggCrack: false, padTouch: 0 }, simRate, res.peelAudio);
      }
    } else {
      const solo = soloHand();
      hand.root.visible = solo === hand;
      peelerHand.root.visible = solo === peelerHand;
      peelEgg.setVisible(false);
      tasks.writingPad = writingPad;
      solo.setNailLipsVisible(false);
      const ev = tasks.evaluate(solo, bench, physics, simTime, dt);
      gizmos.update(physics.telemetry.contacts);
      if (!testMode) audio.update(physics.telemetry, ev, simRate);
    }
  };

  /** Where each peel chip joins the take: the start, the crown, the first half, the lift to the bare egg. */
  const peelPlayFrom = (key: PeelPresetKey) => {
    const at = (label: string) => peelTake(bench.meta.eggCenter).events.find((e) => e.label === label)!.t - 0.8;
    return { P1: () => 0.5, P2: () => at('Lift the crown'), P3: () => at('Peel the right half'), P4: () => at('Lift') }[key]();
  };

  const applyPreset = (key: PresetKey) => {
    const p = PRESETS[key] ?? PRESETS.A1;
    activePreset = key;
    if (p.scenario !== 'bimanual_peel' && p.scenario !== 'assembly') tasks.scenario = p.scenario;
    if (p.eggMode) tasks.eggViewMode = p.eggMode;
    simTime = isAssembly(key) ? (testMode && paused ? p.boardTime : 0.5) : isPeelPreset(key) ? peelPlayFrom(key) : p.boardTime;
    simRate = p.defaultRate;
    physics.resetState();
    peelerPhysics.resetState();
    peelEgg.resetAudioHistory();
    evalSim(1 / 60);

    cam.fov = fitFov(p.fov, cam.aspect);
    cam.up.set(...(p.up ?? [0, 1, 0]));
    cam.position.set(...p.pos);
    controls.target.set(...p.target);
    cam.lookAt(controls.target);
    cam.updateProjectionMatrix();
    controls.update();
    renderer.post.uFocusDist.value = p.focusDist;
    renderer.post.uDofAmt.value = p.dofAmt;
    renderer.post.uExposure.value = p.exposure;
    renderer.post.uLookPow.value = p.lookPow;
    renderer.post.uLookSat.value = p.lookSat;
    renderer.dofMaxR = p.dofMaxR;
    renderer.invalidateShadows();
    syncSliders();
    refreshHud();
  };

  const applyShade = (mode: ShadeMode) => {
    shade = mode;
    renderer.aoDebug = mode === 'ao';
    bench.setShade(mode);
    hand.setShade(mode);
    peelerHand.setShade(mode);
    peelEgg.setShade(mode);
    for (const g of [writingPad.group, ...Object.values(assembly.scenes).map((x) => x.group)]) shadeGroup(g, mode, bench.materials.clay, bench.materials.wire);
    refreshHud();
  };

  const onResize = () => {
    const w = window.innerWidth || 1920;
    const h = window.innerHeight || 1080;
    cam.aspect = w / h;
    cam.fov = fitFov(PRESETS[activePreset].fov, cam.aspect);
    cam.updateProjectionMatrix();
    renderer.resize(w, h);
  };
  window.addEventListener('resize', onResize);
  onResize();

  const renderOnce = () => {
    const tNorm = Math.min(1, physics.telemetry.maxTensionN / 35);
    const pNorm = Math.min(1, physics.telemetry.peakPressureKPa / 95);
    bench.update(simTime, tNorm, pNorm);
    dust.update(simTime);
    const t0 = performance.now();
    // The peel take cuts through black at its loop seam.
    const exposure = renderer.post.uExposure.value as number;
    renderer.post.uExposure.value = exposure * (isPeelPreset(activePreset) ? peelCtrl.takeFrame?.fade ?? 1 : assembly.frame?.fade ?? 1);
    renderer.render(world, fx, cam, simTime);
    renderer.post.uExposure.value = exposure;
    lastMs = performance.now() - t0;
  };

  // Unlock procedural WebAudio on first real user gesture
  if (!testMode) {
    const unlock = () => { audio.start(); window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock); };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
  }

  // ---- HUD wiring (shared kit in src/ui/: icons, tooltips, help overlay, idle dim, persisted panels) ----
  hydrateIcons();
  initTooltips();
  initSections(document, 'lab');
  const hideCtl = initHideHud();
  const dimCtl = initIdleDim({ hold: () => hudIsHot() || !!document.getElementById('uiHelp')?.classList.contains('open') });

  const presetEl = document.getElementById('presets');
  const modesEl = document.getElementById('modes');
  const transEl = document.getElementById('transport');
  const drawer = document.getElementById('opticsDrawer');
  const sMs = document.getElementById('sMs');
  const sGrip = document.getElementById('sGrip');
  const sTens = document.getElementById('sTens');
  const sKpa = document.getElementById('sKpa');
  const sClos = document.getElementById('sClos');
  const camInfo = document.getElementById('camInfo');
  const readoutEl = document.getElementById('readout');
  const btnReadoutMore = document.getElementById('btnReadoutMore');
  const secScene = document.getElementById('secScene');
  const tlPhase = document.getElementById('tlPhase');
  const tlTrack = document.getElementById('tlTrack');
  const tlFill = document.getElementById('tlFill');
  const tlMarks = document.getElementById('tlMarks');
  const tlHead = document.getElementById('tlHead');
  const tlTime = document.getElementById('tlTime');
  let tlMarksKey = '';
  const activeTimeline = () => {
    if (isAssembly(activePreset) && assembly.active) return { key: activePreset, length: assembly.active.length, events: assembly.active.events };
    if (isPeelPreset(activePreset)) { const pt = peelTake(bench.meta.eggCenter); return { key: 'peel', length: pt.length, events: pt.events }; }
    const tk = TAKES[tasks.takeId];
    return { key: tasks.takeId, length: tk.length, events: tk.events };
  };
  if (tlTrack) {
    const scrub = (clientX: number) => {
      const r = tlTrack.getBoundingClientRect();
      const u = Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width)));
      const { length } = activeTimeline();
      simTime = u * Math.max(0.01, length - 1e-3);
      evalSim(1 / 60);
      renderOnce();
      refreshHud();
    };
    tlTrack.addEventListener('pointerdown', (e) => {
      tlTrack.setPointerCapture(e.pointerId);
      scrub(e.clientX);
      const onMove = (ev: PointerEvent) => scrub(ev.clientX);
      const onUp = () => { tlTrack.removeEventListener('pointermove', onMove); tlTrack.removeEventListener('pointerup', onUp); tlTrack.removeEventListener('pointercancel', onUp); };
      tlTrack.addEventListener('pointermove', onMove);
      tlTrack.addEventListener('pointerup', onUp);
      tlTrack.addEventListener('pointercancel', onUp);
    });
  }

  const presetBtns = new Map<PresetKey, HTMLButtonElement>();
  const rateBtns = new Map<number, HTMLButtonElement>();
  let playBtn: HTMLButtonElement | null = null;
  let audBtnEl: HTMLButtonElement | null = null;
  /** Every on/off control (toolbar button, settings switch ...) bound to one piece of state. */
  const toggles: { els: (Element | null)[]; get: () => boolean }[] = [];

  const tactileOn = () => STUDIO.uTactile.value > 0.5;
  const act = {
    tactile: () => { STUDIO.uTactile.value = tactileOn() ? 0 : 1; refreshHud(); if (paused) renderOnce(); },
    gizmos: () => { gizmos.group.visible = !gizmos.group.visible; gizmos.update(physics.telemetry.contacts); refreshHud(); if (paused) renderOnce(); },
    audio: () => { audio.start(); audio.setMuted(!audio.muted); refreshHud(); },
    nail: () => { peelCtrl.cycleNailFinish(); evalSim(1 / 60); refreshHud(); if (paused) renderOnce(); },
    crack: () => {
      if (activePreset !== 'C1') applyPreset('C1');
      tasks.squeezeTargetN = tasks.squeezeTargetN >= 18 ? 3.2 : 21.0;
      evalSim(1 / 60); syncSliders(); refreshHud(); renderOnce();
    },
    play: () => { paused = !paused; refreshHud(); },
    stepBack: () => { paused = true; simTime = Math.max(0, simTime - (1 / 60) * simRate); evalSim(1 / 60); renderOnce(); refreshHud(); },
    stepFwd: () => { paused = true; simTime += (1 / 60) * simRate; evalSim(1 / 60); renderOnce(); refreshHud(); },
    restart: () => { applyPreset(activePreset); renderOnce(); },
    settings: (open?: boolean) => {
      const next = open ?? !drawer?.classList.contains('open');
      drawer?.classList.toggle('open', next);
      prefs.set('lab.settingsOpen', next);
      refreshHud();
    },
  };
  if (prefs.get('lab.settingsOpen', false)) drawer?.classList.add('open');

  if (presetEl) {
    const keyFor: Record<string, string> = { A1: '1', B1: '2', C1: '3', D1: '4', E1: '5', F1: '6', P1: '7', P2: '8', P3: '9', P4: '0' };
    const chip = (k: PresetKey) => iconBtn({
      text: k, label: `${k} · ${PRESETS[k].label} (${PRESETS[k].lens})`, key: keyFor[k], cls: 'mono',
      onClick: () => { applyPreset(k); renderOnce(); },
    });
    (['A1', 'B1', 'C1', 'D1', 'E1', 'F1'] as PresetKey[]).forEach((k) => { const b = chip(k); presetEl.appendChild(b); presetBtns.set(k, b); });
    const sepP = document.createElement('span');
    sepP.className = 'ui-sep mini';
    presetEl.appendChild(sepP);
    (['P1', 'P2', 'P3', 'P4'] as PresetKey[]).forEach((k) => { const b = chip(k); presetEl.appendChild(b); presetBtns.set(k, b); });
    const sepA = document.createElement('span');
    sepA.className = 'ui-sep mini';
    presetEl.appendChild(sepA);
    ASSEMBLY_KEYS.forEach((k, i) => { keyFor[k] = ASSEMBLY_HOTKEYS[i].toUpperCase(); const b = chip(k); presetEl.appendChild(b); presetBtns.set(k, b); });
  }

  if (modesEl) {
    const tacBtn = iconBtn({ icon: 'fingerprint-pattern', label: 'Optical-tactile vision', key: 'V', onClick: act.tactile });
    const gizBtn = iconBtn({ icon: 'axis-3d', label: 'Friction cones & gizmos', key: 'G', onClick: act.gizmos });
    const audBtn = iconBtn({ icon: 'volume-2', label: 'Audio', key: 'M', onClick: act.audio });
    modesEl.append(tacBtn, gizBtn, audBtn);
    toggles.push({ els: [tacBtn, document.getElementById('swTactile')], get: tactileOn });
    toggles.push({ els: [gizBtn, document.getElementById('swGizmos')], get: () => gizmos.group.visible });
    toggles.push({ els: [audBtn, document.getElementById('swAudio')], get: () => !audio.muted });
    audBtnEl = audBtn;
    document.getElementById('swTactile')?.addEventListener('click', act.tactile);
    document.getElementById('swGizmos')?.addEventListener('click', act.gizmos);
    document.getElementById('swAudio')?.addEventListener('click', act.audio);
  }
  toggles.push({ els: [document.getElementById('swCrack')], get: () => tasks.squeezeTargetN >= 18 });
  document.getElementById('swCrack')?.addEventListener('click', act.crack);

  // Settings: shading, nail finish
  const shadeSeg = segmented(document.getElementById('shadeSeg')!, (['pbr', 'clay', 'ao', 'wire'] as ShadeMode[]).map((m) => ({ id: m, text: m.toUpperCase(), tip: `Shading: ${m.toUpperCase()}` })), (id) => { applyShade(id as ShadeMode); if (paused) renderOnce(); });
  shadeSeg.btns.forEach((b) => b.parentElement?.classList.add('full'));
  const nailSeg = segmented(document.getElementById('nailSeg')!, [
    { id: 'titanium', text: 'Ti-6Al-4V', tip: 'Titanium nail plates (N cycles)', key: 'N' },
    { id: 'bare', text: 'Bare', tip: 'Bare fingertips (N cycles)', key: 'N' },
    { id: 'sapphire', text: 'Sapphire', tip: 'Sapphire lip (N cycles)', key: 'N' },
  ], (id) => { peelCtrl.nailFinish = id as NailFinishMode; evalSim(1 / 60); refreshHud(); if (paused) renderOnce(); });
  document.getElementById('nailSeg')?.classList.add('full');

  if (transEl) {
    transEl.append(iconBtn({ icon: 'rotate-ccw', label: 'Restart scene', key: 'R', onClick: act.restart }));
    transEl.append(iconBtn({ icon: 'skip-back', label: 'Step back one frame', key: '[', onClick: act.stepBack }));
    playBtn = iconBtn({ icon: 'pause', label: 'Pause', key: 'Space', onClick: act.play });
    transEl.append(playBtn);
    transEl.append(iconBtn({ icon: 'skip-forward', label: 'Step forward one frame', key: ']', onClick: act.stepFwd }));
    const sep = document.createElement('span');
    sep.className = 'ui-sep mini';
    transEl.appendChild(sep);
    for (const r of [0.05, 0.25, 0.5, 1.0]) {
      const b = iconBtn({ text: `${r}×`, label: `Playback speed ${r}×`, cls: 'mono rate-btn', onClick: () => { simRate = r; refreshHud(); } });
      transEl.appendChild(b);
      rateBtns.set(r, b);
    }
  }

  const bindRange = (id: string, fn: (v: number) => void) => {
    const el = document.getElementById(id) as HTMLInputElement | null;
    if (!el) return;
    el.oninput = () => { fn(Number(el.value)); syncSliders(); if (paused) renderOnce(); };
  };
  bindRange('slSq', (v) => { tasks.squeezeTargetN = v; evalSim(1 / 60); refreshHud(); });
  bindRange('slPh', (v) => { peelCtrl.eggPH = v; evalSim(1 / 60); refreshHud(); });
  bindRange('slExp', (v) => { renderer.post.uExposure.value = v; });
  bindRange('slDof', (v) => { renderer.post.uDofAmt.value = v; });
  bindRange('slFoc', (v) => { renderer.post.uFocusDist.value = v; });
  bindRange('slKey', (v) => { studio.keySoftbox.intensity = v; });
  bindRange('slRim', (v) => { studio.rimWindow.intensity = v; });

  const btnCopyCam = document.getElementById('btnCopyCam');
  if (btnCopyCam) {
    btnCopyCam.onclick = () => {
      const data = JSON.stringify({
        pos: cam.position.toArray().map((n) => +n.toFixed(2)),
        target: controls.target.toArray().map((n) => +n.toFixed(2)),
        fov: +cam.fov.toFixed(1),
        focusDist: +(renderer.post.uFocusDist.value as number).toFixed(1),
      });
      navigator.clipboard?.writeText(data).catch(() => {});
      btnCopyCam.classList.add('on');
      window.setTimeout(() => btnCopyCam.classList.remove('on'), 700);
    };
  }
  const btnSavePng = document.getElementById('btnSavePng');
  if (btnSavePng) {
    btnSavePng.onclick = () => {
      renderOnce();
      const a = document.createElement('a');
      a.download = `tendon_${activePreset.toLowerCase()}.png`;
      a.href = canvas.toDataURL('image/png');
      a.click();
    };
  }

  // Interface controls: settings, help, hide, readout, dim, reset
  const help = initHelp([
    { title: 'Scenes', rows: [
      { keys: ['1', '–', '6'], text: 'Board shots A1–F1 (bench, drive bay, egg pinch, brass catch, pen roll, micro gear)' },
      { keys: ['7', '8', '9', '0'], text: 'Full egg peel, joined at P1 the start, P2 the crown, P3 the half shells, P4 the base and bare egg' },
    ] },
    { title: 'Assembly', rows: ASSEMBLY_KEYS.map((k, i) => ({ keys: [ASSEMBLY_HOTKEYS[i].toUpperCase()], text: PRESETS[k].label })) },
    { title: 'Simulation', rows: [
      { keys: ['Space'], text: 'Play / pause' },
      { keys: ['['], text: 'Step back one frame' },
      { keys: [']'], text: 'Step forward one frame' },
      { keys: ['R'], text: 'Restart the current scene' },
      { keys: ['0.05×', '…', '1×'], text: 'Playback speed (bottom dock)' },
    ] },
    { title: 'Overlays & rig', rows: [
      { keys: ['V'], text: 'Optical-tactile vision' },
      { keys: ['G'], text: 'Friction cones & gizmos' },
      { keys: ['M'], text: 'Audio on / off' },
      { keys: ['N'], text: 'Cycle nail finish (Ti / bare / sapphire)' },
      { keys: ['F'], text: 'Over-torque test (21 N egg crush)' },
    ] },
    { title: 'Interface', rows: [
      { keys: ['`'], text: 'Settings panel (render, peel & grip, overlays)' },
      { keys: ['H'], text: 'Hide / show the interface (move the mouse to reveal the eye icon)' },
      { keys: ['?'], text: 'This help' },
      { keys: ['Esc'], text: 'Close help, then settings' },
    ] },
    { title: 'Mouse & touch', rows: [
      { keys: ['Drag'], text: 'Orbit the camera' },
      { keys: ['Wheel'], text: 'Zoom' },
      { keys: ['Right-drag'], text: 'Pan' },
    ] },
  ], { title: 'Tendon Lab · shortcuts', footnote: 'URL options: ?quality=low|medium|high|ultra · ?aa= · ?pr= · ?sharp= · ?clean (no interface) · ?nodim (never fade) · ?test (paused, deterministic).' });

  document.getElementById('btnSettings')?.addEventListener('click', () => act.settings());
  document.getElementById('btnCloseSettings')?.addEventListener('click', () => act.settings(false));
  document.getElementById('btnHelp')?.addEventListener('click', () => help.toggle());
  document.getElementById('btnHide')?.addEventListener('click', () => hideCtl.toggle());
  toggles.push({ els: [document.getElementById('btnSettings')], get: () => !!drawer?.classList.contains('open') });

  const applyReadout = (expanded: boolean, shown: boolean) => {
    readoutEl?.classList.toggle('expanded', expanded);
    document.body.classList.toggle('no-readout', !shown);
    if (btnReadoutMore) setBtnIcon(btnReadoutMore, expanded ? 'chevron-down' : 'chevron-up', expanded ? 'Fewer readouts' : 'More readouts');
    setOn(document.getElementById('swReadout'), shown);
  };
  applyReadout(prefs.get('lab.readoutOpen', false), prefs.get('lab.readoutShown', true));
  btnReadoutMore?.addEventListener('click', () => { const v = !readoutEl?.classList.contains('expanded'); prefs.set('lab.readoutOpen', v); applyReadout(v, !document.body.classList.contains('no-readout')); });
  document.getElementById('swReadout')?.addEventListener('click', () => { const v = document.body.classList.contains('no-readout'); prefs.set('lab.readoutShown', v); applyReadout(!!readoutEl?.classList.contains('expanded'), v); });
  setOn(document.getElementById('swDim'), dimCtl.isEnabled());
  document.getElementById('swDim')?.addEventListener('click', () => { dimCtl.setEnabled(!dimCtl.isEnabled()); setOn(document.getElementById('swDim'), dimCtl.isEnabled()); });
  document.getElementById('btnResetUi')?.addEventListener('click', () => {
    prefs.clear();
    resetSections(document);
    drawer?.classList.remove('open');
    applyReadout(false, true);
    dimCtl.setEnabled(true); setOn(document.getElementById('swDim'), true);
    refreshHud();
  });

  function refreshHud() {
    presetBtns.forEach((b, k) => setOn(b, k === activePreset));
    toggles.forEach((t) => { const on = t.get(); t.els.forEach((el) => setOn(el, on)); });
    shadeSeg.setActive(shade);
    nailSeg.setActive(peelCtrl.nailFinish);
    if (audBtnEl) setBtnIcon(audBtnEl, audio.muted ? 'volume-off' : 'volume-2');
    if (playBtn) { setBtnIcon(playBtn, paused ? 'play' : 'pause', paused ? 'Play' : 'Pause'); setOn(playBtn, !paused); }
    rateBtns.forEach((b, r) => setOn(b, Math.abs(simRate - r) < 0.01));

    const tel = physics.telemetry;
    const isPeel = isPeelPreset(activePreset);
    const isPinch = activePreset === 'C1';
    if (secScene) {
      secScene.hidden = !isPeel && !isPinch;
      secScene.querySelectorAll<HTMLElement>('[data-for]').forEach((el) => {
        el.hidden = el.dataset.for !== (isPeel ? 'peel' : 'pinch');
      });
    }
    const sStage = document.getElementById('sStage');
    if (sMs) sMs.textContent = `${lastMs.toFixed(2)} ms`;
    if (isPeel) {
      const pt = peelEgg.telemetry;
      const totGrip = tel.gripForceN + peelerPhysics.telemetry.gripForceN;
      const maxT = Math.max(tel.maxTensionN, peelerPhysics.telemetry.maxTensionN);
      const peakP = Math.max(tel.peakPressureKPa, peelerPhysics.telemetry.peakPressureKPa);
      if (sGrip) sGrip.textContent = `${totGrip.toFixed(1)} N (48-DOF)`;
      if (sTens) sTens.textContent = `${maxT.toFixed(1)} N (64c)`;
      if (sKpa) sKpa.textContent = `${peakP.toFixed(0)} kPa`;
      if (sClos) {
        if (pt.wetContactActive) { sClos.textContent = `WET μ=0.22`; sClos.className = 'accent'; }
        else { sClos.textContent = `PEEL ${Math.round(pt.peeledFraction * 100)}%`; sClos.className = 'ok'; }
      }
      if (sStage) sStage.textContent = `${peelCtrl.takeFrame?.phase ?? 'Egg peel'} · pH ${pt.eggPH.toFixed(1)}`;
    } else if (isAssembly(activePreset)) {
      const f = assembly.frame;
      if (sGrip) sGrip.textContent = `${(tel.gripForceN + peelerPhysics.telemetry.gripForceN).toFixed(1)} N (48-DOF)`;
      if (sTens) sTens.textContent = `${Math.max(tel.maxTensionN, peelerPhysics.telemetry.maxTensionN).toFixed(1)} N (64c)`;
      if (sKpa) sKpa.textContent = `${Math.max(tel.peakPressureKPa, peelerPhysics.telemetry.peakPressureKPa).toFixed(0)} kPa`;
      if (sClos) { sClos.textContent = f && f.done >= 1 ? 'WORKING' : `BUILD ${Math.round((f?.done ?? 0) * 100)}%`; sClos.className = f && f.done >= 1 ? 'ok' : 'accent'; }
      if (sStage) sStage.textContent = f?.status ?? '';
    } else {
      if (sGrip) sGrip.textContent = `${tel.gripForceN.toFixed(1)} N`;
      if (sTens) sTens.textContent = `${tel.maxTensionN.toFixed(1)} N`;
      if (sKpa) sKpa.textContent = `${tel.peakPressureKPa.toFixed(0)} kPa`;
      if (sClos) {
        if (tel.eggCracked) { sClos.textContent = 'FRACTURE'; sClos.className = 'warn'; }
        else if (tel.forceClosure) { sClos.textContent = 'LOCKED'; sClos.className = 'ok'; }
        else { sClos.textContent = 'OPEN'; sClos.className = ''; }
      }
      if (sStage) sStage.textContent = PRESETS[activePreset].label;
    }
    // The phase of the playing take (Reach, Squeeze, Lift...) and its scrubbable timeline bar.
    const label = isAssembly(activePreset) ? assembly.frame?.phase : isPeelPreset(activePreset) ? peelCtrl.takeFrame?.phase : phaseAt(tasks.takeId, loopTime(tasks.takeId, simTime));
    const phase = label ? ` · ${label.toUpperCase()}` : '';
    if (camInfo) camInfo.textContent = `${activePreset} ${PRESETS[activePreset].label}${phase} · ${PRESETS[activePreset].lens} · ${simRate}× · ${shade.toUpperCase()}`;
    const tl = activeTimeline();
    const curT = ((simTime % tl.length) + tl.length) % tl.length;
    const pct = `${((curT / Math.max(0.01, tl.length)) * 100).toFixed(2)}%`;
    if (tlPhase) tlPhase.textContent = label || PRESETS[activePreset].label;
    if (tlFill) tlFill.style.width = pct;
    if (tlHead) tlHead.style.left = pct;
    if (tlTime) tlTime.textContent = `${curT.toFixed(1)} / ${tl.length.toFixed(0)} s`;
    if (tlMarks && tlMarksKey !== tl.key) {
      tlMarksKey = tl.key;
      tlMarks.innerHTML = '';
      for (const ev of tl.events) {
        if (ev.t <= 0 || ev.t >= tl.length) continue;
        const m = document.createElement('span');
        m.className = 'tl-mark';
        m.style.left = `${((ev.t / tl.length) * 100).toFixed(2)}%`;
        m.title = `${ev.t.toFixed(1)} s · ${ev.label}`;
        tlMarks.appendChild(m);
      }
    }
  }

  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tgt = e.target as HTMLElement | null;
    // Space / Enter on a focused control activates that control (keyboard users), not the global shortcut.
    if ((e.key === ' ' || e.key === 'Enter') && tgt?.closest?.('button, a, [role=switch]')) return;
    const k = e.key.toLowerCase();
    if (e.key === 'Escape') { if (help.isOpen()) help.close(); else if (drawer?.classList.contains('open')) act.settings(false); return; }
    if (e.key === '?') { help.toggle(); e.preventDefault(); return; }
    if (help.isOpen()) return;
    if (k === 'h') hideCtl.toggle();
    else if (k === '`') act.settings();
    else if (k === 'v') act.tactile();
    else if (k === 'g') act.gizmos();
    else if (k === 'm') act.audio();
    else if (k === 'f') act.crack();
    else if (k === 'n') act.nail();
    else if (k === 'r') act.restart();
    else if (k === ' ') { act.play(); e.preventDefault(); }
    else if (k === '[') act.stepBack();
    else if (k === ']') act.stepFwd();
    else if (k >= '1' && k <= '6') { applyPreset((['A1', 'B1', 'C1', 'D1', 'E1', 'F1'] as PresetKey[])[Number(k) - 1]); renderOnce(); }
    else if (k === '7') { applyPreset('P1'); renderOnce(); }
    else if (k === '8') { applyPreset('P2'); renderOnce(); }
    else if (k === '9') { applyPreset('P3'); renderOnce(); }
    else if (k === '0') { applyPreset('P4'); renderOnce(); }
    else if (ASSEMBLY_KEYS[ASSEMBLY_HOTKEYS.indexOf(k)]) { applyPreset(ASSEMBLY_KEYS[ASSEMBLY_HOTKEYS.indexOf(k)]); renderOnce(); }
  });

  applyPreset('A1');
  renderOnce();

  // Deterministic `window.__lab` contract driven by the audits in tools/
  const vpMat = cam.projectionMatrix.clone();
  const rigDefaults = {
    key: studio.keySoftbox.intensity, rim: studio.rimWindow.intensity, lamp: bench.lampLight.intensity,
    sun: studio.shadowKey.intensity, practical: studio.practicalLamp.intensity, hemi: studio.hemi.intensity,
    env: world.environmentIntensity,
  };
  const labApi = {
    ready: true,
    boardReady: ['A1', 'B1', 'C1', 'D1', 'E1', 'F1'] as PresetKey[],
    peelReady: ['P1', 'P2', 'P3', 'P4'] as PresetKey[],
    setPreset: (k: PresetKey) => { applyPreset(k); renderOnce(); },
    setEggPH: (ph: number) => { peelCtrl.eggPH = ph; evalSim(1 / 60); renderOnce(); },
    setNailFinish: (mode: NailFinishMode) => { peelCtrl.nailFinish = mode; evalSim(1 / 60); refreshHud(); renderOnce(); },
    /** World-space fingertip probe for capture tools (`side`: 'holder' | 'peeler'). */
    tipWorld: (side: 'holder' | 'peeler', finger: 'Thumb' | 'Index' | 'Middle' | 'Ring' | 'Little') => {
      const h = side === 'peeler' ? peelerHand : isPeelPreset(activePreset) || isAssembly(activePreset) ? hand : soloHand();
      return {
        apex: h.getTipApexWorld(finger).toArray(),
        normal: h.getTipNormalWorld(finger).toArray(),
        nailEdge: h.getNailEdgeWorld(finger).toArray(),
      };
    },
    scenario: (id: ScenarioId) => {
      const match = (['A1', 'B1', 'C1', 'D1', 'E1', 'F1'] as PresetKey[]).find((k) => PRESETS[k].scenario === id && (id !== 'egg_pinch' || k === 'C1'));
      if (match) applyPreset(match);
      renderOnce();
    },
    setShade: (m: ShadeMode) => { applyShade(m); renderOnce(); },
    setGizmos: (on: boolean) => { gizmos.group.visible = on; gizmos.update(physics.telemetry.contacts); renderOnce(); },
    setSqueeze: (n: number) => { tasks.squeezeTargetN = n; evalSim(1 / 60); renderOnce(); },
    /** Switch the active preset between its board reference lens (shallow macro DoF) and the bokeh-0 default. */
    boardLens: (on = true) => {
      const p = PRESETS[activePreset];
      renderer.post.uDofAmt.value = on ? p.boardDof : p.dofAmt;
      renderer.dofMaxR = p.dofMaxR;
      syncSliders(); renderOnce();
    },
    setLook: (o: LookOverrides) => {
      if (o.exposure !== undefined) renderer.post.uExposure.value = o.exposure;
      if (o.sharp !== undefined) renderer.post.uSharp.value = o.sharp;
      if (o.dofAmt !== undefined) renderer.post.uDofAmt.value = o.dofAmt;
      if (o.dofMaxR !== undefined) renderer.dofMaxR = o.dofMaxR;
      if (o.focusDist !== undefined) renderer.post.uFocusDist.value = o.focusDist;
      if (o.lookPow !== undefined) renderer.post.uLookPow.value = o.lookPow;
      if (o.lookSat !== undefined) renderer.post.uLookSat.value = o.lookSat;
      if (o.key !== undefined) studio.keySoftbox.intensity = o.key;
      if (o.rim !== undefined) studio.rimWindow.intensity = o.rim;
      if (o.lamp !== undefined) bench.lampLight.intensity = o.lamp;
      if (o.sun !== undefined) studio.shadowKey.intensity = o.sun;
      if (o.practical !== undefined) studio.practicalLamp.intensity = o.practical;
      if (o.hemi !== undefined) studio.hemi.intensity = o.hemi;
      if (o.env !== undefined) { world.environmentIntensity = o.env; studioEnv.setScale(o.env); }
      if (o.tactile !== undefined) STUDIO.uTactile.value = o.tactile;
    },
    /** Light overrides from setLook persist across presets; this restores the authored rig. */
    resetRig: () => {
      studio.keySoftbox.intensity = rigDefaults.key;
      studio.rimWindow.intensity = rigDefaults.rim;
      bench.lampLight.intensity = rigDefaults.lamp;
      studio.shadowKey.intensity = rigDefaults.sun;
      studio.practicalLamp.intensity = rigDefaults.practical;
      studio.hemi.intensity = rigDefaults.hemi;
      world.environmentIntensity = rigDefaults.env;
      studioEnv.setScale(rigDefaults.env);
      syncSliders(); renderOnce();
    },
    setPaused: (p: boolean) => { paused = p; },
    setTime: (t: number) => { simTime = t; evalSim(1 / 60); renderOnce(); },
    advance: (dt: number, steps = 1, rate = 1) => {
      simRate = rate;
      for (let i = 0; i < steps; i++) {
        simTime += dt * rate;
        evalSim(dt * rate);
      }
      renderOnce();
    },
    renderN: (n = 1) => { for (let i = 0; i < n; i++) renderOnce(); },
    getCam: () => ({
      pos: cam.position.toArray(),
      target: controls.target.toArray(),
      up: cam.up.toArray(),
      fov: cam.fov,
      focusDist: renderer.post.uFocusDist.value as number,
    }),
    setCam: (c: { pos?: number[]; target?: number[]; up?: number[]; fov?: number; focusDist?: number }) => {
      if (c.pos) cam.position.set(c.pos[0], c.pos[1], c.pos[2]);
      if (c.target) controls.target.set(c.target[0], c.target[1], c.target[2]);
      if (c.up) cam.up.set(c.up[0], c.up[1], c.up[2]);
      if (c.fov) { cam.fov = c.fov; cam.updateProjectionMatrix(); }
      if (c.focusDist !== undefined) renderer.post.uFocusDist.value = c.focusDist;
      cam.lookAt(controls.target);
      controls.update();
      renderOnce();
    },
    timeFrames: (n = 30) => {
      const gl = renderer.gl.getContext();
      renderer.render(world, fx, cam, simTime);
      gl.finish();
      const t0 = performance.now();
      for (let i = 0; i < n; i++) renderer.render(world, fx, cam, simTime);
      gl.finish();
      return (performance.now() - t0) / n;
    },
    refreshHud,
    stats: () => ({
      calls: renderer.stats.calls,
      tris: renderer.stats.tris,
      bvhTris: bench.bvhTris,
      handPolys: hand.meta.polys,
      cables: hand.tendons.cableCount,
      sanitized: hand.sanitized,
    }),
    invariants: () => {
      const savedPreset = activePreset;
      const savedSq = tasks.squeezeTargetN;
      const out: { name: string; value: string; ok: boolean }[] = [];

      // 1. CAD Hand, 32 tendons & sanitized geometry
      out.push({
        name: 'm2 · CAD MK-IV hand GLB loaded',
        value: `${hand.meta.meshes} meshes / ${hand.meta.polys} polys / ${hand.meta.dof} DOF`,
        ok: hand.meta.meshes >= 140 && hand.meta.dof === 24,
      });
      out.push({
        name: 'm3 · 32 braided Dyneema tendons taut (honest pen/capstan err)',
        value: `32 cables · T=[${physics.telemetry.minTensionN.toFixed(2)}, ${physics.telemetry.maxTensionN.toFixed(1)}] N · pen=${physics.telemetry.maxCablePen.toFixed(3)} · err=${physics.telemetry.cableLengthErrMm.toFixed(3)} mm`,
        ok: hand.tendons.cableCount === 32 && physics.telemetry.minTensionN >= 0.8 && physics.telemetry.maxCablePen < 0.05 && physics.telemetry.cableLengthErrMm < 0.05,
      });

      // 2. C1 Safe Egg Pinch Force-Closure (3.2 N < 18 N)
      tasks.squeezeTargetN = 3.2;
      applyPreset('C1');
      const tC1 = { ...physics.telemetry };
      const c1Thumb = hand.getTipApexWorld('Thumb');
      const c1Index = hand.getTipApexWorld('Index');
      const spanC1 = c1Index.x - c1Thumb.x;
      const dyC1 = Math.abs(c1Index.y - c1Thumb.y);
      out.push({
        name: 'm3 · C1 egg pinch force-closure (safe 3.2 N)',
        value: `span=${spanC1.toFixed(2)} cm dy=${dyC1.toFixed(2)} cm · F=${tC1.gripForceN.toFixed(2)} N · slip=${tC1.maxSlipMmS.toFixed(2)} mm/s · closure=${tC1.forceClosure}`,
        ok: tC1.forceClosure && !tC1.eggCracked && tC1.maxSlipMmS === 0 && tC1.maxPadObjPen === 0 && dyC1 < 0.25,
      });

      // 3. C1 Over-Torque Egg Fracture Threshold (> 18 N) & Zero Bone/Egg Penetration!
      tasks.squeezeTargetN = 21.0;
      evalSim(1 / 60);
      const eggCtr = new Vector3(bench.meta.eggCenter[0], bench.meta.eggCenter[1] + 1.45, bench.meta.eggCenter[2]);
      const idxDipC1 = hand.getJointWorld('Index_DIP');
      const thmIpC1 = hand.getJointWorld('Thumb_IP');
      const minEggBoneClear = Math.min(idxDipC1.distanceTo(eggCtr), thmIpC1.distanceTo(eggCtr)) - bench.meta.eggRadius;
      out.push({
        name: 'm3 · C1 egg over-torque fracture (> 18 N) & zero bone clip',
        value: `F=${physics.telemetry.gripForceN.toFixed(1)} N · cracked=${physics.telemetry.eggCracked} · boneClear=${(minEggBoneClear * 10).toFixed(1)} mm`,
        ok: physics.telemetry.eggCracked && EGG_STATE.uCrack.value > 0.3 && minEggBoneClear > 0.35,
      });
      tasks.squeezeTargetN = 3.2;

      // 4. D1 0.05x Ballistic 220 g Brass Sphere Catch & Impedance Recoil
      applyPreset('D1');
      const tD1 = { ...physics.telemetry };
      out.push({
        name: 'm3 · D1 220 g brass catch impedance & force-closure',
        value: `contacts=${tD1.contacts.length} · F=${tD1.gripForceN.toFixed(1)} N · Tmax=${tD1.maxTensionN.toFixed(1)} N · closure=${tD1.forceClosure}`,
        ok: tD1.contacts.length >= 4 && tD1.forceClosure && tD1.maxTensionN > 8.0,
      });

      // 5. E1 Fountain Pen Midline 3-Finger Tripod Roll — ZERO palm/carapace/bone clip AND all 3 fingertips flush on grip!
      applyPreset('E1');
      const tE1 = { ...physics.telemetry };
      const e1Audit = tasks.getLastCollisionReport(soloHand());
      const e1Caps = soloHand().getBoneCapsulesWorld().filter((c) => c.name.startsWith('Carapace_'));
      let minCarapaceClear = 99;
      for (const cap of e1Caps) {
        const d = segSegDist(tasks.lastPenSegment.a, tasks.lastPenSegment.b, cap.a, cap.b) - (tasks.lastPenSegment.radius + cap.radius);
        if (d < minCarapaceClear) minCarapaceClear = d;
      }
      const penTripodMm = tasks.lastPenTripodMaxErrCm * 10;
      const [eI, eM, eT] = tasks.lastPenErrsCm.map((e) => (e * 10).toFixed(1));
      out.push({
        name: 'm3 · E1 fountain pen 3-finger tripod & zero palm/carapace clip',
        value: `contacts=${tE1.contacts.length} · err(I/M/T)=${eI}/${eM}/${eT} mm · carapaceClear=${(minCarapaceClear * 10).toFixed(1)} mm · worstPen=${(e1Audit.worstPenCm * 10).toFixed(1)} mm (${e1Audit.worstOffender})`,
        ok: tE1.contacts.length >= 3 && tE1.forceClosure && minCarapaceClear > 0.10 && e1Audit.worstPenCm <= 0.06 && penTripodMm < 3.5,
      });

      // 6. F1 16 mm Micro Spur-Gear 3D Tripod Pinch & Zero DIP Bearing Collision!
      applyPreset('F1');
      const tF1 = { ...physics.telemetry };
      const f1Glow = hand.materials.tipSilicone.Index.contact.uTactileGlow.value;
      const f1IdxTip = hand.getTipApexWorld('Index');
      const f1ThmTip = hand.getTipApexWorld('Thumb');
      const f1DipClear = Math.min(
        hand.getJointWorld('Index_DIP').distanceTo(bench.props.spurGear!.position),
        hand.getJointWorld('Thumb_IP').distanceTo(bench.props.spurGear!.position),
      ) - 0.99;
      const f1Dz = Math.abs(f1ThmTip.z - f1IdxTip.z);
      out.push({
        name: 'm3 · F1 16 mm micro spur-gear 3D pinch & zero bearing clip',
        value: `contacts=${tF1.contacts.length} · glow=${f1Glow.toFixed(2)} · dz=${(f1Dz * 10).toFixed(1)} mm · dipClear=${(f1DipClear * 10).toFixed(1)} mm`,
        ok: tF1.contacts.length === 3 && tF1.forceClosure && f1Glow > 0.5 && f1Dz < 0.25 && f1DipClear > 0.35,
      });

      // 7. Zero Backwards Finger Hyper-Extension + Whole-Hand 360° Zero Inter-Finger / Prop Clipping Across ALL 6 Presets (A1-F1)!
      let maxMcpFlex = -99;
      let worstAllCm = 0;
      let worstAllTag = 'none';
      const presetAuditSummaries: string[] = [];
      for (const pk of ['A1', 'B1', 'C1', 'D1', 'E1', 'F1'] as PresetKey[]) {
        applyPreset(pk);
        for (const fk of ['index', 'middle', 'ring', 'little'] as const) {
          maxMcpFlex = Math.max(maxMcpFlex, soloHand().pose[fk][1]);
        }
        const rep = tasks.getLastCollisionReport(soloHand());
        presetAuditSummaries.push(`${pk}:${(rep.worstPenCm * 10).toFixed(1)}mm`);
        if (rep.worstPenCm > worstAllCm) {
          worstAllCm = rep.worstPenCm;
          worstAllTag = `${pk} ${rep.worstOffender}`;
        }
      }
      out.push({
        name: 'm3 · zero backwards hyper-extension across A1–F1 & BVH mesh',
        value: `maxMcpFlex=${(maxMcpFlex * 180 / Math.PI).toFixed(1)}° · bvhTris=${bench.bvhTris}`,
        ok: maxMcpFlex <= 0.10 && physics.telemetry.jointLimitViolation === 0 && bench.bvhTris >= 3000,
      });
      out.push({
        name: 'm4 · whole-hand 360° zero inter-finger & prop clipping (A1–F1)',
        value: `[${presetAuditSummaries.join(' ')}] · worst=${(worstAllCm * 10).toFixed(1)} mm (${worstAllTag})`,
        ok: worstAllCm <= 0.06,
      });

      // 8. The two-handed peel (P1-P4): both hands' tendons taut, all 120 shards off, no cross-hand clipping.
      let worstPeelCm = 0;
      let worstPeelTag = 'none';
      const peelAuditSummaries: string[] = [];
      let minBimanualT = 99;
      let maxBimanualPen = 0;
      let maxBimanualJViol = 0;
      for (const pk of ['P1', 'P2', 'P3', 'P4'] as PeelPresetKey[]) {
        applyPreset(pk);
        const rep = peelCtrl.audit(hand, peelerHand);
        peelAuditSummaries.push(`${pk}:${(rep.worstPenCm * 10).toFixed(1)}mm`);
        if (rep.worstPenCm > worstPeelCm) {
          worstPeelCm = rep.worstPenCm;
          worstPeelTag = `${pk} ${rep.worstOffender}`;
        }
        minBimanualT = Math.min(minBimanualT, physics.telemetry.minTensionN, peelerPhysics.telemetry.minTensionN);
        maxBimanualPen = Math.max(maxBimanualPen, physics.telemetry.maxCablePen, peelerPhysics.telemetry.maxCablePen);
        maxBimanualJViol = Math.max(maxBimanualJViol, physics.telemetry.jointLimitViolation, peelerPhysics.telemetry.jointLimitViolation);
      }
      // The bare egg in the air, held by its wet surface: one second into "Show".
      simTime = peelTake(bench.meta.eggCenter).events.find((e) => e.label === 'Show')!.t + 1;
      evalSim(1 / 60);
      const shown = { ...peelEgg.telemetry };
      out.push({
        name: 'm8 · dual chiral MK-IV-N hands (48 DOF, 64 tendons, sapphire nail lips)',
        value: `2×24 DOF · 64 cables · minT=${minBimanualT.toFixed(2)} N · cablePen=${maxBimanualPen.toFixed(3)} · jViol=${maxBimanualJViol.toFixed(3)}`,
        ok: hand.meta.dof === 24 && peelerHand.meta.dof === 24 && hand.chiral === 1 && peelerHand.chiral === -1 && minBimanualT >= 0.8 && maxBimanualPen < 0.05 && maxBimanualJViol === 0,
      });
      out.push({
        name: 'm10 · 120-shard shell all off, bare egg held wet (Show)',
        value: `shards=${peelEgg.meta.shardCount} · peeled=${Math.round(shown.peeledFraction * 100)}% · on the granite=${shown.fallenShards} · wet grip=${shown.wetContactActive}`,
        ok: peelEgg.meta.shardCount === 120 && shown.peeledFraction > 0.9999 && shown.fallenShards >= 100 && shown.wetContactActive,
      });
      out.push({
        name: 'm11 · 48-DOF bimanual 360° zero cross-hand & prop clipping (P1–P4)',
        value: `[${peelAuditSummaries.join(' ')}] · worst=${(worstPeelCm * 10).toFixed(1)} mm (${worstPeelTag})`,
        ok: worstPeelCm <= 0.08,
      });

      tasks.squeezeTargetN = savedSq;
      applyPreset(savedPreset);
      return out;
    },
    /** The playing take (A1-F1): loop time, phase, expected and measured contacts, rig and prop, for audit:takes. */
    take: () => {
      if (isPeelPreset(activePreset) || isAssembly(activePreset)) return null;
      const id = tasks.takeId;
      const tc = loopTime(id, simTime);
      const prop = tasks.lastPropPos;
      return {
        id, tc, length: TAKES[id].length, phase: phaseAt(id, tc), events: TAKES[id].events, windows: TAKES[id].contacts,
        contacts: physics.telemetry.contacts.length, rig: readRig(soloHand()), prop: prop ? prop.toArray() : null,
        penErrMm: tasks.scenario === 'pen_roll' ? tasks.lastPenErrsCm.map((e) => +(e * 10).toFixed(2)) : null,

      };
    },
    assemblyReady: ASSEMBLY_KEYS,
    /** The playing assembly scene: schedule and the frame on screen, for audit:assembly. */
    assembly: () => assembly.active && { id: assembly.active.id, length: assembly.active.length, events: assembly.active.events, frame: assembly.frame, left: readRig(hand), right: readRig(peelerHand) },
    /** Egg radius (cm) at a height above its base. */
    eggRadiusAt: (y: number) => eggOvoidRadiusAtY(y, peelEgg.meta.heightCm, peelEgg.meta.maxRadiusCm),
    /** The playing peel take: schedule and the frame on screen, for audit:cycle. */
    peelTake: () => {
      const tk = peelTake(bench.meta.eggCenter), f = peelCtrl.takeFrame;
      return {
        length: tk.length, events: tk.events, taps: tk.taps,
        frame: f && {
          left: readRig(hand), right: readRig(peelerHand), egg: f.eggPos.toArray(), fade: f.fade, phase: f.phase, crack: f.crack,
          leftHolds: f.leftHolds, rightHolds: f.rightHolds, leftN: f.leftN, rightN: f.rightN,
          pieces: Object.fromEntries(Object.entries(f.pieces).map(([k, p]) => [k, { peel: p.peel, fallAge: p.fallAge }])),
        },
        shards: peelEgg.shardPositions(),
      };
    },
    /** Palm-frame (PalmRoot: +X along the fingers, +Y dorsal, +Z towards the thumb) fingertips, pads and joints of the
     *  single lab hand, plus the palm's world matrix, for designing grips against the real geometry. */
    handProbe: () => {
      const h = soloHand();
      h.root.updateMatrixWorld(true);
      const palm = h.nodes.PalmRoot!;
      const inv = palm.matrixWorld.clone().invert();
      const loc = (v: Vector3) => v.applyMatrix4(inv).toArray().map((x) => +x.toFixed(2));
      const F = ['Thumb', 'Index', 'Middle', 'Ring', 'Little'] as const;
      const joints = Object.keys(h.nodes).filter((k) => /_(CMC|MCP|PIP|DIP|IP)$/.test(k));
      return {
        tips: Object.fromEntries(F.map((f) => [f, { apex: loc(h.getTipApexWorld(f)), normal: h.getTipNormalWorld(f).transformDirection(inv).toArray().map((x) => +x.toFixed(2)) }])),
        joints: Object.fromEntries(joints.map((j) => [j, loc(h.getJointWorld(j))])),
        palmWorld: palm.matrixWorld.toArray().map((x) => +x.toFixed(3)),
        pose: h.pose,
      };
    },
    auditCollisions: () => isAssembly(activePreset) ? assembly.audit(hand, peelerHand) : isPeelPreset(activePreset) ? peelCtrl.audit(hand, peelerHand) : tasks.getLastCollisionReport(soloHand()),
    peelTelemetry: () => ({
      ...peelEgg.telemetry,
      peelFrontCount: peelEgg.telemetry.peelFrontWorld.length,
    }),
    probe: () => {
      cam.updateMatrixWorld();
      vpMat.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      const dist = cam.position.distanceTo(controls.target);
      const h = renderer.size.h || 1080;
      const uPerPx = (2 * Math.tan((cam.fov * Math.PI) / 360)) / h;
      return {
        t: simTime,
        rate: simRate,
        preset: activePreset,
        scenario: tasks.scenario,
        vp: Array.from(vpMat.elements),
        cam: { pos: cam.position.toArray(), target: controls.target.toArray(), dist, fov: cam.fov, uPerPx },
        calls: renderer.stats.calls,
        tris: renderer.stats.tris,
        cables: hand.tendons.cableCount,
        telemetry: {
          gripForceN: +physics.telemetry.gripForceN.toFixed(2),
          maxTensionN: +physics.telemetry.maxTensionN.toFixed(2),
          peakPressureKPa: +physics.telemetry.peakPressureKPa.toFixed(1),
          forceClosure: physics.telemetry.forceClosure,
          eggCracked: physics.telemetry.eggCracked,
        },
      };
    },
  };
  (window as unknown as { __lab: typeof labApi }).__lab = labApi;

  // Live deterministic animation loop (respects slow-motion `simRate` 0.05x / 0.25x / 1x)
  let prev = performance.now();
  const loop = (now: number) => {
    const dt = Math.min((now - prev) / 1000, 0.05);
    prev = now;
    if (!paused) {
      simTime += dt * simRate;
      evalSim(dt * simRate);
      controls.update();
      renderOnce();
      refreshHud();
    } else if (!testMode) {
      controls.update();
      renderOnce();
    }
    requestAnimationFrame(loop);
  };
  if (!testMode) requestAnimationFrame(loop);

  return { renderer, world, cam, controls, bench, hand, peelerHand, peelEgg, physics, peelerPhysics, tasks, peelCtrl, gizmos, audio };
}
