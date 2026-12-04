"""Owner verification for orb version B (spatial orb with energy) (headless Chrome, software WebGL, real app page).

Covers the owner's acceptance list:
  1. every corner and edge is reachable at every depth level
  2. zooming in does not clip the orb to an inner square
  3. identical spins at different positions run different assigned functions
  4. autonomous movement never runs a command
  5. both the original (classic) and evolved appearances are preserved
  6. the energy effects' rendering cost (relative, software renderer)
  7. ordinary preferences default on; sensitive/Android permissions keep their authorization controls
BROWSER test only. Physical-device items are in docs/spatial-gesture-engine.md (manual checklist).

Usage: node scripts/prepare-web.cjs && python3 tests/spatial-owner-verification.py www [shots-dir]
"""
import json, math, sys, threading, http.server, functools, os
from playwright.sync_api import sync_playwright

root = sys.argv[1] if len(sys.argv) > 1 else 'www'
shots = sys.argv[2] if len(sys.argv) > 2 else None
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=root))
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{srv.server_address[1]}/index.html'
W, H = 412, 892
results = {}
def rec(k, ok, detail=''):
    results[k] = {'pass': bool(ok), 'detail': detail}
    print(('ok   ' if ok else 'FAIL ') + k, flush=True)

with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
    ctx = b.new_context(viewport={'width': W, 'height': H}, device_scale_factor=1, reduced_motion='reduce', has_touch=True)
    # Orb version B is chosen in Permissions & controls; tests pick it the same way (saved setting).
    ctx.add_init_script("try { localStorage.setItem('theword.orbVersion.v1', 'b'); } catch (e) {}")
    page = ctx.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.add_init_script("delete window.SpeechRecognition; delete window.webkitSpeechRecognition;")
    page.goto(URL); page.wait_for_timeout(3500)
    cdp = ctx.new_cdp_session(page)

    def orb():
        return page.evaluate("""() => { const r = document.getElementById('orb-hit').getBoundingClientRect();
            const p = window.WordSpatialAPI.position(); const d = r.width, rad = d / 2.3;
            return {x: r.left + d / 2, y: r.top + d / 2, d, r: rad, region: p.region, depth: p.depth}; }""")
    def drag(to, steps=30):
        o = orb()
        if math.hypot(to[0] - o['x'], to[1] - o['y']) < 4: return   # already there (a still press would be a hold)
        # Grab the orb a little toward the screen center, as a person would: in a corner its center can sit
        # under the stationary controls icon, which stays on top (and opens Permissions & controls).
        gx, gy = o['x'] + (W / 2 - o['x']) * 0.4 * o['r'] / max(1, math.hypot(W / 2 - o['x'], H / 2 - o['y'])), \
                 o['y'] + (H / 2 - o['y']) * 0.4 * o['r'] / max(1, math.hypot(W / 2 - o['x'], H / 2 - o['y']))
        page.mouse.move(gx, gy); page.mouse.down(); page.wait_for_timeout(300)   # rest: pick it up
        for i in range(1, steps + 1):
            page.mouse.move(gx + (to[0] - o['x']) * i / steps, gy + (to[1] - o['y']) * i / steps); page.wait_for_timeout(16)
        page.wait_for_timeout(120); page.mouse.up(); page.wait_for_timeout(700)
    def pinch(a, z):
        o = orb(); pts = lambda d: [{'x': o['x'] - d, 'y': o['y'], 'id': 1}, {'x': o['x'] + d, 'y': o['y'], 'id': 2}]
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': pts(a)})
        for i in range(1, 16):
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': pts(a + (z - a) * i / 15)}); page.wait_for_timeout(16)
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []}); page.wait_for_timeout(1300)
    def to_depth(level):
        drag((W / 2, H / 2))
        for _ in range(4):
            cur = orb()['depth']
            if cur == level: return True
            order = ['far', 'middle', 'near']
            pinch(20, 90) if order.index(level) > order.index(cur) else pinch(90, 15)
        return orb()['depth'] == level
    def spin(direction=1):
        o = orb(); r = o['r'] * 0.66; st = -math.pi / 2
        page.mouse.move(o['x'] + r * math.cos(st), o['y'] + r * math.sin(st)); page.mouse.down()
        for i in range(1, 49):
            a = st + direction * 2 * math.pi * 1.05 * i / 48
            page.mouse.move(o['x'] + r * math.cos(a), o['y'] + r * math.sin(a)); page.wait_for_timeout(14)
        page.mouse.up(); page.wait_for_timeout(600)
    chip = lambda: page.evaluate("() => document.getElementById('spatial-chip').textContent")

    # ---------------------------------------------------------------- 1. corners and edges at every depth
    targets = {
        'upper-left': (0, 0, 'LT'), 'upper-center': (W / 2, 0, 'T'), 'upper-right': (W, 0, 'RT'),
        'middle-left': (0, H / 2, 'L'), 'middle-right': (W, H / 2, 'R'),
        'lower-left': (0, H, 'LB'), 'lower-center': (W / 2, H, 'B'), 'lower-right': (W, H, 'RB')
    }
    reach = {}
    for level in ('near', 'middle', 'far'):
        ok_level = to_depth(level)
        for name, (x, y, edges) in targets.items():
            drag((x, y)); o = orb()
            crosses = all({'L': o['x'] - o['r'] < 0, 'R': o['x'] + o['r'] > W, 'T': o['y'] - o['r'] < 0, 'B': o['y'] + o['r'] > H}[e] for e in edges)
            reach[f'{level}/{name}'] = {'ok': ok_level and o['region'] == name and o['depth'] == level and crosses,
                                        'at': [round(o['x']), round(o['y'])], 'r': round(o['r']), 'region': o['region'], 'depth': o['depth']}
        if shots: page.screenshot(path=f'{shots}/v1-{level}-lower-right.png')
        print('   ', level, 'reached' if ok_level else 'NOT reached', flush=True)
    bad = {k: v for k, v in reach.items() if not v['ok']}
    rec('1. all 4 corners and 4 edges reached at near, middle and far (orb crosses the display edge each time)', not bad, bad or f'{len(reach)} placements ok')

    # ---------------------------------------------------------------- 2. no internal clipping when zoomed in
    to_depth('near'); page.wait_for_timeout(500)
    unit = page.evaluate("() => document.getElementById('orb-home').getBoundingClientRect().width")
    png = page.screenshot(path=f'{shots}/v2-near.png' if shots else None)
    from PIL import Image; import io
    img = Image.open(io.BytesIO(png)).convert('RGB'); px = img.load()
    xs, ys = [], []
    for yy in range(0, H, 2):
        for xx in range(0, W, 2):
            r_, g_, b_ = px[xx, yy]
            if b_ > 110 and b_ > r_ + 40 and b_ > g_ + 25: xs.append(xx); ys.append(yy)
    o = orb()
    bbox = [min(xs), min(ys), max(xs), max(ys)] if xs else None
    bw, bh = (bbox[2] - bbox[0], bbox[3] - bbox[1]) if bbox else (0, 0)
    rec('2. zoomed in (near): the orb with horns is taller than the old square container and its width matches the full sphere',
        bbox and bh > unit and abs(bw - 2 * o['r']) < 0.12 * 2 * o['r'],
        {'old_square_px': round(unit), 'orb_bbox_w_h': [bw, bh], 'expected_sphere_w': round(2 * o['r'])})

    # ---------------------------------------------------------------- 3. same spin, different positions, different functions
    page.evaluate("() => { delete document.body.dataset.command; }")
    runs = {}
    def at(level, point, label, check):
        to_depth(level); drag(point); page.wait_for_timeout(1700)   # wait out the command cooldown
        spin(+1); page.wait_for_timeout(500)
        runs[label] = {'chip': chip(), 'effect': page.evaluate(check)}
        page.wait_for_timeout(2000)   # Navigation turns the orb into Earth; let that finish before going back
        page.keyboard.press('Escape'); page.wait_for_timeout(300)
        page.evaluate("() => { delete document.body.dataset.command; document.activeElement?.blur?.(); if (history.state && history.state.theWordEarth) history.back(); }")
        page.wait_for_timeout(1800)
    at('middle', (W / 2, H / 2), 'center/middle → General assistant', "() => document.body.dataset.command === 'open'")
    # (Knowledge and memory search is "not available yet" in the shared function list, so test another assigned function.)
    at('far', (40, H / 2), 'middle-left/far → Experience recall', "() => /Experience recall/.test(document.getElementById('spatial-chip').textContent)")
    at('middle', (W / 2, 120), 'upper-center/middle → Navigation and Earth view', "() => !document.getElementById('nav-panel').hidden")
    at('middle', (W / 2, H - 120), 'lower-center/middle → Teaching and learning', "() => document.getElementById('lessons-panel').open === true || /Teaching/.test(document.getElementById('spatial-chip').textContent)")
    distinct = len({v['chip'] for v in runs.values()}) == len(runs)
    rec('3. one clockwise spin at four positions ran four different assigned functions', distinct and all(v['effect'] for v in runs.values()), runs)

    # ---------------------------------------------------------------- 4. autonomous movement never runs a command
    page.evaluate("""() => { window.__cmds = 0; window.WordSpatialAPI.onCommand(() => window.__cmds++);
        window.__state = () => [document.body.dataset.command || '', !document.getElementById('nav-panel').hidden, !!document.querySelector('dialog[open]')]; }""")
    before = page.evaluate("() => window.__state()")
    page.evaluate("() => document.getElementById('spatial-show-moves').click()")
    page.wait_for_timeout(19000)
    after = page.evaluate("() => window.__state()"); cmds = page.evaluate("() => window.__cmds")
    rec('4. all seven movement routines ran with zero commands', cmds == 0 and before == after, {'commands': cmds, 'before': before, 'after': after})

    # ---------------------------------------------------------------- 5 & 6. both looks preserved; energy-effect cost
    to_depth('middle'); drag((W / 2, H / 2))
    def look(evolved):
        page.evaluate(f"""() => {{ const b = document.getElementById('spatial-evolved'); if (b.checked !== {str(evolved).lower()}) b.click(); }}""")
        page.wait_for_timeout(800)
        fps = page.evaluate("""() => new Promise(res => { let n = 0; const t0 = performance.now();
            const f = () => { n++; if (performance.now() - t0 < 4000) requestAnimationFrame(f); else res(n / ((performance.now() - t0) / 1000)); };
            requestAnimationFrame(f); })""")
        white, blue = 0, 0
        for _ in range(6):   # the arcs flicker: keep the brightest of several frames
            shot = page.screenshot(clip={'x': W / 2 - 130, 'y': H / 2 - 150, 'width': 260, 'height': 280})
            im = Image.open(io.BytesIO(shot)).convert('RGB'); q = im.load()
            white = max(white, sum(1 for yy in range(im.height) for xx in range(im.width) if q[xx, yy][1] > 150 and q[xx, yy][2] > 200))
            cols = [xx for xx in range(im.width) if any(q[xx, yy][2] > 110 and q[xx, yy][2] > q[xx, yy][0] + 40 for yy in range(0, im.height, 2))]
            blue = max(blue, (max(cols) - min(cols)) if cols else 0)   # outline width of the orb, px
            page.wait_for_timeout(150)
        if shots: im.save(f'{shots}/v5-{"evolved" if evolved else "classic"}.png')
        return {'fps': round(fps, 1), 'bright_energy_px': white, 'orb_width_px': blue}
    classic = look(False); evolved = look(True)
    rec('5. both appearances preserved: same orb size; only the evolved look has the energy in the mouth',
        abs(classic['orb_width_px'] - evolved['orb_width_px']) <= 4 and evolved['bright_energy_px'] > classic['bright_energy_px'] + 50,
        {'classic': classic, 'evolved': evolved})
    ratio = evolved['fps'] / max(0.1, classic['fps'])
    rec('6. energy effects cost at most 25% frame rate vs classic (software renderer, worst case)', ratio >= 0.75,
        {'classic_fps': classic['fps'], 'evolved_fps': evolved['fps'], 'ratio': round(ratio, 2)})

    # ---------------------------------------------------------------- 7. defaults vs authorization
    page.click('#controls-icon'); page.wait_for_timeout(300)
    d = page.evaluate("""() => {
        const v = id => document.getElementById(id).checked;
        return {spatial_on: ['gestures', 'autoSelect', 'fullscreen', 'lively', 'evolved', 'haptics'].every(k => v('spatial-' + k)),
                battery_saver_off: !v('spatial-lowPower'),
                ai_download_consent_off: !v('ownerEnable'), wake_on_launch_off: !v('wake-on-launch'),
                python_download_off: !v('reasoning-download'), read_aloud_on: v('speech-enable')}; }""")
    page.keyboard.press('Escape'); page.wait_for_timeout(300)
    page.evaluate("() => { const k = 'theword.spatial.authorized.v1'; localStorage.removeItem(k); }")
    asked = []
    page.on('dialog', lambda dlg: (asked.append(dlg.message), dlg.dismiss()))
    page.click('#controls-icon'); page.wait_for_timeout(300)
    page.evaluate("() => document.getElementById('spatial-controls').open = true")
    page.click('#spatial-customize'); page.wait_for_timeout(300)
    page.click('#orbb-editor [data-region="upper-left"]'); page.select_option('#spatial-depth', 'near')
    page.select_option('#spatial-function', 'connected-devices'); page.click('#spatial-assign'); page.wait_for_timeout(300)
    refused = page.evaluate("() => !window.WordSpatialAPI.mappings().some(m => m.key === 'upper-left/near/spin-cw' && m.functionId === 'connected-devices')")
    rec('7. ordinary preferences on by default; consent-type and sensitive items stay off until authorized',
        all(d.values()) and asked and refused, {'defaults': d, 'sensitive_prompt': asked[:1], 'assignment_refused_without_consent': refused})
    page.click('#orbb-editor form button'); page.wait_for_timeout(200)

    rec('no page errors', not [e for e in errors if 'vibrate' not in e], errors[:5])
    b.close()

srv.shutdown()
print(json.dumps(results, indent=1, default=str))
failed = [k for k, v in results.items() if not v['pass']]
print(f'{len(results) - len(failed)}/{len(results)} owner verification checks passed' + (': FAILED ' + ', '.join(failed) if failed else ''))
sys.exit(1 if failed else 0)
