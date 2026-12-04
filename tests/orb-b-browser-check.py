"""Browser test for orb version B (spatial orb with energy) (headless Chrome, software WebGL).

Runs the real app page (www/ after `node scripts/prepare-web.cjs`) with a mouse standing in for a finger.
This is a BROWSER test: it proves the page wiring, rendering without clipping, gestures and persistence.
It is not a substitute for the physical-device checklist in docs/spatial-gesture-engine.md.

Usage: python3 tests/spatial-browser-check.py www [shots-dir]
"""
import json, math, sys, threading, http.server, functools, os
from playwright.sync_api import sync_playwright

root = sys.argv[1] if len(sys.argv) > 1 else 'www'
shots = sys.argv[2] if len(sys.argv) > 2 else None
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
handler = functools.partial(Quiet, directory=root)
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler)
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{srv.server_address[1]}/index.html'
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
results = {}
def rec(k, ok, detail=''):
    results[k] = {'pass': bool(ok), 'detail': detail}

def orb(page):
    return page.evaluate("""() => { const r = document.getElementById('orb-hit').getBoundingClientRect();
        const p = window.WordSpatialAPI.position();
        return {x: r.left + r.width / 2, y: r.top + r.height / 2, d: r.width, region: p.region, depth: p.depth}; }""")

def drag(page, to, steps=40):
    o = orb(page)
    page.mouse.move(o['x'], o['y']); page.mouse.down()
    page.wait_for_timeout(300)                       # slow start: a drag, not a swipe
    for i in range(1, steps + 1):
        page.mouse.move(o['x'] + (to[0] - o['x']) * i / steps, o['y'] + (to[1] - o['y']) * i / steps)
        page.wait_for_timeout(16)
    page.wait_for_timeout(120)                       # stop before lifting: no throw
    page.mouse.up(); page.wait_for_timeout(900)

