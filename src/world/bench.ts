/**
 * TENDON LAB — AAA Metrology Bench, 3D Recessed M6 Granite, Hero Props & Twilight Workshop Loader
 * Binds new AAA CAD parts (`GraniteM6Inserts`, `GraniteM6Bores`, `PropPenFeed`, `WorkshopSkylightMullion*`,
 * `WorkshopScopeBezel`, `WorkshopScopeKnob*`, `WorkshopShelf`, `WorkshopCabinetL`) + `three-mesh-bvh` colliders
 * + live oscilloscope telemetry hook!
 */
import { Group, Mesh, PointLight, type Material } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshBVH } from 'three-mesh-bvh';
import { createBenchMaterials, loadBenchTextures, type BenchMaterials } from './materials';
import { sanitizeWorld, type SanitizeReport } from './sanitize';

export interface BenchMeta {
  scale: string;
  pedestalMount: [number, number, number];
  pedestalRightMount?: [number, number, number];
  eggCradlePos: [number, number, number];
  eggCenter: [number, number, number];
  eggApexY: number;
  eggRadius: number;
  lampBulbPos: [number, number, number];
  skylightPos: [number, number, number];
  meshes: number;
  polys: number;
}

export interface MetrologyBench {
  group: Group;
  meta: BenchMeta;
  materials: BenchMaterials;
  bvhTris: number;
  sanitized: SanitizeReport;
  props: {
    egg: Mesh | null;
    cradle: Mesh | null;
    brassSphere: Mesh | null;
    penGroup: Group;
    spurGear: Mesh | null;
    m1StandIn: Group;
    granite: Mesh | null;
  };
  lampLight: PointLight;
  /**
   * The six large amber orbs on the rear shelf only exist to become lens bokeh (WorkshopAmberLED_3..8). Shown only
   * while the depth-of-field pass is on; with a sharp lens they would read as glowing balls. The three small
   * oscilloscope panel LEDs (_0.._2) are real lights and always stay.
   */
  setLensOrbs(dofAmt: number): void;
  setShade(mode: 'pbr' | 'clay' | 'ao' | 'wire'): void;
  setScenarioProps(preset: string): void;
  update(t: number, tensionNorm?: number, pressureNorm?: number): void;
  dispose(): void;
}

const COLLIDER_NAMES = new Set([
  'GraniteBreadboard',
  'PedestalPost',
  'PedestalRightPost',
  'BrassEggCradle',
  'HeroEgg',
  'PropBrassSphere',
  'PropSpurGear',
]);

