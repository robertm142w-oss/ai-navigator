import {TheMouthController} from './the-mouth.js';
import {HarmonicBurstController} from './harmonic-burst.js';
import {OfflineMapProviderStub} from './map-provider-stub.js';

export function attachStartupAnimation({mouth, replayIntro, reducedMotion}) {
    const stage = document.createElement('div');
    document.body.appendChild(stage);
    const burst = new HarmonicBurstController(stage, {mapProvider: new OfflineMapProviderStub()});
    burst.overlay.inert = true;
    let opening;

    function finishOpening() {
        if (!opening) return;
        const {element, controller, timer} = opening;
        opening = undefined;
        clearTimeout(timer);
        controller.destroy();
        element.remove();
    }

    function openAnimation() {
        finishOpening();
        if (reducedMotion?.matches || burst.isActive || document.hidden) return;
        const element = document.createElement('div');
        element.className = 'word-mouth-opening';
        element.setAttribute('aria-hidden', 'true');
        document.body.appendChild(element);
        try {
            const controller = new TheMouthController(element, {initialState: 'thinking'});
            const timer = setTimeout(finishOpening, 1100);
            opening = {element, controller, timer};
        } catch (error) {
            element.remove();
            throw error;
        }
    }

    function closeEarth() {
        burst.returnToOrb();
        burst.overlay.inert = true;
    }

    mouth.on('earth', () => {
        finishOpening();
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
    document.addEventListener('pointerdown', finishOpening, {capture: true});
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) finishOpening();
    });
    reducedMotion?.addEventListener?.('change', () => {
        if (reducedMotion.matches) {
            finishOpening();
            closeEarth();
        }
    });
    replayIntro.addEventListener('click', openAnimation);
    openAnimation();
}
