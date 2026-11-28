/* ═══════════════════════════════════════════════════════════════════════════
   Room tone + layered procedural Web Audio soundscape & foley.

   Keeps the recorded room tone (`background-sound.m4a`) as the warm acoustic
   bed, and layers a zero-asset Web Audio API graph on top:
     - A quiet, Jóhann Jóhannsson-inspired detuned sub-harmonic drone + slow
       LFO-filtered pink-noise mist shimmer that blends under the room tone
       (and gracefully carries the room alone if the audio file cannot play).
     - Synchronized acoustic foley:
         playInkBurst(seed)   deep sub-bass percussive swell + seeded resonant
                              glass harmonics + soft ink-in-water noise bloom
         playGlassTouch()     muted low-frequency glass thump on contact
         setGlassHold(amt)    subtle sustained glass resonance while holding
         playClear()          airy dissolving mist exhale on Clear

   Etiquette: never starts before a user gesture, respects `localStorage`
   (`heptapod.sound`, fallback `arrival.sound`), and pauses/suspends cleanly
   whenever the page is hidden or locked.
   ═══════════════════════════════════════════════════════════════════════════ */

import { SOUND, AUDIO } from '../config.js';
import trackUrl from '../audio/background-sound.m4a';

const PREF = 'heptapod.sound';
const PREF_OLD = 'arrival.sound';

// Sparse dark Dorian harmonic ratios for seeded glass resonance
const HARMONIC_RATIOS = [1, 9 / 8, 6 / 5, 4 / 3, 3 / 2, 8 / 5, 9 / 5, 2];

/** Build a reusable 3-second looping pink-noise AudioBuffer. */
function makePinkNoiseBuffer(ctx) {
  const len = Math.floor(ctx.sampleRate * 3);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < len; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.96900 * b2 + white * 0.1538520;
    b3 = 0.86650 * b3 + white * 0.3104856;
    b4 = 0.55000 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.0168980;
    data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.06;
    b6 = white * 0.115926;
  }
  return buf;
}