export async function loadMetrologyBench(anisotropy = 8): Promise<MetrologyBench> {
  const [tex, meta, gltf] = await Promise.all([
    loadBenchTextures(anisotropy),
    fetch(new URL('models/bench_meta.json', document.baseURI).href).then((r) => r.json() as Promise<BenchMeta>),
    new GLTFLoader().loadAsync(new URL('models/bench_props.glb', document.baseURI).href),
  ]);

  const materials = createBenchMaterials(tex);
  const group = new Group();
  group.name = 'MetrologyBenchWorld';

  const penGroup = new Group();
  penGroup.name = 'FountainPenAssembly';
  const m1StandIn = new Group();
  m1StandIn.name = 'M1StandInHand';

  const originals = new Map<Mesh, Material>();
  const lensOrbs: Mesh[] = [];
  let egg: Mesh | null = null;
  let cradle: Mesh | null = null;
  let brassSphere: Mesh | null = null;
  let spurGear: Mesh | null = null;
  let granite: Mesh | null = null;
  let bvhTris = 0;

  const meshes: Mesh[] = [];
  gltf.scene.traverse((o) => {
    const m = o as Mesh;
    if (m.isMesh) meshes.push(m);
  });

  for (const m of meshes) {
    const n = m.name;
    let mat: Material = materials.titanium;
    let cast = true;
    let recv = true;

    if (n === 'GraniteBreadboard') { mat = materials.granite; cast = false; granite = m; }
    else if (n === 'GraniteM6Inserts') { mat = materials.m6Stainless; cast = false; }
    else if (n === 'GraniteM6Bores') { mat = materials.m6Bore; cast = false; }
    else if (n === 'PedestalPost' || n === 'PedestalSaddle' || n === 'PedestalRightPost' || n === 'PedestalRightSaddle') { mat = materials.anodized; }
    else if (n === 'PedestalBolts' || n === 'PedestalRightBolts' || n === 'CalipersSteel') { mat = materials.stainless; }
    else if (n === 'CalipersDial') { mat = materials.calipersDial; }
    else if (n === 'BrassEggCradle') { mat = materials.brass; cradle = m; }
    else if (n === 'HeroEgg') { mat = materials.egg; egg = m; }
    else if (n === 'PropBrassSphere') { mat = materials.brass; brassSphere = m; }
    else if (n === 'PropPenEbonite' || n === 'PropPenFeed') { mat = materials.ebonite; }
    else if (n === 'PropPenBrass' || n === 'PropPenSection') { mat = materials.brass; }
    else if (n === 'PropPenNib') { mat = materials.goldNib; }
    else if (n === 'PropSpurGear') { mat = materials.brassGear; spurGear = m; }
    else if (n.startsWith('M1StandIn')) { mat = materials.carbon; }
    else if (n === 'WorkshopBackWall' || n === 'WorkshopLeftWall' || n === 'WorkshopSkylightSlope' || n.startsWith('WorkshopSkylightMullion')) {
      mat = materials.workshopWall; cast = false;
    }
    else if (n === 'WorkshopLitWall') { mat = materials.workshopLitWall; cast = false; recv = false; }
    else if (n === 'WorkshopRearBench' || n === 'WorkshopShelf') { mat = materials.walnutBench; cast = false; }
    else if (n.startsWith('WorkshopCabinet') || n === 'WorkshopScopeBody' || n === 'WorkshopScopeBezel') { mat = materials.workshopCabinet; cast = false; }
    // Environment round 2 (11 Dec): pulls, latches and gauge blocks are steel; brackets anodized; cases, manuals and
    // acoustic tiles stay in the dark cabinet finish so the rear stays quiet.
    else if (n.startsWith('WorkshopPull') || n.startsWith('WorkshopLatch') || n.startsWith('WorkshopGaugeBlock')) { mat = materials.stainless; cast = false; }
    else if (n.startsWith('WorkshopBracket') || n.startsWith('WorkshopCaseSeam')) { mat = materials.anodized; cast = false; }
    else if (n.startsWith('WorkshopCase') || n.startsWith('WorkshopManual') || n.startsWith('WorkshopAcousticTile')) { mat = materials.workshopCabinet; cast = false; }
    else if (n === 'WorkshopGaugeCase') { mat = materials.walnutBench; cast = false; }
    else if (n.startsWith('WorkshopScopeKnob')) { mat = materials.anodized; cast = false; }
    else if (n.startsWith('WorkshopLampArm') || n === 'WorkshopLampShade') { mat = materials.lampShade; cast = false; }
    else if (n === 'WorkshopSkylightPane') { mat = materials.skylightPane; cast = false; recv = false; }
    else if (n === 'WorkshopLampBulb') { mat = materials.lampBulb; cast = false; recv = false; }
    else if (n.startsWith('WorkshopAmberLED')) {
      mat = materials.amberLed; cast = false; recv = false;
      if (Number(n.replace(/\D+/g, '')) >= 3) lensOrbs.push(m);
    }
    else if (n === 'WorkshopScopeScreen') { mat = materials.scopeScreen; cast = false; recv = false; }

    m.material = mat;
    m.castShadow = cast;
    m.receiveShadow = recv;
    originals.set(m, mat);

    if (COLLIDER_NAMES.has(n) && m.geometry) {
      const g = m.geometry as unknown as { boundsTree?: MeshBVH; index?: { count: number }; attributes: { position: { count: number } } };
      g.boundsTree = new MeshBVH(m.geometry);
      bvhTris += g.index ? g.index.count / 3 : g.attributes.position.count / 3;
    }
  }

  for (const m of meshes) {
    if (m.name.startsWith('PropPen')) penGroup.add(m);
    else if (m.name.startsWith('M1StandIn')) m1StandIn.add(m);
  }
  group.add(gltf.scene, penGroup, m1StandIn);

  if (brassSphere) brassSphere.position.set(2.5, 1.85, 2.2);
  penGroup.position.set(1.5, 8.8, 0.8);
  penGroup.rotation.set(0.08, -0.35, -0.42);
  if (spurGear) spurGear.position.set(2.2, 2.0, 2.4);

  const lampLight = new PointLight(0xffa64d, 250, 95, 1.75) // was 480: it and the rear panel laid a warm wash over the table's right side;
  lampLight.position.set(meta.lampBulbPos[0], meta.lampBulbPos[1] - 1.4, meta.lampBulbPos[2] + 1.0);
  group.add(lampLight);

  const sanitized = sanitizeWorld(group);

  const pedestalLeftMeshes: Mesh[] = [];
  const pedestalRightMeshes: Mesh[] = [];
  const caliperMeshes: Mesh[] = [];
  for (const m of meshes) {
    if (m.name.startsWith('PedestalRight')) pedestalRightMeshes.push(m);
    else if (m.name.startsWith('Pedestal')) pedestalLeftMeshes.push(m);
    if (m.name.startsWith('Calipers')) caliperMeshes.push(m);
  }
  const setScenarioProps = (preset: string) => {
    const isPeel = preset === 'P1' || preset === 'P2' || preset === 'P3' || preset === 'P4';
    const showEgg = preset === 'A1' || preset === 'B1' || preset === 'C1';
    const showPedLeft = preset === 'A1' || preset === 'P1';
    const showPedRight = preset === 'P1';
    for (const pm of pedestalLeftMeshes) pm.visible = showPedLeft;
    for (const pm of pedestalRightMeshes) pm.visible = showPedRight;
    for (const cm of caliperMeshes) cm.visible = showEgg || preset === 'P1';
    if (egg) egg.visible = showEgg;
    if (cradle) cradle.visible = showEgg || isPeel;
    if (brassSphere) brassSphere.visible = preset === 'D1';
    penGroup.visible = preset === 'E1';
    if (spurGear) spurGear.visible = preset === 'F1';
  };
  setScenarioProps('A1');

  return {
    group,
    meta,
    materials,
    bvhTris: Math.round(bvhTris),
    sanitized,
    props: { egg, cradle, brassSphere, penGroup, spurGear, m1StandIn, granite },
    lampLight,
    setShade(mode) {
      originals.forEach((orig, mesh) => {
        if (mode === 'pbr' || mode === 'ao') mesh.material = orig;
        else if (mode === 'clay') mesh.material = materials.clay;
        else if (mode === 'wire') mesh.material = materials.wire;
      });
    },
    setScenarioProps,
    setLensOrbs(dofAmt: number) {
      const on = dofAmt > 0.1;
      for (const o of lensOrbs) o.visible = on;
    },
    update(t: number, tensionNorm = 0.35, pressureNorm = 0.25) {
      materials.scopeScreen.uniforms.uTime.value = t;
      materials.scopeScreen.uniforms.uTension.value = tensionNorm;
      materials.scopeScreen.uniforms.uPressure.value = pressureNorm;
    },
    dispose() {
      materials.dispose();
    },
  };
}
