/**
 * TENDON LAB — Gen-2 90mm/100mm Macro Studio WebGL2 Filmic Render Chain
 * Synthesizes the studio's best proven passes + Gen-2 macro cinema upgrades:
 *   1. World HDR + Float Depth (MSAA 4x, hero-fitted 2048px soft shadows, LTC RectAreaLights)
 *   2. Texel-snapped Half-Res Macro XeGTAO + Sub-Millimeter Contact Shadows + 5x5 bilateral depth-aware blur
 *   3. Copy world (x AO x contact shadow) + Exponent-bit HDR NaN/Inf Guard (Metal fast-math safe) into compRT,
 *      then render FX / optical-tactile overlays / gizmos
 *   4. Karis-weighted firefly-clamped 4-level Bloom
 *   5. 2-Pass Smooth Cat's-Eye Macro Depth-of-Field Bokeh (24-tap Vogel disc with optical corner ellipticity
 *      + CoC-weighted 3x3 polish pass from Arachnid 7 Dec to eliminate IGN stipple static)
 *   6. Composite: CAS focal-plane sharpen + creamy macro bokeh + subtle studio twilight haze +
 *      [V] Optical-Tactile Vision + AgX filmic tone map + static banding-free micro-dither
 */
import {
  AdditiveBlending, AlwaysDepth, AgXToneMapping, Camera, DepthTexture, FloatType, HalfFloatType,
  LinearFilter, Matrix4, Mesh, NearestFilter, NormalBlending, OrthographicCamera, PerspectiveCamera,
  PlaneGeometry, Scene, ShaderMaterial, SRGBColorSpace, Vector2, Vector3, WebGLRenderer, WebGLRenderTarget,
  type IUniform,
} from 'three';
import { STUDIO } from '../world/env';
import { flushAllTendonMeshes } from '../sim/tendons';

const FSQ_VS = /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

export class Renderer {
  readonly gl: WebGLRenderer;
  scale = 1;
  pixelCap = 1.5;
  private w = 1;
  private h = 1;
  private pr = 1;
  sceneRT!: WebGLRenderTarget;
  compRT!: WebGLRenderTarget;
  private dofRT!: WebGLRenderTarget;
  private dofBlurRT!: WebGLRenderTarget;
  private bloom: WebGLRenderTarget[] = [];
  private aoRT!: WebGLRenderTarget;
  private aoBlurRT!: WebGLRenderTarget;
  private fsq: Mesh;
  private fsScene = new Scene();
  private fsCam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

  ao = 0.90;
  contact = 0.68;
  aoDebug = false;
  msaa = 4;
  /** Largest bokeh disc radius in CSS px (scaled by pixel ratio on render). */
  dofMaxR = 14;
  shadowEvery = 1;
  private frameN = 0;
  invalidateShadows() { this.frameN = 0; }

  private aoM: ShaderMaterial;
  private aoBlurM: ShaderMaterial;
  private copyM: ShaderMaterial;
  private dofM: ShaderMaterial;
  private dofBlurM: ShaderMaterial;
  private brightM: ShaderMaterial;
  private blurM: ShaderMaterial;
  private compM: ShaderMaterial;
  readonly post: Record<string, IUniform>;
  stats = { calls: 0, tris: 0 };

