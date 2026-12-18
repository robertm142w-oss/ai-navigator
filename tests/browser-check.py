import json, sys, threading, http.server, functools, time
from playwright.sync_api import sync_playwright
root = sys.argv[1]; shots = sys.argv[2]
handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=root)
handler.log_message = lambda *a: None
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8765), handler)
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = 'http://127.0.0.1:8765/index.html'
results = {}
def rec(k, ok, detail=''):
    results[k] = {'pass': bool(ok), 'detail': detail}

# Stand-in for the Android WordVoice bridge: replays the event sequence the
# modified native plugin emits. Used ONLY to test page wiring.
BRIDGE = r"""
(() => {
  const handlers = {};
  const emit = (n, d) => (handlers[n] || []).forEach(f => f(d));
  window.__bridgeLog = [];
  window.Capacitor = { Plugins: { WordVoice: {
    addListener(n, f) { (handlers[n] ||= []).push(f); return Promise.resolve({ remove(){} }); },
    stop: async () => { window.__bridgeLog.push('stop'); },
    listen: () => new Promise(res => {
      window.__bridgeLog.push('listen');
      setTimeout(() => emit('voiceState', {state: 'ready'}), 50);
      [2, 6, 9, 4, 7].forEach((r, i) => setTimeout(() => emit('voiceLevel', {rms: r}), 100 + i * 60));
      setTimeout(() => emit('voicePartial', {text: 'hello'}), 300);
      setTimeout(() => { window.__midListen = {
          state: document.getElementById('voice-face').dataset.state,
          transcript: document.querySelector('[data-voice-transcript]').textContent,
          mouth: getComputedStyle(document.querySelector('[data-voice-mouth]')).getPropertyValue('--mouth-open') }; }, 420);
      setTimeout(() => emit('voiceState', {state: 'processing'}), 450);
      setTimeout(() => res({ text: 'hello' }), 500);
    }),
    speak: ({text}) => new Promise(res => {
      window.__bridgeLog.push('speak:' + text);
      emit('voiceState', {state: 'speaking'});
      [0, 120, 240].forEach(t => setTimeout(() => emit('speechWord', {start: 0, end: 3}), t));
      setTimeout(() => { window.__speakingState = document.getElementById('voice-face').dataset.state; }, 150);
      setTimeout(res, 400);
    })
  } } };
})();
"""