def spin(page, direction=1, turns=1.05, radius_frac=0.3):
    o = orb(page); r = o['d'] / 2.3 * radius_frac * 2.2
    start = -math.pi / 2
    page.mouse.move(o['x'] + r * math.cos(start), o['y'] + r * math.sin(start)); page.mouse.down()
    n = 48
    for i in range(1, n + 1):
        a = start + direction * 2 * math.pi * turns * i / n
        page.mouse.move(o['x'] + r * math.cos(a), o['y'] + r * math.sin(a)); page.wait_for_timeout(14)
    page.mouse.up(); page.wait_for_timeout(500)

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=CHROME, args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'])
    ctx = b.new_context(viewport={'width': 412, 'height': 892}, device_scale_factor=1, reduced_motion='reduce', has_touch=True)
    # Orb version B is chosen in Permissions & controls; tests pick it the same way (saved setting).
    ctx.add_init_script("try { localStorage.setItem('theword.orbVersion.v1', 'b'); } catch (e) {}")
    page = ctx.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' and 'favicon' not in m.text and '404' not in m.text else None)
    # Headless Chrome blocks vibration until a real tap; that warning is expected here.
    page.on('console', lambda m: None)
    page.goto(URL); page.wait_for_timeout(3500)

    info = page.evaluate("""() => { const c = document.querySelector('#mouth canvas'), r = c.getBoundingClientRect();
        return {spatial: document.body.dataset.spatial, mouth: document.body.dataset.mouth, w: r.width, h: r.height,
                api: !!window.WordSpatialAPI, look: window.WordSpatialAPI && document.getElementById('spatial-evolved').checked}; }""")
    rec('renders full-screen (no square container)', info['spatial'] == 'on' and info['w'] == 412 and info['h'] == 892, info)
    start = orb(page)
    rec('starts centered at Center · Middle', abs(start['x'] - 206) < 3 and abs(start['y'] - 446) < 3 and start['region'] == 'center' and start['depth'] == 'middle', start)
    if shots: page.screenshot(path=f'{shots}/01-start.png')

    gear = page.evaluate("""() => { const g = document.getElementById('controls-icon'), r = g.getBoundingClientRect(), s = g.querySelector('svg').getBoundingClientRect();
        return {right: innerWidth - r.right, bottom: innerHeight - r.bottom, w: r.width, h: r.height, icon: s.width}; }""")
    rec('settings icon: bottom-right, ~14 px glyph, 48 px target', gear['right'] <= 8 and gear['bottom'] <= 8 and gear['w'] >= 48 and gear['h'] >= 48 and 12 <= gear['icon'] <= 16, gear)

    corners = {}
    for name, pt in [('upper-left', (8, 8)), ('upper-right', (404, 8)), ('lower-right', (404, 884)), ('lower-left', (8, 884)), ('center', (206, 446))]:
        drag(page, pt)
        o = orb(page); corners[name] = o
        if shots and name in ('upper-left', 'lower-right'): page.screenshot(path=f'{shots}/02-{name}.png')
    rec('drag reaches all four corners (orb partly beyond the edges)',
        all(corners[k]['region'] == k for k in corners) and
        corners['upper-left']['x'] - corners['upper-left']['d'] / 2.3 < 0 and corners['upper-left']['y'] - corners['upper-left']['d'] / 2.3 < 0 and
        corners['lower-right']['x'] + corners['lower-right']['d'] / 2.3 > 412 and corners['lower-right']['y'] + corners['lower-right']['d'] / 2.3 > 892,
        {k: (round(v['x']), round(v['y']), v['region']) for k, v in corners.items()})
    gear2 = page.evaluate("() => { const r = document.getElementById('controls-icon').getBoundingClientRect(); return [r.right, r.bottom]; }")
    rec('settings icon did not move while the orb moved', gear2 == [412 - gear['right'], 892 - gear['bottom']], gear2)

    # depth: a real two-finger pinch / spread through Chrome's touch input
    cdp = ctx.new_cdp_session(page)
    def pinch(spread_from, spread_to):
        o = orb(page); pts = lambda d: [{'x': o['x'] - d, 'y': o['y'], 'id': 1}, {'x': o['x'] + d, 'y': o['y'], 'id': 2}]
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': pts(spread_from)})
        for i in range(1, 16):
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': pts(spread_from + (spread_to - spread_from) * i / 15)})
            page.wait_for_timeout(16)
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
        page.wait_for_timeout(1300)
    sizes = {}
    pinch(20, 95); o = orb(page); sizes['near'] = (round(o['d']), o['depth'])       # spread: closer
    if shots: page.screenshot(path=f'{shots}/02b-near.png')
    pinch(95, 15); pinch(95, 15); o = orb(page); sizes['far'] = (round(o['d']), o['depth'])   # pinch: farther
    pinch(15, 85); o = orb(page); sizes['middle'] = (round(o['d']), o['depth'])
    rec('pinch / spread moves through all three depth levels', sizes['near'][0] > sizes['middle'][0] > sizes['far'][0] and
        [sizes[k][1] for k in ('near', 'far', 'middle')] == ['near', 'far', 'middle'], sizes)

    # spin at center/middle (General assistant opens the command box); counterclockwise there is unassigned
    page.evaluate("() => delete document.body.dataset.command")
    spin(page, +1)
    rec('clockwise spin at Center · Middle runs General assistant', page.evaluate("() => document.body.dataset.command") == 'open',
        page.evaluate("() => document.getElementById('spatial-chip').textContent"))
    page.evaluate("() => { delete document.body.dataset.command; document.activeElement?.blur?.(); }")
    page.wait_for_timeout(1700)
    spin(page, -1)
    chip = page.evaluate("() => document.getElementById('spatial-chip').textContent")
    rec('counterclockwise spin is distinguished (unassigned there)', 'Nothing assigned' in chip and 'counterclockwise' in chip.lower() and
        page.evaluate("() => document.body.dataset.command") != 'open', chip)

    # same gesture, different position: upper-center -> Navigation and Earth view
    page.wait_for_timeout(1700)
    drag(page, (206, 120))
    spin(page, +1)
    page.wait_for_timeout(2200)
    nav = page.evaluate("() => ({panel: !document.getElementById('nav-panel').hidden, chip: document.getElementById('spatial-chip').textContent})")
    rec('same spin at Upper center runs Navigation and Earth view', nav['panel'], nav)
    if shots: page.screenshot(path=f'{shots}/03-earth.png')
    page.keyboard.press('Escape'); page.wait_for_timeout(300)
    page.evaluate("() => { if (history.state && history.state.theWordEarth) history.back(); }"); page.wait_for_timeout(1600)

    # unavailable function is reported, not simulated
    page.wait_for_timeout(1700)
    drag(page, (40, 446))
    pinch(20, 95)
    spin(page, +1)
    chip = page.evaluate("() => document.getElementById('spatial-chip').textContent")
    rec('unavailable Search says so instead of pretending', 'not available yet' in chip, chip)

    # a quick swipe is still the original swipe (down: command box), not a drag
    drag(page, (206, 446)); pinch(95, 40); page.evaluate("() => delete document.body.dataset.command")
    o = orb(page)
    page.mouse.move(o['x'], o['y']); page.mouse.down()
    for i in range(1, 6): page.mouse.move(o['x'], o['y'] + i * 18); page.wait_for_timeout(16)
    page.mouse.up(); page.wait_for_timeout(1200)
    after = orb(page)
    rec('quick swipe keeps its original meaning and does not move the orb',
        page.evaluate("() => document.body.dataset.command") == 'open' and abs(after['x'] - o['x']) < 3 and abs(after['y'] - o['y']) < 3, (o, after))
    page.evaluate("() => { delete document.body.dataset.command; document.activeElement?.blur?.(); }")

    # automatic movement never runs a command: many excursions, nothing opens
    before = page.evaluate("() => ({cmd: document.body.dataset.command || '', nav: !document.getElementById('nav-panel').hidden})")
    page.evaluate("() => document.getElementById('spatial-show-moves').click()")
    seen = set(); d0 = orb(page)['d']
    for _ in range(120):
        page.wait_for_timeout(200)
        o = orb(page)
        if o['x'] < 0: seen.add('left')
        if o['x'] > 412: seen.add('right')
        if o['y'] < 0: seen.add('top')
        if o['d'] < d0 * 0.6: seen.add('far')
    rec('movement routines leave the screen on several sides and recede into depth', {'left', 'right', 'top', 'far'} <= seen, sorted(seen))
    page.wait_for_timeout(2000)
    after = page.evaluate("() => ({cmd: document.body.dataset.command || '', nav: !document.getElementById('nav-panel').hidden})")
    rec('automatic excursions run no commands', before == after, (before, after))

    # persistence across reload
    drag(page, (330, 780))
    page.evaluate("() => { document.getElementById('spatial-lively').click(); }")
    p1 = orb(page)
    page.reload(); page.wait_for_timeout(3500)
    p2 = orb(page)
    rec('position and settings persist across restart', p2['region'] == p1['region'] == 'lower-right' and
        page.evaluate("() => document.getElementById('spatial-lively').checked") is False, (p1['region'], p2['region']))

    # Permissions & controls opens from the icon and contains the spatial section; editor assigns
    page.click('#controls-icon'); page.wait_for_timeout(400)
    rec('icon opens Permissions & controls with spatial section', page.evaluate("() => document.getElementById('owner-settings').open && !!document.getElementById('spatial-controls')"))
    if shots:
        page.evaluate("() => document.getElementById('spatial-controls').open = true")
        page.screenshot(path=f'{shots}/04-controls.png')
    page.click('#spatial-customize'); page.wait_for_timeout(300)
    page.click('#orbb-editor [data-region="lower-right"]')
    page.select_option('#spatial-depth', 'middle'); page.select_option('#spatial-gesture', 'spin-ccw'); page.select_option('#spatial-function', 'teaching')
    page.click('#spatial-assign')
    if shots: page.screenshot(path=f'{shots}/05-editor.png')
    page.click('#orbb-editor form button'); page.wait_for_timeout(300)
    page.reload(); page.wait_for_timeout(3500)
    m = page.evaluate("() => window.WordSpatialAPI.mappings().find(x => x.key === 'lower-right/middle/spin-ccw')")
    rec('custom assignment persists', m and m['functionId'] == 'teaching', m)

    # learning-engine proposal needs the owner's approval
    page.evaluate("() => window.WordSpatialAPI.propose({region: 'upper-left', depth: 'far', gesture: 'spin-cw', functionId: 'teaching', reason: 'test'})")
    page.wait_for_timeout(200)
    pending = page.evaluate("() => ({shown: !document.getElementById('spatial-proposal').hidden, applied: !!window.WordSpatialAPI.mappings().find(x => x.key === 'upper-left/far/spin-cw')})")
    rec('proposal is shown and not applied until allowed', pending['shown'] and not pending['applied'], pending)
    page.click('#spatial-proposal button:has-text("Dismiss")')

    # landscape
    page.set_viewport_size({'width': 892, 'height': 412}); page.wait_for_timeout(1200)
    land = page.evaluate("""() => { const c = document.querySelector('#mouth canvas').getBoundingClientRect(), r = document.getElementById('orb-hit').getBoundingClientRect();
        return {w: c.width, h: c.height, nx: (r.left + r.width / 2) / innerWidth, ny: (r.top + r.height / 2) / innerHeight}; }""")
    rec('landscape: full-screen and same relative position', land['w'] == 892 and land['h'] == 412 and land['nx'] > 0.66 and land['ny'] > 0.66, land)
    if shots: page.screenshot(path=f'{shots}/06-landscape.png')

    errors = [e for e in errors if 'navigator.vibrate' not in e]
    rec('no page errors', not errors, errors[:5])
    b.close()

srv.shutdown()
print(json.dumps(results, indent=1, default=str))
failed = [k for k, v in results.items() if not v['pass']]
print(f'{len(results) - len(failed)}/{len(results)} browser checks passed' + (': FAILED ' + ', '.join(failed) if failed else ''))
sys.exit(1 if failed else 0)
