/* www/components/mouth/map-provider-stub.js
 * Zero-dependency offline MapProvider stub (zero external map/network SDK calls).
 */

export class OfflineMapProviderStub {
  constructor() {
    this.container = null;
    this.statusEl = null;
  }

  mount(container) {
    this.container = container;
    if (!this.container) return;

    this.container.innerHTML = `
      <div style="text-align:center;font-size:0.85rem;color:#c9d6ea;max-width:290px;">
        <div data-map-status>Earth Globe Ready (Offline Local Stub)</div>
        <div style="margin-top:8px;display:flex;gap:6px;justify-content:center;flex-wrap:wrap;">
          <button type="button" class="mouth-btn" data-demo-focus>Focus Address</button>
          <button type="button" class="mouth-btn" data-demo-route>Plan Route</button>
        </div>
      </div>
    `;

    this.statusEl = this.container.querySelector('[data-map-status]');
    this._onFocus = () => this.focusAddress('Portland, OR');
    this._onRoute = () => this.planRoute('Current Location', 'Destination');

    this.container.querySelector('[data-demo-focus]')?.addEventListener('click', this._onFocus);
    this.container.querySelector('[data-demo-route]')?.addEventListener('click', this._onRoute);
  }

  setGlobeView() {
    if (this.statusEl) {
      this.statusEl.textContent = 'Earth Globe View — Offline Navigation Ready';
    }
  }

  focusAddress(query) {
    if (this.statusEl) {
      this.statusEl.textContent = `Offline Target Queued: ${String(query || 'Unknown')}`;
    }
  }

  planRoute(origin, destination) {
    if (this.statusEl) {
      this.statusEl.textContent = `Offline Route Stub: ${origin} → ${destination}`;
    }
  }

  unmount() {
    if (!this.container) return;
    this.container.querySelector('[data-demo-focus]')?.removeEventListener('click', this._onFocus);
    this.container.querySelector('[data-demo-route]')?.removeEventListener('click', this._onRoute);
    this.container.innerHTML = '';
    this.container = null;
    this.statusEl = null;
  }
}
