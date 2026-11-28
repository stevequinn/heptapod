/* ═══════════════════════════════════════════════════════════════════════════
   Heptapod — Ink on Glass

   Wiring. Everything with real behaviour lives in its own module:

     config.js         every tunable (STYLE, SHADER, CONCEPTS, AUDIO, UI)
     lib/math.js       noise, easing, deterministic string hashing
     ca/               Wolfram's cellular automaton — kept as an experiment
     ink/              calibrated deposition logogram generator & InkWriter
     unwrap/           the twelve-section analytic view & proof sheet
     scene/            WebGL: volumetric fog, towering Heptapods, ping-pong
                       fluid wisps, thick glass composite, bloom & grade
     ui/               auto-hiding chrome, concept synthesizer, press/gyro
                       input, layered Web Audio foley + room tone

   This file owns the clock, pointer/concept orchestration, and glyph requests.
   ═══════════════════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
import { CONCEPTS, INK, SCENE, SHADER, UI, UNWRAP } from './config.js';
import { clamp, hashString, lerp } from './lib/math.js';
import { makeRingGlyph } from './ink/glyph.js';
import { cloudTile } from './ink/smoke.js';
import { InkWriter } from './ink/writer.js';
import { UnwrapView } from './unwrap/panel.js';
import { Stage } from './scene/stage.js';
import { Chrome } from './ui/chrome.js';
import { createPointer, createKeys, queryFlags } from './ui/input.js';
import { createSound } from './ui/sound.js';

const chrome = new Chrome();
window.addEventListener('error', (ev) => chrome.fatal(ev.error || ev.message));
window.addEventListener('unhandledrejection', (ev) => chrome.fatal(ev.reason));

const flags = queryFlags();

if (flags.proof) {
  const { renderProofSheet } = await import('./unwrap/proof.js');
  renderProofSheet(flags.proof, { unwrap: flags.unwrap });
} else {
  boot();
}

function boot() {
const stage = new Stage(document.body);
const ink = new InkWriter();
const unwrap = new UnwrapView(
  document.getElementById('unwrap'),
  document.getElementById('unwrap-labels'),
);
const pointer = createPointer(document.getElementById('scene-canvas'), chrome);

/* ── state ──────────────────────────────────────────────────────────────── */

const app = {
  clock: 0,
  heat: 0,
  /** decays after Clear so the fluid simulation shears captured ink upward */
  clearImpulse: 0,
  seed: flags.seed ?? 1337,
  activeConcept: null,
  spawnTimer: 7,
  last: performance.now() / 1000,
  frame: 0,
  /** the opening inscription: a beat after load, unless the visitor asks first */
  openingAt: 3.0,
  openingDone: false,
  openingCancelled: false,
  /** queued glyph waiting out the Heptapod pre-burst approach beat */
  pending: null,
};

/* ── sizing ─────────────────────────────────────────────────────────────── */

function resize() {
  const { rw, rh } = stage.resize(window.innerWidth, window.innerHeight);
  const [iw, ih] = stage.inkSize(rw, rh, INK.budget);
  ink.resize(iw, ih);
  stage.glass.uniforms.uRes.value.set(ink.canvas.width, ink.canvas.height);
  unwrap.resize(window.innerWidth, window.innerHeight, Math.min(devicePixelRatio || 1, UNWRAP.dpr));
}
window.addEventListener('resize', resize);
resize();

setTimeout(() => cloudTile(), 1800);

/* ── writing a glyph (with pre-burst Heptapod approach) ────────────────── */

function currentView() {
  return {
    clock: app.clock,
    pointer: { x: pointer.state.x, y: pointer.state.y },
    heat: app.heat,
    press: pointer.state.press,
    dissipate: clamp(Math.max(app.clearImpulse, ink.dissolvingStrength * 0.85), 0, 1),
  };
}

function updateModeLabel() {
  if (unwrap.on) {
    chrome.setMode('Twelve&nbsp;sections&nbsp;&nbsp;·&nbsp;&nbsp;Unwrapped');
  } else if (app.activeConcept) {
    const safe = app.activeConcept.replace(/[<>&]/g, '');
    chrome.setMode(`Heptapod&nbsp;B&nbsp;&nbsp;·&nbsp;&nbsp;${safe}`);
  } else {
    chrome.setMode('Heptapod&nbsp;B&nbsp;&nbsp;·&nbsp;&nbsp;Containment');
  }
}

/**
 * Emit a logogram onto the ink buffer and trigger fluid burst + acoustic foley.
 */
