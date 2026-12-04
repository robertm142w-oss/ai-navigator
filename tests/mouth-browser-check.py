"""Headless-Chrome checks for The Mouth (3D logo) wiring. Usage: python3 tests/mouth-browser-check.py www shots_dir"""
import json, sys, threading, http.server, functools
from playwright.sync_api import sync_playwright

root, shots = sys.argv[1], sys.argv[2]
handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=root)
handler.log_message = lambda *a: None
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 8766), handler)
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = 'http://127.0.0.1:8766/index.html'
results = {}
def rec(k, ok, detail=''): results[k] = {'pass': bool(ok), 'detail': detail}

RECORD = """() => { window.__ev = []; const c = document.getElementById('mouth');
  ['ready','permissions','voice','map','listen','earth','logo','tap','swipe'].forEach(n =>
    c.addEventListener('mouth:' + n, () => window.__ev.push(n))); }"""

def open_page(b, **ctx):
    page = b.new_context(viewport={'width': 412, 'height': 915}, device_scale_factor=1, has_touch=False, **ctx).new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    # Headless Chromium's own SpeechRecognition crashes its renderer (also on the untouched 1.2 baseline).
    page.add_init_script("window.__ev = []; delete window.SpeechRecognition; delete window.webkitSpeechRecognition;")
    page.goto(URL)
    page.evaluate(RECORD)
    return page, errors

def swipe(page, dx, dy, fast=False):
    page.evaluate("window.scrollTo(0, 0)"); page.wait_for_timeout(150)  # buttons below may have scrolled the orb away
    box = page.locator('#mouth').bounding_box()
    cx, cy = box['x'] + box['width'] / 2, box['y'] + box['height'] / 2
    page.mouse.move(cx, cy); page.mouse.down()
    if fast: page.mouse.move(cx + dx, cy + dy, steps=1)
    else:
        for i in range(1, 13): page.mouse.move(cx + dx * i / 12, cy + dy * i / 12); page.wait_for_timeout(40)
    page.mouse.up(); page.wait_for_timeout(1100)

