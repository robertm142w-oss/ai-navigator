"""Exercise the assembled local web build without contacting any internet services."""
import functools, http.server, threading
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

root = Path(__file__).resolve().parents[1] / 'www'
with http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(QuietHandler, directory=root)) as server:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f'http://127.0.0.1:{server.server_port}/'
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get('WORD_TEST_CHROMIUM'),
            args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        context = browser.new_context(viewport={'width': 412, 'height': 915}, device_scale_factor=3,
                                      is_mobile=True, has_touch=True)
        requests, errors = [], []
        def guard(route):
            if route.request.url.startswith(url):
                return route.continue_()
            requests.append(route.request.url)
            return route.abort()
        context.route('**/*', guard)
        page = context.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(url, wait_until='load')
        expect(page.locator('body')).to_have_attribute('data-mouth', 'on')
        assert page.locator('#mouth canvas').evaluate('''c => {
            const gl=c.getContext('webgl'), rect=c.getBoundingClientRect();
            return !!gl && gl.getContextAttributes().alpha && rect.width === innerWidth &&
                c.width / rect.width <= 2;
        }''')
        page.locator('#controls-icon').click()
        expect(page.locator('#offline-reasoning')).to_be_checked()
        expect(page.locator('#online-functions')).to_be_checked()
        expect(page.locator('#ownerEnable')).not_to_be_checked()
        page.locator('#offline-reasoning').uncheck()
        page.close()
        page = context.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(url)
        page.locator('#controls-icon').click()
        expect(page.locator('#offline-reasoning')).not_to_be_checked()
        expect(page.locator('#online-functions')).to_be_checked()
        page.locator('#offline-reasoning').check()
        page.locator('#online-functions').uncheck()
        page.reload()
        page.locator('#controls-icon').click()
        expect(page.locator('#offline-reasoning')).to_be_checked()
        expect(page.locator('#online-functions')).not_to_be_checked()
        page.keyboard.press('Escape')
        page.evaluate("""() => {
            document.body.dataset.command='open';
            document.getElementById('aiPrompt').focus();
            document.getElementById('response').textContent='A long reply line.\\n'.repeat(200) + 'UNIQUE FINAL LINE';
        }""")
        for height in (915, 450):
            page.set_viewport_size({'width': 412, 'height': height})
            scroll = page.locator('#assistant-reply-scroll')
            expect(scroll).to_be_visible()
            assert scroll.evaluate('e => e.scrollHeight > e.clientHeight && e.clientHeight > 0')
            result = scroll.evaluate("""e => {
                e.scrollTop = e.scrollHeight;
                const text=document.getElementById('response').getBoundingClientRect();
                const bounds=e.getBoundingClientRect();
                const x=bounds.x+20, y=Math.min(bounds.bottom,innerHeight)-27;
                const hit=document.elementFromPoint(x,y);
                return {textBottom:text.bottom, bottom:bounds.bottom, top:bounds.top, height:innerHeight,
                    hit:hit?.outerHTML?.slice(0,200), app:document.querySelector('.app').getBoundingClientRect().toJSON(), pointer:getComputedStyle(e).pointerEvents, ok:text.bottom <= bounds.bottom && text.bottom > bounds.top &&
                    bounds.bottom <= innerHeight && hit !== null && e.contains(hit)};
            }""")
            assert result["ok"], result
        assert not errors, errors
        assert not requests, requests
        # Deliberately make the graphics API unavailable; app should not crash or claim 3D.
        context.add_init_script("""const oldGet = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function(kind,...args) {
            return kind.includes('webgl') ? null : oldGet.call(this,kind,...args);
        };""")
        failure = context.new_page()
        failure.goto(url)
        expect(failure.locator('#word-emblem')).to_be_visible()
        assert failure.locator('#mouth canvas').count() == 0
        failure.evaluate("document.body.dataset.command='open'")
        failure.locator('#aiPrompt').fill('Show diagnostics')
        failure.locator('#aiPrompt').press('Enter')
        expect(failure.locator('#response')).to_contain_text('fallback (WebGL context unavailable)')
        browser.close()
        print('PASS: transparent 3D at capped DPR; independent preferences survive reopen; long reply fits two viewports; explicit WebGL fallback; no external network.')
