"""Theme test: picker switches themes, every theme renders the main screens and its Now Playing
screen without errors, the rolling counter works, and reduced motion turns effects off.
Screenshots land in tests/shots/themes/.
Run: python3 tests/ui_theme_test.py
"""
import copy, functools, http.server, json, os, sys, threading
from playwright.sync_api import sync_playwright

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ui_test as base

ROOT, API, CODE = base.ROOT, base.API, base.CODE
SHOTS = os.path.join(base.SHOTS, 'themes')
os.makedirs(SHOTS, exist_ok=True)
THEMES = ['vhs', 'hifi', 'crate', 'mixtape', 'synthwave', 'dark', 'light']
NP_SELECTOR = {'vhs': '.np-vhs', 'hifi': '.np-hifi', 'crate': '.np-turntable', 'mixtape': '.np-cassette', 'synthwave': '.np-synth', 'dark': '.np-turntable', 'light': '.np-turntable'}
SPIN_LABEL = {'vhs': '▶ PLAY', 'hifi': '▶ PLAY', 'crate': 'Drop the needle', 'mixtape': '▶ Press play', 'synthwave': '▶ PLAY', 'dark': '▶ Spin it', 'light': '▶ Spin it'}


def main():
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(base.Quiet, directory=ROOT))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = 'http://127.0.0.1:%d/' % srv.server_address[1]
    errors, failures = [], []

    def check(cond, msg):
        print(('  ✓ ' if cond else '  ✗ ') + msg)
        if not cond:
            failures.append(msg)

    def new_page(browser, vp, theme_id=None, reduced=False, last_count=None):
        ctx = browser.new_context(service_workers='block', viewport=vp, reduced_motion='reduce' if reduced else 'no-preference')
        init = "localStorage.setItem('vv.code', JSON.stringify('%s')); localStorage.setItem('vv.me', JSON.stringify('Mat'));" % CODE
        if theme_id:
            init += "if (!sessionStorage.getItem('vv.t')) { localStorage.setItem('vv.theme', JSON.stringify('%s')); sessionStorage.setItem('vv.t', '1'); }" % theme_id
        if last_count is not None:
            init += "if (!sessionStorage.getItem('vv.lc')) { localStorage.setItem('vv.lastCount', '%d'); sessionStorage.setItem('vv.lc', '1'); }" % last_count
        ctx.add_init_script(init)
        page = ctx.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.route('**/config.js*', lambda r: r.fulfill(content_type='application/javascript', body="window.VV_CONFIG={API_URL:'%s'};" % API))
        page.route(API, lambda r: r.fulfill(content_type='application/json', body=json.dumps(base.handle(json.loads(r.request.post_data)))))
        page.route('https://img.test/**', lambda r: r.fulfill(content_type='image/svg+xml', body=base.cover_svg(r.request.url)))
        return ctx, page

    with sync_playwright() as p:
        browser = p.chromium.launch(channel='chromium')

        # Picker
        print('picker')
        base.DB.clear(); base.DB.update(copy.deepcopy(base.PRISTINE))
        ctx, page = new_page(browser, {'width': 1280, 'height': 860})
        page.goto(url)
        page.wait_for_selector('.card')
        check(page.evaluate("[...document.styleSheets].some(s => /themes\\.css/.test(s.href || ''))"), 'themes.css is linked and loaded')
        check(page.evaluate("document.documentElement.dataset.theme") == 'synthwave', 'a device that never picked a theme gets Synthwave')
        check(page.evaluate("localStorage.getItem('vv.theme')") is None, 'the default is not saved, so a later default change would still apply')
        page.click('#themeBtn')
        page.wait_for_selector('.theme-card')
        check(page.locator('.theme-card').count() == 7, 'picker lists 7 themes')
        check(page.locator('.theme-card').first.inner_text().startswith('Synthwave') and '(default)' in page.locator('.theme-card').first.inner_text(), 'Synthwave listed first, marked (default)')
        page.screenshot(path=os.path.join(SHOTS, '00-picker-dark.png'))
        page.click('.theme-card:has-text("VHS Rental")')
        check(page.evaluate("document.documentElement.dataset.theme") == 'vhs', 'clicking a theme applies it live')
        check(page.evaluate("JSON.parse(localStorage.getItem('vv.theme'))") == 'vhs', 'choice saved on this device')
        page.wait_for_timeout(400)
        page.screenshot(path=os.path.join(SHOTS, '00-picker-vhs.png'))
        page.reload()
        page.wait_for_selector('.card')
        check(page.evaluate("document.documentElement.dataset.theme") == 'vhs', 'theme survives reload (no flash: set before CSS paints)')
        ctx.close()

        for t in THEMES:
            print(t)
            for label, vp in (('desktop', {'width': 1280, 'height': 860}), ('mobile', {'width': 390, 'height': 844})):
                base.DB.clear(); base.DB.update(copy.deepcopy(base.PRISTINE))
                ctx, page = new_page(browser, vp, t, last_count=1)
                page.goto(url)
                page.wait_for_selector('.card')
                page.wait_for_timeout(1700)  # let fonts load + counter roll
                if label == 'desktop':
                    pad = 4 if t in ('vhs', 'hifi', 'mixtape') else 0
                    expect = '4'.zfill(pad) if pad else '4'
                    check(page.inner_text('.stat-count .counter') == expect, 'counter shows %s' % expect)
                    fonts_ok = page.evaluate("document.fonts.status")
                    check(fonts_ok == 'loaded', 'fonts loaded')
                page.screenshot(path=os.path.join(SHOTS, '%s-%s-crate.png' % (t, label)), full_page=(label == 'mobile'))
                page.click('.card:has-text("Lateralus")')
                page.wait_for_selector('dialog[open] .tracklist')
                spin = page.locator('dialog .spin-btn')
                check(spin.inner_text() == SPIN_LABEL[t], 'spin button says "%s"' % SPIN_LABEL[t])
                if label == 'desktop':
                    page.screenshot(path=os.path.join(SHOTS, '%s-desktop-detail.png' % t))
                spin.click()
                page.wait_for_selector('#nowPlaying[open] ' + NP_SELECTOR[t])
                page.wait_for_timeout(2300)
                tm = page.inner_text('#nowPlaying .np-time')
                check(tm.endswith('0:00:02') or tm.endswith('0:00:03'), 'Now Playing timer running (%s)' % tm)
                page.screenshot(path=os.path.join(SHOTS, '%s-%s-nowplaying.png' % (t, label)))
                if label == 'desktop':
                    page.locator('#nowPlaying .np-actions .btn').nth(1).click()  # undo
                    page.wait_for_selector('#toast.show:has-text("Spin undone")')
                    check(not page.evaluate("document.getElementById('nowPlaying').open"), 'undo closes Now Playing')
                    page.click('#tabs >> text=Family')
                    page.wait_for_timeout(500)
                    page.screenshot(path=os.path.join(SHOTS, '%s-desktop-family.png' % t))
                    page.click('#tabs >> text=+ Add')
                    page.fill('input[type=search]', 'mastodon')
                    page.click('form button[type=submit]')
                    page.wait_for_selector('.result')
                    page.screenshot(path=os.path.join(SHOTS, '%s-desktop-add.png' % t))
                else:
                    page.locator('#nowPlaying .np-actions .btn').nth(0).click()
                ctx.close()

        # A device that already picked a theme keeps it
        base.DB.clear(); base.DB.update(copy.deepcopy(base.PRISTINE))
        ctx, page = new_page(browser, {'width': 390, 'height': 844}, 'crate')
        page.goto(url); page.wait_for_selector('.card')
        check(page.evaluate("document.documentElement.dataset.theme") == 'crate', 'existing theme choice is kept')
        ctx.close()

        # No glitch effects anywhere, in the themes that used to have them
        print('no glitch')
        for t in ('vhs', 'synthwave'):
            base.DB.clear(); base.DB.update(copy.deepcopy(base.PRISTINE))
            ctx, page = new_page(browser, {'width': 1280, 'height': 860}, t)
            page.goto(url); page.wait_for_selector('.card')
            page.evaluate('''window.__anims = []; document.addEventListener('animationstart', e => window.__anims.push(e.animationName), true);
              new MutationObserver(() => { if (document.body.classList.contains('glitching')) window.__anims.push('glitching-class'); }).observe(document.body, { attributes: true });''')
            page.click('#tabs >> text=Family'); page.click('#tabs >> text=Spin'); page.click('.spin-seg .seg-btn:has-text("Family overlap")')
            page.click('#tabs >> text=My Crate'); page.click('.view-btn[title="Crate"]'); page.click('.view-btn[title="Grid"]')
            page.click('.card:has-text("Lateralus")'); page.click('dialog .spin-btn'); page.wait_for_selector('#nowPlaying[open]')
            page.wait_for_timeout(500)
            bad = [a for a in page.evaluate('window.__anims') if 'glitch' in a]
            check(not bad, '%s: tapping around triggers no glitch (%s)' % (t, ', '.join(bad) or 'none'))
            ctx.close()

        # Empty crate state in each theme (mobile)
        print('empty states')
        for t in THEMES:
            base.DB.clear(); base.DB.update(copy.deepcopy(base.PRISTINE))
            base.DB['records'] = [r for r in base.DB['records'] if r['owner'] != 'Mat']
            ctx, page = new_page(browser, {'width': 390, 'height': 700}, t)
            page.goto(url)
            page.wait_for_selector('.empty.no-signal')
            page.wait_for_timeout(600)
            page.screenshot(path=os.path.join(SHOTS, '%s-empty.png' % t))
            ctx.close()
        check(True, 'empty states rendered for all themes')

        # Reduced motion
        print('reduced motion')
        base.DB.clear(); base.DB.update(copy.deepcopy(base.PRISTINE))
        ctx, page = new_page(browser, {'width': 1280, 'height': 860}, 'vhs', reduced=True, last_count=1)
        page.goto(url)
        page.wait_for_selector('.card')
        check(page.inner_text('.stat-count .counter') == '0004', 'counter jumps straight to value')
        check(page.evaluate("getComputedStyle(document.querySelector('.fx-noise')).display") == 'none', 'VHS noise off')
        page.click('#tabs >> text=Family')
        check(page.evaluate("getComputedStyle(document.querySelector('.fx-track')).display") == 'none', 'VHS tracking line off')
        ctx.close()
        browser.close()
    srv.shutdown()
    check(not errors, 'no page errors' + ('' if not errors else ': ' + '; '.join(errors[:5])))
    print('\n%s' % ('ALL PASSED' if not failures else '%d FAILED' % len(failures)))
    sys.exit(1 if failures else 0)


if __name__ == '__main__':
    main()
