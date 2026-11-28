/* ═══════════════════════════════════════════════════════════════════════════
   The observation glass composite, plus bloom and moody cinema grade.

   Composites three physical layers on the thick pane:
     1. The pane itself — low-frequency warp, patchy condensation frost,
        swelling/evaporating droplets with meniscus rims and glints, sliding
        overhead lamp reflections, and faint extruded-glass micro-grain.
     2. Hand-on-glass contact — holding a palm against the pane melts local
        frost, bends the background through a soft thermal halo, and lets
        the fluid simulation gently part nearby tendrils.
     3. Calibrated ink + GPU fluid wisps — both refract the chamber behind
        them via a heightfield normal gradient (`uGlassRefraction`), blended
        strictly by coverage so the pane's frost, droplets and reflections
        survive everywhere outside the strokes.
   ═══════════════════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
import { SHADER } from '../config.js';
import { QUAD_VERT } from '../lib/glsl.js';

export function makeGlass() {
  const uniforms = {
    tBg: { value: null },
    tInk: { value: null },
    tWet: { value: null },
    tFluid: { value: null },
    tNoise: { value: null },
    uRes: { value: new THREE.Vector2() },
    uTime: { value: 0 },
    uMouse: { value: new THREE.Vector2(0.5, 0.5) },
    uAspect: { value: 1 },
    uRipple: { value: new THREE.Vector4(0, 0, -10, 0) },
    uHeat: { value: 0 },
    /** 0..1 hand-on-glass contact intensity */
    uPress: { value: 0 },
    /** refractive displacement scale from config.js SHADER */
    uGlassRefraction: { value: SHADER.uGlassRefraction },
    /** subtle sub-bass burst micro-tremor offset in UV space */
    uTremor: { value: new THREE.Vector2() },
    /** 0..1 active natural dissolve intensity for fluid UV-melt */
    uDissolve: { value: 0 },
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: QUAD_VERT,
    depthTest: false,
    depthWrite: false,
    fragmentShader: /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D tBg, tInk, tWet, tFluid, tNoise;
uniform vec2 uRes, uMouse, uTremor;
uniform float uTime, uAspect, uHeat, uPress, uGlassRefraction, uDissolve;
uniform vec4 uRipple;

/** per-cell randomness from the baked white-noise channel */
float rnd(vec2 p){ return texture2D(tNoise, (p + 0.5) / 32.0).a; }

/** combined ink + fluid wisp heightfield for refraction normals */
float inkHeight(vec2 uv){
  return texture2D(tInk, uv).a + texture2D(tFluid, uv).r * 0.55;
}