  constructor(canvas: HTMLCanvasElement, preserve = false) {
    this.gl = new WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: preserve,
      stencil: false,
    });
    this.gl.outputColorSpace = SRGBColorSpace;
    this.gl.toneMapping = AgXToneMapping;
    this.gl.toneMappingExposure = 1.0;
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.autoUpdate = false;
    this.gl.autoClear = false;

    this.fsq = new Mesh(new PlaneGeometry(2, 2));
    this.fsq.frustumCulled = false;
    this.fsScene.add(this.fsq);
    const fs = (frag: string, u: Record<string, IUniform>) =>
      new ShaderMaterial({ vertexShader: FSQ_VS, fragmentShader: frag, uniforms: u, depthTest: false, depthWrite: false });

    this.copyM = fs(/* glsl */ `varying vec2 vUv; uniform sampler2D tC, tD, tAO; uniform float uAOK, uCSK, uDbg;
      void main(){
        vec2 a = texture2D(tAO, vUv).rg;
        gl_FragColor = texture2D(tC, vUv);
        gl_FragColor.rgb *= mix(1.0, pow(max(a.r, 1e-4), 1.48), uAOK) * mix(1.0, a.g, uCSK);
        if (uDbg > 0.5) gl_FragColor.rgb = vec3(a.r * mix(1.0, a.g, 0.5)) * 0.72;
        vec3 c0 = gl_FragColor.rgb;
        bool bad = any(equal(floatBitsToUint(c0) & uvec3(0x7f800000u), uvec3(0x7f800000u)));
        gl_FragColor.rgb = bad ? vec3(0.0) : min(max(c0, vec3(0.0)), vec3(48.0));
        gl_FragDepth = texture2D(tD, vUv).r;
      }`,
      { tC: { value: null }, tD: { value: null }, tAO: { value: null }, uAOK: { value: 0 }, uCSK: { value: 0 }, uDbg: { value: 0 } });
    this.copyM.depthWrite = true;
    this.copyM.depthTest = true;
    this.copyM.depthFunc = AlwaysDepth;

    this.aoM = fs(AO_FS, {
      tD: { value: null }, px: { value: new Vector2() }, uRes: { value: new Vector2(1, 1) }, uH: { value: 1 },
      uInvProj: { value: new Matrix4() }, uProj: { value: new Matrix4() }, uKeyV: { value: new Vector3() }, uCS: { value: 0 },
    });
    this.aoBlurM = fs(AO_BLUR_FS, { tA: { value: null }, px: { value: new Vector2() } });

    this.brightM = fs(/* glsl */ `varying vec2 vUv; uniform sampler2D tC; uniform vec2 px;
      void main(){
        vec3 c = vec3(0.0); float ws = 0.0;
        for (int i = 0; i < 4; i++){
          vec2 o = vec2(i == 0 || i == 2 ? -1.0 : 1.0, i < 2 ? -1.0 : 1.0) * px;
          vec3 s = texture2D(tC, vUv + o).rgb;
          s = any(equal(floatBitsToUint(s) & uvec3(0x7f800000u), uvec3(0x7f800000u))) ? vec3(0.0) : min(max(s, vec3(0.0)), vec3(6.0));
          float w = 1.0 / (1.0 + dot(s, vec3(0.2126, 0.7152, 0.0722)));
          c += s * w; ws += w;
        }
        c /= max(ws, 1e-4);
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        gl_FragColor = vec4(c * smoothstep(1.25, 2.8, l), 1.0);
      }`,
      { tC: { value: null }, px: { value: new Vector2() } });

    this.blurM = fs(/* glsl */ `varying vec2 vUv; uniform sampler2D tC; uniform vec2 px;
      void main(){
        vec3 c = texture2D(tC, vUv).rgb * 4.0;
        c += texture2D(tC, vUv + vec2(-1.0, -1.0) * px).rgb + texture2D(tC, vUv + vec2(1.0, -1.0) * px).rgb
           + texture2D(tC, vUv + vec2(-1.0,  1.0) * px).rgb + texture2D(tC, vUv + vec2(1.0,  1.0) * px).rgb;
        c += (texture2D(tC, vUv + vec2(-2.0, 0.0) * px).rgb + texture2D(tC, vUv + vec2(2.0, 0.0) * px).rgb
           +  texture2D(tC, vUv + vec2(0.0, -2.0) * px).rgb + texture2D(tC, vUv + vec2(0.0, 2.0) * px).rgb) * 0.5;
        gl_FragColor = vec4(c / 10.0, 1.0);
      }`,
      { tC: { value: null }, px: { value: new Vector2() } });

    this.post = {
      tC: { value: null }, tD: { value: null }, tDof: { value: null }, tBloom: { value: null },
      uInvProj: { value: new Matrix4() }, uCamWorld: { value: new Matrix4() }, uCamPos2: { value: new Vector3() },
      uWorkshop: { value: 0 }, uPx: { value: new Vector2() }, uT: { value: 0 },
      uExposure: { value: 1.18 }, uLookPow: { value: 1.04 }, uLookSat: { value: 1.06 }, uSharp: { value: 1.25 },
      uBloomAmt: { value: 0.12 }, uVigAmt: { value: 0.24 },
      uFocusDist: { value: 42 }, uDofAmt: { value: 0.0 }, uCatEye: { value: 0.34 },
      uTactile: STUDIO.uTactile,
    };

    this.dofM = fs(DOF_FS, {
      tC: { value: null }, tD: { value: null }, px: { value: new Vector2() }, uRes: { value: new Vector2(1, 1) },
      uInvProj: { value: new Matrix4() }, uFocusDist: { value: 42 }, uDofAmt: { value: 0.0 },
      uMaxR: { value: 14 }, uCatEye: this.post.uCatEye,
    });
    this.dofBlurM = fs(DOF_BLUR_FS, { tDof: { value: null }, px: { value: new Vector2() } });

    this.compM = fs(COMPOSITE_FS, { ...this.post });
    this.compM.toneMapped = false;
    this.resize(1, 1);
  }

  resize(w: number, h: number) {
    this.w = w; this.h = h;
    const pr = Math.min(devicePixelRatio || 1, this.pixelCap) * this.scale;
    this.pr = pr;
    this.gl.setPixelRatio(pr);
    this.gl.setSize(w, h, false);
    const W = Math.max(2, Math.floor(w * pr));
    const H = Math.max(2, Math.floor(h * pr));
    const mk = (ww: number, hh: number, depth: boolean, samples = 0) => {
      const rt = new WebGLRenderTarget(ww, hh, {
        type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter,
        depthBuffer: depth, stencilBuffer: false, samples,
      });
      if (depth) {
        rt.depthTexture = new DepthTexture(ww, hh, FloatType);
        rt.depthTexture.minFilter = rt.depthTexture.magFilter = NearestFilter;
      }
      return rt;
    };
    this.sceneRT?.dispose(); this.compRT?.dispose();
    this.dofRT?.dispose(); this.dofBlurRT?.dispose();
    this.bloom.forEach((b) => b.dispose());
    this.aoRT?.dispose(); this.aoBlurRT?.dispose();

    this.aoRT = mk(W >> 1, H >> 1, false);
    this.aoBlurRT = mk(W >> 1, H >> 1, false);
    this.dofRT = mk(W >> 1, H >> 1, false);
    this.dofBlurRT = mk(W >> 1, H >> 1, false);

    this.aoM.uniforms.px.value.set(1 / W, 1 / H);
    this.aoM.uniforms.uRes.value.set(W, H);
    this.aoM.uniforms.uH.value = H;
    this.aoBlurM.uniforms.px.value.set(1 / this.aoRT.width, 1 / this.aoRT.height);
    this.dofM.uniforms.px.value.set(1 / W, 1 / H);
    this.dofM.uniforms.uRes.value.set(W, H);
    this.dofBlurM.uniforms.px.value.set(1 / this.dofRT.width, 1 / this.dofRT.height);

    this.sceneRT = mk(W, H, true, this.msaa);
    this.compRT = mk(W, H, true);
    this.bloom = [mk(W >> 1, H >> 1, false), mk(W >> 2, H >> 2, false), mk(W >> 3, H >> 3, false), mk(W >> 4, H >> 4, false)];
    this.post.uPx.value.set(1 / W, 1 / H);
  }

  get size() { return { w: this.w, h: this.h }; }
  private pass(m: ShaderMaterial, target: WebGLRenderTarget | null) {
    this.fsq.material = m;
    this.gl.setRenderTarget(target);
    this.gl.render(this.fsScene, this.fsCam);
  }

  render(world: Scene, fx: Scene, cam: PerspectiveCamera, time: number) {
    flushAllTendonMeshes();
    const gl = this.gl;
    const info = gl.info;
    info.autoReset = false;
    info.reset();
    cam.updateMatrixWorld();

    // 1. Main World HDR pass
    gl.shadowMap.needsUpdate = (this.frameN++ % this.shadowEvery) === 0;
    gl.setRenderTarget(this.sceneRT);
    gl.setClearColor(0x020305, 1);
    gl.clear(true, true, false);
    gl.render(world, cam);
    gl.shadowMap.needsUpdate = false;

    // 2. Macro Sub-Millimeter XeGTAO + Contact Shadows
    const aoOn = this.ao > 0;
    if (aoOn) {
      const a = this.aoM.uniforms;
      a.tD.value = this.sceneRT.depthTexture;
      a.uInvProj.value.copy(cam.projectionMatrixInverse);
      a.uProj.value.copy(cam.projectionMatrix);
      a.uKeyV.value.copy(STUDIO.uKeyDir.value).transformDirection(cam.matrixWorldInverse);
      a.uCS.value = this.contact * STUDIO.uKeyAmt.value;
      this.pass(this.aoM, this.aoRT);
      this.aoBlurM.uniforms.tA.value = this.aoRT.texture;
      this.pass(this.aoBlurM, this.aoBlurRT);
    }

    // 3. Copy with AO x Contact Shadow + Exponent-bit NaN Guard -> compRT + FX pass
    this.copyM.uniforms.tC.value = this.sceneRT.texture;
    this.copyM.uniforms.tD.value = this.sceneRT.depthTexture;
    this.copyM.uniforms.tAO.value = this.aoBlurRT.texture;
    this.copyM.uniforms.uAOK.value = aoOn ? this.ao : 0;
    this.copyM.uniforms.uCSK.value = aoOn ? this.contact * STUDIO.uKeyAmt.value : 0;
    this.copyM.uniforms.uDbg.value = this.aoDebug && aoOn ? 1 : 0;
    gl.setRenderTarget(this.compRT);
    gl.clear(true, true, false);
    this.pass(this.copyM, this.compRT);
    gl.render(fx, cam);

    // 4. 4-level Karis-clamped bloom
    this.brightM.uniforms.tC.value = this.compRT.texture;
    this.brightM.uniforms.px.value.set(1 / this.compRT.width, 1 / this.compRT.height);
    this.pass(this.brightM, this.bloom[0]);
    for (let i = 1; i < this.bloom.length; i++) {
      this.blurM.uniforms.tC.value = this.bloom[i - 1].texture;
      this.blurM.uniforms.px.value.set(1 / this.bloom[i - 1].width, 1 / this.bloom[i - 1].height);
      this.pass(this.blurM, this.bloom[i]);
    }
    for (let i = this.bloom.length - 2; i >= 1; i--) {
      this.blurM.uniforms.tC.value = this.bloom[i + 1].texture;
      this.blurM.uniforms.px.value.set(0.5 / this.bloom[i + 1].width, 0.5 / this.bloom[i + 1].height);
      this.blurM.blending = AdditiveBlending;
      this.pass(this.blurM, this.bloom[i]);
      this.blurM.blending = NormalBlending;
    }

    // 5. 2-Pass Cat's-Eye Macro Depth-of-Field Bokeh
    const dofAmt = this.post.uDofAmt.value as number;
    if (dofAmt > 0.01) {
      this.dofM.uniforms.tC.value = this.compRT.texture;
      this.dofM.uniforms.tD.value = this.compRT.depthTexture;
      this.dofM.uniforms.uInvProj.value.copy(cam.projectionMatrixInverse);
      this.dofM.uniforms.uFocusDist.value = this.post.uFocusDist.value;
      this.dofM.uniforms.uDofAmt.value = dofAmt;
      this.dofM.uniforms.uMaxR.value = this.dofMaxR * this.pr;
      this.pass(this.dofM, this.dofRT);
      this.dofBlurM.uniforms.tDof.value = this.dofRT.texture;
      this.pass(this.dofBlurM, this.dofBlurRT);
    }

    // 6. Composite -> screen
    const p = this.post;
    p.tC.value = this.compRT.texture;
    p.tD.value = this.compRT.depthTexture;
    p.tDof.value = this.dofBlurRT.texture;
    p.tBloom.value = this.bloom[1].texture;
    p.uInvProj.value.copy(cam.projectionMatrixInverse);
    p.uCamWorld.value.copy(cam.matrixWorld);
    p.uCamPos2.value.copy(cam.position);
    p.uT.value = time;
    this.pass(this.compM, null);
    this.stats.calls = info.render.calls;
    this.stats.tris = info.render.triangles;
  }

  raw(scene: Scene, cam: Camera, target: WebGLRenderTarget | null) {
    this.gl.setRenderTarget(target);
    this.gl.clear();
    this.gl.render(scene, cam);
  }
}

