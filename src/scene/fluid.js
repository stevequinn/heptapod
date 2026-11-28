/* ═══════════════════════════════════════════════════════════════════════════
   Ping-pong fluid ink simulation.

   The calibrated logogram itself stays crisp on InkWriter's 2D canvas so the
   deposition strokes, bristles and clubbed tips never blur into mush. This
   pass simulates the *medium* around it on the GPU: two alternating FBOs
   advect suspended ink wisps through a divergence-free curl field derived
   from the baked noise sheet (never procedural shader fbm, avoiding mobile
   mediump banding), with upward buoyancy, subtle capillary edge bleed,
   non-linear dissipation on Clear/dissolve, and palm-on-glass parting.

   Channels:
     R  suspended ink wisps (arrival bloom, capillary tendrils, rising dissolve)
     G  fine radial capillary bleed clinging to the logogram perimeter
     B  lingering thermal / pressure disturbance from hand-on-glass contact
   ═══════════════════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
import { SHADER } from '../config.js';
import { QUAD_VERT } from '../lib/glsl.js';

/**
 * Pick the highest supported filtered render-target type for the fluid FBOs,
 * falling back gracefully from HalfFloatType to UnsignedByteType on mobile
 * GPUs without float render-target extensions.
 *
 * @param {THREE.WebGLRenderer} renderer
 * @returns {{ type: number, label: string }}
 */
export function selectFluidTargetType(renderer) {
  const isWebGL2 = renderer.capabilities.isWebGL2;
  const hasHalfFloat = isWebGL2
    ? (renderer.extensions.has('EXT_color_buffer_float')
      || renderer.extensions.has('EXT_color_buffer_half_float'))
    : (renderer.extensions.has('EXT_color_buffer_half_float')
      && renderer.extensions.has('OES_texture_half_float_linear'));

  if (hasHalfFloat) {
    return { type: THREE.HalfFloatType, label: 'HalfFloatType' };
  }
  return { type: THREE.UnsignedByteType, label: 'UnsignedByteType' };
}