with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'])
    # ---------- 1. Baseline page load, no bridge (browser fallback path) ----------
    ctx = b.new_context(viewport={'width': 412, 'height': 915}, permissions=['microphone'])
    # Headless Chromium's SpeechRecognition crashes the renderer here (reproduced on the
    # untouched baseline too), so remove it to exercise the 'unavailable' fallback.
    ctx.add_init_script('delete window.SpeechRecognition; delete window.webkitSpeechRecognition;')
    page = ctx.new_page(); errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: m.type == 'error' and errors.append(m.text))
    page.goto(URL); page.wait_for_timeout(800)
    rec('page_loads_without_js_errors', not errors, errors[:3])
    rec('voice_face_hidden_when_idle', page.eval_on_selector('#voice-face', 'e => e.hidden'))
    rec('navigation_arrow_present', page.locator('#arrow-container svg path').count() == 1)
    rec('navigation_controls_present', page.locator('#start-btn').count() == 1 and page.locator('#unit-toggle').count() == 1)
    page.screenshot(path=f'{shots}/01-idle.png')

    # Real microphone waveform through getUserMedia + AnalyserNode (Chromium synthetic mic device)
    wave = page.evaluate("""async () => {
        const c = document.createElement('div');
        c.innerHTML = '<svg data-voice-mouth></svg><canvas data-voice-wave width=320 height=48></canvas><p data-voice-label></p><p data-voice-transcript></p>';
        document.body.append(c);
        const f = WordVoiceFace.createVoiceFace({document, window, container: c});
        f.setState('listening');
        const attached = await f.attachMicrophone();
        await new Promise(r => setTimeout(r, 700));
        const levels = f.levels;
        const tracksLive = f.microphoneAttached;
        f.setState('processing');
        const released = !f.microphoneAttached;
        f.destroy(); c.remove();
        return {attached, n: levels.length, max: Math.max(0, ...levels), tracksLive, released};
    }""")
    rec('live_waveform_from_real_getUserMedia_stream', wave['attached'] and wave['n'] > 10 and wave['max'] > 0.01, wave)
    rec('microphone_released_after_listening', wave['released'], wave)

    # Browser fallback when local speech recognition is not offered
    page.eval_on_selector('#mic-btn', 'e => e.click()'); page.wait_for_timeout(600)
    st = page.eval_on_selector('#voice-face', 'e => e.dataset.state')
    rec('unavailable_recognition_shows_error_not_crash', st == 'error' and not errors, {'state': st, 'status': page.inner_text('#aiStatus')})
    page.screenshot(path=f'{shots}/02-error-fallback.png')

    # The Mouth (3D logo) gestures: slide up opens permissions; fast flick up morphs into Earth
    page.evaluate("""() => { window.__mouthEvents = [];
        const c = document.getElementById('mouth');
        ['permissions','voice','map','listen','earth','logo','tap','ready'].forEach(n =>
            c.addEventListener('mouth:' + n, () => window.__mouthEvents.push(n))); }""")
    box = page.locator('#mouth').bounding_box()
    cx, cy = box['x'] + box['width']/2, box['y'] + box['height']/2
    page.wait_for_timeout(4200)  # let the opening animation finish
    page.mouse.move(cx, cy); page.mouse.down()
    for i in range(1, 13): page.mouse.move(cx, cy - i * 8); page.wait_for_timeout(40)
    page.mouse.up(); page.wait_for_timeout(1000)
    rec('gesture_slide_up_opens_permissions', page.eval_on_selector('#owner-settings', 'e => e.open'), page.evaluate('window.__mouthEvents'))
    page.keyboard.press('Escape'); page.wait_for_timeout(300)
    page.mouse.move(cx, cy); page.mouse.down(); page.mouse.move(cx, cy - 220, steps=1); page.mouse.up()
    page.wait_for_timeout(2200)
    rec('gesture_flick_up_morphs_to_earth', 'earth' in page.evaluate('window.__mouthEvents'), page.evaluate('window.__mouthEvents'))
    page.screenshot(path=f'{shots}/03-earth.png')
    page.go_back(); page.wait_for_timeout(2000)
    rec('back_returns_earth_to_logo', 'logo' in page.evaluate('window.__mouthEvents'), page.evaluate('window.__mouthEvents'))
    rec('no_errors_after_gestures', not errors, errors[:3])
    ctx.close()

    # ---------- 2. Android bridge stand-in: full voice round trip ----------
    ctx = b.new_context(viewport={'width': 412, 'height': 915})
    ctx.add_init_script(BRIDGE)
    page = ctx.new_page(); errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(URL); page.wait_for_timeout(500)
    seen = page.evaluate("""() => { window.__states = []; const f = document.getElementById('voice-face');
        new MutationObserver(() => { const s = f.dataset.state; if (window.__states.at(-1) !== s) window.__states.push(s); })
          .observe(f, {attributes: true, attributeFilter: ['data-state']}); }""")
    page.eval_on_selector('#mic-btn', 'e => e.click()'); page.wait_for_timeout(250)
    page.screenshot(path=f'{shots}/03-listening.png')
    page.wait_for_timeout(1600)
    states = page.evaluate('window.__states'); mid = page.evaluate('window.__midListen'); log = page.evaluate('window.__bridgeLog')
    rec('state_sequence_ready_listening_processing_speaking_success',
        states[:5] == ['ready', 'listening', 'processing', 'speaking', 'success'], states)
    rec('partial_transcript_displayed_live', mid and mid['transcript'] == 'hello', mid)
    rec('mouth_moves_with_mic_level', mid and float(mid['mouth'] or 0) > 0.05, mid)
    rec('speaking_state_during_tts', page.evaluate('window.__speakingState') == 'speaking', page.evaluate('window.__speakingState'))
    rec('tts_not_started_while_listening', log.index('speak:' + log[-1][6:]) > log.index('listen') if any(x.startswith('speak') for x in log) else False, log)
    rec('command_submitted_from_transcript', page.input_value('#aiPrompt') == 'hello')
    page.wait_for_timeout(1800)
    rec('returns_to_idle', page.eval_on_selector('#voice-face', 'e => e.hidden'))
    rec('no_errors_bridge_path', not errors, errors[:3])

    # Hidden page pauses animation loop
    page.eval_on_selector('#mic-btn', 'e => e.click()'); page.wait_for_timeout(200)
    paused = page.evaluate("""async () => {
        let frames = 0; const orig = window.requestAnimationFrame;
        Object.defineProperty(document, 'visibilityState', {value: 'hidden', configurable: true});
        Object.defineProperty(document, 'hidden', {value: true, configurable: true});
        document.dispatchEvent(new Event('visibilitychange'));
        window.requestAnimationFrame = fn => { frames++; return orig(fn); };
        await new Promise(r => setTimeout(r, 200));
        window.requestAnimationFrame = orig;
        delete document.visibilityState; delete document.hidden; document.dispatchEvent(new Event('visibilitychange'));
        return frames; }""")
    rec('animation_paused_when_hidden', paused == 0, {'frames_while_hidden': paused})
    page.wait_for_timeout(2500)
    ctx.close(); b.close()
srv.shutdown()
print(json.dumps(results, indent=1))
print('PASSED', sum(r['pass'] for r in results.values()), 'of', len(results))
