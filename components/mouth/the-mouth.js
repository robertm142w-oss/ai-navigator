/* www/components/mouth/the-mouth.js
 * Standalone 4-state Mouth component (idle, listening, thinking, speaking)
 * with DPR-aware upward-flick gesture detection and strict RAF suspension.
 */

const VALID_STATES = new Set(['idle', 'listening', 'thinking', 'speaking']);
const BASE_CANVAS_SIZE = 220;
const MAX_DPR_SCALE = 2;

export class TheMouthController {
  constructor(container, options = {}) {
    if (!container) {
      throw new Error('TheMouthController requires a valid mount container.');
    }

    this.container = container;
    this.onUpwardFlick = typeof options.onUpwardFlick === 'function' ? options.onUpwardFlick : null;
    this.onGesture = typeof options.onGesture === 'function' ? options.onGesture : null;
    this.state = VALID_STATES.has(options.initialState) ? options.initialState : 'idle';
    this.suspended = false;
    this.destroyed = false;
    this.audioLevel = 0;
    this.phase = 0;
    this.rafId = null;

    this.pointerId = null;
    this.startY = 0;
    this.startX = 0;
    this.startTime = 0;

    this._render();
    this._syncCanvasDpr();
    this._bindEvents();
    this._startLoop();
  }

  _render() {
    this.container.innerHTML = `
      <div class="mouth-orb-wrap" data-mouth-wrap>
        <div class="mouth-orb" data-mouth-orb data-state="${this.state}" role="img" aria-label="The Word AI Orb (${this.state})">
          <div class="mouth-horn mouth-horn--left"></div>
          <div class="mouth-horn mouth-horn--right"></div>
          <div class="mouth-cavity">
            <div class="mouth-inner-orb" data-inner-orb></div>
            <canvas class="mouth-wave-canvas" width="${BASE_CANVAS_SIZE}" height="${BASE_CANVAS_SIZE}"></canvas>
          </div>
          <div class="mouth-fang mouth-fang--left"></div>
          <div class="mouth-fang mouth-fang--right"></div>
        </div>
      </div>
    `;

    this.wrapEl = this.container.querySelector('[data-mouth-wrap]');
    this.orbEl = this.container.querySelector('[data-mouth-orb]');
    this.innerOrbEl = this.container.querySelector('[data-inner-orb]');
    this.canvas = this.container.querySelector('.mouth-wave-canvas');
    this.ctx = this.canvas ? this.canvas.getContext('2d') : null;
  }

