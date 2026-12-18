/* www/components/mouth/harmonic-burst.js
 * Split-second upward-flick harmonic burst -> Earth view controller.
 * Suspends background orb animation while Earth view is active.
 */

export const BURST_DURATION_MS = 655; // 75ms ring-2 delay + 560ms burst + 20ms settle
const RING_ANIMATION_MS = 560;
const SECOND_RING_DELAY_MS = 75;

export class HarmonicBurstController {
  constructor(stageElement, options = {}) {
    this.stage = stageElement;
    this.mouth = options.mouth ?? null;
    this.mapProvider = options.mapProvider ?? null;
    this.burstTimeout = null;
    this.isActive = false;

    this._renderOverlay();
    this._bindEvents();
  }

  _renderOverlay() {
    this.overlay = document.createElement('div');
    this.overlay.className = 'harmonic-burst-layer';
    this.overlay.style.setProperty('--burst-duration', `${RING_ANIMATION_MS}ms`);
    this.overlay.style.setProperty('--second-ring-delay', `${SECOND_RING_DELAY_MS}ms`);
    this.overlay.setAttribute('aria-hidden', 'true');
    this.overlay.innerHTML = `
      <div class="harmonic-ring harmonic-ring--1"></div>
      <div class="harmonic-ring harmonic-ring--2"></div>
      <div class="earth-globe-card">
        <div class="earth-sphere" role="img" aria-label="Earth Navigation Globe"></div>
        <div data-map-slot></div>
        <div class="earth-actions">
          <button type="button" class="mouth-btn" data-return-orb>Return to The Word</button>
        </div>
      </div>
    `;
    this.stage.appendChild(this.overlay);

    this.mapSlot = this.overlay.querySelector('[data-map-slot]');
    this.returnBtn = this.overlay.querySelector('[data-return-orb]');
    if (this.mapProvider && this.mapSlot) {
      this.mapProvider.mount(this.mapSlot);
    }
  }

  _bindEvents() {
    this._onReturnClick = () => this.returnToOrb();
    this._onVisibilityChange = () => {
      if (document.hidden && this.burstTimeout) {
        clearTimeout(this.burstTimeout);
        this.burstTimeout = null;
        this.overlay.classList.remove('is-bursting');
      }
    };

    this.returnBtn?.addEventListener('click', this._onReturnClick);
    document.addEventListener('visibilitychange', this._onVisibilityChange);
  }

  triggerBurstToEarth() {
    if (this.isActive) return;
    this.isActive = true;

    this.stage.classList.add('is-earth-active');
    this.overlay.classList.add('is-active', 'is-bursting');
    this.overlay.setAttribute('aria-hidden', 'false');

    this.mouth?.setSuspended(true);
    this.mapProvider?.setGlobeView();

    if (this.burstTimeout) clearTimeout(this.burstTimeout);
    this.burstTimeout = setTimeout(() => {
      this.overlay.classList.remove('is-bursting');
      this.burstTimeout = null;
    }, BURST_DURATION_MS);
  }

  returnToOrb() {
    if (!this.isActive) return;
    this.isActive = false;

    if (this.burstTimeout) {
      clearTimeout(this.burstTimeout);
      this.burstTimeout = null;
    }

    this.overlay.classList.remove('is-active', 'is-bursting');
    this.overlay.setAttribute('aria-hidden', 'true');
    this.stage.classList.remove('is-earth-active');

    this.mouth?.setSuspended(false);
  }

  destroy() {
    if (this.burstTimeout) {
      clearTimeout(this.burstTimeout);
      this.burstTimeout = null;
    }
    this.returnBtn?.removeEventListener('click', this._onReturnClick);
    document.removeEventListener('visibilitychange', this._onVisibilityChange);
    this.mapProvider?.unmount();
    this.overlay?.remove();
    this.overlay = null;
    this.mapSlot = null;
    this.returnBtn = null;
  }
}