function emitGlyph(nx, ny, opts = {}) {
  const R = Math.min(ink.size.x * 0.28, ink.size.y * 0.225);
  const mx = (R * 1.28) / ink.size.x, my = (R * 1.28) / ink.size.y;
  nx = clamp(nx, mx, 1 - mx);
  ny = clamp(ny, my, 1 - my);

  const seed = opts.seed != null
    ? (opts.seed >>> 0)
    : ((app.seed = (app.seed * 1103515245 + 12345) >>> 0));

  chrome.twist((seed % 5) * 72);

  const glyph = makeRingGlyph(seed);
  ink.add(glyph, nx * ink.size.x, ny * ink.size.y, R * glyph.scale, INK.drawSeconds, {
    concept: opts.concept || null,
  });
  app.activeConcept = opts.concept || null;
  app.spawnTimer = SCENE.quiet;

  if (!opts.silent) sound.playInkBurst(seed);
  updateModeLabel();
  if (unwrap.on) unwrap.invalidate();
  return glyph;
}

/**
 * Request a logogram. Fires one cohesive ripple + heat pulse immediately on
 * request while the near Heptapod glides forward (`SCENE.approachDelay`)
 * before the ink condenses. Passing `{ immediate: true }` emits synchronously.
 */
function requestGlyph(nx, ny, opts = {}) {
  app.openingCancelled = true;
  stage.podField.triggerApproach(nx, ny);

  const R = Math.min(ink.size.x * 0.28, ink.size.y * 0.225);
  const mx = (R * 1.28) / ink.size.x, my = (R * 1.28) / ink.size.y;
  const rx = clamp(nx, mx, 1 - mx);
  const ry = clamp(ny, my, 1 - my);

  stage.fog.uniforms.uRipple.value.set(rx, 1 - ry, app.clock, 0.68);
  stage.glass.uniforms.uRipple.value.set(rx, 1 - ry, app.clock, 0.68);
  app.heat = 1;

  if (opts.immediate) {
    return emitGlyph(rx, ry, opts);
  }

  app.pending = {
    at: app.clock + SCENE.approachDelay,
    nx: rx,
    ny: ry,
    opts,
  };
  return null;
}

/**
 * Deterministically hash a word or phrase into a repeatable logogram seed.
 */
function synthesizeConcept(phrase, opts = {}) {
  const clean = String(phrase || '').trim();
  if (!clean) return null;
  const seed = hashString(clean);
  // Deterministic placement near the center of the observation window
  const fx = 0.42 + ((seed & 0xff) / 255) * 0.16;
  const fy = 0.44 + (((seed >>> 8) & 0xff) / 255) * 0.10;
  setActiveChip(clean);
  return requestGlyph(opts.nx ?? fx, opts.ny ?? fy, {
    ...opts,
    seed,
    concept: clean,
  });
}

function spawnGlyph() {
  if (ink.count || app.pending) return;
  setActiveChip(null);
  requestGlyph(Math.random() * 0.14 + 0.36, Math.random() * 0.11 + 0.43);
}

function writeOpening() {
  if (flags.concept) {
    synthesizeConcept(flags.concept, { immediate: true, silent: true });
    return;
  }
  const opening = makeRingGlyph(flags.seed ?? 20240515);
  stage.podField.triggerApproach(0.39, 0.49);
  ink.add(
    opening,
    ink.size.x * 0.39, ink.size.y * 0.49,
    Math.min(ink.size.x * 0.31, ink.size.y * 0.255), 3.1,
  );
}

/* ── concept synthesizer UI ─────────────────────────────────────────────── */

const chipsWrap = document.getElementById('concept-chips');
const conceptForm = document.getElementById('concept-form');
const conceptInput = document.getElementById('concept-input');
const chipButtons = new Map();

function setActiveChip(label) {
  const norm = label ? label.trim().toLowerCase() : '';
  for (const [key, btn] of chipButtons) {
    btn.classList.toggle('active', key === norm);
  }
}

if (chipsWrap) {
  for (const label of CONCEPTS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'concept-chip';
    btn.textContent = label;
    btn.addEventListener('click', () => {
      sound.start();
      chrome.wake();
      if (conceptInput) conceptInput.value = label;
      synthesizeConcept(label);
    });
    chipsWrap.appendChild(btn);
    chipButtons.set(label.toLowerCase(), btn);
  }
}

conceptForm?.addEventListener('submit', (e) => {
  e.preventDefault();
  sound.start();
  chrome.wake();
  const value = conceptInput?.value.trim();
  if (!value) {
    askGlyph();
    return;
  }
  synthesizeConcept(value);
  conceptInput?.blur();
});

/* ── actions ───────────────────────────────────────────────────────────── */

function askGlyph() {
  setActiveChip(null);
  requestGlyph(
    pointer.state.inside ? pointer.state.tx : 0.44,
    pointer.state.inside ? 1 - pointer.state.ty : 0.49,
  );
}