  _syncCanvasDpr() {
    if (!this.canvas || !this.ctx) return;
    const dpr = Math.max(1, Math.min(MAX_DPR_SCALE, window.devicePixelRatio || 1));
    const targetSize = Math.round(BASE_CANVAS_SIZE * dpr);
    if (this.canvas.width !== targetSize || this.canvas.height !== targetSize) {
      this.canvas.width = targetSize;
      this.canvas.height = targetSize;
    }
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  _bindEvents() {
    this._onPointerDown = (e) => {
      if (this.destroyed || this.pointerId !== null || (this.suspended && !this.onGesture)) return;
      this.pointerId = e.pointerId;
      this.startY = e.clientY;
      this.startX = e.clientX;
      this.startTime = performance.now();
    };

    this._onPointerUp = (e) => {
      if (e.pointerId !== this.pointerId) return;
      const dprScale = Math.max(0.85, Math.min(1.5, (window.devicePixelRatio || 1) / 2));
      const dy = this.startY - e.clientY;
      const horizontal = e.clientX - this.startX;
      const dx = Math.abs(horizontal);
      const dt = Math.max(1, performance.now() - this.startTime);
      const velocity = dy / dt;
      this.pointerId = null;

      if (this.destroyed || (this.suspended && !this.onGesture)) return;

      const minDistance = 56 * dprScale;
      if (dy >= minDistance && dy > dx * 1.4 && velocity >= 0.38 && this.onUpwardFlick) {
        this.onUpwardFlick({ dy, velocity });
      } else if (Math.hypot(dx, dy) < 12 && dt < 350) {
        this.onGesture?.('tap');
      } else if (Math.hypot(dx, dy) >= 40) {
        this.onGesture?.(dx > Math.abs(dy) ? (horizontal > 0 ? 'right' : 'left') : (dy > 0 ? 'up' : 'down'));
      }
    };

    this._onPointerCancel = (e) => {
      if (e.pointerId === this.pointerId) {
        this.pointerId = null;
      }
    };

    this._onVisibilityChange = () => {
      if (document.hidden) {
        this._stopLoop();
      } else if (!this.suspended && !this.destroyed) {
        this._syncCanvasDpr();
        this._startLoop();
      }
    };

    this.wrapEl.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('pointercancel', this._onPointerCancel);
    document.addEventListener('visibilitychange', this._onVisibilityChange);
  }

  setState(nextState) {
    if (!VALID_STATES.has(nextState) || this.destroyed) return;
    this.state = nextState;
    if (this.orbEl) {
      this.orbEl.dataset.state = nextState;
      this.orbEl.setAttribute('aria-label', `The Word AI Orb (${nextState})`);
    }
  }

  setAudioEnvelope(level) {
    const num = Number(level);
    this.audioLevel = Number.isFinite(num) ? Math.max(0, Math.min(1, num)) : 0;
  }

  setSuspended(flag) {
    const next = Boolean(flag);
    if (this.suspended === next || this.destroyed) return;
    this.suspended = next;
    if (this.suspended) {
      this._stopLoop();
    } else if (!document.hidden) {
      this._syncCanvasDpr();
      this._startLoop();
    }
  }

  _startLoop() {
    if (this.rafId !== null || this.suspended || this.destroyed) return;
    const tick = () => {
      if (this.suspended || this.destroyed || document.hidden) {
        this.rafId = null;
        return;
      }
      this._drawFrame();
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  _stopLoop() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  _drawFrame() {
    if (!this.ctx || !this.canvas) return;
    const width = BASE_CANVAS_SIZE;
    const height = BASE_CANVAS_SIZE;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, width, height);

    const speed =
      this.state === 'speaking' ? 0.14 :
      this.state === 'thinking' ? 0.09 :
      this.state === 'listening' ? 0.06 : 0.025;
    this.phase += speed;

    const env = this.audioLevel;
    const baseAmp =
      this.state === 'speaking' ? 14 + env * 22 :
      this.state === 'listening' ? 9 + env * 16 :
      this.state === 'thinking' ? 11 : 4;

    if (this.innerOrbEl && this.state === 'speaking') {
      const scale = 1 + env * 0.18;
      this.innerOrbEl.style.transform = `translateY(-4%) scale(${scale.toFixed(3)})`;
    } else if (this.innerOrbEl && this.state !== 'speaking') {
      this.innerOrbEl.style.transform = '';
    }

    const strokes = [
      { color: 'rgba(58, 134, 255, 0.85)', offset: 0, freq: 0.045 },
      { color: 'rgba(157, 78, 221, 0.85)', offset: 1.7, freq: 0.06 },
      { color: 'rgba(255, 42, 133, 0.72)', offset: 3.1, freq: 0.038 },
    ];

    const midY = height * 0.56;
    for (const s of strokes) {
      ctx.beginPath();
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 2.4;
      for (let x = 18; x <= width - 18; x += 6) {
        const norm = Math.sin(((x - 18) / (width - 36)) * Math.PI);
        const y = midY + Math.sin(x * s.freq + this.phase + s.offset) * baseAmp * norm;
        if (x === 18) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this._stopLoop();
    this.wrapEl?.removeEventListener('pointerdown', this._onPointerDown);
    window.removeEventListener('pointerup', this._onPointerUp);
    window.removeEventListener('pointercancel', this._onPointerCancel);
    document.removeEventListener('visibilitychange', this._onVisibilityChange);
    this.container.innerHTML = '';
    this.ctx = null;
    this.canvas = null;
  }
}
