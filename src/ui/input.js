/* ═══════════════════════════════════════════════════════════════════════════
   Input: eased pointer, hand-on-glass press-and-hold, subtle gyroscope
   parallax on mobile, keyboard shortcuts (suppressed while typing), and
   deterministic query flags.
   ═══════════════════════════════════════════════════════════════════════════ */

import { UI } from '../config.js';
import { clamp } from '../lib/math.js';

export function createPointer(el, chrome) {
  const state = {
    /** eased pointer uv (x: 0..1 left-right, y: 0..1 bottom-top) */
    x: 0.5, y: 0.5,
    /** target pointer uv */
    tx: 0.5, ty: 0.5,
    /** subtle mobile gyroscope offset (-0.35..0.35), smoothly eased */
    gx: 0, gy: 0,
    tgx: 0, tgy: 0,
    /** how much the visitor has moved recently, 0..60 engagement */
    moved: 0,
    inside: false,
    /** hand-on-glass contact state */
    down: false,
    downAt: 0,
    held: false,
    holdResponded: false,
    /** eased 0..1 palm pressure sent to fluid & glass shaders */
    press: 0,
    width: 1,
    height: 1,
  };

  function measure() {
    state.width = Math.max(1, window.innerWidth);
    state.height = Math.max(1, window.innerHeight);
  }

  function move(clientX, clientY) {
    measure();
    state.tx = clamp(clientX / state.width, 0, 1);
    state.ty = clamp(1 - clientY / state.height, 0, 1);
    state.moved = Math.min(state.moved + 1, 60);
    state.inside = true;
    chrome.moveReticle(clientX, clientY);
    chrome.wake();
  }

  window.addEventListener('pointermove', (e) => move(e.clientX, e.clientY), { passive: true });
  window.addEventListener('pointerleave', () => {
    state.inside = false;
    state.down = false;
    state.held = false;
    chrome.setPressing(false);
    chrome.hideReticle();
  });
  window.addEventListener('blur', () => {
    state.inside = false;
    state.down = false;
    state.held = false;
    chrome.setPressing(false);
    chrome.hideReticle();
  });

  // Subtle gyroscope parallax on mobile; iOS Safari requires calling
  // DeviceOrientationEvent.requestPermission() from a user gesture.
  let gyroBound = false;
  let gyroRequested = false;
  function bindGyro() {
    if (gyroBound || typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) return;
    gyroBound = true;
    window.addEventListener('deviceorientation', (e) => {
      if (e.gamma == null || e.beta == null) return;
      state.tgx = clamp(e.gamma / 45, -1, 1) * 0.28;
      state.tgy = clamp((e.beta - 45) / 45, -1, 1) * 0.22;
    }, { passive: true });
  }
  function requestGyro() {
    if (gyroBound || gyroRequested || typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) return;
    gyroRequested = true;
    const DOE = window.DeviceOrientationEvent;
    if (typeof DOE.requestPermission === 'function') {
      DOE.requestPermission().then((res) => {
        if (res === 'granted') bindGyro();
      }).catch(() => {});
    } else {
      bindGyro();
    }
  }
  if (typeof window !== 'undefined'
    && 'DeviceOrientationEvent' in window
    && typeof window.DeviceOrientationEvent.requestPermission !== 'function') {
    bindGyro();
  }

  measure();

  return {
    state,
    move,
    requestGyro,
    /** begin press on the glass canvas; returns false for non-primary mouse buttons */
    beginPress(e, nowSec) {
      if (e.pointerType === 'mouse' && e.button !== 0) return false;
      move(e.clientX, e.clientY);
      state.down = true;
      state.downAt = nowSec;
      state.held = false;
      state.holdResponded = false;
      return true;
    },
    /** end press; returns 'tap' for quick click/tap or 'hold' if held */
    endPress() {
      if (!state.down) return null;
      const wasHeld = state.held;
      state.down = false;
      state.held = false;
      chrome.setPressing(false);
      return wasHeld ? 'hold' : 'tap';
    },
    step(dt, nowSec = 0) {
      const ease = 1 - Math.pow(0.0016, dt);
      state.x += (state.tx - state.x) * ease;
      state.y += (state.ty - state.y) * ease;

      const gyroEase = 1 - Math.pow(0.04, dt);
      state.gx += (state.tgx - state.gx) * gyroEase;
      state.gy += (state.tgy - state.gy) * gyroEase;

      if (state.down && nowSec - state.downAt >= UI.holdThreshold) {
        state.held = true;
        chrome.setPressing(true);
      }

      // Only engage palm-on-glass pressure once the press crosses holdThreshold,
      // so a quick click/tap never flashes the warm palm halo before the ripple.
      const pressGoal = state.down && state.held ? 1 : 0;
      const pressRate = pressGoal > state.press ? 5.0 : 3.2;
      state.press += (pressGoal - state.press) * (1 - Math.exp(-dt * pressRate));
    },
    decay(dt) {
      state.moved = Math.max(0, state.moved - dt * 6);
    },
  };
}

/**
 * Keyboard. Returns a map of actions so main.js can bind them without this
 * module knowing what they do. Ignores shortcuts while an input is focused.
 */
export function createKeys(chrome) {
  const handlers = new Map();
  window.addEventListener('keydown', (e) => {
    chrome?.wake();
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    const target = e.target;
    const typing = target instanceof Element
      && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
    if (typing) {
      if (e.key === 'Escape' && target instanceof HTMLElement) target.blur();
      return;
    }

    const key = e.code === 'Space' ? 'space' : e.key.toLowerCase();
    const fn = handlers.get(key);
    if (fn) {
      e.preventDefault();
      fn();
    }
  });
  return {
    on(key, fn) { handlers.set(key, fn); },
  };
}

/** query flags, for deterministic screenshots and tests */
export function queryFlags() {
  const qs = new URLSearchParams(location.search);
  const warm = clamp(parseFloat(qs.get('warm')) || 0, 0, 30);
  const at = qs.get('at');
  let point = null;
  if (at) {
    const [ax, ay] = at.split(',').map(Number);
    if (Number.isFinite(ax) && Number.isFinite(ay)) point = [ax, ay];
  }
  return {
    warm,
    at: point,
    click: qs.has('click'),
    debug: /[?&]debug/.test(location.search),
    unwrap: qs.has('unwrap'),
    seed: qs.has('seed') && Number.isFinite(+qs.get('seed')) ? (parseInt(qs.get('seed'), 10) >>> 0) : null,
    concept: qs.get('concept') || null,
    /** render a contact sheet of bare logograms and skip the scene entirely */
    proof: qs.has('proof')
      ? Math.max(1, Math.min(48, parseInt(qs.get('proof'), 10) || 18))
      : 0,
  };
}
