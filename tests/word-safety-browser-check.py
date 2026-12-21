"""Manual/Chromium companion to word-safety.test.cjs; real device lifecycle is separate."""
import functools, http.server, threading, os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
root=Path(__file__).resolve().parents[1]/'www'
with http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(http.server.SimpleHTTPRequestHandler,directory=root)) as server:
    threading.Thread(target=server.serve_forever,daemon=True).start()
    url=f'http://127.0.0.1:{server.server_port}/'
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.environ.get('WORD_TEST_CHROMIUM','/usr/bin/chromium'),args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
        page=browser.new_page(viewport={'width':412,'height':915})
        page.route('**/*',lambda route:route.continue_() if route.request.url.startswith(url) else route.abort())
        page.goto(url)
        page.evaluate("document.body.dataset.command='open'")
        page.locator('#aiPrompt').fill('Open hologram generator')
        page.locator('#aiPrompt').press('Enter')
        expect(page.locator('#response')).to_contain_text('Not wired in this build yet')
        # Deterministic visibility event exercise, not a claim of Android process testing.
        page.evaluate("""() => { Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));}""")
        expect(page.locator('#mouth canvas')).to_have_attribute('width','1')
        page.evaluate("""() => { Object.defineProperty(document,'hidden',{configurable:true,value:false});document.dispatchEvent(new Event('visibilitychange'));}""")
        assert page.locator('#mouth canvas').evaluate('c=>c.width>1')
        expect(page.locator('#response')).to_contain_text('Not wired in this build yet')
        page.locator('#aiPrompt').fill('Hello')
        page.locator('#aiPrompt').press('Enter')
        expect(page.locator('#response')).to_contain_text('Hello')
        assert page.url==url
        browser.close()
        print('PASS: unsupported command, simulated hide/show, restored canvas, next command, same page.')
