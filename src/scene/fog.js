/* ═══════════════════════════════════════════════════════════════════════════
   The volumetric chamber mist behind the observation glass.

   Darker and moodier than a flat daylight wash, while preserving a cool
   sterile slate-white luminous core deep in the chamber so black ink on the
   pane still reads with cinema-grade contrast. Exponential depth fog blends
   the distant white-slate haze into low-key cyan-grey at the glass plane.

   Three parallaxing shells advect through a shared, slowly drifting warp
   field sampled from the baked noise sheet (scene/noise-tex.js) — zero
   procedural shader fbm, so mobile GPUs never band.
   ═══════════════════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
import { SHADER } from '../config.js';
import { QUAD_VERT } from '../lib/glsl.js';

export const FOG_MID = new THREE.Color(0.118, 0.174, 0.194);

export function makeFog(quadGeo) {
  const uniforms = {
    tNoise: { value: null },
    uTime: { value: 0 },
    /** blended pointer + gyroscope parallax offset */
    uCam: { value: new THREE.Vector2() },
    uAspect: { value: 1 },
    /** x,y = uv; z = start time; w = strength */
    uRipple: { value: new THREE.Vector4(0, 0, -10, 0) },
    /** x,y = uv; z = intensity; w = radius */
    uGlow: { value: new THREE.Vector4(0, 0, 0, 0) },
    /** exponential depth mist density from config.js SHADER */
    uMistDensity: { value: SHADER.uMistDensity },
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: QUAD_VERT,
    depthTest: false,
    depthWrite: false,
    fragmentShader: /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D tNoise;
uniform float uTime, uAspect, uMistDensity;
uniform vec2 uCam;
uniform vec4 uRipple, uGlow;

void main(){
  vec2 uv = vUv;
  vec2 asp = vec2(uAspect, 1.0);
  vec2 p = (uv - 0.5) * asp;

  // Low-key cyan-grey abyss at the viewing floor -> moody slate midtone ->
  // cool sterile slate-white breakthrough deep in the upper chamber.
  vec3 cDeep = vec3(0.018, 0.036, 0.044);
  vec3 cMid  = vec3(0.118, 0.174, 0.194);
  vec3 cHaze = vec3(0.365, 0.445, 0.466);

  /* ---- volumetric churn (three advected parallax shells) --------------- */
  const float S = 0.0625;
  float t = uTime * 0.013;
  vec2 wuv = (p * 0.31 + uCam * 0.040 + vec2(t * 0.11, -t * 0.06)) * S;
  vec2 warp = vec2(texture2D(tNoise, wuv).g,
                   texture2D(tNoise, wuv + vec2(0.5, 0.61)).b) - 0.5;
  warp = warp * 0.95 + vec2(0.0, 0.06);

  // Far, mid, and near mist layers with increasing parallax shear
  float s0 = texture2D(tNoise, (p * 0.52 + uCam * 0.065 + warp * 0.44 + vec2(t * 0.68, -t * 0.42)) * S).r;
  float s1 = texture2D(tNoise, (p * 0.96 + uCam * 0.185 + warp * 0.32 + vec2(t * 1.18, -t * 0.72)) * S).g;
  float s2 = texture2D(tNoise, (p * 1.44 + uCam * 0.310 + warp * 0.22 + vec2(t * 1.65, -t * 1.02)) * S).b;

  /* ---- wandering luminous breakthrough -------------------------------- */
  float bandN = texture2D(tNoise, (uv * vec2(0.42, 1.35) + vec2(t * 0.05, 0.0)) * S).r;
  float bandY = 0.64 + (bandN - 0.5) * 0.10;
  float band = exp(-pow((uv.y - bandY) * 1.80, 2.0)) * (0.72 + 0.52 * bandN);
  // Subtle lateral drift of the sterile light breakthrough through the mist
  float breakX = exp(-pow((uv.x - (0.50 + (bandN - 0.5) * 0.28)) * 1.15, 2.0));
  float breakthrough = band * (0.68 + 0.32 * breakX);

  /* ---- exponential depth fog ------------------------------------------ */
  float wisp = s0 * 0.50 + s1 * 0.32 + s2 * 0.18;
  wisp *= 0.90 + 0.22 * (1.0 - uv.y);

  // Optical depth grows toward the lower foreground and dense cloud pockets
  float depth = (0.35 + (1.0 - uv.y) * 0.75 + wisp * 0.65);
  float expFog = 1.0 - exp(-depth * max(uMistDensity, 0.1));

  vec3 col = mix(cDeep, cMid, smoothstep(-0.08, 0.62, uv.y));
  col = mix(col, cHaze, breakthrough * 0.74 * (0.48 + s1 * 0.78));

  // Forward scattering where thin mist lets the deep chamber light punch through
  float dense = smoothstep(0.08, 0.88, wisp + breakthrough * 0.32);
  col += (wisp - 0.5) * vec3(0.11, 0.135, 0.145) * (0.35 + breakthrough * 0.95);
  col += cHaze * breakthrough * 0.16 * (1.0 - dense);
  col = mix(col, col * (0.46 + 0.78 * dense), expFog * 0.82);

  // Slow atmospheric tide so the chamber breathes across minutes
  col *= 1.0 + 0.030 * sin(uTime * 0.047 + bandN * 3.7);

  /* ---- local pressure ripple (capped to short side of pane) ----------- */
  if (uRipple.w > 0.001) {
    float d = length((uv - uRipple.xy) * asp);
    float age = uTime - uRipple.z;
    if (age > 0.0 && age < 3.4) {
      float r = age * 0.34;
      float rMax = max(0.30, min(uAspect, 1.0) * 1.05);
      float edge = 1.0 - smoothstep(0.62, 1.0, r / rMax);
      float ring = exp(-pow((d - r) / 0.045, 2.0)) * exp(-age * 1.25) * edge;
      col += ring * uRipple.w * vec3(0.28, 0.35, 0.38);
      col += exp(-pow(d / (0.10 + age * 0.30), 2.0)) * uRipple.w * 0.10 * exp(-age * 1.6);
    }
  }

  /* ---- subtle back-lit glow behind active condensation ---------------- */
  if (uGlow.z > 0.001) {
    float d = length((uv - uGlow.xy) * asp);
    col += exp(-pow(d / uGlow.w, 2.0)) * uGlow.z * vec3(0.24, 0.31, 0.34);
  }

  gl_FragColor = vec4(max(col, 0.0), 1.0);
}
`,
  });

  const mesh = new THREE.Mesh(quadGeo, mat);
  mesh.frustumCulled = false;
  return { mesh, mat, uniforms };
}
