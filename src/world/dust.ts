/**
 * TENDON LAB — Drifting Precision Workshop Micro-Dust Motes
 * Soft backlit airborne specks catching the cool 7200 K skylight rim & warm 2700 K bench glow
 * (adds subtle Leica macro atmosphere in A1 & D1 with < 0.05 ms GPU cost).
 */
import { AdditiveBlending, BufferAttribute, BufferGeometry, Points, ShaderMaterial } from 'three';

export interface DustMotes {
  points: Points;
  update(t: number): void;
  dispose(): void;
}

export function createDustMotes(count = 220): DustMotes {
  const pos = new Float32Array(count * 3);
  const seed = new Float32Array(count * 3);

  let rng = 20261207;
  const rand = () => {
    rng = (rng * 1664525 + 1013904223) >>> 0;
    return rng / 4294967296;
  };

  for (let i = 0; i < count; i++) {
    pos[i * 3 + 0] = (rand() - 0.5) * 44;
    pos[i * 3 + 1] = 1.5 + rand() * 24;
    pos[i * 3 + 2] = -18 + rand() * 30;
    seed[i * 3 + 0] = rand() * 6.283;
    seed[i * 3 + 1] = 0.6 + rand() * 1.4; // size factor
    seed[i * 3 + 2] = rand();             // cool vs warm tint mix
  }

  const geom = new BufferGeometry();
  geom.setAttribute('position', new BufferAttribute(pos, 3));
  geom.setAttribute('aSeed', new BufferAttribute(seed, 3));

  const mat = new ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uOpacity: { value: 0.42 } },
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute vec3 aSeed;
      uniform float uTime;
      varying float vAlpha;
      varying float vTint;
      void main(){
        vec3 p = position;
        float ph = aSeed.x + uTime * 0.22;
        p.x += sin(ph * 0.8 + p.y * 0.15) * 0.65;
        p.y += cos(ph * 0.55 + p.x * 0.12) * 0.42;
        p.z += sin(ph * 0.65 - p.y * 0.1) * 0.50;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float dist = max(-mv.z, 2.0);
        gl_PointSize = clamp((28.0 * aSeed.y) / dist, 1.2, 4.8);
        vAlpha = smoothstep(4.0, 14.0, dist) * (1.0 - smoothstep(42.0, 75.0, dist)) * (0.45 + 0.55 * sin(ph * 1.7));
        vTint = aSeed.z;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying float vAlpha;
      varying float vTint;
      void main(){
        float r = length(gl_PointCoord - 0.5) * 2.0;
        if (r > 1.0) discard;
        float soft = pow(1.0 - r * r, 2.2);
        vec3 col = mix(vec3(0.68, 0.80, 1.0), vec3(1.0, 0.78, 0.50), vTint);
        gl_FragColor = vec4(col * soft * vAlpha * uOpacity, soft * vAlpha * uOpacity);
      }`,
  });

  const points = new Points(geom, mat);
  points.frustumCulled = false;

  return {
    points,
    update(t: number) { mat.uniforms.uTime.value = t; },
    dispose() { geom.dispose(); mat.dispose(); },
  };
}
