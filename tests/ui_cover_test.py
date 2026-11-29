"""UI test for 1.8.0 cover photos: pick → crop square (drag/zoom/rotate) → upload on save → saved URL used.
Checks the actual uploaded JPEG (size, crop, rotation), that Cancel never uploads, Remove clears the cover,
and the "Add cover photo" shortcut on records without a cover.
Run: python3 tests/ui_cover_test.py
"""
import base64, copy, functools, http.server, io, json, os, sys, threading
from PIL import Image
from playwright.sync_api import sync_playwright

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ui_test as base
from hard_photos import make_hard_photos

ROOT, API, CODE = base.ROOT, base.API, base.CODE
SHOTS = os.path.join(base.SHOTS, 'covers')
os.makedirs(SHOTS, exist_ok=True)
PHOTO = '/tmp/vv-photo.jpg'      # cover shot at an angle on a wood table
DIM = '/tmp/vv-photo-dim.jpg'     # same, dim with a yellow cast
BUSY = '/tmp/vv-photo-busy.jpg'   # no clear cover at all
TRUE_QUAD = [(430, 170), (1230, 250), (1170, 1050), (370, 990)]  # tl, tr, br, bl
UPLOADS = []


def make_photo():
    import numpy as np, random
    random.seed(3); np.random.seed(3)
    W, H = 1600, 1200
    # wood-ish table: brown with grain stripes + noise
    yy = np.arange(H)[:, None]
    grain = (np.sin(yy / 9.0 + np.sin(np.arange(W)[None, :] / 140.0) * 3) * 12).astype(np.float32)
    table = np.stack([150 + grain, 105 + grain * .8, 65 + grain * .6], -1) + np.random.normal(0, 6, (H, W, 3))
    # the cover (flat, 1000px): red left / blue right, with a light title box and some "lettering"
    cover = Image.new('RGB', (1000, 1000), (220, 30, 30))
    cover.paste((30, 60, 220), (500, 0, 1000, 1000))
    from PIL import ImageDraw
    d = ImageDraw.Draw(cover)
    d.rectangle((120, 100, 880, 260), fill=(240, 235, 220))
    for i in range(6):
        d.rectangle((160 + i * 120, 150, 230 + i * 120, 210), fill=(40, 40, 40))
    d.ellipse((380, 560, 620, 800), fill=(250, 200, 40))
    # perspective-map the flat cover into TRUE_QUAD
    def coeffs(dst, srcpts):
        A, B = [], []
        for (x, y), (X, Y) in zip(dst, srcpts):
            A.append([x, y, 1, 0, 0, 0, -X * x, -X * y]); B.append(X)
            A.append([0, 0, 0, x, y, 1, -Y * x, -Y * y]); B.append(Y)
        return np.linalg.solve(np.array(A, float), np.array(B, float)).tolist()
    c = coeffs(TRUE_QUAD, [(0, 0), (1000, 0), (1000, 1000), (0, 1000)])
    warped = cover.transform((W, H), Image.PERSPECTIVE, c, Image.BICUBIC)
    mask = Image.new('L', (W, H), 0); ImageDraw.Draw(mask).polygon(TRUE_QUAD, fill=255)
    photo = Image.fromarray(np.clip(table, 0, 255).astype('uint8'))
    photo.paste(warped, (0, 0), mask)
    photo.save(PHOTO, quality=90)
    a = np.asarray(photo).astype(np.float32) * 0.42 + np.array([18, 10, -4])
    Image.fromarray(np.clip(a, 0, 255).astype('uint8')).save(DIM, quality=90)
    busy = np.random.randint(0, 255, (H, W, 3)).astype('uint8')
    Image.fromarray(busy).filter(__import__('PIL.ImageFilter', fromlist=['x']).GaussianBlur(1.2)).save(BUSY, quality=85)


