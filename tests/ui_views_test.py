"""UI test for 1.6.0: compact toolbar + Filter & sort sheet, the four collection views
(Crate Flip, Cover Wall, Coverflow, Timeline), and the Spin tab (picker, Year in Wax, Family overlap).
Run: python3 tests/ui_views_test.py
"""
import copy, datetime, functools, http.server, json, os, sys, threading
from playwright.sync_api import sync_playwright

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ui_test as base

ROOT, API, CODE = base.ROOT, base.API, base.CODE
SHOTS = os.path.join(base.SHOTS, 'views')
os.makedirs(SHOTS, exist_ok=True)
YEAR = datetime.date.today().year

EXTRA = [('Fleetwood Mac', 'Tusk', '1979', 'Warner Bros.'), ('Talking Heads', 'Remain in Light', '1980', 'Sire'), ('Prince', 'Purple Rain', '1984', 'Warner Bros.'),
         ('Radiohead', 'OK Computer', '1997', 'Parlophone'), ('Mastodon', 'Leviathan', '2004', 'Relapse'), ('Gojira', 'Fortitude', '2021', 'Roadrunner'),
         ('Ghost', 'Impera', '2022', 'Loma Vista'), ('Miles Davis', 'Kind of Blue', '1959', 'Columbia'), ('The Beatles', 'Abbey Road', '1969', 'Apple'),
         ('Mystery', 'Unknown Year', '', '')]


def seed():
    base.DB.clear(); base.DB.update(copy.deepcopy(base.PRISTINE))
    for i, (a, t, y, l) in enumerate(EXTRA):
        base.DB['records'].append(base.rec('Mat', a, t, y, label=l, spins=i % 3, mediaGrade='VG+',
                                           lastPlayed='' if i % 2 else '2026-01-0%dT10:00:00.000Z' % (i % 9 + 1)))
    base.DB['records'].append(base.rec('Chris', 'Prince', 'Purple Rain', '1984', label='Warner Bros.'))
    base.DB['records'].append(base.rec('Chris', 'Pink Floyd', 'Animals', '1977'))