export function createSound() {
  const el = new Audio(trackUrl);
  el.loop = true;
  el.preload = 'auto';
  el.volume = SOUND.volume;

  let enabled = true;
  try {
    enabled = (localStorage.getItem(PREF) ?? localStorage.getItem(PREF_OLD)) !== 'off';
  } catch { /* private mode: sound defaults on, just not remembered */ }

  /** idle -> waiting -> on */
  let phase = 'idle';
  let timer = 0;

  /* ---- lazy Web Audio API graph ---------------------------------------- */
  let ctx = null;
  let masterGain = null;
  let wetSend = null;
  let holdGain = null;
  let pinkBuffer = null;

  function ensureGraph() {
    if (ctx) return true;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;

    try {
      ctx = new AudioCtx();
    } catch {
      return false;
    }

    masterGain = ctx.createGain();
    masterGain.gain.value = enabled ? 1 : 0;
    masterGain.connect(ctx.destination);

    // Subtle cavernous glass-chamber diffuser (dual cross-fed filtered delays)
    wetSend = ctx.createGain();
    wetSend.gain.value = 0.42;
    const d1 = ctx.createDelay(1.0);
    const d2 = ctx.createDelay(1.0);
    d1.delayTime.value = 0.29;
    d2.delayTime.value = 0.43;
    const fb1 = ctx.createGain();
    const fb2 = ctx.createGain();
    fb1.gain.value = 0.32;
    fb2.gain.value = 0.28;
    const wetLP = ctx.createBiquadFilter();
    wetLP.type = 'lowpass';
    wetLP.frequency.value = 900;

    wetSend.connect(d1);
    wetSend.connect(d2);
    d1.connect(fb1); fb1.connect(d2);
    d2.connect(fb2); fb2.connect(d1);
    d1.connect(wetLP);
    d2.connect(wetLP);
    wetLP.connect(masterGain);

    pinkBuffer = makePinkNoiseBuffer(ctx);

    /* ---- subtle Jóhannsson-inspired drone layer ------------------------ */
    const droneBus = ctx.createGain();
    droneBus.gain.value = AUDIO.droneGain;

    const droneLP = ctx.createBiquadFilter();
    droneLP.type = 'lowpass';
    droneLP.frequency.value = 148;
    droneLP.Q.value = 2.6;

    // Slow breathing LFO on filter cutoff
    const lfo = ctx.createOscillator();
    const lfoAmt = ctx.createGain();
    lfo.type = 'sine';
    lfo.frequency.value = 0.048;
    lfoAmt.gain.value = 54;
    lfo.connect(lfoAmt);
    lfoAmt.connect(droneLP.frequency);
    lfo.start();

    // Detuned low-octave sine + triangle + gentle fifth harmonic
    const oscDefs = [
      { type: 'sine', freq: 46.25, gain: 0.50 },
      { type: 'triangle', freq: 46.58, gain: 0.26 },
      { type: 'sine', freq: 69.30, gain: 0.14 },
    ];
    for (const def of oscDefs) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = def.type;
      o.frequency.value = def.freq;
      g.gain.value = def.gain;
      o.connect(g);
      g.connect(droneLP);
      o.start();
    }

    // Filtered pink-noise chamber mist shimmer
    const mistSrc = ctx.createBufferSource();
    mistSrc.buffer = pinkBuffer;
    mistSrc.loop = true;
    const mistBP = ctx.createBiquadFilter();
    mistBP.type = 'bandpass';
    mistBP.frequency.value = 310;
    mistBP.Q.value = 0.75;
    const mistGain = ctx.createGain();
    mistGain.gain.value = 0.22;

    const mistLfo = ctx.createOscillator();
    const mistLfoAmt = ctx.createGain();
    mistLfo.frequency.value = 0.072;
    mistLfoAmt.gain.value = 95;
    mistLfo.connect(mistLfoAmt);
    mistLfoAmt.connect(mistBP.frequency);
    mistLfo.start();

    mistSrc.connect(mistBP);
    mistBP.connect(mistGain);
    mistGain.connect(droneBus);
    mistSrc.start();

    droneLP.connect(droneBus);
    droneBus.connect(masterGain);

    /* ---- continuous palm-on-glass resonant hum (gated by holdGain) ----- */
    const holdOsc = ctx.createOscillator();
    holdOsc.type = 'sine';
    holdOsc.frequency.value = 92.5;
    const holdLP = ctx.createBiquadFilter();
    holdLP.type = 'lowpass';
    holdLP.frequency.value = 190;
    holdGain = ctx.createGain();
    holdGain.gain.value = 0;
    holdOsc.connect(holdLP);
    holdLP.connect(holdGain);
    holdGain.connect(masterGain);
    holdGain.connect(wetSend);
    holdOsc.start();

    return true;
  }

  const play = () => {
    if (!enabled || document.hidden) return;
    el.play().catch(() => { /* retry on next gesture */ });
    if (ensureGraph() && ctx) {
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      masterGain.gain.setTargetAtTime(1, ctx.currentTime, 0.25);
    }
  };

  const pauseAll = () => {
    el.pause();
    if (ctx && masterGain) {
      masterGain.gain.setTargetAtTime(0, ctx.currentTime, 0.08);
      if (ctx.state === 'running') {
        setTimeout(() => {
          if ((!enabled || document.hidden) && ctx?.state === 'running') {
            ctx.suspend().catch(() => {});
          }
        }, 250);
      }
    }
  };

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      pauseAll();
    } else if (phase === 'on' && enabled) {
      play();
    }
  });

  function readyForFoley() {
    if (!enabled || document.hidden) return false;
    if (!ensureGraph() || !ctx) return false;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return true;
  }

  return {
    get enabled() { return enabled; },
    get el() { return el; },
    get ctx() { return ctx; },

    /** call from pointer/key gestures; arms room tone & unlocks Web Audio */
    start() {
      if (!enabled) return;
      if (phase === 'idle') {
        phase = 'waiting';
        ensureGraph();
        if (ctx?.state === 'suspended') ctx.resume().catch(() => {});
        timer = setTimeout(() => {
          timer = 0;
          phase = 'on';
          play();
        }, SOUND.delay * 1000);
      } else if (phase === 'on' && (el.paused || ctx?.state === 'suspended')) {
        play();
      }
    },

    setEnabled(on) {
      enabled = on;
      try {
        localStorage.setItem(PREF, on ? 'on' : 'off');
        localStorage.removeItem(PREF_OLD);
      } catch { /* ignore */ }
      if (on) {
        if (timer) { clearTimeout(timer); timer = 0; }
        phase = 'on';
        play();
      } else {
        pauseAll();
      }
    },

    /**
     * Deep sub-bass percussive swell + seeded glass harmonic + ink-in-water
     * bloom triggered when a logogram injects onto the glass.
     */
    playInkBurst(seed = 1337) {
      if (!readyForFoley()) return;
      const now = ctx.currentTime;
      const lvl = AUDIO.burstGain;

      // 1. Deep sub-bass swell (62 Hz -> 31 Hz)
      const subOsc = ctx.createOscillator();
      const subGain = ctx.createGain();
      const subLP = ctx.createBiquadFilter();
      subOsc.type = 'sine';
      subOsc.frequency.setValueAtTime(62 + ((seed % 11) - 5) * 0.8, now);
      subOsc.frequency.exponentialRampToValueAtTime(31, now + 2.3);
      subLP.type = 'lowpass';
      subLP.frequency.value = 140;

      subGain.gain.setValueAtTime(0.0001, now);
      subGain.gain.linearRampToValueAtTime(lvl * 0.82, now + 0.20);
      subGain.gain.exponentialRampToValueAtTime(0.0001, now + 2.6);

      subOsc.connect(subLP);
      subLP.connect(subGain);
      subGain.connect(masterGain);
      subGain.connect(wetSend);
      subOsc.start(now);
      subOsc.stop(now + 2.7);

      // 2. Resonant glass harmonics seeded deterministically by the glyph
      const baseHz = 220 * HARMONIC_RATIOS[(seed >>> 0) % HARMONIC_RATIOS.length];
      const harmHz = baseHz * HARMONIC_RATIOS[((seed >>> 4) + 3) % HARMONIC_RATIOS.length];
      for (const [hz, amp, detune] of [
        [baseHz, lvl * 0.11, -3],
        [harmHz, lvl * 0.065, 4],
      ]) {
        const gOsc = ctx.createOscillator();
        const gGain = ctx.createGain();
        gOsc.type = 'sine';
        gOsc.frequency.value = hz;
        gOsc.detune.value = detune;

        gGain.gain.setValueAtTime(0.0001, now);
        gGain.gain.linearRampToValueAtTime(amp, now + 0.42);
        gGain.gain.exponentialRampToValueAtTime(0.0001, now + 3.1);

        gOsc.connect(gGain);
        gGain.connect(wetSend);
        gGain.connect(masterGain);
        gOsc.start(now);
        gOsc.stop(now + 3.2);
      }

      // 3. Soft filtered ink-in-water noise bloom
      if (pinkBuffer) {
        const nSrc = ctx.createBufferSource();
        nSrc.buffer = pinkBuffer;
        const nBP = ctx.createBiquadFilter();
        nBP.type = 'bandpass';
        nBP.Q.value = 1.4;
        nBP.frequency.setValueAtTime(190, now);
        nBP.frequency.exponentialRampToValueAtTime(480, now + 0.55);
        nBP.frequency.exponentialRampToValueAtTime(135, now + 2.1);

        const nGain = ctx.createGain();
        nGain.gain.setValueAtTime(0.0001, now);
        nGain.gain.linearRampToValueAtTime(lvl * 0.34, now + 0.30);
        nGain.gain.exponentialRampToValueAtTime(0.0001, now + 2.2);

        nSrc.connect(nBP);
        nBP.connect(nGain);
        nGain.connect(wetSend);
        nSrc.start(now, Math.random() * 1.2, 2.3);
      }
    },

    /** Muted low-frequency thump when pressing hand/pointer against the glass. */
    playGlassTouch() {
      if (!readyForFoley()) return;
      const now = ctx.currentTime;
      const lvl = AUDIO.touchGain;

      const osc = ctx.createOscillator();
      const lp = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(98, now);
      osc.frequency.exponentialRampToValueAtTime(42, now + 0.16);
      lp.type = 'lowpass';
      lp.frequency.value = 175;

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(lvl * 0.65, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);

      osc.connect(lp);
      lp.connect(gain);
      gain.connect(masterGain);
      gain.connect(wetSend);
      osc.start(now);
      osc.stop(now + 0.38);
    },

    /** Modulate subtle resonant hum while holding palm against the glass. */
    setGlassHold(intensity) {
      if (!ctx || !holdGain) return;
      const target = (enabled && !document.hidden) ? Math.max(0, Math.min(1, intensity)) * AUDIO.touchGain * 0.16 : 0;
      holdGain.gain.setTargetAtTime(target, ctx.currentTime, 0.12);
    },

    /** Soft airy mist exhale when clearing the pane into rising wisps. */
    playClear() {
      if (!readyForFoley() || !pinkBuffer) return;
      const now = ctx.currentTime;
      const nSrc = ctx.createBufferSource();
      nSrc.buffer = pinkBuffer;
      const lp = ctx.createBiquadFilter();
      lp.type = 'bandpass';
      lp.Q.value = 0.9;
      lp.frequency.setValueAtTime(420, now);
      lp.frequency.exponentialRampToValueAtTime(115, now + 1.35);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(AUDIO.burstGain * 0.28, now + 0.12);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 1.45);

      nSrc.connect(lp);
      lp.connect(g);
      g.connect(wetSend);
      g.connect(masterGain);
      nSrc.start(now, Math.random() * 1.2, 1.5);
    },
  };
}
