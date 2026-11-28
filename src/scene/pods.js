/* ═══════════════════════════════════════════════════════════════════════════
   Heptapod presences — Costello & Abbott.

   Towering, deeply veiled seven-limbed silhouettes drifting inside the
   volumetric chamber mist. Rather than a close-up hand, each figure reads as
   a massive, solemn vertical mantle emerging from the upper haze with seven
   long, asymmetrical sweeping limbs descending into the lower fog — translucent
   at the flanks, dense at the core, and softened by foreground mist veils so
   they remain uncanny presences rather than hard cut-outs.

   Choreography: before a requested logogram bursts onto the glass, the near
   presence smoothly advances toward the pane and leans toward the request
   point (an anticipation beat), then slowly recedes into the mist. Holding a
   palm against the glass likewise draws the near creature forward.
   ═══════════════════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
import { SHADER } from '../config.js';
import { lerp, clamp, mulberry32, rr } from '../lib/math.js';

/**
 * Paint a towering, organic seven-limbed Heptapod silhouette onto a soft
 * alpha/tone canvas texture. White RGB carries the translucent body (alpha =
 * optical thickness); darkened RGB streaks carry internal density folds.
 *
 * @param {number} seed
 * @param {number} blurPx
 * @returns {THREE.CanvasTexture}
 */
export function makeHeptapodTexture(seed, blurPx) {
  const S = 512;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d');
  const rng = mulberry32(seed);

  g.fillStyle = '#fff';
  g.filter = `blur(${blurPx}px)`;

  /* ---- towering upper mantle / columnar torso -------------------------- */
  /* Broad, solemn cephalopod mantle rising into the upper mist and narrowing
     into a muscular waist where the seven sweeping limbs divide. */
  g.beginPath();
  g.moveTo(212, -40);
  g.bezierCurveTo(170, 26, 152, 92, 166, 156);
  g.bezierCurveTo(176, 198, 194, 228, 214, 248);
  g.bezierCurveTo(238, 264, 274, 264, 298, 248);
  g.bezierCurveTo(318, 228, 336, 198, 346, 156);
  g.bezierCurveTo(360, 92, 342, 26, 300, -40);
  g.closePath();
  g.fill();

  /* Internal mantle shadow folds — read as deep subsurface density beneath
     the translucent flanks, never as crisp lines. */
  g.strokeStyle = 'rgba(0, 0, 0, 0.34)';
  g.lineWidth = 10;
  g.lineCap = 'round';
  for (let i = -1; i <= 1; i++) {
    const ox = 256 + i * 34 + rr(rng, -6, 6);
    g.beginPath();
    g.moveTo(ox, 54);
    g.quadraticCurveTo(ox + i * 10, 148, ox + i * 4, 232);
    g.stroke();
  }

  /**
   * Draw one sweeping, tapered limb along a cubic curve with subtle organic
   * swellings and soft internal joint tone.
   */
  function limb(x0, y0, c1x, c1y, c2x, c2y, x1, y1, w0, w1, opacity = 1) {
    const N = 84;
    const stations = [
      0.28 + rr(rng, -0.04, 0.06),
      0.56 + rr(rng, -0.04, 0.06),
      0.80 + rr(rng, -0.04, 0.05),
    ];
    const bulge = rr(rng, 0.08, 0.14);

    const pt = (t) => {
      const q = 1 - t;
      const q2 = q * q, q3 = q2 * q;
      const t2 = t * t, t3 = t2 * t;
      return [
        q3 * x0 + 3 * q2 * t * c1x + 3 * q * t2 * c2x + t3 * x1,
        q3 * y0 + 3 * q2 * t * c1y + 3 * q * t2 * c2y + t3 * y1,
      ];
    };
    const norm = (t) => {
      const q = 1 - t;
      const dx = 3 * q * q * (c1x - x0) + 6 * q * t * (c2x - c1x) + 3 * t * t * (x1 - c2x);
      const dy = 3 * q * q * (c1y - y0) + 6 * q * t * (c2y - c1y) + 3 * t * t * (y1 - c2y);
      const len = Math.hypot(dx, dy) || 1;
      return [-dy / len, dx / len];
    };
    const widthAt = (t) => {
      let j = 0;
      for (const st of stations) j += Math.exp(-Math.pow((t - st) / 0.042, 2));
      // delicate flared pad near the distal tip before tapering to a soft point
      j += 0.14 * Math.exp(-Math.pow((t - 0.90) / 0.055, 2));
      return lerp(w0, w1, Math.pow(t, 0.80))
        * (1 + 0.08 * Math.sin(t * 14 + seed * 0.13))
        * (1 + bulge * j);
    };

    const left = [], right = [];
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const [x, y] = pt(t);
      const [nx, ny] = norm(t);
      const w = widthAt(t);
      left.push([x - nx * w, y - ny * w]);
      right.push([x + nx * w, y + ny * w]);
    }

    g.save();
    g.fillStyle = `rgba(255,255,255,${opacity})`;
    g.beginPath();
    g.moveTo(left[0][0], left[0][1]);
    for (let i = 1; i < left.length; i++) g.lineTo(left[i][0], left[i][1]);
    for (let i = right.length - 1; i >= 0; i--) g.lineTo(right[i][0], right[i][1]);
    g.closePath();
    g.fill();

    // Soft internal bands where the limb bends
    g.strokeStyle = `rgba(0,0,0,${(0.55 * opacity).toFixed(2)})`;
    for (const st of stations) {
      const [px, py] = pt(st);
      const [nx, ny] = norm(st);
      const w = widthAt(st);
      g.lineWidth = Math.max(2.5, w * 0.55);
      const reach = w * 0.85;
      g.beginPath();
      g.moveTo(px - nx * reach, py - ny * reach);
      g.lineTo(px + nx * reach, py + ny * reach);
      g.stroke();
    }
    g.restore();
  }

  /* ---- seven radial/draping limbs in perspective ----------------------- */
  /* Two fainter rear limbs (depth), five primary draping limbs fanning from
     the mantle waist toward the lower chamber. */
  const w = () => rr(rng, -11, 11);

  // Rear limbs (slightly recessed opacity for 3D radial depth)
  limb(222, 224, 152 + w(), 274, 106 + w(), 348, 86 + w(), 444, 15, 2.4, 0.62);
  limb(290, 224, 360 + w(), 274, 406 + w(), 348, 426 + w(), 444, 15, 2.4, 0.62);

  // Five forward/flank limbs sweeping gracefully downward
  limb(198, 226, 134 + w(), 290, 120 + w(), 382, 134 + w(), 484, 17, 3.0, 0.92);
  limb(224, 238, 190 + w(), 316, 178 + w(), 404, 192 + w(), 498, 16, 2.8, 1.00);
  limb(256, 244, 250 + w(), 330, 260 + w(), 414, 256 + w(), 506, 17, 3.0, 1.00);
  limb(288, 238, 322 + w(), 316, 334 + w(), 404, 320 + w(), 498, 16, 2.8, 1.00);
  limb(314, 226, 378 + w(), 290, 392 + w(), 382, 378 + w(), 484, 17, 3.0, 0.92);

  g.filter = 'none';

  /* Dissolve both top and bottom canvas borders smoothly so the silhouette
     emerges from the upper mist and vanishes into the lower abyss with zero
     bounding-box seams. */
  g.globalCompositeOperation = 'destination-in';
  const fade = g.createLinearGradient(0, 0, 0, S);
  fade.addColorStop(0.00, 'rgba(0,0,0,0)');
  fade.addColorStop(0.24, 'rgba(0,0,0,0.72)');
  fade.addColorStop(0.45, 'rgba(0,0,0,1)');
  fade.addColorStop(0.88, 'rgba(0,0,0,0.92)');
  fade.addColorStop(1.00, 'rgba(0,0,0,0)');
  g.fillStyle = fade;
  g.fillRect(0, 0, S, S);
  g.globalCompositeOperation = 'source-over';

  const tex = new THREE.CanvasTexture(cv);
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

