"""UI test for 1.11.0 full-screen cover: tap the cover in a record's details → full screen; pinch / double-tap / wheel
zoom; drag to pan; swipe down, tap outside, ✕ or Escape closes it (and only it). Phone (touch) and desktop (mouse).
Run: python3 tests/ui_zoom_test.py
"""
import copy, functools, http.server, json, os, sys, threading
from playwright.sync_api import sync_playwright

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ui_test as base

ROOT, API, CODE = base.ROOT, base.API, base.CODE
SHOTS = os.path.join(base.SHOTS, 'zoom')
os.makedirs(SHOTS, exist_ok=True)


def main():
    base.DB.clear(); base.DB.update(copy.deepcopy(base.PRISTINE))
    base.DB['records'].append(base.rec('Mat', 'Local Band', 'No Cover Yet', '2019', coverUrl=''))
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(base.Quiet, directory=ROOT))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = 'http://127.0.0.1:%d/' % srv.server_address[1]
    errors, failures = [], []

    def check(cond, msg):
        print(('  ✓ ' if cond else '  ✗ ') + msg)
        if not cond:
            failures.append(msg)

    def setup(browser, **kw):
        ctx = browser.new_context(service_workers='block', **kw)
        ctx.add_init_script("window.__vvTest = true; if (!sessionStorage.getItem('i')) { sessionStorage.setItem('i','1'); localStorage.setItem('vv.code', JSON.stringify('%s')); localStorage.setItem('vv.me', JSON.stringify('Mat')); localStorage.setItem('vv.density', JSON.stringify('big')); }" % CODE)
        page = ctx.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.route('**/config.js*', lambda r: r.fulfill(content_type='application/javascript', body="window.VV_CONFIG={API_URL:'%s'};" % API))
        page.route(API, lambda r: r.fulfill(content_type='application/json', body=json.dumps(base.handle(json.loads(r.request.post_data)))))
        page.route('https://img.test/**', lambda r: r.fulfill(content_type='image/svg+xml', body=base.cover_svg(r.request.url)))
        page.goto(url)
        page.wait_for_selector('.card')
        return ctx, page

    def zoom_state(page):
        return page.evaluate('window.__vvZoom.get()')

    def is_open(page):
        return page.evaluate("!!document.querySelector('dialog.zoom-view[open]')")

    with sync_playwright() as p:
        browser = p.chromium.launch(channel='chromium')

        print('phone')
        ctx, page = setup(browser, viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True)
        page.locator('.card').first.click()
        page.wait_for_selector('dialog[open] .detail .cover.zoomable img')
        page.wait_for_function("document.querySelector('.detail .cover img').naturalWidth > 0")
        check(page.locator('.detail .zoom-badge').count() == 1, 'the cover shows a small ⤢ badge so you know it can be tapped')
        page.tap('.detail .cover.zoomable')
        page.wait_for_selector('dialog.zoom-view[open] .zoom-img')
        page.wait_for_timeout(300)
        box = page.locator('.zoom-img').bounding_box()
        check(box['width'] >= 385, 'cover fills the width of the phone (%dpx)' % box['width'])
        check(abs((box['y'] + box['height'] / 2) - 422) < 6, 'and sits in the middle of the screen')
        check('Pinch' in page.inner_text('.zoom-hint'), 'phone hint explains pinch and swipe down')
        page.screenshot(path=os.path.join(SHOTS, 'phone-open.png'))

        cdp = ctx.new_cdp_session(page)
        def touch(kind, pts):
            cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [{'x': x, 'y': y, 'id': i} for i, (x, y) in enumerate(pts)]})
        def pinch(cx, cy, d0, d1):
            touch('touchStart', [(cx - d0 / 2, cy), (cx + d0 / 2, cy)])
            for k in range(1, 11):
                d = d0 + (d1 - d0) * k / 10
                touch('touchMove', [(cx - d / 2, cy), (cx + d / 2, cy)])
            touch('touchEnd', [])
            page.wait_for_timeout(250)
        def drag(x0, y0, x1, y1, steps=10):
            touch('touchStart', [(x0, y0)])
            for k in range(1, steps + 1):
                touch('touchMove', [(x0 + (x1 - x0) * k / steps, y0 + (y1 - y0) * k / steps)])
            touch('touchEnd', [])
            page.wait_for_timeout(300)
        def tap(x, y):
            touch('touchStart', [(x, y)]); touch('touchEnd', [])

        pinch(195, 422, 100, 300)
        z = zoom_state(page)
        check(2.6 < z['S'] < 3.4, 'pinching out zooms in (×%.1f)' % z['S'])
        page.screenshot(path=os.path.join(SHOTS, 'phone-pinched.png'))
        x0 = z['X']
        drag(195, 422, 295, 422)
        z = zoom_state(page)
        check(abs(z['X'] - x0 - 100) < 3, 'dragging pans the zoomed cover (%+d px)' % (z['X'] - x0))
        drag(195, 422, 2000, 422, steps=20)
        z = zoom_state(page)
        maxX = (390 * z['S'] - 390) / 2
        check(abs(z['X'] - maxX) < 2, 'you can’t drag the cover off the screen (stops at its edge)')
        check(is_open(page), 'dragging while zoomed never closes it')
        pinch(195, 422, 300, 60)
        z = zoom_state(page)
        check(z['S'] == 1 and z['X'] == 0 and z['Y'] == 0, 'pinching back in returns to the whole cover, centred')

        tap(195, 422); page.wait_for_timeout(120); tap(195, 422); page.wait_for_timeout(400)
        z = zoom_state(page)
        check(abs(z['S'] - 2.5) < .01, 'double-tap zooms in to ×2.5')
        tap(100, 300); page.wait_for_timeout(120); tap(100, 300); page.wait_for_timeout(400)
        check(zoom_state(page)['S'] == 1, 'double-tap again zooms back out')
        page.wait_for_timeout(400)
        check(is_open(page), 'tapping the picture itself doesn’t close it')

        drag(195, 422, 195, 470, steps=6)
        check(is_open(page), 'a short pull down springs back')
        drag(195, 400, 195, 600, steps=8)
        page.wait_for_timeout(300)
        check(not is_open(page), 'swiping down closes the full-screen cover')
        check(page.evaluate("document.getElementById('modal').open"), '…and the record stays open underneath')
        check(page.locator('dialog.zoom-view').count() == 0, 'the viewer is removed when closed')

        page.tap('.detail .cover.zoomable'); page.wait_for_selector('dialog.zoom-view[open]'); page.wait_for_timeout(300)
        tap(195, 80); page.wait_for_timeout(700)
        check(not is_open(page), 'a tap on the dark area outside the cover closes it')
        page.tap('.detail .cover.zoomable'); page.wait_for_selector('dialog.zoom-view[open]'); page.wait_for_timeout(300)
        page.tap('.zoom-close'); page.wait_for_timeout(400)
        check(not is_open(page) and page.evaluate("document.getElementById('modal').open"), '✕ closes it and leaves the record open')
        page.click('dialog [aria-label=Close]')
        page.click('.card:has-text("No Cover Yet")')
        page.wait_for_selector('dialog[open] .detail')
        check(page.locator('.detail .cover.zoomable').count() == 0, 'a record without a cover has nothing to zoom')
        ctx.close()

        print('desktop')
        ctx, page = setup(browser, viewport={'width': 1280, 'height': 800})
        page.locator('.card').first.click()
        page.wait_for_selector('dialog[open] .detail .cover.zoomable img')
        page.wait_for_function("document.querySelector('.detail .cover img').naturalWidth > 0")
        check(page.evaluate("getComputedStyle(document.querySelector('.detail .cover.zoomable')).cursor") == 'zoom-in', 'mouse shows a zoom-in cursor over the cover')
        page.click('.detail .cover.zoomable')
        page.wait_for_selector('dialog.zoom-view[open]'); page.wait_for_timeout(300)
        box = page.locator('.zoom-img').bounding_box()
        check(box['height'] >= 795, 'cover fills the height of the screen (%dpx)' % box['height'])
        check('Esc' in page.inner_text('.zoom-hint'), 'computer hint mentions scroll and Esc instead of pinch/swipe')
        page.mouse.dblclick(640, 400); page.wait_for_timeout(400)
        check(abs(zoom_state(page)['S'] - 2.5) < .01, 'double-click zooms in on a computer')
        page.mouse.dblclick(640, 400); page.wait_for_timeout(400)
        check(zoom_state(page)['S'] == 1, 'double-click again zooms out')
        page.mouse.move(640, 400)
        for _ in range(5):
            page.mouse.wheel(0, -120); page.wait_for_timeout(30)
        check(zoom_state(page)['S'] > 2, 'scroll wheel zooms in (×%.1f)' % zoom_state(page)['S'])
        page.mouse.move(640, 400); page.mouse.down(); page.mouse.move(540, 350, steps=6); page.mouse.up(); page.wait_for_timeout(200)
        z = zoom_state(page)
        check(z['X'] < -50 and z['Y'] < -20, 'mouse drag pans')
        page.screenshot(path=os.path.join(SHOTS, 'desktop-zoomed.png'))
        page.keyboard.press('Escape'); page.wait_for_timeout(400)
        check(not is_open(page) and page.evaluate("document.getElementById('modal').open"), 'Escape closes the full-screen cover only, not the record')
        page.focus('.detail .cover.zoomable'); page.keyboard.press('Enter'); page.wait_for_timeout(300)
        check(is_open(page), 'Enter on the focused cover opens it (keyboard)')
        page.keyboard.press('Escape'); page.wait_for_timeout(300)
        for t in ('vhs', 'hifi', 'crate', 'synthwave'):
            page.evaluate("document.documentElement.setAttribute('data-theme', '%s')" % t)
            page.click('.detail .cover.zoomable'); page.wait_for_selector('dialog.zoom-view[open]'); page.wait_for_timeout(250)
            st = page.evaluate("(() => { const d = document.querySelector('dialog.zoom-view'); const s = getComputedStyle(d); return { r: s.borderRadius, bw: s.borderTopWidth, w: d.getBoundingClientRect().width }; })()")
            check(st['r'] == '0px' and st['bw'] == '0px' and st['w'] == 1280, '%s theme: plain edge-to-edge black viewer' % t)
            page.keyboard.press('Escape'); page.wait_for_timeout(300)
        ctx.close()
        browser.close()
    srv.shutdown()
    check(not errors, 'no page errors' + ('' if not errors else ': ' + '; '.join(errors[:5])))
    print('\n%s' % ('ALL PASSED' if not failures else '%d FAILED' % len(failures)))
    sys.exit(1 if failures else 0)


if __name__ == '__main__':
    main()
