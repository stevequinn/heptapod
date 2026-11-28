/* ═══════════════════════════════════════════════════════════════════════════
   Chrome: the reticle, title, concept synthesizer, footer, boot veil, fatal.

   All overlays fade in after boot and auto-hide to opacity 0 after 3.5s of
   inactivity so the viewport becomes a pure unobstructed observation window,
   waking smoothly on pointer movement, touch or keypress (and staying awake
   while typing in the concept input).
   ═══════════════════════════════════════════════════════════════════════════ */

import { UI } from '../config.js';

export class Chrome {
  constructor() {
    this.reticle = document.getElementById('reticle');
    this.title = document.getElementById('title');
    this.synth = document.getElementById('synthesizer');
    this.ui = document.getElementById('ui');
    this.mode = document.getElementById('title-mode');
    this.boot = document.getElementById('boot');
    this.fatalEl = document.getElementById('fatal');
    this.debugEl = document.getElementById('debug');
    this.inputEl = document.getElementById('concept-input');
    this.hidden = false;
    this.idleHidden = false;
    this._revealed = false;
    this._idleTimer = 0;

    if (this.inputEl) {
      this.inputEl.addEventListener('focus', () => this.wake());
      this.inputEl.addEventListener('blur', () => this._armIdle());
    }
  }

  get _layers() {
    return [this.title, this.synth, this.ui].filter(Boolean);
  }

  isInputFocused() {
    return Boolean(this.inputEl && document.activeElement === this.inputEl);
  }

  /** fade chrome in after boot and arm the auto-hide timer */
  reveal() {
    this._revealed = true;
    for (const el of this._layers) el.classList.add('visible');
    this._armIdle();
  }

  /** bring auto-hidden glass overlays back smoothly on user activity */
  wake() {
    if (!this._revealed || this.hidden) return;
    if (this.idleHidden) {
      this.idleHidden = false;
      for (const el of this._layers) el.classList.remove('idle-hidden');
    }
    this._armIdle();
  }

  _armIdle() {
    if (this._idleTimer) clearTimeout(this._idleTimer);
    if (!this._revealed || this.hidden || this.isInputFocused()) return;
    this._idleTimer = setTimeout(() => {
      this._idleTimer = 0;
      if (this.isInputFocused() || this.hidden) return;
      this.idleHidden = true;
      for (const el of this._layers) el.classList.add('idle-hidden');
    }, UI.idleFadeSeconds * 1000);
  }

  dismissBoot(immediate = false) {
    if (!this.boot || this.boot.classList.contains('gone')) return;
    this.boot.classList.add('gone');
    if (immediate) this.boot.remove();
    else setTimeout(() => this.boot?.remove(), 1300);
  }

  /** surface runtime errors rather than failing to a black screen */
  fatal(e) {
    const text = (e && (e.stack || e.message)) || e;
    this.fatalEl.hidden = false;
    this.fatalEl.textContent += text + '\n';
    console.error(e);
  }

  toggleHidden() {
    this.hidden = !this.hidden;
    if (this._idleTimer) { clearTimeout(this._idleTimer); this._idleTimer = 0; }
    for (const el of this._layers) {
      el.classList.toggle('visible', !this.hidden);
      el.classList.remove('idle-hidden');
    }
    this.idleHidden = false;
    if (!this.hidden) this._armIdle();
    return this.hidden;
  }

  moveReticle(x, y) {
    this.reticle.style.opacity = '1';
    this.reticle.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  }

  hideReticle() { this.reticle.style.opacity = '0'; }

  setPressing(on) {
    this.reticle?.classList.toggle('pressing', Boolean(on));
  }

  /** the reticle's arc steps a fifth of a turn per glyph, like a sector index */
  twist(deg) { this.reticle.style.setProperty('--twist', `${deg}deg`); }

  pulse(k) { this.reticle.style.setProperty('--pulse', k.toFixed(3)); }

  setMode(text) {
    if (this.mode) this.mode.innerHTML = text;
  }

  setDebug(text) {
    if (!this.debugEl) return;
    this.debugEl.hidden = !text;
    this.debugEl.textContent = text || '';
  }
}