/* ── billboards ---------------------------------------------------------- */

const POD_VERT = /* glsl */`
varying vec2 vUv;
varying vec2 vScreen;
void main(){
  vUv = uv;
  vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  vScreen = clip.xy / clip.w * 0.5 + 0.5;
  gl_Position = clip;
}
`;

const POD_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
varying vec2 vScreen;
uniform sampler2D tPod;
uniform sampler2D tNoise;
uniform vec3 uFog;
uniform float uDepth;       // 0 = near glass, 1 = deep chamber
uniform float uOpacity;
uniform float uVisibility;  // SHADER.uHeptapodVisibility
uniform float uApproach;    // 0..1 when reaching toward the glass before ink burst
uniform float uTime;
uniform float uAspect;
uniform vec2 uCam;

void main(){
  // Subtle organic limb sway in UV space so the seven limbs drift gently
  // without looking like a rigid pasted billboard
  float lower = smoothstep(0.32, 0.96, 1.0 - vUv.y);
  vec2 uv = vUv;
  uv.x += sin(uTime * 0.48 + (1.0 - vUv.y) * 5.2 + uDepth * 4.0) * 0.016 * lower;
  uv.x += sin(uTime * 0.21 + (1.0 - vUv.y) * 2.4) * 0.008 * lower;

  vec4 pod = texture2D(tPod, uv);
  float aRaw = pod.a;
  if (aRaw < 0.004) discard;

  float a = smoothstep(0.02, 0.44, aRaw);
  float foldMask = smoothstep(0.76, 0.36, pod.r) * smoothstep(0.05, 0.30, aRaw);

  const float S = 0.0625;

  /* Optical-depth translucency: dense inner mantle absorbs light while thin
     flanks and tapering limbs catch scattered cyan-slate mist from behind. */
  float th = smoothstep(0.14, 0.94, a);
  vec3 flank = vec3(0.095, 0.125, 0.140);
  vec3 core  = vec3(0.020, 0.032, 0.042);
  vec3 col = mix(flank, core, th);

  // Backlit rim scatter from the chamber's upper bright breakthrough
  float rim = (1.0 - th) * smoothstep(0.10, 0.55, a);
  col += vec3(0.065, 0.088, 0.098) * rim * (0.45 + 0.55 * smoothstep(0.25, 0.85, vScreen.y));
  col += vec3(0.022, 0.028, 0.032) * smoothstep(0.35, 0.92, vScreen.y);

  // Internal density folds
  col = mix(col, core * 0.32, foldMask * 0.80);
  a *= 1.0 + foldMask * 0.08;

  // Interior biological mottling sampled from the baked noise sheet
  float mot = texture2D(tNoise, (uv * vec2(2.4, 3.2) + vec2(uTime * 0.004, -uTime * 0.003)) * S).r;
  col *= 0.88 + mot * 0.24;
  a *= 0.86 + mot * 0.28;

  // Exponential volumetric mist veiling: approaching the glass clears the mist
  // slightly so the looming silhouette sharpens right before an ink burst
  float effDepth = clamp(uDepth - uApproach * 0.34, 0.0, 1.0);
  col = mix(col, uFog, effDepth * 0.52 + 0.24);

  // Foreground mist veil passing *in front* of the creatures
  vec2 vp = (vScreen - 0.5) * vec2(uAspect, 1.0);
  float tv = uTime * 0.013;
  float veil = texture2D(tNoise, (vp * 1.05 + uCam * 0.44 + vec2(tv * 0.58, -tv * 0.35)) * S).g;
  float vAmt = (0.14 + effDepth * 0.18) * smoothstep(0.24, 0.90, veil);
  a *= 1.0 - vAmt;
  col = mix(col, uFog, vAmt * 0.52);

  float finalA = a * uOpacity * uVisibility * (1.0 - effDepth * 0.26) * (0.44 + uApproach * 0.20);
  gl_FragColor = vec4(col, clamp(finalA, 0.0, 0.88));
}
`;

/**
 * The two towering presences — Costello (nearer, right) and Abbott (deeper,
 * left). Both drift laterally through the mist, and the nearer creature
 * approaches the observation glass on request or hand-on-glass contact.
 *
 * @param {THREE.Scene} scene
 * @param {THREE.Color} fogColor
 * @param {{ uTime: object, uCam: object, uAspect: object }} [shared]
 */
export function makePods(scene, fogColor, shared = {}) {
  const textures = [
    makeHeptapodTexture(17, 13.5),
    makeHeptapodTexture(53, 6.5),
  ];

  const pods = [];
  function add(z, scale, texIdx, seed, homeY) {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        tPod: { value: textures[texIdx] },
        tNoise: { value: null },
        uFog: { value: new THREE.Color().copy(fogColor) },
        uDepth: { value: 0 },
        uOpacity: { value: 1 },
        uVisibility: { value: SHADER.uHeptapodVisibility },
        uApproach: { value: 0 },
        uTime: shared.uTime ?? { value: 0 },
        uAspect: shared.uAspect ?? { value: 1 },
        uCam: shared.uCam ?? { value: new THREE.Vector2() },
      },
      vertexShader: POD_VERT,
      fragmentShader: POD_FRAG,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1.32), mat);
    mesh.position.z = z;
    mesh.scale.setScalar(scale);
    scene.add(mesh);

    const rng = mulberry32(seed);
    const pod = {
      mesh, mat, baseZ: z, z, baseScale: scale, seed,
      homeX: 0, homeY,
      amp: new THREE.Vector3(rr(rng, 2.2, 4.2), rr(rng, 0.8, 1.8), 0),
      spd: new THREE.Vector3(rr(rng, 0.028, 0.062), rr(rng, 0.022, 0.048), 0),
      ph: [rr(rng, 0, 9), rr(rng, 0, 9), rr(rng, 0, 9)],
      stretch: rr(rng, 0.045, 0.095),
      response: new THREE.Vector2(),
      approach: 0,
    };
    pods.push(pod);
    return pod;
  }

  const near = add(-18.5, 17.5, 1, 207, 1.3);
  const far = add(-32.0, 16.0, 0, 419, -0.3);

  /* Pre-burst approach choreography state — Costello (right) & Abbott (left)
     trade turns based on where the visitor asks on the pane. */
  const choreo = {
    active: 0,      // remaining hold/approach seconds
    who: 'near',    // 'near' (Costello, right) or 'far' (Abbott, left)
    targetX: 0.5,
    targetY: 0.5,
  };

  /**
   * Call when a glyph is requested so the creature on that side of the pane
   * glides forward toward the glass immediately before the ink burst injects.
   *
   * @param {number} nx  0..1 from left
   * @param {number} ny  0..1 from top (ink canvas convention)
   */
  function triggerApproach(nx, ny) {
    choreo.active = 1.75;
    choreo.who = nx < 0.46 ? 'far' : 'near';
    choreo.targetX = nx;
    choreo.targetY = ny;
  }

  /** keep one looming silhouette on each side of the pane at every aspect */
  function layout(cam) {
    const fov = Math.tan(THREE.MathUtils.degToRad(cam.fov * 0.5));
    near.homeX = (cam.position.z - near.baseZ) * 2 * fov * cam.aspect * 0.21;
    far.homeX = -(cam.position.z - far.baseZ) * 2 * fov * cam.aspect * 0.28;
  }

  /**
   * @param {number} t
   * @param {number} dt
   * @param {{x:number,y:number}|null} focus  where writing/pointer is (y from top)
   * @param {number} engage  0..1 writing intensity
   * @param {number} [press] 0..1 hand-on-glass contact intensity
   */
  function update(t, dt, focus, engage, press = 0) {
    choreo.active = Math.max(0, choreo.active - dt);
    const approaching = clamp(choreo.active / 1.25, 0, 1);

    const effectiveFocus = approaching > 0.1
      ? { x: choreo.targetX, y: choreo.targetY }
      : focus;
    const pressSide = effectiveFocus && effectiveFocus.x < 0.46 ? 'far' : 'near';

    for (const p of pods) {
      const near_ = p === near;
      const isPrimary = approaching > 0.05
        ? (choreo.who === (near_ ? 'near' : 'far'))
        : (pressSide === (near_ ? 'near' : 'far'));

      const driftX = (Math.sin(t * p.spd.x + p.ph[0]) * 0.32
                    + Math.sin(t * p.spd.x * 0.37 + p.ph[1]) * 0.14) * p.amp.x;
      const driftY = (Math.sin(t * p.spd.y + p.ph[1]) * 0.28
                    + Math.sin(t * p.spd.y * 0.41 + p.ph[2]) * 0.10) * p.amp.y;

      const reachGoal = isPrimary
        ? clamp(Math.max(approaching * 0.96, press * 0.88, engage * 0.45), 0, 1)
        : clamp(approaching * 0.22 + press * 0.18, 0, 1);
      const reachRate = reachGoal > p.approach ? 3.2 : 1.10;
      p.approach = lerp(p.approach, reachGoal, 1 - Math.exp(-dt * reachRate));

      const followX = isPrimary ? (3.4 + p.approach * 2.8) : 0.95;
      const followY = isPrimary ? (1.8 + p.approach * 1.1) : 0.50;
      const targetX = effectiveFocus ? (effectiveFocus.x - 0.5) * followX : 0;
      const targetY = effectiveFocus ? (0.5 - effectiveFocus.y) * followY : 0;
      const response = 1 - Math.exp(-dt * (engage > 0 || approaching > 0 || press > 0.1 ? 2.4 : 0.85));
      p.response.x = lerp(p.response.x, targetX, response);
      p.response.y = lerp(p.response.y, targetY, response);

      // Abbott (far) advances further in Z when speaking so it emerges clearly from the deep mist
      const zAdvance = near_ ? 5.4 : 11.2;
      p.z = p.baseZ + p.approach * zAdvance;
      p.mesh.position.set(
        p.homeX + driftX + p.response.x,
        p.homeY + driftY + p.response.y,
        p.z,
      );

      // Slow cephalopod breathing undulation
      const sq = Math.sin(t * 0.38 + p.ph[2]);
      const sq2 = Math.sin(t * 0.38 + p.ph[2] - 0.8);
      const reachScale = 1 + p.approach * (near_ ? 0.12 : 0.14);
      p.mesh.scale.set(
        p.baseScale * reachScale * (1 + sq * p.stretch),
        p.baseScale * reachScale * (1 - (sq * 0.85 + sq2 * 0.15) * p.stretch),
        1,
      );
      p.mesh.rotation.z = Math.sin(t * 0.16 + p.ph[0]) * 0.06
                        + Math.sin(t * 0.063 + p.ph[1]) * 0.035;

      p.mat.uniforms.uDepth.value = clamp((-p.z - 9) / 26, 0, 1);
      p.mat.uniforms.uOpacity.value = lerp(0.84, 0.66, p.mat.uniforms.uDepth.value);
      p.mat.uniforms.uApproach.value = p.approach;
    }
  }

  return { pods, layout, update, triggerApproach, near, far };
}