with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
    page, errors = open_page(b)
    page.wait_for_timeout(600)
    page.screenshot(path=f'{shots}/mouth-01-intro.png')
    page.wait_for_timeout(3800)
    rec('orb_active', page.evaluate("document.body.dataset.mouth") == 'on')
    rec('webgl_canvas_rendered', page.evaluate("""() => { const c = document.querySelector('#mouth canvas');
        return !!c && c.width > 0 && !!(c.getContext('webgl') || c.getContext('experimental-webgl')); }"""))
    rec('emblem_kept_as_accessible_button', page.evaluate("""() => { const e = document.getElementById('word-emblem');
        return !!e && getComputedStyle(e).display !== 'none' && e.getAttribute('aria-label') === 'Toggle voice listening'; }"""))
    VISIBLE_CONTROLS = """() => [...document.querySelectorAll('main button, main summary, main a')]
        .filter(e => e.id !== 'word-emblem' && !e.closest('dialog') && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden')
        .map(e => e.id || e.textContent.trim())"""
    rec('no_buttons_or_tabs_on_screen', page.evaluate(VISIBLE_CONTROLS) == [], page.evaluate(VISIBLE_CONTROLS))
    page.screenshot(path=f'{shots}/mouth-02-home.png')
    CENTER = """() => { const r = document.getElementById('mouth').getBoundingClientRect();
        return [Math.round(r.left + r.width / 2 - innerWidth / 2), Math.round(r.top + r.height / 2 - innerHeight / 2)]; }"""
    rec('orb_centered', page.evaluate(CENTER) == [0, 0], page.evaluate(CENTER))
    READABLE = """() => ['emblem-help', 'command-hint', 'orb-help', 'aiStatus'].filter(id => {
        const r = document.getElementById(id).getBoundingClientRect(); return r.width > 2 && r.height > 2; })"""
    rec('no_written_instructions', page.evaluate(READABLE) == [], page.evaluate(READABLE))
    box = page.locator('#mouth').bounding_box(); cx, cy = box['x'] + box['width'] / 2, box['y'] + box['height'] / 2
    page.mouse.move(cx, cy); page.mouse.down()
    for x in [40, -40, 40, -40, 40, -40, 0]: page.mouse.move(cx + x, cy, steps=4); page.wait_for_timeout(60)
    page.mouse.up(); page.wait_for_timeout(1300)
    rec('wiggle_reveals_instructions', page.locator('#orb-help').is_visible())
    rec('wiggle_triggers_nothing_else', not page.locator('#nav-panel').is_visible() and 'listen' not in page.evaluate('window.__ev'), page.evaluate('window.__ev'))
    page.screenshot(path=f'{shots}/mouth-06-help.png')
    page.mouse.click(5, 5); page.wait_for_timeout(200)
    rec('instructions_hide_on_touch_elsewhere', not page.locator('#orb-help').is_visible())

    swipe(page, -160, 0)
    rec('slide_left_opens_navigation', page.locator('#nav-panel').is_visible(), page.evaluate('window.__ev'))
    rec('orb_stays_centered_with_panel_open', page.evaluate(CENTER) == [0, 0], page.evaluate(CENTER))
    page.screenshot(path=f'{shots}/mouth-07-map.png')
    swipe(page, 160, 0)
    rec('slide_right_starts_listen_mode', 'listen' in page.evaluate('window.__ev'), page.inner_text('#aiStatus'))
    swipe(page, 0, 160)
    rec('tilt_down_reveals_text_box', page.locator('#aiPrompt').is_visible() and page.evaluate("document.activeElement.id") == 'aiPrompt')
    page.screenshot(path=f'{shots}/mouth-05-text-box.png')
    page.evaluate("document.activeElement.blur()"); page.wait_for_timeout(200)
    rec('empty_text_box_hides_again', not page.locator('#aiPrompt').is_visible())
    page.wait_for_timeout(600)
    swipe(page, 0, -160)
    rec('slide_up_opens_permissions', page.eval_on_selector('#owner-settings', 'e => e.open'))
    page.keyboard.press('Escape'); page.wait_for_timeout(300)
    page.evaluate("window.scrollTo(0, 0)"); box = page.locator('#mouth').bounding_box()
    page.mouse.move(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2); page.mouse.down(); page.wait_for_timeout(800); page.mouse.up(); page.wait_for_timeout(300)
    rec('hold_shows_task_queue', page.eval_on_selector('#queue-panel', 'e => e.open') and page.locator('#queue-panel').is_visible())
    page.evaluate("document.body.dataset.voiceState = 'listening'"); page.wait_for_timeout(100)
    page.evaluate("delete document.body.dataset.voiceState")
    swipe(page, 0, -220, fast=True); page.wait_for_timeout(1400)
    rec('flick_up_morphs_to_earth', 'earth' in page.evaluate('window.__ev'), page.evaluate('window.__ev'))
    page.screenshot(path=f'{shots}/mouth-03-earth.png')
    swipe(page, 0, -220, fast=True); page.wait_for_timeout(1600)
    rec('flick_up_on_earth_returns_to_logo', 'logo' in page.evaluate('window.__ev'), page.evaluate('window.__ev'))
    rec('no_page_errors', not errors, errors[:3])

    # reduced motion
    rpage, rerr = open_page(b, reduced_motion='reduce'); rpage.wait_for_timeout(1500)
    rec('reduced_motion_help_text', 'reduced motion' in rpage.inner_text('#emblem-help'), rpage.inner_text('#emblem-help'))
    rec('reduced_motion_no_errors', not rerr, rerr[:3])
    b.close()

    # no WebGL: falls back to the original emblem and its buttons still work
    b2 = p.chromium.launch(args=['--disable-webgl', '--disable-3d-apis'])
    npage, nerr = open_page(b2); npage.wait_for_timeout(800)
    rec('no_webgl_falls_back_to_emblem', npage.evaluate("document.body.dataset.mouth") is None and npage.locator('#word-emblem').is_visible())
    rec('no_webgl_no_errors', not nerr, nerr[:3])
    npage.screenshot(path=f'{shots}/mouth-04-no-webgl-fallback.png')
    b2.close()

print(json.dumps(results, indent=1))
print(f"PASSED {sum(r['pass'] for r in results.values())} of {len(results)}")
srv.shutdown()
