/** Shading modes for any group of parts (`shade.ts`): PBR / AO keep each part's own material, Clay and Wire swap it. */
import type { Material, Mesh, Object3D } from 'three';

export type ShadeMode = 'pbr' | 'clay' | 'ao' | 'wire';
export function shadeGroup(root: Object3D, mode: ShadeMode, clay: Material, wire: Material) {
  root.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    m.userData.ownMaterial ??= m.material;
    m.material = mode === 'clay' ? clay : mode === 'wire' ? wire : (m.userData.ownMaterial as Material);
  });
}