def handle(body):
    if body.get('code') == CODE and body.get('action') == 'uploadCover':
        raw = base64.b64decode(body['data'].split(',', 1)[1])
        img = Image.open(io.BytesIO(raw)).convert('RGB')
        UPLOADS.append({'mime': body['mime'], 'size': img.size, 'bytes': len(raw), 'img': img})
        return {'ok': True, 'url': 'https://img.test/upload-%d.svg' % len(UPLOADS)}
    if body.get('action') == 'update':
        r = next(x for x in base.DB['records'] if x['id'] == body['id'])
        r.update(body['record'])
        return {'ok': True, 'record': r}
    return base.handle(body)


def color_at(img, fx, fy):
    r, g, b = img.getpixel((int(img.width * fx), int(img.height * fy)))
    return 'red' if r > 150 and b < 120 else ('blue' if b > 150 and r < 120 else '?(%d,%d,%d)' % (r, g, b))


def main():
    make_photo()
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(base.Quiet, directory=ROOT))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = 'http://127.0.0.1:%d/' % srv.server_address[1]
    errors, failures = [], []

    def check(cond, msg):
        print(('  ✓ ' if cond else '  ✗ ') + msg)
        if not cond:
            failures.append(msg)

    with sync_playwright() as p:
        browser = p.chromium.launch(channel='chromium')
        base.DB.clear(); base.DB.update(copy.deepcopy(base.PRISTINE))
        base.DB['records'].append(base.rec('Mat', 'Local Band', 'Basement Tapes', '2019', coverUrl=''))
        ctx = browser.new_context(service_workers='block', viewport={'width': 390, 'height': 844})
        ctx.add_init_script("if (!sessionStorage.getItem('i')) { sessionStorage.setItem('i','1'); localStorage.setItem('vv.code', JSON.stringify('%s')); localStorage.setItem('vv.me', JSON.stringify('Mat')); localStorage.setItem('vv.addMethod', JSON.stringify('search')); }" % CODE)
        page = ctx.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.route('**/config.js*', lambda r: r.fulfill(content_type='application/javascript', body="window.VV_CONFIG={API_URL:'%s'};" % API))
        page.route(API, lambda r: r.fulfill(content_type='application/json', body=json.dumps(handle(json.loads(r.request.post_data)))))
        page.route('https://img.test/**', lambda r: r.fulfill(content_type='image/svg+xml', body=base.cover_svg(r.request.url)))
        page.goto(url)
        page.wait_for_selector('.card')

        print('add a record by hand with a photo (auto-detect + straighten)')
        page.click('#tabs >> text=+ Add')
        page.click('text=Enter manually')
        page.wait_for_selector('.cover-edit')
        check('Add photo' in page.inner_text('.cover-edit'), 'form offers "Add photo"')
        page.set_input_files('.cover-edit input[type=file]:not(.cam-input)', PHOTO)
        page.wait_for_selector('.corner-editor:not([hidden])')
        page.wait_for_function("window.__vvCover && window.__vvCover._debug().quad")
        page.wait_for_timeout(300)
        dbg = page.evaluate('window.__vvCover._debug()')
        sx, sy = dbg['size'][0] / 1600, dbg['size'][1] / 1200
        errs = [((q['x'] / sx - t[0]) ** 2 + (q['y'] / sy - t[1]) ** 2) ** .5 for q, t in zip(dbg['quad'], TRUE_QUAD)]
        check(dbg['detected'] and max(errs) < 40, 'found the cover corners on a wood table (worst corner off by %dpx of 1600)' % max(errs))
        check('Found the cover' in page.inner_text('.corner-status'), 'tells you it found the cover')
        page.fill('input[name=artist]', 'Garage Kings')
        page.fill('input[name=title]', 'Live at the VFW')
        page.locator('.corner-stage').scroll_into_view_if_needed()
        page.screenshot(path=os.path.join(SHOTS, '01-corners.png'))
        check(len(UPLOADS) == 0, 'nothing uploads just from picking a photo')
        page.click('dialog form button[type=submit]')
        page.wait_for_selector('#toast.show:has-text("Added")')
        up = UPLOADS[-1]
        check(up['mime'] == 'image/jpeg' and up['size'] == (900, 900), 'uploads a 900×900 JPEG (%s)' % (up['size'],))
        check(up['bytes'] < 1_400_000, 'upload is small (%d KB)' % (up['bytes'] // 1024))
        im = up['img']
        check(all(color_at(im, fx, fy) == 'red' for fx, fy in ((.04, .5), (.04, .96), (.3, .96))) and all(color_at(im, fx, fy) == 'blue' for fx, fy in ((.96, .5), (.96, .96), (.7, .96))),
              'straightened: cover fills the square edge to edge, no table showing, red left / blue right')
        check(color_at(im, .5, .19) not in ('red', 'blue'), 'title box lands near the top, where it is on the real cover')
        rec = next(r for r in base.DB['records'] if r['title'] == 'Live at the VFW')
        check(rec['coverUrl'] == 'https://img.test/upload-1.svg', 'record saved with the uploaded photo URL')
        page.click('dialog [aria-label=Close]')
        check(page.locator('.card:has-text("Live at the VFW") img[src="https://img.test/upload-1.svg"]').count() == 1, 'card shows the new cover')

        print('rotate, drag a corner (with magnifier), whole photo')
        page.click('.card:has-text("Live at the VFW")'); page.click('dialog >> text=Edit')
        page.set_input_files('.cover-edit input[type=file]:not(.cam-input)', PHOTO)
        page.wait_for_function("window.__vvCover._debug().quad")
        page.click('.corner-tools >> text=Rotate')
        page.click('dialog form button[type=submit]')
        page.wait_for_selector('#toast.show:has-text("Saved")')
        rot = UPLOADS[-1]['img']
        check(color_at(rot, .5, .06) == 'red' and color_at(rot, .5, .94) == 'blue', 'Rotate turns the result a quarter turn clockwise')
        page.click('dialog [aria-label=Close]')
        page.click('.card:has-text("Live at the VFW")'); page.click('dialog >> text=Edit')
        page.set_input_files('.cover-edit input[type=file]:not(.cam-input)', PHOTO)
        page.wait_for_function("window.__vvCover._debug().quad"); page.wait_for_timeout(200)
        page.locator('.corner-stage').scroll_into_view_if_needed()
        bb = page.locator('.corner-stage').bounding_box()
        q0 = page.evaluate('window.__vvCover._debug().quad[0]'); size = page.evaluate('window.__vvCover._debug().size')
        k = bb['width'] / size[0]
        hx, hy = bb['x'] + q0['x'] * k, bb['y'] + q0['y'] * k
        page.mouse.move(hx, hy); page.mouse.down(); page.mouse.move(hx + 40, hy + 30, steps=5)
        page.screenshot(path=os.path.join(SHOTS, '02-magnifier.png'))
        page.mouse.move(hx + 80, hy + 60, steps=5); page.mouse.up()
        q1 = page.evaluate('window.__vvCover._debug().quad[0]')
        check(q1['x'] > q0['x'] + 50 and q1['y'] > q0['y'] + 30, 'dragging the top-left handle moves that corner')
        page.click('.corner-tools >> text=Whole photo')
        dq = page.evaluate('window.__vvCover._debug()')
        check(dq['quad'][0] == {'x': 0, 'y': 0} and dq['quad'][2] == {'x': dq['size'][0], 'y': dq['size'][1]}, 'Whole photo resets the corners to the full picture')
        page.click('.corner-tools >> text=Auto-detect')
        check(page.evaluate('window.__vvCover._debug().detected'), 'Auto-detect finds it again')
        page.click('dialog form .actions >> text=Cancel')

        print('enhance')
        page.click('.card:has-text("Live at the VFW")'); page.click('dialog >> text=Edit')
        page.set_input_files('.cover-edit input[type=file]:not(.cam-input)', DIM)
        page.wait_for_function("window.__vvCover._debug().quad"); page.wait_for_timeout(200)
        check(page.evaluate('window.__vvCover._debug().detected'), 'still finds the cover in a dim, yellow-tinted photo')
        check(page.is_checked('.corner-tools input[type=checkbox]'), 'Enhance is on by default')
        page.click('dialog form button[type=submit]'); page.wait_for_selector('#toast.show:has-text("Saved")')
        on = UPLOADS[-1]['img']
        page.click('dialog [aria-label=Close]')
        page.click('.card:has-text("Live at the VFW")'); page.click('dialog >> text=Edit')
        page.set_input_files('.cover-edit input[type=file]:not(.cam-input)', DIM)
        page.wait_for_function("window.__vvCover._debug().quad")
        page.click('.corner-tools .switch')
        page.click('dialog form button[type=submit]'); page.wait_for_selector('#toast.show:has-text("Saved")')
        off = UPLOADS[-1]['img']
        page.click('dialog [aria-label=Close]')
        from PIL import ImageStat
        mon, moff = ImageStat.Stat(on).mean, ImageStat.Stat(off).mean
        check(sum(mon) > sum(moff) * 1.35, 'Enhance brightens a dim photo (avg %d vs %d)' % (sum(mon) / 3, sum(moff) / 3))
        box_on = on.crop((300, 140, 600, 200)); box_off = off.crop((300, 140, 600, 200))
        r_off, g_off, b_off = ImageStat.Stat(off.crop((300, 96, 600, 122))).mean
        r_on, g_on, b_on = ImageStat.Stat(on.crop((300, 96, 600, 122))).mean  # clean paper above the lettering
        check(b_on > 150 and abs(r_on - b_on) < 45, 'Enhance removes the yellow cast (title paper %d,%d,%d → %d,%d,%d)' % (r_off, g_off, b_off, r_on, g_on, b_on))
        check(page.evaluate("JSON.parse(localStorage.getItem('vv.enhance'))") is False, 'your Enhance choice is remembered')
        page.evaluate("localStorage.setItem('vv.enhance', 'true')")

        print('detector accuracy on harder photos')
        for path, truth in make_hard_photos().items():
            data = base64.b64encode(open(path, 'rb').read()).decode()
            res = page.evaluate('''async (d) => { const im = new Image(); im.src = 'data:image/jpeg;base64,' + d; await im.decode();
              const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight; c.getContext('2d').drawImage(im, 0, 0);
              const t0 = performance.now(); const q = window.__vvDetect(c); return { q, ms: Math.round(performance.now() - t0) }; }''', data)
            name = os.path.basename(path)
            if truth is None:
                check(res['q'] is None, '%s: busy pattern → no guess rather than a wrong one (%d ms)' % (name, res['ms']))
            else:
                err = max(((q['x'] - t[0]) ** 2 + (q['y'] - t[1]) ** 2) ** .5 for q, t in zip(res['q'] or [{'x': -9e9, 'y': 0}] * 4, truth))
                check(res['q'] is not None and err < 25, '%s: found within %dpx (%d ms)' % (name, min(err, 9999), res['ms']))

        print('no clear cover')
        page.click('.card:has-text("Live at the VFW")'); page.click('dialog >> text=Edit')
        page.set_input_files('.cover-edit input[type=file]:not(.cam-input)', BUSY)
        page.wait_for_function("window.__vvCover._debug().quad"); page.wait_for_timeout(200)
        check(not page.evaluate('window.__vvCover._debug().detected') and 'Couldn' in page.inner_text('.corner-status'), 'busy photo: says so and offers a centered square to adjust')
        page.click('dialog form .actions >> text=Cancel')

        print('cancel and remove')
        n = len(UPLOADS)
        page.click('.card:has-text("Live at the VFW")'); page.click('dialog >> text=Edit')
        page.set_input_files('.cover-edit input[type=file]:not(.cam-input)', PHOTO)
        page.wait_for_selector('.corner-editor:not([hidden])')
        page.click('dialog form .actions >> text=Cancel')
        check(not page.evaluate("document.getElementById('modal').open"), 'form closed with Cancel')
        check(len(UPLOADS) == n, 'cancelling the form never uploads')
        page.click('.card:has-text("Live at the VFW")'); page.click('dialog >> text=Edit')
        page.click('.cover-edit >> text=Remove cover')
        page.click('dialog form button[type=submit]')
        page.wait_for_selector('#toast.show:has-text("Saved")')
        rec = next(r for r in base.DB['records'] if r['title'] == 'Live at the VFW')
        check(rec['coverUrl'] == '' and len(UPLOADS) == n, 'Remove cover clears it without uploading')
        page.click('dialog [aria-label=Close]')

        print('shortcut on records without a cover')
        page.click('.card:has-text("Basement Tapes")')
        with page.expect_file_chooser() as fc:
            page.click('dialog >> text=Add cover photo')
        fc.value.set_files(PHOTO)
        page.wait_for_selector('.corner-editor:not([hidden])')
        check(True, '"Add cover photo" opens the camera/photo chooser right away')
        page.wait_for_function("window.__vvCover._debug().quad")
        page.click('dialog form button[type=submit]')
        page.wait_for_selector('#toast.show:has-text("Saved")')
        rec = next(r for r in base.DB['records'] if r['title'] == 'Basement Tapes')
        check(rec['coverUrl'].startswith('https://img.test/upload-'), 'cover saved on the existing record')
        check(page.locator('dialog >> text=Add cover photo').count() == 0, 'shortcut disappears once the record has a cover')
        page.screenshot(path=os.path.join(SHOTS, '03-detail-after.png'))
        ctx.close()

        print('phone: Take photo opens the camera')
        base.DB['records'].append(base.rec('Mat', 'Local Band', 'Garage Demos', '2020', coverUrl=''))
        ctx = browser.new_context(service_workers='block', viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True)
        ctx.add_init_script("if (!sessionStorage.getItem('i')) { sessionStorage.setItem('i','1'); localStorage.setItem('vv.code', JSON.stringify('%s')); localStorage.setItem('vv.me', JSON.stringify('Mat')); localStorage.setItem('vv.addMethod', JSON.stringify('search')); }" % CODE)
        page = ctx.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.route('**/config.js*', lambda r: r.fulfill(content_type='application/javascript', body="window.VV_CONFIG={API_URL:'%s'};" % API))
        page.route(API, lambda r: r.fulfill(content_type='application/json', body=json.dumps(handle(json.loads(r.request.post_data)))))
        page.route('https://img.test/**', lambda r: r.fulfill(content_type='image/svg+xml', body=base.cover_svg(r.request.url)))
        page.goto(url)
        page.wait_for_selector('.card')
        page.click('#tabs >> text=+ Add')
        page.click('text=Enter manually')
        page.wait_for_selector('.cover-edit')
        txt = page.inner_text('.cover-edit')
        check('Take photo' in txt and 'Choose photo' in txt, 'phone form offers both "Take photo" and "Choose photo"')
        check(page.get_attribute('.cover-edit input.cam-input', 'capture') == 'environment', 'Take photo uses the rear camera (capture=environment)')
        check(page.get_attribute('.cover-edit input[type=file]:not(.cam-input)', 'capture') is None, 'Choose photo opens the library (no capture)')
        page.click('dialog [aria-label=Close]')
        page.click('#tabs >> text=My Crate')
        page.click('.card:has-text("Garage Demos")')
        page.evaluate("window.__picked = []; ['click'].forEach(() => { const o = HTMLInputElement.prototype.click; HTMLInputElement.prototype.click = function () { window.__picked.push(this.className); return o.call(this); }; })")
        with page.expect_file_chooser() as fc:
            page.click('dialog >> text=Add cover photo')
        fc.value.set_files(PHOTO)
        page.wait_for_selector('.corner-editor:not([hidden])')
        check(any('cam-input' in c for c in page.evaluate('window.__picked')), '"Add cover photo" on a phone opens the camera')
        check('Retake photo' in page.inner_text('.cover-edit'), 'buttons switch to "Retake photo" / "Choose another"')
        page.screenshot(path=os.path.join(SHOTS, '04-phone-buttons.png'))
        ctx.close()
        browser.close()
    srv.shutdown()
    check(not errors, 'no page errors' + ('' if not errors else ': ' + '; '.join(errors[:5])))
    print('\n%s' % ('ALL PASSED' if not failures else '%d FAILED' % len(failures)))
    sys.exit(1 if failures else 0)


if __name__ == '__main__':
    main()