export function makeFluid() {
  const uniforms = {
    tPrev: { value: null },
    tInk: { value: null },
    tNoise: { value: null },
    uTexel: { value: new THREE.Vector2(1 / 512, 1 / 512) },
    uAspect: { value: 1 },
    uTime: { value: 0 },
    uDt: { value: 1 / 60 },
    /** pointer uv (y = 1 at top) */
    uPointer: { value: new THREE.Vector2(0.5, 0.5) },
    /** 0..1 hand-on-glass press intensity */
    uPress: { value: 0 },
    /** x,y = burst centre uv; z = ring radius in height units; w = burst strength */
    uBurst: { value: new THREE.Vector4(0.5, 0.5, 0.25, 0) },
    /** 0..1 ramps up curl velocity, buoyancy & diffusion when dissolving/clearing */
    uDissipate: { value: 0 },
    /** 1 on the frame Clear is pressed to hand the current ink off to the fluid */
    uCapture: { value: 0 },
    /* ---- exposed tuning uniforms from config.js SHADER ----------------- */
    uCurlStrength: { value: SHADER.uCurlStrength },
    uInkViscosity: { value: SHADER.uInkViscosity },
    uInkBuoyancy: { value: SHADER.uInkBuoyancy },
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: QUAD_VERT,
    depthTest: false,
    depthWrite: false,
    fragmentShader: /* glsl */`
precision highp float;
varying vec2 vUv;

uniform sampler2D tPrev, tInk, tNoise;
uniform vec2 uTexel, uPointer;
uniform float uAspect, uTime, uDt, uPress, uDissipate, uCapture;
uniform vec4 uBurst;
uniform float uCurlStrength, uInkViscosity, uInkBuoyancy;

/* Divergence-free 2D curl velocity from finite differences of the baked noise
   sheet (256x256). Two octaves: broad chamber eddies plus finer curling wisps.
   Zero procedural hash/sin noise — stays smooth on mobile mediump GPUs. */
vec2 curlField(vec2 p, float t) {
  const float S = 0.0625;
  const float E = 1.5 / 256.0;

  vec2 u1 = (p * 0.85 + vec2(t * 0.032, -t * 0.055)) * S;
  float dx1 = texture2D(tNoise, u1 + vec2(E, 0.0)).r - texture2D(tNoise, u1 - vec2(E, 0.0)).r;
  float dy1 = texture2D(tNoise, u1 + vec2(0.0, E)).r - texture2D(tNoise, u1 - vec2(0.0, E)).r;

  vec2 u2 = (p * 2.10 + vec2(-t * 0.070, -t * 0.115) + vec2(0.37, 0.61)) * S;
  float dx2 = texture2D(tNoise, u2 + vec2(E, 0.0)).g - texture2D(tNoise, u2 - vec2(E, 0.0)).g;
  float dy2 = texture2D(tNoise, u2 + vec2(0.0, E)).g - texture2D(tNoise, u2 - vec2(0.0, E)).g;

  return (vec2(dy1, -dx1) * 0.68 + vec2(dy2, -dx2) * 0.32) * 3.8;
}

void main() {
  vec2 uv = vUv;
  vec2 asp = vec2(uAspect, 1.0);
  vec2 p = (uv - 0.5) * asp;

  // Clamp dt defensively inside the shader as well so a stalled tab never blows up
  float dt = clamp(uDt, 0.0, 0.033);

  /* ---- advection velocity ---------------------------------------------- */
  float turb = 1.0 + uDissipate * 2.35;
  vec2 curl = curlField(p, uTime) * uCurlStrength * turb;

  // Upward buoyancy: subtle while suspended, strong when breaking apart
  vec2 buoy = vec2(0.0, uInkBuoyancy * (0.28 + uDissipate * 2.10));

  // Hand-on-glass contact gently parts surrounding tendrils outward
  vec2 toPtr = (uv - uPointer) * asp;
  float dPtr = length(toPtr);
  vec2 ptrDir = toPtr / max(dPtr, 0.002);
  float ptrField = exp(-dPtr * dPtr / 0.018);
  vec2 ptrPush = ptrDir * ptrField * uPress * 0.85;

  // Simultaneous 360-degree radial capillary push during arrival burst
  vec2 burstPush = vec2(0.0);
  if (uBurst.w > 0.001) {
    vec2 toB = (uv - uBurst.xy) * asp;
    float dB = length(toB);
    float ringBand = exp(-pow((dB - uBurst.z) / max(uBurst.z * 0.55, 0.06), 2.0));
    burstPush = (toB / max(dB, 0.002)) * ringBand * uBurst.w * 0.22;
  }

  vec2 vel = (curl + buoy + ptrPush + burstPush);
  vec2 advUv = uv - (vel / asp) * dt * 0.14;

  /* ---- semi-Lagrangian sample + gentle Laplacian diffusion ------------- */
  vec3 prev = texture2D(tPrev, advUv).rgb;
  vec2 tx = uTexel * (1.0 + uDissipate * 1.15);
  vec3 lap = (
    texture2D(tPrev, advUv + vec2(tx.x, 0.0)).rgb +
    texture2D(tPrev, advUv - vec2(tx.x, 0.0)).rgb +
    texture2D(tPrev, advUv + vec2(0.0, tx.y)).rgb +
    texture2D(tPrev, advUv - vec2(0.0, tx.y)).rgb
  ) * 0.25;

  float diffRate = mix(0.14, 0.42, uDissipate);
  vec3 state = mix(prev, lap, diffRate);

  /* ---- live ink coupling (R = wisps, G = capillary fringe) ------------- */
  float inkC = texture2D(tInk, uv).a;
  float inkL = texture2D(tInk, uv - vec2(uTexel.x * 1.8, 0.0)).a;
  float inkR = texture2D(tInk, uv + vec2(uTexel.x * 1.8, 0.0)).a;
  float inkD = texture2D(tInk, uv - vec2(0.0, uTexel.y * 1.8)).a;
  float inkU = texture2D(tInk, uv + vec2(0.0, uTexel.y * 1.8)).a;
  float inkEdge = clamp(abs(inkR - inkL) + abs(inkU - inkD), 0.0, 1.0);
  float inkBlur = (inkL + inkR + inkD + inkU) * 0.25;

  // Frame-rate-independent viscosity decay, faster during dissipation
  float wispDecay = pow(clamp(uInkViscosity - uDissipate * 0.032, 0.80, 0.992), dt * 60.0);
  float wisp = state.r * wispDecay;

  // Feed fluid wisps around newly materialising ink & during dissolve shedding
  if (uBurst.w > 0.001) {
    float nMod = 0.65 + 0.70 * texture2D(tNoise, (p * 1.9 + vec2(uTime * 0.08, -uTime * 0.06)) * 0.0625).b;
    wisp = max(wisp, inkBlur * uBurst.w * 0.92 * nMod);
  }
  // Subtle ambient shedding off live ink edges so held glyphs breathe softly
  wisp += inkEdge * dt * (0.48 + uDissipate * 2.40);

  // On Clear, hand the entire live ink canvas over to the fluid FBO so it
  // shears apart into curling upward wisps instead of snapping blank
  if (uCapture > 0.5) {
    wisp = max(wisp, inkC * 1.08);
  }

  // Capillary fringe (G): clings tightly to ink perimeter and bleeds slightly
  float capDecay = pow(0.90, dt * 60.0);
  float cap = state.g * capDecay;
  float capSeed = inkEdge * (0.55 + 0.45 * texture2D(tNoise, (p * 3.4 + uTime * 0.03) * 0.0625).r);
  cap = clamp(max(cap, capSeed * 0.85), 0.0, 1.0);

  // Thermal / palm pressure field (B): blooms under hand contact, cools slowly
  float heatDecay = pow(0.945, dt * 60.0);
  float palmHeat = clamp(state.b * heatDecay + ptrField * uPress * dt * 4.5, 0.0, 1.0);

  // Tiny quantization floor so UnsignedByteType targets always reach clean 0
  wisp = clamp(wisp - 0.0018 * (dt * 60.0), 0.0, 1.0);
  cap = clamp(cap - 0.0022 * (dt * 60.0), 0.0, 1.0);
  palmHeat = clamp(palmHeat - 0.0018 * (dt * 60.0), 0.0, 1.0);

  // Keep wisps away from hard viewport seams
  vec2 border = smoothstep(0.0, 0.035, uv) * smoothstep(0.0, 0.035, 1.0 - uv);
  wisp *= border.x * border.y;

  gl_FragColor = vec4(wisp, cap, palmHeat, 1.0);
}
`,
  });

  return { mat, uniforms };
}
