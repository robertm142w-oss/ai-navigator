/**
 * Module: word-nav-orb-controller.js
 * Assignment: ASRM EXECUTE — WORD-RENDER-001 (Build 108 Candidate)
 * State machine, kinetic physics & touch event binder for THE MOUTH.
 */

export class WordNavOrbController {
  constructor(element, rendererInstance, eventCallback) {
    if (!element) throw new Error('Orb container element required.');
    this.element = element;
    this.renderer = rendererInstance;
    this.dispatch = eventCallback || (() => {});

    this.state = 'idle'; // idle | listening | thinking | speaking | earth
    this.previousState = 'idle';

    // Gesture Tracking Records
    this.touchStartX = 0;
    this.touchStartY = 0;
    this.touchStartTime = 0;
    this.initialPinchDist = 0;
    this.isHolding = false;
    this.holdTimer = null;
    this._activeTouchInsideOrb = false;

    this._onTouchStart = (e) => this.onTouchStart(e);
    this._onTouchMove = (e) => this.onTouchMove(e);
    this._onTouchEnd = (e) => this.onTouchEnd(e);
    this._onTouchCancel = () => this.cancelGesture();

    this.bindTouchEvents();
  }

  bindTouchEvents() {
    const el = this.element;
    el.addEventListener('touchstart', this._onTouchStart, { passive: false });
    el.addEventListener('touchmove', this._onTouchMove, { passive: false });
    el.addEventListener('touchend', this._onTouchEnd, { passive: false });
    el.addEventListener('touchcancel', this._onTouchCancel);
  }

  _isInScrollContainer(target) {
    if (!target || typeof target.closest !== 'function') return false;
    return Boolean(target.closest('#response, .scroll-container, .word-reply-scroll'));
  }

  onTouchStart(e) {
    if (this._isInScrollContainer(e.target)) {
      this._activeTouchInsideOrb = false;
      return;
    }
    this._activeTouchInsideOrb = true;
    e.preventDefault();

    if (e.touches.length === 1) {
      const t = e.touches[0];
      this.touchStartX = t.clientX;
      this.touchStartY = t.clientY;
      this.touchStartTime = performance.now();
      this.isHolding = false;

      clearTimeout(this.holdTimer);
      this.holdTimer = setTimeout(() => {
        this.isHolding = true;
        this.triggerBurst('hold', 560);
      }, 500);
    } else if (e.touches.length === 2) {
      clearTimeout(this.holdTimer);
      this.initialPinchDist = this.getHypot(e.touches);
    }
  }

  onTouchMove(e) {
    if (!this._activeTouchInsideOrb || this._isInScrollContainer(e.target)) return;
    e.preventDefault();

    if (e.touches.length === 1) {
      const t = e.touches[0];
      const dx = t.clientX - this.touchStartX;
      const dy = t.clientY - this.touchStartY;

      if (Math.hypot(dx, dy) > 10) {
        clearTimeout(this.holdTimer);
      }

      const w = (typeof window !== 'undefined' && window.innerWidth) || 360;
      const h = (typeof window !== 'undefined' && window.innerHeight) || 800;
      const normX = (dx / w) * 2;
      const normY = (dy / h) * 2;

      if (this.renderer && typeof this.renderer.setTilt === 'function') {
        this.renderer.setTilt(normX, normY);
      }
      this.dispatch('tilt', { x: normX, y: normY });
    } else if (e.touches.length === 2) {
      const currentDist = this.getHypot(e.touches);
      const scaleDelta = currentDist / (this.initialPinchDist || currentDist || 1);
      if (this.renderer && typeof this.renderer.setDepth === 'function') {
        this.renderer.setDepth((scaleDelta - 1.0) * 3.0);
      }
      this.dispatch('depth', { scale: scaleDelta });
    }
  }