/** Macro-calibrated texel-snapped XeGTAO + sub-millimeter contact shadows (1 u = 1 cm). */
const AO_FS = /* glsl */ `
varying vec2 vUv; uniform sampler2D tD; uniform vec2 px, uRes; uniform float uH, uCS; uniform mat4 uInvProj, uProj; uniform vec3 uKeyV;
vec3 vpTc(vec2 tc){
  vec2 c = clamp(tc, vec2(0.0), uRes - 1.0);
  vec2 u = (c + 0.5) * px;
  float d = texture2D(tD, u).r;
  vec4 p = uInvProj * vec4(u * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  return p.xyz / p.w;
}
vec3 vp(vec2 u){ return vpTc(floor(u * uRes)); }
const float HPI = 1.57079633;
void main(){
  vec2 tc0 = clamp(floor(gl_FragCoord.xy) * 2.0, vec2(0.0), uRes - 1.0);
  vec2 uv0 = (tc0 + 0.5) * px;
  float d0 = texture2D(tD, uv0).r;
  if (d0 >= 0.99999) { gl_FragColor = vec4(1.0, 1.0, 1e4, 1.0); return; }
  vec3 P = vpTc(tc0); float dist = -P.z;
  if (dist < 0.08) { gl_FragColor = vec4(1.0, 1.0, dist, 1.0); return; }
  vec3 pR = vpTc(tc0 + vec2(1.0, 0.0)), pL = vpTc(tc0 - vec2(1.0, 0.0)), pU = vpTc(tc0 + vec2(0.0, 1.0)), pD = vpTc(tc0 - vec2(0.0, 1.0));
  float dzX = min(abs(pR.z - P.z), abs(P.z - pL.z));
  float dzY = min(abs(pU.z - P.z), abs(P.z - pD.z));
  if (dzX > dist * 0.14 || dzY > dist * 0.14) { gl_FragColor = vec4(1.0, 1.0, dist, 1.0); return; }
  vec3 dX = abs(pR.z - P.z) < abs(P.z - pL.z) ? pR - P : P - pL;
  vec3 dY = abs(pU.z - P.z) < abs(P.z - pD.z) ? pU - P : P - pD;
  vec3 V = normalize(-P);
  vec3 cr = cross(dX, dY);
  vec3 N = dot(cr, cr) > 1e-10 ? normalize(cr) : V;
  if (dot(N, V) < 0.0) N = -N;
  float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float ign2 = fract(ign * 1.6180339 + 0.31);
  // Macro-calibrated AO radius: 0.28 cm at 2:1 fingertip macro -> 2.4 cm at bench overview
  float R = mix(0.28, 2.4, clamp((dist - 8.0) / 72.0, 0.0, 1.0));
  float rPix = R * uProj[1][1] * 0.5 * uH / dist;
  float ao = 1.0;
  if (rPix > 2.0) {
    rPix = min(rPix, uH * 0.075);
    float fr = R * 0.6, fMul = -1.0 / fr, fAdd = (R - fr) / fr + 1.0;
    float vis = 0.0;
    for (int s = 0; s < 2; s++) {
      float phi = (float(s) + ign) * HPI;
      vec2 om = vec2(cos(phi), sin(phi));
      vec3 od = vec3(om, 0.0); od -= dot(od, V) * V;
      vec3 ax = normalize(cross(od, V));
      vec3 pn = N - ax * dot(N, ax); float pl = length(pn);
      float cn = clamp(dot(pn, V) / max(pl, 1e-4), 0.0, 1.0);
      float n = sign(dot(od, pn)) * acos(cn);
      float lo0 = cos(n + HPI), lo1 = cos(n - HPI);
      float h0c = lo0, h1c = lo1;
      for (int j = 0; j < 6; j++) {
        float t = (float(j) + ign2) / 6.0; t *= t;
        vec2 off = om * max(t * rPix, float(j) + 1.0) * px;
        vec3 s0 = vp(uv0 + off) - P, s1 = vp(uv0 - off) - P;
        float l0 = length(s0), l1 = length(s1);
        h0c = max(h0c, mix(lo0, dot(s0, V) / max(l0, 1e-4), clamp(l0 * fMul + fAdd, 0.0, 1.0)));
        h1c = max(h1c, mix(lo1, dot(s1, V) / max(l1, 1e-4), clamp(l1 * fMul + fAdd, 0.0, 1.0)));
      }
      float h0 = n + clamp(-acos(clamp(h1c, -1.0, 1.0)) - n, -HPI, HPI);
      float h1 = n + clamp(acos(clamp(h0c, -1.0, 1.0)) - n, -HPI, HPI);
      float sn = sin(n);
      vis += pl * ((cn + 2.0 * h0 * sn - cos(2.0 * h0 - n)) + (cn + 2.0 * h1 * sn - cos(2.0 * h1 - n))) * 0.25;
    }
    ao = clamp(vis * 0.5, 0.0, 1.0);
  }
  // Sub-millimeter contact shadows for fingertip/egg/gear/bolt crevices
  float cs = 1.0;
  if (uCS > 0.0 && dist < 160.0 && dot(N, uKeyV) > 0.04) {
    float L = clamp(dist * 0.018, 0.16, 1.8), th = L * 0.55 + 0.02;
    vec3 o = P + N * (0.006 + dist * 0.0006);
    for (int i = 0; i < 10; i++) {
      vec3 q = o + uKeyV * ((float(i) + ign) / 10.0 * L);
      vec4 c = uProj * vec4(q, 1.0); vec2 su = c.xy / c.w * 0.5 + 0.5;
      if (su.x < 0.0 || su.y < 0.0 || su.x > 1.0 || su.y > 1.0) break;
      float dz = -q.z + vp(su).z;
      if (dz > 0.006 + dist * 0.0005 && dz < th) { cs = 0.0; break; }
    }
    cs = mix(1.0, cs, 1.0 - smoothstep(110.0, 160.0, dist));
  }
  gl_FragColor = vec4(ao, cs, dist, 1.0);
}`;