def handle(body):
    if body.get('code') == CODE and body.get('action') == 'myPlays':
        mat = {r['title']: r['id'] for r in base.DB['records'] if r['owner'] == 'Mat'}
        plays = [{'recordId': mat['Lateralus'], 'playedAt': '%d-03-0%dT20:00:00.000Z' % (YEAR, d)} for d in range(1, 6)]
        plays += [{'recordId': mat['Meliora'], 'playedAt': '%d-07-12T20:00:00.000Z' % YEAR}, {'recordId': mat['Kind of Blue'], 'playedAt': '%d-03-20T21:00:00.000Z' % YEAR}]
        return {'ok': True, 'plays': plays}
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

    def new_page(browser, vp, theme='dark', reduced=False):
        ctx = browser.new_context(service_workers='block', viewport=vp, reduced_motion='reduce' if reduced else 'no-preference')
        ctx.add_init_script("""if (!sessionStorage.getItem('vv.init')) { sessionStorage.setItem('vv.init', '1');
          localStorage.setItem('vv.code', JSON.stringify('%s')); localStorage.setItem('vv.me', JSON.stringify('Mat')); localStorage.setItem('vv.theme', JSON.stringify('%s')); }
          (function () { var s = 7; Math.random = function () { s = (s * 16807) %% 2147483647; return (s - 1) / 2147483646; }; })();""" % (CODE, theme))
        page = ctx.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.route('**/config.js*', lambda r: r.fulfill(content_type='application/javascript', body="window.VV_CONFIG={API_URL:'%s'};" % API))
        page.route(API, lambda r: r.fulfill(content_type='application/json', body=json.dumps(handle(json.loads(r.request.post_data)))))
        page.route('https://img.test/**', lambda r: r.fulfill(content_type='image/svg+xml', body=base.cover_svg(r.request.url)))
        return ctx, page

    def front_title(page):
        return page.inner_text('.view-info .vi-title')

    with sync_playwright() as p:
        browser = p.chromium.launch(channel='chromium')
        for label, vp in (('mobile', {'width': 390, 'height': 844}), ('desktop', {'width': 1280, 'height': 900})):
            print(label)
            seed()
            ctx, page = new_page(browser, vp)
            page.goto(url)
            page.wait_for_selector('.card')
            n = page.locator('.card').count()
            check(n == 14, 'grid shows all 14 of Mat’s records')
            check(page.locator('.stat').count() == 2, 'two stats in one row')
            tb = page.locator('.toolbar.compact').bounding_box()
            check(tb['height'] < 60, 'toolbar is a single row (%dpx)' % tb['height'])
            page.screenshot(path=os.path.join(SHOTS, '%s-01-grid.png' % label))

            # Filter & sort sheet
            page.click('.filter-btn')
            page.fill('.sheet input[type=search]', 'ghost')
            check('2 of 14' in page.inner_text('.sheet'), 'sheet shows live match count')
            if label == 'mobile':
                page.screenshot(path=os.path.join(SHOTS, 'mobile-02-filter-sheet.png'))
            page.click('.sheet >> text=Done')
            check(page.locator('.card').count() == 2, 'search applied')
            check(page.inner_text('.filter-btn .badge') == '1', 'badge shows 1 active filter')
            page.click('.filter-chip')
            check(page.locator('.card').count() == 14, 'removing the chip clears the filter')

            # Crate Flip
            page.click('.view-btn[title="Crate"]')
            page.wait_for_selector('.flip-sleeve.front')
            first = front_title(page)
            check(first == 'Abbey Road', 'crate starts at the first record in sort order, "The" ignored (%s)' % first)
            page.wait_for_timeout(500)
            covered = page.evaluate("(() => { const b = document.querySelector('.filter-btn').getBoundingClientRect(); const el = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return !el.closest('.filter-btn'); })()")
            check(not covered, 'crate stack stays inside its box (toolbar not covered)')
            page.screenshot(path=os.path.join(SHOTS, '%s-03-crate.png' % label))
            page.click('.nav-bar .nav-arrow >> nth=1')
            page.wait_for_timeout(450)
            second = front_title(page)
            check(second != first, 'next arrow flips to the next record (%s)' % second)
            page.focus('.flip-grab')
            page.keyboard.press('ArrowDown'); page.wait_for_timeout(450)
            check('3 / 14' in page.inner_text('.view-info'), 'keyboard flips too')
            page.click('.flip-grab')
            page.wait_for_selector('dialog[open] .modal-head')
            here = page.inner_text('dialog .modal-head h2')
            page.click('dialog [aria-label=Close]')
            check(front_title(page) == here, 'tapping the front record opens it, and the position survives closing')

            # Beside the records: no flip zone, so a vertical swipe there scrolls the page (Mat, 2026-11-29)
            bbin = page.locator('.flip-bin').bounding_box()
            gx, gy = bbin['x'] + 12, bbin['y'] + bbin['height'] * 0.4
            gut = page.evaluate("([x, y]) => { const e = document.elementFromPoint(x, y); return { grab: !!e.closest('.flip-grab'), ta: getComputedStyle(e).touchAction }; }", [gx, gy])
            check(not gut['grab'] and gut['ta'] in ('auto', 'pan-y', 'manipulation'), 'the strip beside the crate lets the page scroll (touch-action %s)' % gut['ta'])
            check(page.evaluate("getComputedStyle(document.querySelector('.flip-grab')).touchAction") == 'pan-x', 'the records themselves still take the flip swipe')
            m0 = page.inner_text('.vi-meta')
            page.mouse.move(gx, gy); page.mouse.down(); page.mouse.move(gx, gy + 130, steps=6); page.mouse.up()
            page.wait_for_timeout(300)
            check(page.inner_text('.vi-meta') == m0, 'swiping beside the crate does not flip records')

            # Swipe direction: pull down = next, push up = previous
            bb = page.locator('.flip-grab').bounding_box()
            cx, cy = bb['x'] + bb['width'] / 2, bb['y'] + bb['height'] * 0.4
            start = page.inner_text('.vi-meta')
            page.mouse.move(cx, cy); page.mouse.down(); page.mouse.move(cx, cy + 60, steps=4); page.mouse.move(cx, cy + 130, steps=4); page.mouse.up()
            page.wait_for_timeout(450)
            after_down = page.inner_text('.vi-meta')
            check(after_down.startswith('4 / 14') and start.startswith('3 / 14'), 'swipe DOWN reveals the next record (%s → %s)' % (start.split(' ·')[0], after_down.split(' ·')[0]))
            check(not page.evaluate("document.getElementById('modal').open"), 'a swipe never opens the record')
            page.mouse.move(cx, cy + 130); page.mouse.down(); page.mouse.move(cx, cy + 60, steps=4); page.mouse.move(cx, cy, steps=4); page.mouse.up()
            page.wait_for_timeout(450)
            check(page.inner_text('.vi-meta').startswith('3 / 14'), 'swipe UP goes back')

            # A quick tap right after a flip opens the new front record in ONE tap (was: lost tap / flip back)
            for delay in (30, 90, 160):
                page.click('.nav-bar .nav-arrow >> nth=1')
                page.wait_for_timeout(delay)
                expected = page.inner_text('.view-info .vi-title')
                page.mouse.click(cx, cy)
                try:
                    page.wait_for_selector('dialog[open] .modal-head', timeout=1500)
                    got = page.inner_text('dialog .modal-head h2')
                except Exception:
                    got = None
                check(got == expected, 'tap %dms after flipping opens "%s" in one tap (got %s)' % (delay, expected, got))
                if got:
                    page.click('dialog [aria-label=Close]')
                    page.wait_for_timeout(200)

            check(page.locator('.view-btn').count() == 4, 'four views: Grid, Crate, Flow, Timeline (no Cover Wall)')
            sw = page.locator('.view-switch').bounding_box()
            check(page.evaluate("(() => { const s = document.querySelector('.view-switch'); return s.scrollWidth <= s.clientWidth + 1; })()"), 'all four view buttons fit without scrolling')

            # Coverflow
            page.click('.view-btn[title="Flow"]')
            page.wait_for_selector('.flow-item.front')
            page.wait_for_timeout(500)
            page.screenshot(path=os.path.join(SHOTS, '%s-05-flow.png' % label))
            before = front_title(page)
            # Side covers overlap like a fanned stack: click the visible right edge of the third one, like a person would.
            box = page.locator('.flow-item').nth(2).bounding_box()
            page.mouse.click(box['x'] + box['width'] - 8, box['y'] + box['height'] / 2)
            page.wait_for_timeout(500)
            check(front_title(page) != before, 'clicking a side cover brings it to the front')
            vis = page.evaluate("[...document.querySelectorAll('.flow-item')].every(e => { const r = e.getBoundingClientRect(); return r.width > 0; })")
            check(vis, 'flow items laid out')
            # Drag follows the finger, then settles; a fast flick carries further
            st = page.locator('.flow-stage').bounding_box()
            fx, fy = st['x'] + st['width'] / 2, st['y'] + st['height'] * 0.45
            S = page.evaluate("parseFloat(getComputedStyle(document.querySelector('.flow-stage')).getPropertyValue('--S'))")
            n0 = int(page.inner_text('.vi-meta').split(' / ')[0])
            front0 = page.evaluate("document.querySelector('.flow-item.front').style.transform")
            page.mouse.move(fx, fy); page.mouse.down()
            for k in range(1, 13):
                page.mouse.move(fx - S * 0.36 * 2 * k / 12, fy); page.wait_for_timeout(25)
            mid = page.evaluate("({ drag: document.querySelector('.flow-stage').classList.contains('dragging'), n: document.querySelectorAll('.flow-item').length })")
            page.wait_for_timeout(150)
            page.mouse.up(); page.wait_for_timeout(400)
            n1 = int(page.inner_text('.vi-meta').split(' / ')[0])
            check(mid['drag'], 'covers follow the finger while dragging (no waiting for the swipe to end)')
            check(n1 == n0 + 2, 'a slow two-cover drag lands exactly two records along (%d → %d)' % (n0, n1))
            check(not page.evaluate("document.getElementById('modal').open"), 'dragging never opens a record')
            page.mouse.move(fx, fy); page.mouse.down(); page.mouse.move(fx - S * 0.36, fy, steps=3); page.mouse.up(); page.wait_for_timeout(400)
            n2 = int(page.inner_text('.vi-meta').split(' / ')[0])
            check(n2 > n1 + 1, 'a quick one-cover flick glides further (%d → %d)' % (n1, n2))
            page.click('.nav-bar .nav-arrow >> nth=0'); page.wait_for_timeout(350)
            check(int(page.inner_text('.vi-meta').split(' / ')[0]) == n2 - 1, 'arrows still step one record')
            refl = page.evaluate("[...document.querySelectorAll('.flow-item')].filter(e => getComputedStyle(e).webkitBoxReflect && getComputedStyle(e).webkitBoxReflect !== 'none').length")
            check(0 < refl <= 5, 'reflections only on the covers near the middle (%d)' % refl)

            # Timeline
            page.click('.view-btn[title="Timeline"]')
            page.wait_for_selector('.tl-decade')
            heads = page.locator('.tl-decade-head span').all_inner_texts()
            ff = page.evaluate("getComputedStyle(document.querySelector('.tl-decade-head small')).fontFamily")
            check('Monoton' not in ff, 'decade counts use the readable UI font so "1 record" keeps its space (%s)' % ff.split(',')[0])
            check(heads[0] == '1950s' and 'Year unknown' in heads, 'timeline runs 1950s → … with undated at the end (%s)' % ', '.join(heads))
            check(page.locator('.tl-bar').count() == len(heads) - 1, 'one jump bar per decade')
            page.screenshot(path=os.path.join(SHOTS, '%s-06-timeline.png' % label), full_page=True)
            page.reload(); page.wait_for_selector('.tl-decade')
            check(True, 'chosen view is remembered after reload')

            # Spin tab: picker
            page.click('#tabs >> text=Spin')
            page.wait_for_selector('.pick-btn')
            page.click('.pick-btn')
            page.wait_for_selector('.pick-card', timeout=6000)
            picked = page.inner_text('.pick-card .pick-title')
            check(bool(picked), 'picker landed on "%s"' % picked)
            page.wait_for_timeout(400)
            page.screenshot(path=os.path.join(SHOTS, '%s-07-picker.png' % label))
            page.click('.pick-card .btn.primary')
            page.wait_for_selector('#nowPlaying[open]')
            check(picked in page.inner_text('#nowPlaying'), 'Play it opens Now Playing for the pick')
            page.locator('#nowPlaying .np-actions .btn').nth(0).click()

            # Year in Wax
            page.click('.spin-seg .seg-btn:has-text("Year in Wax")')
            page.click('text=▶ Play my Year in Wax')
            page.wait_for_selector('.wax-slide')
            total = page.locator('.wax-progress span').count()
            texts = []
            for i in range(total):
                texts.append(page.inner_text('.wax-slide'))
                if label == 'mobile' and i in (2, 3):
                    page.wait_for_timeout(500)
                    page.screenshot(path=os.path.join(SHOTS, 'mobile-08-wax-%d.png' % i))
                page.click('.wax-next')
                page.wait_for_timeout(120)
            joined = ' | '.join(texts)
            check('7' in texts[2] and 'Mar' in texts[2], 'spins slide: 7 plays, busiest month March')
            check('Lateralus' in joined and '5 spins' in joined, 'most played = Lateralus (5)')
            check('1950s' in joined or '2010s' in joined or '1970s' in joined, 'decade slide present')
            check('Kind of Blue (1959)' in joined, 'oldest record slide')
            check(not page.evaluate("document.getElementById('modal').open"), 'tapping past the last slide closes it')

            # Family overlap
            page.click('.spin-seg .seg-btn:has-text("Family overlap")')
            page.wait_for_selector('.venn')
            page.click('.overlap .chip:has-text("Chris")')
            mid = page.inner_text('.venn-mid b')
            check(mid == '2', 'both own 2 (Meliora + Purple Rain), got %s' % mid)
            check('Animals' in page.inner_text('.ov-section >> nth=1'), 'only-Chris strip lists Animals')
            page.screenshot(path=os.path.join(SHOTS, '%s-09-overlap.png' % label), full_page=True)

            # Family tab uses views too
            page.click('#tabs >> text=Family')
            page.click('.view-btn[title="Timeline"]')
            check(page.locator('.tl-cover .wall-owner').count() > 0, 'family timeline shows owner badges')
            ctx.close()

        # Theme spot checks
        for t in ('vhs', 'hifi', 'crate', 'mixtape', 'synthwave'):
            seed()
            ctx, page = new_page(browser, {'width': 390, 'height': 844}, theme=t)
            page.goto(url)
            page.wait_for_selector('.card')
            page.click('.view-btn[title="Crate"]')
            page.wait_for_timeout(900)
            page.screenshot(path=os.path.join(SHOTS, 'theme-%s-crate.png' % t))
            page.click('.view-btn[title="Flow"]')
            page.wait_for_timeout(700)
            page.screenshot(path=os.path.join(SHOTS, 'theme-%s-flow.png' % t))
            page.click('#tabs >> text=Spin')
            page.click('.spin-seg .seg-btn:has-text("Year in Wax")')
            page.click('text=▶ Play my Year in Wax')
            page.wait_for_selector('.wax-slide')
            page.click('.wax-next'); page.click('.wax-next'); page.wait_for_timeout(600)
            page.screenshot(path=os.path.join(SHOTS, 'theme-%s-wax.png' % t))
            ctx.close()
        check(True, 'theme screenshots captured')

        # Phone polish: no tap highlight, records/controls not text-selectable, Synthwave sky pinned to the screen
        seed()
        ctx, page = new_page(browser, {'width': 390, 'height': 844}, theme='synthwave')
        page.goto(url); page.wait_for_selector('.card')
        st = page.evaluate('''(() => { const c = getComputedStyle(document.querySelector('.card')); const fx = document.querySelector('.fx').getBoundingClientRect();
          return { tap: getComputedStyle(document.documentElement).webkitTapHighlightColor, cardTap: c.webkitTapHighlightColor, sel: c.userSelect || c.webkitUserSelect,
                   bodyAttach: getComputedStyle(document.body).backgroundAttachment, bodyBg: getComputedStyle(document.body).backgroundImage,
                   htmlBg: getComputedStyle(document.documentElement).backgroundColor, fxPos: getComputedStyle(document.querySelector('.fx')).position, fxTop: fx.top, fxBottom: fx.bottom, vh: innerHeight }; })()''')
        check(st['tap'] in ('rgba(0, 0, 0, 0)', 'transparent') and st['cardTap'] in ('rgba(0, 0, 0, 0)', 'transparent'), 'tap highlight off (%s)' % st['cardTap'])
        check(st['sel'] == 'none', 'record cards are not text-selectable')
        check(st['bodyBg'] == 'none' and st['fxPos'] == 'fixed', 'synthwave sky is on a screen-pinned layer, not a scrolling body background')
        check(st['fxTop'] < 0 and st['fxBottom'] > st['vh'], 'sky layer extends past both screen edges (rubber-band safe)')
        check(st['htmlBg'] == 'rgb(13, 2, 33)', 'page color under the sky is Synthwave purple, not black (%s)' % st['htmlBg'])
        page.mouse.wheel(0, 2500); page.wait_for_timeout(400)
        page.screenshot(path=os.path.join(SHOTS, 'synthwave-scrolled.png'))
        top_after = page.evaluate("document.querySelector('.fx').getBoundingClientRect().top")
        check(abs(top_after - st['fxTop']) < 1, 'sky stays put while the page scrolls')
        ctx.close()

        # A device that had Cover Wall saved falls back to Grid
        seed()
        ctx, page = new_page(browser, {'width': 390, 'height': 844})
        page.add_init_script("localStorage.setItem('vv.view.mine', JSON.stringify('wall'));")
        page.goto(url); page.wait_for_selector('.card')
        check(page.locator('.view-btn.active[title="Grid"]').count() == 1, 'saved "wall" view falls back to Grid')
        ctx.close()

        # Reduced motion: picker lands instantly
        seed()
        ctx, page = new_page(browser, {'width': 390, 'height': 844}, reduced=True)
        page.goto(url); page.wait_for_selector('.card')
        page.click('#tabs >> text=Spin'); page.click('.pick-btn')
        page.wait_for_selector('.pick-card', timeout=800)
        check(True, 'reduced motion: pick appears immediately')
        ctx.close()
        browser.close()
    srv.shutdown()
    check(not errors, 'no page errors' + ('' if not errors else ': ' + '; '.join(errors[:5])))
    print('\n%s' % ('ALL PASSED' if not failures else '%d FAILED' % len(failures)))
    sys.exit(1 if failures else 0)


if __name__ == '__main__':
    main()