function clearInk() {
  app.openingCancelled = true;
  app.pending = null;
  app.activeConcept = null;
  setActiveChip(null);
  if (conceptInput) conceptInput.value = '';

  // Hand live ink over to the GPU fluid FBO so it shears upward into curling wisps
  if (ink.count > 0) {
    app.clearImpulse = 1.0;
    stage.stepFluid(ink, { ...currentView(), dissipate: 1.0 }, 1 / 60, true);
    sound.playClear();
  }

  ink.clear();
  app.spawnTimer = 2.6;
  updateModeLabel();
  unwrap.invalidate();
}

function setUnwrap(on) {
  unwrap.set(on);
  updateModeLabel();
}

const sound = createSound();

function paintSound() {
  const btn = document.getElementById('act-sound');
  btn.setAttribute('aria-pressed', String(sound.enabled));
  btn.classList.toggle('off', !sound.enabled);
  btn.querySelector('#sound-label').textContent = sound.enabled ? 'Sound on' : 'Sound off';
}

function toggleSound() {
  sound.setEnabled(!sound.enabled);
  paintSound();
}

for (const [id, fn] of [
  ['act-glyph', askGlyph],
  ['act-clear', clearInk],
  ['act-hide', () => chrome.toggleHidden()],
  ['act-sound', toggleSound],
]) {
  document.getElementById(id)?.addEventListener('click', fn);
}
paintSound();

const keys = createKeys(chrome);
keys.on('space', askGlyph);
keys.on('c', clearInk);
keys.on('h', () => chrome.toggleHidden());
keys.on('u', () => setUnwrap(!unwrap.on));
keys.on('m', toggleSound);

/* Pointer press-and-hold on the observation glass vs. quick tap/click. */
window.addEventListener('pointerdown', (e) => {
  sound.start();
  chrome.wake();
  if (e.target instanceof Element && e.target.closest('#ui, #synthesizer')) return;
  if (pointer.beginPress(e, app.clock)) {
    sound.playGlassTouch();
  }
});

function finishPointer() {
  const kind = pointer.endPress();
  if (kind === 'tap') {
    setActiveChip(null);
    requestGlyph(pointer.state.tx, 1 - pointer.state.ty);
  }
}
window.addEventListener('pointerup', finishPointer);
window.addEventListener('pointercancel', () => pointer.endPress());
window.addEventListener('keydown', () => sound.start());

/* ── the frame ─────────────────────────────────────────────────────────── */

function step(dt, draw = true, stepFluidOffline = false) {
  app.clock += dt;
  app.frame++;

  pointer.step(dt, app.clock);
  pointer.decay(dt);
  sound.setGlassHold(pointer.state.press);

  // Holding palm on the glass long enough elicits a Heptapod response right there
  if (pointer.state.down
    && !pointer.state.holdResponded
    && app.clock - pointer.state.downAt >= UI.holdRespondSeconds) {
    pointer.state.holdResponded = true;
    setActiveChip(null);
    requestGlyph(pointer.state.tx, 1 - pointer.state.ty);
  }

  // Fire queued glyph once the Heptapod pre-burst approach beat completes
  if (app.pending && app.clock >= app.pending.at) {
    const req = app.pending;
    app.pending = null;
    emitGlyph(req.nx, req.ny, req.opts);
  }

  app.spawnTimer -= dt;
  if (app.spawnTimer <= 0) {
    const busy = Math.min(pointer.state.moved, 60) / 60;
    spawnGlyph();
    const [lo, hi] = busy > 0.15 ? SCENE.busyCadence : SCENE.idleCadence;
    app.spawnTimer = lerp(lo, hi, Math.random());
  }

  if (!app.openingDone) {
    if (app.openingCancelled) {
      app.openingDone = true;
    } else if (app.clock >= app.openingAt) {
      app.openingDone = true;
      writeOpening();
    }
  }

  ink.update(dt);

  app.heat = Math.max(0, app.heat - dt * 0.55);
  app.clearImpulse = Math.max(0, app.clearImpulse - dt * 0.36);

  /* --- fog & towering Heptapods --------------------------------------- */
  const camX = (pointer.state.x - 0.5) + pointer.state.gx;
  const camY = (pointer.state.y - 0.5) + pointer.state.gy;
  stage.fog.uniforms.uTime.value = app.clock;
  stage.fog.uniforms.uCam.value.set(camX, camY);

  const head = ink.head;
  if (head) {
    const hx = head.x / ink.size.x, hy = 1 - head.y / ink.size.y;
    const k = clamp(head.t, 0, 1);
    stage.fog.uniforms.uGlow.value.set(hx, hy, 0.36 * k, 0.055 + 0.020 * k);
  } else {
    const g = stage.fog.uniforms.uGlow.value;
    g.z = lerp(g.z, 0, dt * 4);
    g.w = lerp(g.w, 0.04, dt * 4);
  }

  const focus = head
    ? { x: head.x / ink.size.x, y: head.y / ink.size.y }
    : (pointer.state.inside || pointer.state.down
      ? { x: pointer.state.x, y: 1 - pointer.state.y }
      : null);
  stage.podField.update(app.clock, dt, focus, head ? 1 : 0, pointer.state.press);

  stage.bgCam.position.x = camX * 0.6;
  stage.bgCam.position.y = camY * 0.45;
  stage.bgCam.lookAt(0, 0, -30);

  if (flags.debug) report();

  const view = currentView();
  if (!draw) {
    if (stepFluidOffline) stage.stepFluid(ink, view, dt, false);
    return;
  }

  stage.render(ink, view, dt);
  unwrap.draw(unwrap.on ? ink.latest() : null, ink.revision);
  chrome.pulse(1 + app.heat * 0.55);
}