  onTouchEnd(e) {
    clearTimeout(this.holdTimer);
    if (!this._activeTouchInsideOrb) return;
    this._activeTouchInsideOrb = false;

    if (this.renderer && typeof this.renderer.resetTilt === 'function') {
      this.renderer.resetTilt();
    }

    if (this.isHolding) {
      this.isHolding = false;
      return;
    }

    const duration = performance.now() - this.touchStartTime;
    const touch = e.changedTouches && e.changedTouches[0];
    if (!touch) return;

    const dx = touch.clientX - this.touchStartX;
    const dy = touch.clientY - this.touchStartY;
    const distance = Math.hypot(dx, dy);
    const velocity = distance / (duration || 1);

    // Fast flick up detection -> Earth morph
    if (dy < -80 && velocity > 1.2) {
      this.toggleEarthMorph();
      return;
    }

    // Standard directional swipe detection
    if (distance > 45 && duration < 400) {
      if (Math.abs(dx) > Math.abs(dy)) {
        const dir = dx > 0 ? 'right' : 'left';
        const evt = dx > 0 ? 'listen' : 'map';
        if (this.renderer && typeof this.renderer.triggerDirectionalSpin === 'function') {
          this.renderer.triggerDirectionalSpin(dir, 580);
        }
        this.triggerBurst(evt, 580);
      } else {
        const dir = dy > 0 ? 'down' : 'up';
        const evt = dy > 0 ? 'voice' : 'permissions';
        if (this.renderer && typeof this.renderer.triggerDirectionalSpin === 'function') {
          this.renderer.triggerDirectionalSpin(dir, 620);
        }
        this.triggerBurst(evt, 620);
      }
      return;
    }

    // Tap execution
    if (distance <= 10 && duration < 300) {
      if (this.renderer && typeof this.renderer.triggerTapBounce === 'function') {
        this.renderer.triggerTapBounce();
      }
      this.triggerBurst('tap', 560);
    }
  }

  cancelGesture() {
    clearTimeout(this.holdTimer);
    this.isHolding = false;
    this._activeTouchInsideOrb = false;
    if (this.renderer && typeof this.renderer.resetTilt === 'function') {
      this.renderer.resetTilt();
    }
  }

  getHypot(touches) {
    return Math.hypot(
      touches[0].clientX - touches[1].clientX,
      touches[0].clientY - touches[1].clientY
    );
  }

  toggleEarthMorph() {
    if (this.state !== 'earth') {
      this.previousState = this.state;
      this.setMode('earth');
      if (this.renderer && typeof this.renderer.toEarth === 'function') {
        this.renderer.toEarth();
      }
      this.triggerBurst('earth', 655);
    } else {
      const next = this.previousState || 'idle';
      this.setMode(next);
      if (this.renderer && typeof this.renderer.toLogo === 'function') {
        this.renderer.toLogo();
      }
      this.triggerBurst('logo', 655);
    }
  }

  setMode(newMode) {
    this.state = newMode || 'idle';
    if (this.renderer && typeof this.renderer.setMode === 'function') {
      this.renderer.setMode(this.state);
    }
    this.dispatch('statechange', { mode: this.state });
  }

  triggerBurst(eventName, durationMs) {
    if (this.renderer && typeof this.renderer.triggerHarmonicBurst === 'function') {
      this.renderer.triggerHarmonicBurst(durationMs, () => {
        this.dispatch(eventName, { timestamp: performance.now() });
      });
    } else {
      this.dispatch(eventName, { timestamp: performance.now() });
    }
  }

  dispose() {
    clearTimeout(this.holdTimer);
    this.holdTimer = null;
    if (this.element) {
      this.element.removeEventListener('touchstart', this._onTouchStart);
      this.element.removeEventListener('touchmove', this._onTouchMove);
      this.element.removeEventListener('touchend', this._onTouchEnd);
      this.element.removeEventListener('touchcancel', this._onTouchCancel);
    }
  }
}

if (typeof window !== 'undefined') {
  window.WordNavOrbController = WordNavOrbController;
}
