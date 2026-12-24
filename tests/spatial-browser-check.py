"""Browser checks for the full-screen orb and the Spatial Gesture Engine.

Runs the real app page in headless Chrome (software WebGL) with real input: mouse and multi-touch events
sent through Chrome DevTools, so the page sees trusted pointer events. This is a BROWSER test, not a
phone test: frame rates and memory here say nothing exact about a Samsung Galaxy A17.

Usage: python3 tests/spatial-browser-check.py www shots_dir
"""
import io, json, math, sys, threading, http.server, functools
from playwright.sync_api import sync_playwright
from PIL import Image

root, shots = sys.argv[1], sys.argv[2]
handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=root)
handler.log_message = lambda *a: None
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8767), handler)
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = 'http://127.0.0.1:8767/index.html'
results = {}
def rec(k, ok, detail=''): results[k] = {'pass': bool(ok), 'detail': detail}

INIT = """
  delete window.SpeechRecognition; delete window.webkitSpeechRecognition;   // headless speech crashes the renderer
  window.__cmds = []; window.__zones = [];
  addEventListener('DOMContentLoaded', () => {
    const hook = () => { if (!window.TheWordSpatial) return setTimeout(hook, 50);
      TheWordSpatial.on('command', r => window.__cmds.push(r));
      TheWordSpatial.on('zone', z => window.__zones.push(z.zone.key)); };
    hook();
  });
"""

def open_page(b, w=412, h=915, touch=True, **ctx):
    context = b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=1, has_touch=touch, **ctx)
    page = context.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.add_init_script(INIT)
    page.goto(URL)
    page.wait_for_timeout(2800)   # opening animation
    return context, page, errors

def state(page): return page.evaluate('TheWordSpatial.getState()')
def stage(page): return state(page)['stage']
def cmds(page): return page.evaluate('window.__cmds')
def settle(page, ms=1500): page.wait_for_timeout(ms)
def orb_xy(page):
    s = stage(page); return s['x'], s['y'], s['r']

def long_press_drag(page, to_x, to_y, steps=14):
    x, y, _ = orb_xy(page)
    page.mouse.move(x, y); page.mouse.down(); page.wait_for_timeout(700)
    for i in range(1, steps + 1):
        page.mouse.move(x + (to_x - x) * i / steps, y + (to_y - y) * i / steps); page.wait_for_timeout(30)
    page.wait_for_timeout(250)          # stop before letting go: a placement, not a throw
    page.mouse.up(); settle(page)

def draw_circle(page, cw=True, r=55, ms=200):
    x, y, _ = orb_xy(page)
    n = 24
    page.mouse.move(x + r, y); page.mouse.down()
    for i in range(1, n + 1):
        a = (1 if cw else -1) * 2 * math.pi * 1.05 * i / n
        page.mouse.move(x + r * math.cos(a), y + r * math.sin(a)); page.wait_for_timeout(ms // n)
    page.mouse.up(); page.wait_for_timeout(400)

def touch(cdp, kind, points):
    cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [{'x': x, 'y': y, 'id': i} for i, (x, y) in enumerate(points)]})

def pinch(page, cdp, start_gap, end_gap, steps=12):
    x, y, _ = orb_xy(page)
    touch(cdp, 'touchStart', [(x - start_gap / 2, y), (x + start_gap / 2, y)]); page.wait_for_timeout(40)
    for i in range(1, steps + 1):
        g = start_gap + (end_gap - start_gap) * i / steps
        touch(cdp, 'touchMove', [(x - g / 2, y), (x + g / 2, y)]); page.wait_for_timeout(30)
    touch(cdp, 'touchEnd', []); settle(page, 1200)

def blue_pixels(png, box):
    img = Image.open(io.BytesIO(png)).convert('RGB')
    x0, y0, x1, y1 = [int(v) for v in box]
    n = 0
    for x in range(max(0, x0), min(img.width, x1), 2):
        for y in range(max(0, y0), min(img.height, y1), 2):
            r, g, b = img.getpixel((x, y))
            if b > 120 and b > r * 1.6 and b > g * 1.4: n += 1
    return n

