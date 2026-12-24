import {HarmonicBurstController} from './harmonic-burst.js';
import {OfflineMapProviderStub} from './map-provider-stub.js';

export function attachStartupAnimation({mouth, replayIntro, reducedMotion}) {
    const stage = document.createElement('div');
    document.body.appendChild(stage);
    const burst = new HarmonicBurstController(stage, {mapProvider: new OfflineMapProviderStub()});
    burst.overlay.inert = true;
    function closeEarth() {
        burst.returnToOrb();
        burst.overlay.inert = true;
    }

    mouth.on('earth', () => {
        if (reducedMotion?.matches) return;
        burst.overlay.inert = false;
        burst.triggerBurstToEarth();
        burst.returnBtn.focus();
    });
    burst.returnBtn.addEventListener('click', () => {
        closeEarth();
        if (mouth.state === 'earth') mouth.toLogo();
        if (history.state?.theWordEarth) history.back();
    });
    window.addEventListener('popstate', closeEarth);
    mouth.on('logo', closeEarth);
    reducedMotion?.addEventListener?.('change', () => {
        if (reducedMotion.matches) {
            closeEarth();
        }
    });
}
