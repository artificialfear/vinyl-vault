"""UI test for 1.13.0 in-store check + offline mode:
"Do we own it?" by barcode (exact pressing, same pressing by Discogs id, different pressing, nobody), movies (other edition + upgrade),
title search inside the check, the Scan button wiring, and the app opening with no signal (service worker) with saved-barcode checks.
Serves a temporary copy of the app with a test config.js, so the service worker can never reach the real backend.
Run: python3 tests/ui_store_test.py
"""
import copy, functools, http.server, json, os, shutil, sys, tempfile, threading
from playwright.sync_api import sync_playwright

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ui_test as base

ROOT, API, CODE = base.ROOT, base.API, base.CODE
SHOTS = os.path.join(base.SHOTS, 'store')
os.makedirs(SHOTS, exist_ok=True)


def seed():
    base.DB.clear(); base.DB.update(copy.deepcopy(base.PRISTINE))
    for r in base.DB['records']:
        r['barcode'] = ''
        if r['owner'] == 'Mat' and r['title'] == 'Lateralus': r['barcode'] = '828768705901'          # saved without the leading 0
        if r['owner'] == 'Mat' and r['title'] == 'Meliora': r['discogsId'] = '7000'
    base.DB['records'] += [
        base.rec('Dad', 'Pink Floyd', 'Animals', '1977', discogsId='555', barcode=''),
        base.rec('Chris', 'Matt Reeves', 'The Batman', '2022', media='movie', format='DVD', tmdbId='movie:414906', barcode='883929700001'),
    ]


def handle(body):
    a = body.get('action')
    if body.get('code') == CODE:
        if a in ('ping', 'list'):
            out = base.handle(body); out['tmdb'] = True; return out
        if a == 'discogsSearch':
            q = body.get('q')
            if q == '077774520912': return {'ok': True, 'results': [{'discogsId': '555', 'title': 'Pink Floyd - Animals', 'artist': 'Pink Floyd', 'album': 'Animals', 'year': '1977', 'label': 'Harvest', 'country': 'UK'}]}
            if q == '602547001234': return {'ok': True, 'results': [{'discogsId': '9999', 'title': 'Ghost - Meliora', 'artist': 'Ghost', 'album': 'Meliora', 'year': '2016', 'label': 'Loma Vista', 'country': 'US'}]}
            return {'ok': True, 'results': []}
        if a == 'upcLookup':
            return {'ok': True, 'found': True, 'barcode': body['upc'], 'product': 'The Batman (4K Ultra HD + Blu-ray) (Steelbook)', 'studio': 'Warner Bros.',
                    'title': 'The Batman', 'format': '4K UHD + Blu-ray', 'edition': 'Steelbook', 'results': [{'tmdbId': 'movie:414906', 'title': 'The Batman', 'year': '2022'}]}
    return base.handle(body)