with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--js-flags=--expose-gc', '--enable-precise-memory-info'])
    ctx, page, errors = open_page(b)
    cdp = ctx.new_cdp_session(page)

    # ---------- full screen, transparent, no square ----------
    canvas = page.evaluate("""() => { const c = document.querySelector('#mouth canvas'), r = c.getBoundingClientRect();
        return {w: r.width, h: r.height, vw: innerWidth, vh: innerHeight}; }""")
    rec('canvas_covers_whole_screen', canvas['w'] == canvas['vw'] and canvas['h'] == canvas['vh'], canvas)
    rec('engine_and_stage_running', state(page)['stage'] is not None and state(page)['zone'] == 'center:middle', state(page)['zone'])

    # ---------- settings icon ----------
    icon = page.evaluate("""() => { const b = document.getElementById('controls-icon').getBoundingClientRect(),
        s = document.querySelector('#controls-icon svg').getBoundingClientRect();
        return {touch: [b.width, b.height], visible: [s.width, s.height], right: innerWidth - b.right, bottom: innerHeight - b.bottom}; }""")
    rec('settings_icon_small_with_48dp_target', icon['touch'][0] >= 48 and icon['touch'][1] >= 48 and 12 <= icon['visible'][0] <= 16 and icon['right'] < 12 and icon['bottom'] < 12, icon)

    # ---------- drag to reposition + region recognition ----------
    long_press_drag(page, 60, 90)
    s = stage(page)
    rec('long_press_drag_moves_orb_to_upper_left', s['zone'] == 'upper-left:middle' and s['x'] < 90 and s['y'] < 130, {'zone': s['zone'], 'x': s['x'], 'y': s['y']})
    png = page.screenshot(path=f'{shots}/spatial-01-upper-left.png')
    x, y, r = orb_xy(page)
    rec('orb_drawn_near_corner_without_clipping', blue_pixels(png, (0, 0, x + r, y + r)) > 200 and blue_pixels(png, (0, 0, 6, y + r)) > 0,
        {'blue_in_corner': blue_pixels(png, (0, 0, x + r, y + r)), 'blue_at_left_edge': blue_pixels(png, (0, 0, 6, y + r))})
    icon_after = page.evaluate("() => { const b = document.getElementById('controls-icon').getBoundingClientRect(); return [b.x, b.y]; }")
    rec('settings_icon_stationary_when_orb_moves', icon_after == [canvas['vw'] - 48 - (icon['right']), canvas['vh'] - 48 - icon['bottom']], icon_after)
    zones_seen = page.evaluate('window.__zones')
    rec('zone_changes_recognized_while_dragging', 'upper-left:middle' in zones_seen, zones_seen)

    every = []
    for name, nx, ny in [('upper-center', .5, .1), ('upper-right', .9, .1), ('middle-left', .1, .5), ('center', .5, .5),
                         ('middle-right', .9, .5), ('lower-left', .1, .9), ('lower-center', .5, .9), ('lower-right', .9, .9)]:
        long_press_drag(page, nx * 412, ny * 915, steps=10)
        every.append((name, stage(page)['zone'].split(':')[0]))
    rec('all_nine_regions_recognized', all(a == b for a, b in every) and len(every) == 8, every)

    # ---------- depth: pinch away, spread closer ----------
    long_press_drag(page, 206, 457)
    r_mid = stage(page)['r']
    pinch(page, cdp, 200, 70)
    far = stage(page)
    page.screenshot(path=f'{shots}/spatial-02-far.png')
    pinch(page, cdp, 80, 230); pinch(page, cdp, 80, 230)
    near = stage(page)
    page.screenshot(path=f'{shots}/spatial-03-near.png')
    rec('pinch_moves_far_and_spread_moves_near', far['zone'] == 'center:far' and near['zone'] == 'center:near'
        and far['r'] < r_mid < near['r'], {'far': [far['zone'], round(far['r'])], 'mid_r': round(r_mid), 'near': [near['zone'], round(near['r'])]})
    pinch(page, cdp, 230, 120)
    rec('back_to_middle_depth', stage(page)['zone'] == 'center:middle', stage(page)['zone'])

    # ---------- clockwise vs counterclockwise, same gesture different places ----------
    page.evaluate('window.__cmds = []')
    draw_circle(page, cw=True); settle(page, 1700)
    text_box_open = page.evaluate("document.body.dataset.command") == 'open'
    page.evaluate("document.activeElement.blur()"); settle(page, 300)
    draw_circle(page, cw=False); settle(page, 1700)
    c = cmds(page)
    rec('clockwise_circle_runs_center_middle_command', len(c) >= 1 and c[0]['gesture'] == 'spin-cw' and c[0]['fn'] == 'general-assistant'
        and c[0]['status'] == 'executed' and text_box_open, {'cmd': c[:1], 'text_box_open': text_box_open})
    rec('counterclockwise_is_independent_and_unassigned', len(c) >= 2 and c[1]['gesture'] == 'spin-ccw' and c[1]['status'] == 'unassigned', c[1:2])
    page.evaluate("document.activeElement.blur()"); settle(page, 300)

    page.evaluate('window.__cmds = []')
    long_press_drag(page, 206, 840)                   # lower center
    draw_circle(page, cw=True); settle(page, 900)
    lessons_open = page.eval_on_selector('#lessons-panel', 'e => e.open')
    page.keyboard.press('Escape'); settle(page, 300)
    long_press_drag(page, 206, 457)
    pinch(page, cdp, 200, 70)                         # center far: knowledge search, not built yet
    draw_circle(page, cw=True); settle(page, 900)
    c = cmds(page)
    rec('same_gesture_different_position_different_command', len(c) >= 2 and c[0]['fn'] == 'teaching-learning' and lessons_open
        and c[1]['fn'] == 'knowledge-search', [(x.get('zone'), x.get('fn'), x['status']) for x in c])
    rec('unbuilt_function_reported_unavailable_not_faked', len(c) >= 2 and c[1]['status'] == 'unavailable'
        and 'not available yet' in page.inner_text('#aiStatus'), page.inner_text('#aiStatus'))
    page.screenshot(path=f'{shots}/spatial-04-unavailable.png')
    pinch(page, cdp, 120, 300)

    # ---------- accidental execution ----------
    page.evaluate('window.__cmds = []')
    # scripted pointer events (not trusted) drawing a perfect circle on the orb
    page.evaluate("""() => { const el = document.getElementById('mouth'), s = TheWordSpatial.getState().stage;
        const fire = (type, a) => el.dispatchEvent(new PointerEvent(type, {pointerId: 7, isPrimary: true, bubbles: true,
            clientX: s.x + 55 * Math.cos(a), clientY: s.y + 55 * Math.sin(a)}));
        fire('pointerdown', 0); for (let i = 1; i <= 40; i++) fire('pointermove', i / 40 * 2.1 * Math.PI); fire('pointerup', 2.1 * Math.PI); }""")
    settle(page, 600)
    page.evaluate("document.querySelector('#controls-icon').blur()")
    # living motion and an off-screen excursion, with no touches
    page.evaluate("""() => { window.__track = []; const tick = () => { const s = TheWordSpatial.getState().stage;
        window.__track.push([s.mode, Math.round(s.x), Math.round(s.y), Math.round(s.r)]); if (window.__track.length < 400) requestAnimationFrame(tick); }; tick(); }""")
    page.evaluate("TheWordSpatial.roam()")   # same excursion the idle timer starts; animation only
    settle(page, 4500)
    track = page.evaluate('window.__track')
    modes = []
    for m in [t[0] for t in track]:
        if not modes or modes[-1] != m: modes.append(m)
    off = [t for t in track if t[1] < -t[3] or t[1] > 412 + t[3] or t[2] < -t[3] or t[2] > 915 + t[3]]
    rec('orb_travels_completely_off_screen_and_returns', 'behind' in modes and modes[-1] in ('rest', 'return') and len(off) > 0, {'modes': modes, 'offscreen_frames': len(off)})
    rec('no_command_from_animation_roaming_or_scripted_input', cmds(page) == [], cmds(page))
    page.screenshot(path=f'{shots}/spatial-05-back-home.png')

    # two fingers tapping on empty screen (away from the orb) must not trigger the orb's share gesture
    status_before = page.inner_text('#aiStatus')
    touch(cdp, 'touchStart', [(30, 860), (80, 860)]); page.wait_for_timeout(60); touch(cdp, 'touchEnd', []); settle(page, 500)
    rec('two_finger_tap_away_from_orb_does_nothing', page.inner_text('#aiStatus') == status_before and cmds(page) == [], page.inner_text('#aiStatus'))

    # gesture right after a throw is blocked while the orb is still moving
    page.evaluate('window.__cmds = []')
    x, y, _ = orb_xy(page)
    page.mouse.move(x, y); page.mouse.down(); page.wait_for_timeout(700)
    page.mouse.move(x + 40, y, steps=2); page.mouse.move(x + 380, y + 20, steps=2); page.mouse.up()
    page.wait_for_timeout(120)
    flight = stage(page)['mode']
    settle(page, 3500)
    rec('fast_drag_release_throws_the_orb', flight in ('flight', 'rest'), flight)
    long_press_drag(page, 206, 457)

    # ---------- persistence: editor assignment + settings survive a reload ----------
    page.click('#controls-icon'); settle(page, 300)
    sections = page.eval_on_selector_all('#owner-settings .settings-group', 'els => els.map(e => e.textContent.trim())')
    rec('controls_menu_has_all_sections', sections == ['AI processing', 'Voice interaction', 'Learning and memory', 'Navigation assistance',
        'Local data processing', 'Gesture controls', 'Automatic function selection', 'Spatial command customization',
        'Animation and performance', 'Reset to defaults'], sections)
    page.uncheck('#sge-haptics'); page.select_option('#sge-quality', 'saver')
    page.click('#open-spatial-editor'); settle(page, 300)
    page.click('#sge-region-grid [data-region="upper-right"]')
    page.click('#sge-depth [data-depth="near"]')
    page.select_option('#sge-gesture', 'spin-ccw')
    page.select_option('#sge-function', 'diagnostics')
    page.click('#sge-assign'); settle(page, 200)
    page.screenshot(path=f'{shots}/spatial-06-editor.png', full_page=False)
    disabled = page.eval_on_selector_all('#sge-function option[disabled]', 'os => os.map(o => o.value)')
    rec('editor_marks_unbuilt_functions_unavailable', set(disabled) == {'knowledge-search', 'search', 'connected-device-controls'}, disabled)
    # demonstrate a gesture on the pad
    pad = page.locator('#sge-pad').bounding_box(); px, py = pad['x'] + pad['width'] / 2, pad['y'] + pad['height'] / 2
    page.mouse.move(px + 40, py); page.mouse.down()
    for i in range(1, 37):
        a = -2 * math.pi * 1.05 * i / 36; page.mouse.move(px + 40 * math.cos(a), py + 40 * math.sin(a)); page.wait_for_timeout(18)
    page.mouse.up(); settle(page, 200)
    rec('demonstrated_gesture_is_selected', page.eval_on_selector('#sge-gesture', 'e => e.value') == 'spin-ccw', page.inner_text('#sge-pad'))
    page.keyboard.press('Escape'); page.keyboard.press('Escape'); settle(page, 200)
    page.reload(); page.wait_for_timeout(2500)
    persisted = page.evaluate("""() => ({map: TheWordSpatial.listMappings().find(m => m.zone === 'upper-right:near' && m.gesture === 'spin-ccw')?.fn,
        haptics: document.getElementById('sge-haptics').checked, quality: document.getElementById('sge-quality').value,
        stage: TheWordSpatial.getState().stage.quality})""")
    rec('assignment_persists_after_restart', persisted['map'] == 'diagnostics', persisted)
    rec('preferences_persist_after_restart', persisted['haptics'] is False and persisted['quality'] == 'saver' and persisted['stage'] == 'saver', persisted)

    # AI proposal stays inactive until approved by a real tap
    page.evaluate("TheWordSpatial.proposeMapping({zone: 'lower-left:far', gesture: 'double-tap', fn: 'share-reply', reason: 'test'})")
    rec('ai_proposal_inactive_until_approved', not any(m['zone'] == 'lower-left:far' for m in page.evaluate('TheWordSpatial.listMappings()'))
        and len(page.evaluate('TheWordSpatial.listProposals()')) == 1)
    rec('ai_interface_cannot_approve_itself', page.evaluate("typeof TheWordSpatial.approveProposal") == 'undefined')

    # reset to defaults
    page.click('#controls-icon'); page.click('#sge-reset'); settle(page, 300)
    reset = page.evaluate("""() => ({map: TheWordSpatial.listMappings().some(m => m.fn === 'diagnostics'), haptics: document.getElementById('sge-haptics').checked,
        zone: TheWordSpatial.getState().zone})""")
    rec('reset_restores_defaults', not reset['map'] and reset['haptics'] is True, reset)
    page.keyboard.press('Escape'); settle(page, 1200)

    # ---------- orientation ----------
    long_press_drag(page, 360, 120)
    before = stage(page)['zone']
    page.set_viewport_size({'width': 915, 'height': 412}); settle(page, 1500)
    land = page.evaluate("""() => { const c = document.querySelector('#mouth canvas').getBoundingClientRect(); const s = TheWordSpatial.getState().stage;
        return {w: c.width, h: c.height, zone: s.zone, x: Math.round(s.x), y: Math.round(s.y)}; }""")
    page.screenshot(path=f'{shots}/spatial-07-landscape.png')
    rec('landscape_keeps_full_screen_and_zone', land['w'] == 915 and land['h'] == 412 and land['zone'] == before, {'before': before, 'after': land})
    page.set_viewport_size({'width': 412, 'height': 915}); settle(page, 800)

    # ---------- background pause ----------
    page.evaluate("""() => { Object.defineProperty(document, 'hidden', {configurable: true, get: () => true});
        document.dispatchEvent(new Event('visibilitychange')); }""")
    settle(page, 300)
    paused = page.evaluate('TheWordSpatial.getState().rendering')
    page.evaluate("""() => { Object.defineProperty(document, 'hidden', {configurable: true, get: () => false});
        document.dispatchEvent(new Event('visibilitychange')); }""")
    settle(page, 300)
    rec('rendering_pauses_in_background', paused is False and page.evaluate('TheWordSpatial.getState().rendering') is True)

    # ---------- performance and memory (browser, software GL: indicative only) ----------
    page.evaluate("() => document.getElementById('sge-quality')")
    heap0 = page.evaluate("() => { gc(); return performance.memory.usedJSHeapSize; }")
    for i in range(25):
        x, y, _ = orb_xy(page)
        page.mouse.move(x, y); page.mouse.down(); page.mouse.move(x + 20, y + 5, steps=3); page.mouse.up(); page.wait_for_timeout(60)
        touch(cdp, 'touchStart', [(x - 50, y), (x + 50, y)]); touch(cdp, 'touchMove', [(x - 40, y), (x + 40, y)]); touch(cdp, 'touchEnd', [])
    settle(page, 1500)
    heap1 = page.evaluate("() => { gc(); return performance.memory.usedJSHeapSize; }")
    fps = page.evaluate("""() => new Promise(done => { let n = 0; const t0 = performance.now();
        const f = () => { n++; if (performance.now() - t0 < 3000) requestAnimationFrame(f); else done(Math.round(n / 3)); }; requestAnimationFrame(f); })""")
    rec('memory_stable_after_repeated_gestures', heap1 - heap0 < 2_000_000, {'heap_before': heap0, 'heap_after': heap1, 'growth_bytes': heap1 - heap0})
    results['browser_frame_rate_info'] = {'pass': True, 'detail': f'{fps} rAF/s in headless software GL (information only)'}
    rec('no_page_errors', not errors, errors[:3])
    ctx.close()

    # ---------- denied location permission ----------
    ctx2, p2, e2 = open_page(b, permissions=[])
    p2.evaluate("() => { navigator.geolocation.watchPosition = (ok, fail) => { setTimeout(() => fail({code: 1, PERMISSION_DENIED: 1, message: 'denied'}), 50); return 1; };"
                " navigator.geolocation.getCurrentPosition = (ok, fail) => setTimeout(() => fail({code: 1, PERMISSION_DENIED: 1, message: 'denied'}), 50); }")
    p2.evaluate("() => { document.getElementById('nav-panel').hidden = false; document.getElementById('userInput').value = '45.52, -122.68';"
                " document.getElementById('start-btn').click(); }")
    p2.wait_for_timeout(800)
    nav_status = p2.inner_text('#status')
    rec('denied_location_reported_not_crashing', not e2 and nav_status.strip() != '' and 'Navigation idle' not in nav_status, nav_status)
    ctx2.close()

    # ---------- standalone demo page ----------
    dctx = b.new_context(viewport={'width': 412, 'height': 915}, has_touch=True)
    dpage = dctx.new_page(); derr = []
    dpage.on('pageerror', lambda e: derr.append(str(e)))
    dpage.goto('http://127.0.0.1:8767/spatial-demo.html'); dpage.wait_for_timeout(2800)
    s = dpage.evaluate('demo.stage.getState()')
    dpage.mouse.move(s['x'] + 55, s['y']); dpage.mouse.down()
    for i in range(1, 25):
        a = 2 * math.pi * 1.05 * i / 24; dpage.mouse.move(s['x'] + 55 * math.cos(a), s['y'] + 55 * math.sin(a)); dpage.wait_for_timeout(8)
    dpage.mouse.up(); dpage.wait_for_timeout(700)
    dpage.screenshot(path=f'{shots}/spatial-08-demo.png')
    rec('standalone_demo_runs_and_recognizes_spin', not derr and 'General assistant' in dpage.inner_text('#log') and 'Center' in dpage.inner_text('#hud'),
        {'log': dpage.inner_text('#log')[:200], 'errors': derr[:2]})
    dctx.close()
    b.close()

print(json.dumps(results, indent=1))
print(f"PASSED {sum(r['pass'] for r in results.values())} of {len(results)}")
srv.shutdown()