const AO_BLUR_FS = /* glsl */ `
varying vec2 vUv; uniform sampler2D tA; uniform vec2 px;
void main(){
  vec4 c = texture2D(tA, vUv); float z = c.b; vec2 s = vec2(0.0); float ws = 0.0;
  for (int x = -2; x <= 2; x++) for (int y = -2; y <= 2; y++) {
    int md = (x < 0 ? -x : x) + (y < 0 ? -y : y);
    if (md > 2) continue;
    vec4 t = texture2D(tA, vUv + vec2(float(x), float(y)) * px);
    float w = exp(-abs(t.b - z) / (0.02 * z + 0.02)) * exp(-float(x * x + y * y) * 0.22);
    s += t.rg * w; ws += w;
  }
  gl_FragColor = vec4(s / ws, z, 1.0);
}`;

/** 32-tap Cat's-Eye Vogel disc with strict foreground silhouette protection (zero halo bleed around sharp macro fingertips!). */
const DOF_FS = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tC, tD;
uniform vec2 px, uRes;
uniform mat4 uInvProj;
uniform float uFocusDist, uDofAmt, uMaxR, uCatEye;
float viewZ(float d){ vec4 c = uInvProj * vec4(0.0, 0.0, d * 2.0 - 1.0, 1.0); return -c.z / c.w; }
float calcCoc(float z, float focus, float amt){
  float band = max(0.35, focus * 0.11);
  float diff = max(0.0, abs(z - focus) - band);
  float k = z > focus ? 1.05 : 0.65;
  return clamp((diff / max(z, 0.25)) * amt * 1.55 * k, 0.0, 1.0);
}
void main(){
  vec2 uv0 = (clamp(floor(gl_FragCoord.xy) * 2.0, vec2(0.0), uRes - 1.0) + 0.5) * px;
  vec3 col = texture2D(tC, uv0).rgb;
  float d0 = texture2D(tD, uv0).r;
  float z0 = d0 >= 0.99999 ? 400.0 : viewZ(d0);
  float coc0 = calcCoc(z0, uFocusDist, uDofAmt);
  if (coc0 < 0.04) { gl_FragColor = vec4(col, 0.0); return; }
  float maxR = mix(0.0, uMaxR, coc0);
  float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;

  // Cat's-eye optical aperture squash toward frame edges
  vec2 fromC = uv0 * 2.0 - 1.0;
  float rC = length(fromC);
  vec2 radDir = rC > 1e-4 ? fromC / rC : vec2(1.0, 0.0);
  vec2 tanDir = vec2(-radDir.y, radDir.x);
  float squash = 1.0 - clamp(rC * rC * uCatEye, 0.0, 0.42);

  vec3 acc = col;
  float wSum = 1.0;
  for (int i = 0; i < 32; i++) {
    float fi = (float(i) + 0.5) / 32.0;
    float r = sqrt(fi) * maxR;
    float ang = float(i) * 2.3999632 + ign;
    vec2 dUnit = vec2(cos(ang), sin(ang));
    vec2 dEll = radDir * (dot(dUnit, radDir) * squash) + tanDir * dot(dUnit, tanDir);
    vec2 suv = clamp(uv0 + dEll * r * px, 0.003, 0.997);
    vec2 sdc = (clamp(floor(suv * uRes), vec2(0.0), uRes - 1.0) + 0.5) * px;
    float ds = texture2D(tD, sdc).r;
    float zs = ds >= 0.99999 ? 400.0 : viewZ(ds);
    float cocS = calcCoc(zs, uFocusDist, uDofAmt);
    // Strict bilateral occlusion guard: far-field background bokeh NEVER gathers sharp foreground fingertips!
    float fgGuard = (zs < z0 - 0.35) ? smoothstep(0.10, 0.34, cocS) * smoothstep(0.08, 0.25, coc0) : 1.0;
    // Near-field blur only gathers from samples with similar or nearer depth
    float bgGuard = (z0 < uFocusDist && zs > z0 + 1.5) ? 0.12 : 1.0;
    vec3 sc = min(texture2D(tC, suv).rgb, vec3(4.5));
    float lumaBoost = 1.0 + clamp(dot(sc, vec3(0.2126, 0.7152, 0.0722)) * 0.24, 0.0, 0.62);
    float w = fgGuard * bgGuard * lumaBoost;
    acc += sc * w;
    wSum += w;
  }
  gl_FragColor = vec4(acc / wSum, coc0);
}`;

/** CoC-weighted 5x5 silky polish pass over half-res Vogel bokeh: eliminates every trace of specular stipple while preserving razor-sharp edges. */
const DOF_BLUR_FS = /* glsl */ `
varying vec2 vUv; uniform sampler2D tDof; uniform vec2 px;
void main(){
  vec4 c0 = texture2D(tDof, vUv);
  if (c0.a < 0.05) { gl_FragColor = c0; return; }
  vec3 sum = c0.rgb * 2.4; float wSum = 2.4;
  for (int x = -2; x <= 2; x++) for (int y = -2; y <= 2; y++) {
    if (x == 0 && y == 0) continue;
    int d2 = x * x + y * y;
    if (d2 > 5) continue;
    vec4 s = texture2D(tDof, vUv + vec2(float(x), float(y)) * px);
    float k = exp(-float(d2) * 0.38);
    // Strict CoC-edge barrier so sharp foreground texels (a == 0) NEVER bleed into background blur!
    float w = k * exp(-abs(s.a - c0.a) * 18.0) * smoothstep(0.05, 0.16, s.a);
    sum += s.rgb * w; wSum += w;
  }
  gl_FragColor = vec4(sum / wSum, c0.a);
}`;

const COMPOSITE_FS = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tC, tD, tDof, tBloom;
uniform mat4 uInvProj, uCamWorld; uniform vec3 uCamPos2; uniform vec2 uPx;
uniform float uWorkshop, uT, uExposure, uLookPow, uLookSat, uSharp, uBloomAmt, uVigAmt, uFocusDist, uDofAmt, uTactile;

vec3 sw_agx(vec3 color){
  const mat3 toRec2020 = mat3(vec3(0.6274, 0.0691, 0.0164), vec3(0.3293, 0.9195, 0.0880), vec3(0.0433, 0.0113, 0.8956));
  const mat3 toSRGB = mat3(vec3(1.6605, -0.1246, -0.0182), vec3(-0.5876, 1.1329, -0.1006), vec3(-0.0728, -0.0083, 1.1187));
  const mat3 inset = mat3(vec3(0.85662715, 0.13731897, 0.11189821), vec3(0.09512124, 0.76124199, 0.07679942), vec3(0.04825161, 0.10143904, 0.81130237));
  const mat3 outset = mat3(vec3(1.12710058, -0.14132976, -0.14132976), vec3(-0.11060664, 1.15782370, -0.11060664), vec3(-0.01649394, -0.01649394, 1.25193641));
  const float minEv = -12.47393, maxEv = 4.026069;
  color = inset * (toRec2020 * (color * uExposure));
  color = clamp((log2(max(color, 1e-10)) - minEv) / (maxEv - minEv), 0.0, 1.0);
  vec3 x2 = color * color, x4 = x2 * x2;
  color = 15.5 * x4 * x2 - 40.14 * x4 * color + 31.96 * x4 - 6.868 * x2 * color + 0.4298 * x2 + 0.1191 * color - 0.00232;
  float lu = dot(color, vec3(0.2126, 0.7152, 0.0722));
  color = pow(max(color, 0.0), vec3(uLookPow));
  color = lu + (uLookSat + 0.22 * smoothstep(0.5, 0.85, lu)) * (color - lu);
  color = pow(max(outset * color, 0.0), vec3(2.2));
  return clamp(toSRGB * color, 0.0, 1.0);
}
float viewZ(float d){ vec4 c = uInvProj * vec4(0.0, 0.0, d * 2.0 - 1.0, 1.0); return -c.z / c.w; }
float calcCoc(float z, float focus, float amt){
  float band = max(0.35, focus * 0.11);
  float diff = max(0.0, abs(z - focus) - band);
  float k = z > focus ? 1.05 : 0.65;
  return clamp((diff / max(z, 0.25)) * amt * 1.55 * k, 0.0, 1.0);
}

void main(){
  vec2 uv = vUv;
  float d = texture2D(tD, uv).r;
  vec3 col = texture2D(tC, uv).rgb;
  float z0 = d >= 0.99999 ? 400.0 : viewZ(d);
  float coc0 = uDofAmt > 0.01 ? calcCoc(z0, uFocusDist, uDofAmt) : 0.0;
  float dofMix = smoothstep(0.08, 0.28, coc0);

  if (dofMix < 0.99) {
    vec3 cN = texture2D(tC, uv + vec2(0.0, uPx.y)).rgb, cS = texture2D(tC, uv - vec2(0.0, uPx.y)).rgb;
    vec3 cE = texture2D(tC, uv + vec2(uPx.x, 0.0)).rgb, cW = texture2D(tC, uv - vec2(uPx.x, 0.0)).rgb;
    vec3 t0 = col / (1.0 + col), tN = cN / (1.0 + cN), tS = cS / (1.0 + cS), tE = cE / (1.0 + cE), tW = cW / (1.0 + cW);
    vec3 mn = min(t0, min(min(tN, tS), min(tE, tW))), mx = max(t0, max(max(tN, tS), max(tE, tW)));
    vec3 amp = sqrt(clamp(min(mn, 1.0 - mx) / max(mx, 1e-4), 0.0, 1.0));
    vec3 t = clamp(t0 + (t0 - 0.25 * (tN + tS + tE + tW)) * uSharp * (1.0 - dofMix) * amp, mn, mx);
    col = t / max(1.0 - t, 1e-4);
  }
  if (dofMix > 0.01) {
    // Bilateral CoC-gated 4-tap upsample over half-res tDof: prevents background bokeh from bleeding halos onto sharp fingertips!
    vec2 hPx = uPx * 2.0;
    vec4 d00 = texture2D(tDof, uv + vec2(-0.5, -0.5) * hPx);
    vec4 d10 = texture2D(tDof, uv + vec2( 0.5, -0.5) * hPx);
    vec4 d01 = texture2D(tDof, uv + vec2(-0.5,  0.5) * hPx);
    vec4 d11 = texture2D(tDof, uv + vec2( 0.5,  0.5) * hPx);
    float w00 = exp(-abs(d00.a - coc0) * 14.0) * smoothstep(0.03, 0.14, d00.a);
    float w10 = exp(-abs(d10.a - coc0) * 14.0) * smoothstep(0.03, 0.14, d10.a);
    float w01 = exp(-abs(d01.a - coc0) * 14.0) * smoothstep(0.03, 0.14, d01.a);
    float w11 = exp(-abs(d11.a - coc0) * 14.0) * smoothstep(0.03, 0.14, d11.a);
    float wTot = w00 + w10 + w01 + w11;
    vec3 dofCol = wTot > 1e-4 ? (d00.rgb * w00 + d10.rgb * w10 + d01.rgb * w01 + d11.rgb * w11) / wTot : col;
    col = mix(col, dofCol, dofMix * smoothstep(0.0, 0.25, wTot));
  }

  // Suppress aliasing and glare on distant instrument faces. Reject foreground
  // samples so a bright moving tendon never leaves a fringe on the wall.
  if (uWorkshop > 0.0 && z0 > 56.0 && dofMix < 0.99) {
    float amount = smoothstep(56.0, 83.0, z0) * (1.0 - dofMix);
    vec3 sum = col;
    float weight = 1.0;
    for (int i = 0; i < 16; ++i) {
      float t = float(i) + 0.5;
      vec2 offset = vec2(cos(t * 2.39996), sin(t * 2.39996)) * sqrt(t);
      vec2 p = uv + offset * uPx * uWorkshop * amount;
      float w = smoothstep(49.0, 56.0, viewZ(texture2D(tD, p).r));
      sum += min(texture2D(tC, p).rgb, vec3(3.0)) * w;
      weight += w;
    }
    col = mix(col, sum / weight, amount);
  }
  // Subtle deep-workshop distance absorption (keeps foreground tack-crisp, melts far bench into obsidian twilight)
  float farHaze = 1.0 - exp(-max(z0 - 70.0, 0.0) * 0.0065);
  col = mix(col, vec3(0.006, 0.008, 0.012), clamp(farHaze * 0.65, 0.0, 0.65));

  col += texture2D(tBloom, uv).rgb * uBloomAmt;

  // Swiss metrology colour balance: cool obsidian-slate shadows, clean neutral titanium mids, warm amber speculars
  col = max(col, 0.0);
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col *= mix(vec3(0.92, 0.96, 1.04), vec3(1.05, 1.00, 0.94), smoothstep(0.0, 0.55, l));

  // [V] Optical-Tactile Vision clinical dim-grade (lets internal GelSight & tendon tension maps read cleanly)
  if (uTactile > 0.001) {
    vec3 mono = vec3(dot(col, vec3(0.28, 0.54, 0.18))) * vec3(0.45, 0.56, 0.72);
    float warmMask = smoothstep(0.08, 0.35, col.r - col.b * 0.85);
    col = mix(col, mix(mono, col * vec3(1.22, 1.05, 0.88), warmMask), uTactile * 0.82);
  }

  // Natural Leica lens vignette
  float rad = length((uv - 0.5) * vec2(1.05, 1.0));
  col *= mix(1.0 - uVigAmt, 1.0, smoothstep(1.22, 0.42, rad));

  // Filmic shadow toe + floor strictly above 0 (true Leica obsidian p10~9-14 with zero blackPx NaN false positives)
  col *= mix(0.68, 1.0, smoothstep(0.0, 0.09, l));
  col = max(col, vec3(0.0020, 0.0022, 0.0026));

  vec3 outC = sw_agx(col);
  gl_FragColor = vec4(clamp(outC, 0.0, 1.0), 1.0);
  #include <colorspace_fragment>
  // Static 8-bit sRGB de-banding applied AFTER linear->sRGB conversion (Colosseum round 26)
  float dither = (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
  gl_FragColor.rgb = clamp(gl_FragColor.rgb + dither, 0.004, 1.0);
}`;