def main():
    seed()
    tmp = tempfile.mkdtemp(prefix='vv-store-')
    for item in ('index.html', 'sw.js', 'styles.css', 'themes.css', 'manifest.webmanifest', 'js', 'fonts', 'img', 'vendor'):
        src = os.path.join(ROOT, item)
        (shutil.copytree if os.path.isdir(src) else shutil.copy)(src, os.path.join(tmp, item))
    open(os.path.join(tmp, 'config.js'), 'w').write("window.VV_CONFIG={API_URL:'%s'};" % API)
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(base.Quiet, directory=tmp))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = 'http://127.0.0.1:%d/' % srv.server_address[1]
    errors, failures = [], []

    def check(cond, msg):
        print(('  ✓ ' if cond else '  ✗ ') + msg)
        if not cond:
            failures.append(msg)

    def check_code(page, code):
        page.fill('.check-code input', code); page.click('.check-code button')
        page.wait_for_selector('.check-result .verdict')
        return page.inner_text('.check-result')

    with sync_playwright() as p:
        browser = p.chromium.launch(channel='chromium')
        ctx = browser.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True)
        ctx.add_init_script("if (!localStorage.getItem('vv.me')) { localStorage.setItem('vv.code', JSON.stringify('%s')); localStorage.setItem('vv.me', JSON.stringify('Mat')); }" % CODE)
        online = {'on': True}
        def api_route(r):
            if not online['on']: return r.abort('internetdisconnected')
            r.fulfill(content_type='application/json', body=json.dumps(handle(json.loads(r.request.post_data))))
        ctx.route(API, api_route)
        ctx.route('https://img.test/**', lambda r: r.fulfill(content_type='image/svg+xml', body=base.cover_svg(r.request.url)) if online['on'] else r.abort())
        page = ctx.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(url)
        page.wait_for_selector('.card')

        print('check: vinyl')
        page.click('#tabs >> text=+ Add')
        check(page.locator('.check-cta').count() == 1, 'Add tab offers “In a store? Do we own it?”')
        page.click('.check-cta'); page.wait_for_selector('.check .scan-btn')
        page.evaluate("window.__realScanner = openScanner; window.__calls = []; window.openScanner = function (cb) { window.__cb = cb; window.__calls.push(1); }; 0")
        page.click('.check .scan-btn')
        check(page.evaluate('window.__cb === checkBarcode'), 'Scan opens the camera in check mode (results go to the check, not to adding)')
        check(page.evaluate('window.__calls.length') == 1, 'one tap, one scanner')
        page.evaluate('window.openScanner = window.__realScanner; 0')   # (a function as the last value would get called)
        t = check_code(page, '0828768705901')
        check('You own this exact pressing' in t, 'saved barcode (UPC vs EAN with a leading 0) → “You own this exact pressing”')
        page.screenshot(path=os.path.join(SHOTS, '01-you-own.png'))
        page.click('.check-result + .actions button:has-text("Done")')
        page.click('.check-cta'); t = check_code(page, '077774520912')
        check('Dad owns this exact pressing' in t and 'Harvest' in t, 'no saved barcode, but the Discogs release matches Dad’s → “Dad owns this exact pressing”')
        page.click('.check-result + .actions button:has-text("Done")')
        page.click('.check-cta'); t = check_code(page, '602547001234')
        check('You and Chris have a different pressing' in t, 'same album, other release → “You and Chris have a different pressing”')
        page.screenshot(path=os.path.join(SHOTS, '02-different-pressing.png'))
        page.click('.check-result + .actions button:has-text("Done")')
        page.click('.check-cta'); t = check_code(page, '012345678905')
        check('Nobody in the family has it' in t and page.locator('.check-result button:has-text("Add it")').count() == 1, 'unknown → “Nobody in the family has it” + Add it')
        page.click('.check-result button:has-text("Add it")')
        page.wait_for_selector('.add-wrap .seg-btn.active:has-text("Scan")')
        check(True, 'Add it goes to adding by that barcode')
        page.click('.check-cta'); page.fill('.check input[type=search]', 'animals')
        check('Animals' in page.inner_text('.check-local') and 'Dad' in page.inner_text('.check-local'), 'typing a title searches everyone’s records')
        page.click('.check [aria-label=Close]')

        print('check: movies')
        page.click('.media-btn:has-text("Movies")'); page.click('#tabs >> text=+ Add')
        page.click('.check-cta'); t = check_code(page, '883929799987')
        check('Chris has this movie in another edition' in t, 'movie owned in another edition')
        check('Owned as DVD. This one is 4K UHD + Blu-ray: an upgrade.' in t and 'Steelbook' in t, 'explains the upgrade (DVD → 4K) and the edition')
        page.screenshot(path=os.path.join(SHOTS, '03-movie-upgrade.png'))
        page.click('.check-result + .actions button:has-text("Done")')
        page.click('.media-btn:has-text("Vinyl")')

        print('offline')
        page.wait_for_function("navigator.serviceWorker && navigator.serviceWorker.controller !== undefined")
        page.evaluate("navigator.serviceWorker.ready")
        page.reload(); page.wait_for_selector('.card')
        check(page.evaluate("!!navigator.serviceWorker.controller"), 'the offline helper is installed and controlling the page')
        cached = page.evaluate("caches.keys().then(k => Promise.all(k.map(n => caches.open(n).then(c => c.keys())))).then(a => a.flat().map(r => new URL(r.url).pathname))")
        check(any(c.endswith('/js/main.js') for c in cached) and any(c.endswith('/vendor/zxing.min.js') for c in cached), 'app files and the barcode library are saved for offline use')
        online['on'] = False
        ctx.set_offline(True)
        page.reload(); page.wait_for_selector('.card', timeout=15000)
        check(True, 'the app opens with no signal')
        page.wait_for_selector('.offline-banner')
        check('No signal' in page.inner_text('.offline-banner'), 'offline banner explains it’s showing saved data')
        check(page.locator('.card').count() == 4, 'your records are still shown')
        page.screenshot(path=os.path.join(SHOTS, '04-offline.png'))
        page.click('.offline-banner button:has-text("Check a barcode")'); t = check_code(page, '828768705901')
        check('You own this exact pressing' in t and 'No signal' in t, 'offline check still finds saved barcodes')
        page.click('.check-result + .actions button:has-text("Done")')
        page.click('.offline-banner button'); t = check_code(page, '077774520912')
        check('No saved match' in t and 'Add it' not in t, 'offline, an unsaved barcode says “No saved match” (no false “nobody has it”)')
        page.click('.check-result + .actions button:has-text("Done")')
        online['on'] = True
        ctx.set_offline(False)
        page.evaluate("window.dispatchEvent(new Event('online'))")
        page.wait_for_selector('.offline-banner', state='detached', timeout=10000)
        check(True, 'coming back online reloads and hides the banner')
        ctx.close()
        browser.close()
    srv.shutdown()
    shutil.rmtree(tmp, ignore_errors=True)
    check(not errors, 'no page errors' + ('' if not errors else ': ' + '; '.join(errors[:5])))
    print('\n%s' % ('ALL PASSED' if not failures else '%d FAILED' % len(failures)))
    sys.exit(1 if failures else 0)


if __name__ == '__main__':
    main()
