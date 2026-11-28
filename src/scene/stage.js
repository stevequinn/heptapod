/* ═══════════════════════════════════════════════════════════════════════════
   The renderer: one WebGL context, six targets, six passes.

     1. bgScene -> bgRT        volumetric chamber mist + towering Heptapods (0.5x)
     2. fluid   -> fluidA/B    ping-pong GPU curl-noise ink wisp simulation (0.6x)
     3. glass   -> compRT      observation glass, frost, refraction, ink + wisps (1x)
     4. bloom   -> bloomA/B    separable bright-pass + gaussian glow (0.25x)
     5. final   -> screen      chromatic aberration, moody cinema grade, grain
   ═══════════════════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
import { SCENE } from '../config.js';
import { makeFog, FOG_MID } from './fog.js';
import { makePods } from './pods.js';
import { makeFluid, selectFluidTargetType } from './fluid.js';
import { makeGlass, makeBloom, makeFinal } from './glass.js';
import { noiseTexture } from './noise-tex.js';

export class Stage {
  constructor(mount) {
    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      alpha: false,
      powerPreference: 'high-performance',
    });
    // Cap pixel ratio to keep fluid FBOs and fullscreen passes locked at 60fps
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, SCENE.maxPixelRatio));
    this.renderer.setClearColor(0x060a0c, 1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.id = 'scene-canvas';
    this.renderer.domElement.setAttribute(
      'aria-label',
      'The observation window. Click or tap to ask the heptapods for an ink glyph, or press and hold to touch the glass.',
    );
    mount.prepend(this.renderer.domElement);

    /* ---- the reusable fullscreen rig --------------------------------- */
    this.quadGeo = new THREE.PlaneGeometry(2, 2);
    this.quadScene = new THREE.Scene();
    this.quadMesh = new THREE.Mesh(this.quadGeo, null);
    this.quadMesh.frustumCulled = false;
    this.quadScene.add(this.quadMesh);
    this.quadCam = new THREE.Camera();

    /* ---- background --------------------------------------------------- */
    this.bgScene = new THREE.Scene();
    this.bgCam = new THREE.PerspectiveCamera(46, 1, 0.1, 200);
    this.bgCam.position.set(0, 0, 8);

    const fog = makeFog(this.quadGeo);
    this.fog = fog;
    this.bgScene.add(fog.mesh);

    this.podField = makePods(this.bgScene, FOG_MID, {
      uTime: fog.uniforms.uTime,
      uCam: fog.uniforms.uCam,
      uAspect: fog.uniforms.uAspect,
    });

    /* ---- passes ------------------------------------------------------- */
    this.fluid = makeFluid();
    this.glass = makeGlass();
    this.bloom = makeBloom();
    this.final = makeFinal();

    /* One baked noise sheet serves fog, pods, fluid curl, frost and grain. */
    const noise = noiseTexture();
    fog.uniforms.tNoise.value = noise;
    this.fluid.uniforms.tNoise.value = noise;
    this.glass.uniforms.tNoise.value = noise;
    this.final.uniforms.tNoise.value = noise;
    for (const p of this.podField.pods) p.mat.uniforms.tNoise.value = noise;

    /* ---- targets & float fallback ------------------------------------- */
    const byteOpt = {
      type: THREE.UnsignedByteType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    };
    const fluidCap = selectFluidTargetType(this.renderer);
    this.fluidTargetType = fluidCap.label;
    const fluidOpt = {
      type: fluidCap.type,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false,
      stencilBuffer: false,
    };

    this.bgRT = this.compRT = this.bloomA = this.bloomB = null;
    this.fluidA = this.fluidB = null;
    this._fluidFlip = false;
    this._opt = byteOpt;
    this._fluidOpt = fluidOpt;

    this.width = 1;
    this.height = 1;
  }

  /** live texture holding the latest fluid simulation frame */
  get fluidTexture() {
    const rt = this._fluidFlip ? this.fluidB : this.fluidA;
    return rt ? rt.texture : null;
  }

  _makeTargets(w, h) {
    for (const rt of [this.bgRT, this.compRT, this.bloomA, this.bloomB, this.fluidA, this.fluidB]) {
      rt?.dispose();
    }
    this.bgRT = new THREE.WebGLRenderTarget(
      Math.max(2, Math.floor(w * SCENE.bgScale)),
      Math.max(2, Math.floor(h * SCENE.bgScale)),
      this._opt,
    );
    this.compRT = new THREE.WebGLRenderTarget(w, h, this._opt);

    const fw = Math.max(2, Math.floor(w * SCENE.fluidScale));
    const fh = Math.max(2, Math.floor(h * SCENE.fluidScale));
    this.fluidA = new THREE.WebGLRenderTarget(fw, fh, this._fluidOpt);
    this.fluidB = new THREE.WebGLRenderTarget(fw, fh, this._fluidOpt);
    this._fluidFlip = false;
    this.fluid.uniforms.uTexel.value.set(1 / fw, 1 / fh);

    // Clear both ping-pong buffers cleanly on allocation/resize
    const prevColor = new THREE.Color();
    this.renderer.getClearColor(prevColor);
    const prevAlpha = this.renderer.getClearAlpha();
    this.renderer.setClearColor(0x000000, 1);
    for (const rt of [this.fluidA, this.fluidB]) {
      this.renderer.setRenderTarget(rt);
      this.renderer.clear();
    }
    this.renderer.setRenderTarget(null);
    this.renderer.setClearColor(prevColor, prevAlpha);

    const bw = Math.max(2, Math.floor(w * SCENE.bloomScale));
    const bh = Math.max(2, Math.floor(h * SCENE.bloomScale));
    this.bloomA = new THREE.WebGLRenderTarget(bw, bh, this._opt);
    this.bloomB = new THREE.WebGLRenderTarget(bw, bh, this._opt);
  }

  drawQuad(mat, target) {
    this.quadMesh.material = mat;
    this.renderer.setRenderTarget(target || null);
    this.renderer.render(this.quadScene, this.quadCam);
  }

  resize(cssW, cssH) {
    this.width = cssW;
    this.height = cssH;
    const dpr = this.renderer.getPixelRatio();
    this.renderer.setSize(cssW, cssH, false);
    const rw = Math.max(2, Math.floor(cssW * dpr));
    const rh = Math.max(2, Math.floor(cssH * dpr));
    this._makeTargets(rw, rh);

    this.bgCam.aspect = cssW / cssH;
    this.bgCam.updateProjectionMatrix();
    this.podField.layout(this.bgCam);

    const aspect = cssW / cssH;
    this.fog.uniforms.uAspect.value = aspect;
    this.fluid.uniforms.uAspect.value = aspect;
    this.glass.uniforms.uAspect.value = aspect;
    this.final.uniforms.uRes.value.set(rw, rh);

    return { rw, rh };
  }

  inkSize(rw, rh, budget) {
    const k = Math.min(1, Math.sqrt(budget / Math.max(rw * rh, 1)));
    return [Math.max(2, Math.round(rw * k)), Math.max(2, Math.round(rh * k))];
  }

  /**
   * Advance the ping-pong fluid ink simulation by one clamped timestep.
   * Passing `capture = true` transfers the current ink canvas into the fluid
   * FBO so Clear dissolves the logograms into rising, curling wisps.
   */
  stepFluid(ink, view, dt, capture = false) {
    if (!this.fluidA || !this.fluidB) return;
    const src = this._fluidFlip ? this.fluidB : this.fluidA;
    const dst = this._fluidFlip ? this.fluidA : this.fluidB;

    const u = this.fluid.uniforms;
    u.tPrev.value = src.texture;
    u.tInk.value = ink.tex;
    u.uTime.value = view.clock;
    u.uDt.value = Math.min(Math.max(dt, 0), 0.033);
    u.uPointer.value.set(view.pointer.x, view.pointer.y);
    u.uPress.value = view.press ?? 0;
    u.uDissipate.value = view.dissipate ?? 0;
    u.uCapture.value = capture ? 1 : 0;

    if (ink.burst) {
      u.uBurst.value.set(ink.burst.x, ink.burst.y, ink.burst.r, ink.burst.strength);
    } else {
      u.uBurst.value.set(0.5, 0.5, 0.25, 0);
    }

    this.drawQuad(this.fluid.mat, dst);
    this._fluidFlip = !this._fluidFlip;
  }

  /**
   * Live shader tuning knobs (matches SHADER in config.js).
   */
  setTuning(overrides = {}) {
    if (overrides.uMistDensity != null) this.fog.uniforms.uMistDensity.value = overrides.uMistDensity;
    if (overrides.uCurlStrength != null) this.fluid.uniforms.uCurlStrength.value = overrides.uCurlStrength;
    if (overrides.uInkViscosity != null) this.fluid.uniforms.uInkViscosity.value = overrides.uInkViscosity;
    if (overrides.uInkBuoyancy != null) this.fluid.uniforms.uInkBuoyancy.value = overrides.uInkBuoyancy;
    if (overrides.uGlassRefraction != null) this.glass.uniforms.uGlassRefraction.value = overrides.uGlassRefraction;
    if (overrides.uHeptapodVisibility != null) {
      for (const p of this.podField.pods) p.mat.uniforms.uVisibility.value = overrides.uHeptapodVisibility;
    }
  }

  /**
   * @param {import('../ink/writer.js').InkWriter} ink
   * @param {object} view  { clock, pointer, heat, press, dissipate }
   * @param {number} [dt]
   */
  render(ink, view, dt = 1 / 60) {
    const r = this.renderer;

    this.stepFluid(ink, view, dt, false);

    r.setRenderTarget(this.bgRT);
    r.render(this.bgScene, this.bgCam);

    this.glass.uniforms.tBg.value = this.bgRT.texture;
    this.glass.uniforms.tInk.value = ink.tex;
    this.glass.uniforms.tWet.value = ink.wtex;
    this.glass.uniforms.tFluid.value = this.fluidTexture;
    this.glass.uniforms.uRes.value.set(ink.canvas.width, ink.canvas.height);
    this.glass.uniforms.uTime.value = view.clock;
    this.glass.uniforms.uMouse.value.set(view.pointer.x, view.pointer.y);
    this.glass.uniforms.uHeat.value = view.heat;
    this.glass.uniforms.uPress.value = view.press ?? 0;
    this.glass.uniforms.uTremor.value.set(view.tremor?.x ?? 0, view.tremor?.y ?? 0);
    this.glass.uniforms.uDissolve.value = view.dissolve ?? 0;
    this.drawQuad(this.glass.mat, this.compRT);

    this.bloom.bright.uniforms.tIn.value = this.compRT.texture;
    this.bloom.bright.uniforms.uTexel.value.set(1 / this.compRT.width, 1 / this.compRT.height);
    this.drawQuad(this.bloom.bright, this.bloomA);

    this.bloom.blur.uniforms.tIn.value = this.bloomA.texture;
    this.bloom.blur.uniforms.uDir.value.set(1 / this.bloomA.width, 0);
    this.drawQuad(this.bloom.blur, this.bloomB);

    this.bloom.blur.uniforms.tIn.value = this.bloomB.texture;
    this.bloom.blur.uniforms.uDir.value.set(0, 1 / this.bloomA.height);
    this.drawQuad(this.bloom.blur, this.bloomA);

    this.final.uniforms.tComp.value = this.compRT.texture;
    this.final.uniforms.tBloom.value = this.bloomA.texture;
    this.final.uniforms.uTime.value = view.clock;
    this.drawQuad(this.final.mat, null);
  }

  /** Cleanly dispose all GPU resources on teardown. */
  dispose() {
    for (const rt of [this.bgRT, this.compRT, this.bloomA, this.bloomB, this.fluidA, this.fluidB]) {
      rt?.dispose();
    }
    this.quadGeo.dispose();
    this.fog.mat.dispose();
    this.fluid.mat.dispose();
    this.glass.mat.dispose();
    this.bloom.bright.dispose();
    this.bloom.blur.dispose();
    this.final.mat.dispose();
    for (const p of this.podField.pods) {
      p.mesh.geometry.dispose();
      p.mat.dispose();
    }
    this.renderer.dispose();
  }
}
