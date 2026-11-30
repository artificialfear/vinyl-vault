"""UI test for the 1.3.0 add methods: barcode scan (real ZXing decode from a fake camera),
catalog # search, quick-add + undo, Discogs collection import, CSV import with matching,
and the background "update from Discogs" bar.
Run: python3 tests/ui_add_test.py
"""
import copy, functools, http.server, json, os, subprocess, sys, threading
from playwright.sync_api import sync_playwright

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ui_test as base  # reuse mock DB, records and helpers
BATCHES = {}

ROOT, SHOTS, API, CODE = base.ROOT, base.SHOTS, base.API, base.CODE
FIX = '/tmp/vv-fixtures'
os.makedirs(FIX, exist_ok=True)


def make_barcode_video():
    import barcode
    from barcode.writer import ImageWriter
    from PIL import Image
    code = barcode.get('ean13', '509990298761', writer=ImageWriter())
    path = code.save(os.path.join(FIX, 'bc'), options={'module_width': 0.5, 'module_height': 22, 'quiet_zone': 8, 'font_size': 14, 'text_distance': 6, 'dpi': 200})
    img = Image.open(path).convert('RGB')
    img.thumbnail((520, 360))
    frame = Image.new('RGB', (640, 480), 'white')
    frame.paste(img, ((640 - img.width) // 2, (480 - img.height) // 2))
    frame.save(os.path.join(FIX, 'frame.png'))
    y4m = os.path.join(FIX, 'barcode.y4m')
    subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-loop', '1', '-i', os.path.join(FIX, 'frame.png'), '-t', '2', '-r', '10', '-pix_fmt', 'yuv420p', y4m], check=True)
    return code.get_fullcode(), y4m


BARCODE, Y4M = make_barcode_video()
CALLS = []
REQ_IDS = []

COLLECTION = [
    [{'discogsId': '901', 'artist': 'Fleetwood Mac', 'title': 'Rumours', 'year': '1977', 'label': 'Warner Bros. Records', 'catno': 'BSK 3010',
      'format': 'Vinyl LP, Album', 'coverUrl': 'https://img.test/r.svg', 'mediaGrade': 'VG+', 'sleeveGrade': 'VG', 'notes': ''},
     {'discogsId': '111', 'artist': 'Tool', 'title': 'Lateralus', 'year': '2005', 'label': 'Volcano', 'catno': '82876-70590-1',
      'format': 'Vinyl', 'coverUrl': 'https://img.test/a1.svg', 'mediaGrade': '', 'sleeveGrade': '', 'notes': ''}],
    [{'discogsId': '903', 'artist': 'Talking Heads', 'title': 'Remain In Light', 'year': '1980', 'label': 'Sire', 'catno': 'SRK 6095',
      'format': 'Vinyl LP', 'coverUrl': 'https://img.test/t.svg', 'mediaGrade': 'NM', 'sleeveGrade': '', 'notes': 'Original'}],
]


def cand(i, artist, album, year='1979', catno='X-1'):
    return {'discogsId': str(i), 'title': artist + ' - ' + album, 'artist': artist, 'album': album, 'year': year, 'label': 'Label',
            'catno': catno, 'country': 'US', 'format': 'Vinyl, LP', 'thumb': 'https://img.test/%d.svg' % i, 'cover': 'https://img.test/%d.svg' % i}


def handle(body):
    CALLS.append(body.get('action'))
    if body.get('reqId'):
        REQ_IDS.append((body.get('action'), body['reqId']))
    a = body.get('action')
    if body.get('code') == CODE:
        if a == 'discogsSearch':
            mode = body.get('mode')
            if mode == 'barcode':
                return {'ok': True, 'results': [base.SEARCH[1]] if body['q'] == BARCODE else []}
            if mode == 'catno':
                return {'ok': True, 'results': [cand(700, 'Pink Floyd', 'Animals', '1977', 'SHVL 815')] if 'SHVL' in body['q'].upper() else []}
            if mode == 'fields':
                f = body.get('fields', {})
                if f.get('artist', '').lower() == 'nobody known':
                    return {'ok': True, 'results': []}
                return {'ok': True, 'results': [cand(800 + len(CALLS), f.get('artist', ''), f.get('title', '')), cand(850, f.get('artist', ''), f.get('title', '') + ' (Reissue)', '2016')]}
        if a == 'discogsCollection':
            page = int(body.get('page', 1))
            return {'ok': True, 'items': COLLECTION[page - 1], 'nonVinyl': 1 if page == 1 else 0, 'page': page, 'pages': 2, 'total': 3}
        if a == 'bulkAdd':
            key = json.dumps([body['owner'], body['records']], sort_keys=True)
            if key in BATCHES:  # like the real backend (1.7.2): a repeated batch isn't written again
                return {'ok': True, 'records': [r for r in base.DB['records'] if r['id'] in BATCHES[key]], 'skipped': 0, 'repeated': True}
            out = []
            for rec in body['records']:
                r = base.rec(body['owner'], '', '', '')
                r.update(rec)
                base.DB['records'].append(r)
                out.append(r)
            BATCHES[key] = [r['id'] for r in out]
            return {'ok': True, 'records': out, 'skipped': 0}
        if a == 'refreshValue':
            r = next(x for x in base.DB['records'] if x['id'] == body['id'])
            r['estValue'] = 42.0
            if not r.get('coverUrl'):
                r['coverUrl'] = 'https://img.test/filled.svg'
            return {'ok': True, 'record': r}
    return base.handle(body)


def main():
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(base.Quiet, directory=ROOT))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = 'http://127.0.0.1:%d/' % srv.server_address[1]
    errors, failures = [], []

    def check(cond, msg):
        print(('  ✓ ' if cond else '  ✗ ') + msg)
        if not cond:
            failures.append(msg)

    with sync_playwright() as p:
        browser = p.chromium.launch(channel='chromium', args=[
            '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-video-capture=' + Y4M])
        base.DB.clear(); base.DB.update(copy.deepcopy(base.PRISTINE))
        ctx = browser.new_context(service_workers='block', viewport={'width': 390, 'height': 844}, permissions=['camera'])
        ctx.add_init_script("localStorage.setItem('vv.code', JSON.stringify('%s')); localStorage.setItem('vv.me', JSON.stringify('Mat'));" % CODE)
        page = ctx.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.route('**/config.js*', lambda r: r.fulfill(content_type='application/javascript', body="window.VV_CONFIG={API_URL:'%s'};" % API))
        page.route(API, lambda r: r.fulfill(content_type='application/json', body=json.dumps(handle(json.loads(r.request.post_data)))))
        page.route('https://img.test/**', lambda r: r.fulfill(content_type='image/svg+xml', body=base.cover_svg(r.request.url)))
        page.goto(url)
        page.wait_for_selector('.card')
        start = len(base.DB['records'])

        # ---- Catalog # search (normal mode opens the form)
        print('catalog #')
        page.click('#tabs >> text=+ Add')
        page.click('.seg-btn:has-text("Catalog #")')
        page.fill('input[type=search]', 'shvl 815')
        page.click('form button[type=submit]')
        page.wait_for_selector('.result:has-text("Animals")')
        check(True, 'catalog # search finds Animals')
        page.screenshot(path=os.path.join(SHOTS, '11-catno.png'))

        # ---- Quick-add + barcode scan with a real decode from the fake camera
        print('quick-add + scan')
        page.click('.switch')
        check(page.locator('.quick-bar').count() == 1, 'quick-add defaults bar shown')
        page.fill('.quick-bar input', 'Crate Q')
        page.select_option('.quick-bar select >> nth=0', 'NM')
        page.click('.seg-btn:has-text("Scan")')
        page.screenshot(path=os.path.join(SHOTS, '12-scan-panel.png'))
        page.click('text=Open camera')
        page.wait_for_selector('dialog[open] video')
        page.wait_for_timeout(1200)
        page.screenshot(path=os.path.join(SHOTS, '13-scanner.png'))
        try:
            page.wait_for_selector('#toast.show:has-text("Added: Leviathan")', timeout=20000)
        except Exception:
            page.screenshot(path='/tmp/fail.png'); print('CALLS', CALLS[-6:], 'TOAST', page.inner_text('#toast')); raise
        added = [r for r in base.DB['records'] if r['title'] == 'Leviathan']
        check(len(added) == 1, 'barcode %s decoded and the single match was quick-added' % BARCODE)
        check(added and added[0]['shelf'] == 'Crate Q' and added[0]['mediaGrade'] == 'NM', 'quick-add applied default shelf + grade')
        adds = [r for a, r in REQ_IDS if a == 'add']
        check(len(adds) >= 1 and len(set(r for a, r in REQ_IDS)) == len(REQ_IDS), 'saves carry a fresh reqId each time (resends are ignored server-side)')
        check(not any(a in ('discogsSearch', 'list') for a, r in REQ_IDS), 'lookups do not carry a reqId')
        page.wait_for_selector('dialog[open] video', timeout=5000)
        check(True, 'scanner reopened for the next record')
        page.screenshot(path=os.path.join(SHOTS, '14-scan-added.png'))
        tb = page.locator('#toast').bounding_box()
        check(tb['y'] < 70, 'the "Added" pop-up shows at the top of the screen, not over the list (y=%d)' % tb['y'])
        xb = page.locator('dialog[open] [aria-label=Close]').bounding_box()
        check(tb['x'] + tb['width'] <= xb['x'] or tb['y'] + tb['height'] <= xb['y'], 'and stays clear of the ✕ button')
        check(page.evaluate("document.getElementById('toast').textContent.includes('Undo') || document.getElementById('toast').textContent.toLowerCase().includes('undo')"), 'Undo is still offered')
        page.click('#toast .toast-btn')
        page.wait_for_selector('#toast.show:has-text("Removed")')
        check(not [r for r in base.DB['records'] if r['title'] == 'Leviathan'], 'Undo (reachable over the scanner) removed it')
        page.click('dialog[open] [aria-label=Close]')
        check(page.evaluate("!document.querySelector('dialog video') || !document.querySelector('dialog video').srcObject"), 'camera stopped when scanner closed')

        # Quick-add from search results, duplicate guard
        page.click('.seg-btn:has-text("Search")')
        page.fill('input[type=search]', 'tool')
        page.click('form button[type=submit]')
        page.wait_for_selector('.result .r-add')
        page.click('.result:has-text("Lateralus")')
        page.wait_for_selector('#toast.show:has-text("Already in your crate")')
        check(True, 'quick-add warns when you already own the pressing')
        page.wait_for_timeout(5300)
        check(page.evaluate("document.getElementById('toast').classList.contains('show')"), 'a pop-up with a button stays long enough to tap it (still there at 5.3s)')
        page.wait_for_timeout(1200)
        check(not page.evaluate("document.getElementById('toast').classList.contains('show')"), 'and is gone by about 6s (was 10s)')
        page.click('.result:has-text("Lateralus")')
        page.wait_for_selector('#toast.show:has-text("Already in your crate")')
        page.click('#toast span')
        page.wait_for_timeout(350)
        check(not page.evaluate("document.getElementById('toast').classList.contains('show')"), 'tapping the pop-up message dismisses it right away')
        check(len([r for r in base.DB['records'] if r['title'] == 'Lateralus']) == 1, '…without pressing its button (no duplicate added)')
        page.click('.switch')

        # ---- Camera handling on a (simulated) multi-lens phone: lens choice, autofocus, zoom, light, lens switch
        print('scanner camera')
        page.click('.switch')  # quick-add off for this part
        cam_ctx = browser.new_context(service_workers='block', viewport={'width': 390, 'height': 844}, permissions=['camera'])
        cam_ctx.add_init_script("""if (!sessionStorage.getItem('vv.i')) { sessionStorage.setItem('vv.i','1'); localStorage.setItem('vv.code', JSON.stringify('%s')); localStorage.setItem('vv.me', JSON.stringify('Mat')); localStorage.setItem('vv.addMethod', JSON.stringify('scan')); }
          window.__camReq = []; window.__constraints = [];
          const md = navigator.mediaDevices, realGUM = md.getUserMedia.bind(md);
          md.enumerateDevices = async () => [
            { kind: 'videoinput', deviceId: 'ultra', label: 'camera2 2, facing back (ultra wide)' },
            { kind: 'videoinput', deviceId: 'main', label: 'camera2 0, facing back' },
            { kind: 'videoinput', deviceId: 'selfie', label: 'camera2 1, facing front' }];
          md.getUserMedia = async (c) => { const id = c && c.video && c.video.deviceId && c.video.deviceId.exact; window.__camReq.push(id || 'default');
            const s = await realGUM({ audio: false, video: true }); const t = s.getVideoTracks()[0]; t.__id = id || 'default';
            t.getSettings = () => ({ deviceId: t.__id === 'default' ? 'ultra' : t.__id });
            t.getCapabilities = () => ({ focusMode: ['continuous', 'single-shot'], zoom: { min: 1, max: 8, step: 0.1 }, torch: true });
            t.applyConstraints = async (x) => { window.__constraints.push(JSON.stringify(x)); };
            return s; };""" % CODE)
        cp = cam_ctx.new_page()
        cp.on('pageerror', lambda e: errors.append(str(e)))
        cp.route('**/config.js*', lambda r: r.fulfill(content_type='application/javascript', body="window.VV_CONFIG={API_URL:'%s'};" % API))
        cp.route(API, lambda r: r.fulfill(content_type='application/json', body=json.dumps(handle(json.loads(r.request.post_data)))))
        cp.route('https://img.test/**', lambda r: r.fulfill(content_type='image/svg+xml', body=base.cover_svg(r.request.url)))
        # Keep the barcode reader from loading here, so the scanner stays open while the camera controls are tested
        # (decoding with the new camera setup is covered by the quick-add scan above).
        cp.route('**/vendor/zxing.min.js*', lambda r: r.abort())
        cp.goto(url); cp.wait_for_selector('.card')
        cp.click('#tabs >> text=+ Add'); cp.click('text=Open camera')
        cp.wait_for_selector('.scan-controls button:has-text("Switch lens")', timeout=8000)
        req = cp.evaluate('window.__camReq')
        check(req[-1] == 'main', 'picks the main rear lens over the ultra-wide the browser handed out (%s)' % ' → '.join(req))
        cons = ' '.join(cp.evaluate('window.__constraints'))
        check('"focusMode":"continuous"' in cons, 'asks for continuous autofocus')
        check('"zoom":2' in cons, 'starts at 2x zoom so you can hold the record farther back')
        check('(1/2)' in cp.inner_text('.scan-controls'), 'front camera excluded; 2 rear lenses to switch between')
        check(cp.locator('.scan-controls button:has-text("Light")').count() == 1 and 'Zoom 2.0' in cp.inner_text('.scan-controls'), 'light button and zoom slider shown when the phone supports them')
        cp.screenshot(path=os.path.join(SHOTS, '13b-scanner-controls.png'))
        vb = cp.locator('dialog video').bounding_box()
        cp.mouse.click(vb['x'] + vb['width'] * 0.3, vb['y'] + vb['height'] * 0.5)
        cp.wait_for_timeout(200)
        check('pointsOfInterest' in ' '.join(cp.evaluate('window.__constraints')), 'tapping the picture refocuses there')
        cp.click('.scan-controls button:has-text("Switch lens")')
        cp.wait_for_timeout(800)
        check(cp.evaluate('window.__camReq').pop() == 'ultra' and cp.evaluate("JSON.parse(localStorage.getItem('vv.scanCam'))") == 'ultra', 'Switch lens moves to the other lens and remembers it')
        cp.click('dialog[open] [aria-label=Close]')
        check(cp.evaluate("!document.querySelector('dialog video') || !document.querySelector('dialog video').srcObject"), 'camera released when the scanner closes')
        cp.click('text=Open camera')
        cp.wait_for_selector('.scan-controls button:has-text("Switch lens")', timeout=8000)
        live = cp.evaluate("document.querySelector('dialog video').srcObject.getVideoTracks()[0].getSettings().deviceId")
        check(live == 'ultra' and '(2/2)' in cp.inner_text('.scan-controls'), 'the remembered lens is used next time (live: %s)' % live)
        cam_ctx.close()
        page.click('.switch')

        # ---- Discogs collection import
        print('discogs import')
        page.click('.seg-btn:has-text("Import")')
        page.fill('input[aria-label="Discogs username"]', 'chrisdigs')
        page.click('text=Load collection')
        page.wait_for_selector('.review-row', timeout=10000)
        check(page.locator('.review-row').count() == 3, 'both collection pages loaded (3 vinyl)')
        check('1 CDs/tapes skipped' in page.inner_text('.review-head'), 'non-vinyl count reported')
        check(page.locator('.review-row.off:has-text("Lateralus")').count() == 1, 'record already owned is unchecked')
        page.screenshot(path=os.path.join(SHOTS, '15-discogs-review.png'), full_page=True)
        page.fill('input[aria-label="Shelf for imported records"]', 'Crate D')
        page.click('.review-actions button.primary')
        page.wait_for_selector('#toast.show:has-text("Imported 2")')
        imported = [r for r in base.DB['records'] if r['title'] in ('Rumours', 'Remain In Light') and r['owner'] == 'Mat']
        check(len(imported) == 2 and all(r['shelf'] == 'Crate D' for r in imported), 'imported 2 with shelf applied')
        check(any(r['mediaGrade'] == 'VG+' for r in imported), 'Discogs condition grades carried over')
        page.wait_for_selector('#bulkBar:not([hidden])')
        page.screenshot(path=os.path.join(SHOTS, '16-bulk-bar.png'))
        page.wait_for_selector('#toast.show:has-text("Done. 2 updated")', timeout=20000)
        check(all(r['estValue'] == 42.0 for r in imported), 'background update filled values')

        # ---- CSV import (Discogs export format + plain rows), matching, review choice
        print('csv import')
        page.click('#tabs >> text=+ Add')
        page.click('.chip:has-text("list / CSV")')
        csv_text = ('Catalog#,Artist,Title,Label,Format,Rating,Released,release_id,CollectionFolder,Date Added,Collection Media Condition,Collection Sleeve Condition,Collection Notes\n'
                    'SHVL 804,Pink Floyd,The Wall,Harvest,"2xLP, Album",,1979,12345,Uncategorized,2020-01-01,Very Good Plus (VG+),Good Plus (G+),"Dad\'s copy, worn"\n'
                    ',Radiohead,OK Computer,,,,1997,,,,,,\n'
                    ',Nobody Known,Mystery Tape,,,,,,,,,,\n')
        page.fill('textarea[aria-label="Paste your list"]', csv_text)
        page.click('text=Use pasted list')
        page.wait_for_selector('.review-row')
        check(page.locator('.review-row').count() == 3, 'CSV parsed (quoted commas handled)')
        check('Discogs release #12345' in page.inner_text('.review-list'), 'release_id column used directly')
        page.click('text=Match with Discogs')
        page.wait_for_selector('.match-select', timeout=15000)
        page.wait_for_selector('.progress', state='detached', timeout=20000)
        check('No Discogs match' in page.inner_text('.review-list'), 'unmatched row falls back to as-typed')
        page.select_option('.match-select', '1')
        page.screenshot(path=os.path.join(SHOTS, '17-csv-review.png'), full_page=True)
        page.click('.review-actions button.primary')
        page.wait_for_selector('#toast.show:has-text("Imported 3")')
        wall = next(r for r in base.DB['records'] if r['title'] == 'The Wall')
        check(wall['shelf'] == '', 'Discogs CollectionFolder is not used as a shelf')
        check(wall['mediaGrade'] == 'VG+' and wall['sleeveGrade'] == 'G+' and wall['notes'] == "Dad's copy, worn" and wall['discogsId'] == '12345', 'Discogs export fields mapped (grades, notes, id)')
        okc = next((r for r in base.DB['records'] if r['title'].startswith('OK Computer')), None)
        check(okc is not None and okc['title'] == 'OK Computer (Reissue)' and okc['discogsId'] == '850', 'picked alternate match was used')
        check(any(r['title'] == 'Mystery Tape' and not r['discogsId'] for r in base.DB['records']), 'unmatched row imported as typed')
        check(len(base.DB['records']) == start + 5, 'record count adds up (2 Discogs + 3 CSV)')
        page.wait_for_selector('#toast.show:has-text("Done.")', timeout=20000)

        # ---- the same batch imported twice is only added once (1.13.2)
        print('repeated batch')
        before = len(base.DB['records'])
        page.evaluate("importRows({ shelf: '', rows: [{ include: true, pick: -1, rec: { artist: 'Twice', title: 'Sent' } }] }); 0")
        page.wait_for_selector('#toast.show:has-text("Imported 1 record")')
        page.evaluate("importRows({ shelf: '', rows: [{ include: true, pick: -1, rec: { artist: 'Twice', title: 'Sent' } }] }); 0")
        page.wait_for_selector('#toast.show:has-text("1 were already in your collection")')
        check('Imported 0 records' in page.inner_text('#toast'), 'repeat says nothing new was imported')
        check(len(base.DB['records']) == before + 1, 'repeated batch not written twice')
        check(page.evaluate("state.records.filter(function (r) { return r.title === 'Sent'; }).length") == 1, 'app shows one copy')

        # ---- More menu
        page.click('.more-btn')
        page.wait_for_selector('.menu-item:has-text("Fill in missing details")')
        page.screenshot(path=os.path.join(SHOTS, '18-more.png'))
        check(True, 'More menu lists bulk actions')
        page.click('dialog[open] [aria-label=Close]')

        # light theme check of add screen
        page.click('#themeBtn')
        page.click('.theme-card:has-text("Classic Light")')
        page.click('dialog[open] [aria-label=Close]')
        page.click('#tabs >> text=+ Add')
        page.click('.seg-btn:has-text("Search")')
        page.screenshot(path=os.path.join(SHOTS, '19-add-light.png'))
        ctx.close()
        browser.close()
    srv.shutdown()
    check(not errors, 'no page errors' + ('' if not errors else ': ' + '; '.join(errors[:5])))
    print('\n%s' % ('ALL PASSED' if not failures else '%d FAILED' % len(failures)))
    sys.exit(1 if failures else 0)


if __name__ == '__main__':
    main()
