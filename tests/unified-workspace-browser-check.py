"""Offline test of integrated media workspace (real Chromium canvas and encoder)."""
import functools, http.server, threading, io, wave, struct, os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
root=Path(__file__).resolve().parents[1]/'www'
# Standalone harness only for this test; mounts the production coordinator.
class Handler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path=='/harness':
            data=b'<main class="app"><nav class="word-tools"><a href="tools/movie-maker.html">Movie Maker</a><a href="animation">Animation Maker</a></nav></main><script type="module" src="/tools/unified/workspace.js"></script>'
            self.send_response(200); self.send_header('Content-Type','text/html'); self.end_headers(); self.wfile.write(data)
        else: super().do_GET()
    def log_message(self,*args): pass
with http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=root)) as server:
    threading.Thread(target=server.serve_forever,daemon=True).start()
    url=f'http://127.0.0.1:{server.server_port}'
    with sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.environ.get('WORD_TEST_CHROMIUM','/usr/bin/chromium'),args=['--no-sandbox','--autoplay-policy=no-user-gesture-required'])
        page=browser.new_page(viewport={'width':412,'height':915},accept_downloads=True)
        errors=[]; external=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        def guard(route):
            if route.request.url.startswith(url) or route.request.url.startswith('blob:'):route.continue_()
            else:external.append(route.request.url);route.abort()
        page.route('**/*',guard)
        page.goto(url+'/harness')
        page.get_by_text('Movie Maker',exact=True).click()
        expect(page.get_by_role('heading',name='Movie & animation timeline')).to_be_visible()
        png=page.evaluate("() => {const c=document.createElement('canvas');c.width=320;c.height=180;const x=c.getContext('2d');x.fillStyle='red';x.fillRect(0,0,320,180);return c.toDataURL().split(',')[1]}")
        import base64
        page.locator('#files').set_input_files({'name':'test.png','mimeType':'image/png','buffer':base64.b64decode(png)})
        expect(page.locator('#count')).to_contain_text('1 clips')
        page.locator('#end').fill('1')
        page.locator('#motion').select_option('zoomIn')
        page.locator('#apply').click()
        expect(page.get_by_text('Project saved on this device.',exact=True)).to_be_visible()
        page.get_by_role('button',name='Voice',exact=True).click()
        expect(page.get_by_role('heading',name='Voice Studio')).to_be_visible()
        f=io.BytesIO()
        with wave.open(f,'wb') as w:
            w.setnchannels(1);w.setsampwidth(2);w.setframerate(16000);w.writeframes(struct.pack('<16000h',*([1000]*16000)))
        page.locator('#vs-import').set_input_files({'name':'test.wav','mimeType':'audio/wav','buffer':f.getvalue()})
        expect(page.locator('#vs-status')).to_contain_text('Loaded')
        page.locator('#vs-movie').click()
        expect(page.locator('#vs-status')).to_contain_text('Audio attached')
        page.get_by_role('button',name='Animation',exact=True).click()
        expect(page.locator('#count')).to_contain_text('1 clips')
        expect(page.locator('#motion')).to_have_value('zoomIn')
        expect(page.locator('#audioName')).to_contain_text('edited-test.wav')
        page.locator('#quality').select_option('360')
        with page.expect_download(timeout=15000) as dl:page.locator('#export').click()
        assert dl.value.path().stat().st_size>1000
        page.get_by_role('button',name='← The Word',exact=True).click()
        expect(page.locator('#word-unified-workspace')).to_be_hidden()
        page.get_by_text('Animation Maker',exact=True).click()
        expect(page.locator('#count')).to_contain_text('1 clips')
        assert page.url==url+'/harness'
        assert not errors,errors
        assert not external,external
        browser.close()
        print('PASS: same-page movie/animation/voice switching, timeline preservation, local voice transfer, real nonempty video export, no network.')