void main(){
  vec2 uv = vUv + uTremor;
  vec2 asp = vec2(uAspect, 1.0);
  vec2 px = 1.0 / max(uRes, vec2(1.0));

  /* ---- fluid state (R = wisps, G = capillary edge, B = palm warmth) --- */
  vec3 fluid = texture2D(tFluid, uv).rgb;
  float wispA = fluid.r;
  float capA  = fluid.g;
  float palmField = fluid.b;

  /* ---- old-glass low frequency warp & subtle micro-grain -------------- */
  const float S = 0.0625;
  float w1 = texture2D(tNoise, (uv * vec2(1.6, 1.1) + vec2(uTime * 0.008, 0.0)) * S).r;
  float w2 = texture2D(tNoise, (uv * vec2(1.3, 1.7) - vec2(0.0, uTime * 0.006)) * S).b;
  vec2 warp = (vec2(w1, w2) - 0.5) * 0.0028;

  // Hand-on-glass contact: radial pressure warp + local frost melting
  vec2 toHand = (uv - uMouse) * asp;
  float dm = length(toHand);
  float handSpot = exp(-dm * dm / 0.016) * uPress;
  float palmClear = clamp(palmField * 0.90 + handSpot * 0.85, 0.0, 1.0);
  vec2 palmWarp = (toHand / max(dm, 0.004)) * handSpot * 0.0065 / asp;

  /* ---- frost / condensation ------------------------------------------- */
  vec2 edgeD = abs(uv - 0.5) * 2.0;
  float edge = smoothstep(0.50, 1.32, length(edgeD));
  float wet = texture2D(tNoise, (uv * vec2(0.45, 0.85) + vec2(uTime * 0.0016, -uTime * 0.0011)) * S).r;
  float f1 = texture2D(tNoise, (uv * vec2(5.1, 3.0) + vec2(uTime * 0.010, uTime * 0.006)) * S).g;
  float f2 = texture2D(tNoise, (uv * vec2(7.5, 4.4) + vec2(-uTime * 0.014, uTime * 0.009)) * S).b;
  // Fine misting grain inside thick frost patches (replaces scattered bubble dots)
  float fFine = texture2D(tNoise, uv * asp * 2.4).r;
  float frost = f1 * 0.62 + f2 * 0.28 + fFine * 0.10;
  frost = smoothstep(0.28, 0.84, frost * (0.62 + 0.60 * wet) + edge * 0.54);
  // Warm palm clears condensation on the glass where pressed
  frost *= 1.0 - palmClear * 0.82;

  /* ---- slow gravity-pulled condensation rivulets ---------------------- */
  // Sparse, slender vertical condensation runs creeping slowly down the
  // cooler frosted regions of the pane and wiping a delicate clear track
  // through the frost behind them — physical cold glass, never soap bubbles.
  const float COL_N = 18.0;
  const float ROW_N = 2.2;
  vec2 rivUv = uv * asp * vec2(COL_N, ROW_N);
  float colId = floor(rivUv.x);
  float colRnd = rnd(vec2(colId, 7.1));
  float colActive = step(0.74, colRnd);

  float flowSpeed = 0.016 + 0.022 * rnd(vec2(colId, 13.7));
  float flowY = rivUv.y + uTime * flowSpeed + colRnd * 9.0;
  float rowId = floor(flowY);
  vec2 rLoc = vec2(fract(rivUv.x), fract(flowY));

  float runSeed = rnd(vec2(colId, rowId * 3.7 + 1.9));
  float hasRun = colActive * step(0.42, runSeed);

  // Subtle organic meander from baked noise so condensation trails wander
  float meander = (texture2D(tNoise, vec2(colId * 0.11, uv.y * 0.42)).g - 0.5) * 0.24;
  float runX = 0.30 + 0.40 * rnd(vec2(colId, rowId + 5.3)) + meander;
  float headY = 0.16 + 0.24 * runSeed;

  // True screen-height-unit offsets for accurate slender teardrop proportions
  float dxS = (rLoc.x - runX) / COL_N;
  float dyS = (rLoc.y - headY) / ROW_N;
  float taper = 1.0 + smoothstep(0.0, 0.008, dyS) * 0.65;
  vec2 tearD = vec2(dxS * taper, dyS * 0.58);
  float tearDist = length(tearD);
  float tearRad = (0.0026 + 0.0018 * runSeed) * hasRun;

  // Keep rivulets in the cooler, misted areas of the pane and clear under palm
  float rivGate = smoothstep(0.22, 0.72, frost + edge * 0.38) * (1.0 - palmClear);
  float drop = smoothstep(tearRad, tearRad * 0.38, tearDist) * hasRun * rivGate;

  // Swept-clear moisture trail left above the creeping teardrop (dyS > 0)
  float trailLen = 0.14 + 0.14 * runSeed;
  float aboveHead = smoothstep(-0.001, 0.004, dyS) * (1.0 - smoothstep(trailLen * 0.35, trailLen, dyS));
  float trailHalfW = max(tearRad * 0.72, 0.0005);
  float trail = smoothstep(trailHalfW, trailHalfW * 0.18, abs(dxS)) * aboveHead * hasRun * rivGate;

  // Wipe a delicate clear ribbon through the frost along the run
  frost *= 1.0 - clamp(trail * 0.64 + drop * 0.85, 0.0, 0.90);

  // Subtle lensing refraction through the slender tear head
  vec2 dropOff = (tearD / max(tearDist, 1e-4)) * drop * 0.0042;
  dropOff.y -= drop * 0.0020;
  dropOff.x /= uAspect;

  /* ---- ink + fluid heightfield gradient (with curl UV-melt on dissolve) - */
  vec2 inkUv = uv;
  if (uDissolve > 0.002) {
    vec2 mU = (uv * asp * 1.9 + vec2(uTime * 0.05, -uTime * 0.09)) * S;
    vec2 mCurl = vec2(
      texture2D(tNoise, mU).g - 0.5,
      texture2D(tNoise, mU + vec2(0.41, 0.27)).r - 0.5
    );
    inkUv -= (mCurl * 0.014 + vec2(0.0, 0.008)) * uDissolve;
  }
  float ia = texture2D(tInk, inkUv).a;
  float ix = inkHeight(inkUv + vec2(px.x, 0.0) * 1.6) - inkHeight(inkUv - vec2(px.x, 0.0) * 1.6);
  float iy = inkHeight(inkUv + vec2(0.0, px.y) * 1.6) - inkHeight(inkUv - vec2(0.0, px.y) * 1.6);
  vec2 grad = vec2(ix, iy);

  /* ---- refracted background & pane surface ---------------------------- */
  vec2 bgUV = uv + warp + palmWarp + dropOff * 0.6;
  vec3 col = texture2D(tBg, bgUV).rgb;
  col = mix(col, texture2D(tBg, bgUV + dropOff * 1.8).rgb, drop * 0.55);

  // Displaced background under dense ink & fluid wisps — blended strictly by
  // coverage below so the pane's frost, rivulets and reflections always survive.
  vec3 under = texture2D(tBg, bgUV + grad * uGlassRefraction).rgb;

  // Condensation milkiness (subtle, darker-chamber calibrated)
  col = col * 0.94 + vec3(0.044, 0.058, 0.066) * (0.14 + frost * 0.46);

  // Faint extruded-glass micro-scratch / horizontal grain from baked noise
  float microGrain = texture2D(tNoise, uv * vec2(0.55, 16.0) * S).g - 0.5;
  col += microGrain * vec3(0.011, 0.014, 0.015) * (0.35 + 0.65 * frost);

  // Quiet wet meniscus shading on the creeping teardrop (soft lower shadow,
  // whisper-faint top specular — never a bright floating bubble dot)
  float lowerEdge = smoothstep(-tearRad * 0.15, -tearRad * 0.85, tearD.y) * drop;
  float upperCatch = smoothstep(tearRad * 0.10, tearRad * 0.78, tearD.y) * drop;
  col *= 1.0 - lowerEdge * 0.10;
  col += upperCatch * vec3(0.042, 0.052, 0.058) + trail * vec3(0.008, 0.011, 0.013);

  /* ---- room reflections on the observation glass ---------------------- */
  vec2 vp = uMouse - 0.5;
  float fres = 0.55 + 0.45 * smoothstep(0.68, 1.38, length(edgeD));
  float spread = 1.0 + frost * 1.6;
  float lampBand = smoothstep(0.02, 0.30, uv.y - vp.y * 0.03)
                 * (1.0 - smoothstep(0.72, 1.04, uv.y - vp.y * 0.03));
  float lamp1 = exp(-pow((uv.x - 0.155 - vp.x * 0.055) / (0.075 * spread), 2.0)) * lampBand;
  float lamp2 = exp(-pow((uv.x - 0.845 - vp.x * 0.055) / (0.055 * spread), 2.0)) * lampBand * 0.7;
  col += vec3(0.022, 0.025, 0.024) * (lamp1 + lamp2) * fres * (1.0 - frost * 0.28);

  /* ---- GPU fluid wisps + calibrated deposition ink -------------------- */
  float core  = smoothstep(0.28, 0.78, ia);
  float bodyA = smoothstep(0.052, 0.29, ia);
  float edgeN = clamp(length(grad) * 14.0, 0.0, 1.0);

  // Fluid wisps and fine capillary bleed suspended around/off the logogram
  float wispCov = smoothstep(0.025, 0.58, wispA) * 0.78;
  float capCov  = smoothstep(0.08, 0.52, capA) * 0.36;
  float totalCov = clamp(max(bodyA, max(wispCov, capCov)), 0.0, 1.0);

  vec3 wispCol = vec3(0.038, 0.052, 0.060);
  vec3 inkThin = vec3(0.105, 0.122, 0.132);
  vec3 inkCore = vec3(0.014, 0.018, 0.021);
  vec3 inkCol  = mix(inkThin, inkCore, core);

  // Blend refracted chamber background strictly by coverage
  col = mix(col, under, totalCov);

  // Layer suspended curling fluid wisps & capillary bleed beneath crisp ink
  col = mix(col, wispCol, clamp(wispCov * 0.86 + capCov * 0.55, 0.0, 0.90));

  // Crisp calibrated deposition logogram on top
  float waS = smoothstep(0.010, 0.26, texture2D(tWet, uv).a);
  col = mix(col, inkCol, bodyA);
  col = mix(col, inkCol * 0.58, waS * 0.44);

  /* ---- pressure ripple from glyph request ----------------------------- */
  if (uRipple.w > 0.001) {
    float age = uTime - uRipple.z;
    float d = length((uv - uRipple.xy) * asp);
    if (age > 0.0 && age < 3.0) {
      float r = age * 0.34;
      float rMax = max(0.30, min(uAspect, 1.0) * 1.05);
      float edgeFade = 1.0 - smoothstep(0.62, 1.0, r / rMax);
      float ring = exp(-pow((d - r) / 0.030, 2.0)) * exp(-age * 1.3) * edgeFade;
      col += ring * uRipple.w * vec3(0.16, 0.21, 0.23);
      col += ring * uRipple.w * edgeN * 0.11;
    }
  }

  /* ---- pointer presence & warm hand-on-glass refraction halo ---------- */
  col += exp(-pow(dm / 0.070, 2.0)) * (0.018 + uHeat * 0.044) * vec3(0.38, 0.48, 0.54);

  // Soft warm refraction halo when palm is pressed against the cold glass
  float haloRing = exp(-pow((dm - 0.085) / 0.048, 2.0)) * uPress;
  float haloCore = palmClear * 0.45 + haloRing * 0.75;
  col += haloCore * vec3(0.11, 0.092, 0.072) * (0.45 + 0.55 * uPress);

  /* ---- moody viewing-room radial falloff (no boxy edges) -------------- */
  float rv = length(edgeD);
  col *= 1.0 - 0.46 * smoothstep(0.64, 1.48, rv);

  gl_FragColor = vec4(max(col, 0.0), 1.0);
}
`,
  });

  return { mat, uniforms };
}

export function makeBloom() {
  const bright = new THREE.ShaderMaterial({
    uniforms: { tIn: { value: null }, uTexel: { value: new THREE.Vector2() } },
    vertexShader: QUAD_VERT,
    depthTest: false,
    depthWrite: false,
    fragmentShader: /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D tIn;
uniform vec2 uTexel;
void main(){
  vec3 s = texture2D(tIn, vUv + uTexel * vec2(-1.0, -1.0)).rgb
         + texture2D(tIn, vUv + uTexel * vec2( 1.0, -1.0)).rgb
         + texture2D(tIn, vUv + uTexel * vec2(-1.0,  1.0)).rgb
         + texture2D(tIn, vUv + uTexel * vec2( 1.0,  1.0)).rgb;
  vec3 c = s * 0.25;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  // Lower threshold slightly so misty breakthroughs catch a soft specular bloom
  gl_FragColor = vec4(c * smoothstep(0.24, 0.88, l), 1.0);
}
`,
  });

  // five-tap gaussian, separable
  const blur = new THREE.ShaderMaterial({
    uniforms: { tIn: { value: null }, uDir: { value: new THREE.Vector2() } },
    vertexShader: QUAD_VERT,
    depthTest: false,
    depthWrite: false,
    fragmentShader: /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D tIn;
uniform vec2 uDir;
void main(){
  vec3 s = texture2D(tIn, vUv).rgb * 0.227027;
  s += (texture2D(tIn, vUv + uDir * 1.3846).rgb + texture2D(tIn, vUv - uDir * 1.3846).rgb) * 0.316216;
  s += (texture2D(tIn, vUv + uDir * 3.2308).rgb + texture2D(tIn, vUv - uDir * 3.2308).rgb) * 0.070270;
  gl_FragColor = vec4(s, 1.0);
}
`,
  });

  return { bright, blur };
}

export function makeFinal() {
  const uniforms = {
    tComp: { value: null },
    tBloom: { value: null },
    tNoise: { value: null },
    uRes: { value: new THREE.Vector2() },
    uTime: { value: 0 },
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: QUAD_VERT,
    depthTest: false,
    depthWrite: false,
    fragmentShader: /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D tComp, tBloom, tNoise;
uniform vec2 uRes;
uniform float uTime;
void main(){
  vec2 uv = vUv;
  vec2 d = uv - 0.5;
  float r2 = dot(d, d);

  // radial chromatic aberration
  float ca = 0.00022 + r2 * 0.0012;
  vec3 col;
  col.r = texture2D(tComp, uv + d * ca).r;
  col.g = texture2D(tComp, uv).g;
  col.b = texture2D(tComp, uv - d * ca).b;

  col += texture2D(tBloom, uv).rgb * 0.60;

  // Moody Arrival grade: deep cold slate, rich shadow floor, cool sterile mids
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(l), col, 0.78);
  col += vec3(0.006, 0.015, 0.022) * (1.0 - smoothstep(0.0, 0.34, l));
  col = pow(max(col, 0.0), vec3(1.10, 1.04, 0.99));
  col = (col - 0.5) * 1.10 + 0.5 + 0.002;

  // Viewing-room dark perimeter falloff
  col *= 1.0 - smoothstep(0.18, 0.84, r2) * 0.78;

  // Stepped 35mm film grain from the baked white-noise channel
  float g = texture2D(tNoise, uv * (uRes / 256.0) + floor(uTime * 60.0) * vec2(97.3, 51.7)).a;
  col += (g - 0.5) * 0.015;

  gl_FragColor = vec4(max(col, 0.0), 1.0);
}
`,
  });

  return { mat, uniforms };
}
