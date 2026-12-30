import {WordMediaRenderer} from './media-renderer.js';

export function installOpening(doc, win, Renderer) {
    const motion = win.matchMedia('(prefers-reduced-motion: reduce)');
    let pending = true, manual = false, current;
    function close() {
        if (!current) return;
        const active = current;
        current = null;
        win.clearTimeout(active.timer);
        active.layer.remove();
        active.orb?.dispose();
    }
    function show() {
        if (!pending || doc.hidden || (motion.matches && !manual)) return;
        pending = false; manual = false;
        const layer = doc.createElement('div');
        layer.className = 'word-launch';
        layer.setAttribute('aria-hidden', 'true');
        const canvas = doc.createElement('canvas');
        layer.append(canvas);
        doc.body.append(layer);
        const active = current = {layer, timer: win.setTimeout(close, 5500)};
        try {
            const orb = active.orb = new Renderer(canvas, {preset:'cobalt', maxPixelRatio:1.25});
            if (!orb.program) throw new Error('WebGL unavailable');
            orb.startRenderLoop();
            orb.playIntro(() => {
                if (current !== active) return;
                layer.classList.add('burst');
                orb.triggerHarmonicBurst(655);
                orb.toEarth(() => {
                    if (current === active) layer.classList.add('returning');
                });
            });
        } catch {
            active.orb?.dispose();
            active.orb = null;
            layer.classList.add('compass');
        }
    }
    function queue() {
        if (doc.hidden || !pending) return;
        win.requestAnimationFrame(() => win.requestAnimationFrame(show));
    }
    doc.addEventListener('visibilitychange', () => {
        if (doc.hidden) {
            if (current) pending = true;
            close();
        } else queue();
    });
    doc.addEventListener('pointerdown', close, {capture:true});
    win.addEventListener('pagehide', close);
    motion.addEventListener?.('change', () => { if (motion.matches) close(); });
    doc.getElementById('replay-intro').addEventListener('click', () => {
        close(); manual = true; pending = true; queue();
    });
    if (doc.readyState === 'complete') queue();
    else win.addEventListener('load', queue, {once:true});
}
if (typeof document !== 'undefined') installOpening(document, window, WordMediaRenderer);