function tick() {
  requestAnimationFrame(tick);
  const now = performance.now() / 1000;
  // Clamp dt to 0.033s so tab-switching never destabilizes fluid advection
  const dt = Math.min(now - app.last, 0.033);
  app.last = now;
  step(dt);
}

/* ── diagnostics ───────────────────────────────────────────────────────── */

let lastReport = 0;
function report() {
  if (app.clock - lastReport < 0.25) return;
  lastReport = app.clock;
  let sum = 0, nz = 0, peak = 0;
  try {
    const px = ink.ctx.getImageData(0, 0, ink.canvas.width, ink.canvas.height).data;
    for (let i = 3; i < px.length; i += 4 * 29) {
      if (px[i] > 8) { nz++; sum += px[i]; }
      if (px[i] > peak) peak = px[i];
    }
  } catch { /* canvas not readable; skip */ }
  const marks = ink.marks
    .map((m) => `${m.concept ? `"${m.concept}" ` : ''}${m.idx}/${m.glyph.ops.length} t=${m.t.toFixed(2)}` +
      (m.dissolving ? ` q=${m.q.toFixed(2)}` : ` a=${m.alpha.toFixed(2)}`))
    .join('\n         ');
  chrome.setDebug(
    `frame ${app.frame}  clock ${app.clock.toFixed(1)}s  fluid ${stage.fluidTargetType}\n` +
    `marks ${ink.count} (${INK.max} held, plus any retiring)  press ${pointer.state.press.toFixed(2)}\n` +
    `  ${marks || '—'}\n` +
    `ink ${ink.canvas.width}x${ink.canvas.height}  css ${stage.width}x${stage.height}\n` +
    `ink coverage ${nz} sampled, peak alpha ${peak}, mean ${nz ? (sum / nz).toFixed(0) : 0}\n` +
    `blots ${ink.marks[0]?.glyph.blots.length ?? '—'}  ·  ` +
    `filaments ${ink.marks[0]?.glyph.filaments.length ?? '—'}  ·  ` +
    `specks ${ink.marks[0]?.glyph.specks.length ?? '—'}`,
  );
}

/* ── boot ──────────────────────────────────────────────────────────────── */

if (flags.warm > 0) {
  writeOpening();
  app.openingDone = true;
}

if (flags.unwrap) {
  setUnwrap(true);
}

if (flags.at) {
  const [ax, ay] = flags.at;
  pointer.move(clamp(ax, 0, stage.width), clamp(ay, 0, stage.height));
  pointer.state.x = pointer.state.tx;
  pointer.state.y = pointer.state.ty;
  pointer.state.moved = 40;
}
if (flags.click) requestGlyph(pointer.state.tx, 1 - pointer.state.ty, { immediate: true });

stage.renderer.compile(stage.bgScene, stage.bgCam);

if (flags.warm > 0) {
  const n = Math.round(flags.warm * 60);
  for (let i = 0; i < n; i++) step(1 / 60, false, i >= n - 60);
  step(0, true);
  chrome.reveal();
  chrome.dismissBoot(true);
  app.last = performance.now() / 1000;
  requestAnimationFrame(tick);
} else {
  requestAnimationFrame(() => {
    chrome.reveal();
    chrome.dismissBoot();
    tick();
  });
}

window.addEventListener('beforeunload', () => stage.dispose());

window.heptapod = {
  app,
  ink,
  stage,
  unwrap,
  sound,
  requestGlyph,
  synthesizeConcept,
  SHADER,
  THREE,
  makeRingGlyph,
};
}
