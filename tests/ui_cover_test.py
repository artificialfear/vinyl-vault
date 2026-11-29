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

ROOT, API, CODE = base.ROOT, base.API, base.CODE
SHOTS = os.path.join(base.SHOTS, 'covers')
os.makedirs(SHOTS, exist_ok=True)
PHOTO = '/tmp/vv-photo.jpg'
UPLOADS = []


def make_photo():
    # Landscape "photo": left half red, right half blue.
    im = Image.new('RGB', (1600, 1000), (220, 30, 30))
    im.paste((30, 60, 220), (800, 0, 1600, 1000))
    im.save(PHOTO, quality=92)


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
        ctx = browser.new_context(viewport={'width': 390, 'height': 844})
        ctx.add_init_script("if (!sessionStorage.getItem('i')) { sessionStorage.setItem('i','1'); localStorage.setItem('vv.code', JSON.stringify('%s')); localStorage.setItem('vv.me', JSON.stringify('Mat')); localStorage.setItem('vv.addMethod', JSON.stringify('search')); }" % CODE)
        page = ctx.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.route('**/config.js*', lambda r: r.fulfill(content_type='application/javascript', body="window.VV_CONFIG={API_URL:'%s'};" % API))
        page.route(API, lambda r: r.fulfill(content_type='application/json', body=json.dumps(handle(json.loads(r.request.post_data)))))
        page.route('https://img.test/**', lambda r: r.fulfill(content_type='image/svg+xml', body=base.cover_svg(r.request.url)))
        page.goto(url)
        page.wait_for_selector('.card')

        print('add a record by hand with a photo')
        page.click('#tabs >> text=+ Add')
        page.click('text=Enter manually')
        page.wait_for_selector('.cover-edit')
        check(page.inner_text('.cover-edit') .find('Add photo') >= 0, 'form offers "Add photo"')
        page.set_input_files('.cover-edit input[type=file]', PHOTO)
        page.wait_for_selector('.cropper:not([hidden])')
        page.wait_for_timeout(200)
        page.fill('input[name=artist]', 'Garage Kings')
        page.fill('input[name=title]', 'Live at the VFW')
        page.screenshot(path=os.path.join(SHOTS, '01-cropper.png'))
        check(len(UPLOADS) == 0, 'nothing uploads just from picking a photo')
        page.click('dialog form button[type=submit]')
        page.wait_for_selector('#toast.show:has-text("Added")')
        up = UPLOADS[-1]
        check(up['mime'] == 'image/jpeg' and up['size'] == (900, 900), 'uploads a 900×900 JPEG (%s, %s)' % (up['size'], up['mime']))
        check(up['bytes'] < 1_400_000, 'upload is small (%d KB)' % (up['bytes'] // 1024))
        check(color_at(up['img'], .2, .5) == 'red' and color_at(up['img'], .8, .5) == 'blue', 'default crop is the centered square of the photo')
        rec = next(r for r in base.DB['records'] if r['title'] == 'Live at the VFW')
        check(rec['coverUrl'] == 'https://img.test/upload-1.svg', 'record saved with the uploaded photo URL')
        page.click('dialog [aria-label=Close]')
        check(page.locator('.card:has-text("Live at the VFW") img[src="https://img.test/upload-1.svg"]').count() == 1, 'card shows the new cover')

        print('rotate + drag + zoom')
        page.click('.card:has-text("Live at the VFW")')
        page.click('dialog >> text=Edit')
        page.set_input_files('.cover-edit input[type=file]', PHOTO)
        page.wait_for_selector('.cropper:not([hidden])')
        page.click('.crop-tools >> text=Rotate')
        page.wait_for_timeout(100)
        page.click('dialog form button[type=submit]')
        page.wait_for_selector('#toast.show:has-text("Saved")')
        rot = UPLOADS[-1]['img']
        check(color_at(rot, .5, .2) == 'red' and color_at(rot, .5, .8) == 'blue', 'rotate turns the photo a quarter turn clockwise')
        page.click('dialog [aria-label=Close]')
        # drag right so the left (red) side fills more of the square; zoom in
        page.click('.card:has-text("Live at the VFW")'); page.click('dialog >> text=Edit')
        page.set_input_files('.cover-edit input[type=file]', PHOTO)
        page.wait_for_selector('.cropper:not([hidden])'); page.wait_for_timeout(100)
        page.locator('.crop-canvas').scroll_into_view_if_needed()
        bb = page.locator('.crop-canvas').bounding_box()
        page.mouse.move(bb['x'] + bb['width'] / 2, bb['y'] + bb['height'] / 2); page.mouse.down()
        page.mouse.move(bb['x'] + bb['width'] * .95, bb['y'] + bb['height'] / 2, steps=6); page.mouse.up()
        page.click('dialog form button[type=submit]')
        page.wait_for_selector('#toast.show:has-text("Saved")')
        dragged = UPLOADS[-1]['img']
        check(color_at(dragged, .7, .5) == 'red', 'dragging repositions the crop (more of the left side)')
        page.click('dialog [aria-label=Close]')

        print('cancel and remove')
        n = len(UPLOADS)
        page.click('.card:has-text("Live at the VFW")'); page.click('dialog >> text=Edit')
        page.set_input_files('.cover-edit input[type=file]', PHOTO)
        page.wait_for_selector('.cropper:not([hidden])')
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
        page.wait_for_selector('.cropper:not([hidden])')
        check(True, '"Add cover photo" opens the camera/photo chooser right away')
        page.screenshot(path=os.path.join(SHOTS, '02-shortcut-cropper.png'))
        page.click('dialog form button[type=submit]')
        page.wait_for_selector('#toast.show:has-text("Saved")')
        rec = next(r for r in base.DB['records'] if r['title'] == 'Basement Tapes')
        check(rec['coverUrl'].startswith('https://img.test/upload-'), 'cover saved on the existing record')
        check(page.locator('dialog >> text=Add cover photo').count() == 0, 'shortcut disappears once the record has a cover')
        page.screenshot(path=os.path.join(SHOTS, '03-detail-after.png'))
        ctx.close()
        browser.close()
    srv.shutdown()
    check(not errors, 'no page errors' + ('' if not errors else ': ' + '; '.join(errors[:5])))
    print('\n%s' % ('ALL PASSED' if not failures else '%d FAILED' % len(failures)))
    sys.exit(1 if failures else 0)


if __name__ == '__main__':
    main()
