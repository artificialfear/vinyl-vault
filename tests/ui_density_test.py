"""UI test for 1.10.0 grid sizes: Big / Small / List / Spines, pinch to switch, A–Z jump rail.
Run: python3 tests/ui_density_test.py
"""
import copy, functools, http.server, json, os, sys, threading
from playwright.sync_api import sync_playwright

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ui_test as base

ROOT, API, CODE = base.ROOT, base.API, base.CODE
SHOTS = os.path.join(base.SHOTS, 'density')
os.makedirs(SHOTS, exist_ok=True)

ARTISTS = ['ABBA', 'The Beatles', 'Beck', 'Cream', 'Devo', 'Eagles', 'Fleetwood Mac', 'Genesis', 'Heart', 'Journey',
           'Kansas', 'Led Zeppelin', 'Madonna', 'Nirvana', 'Oasis', 'Prince', 'Queen', 'Rush', 'Sade', 'Toto',
           'U2', 'Weezer', 'Yes', 'ZZ Top', '10cc']


def seed():
    base.DB.clear(); base.DB.update(copy.deepcopy(base.PRISTINE))
    base.DB['records'] = [r for r in base.DB['records'] if r['owner'] != 'Mat']
    for i in range(120):   # a big crate: several records per letter
        a = ARTISTS[i % len(ARTISTS)]
        base.DB['records'].append(base.rec('Mat', a, 'Album %03d' % i, str(1960 + (i * 7) % 60), coverUrl='https://img.test/%d.svg' % i))


def main():
    seed()
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(base.Quiet, directory=ROOT))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = 'http://127.0.0.1:%d/' % srv.server_address[1]
    errors, failures = [], []

    def check(cond, msg):
        print(('  ✓ ' if cond else '  ✗ ') + msg)
        if not cond:
            failures.append(msg)

    def visible_count(page):
        return page.evaluate("[...document.querySelectorAll('#app [data-id]')].filter(e => { const b = e.getBoundingClientRect(); return b.bottom > 125 && b.top < innerHeight && b.width > 0; }).length")

    with sync_playwright() as p:
        browser = p.chromium.launch(channel='chromium')
        ctx = browser.new_context(service_workers='block', viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True)
        ctx.add_init_script("if (!sessionStorage.getItem('i')) { sessionStorage.setItem('i','1'); localStorage.setItem('vv.code', JSON.stringify('%s')); localStorage.setItem('vv.me', JSON.stringify('Mat')); localStorage.setItem('vv.sortMine', JSON.stringify('artist')); }" % CODE)
        page = ctx.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.route('**/config.js*', lambda r: r.fulfill(content_type='application/javascript', body="window.VV_CONFIG={API_URL:'%s'};" % API))
        page.route(API, lambda r: r.fulfill(content_type='application/json', body=json.dumps(base.handle(json.loads(r.request.post_data)))))
        page.route('https://img.test/**', lambda r: r.fulfill(content_type='image/svg+xml', body=base.cover_svg(r.request.url)))
        page.goto(url)
        page.wait_for_selector('.card')

        print('sizes')
        check(page.locator('.density-btn').count() == 4, 'four size buttons: Big, Small, List, Spines')
        check(page.locator('.density-btn.active').get_attribute('title') == 'Big', 'Big is the default (today’s cards)')
        counts, cols = {}, {}
        for name, sel in (('Big', '.card'), ('Small', '.tile'), ('List', '.list-row'), ('Spines', '.spine')):
            page.click('.density-btn[title="%s"]' % name)
            page.wait_for_selector('.grid-view ' + sel)
            page.evaluate('window.scrollTo(0, 0)'); page.wait_for_timeout(150)
            counts[name] = visible_count(page)
            if name in ('Big', 'Small'):
                cols[name] = page.evaluate("(() => { const s = '%s'; const els = [...document.querySelectorAll('.grid-view ' + s)].slice(0, 8); const y = els[0].getBoundingClientRect().top; return { n: els.filter(e => Math.abs(e.getBoundingClientRect().top - y) < 2).length, w: Math.round(els[0].getBoundingClientRect().width) }; })()" % sel)
            page.screenshot(path=os.path.join(SHOTS, 'mobile-%s.png' % name.lower()))
        print('   on screen:', counts)
        check(counts['Small'] > counts['Big'], 'Small fits more records on screen than Big (%d vs %d)' % (counts['Small'], counts['Big']))
        # Pre-1.10 cards on a 390px phone: 2 per row, (358 - 14) / 2 = 172px wide
        check(cols['Big'] == {'n': 2, 'w': 172}, 'Big cards are the same size as before 1.10 (2 per row, 172px; got %s)' % cols['Big'])
        check(cols['Small']['n'] == 3, 'Small shows exactly 3 per row on a phone (got %s)' % cols['Small'])
        check(counts['List'] > counts['Big'], 'List fits more than Big (%d)' % counts['List'])
        check(counts['Spines'] >= counts['Small'], 'Spines fit the most (%d)' % counts['Spines'])
        check(page.evaluate("localStorage.getItem('vv.density')") == '"spines"', 'size is remembered on this device')
        page.reload(); page.wait_for_selector('.spine')
        check(page.locator('.density-btn.active').get_attribute('title') == 'Spines', 'size survives a reload')
        page.click('.spine >> nth=3')
        page.wait_for_selector('dialog[open] .modal-head')
        check(page.inner_text('dialog .modal-head h2').startswith('Album'), 'tapping a spine opens that record')
        page.click('dialog [aria-label=Close]')
        st = page.evaluate("(() => { const t = document.querySelector('.spine-text'); return getComputedStyle(t).writingMode; })()")
        check(st == 'vertical-rl', 'spine titles run sideways like a real spine')

        print('list rows')
        page.click('.density-btn[title="List"]'); page.wait_for_selector('.list-row')
        heads = page.locator('.list-head').all_inner_texts()
        check(heads[:3] == ['#', 'A', 'B'] or heads[:2] == ['A', 'B'] or heads[0] == '#', 'list has letter headers (%s…)' % ' '.join(heads[:6]))
        row = page.locator('.list-row').first.inner_text()
        check('Album' in row and '19' in row, 'a list row shows title, artist and year/grade')

        print('A–Z rail')
        check(page.locator('.jump-rail').count() == 1, 'rail shows for an Artist A–Z sort with lots of records')
        check(page.locator('.rail-l').count() == 27, 'rail has # and A–Z')
        page.evaluate('window.scrollTo(0, 0)'); page.wait_for_timeout(200)
        pos = page.evaluate("({ rail: document.querySelector('.jump-rail').getBoundingClientRect().top, body: document.querySelector('.rec-list').getBoundingClientRect().top, stats: document.querySelector('.stats').getBoundingClientRect().bottom })")
        check(pos['rail'] >= pos['stats'] and abs(pos['rail'] - pos['body']) <= 2, 'rail starts at the records, below the stats and toolbar (rail %d, list %d)' % (pos['rail'], pos['body']))
        hs = page.evaluate("[...document.querySelectorAll('.rail-l')].map(e => e.getBoundingClientRect().height)")
        check(max(hs) < 22, 'every rail letter is a small letter, dimmed or not (tallest %dpx)' % max(hs))
        check(page.locator('.rail-l.rail-none').count() >= 1, 'letters with no records are dimmed (e.g. I, V, X)')
        rb = page.locator('.rail-l', has_text='Q').bounding_box()
        page.evaluate('window.scrollTo(0, 0)')
        page.mouse.click(rb['x'] + rb['width'] / 2, rb['y'] + rb['height'] / 2)
        page.wait_for_timeout(700)
        first = page.evaluate("(() => { const e = [...document.querySelectorAll('#app .list-row')].find(e => e.getBoundingClientRect().bottom > 150); return e && e.querySelector('.list-a').textContent; })()")
        check(first == 'Queen', 'tapping Q jumps to Queen (got %s)' % first)
        # Drag down the rail: bubble shows the letter, page follows
        r1 = page.locator('.rail-l', has_text='C').bounding_box(); r2 = page.locator('.rail-l', has_text='M').bounding_box()
        x = r1['x'] + r1['width'] / 2
        page.mouse.move(x, r1['y'] + 3); page.mouse.down(); page.mouse.move(x, r2['y'] + 3, steps=8)
        bub = page.evaluate("(() => { const b = document.querySelector('.rail-bubble'); return { shown: getComputedStyle(b).display !== 'none', t: b.textContent }; })()")
        page.screenshot(path=os.path.join(SHOTS, 'mobile-rail-drag.png'))
        page.mouse.up(); page.wait_for_timeout(200)
        first = page.evaluate("(() => { const e = [...document.querySelectorAll('#app .list-row')].find(e => e.getBoundingClientRect().bottom > 150); return e && e.querySelector('.list-a').textContent; })()")
        check(bub['shown'] and bub['t'] == 'M', 'dragging shows a big letter bubble (%s)' % bub['t'])
        check(first == 'Madonna', 'dragging down the rail to M lands on Madonna (got %s)' % first)
        rb = page.locator('.rail-l', has_text='I').bounding_box()
        page.mouse.click(rb['x'] + rb['width'] / 2, rb['y'] + rb['height'] / 2); page.wait_for_timeout(700)
        first = page.evaluate("(() => { const e = [...document.querySelectorAll('#app .list-row')].find(e => e.getBoundingClientRect().bottom > 150); return e && e.querySelector('.list-a').textContent; })()")
        check(first == 'Journey', 'an empty letter (I) jumps to the next one with records (got %s)' % first)
        # Rail works in Small too
        page.click('.density-btn[title="Small"]'); page.wait_for_selector('.tile')
        rb = page.locator('.rail-l', has_text='G').bounding_box()
        page.mouse.click(rb['x'] + rb['width'] / 2, rb['y'] + rb['height'] / 2); page.wait_for_timeout(700)
        tgt = page.evaluate("(() => { const e = [...document.querySelectorAll('#app .tile')].find(e => e.getAttribute('aria-label').endsWith('by Genesis')); return Math.round(e.getBoundingClientRect().top); })()")
        check(120 <= tgt <= 160, 'rail jumps in Small view too (first Genesis tile at y=%d)' % tgt)

        print('pinch')
        page.evaluate('window.scrollTo(0, 0)')
        def pinch(x, y, d0, d1):
            cdp = ctx.new_cdp_session(page)
            def pts(d): return [{'x': x - d / 2, 'y': y, 'id': 1}, {'x': x + d / 2, 'y': y, 'id': 2}]
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': pts(d0)})
            for k in range(1, 9):
                cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': pts(d0 + (d1 - d0) * k / 8)})
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
            page.wait_for_timeout(300)
        gb = page.locator('.grid-view').bounding_box()
        pinch(195, gb['y'] + 200, 220, 80)
        check(page.locator('.density-btn.active').get_attribute('title') == 'List', 'pinching in goes one step denser (Small → List)')
        gb = page.locator('.grid-view').bounding_box()
        pinch(195, gb['y'] + 200, 80, 260)
        check(page.locator('.density-btn.active').get_attribute('title') == 'Small', 'pinching out goes one step bigger (List → Small)')

        print('anchor and other sorts')
        page.click('.density-btn[title="List"]'); page.wait_for_selector('.list-row')
        rb = page.locator('.rail-l', has_text='P').bounding_box()
        page.mouse.click(rb['x'] + rb['width'] / 2, rb['y'] + rb['height'] / 2); page.wait_for_timeout(700)
        page.evaluate("document.querySelector('.density-btn[title=\"Big\"]').click()"); page.wait_for_timeout(400)   # no auto-scroll to the button
        top = page.evaluate("(() => { const e = [...document.querySelectorAll('#app .card')].find(e => e.querySelector('.a').textContent === 'Prince'); return Math.round(e.getBoundingClientRect().top); })()")
        check(110 <= top <= 200, 'switching size keeps your place (first Prince card at y=%d)' % top)
        page.evaluate("localStorage.setItem('vv.sortMine', JSON.stringify('added'))"); page.reload(); page.wait_for_selector('.card')
        check(page.locator('.jump-rail').count() == 0, 'no rail for "Recently added" (no letters to jump by)')
        page.evaluate("localStorage.setItem('vv.sortMine', JSON.stringify('year'))"); page.reload(); page.wait_for_selector('.card')
        labels = page.locator('.rail-l').all_inner_texts()
        check(labels[:2] == ["'60", "'70"], 'Year sort gets a decade rail (%s)' % ' '.join(labels))
        ctx.close()

        print('desktop + family + themes')
        ctx = browser.new_context(service_workers='block', viewport={'width': 1280, 'height': 900})
        ctx.add_init_script("if (!sessionStorage.getItem('i')) { sessionStorage.setItem('i','1'); localStorage.setItem('vv.code', JSON.stringify('%s')); localStorage.setItem('vv.me', JSON.stringify('Mat')); localStorage.setItem('vv.density', JSON.stringify('spines')); }" % CODE)
        page = ctx.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.route('**/config.js*', lambda r: r.fulfill(content_type='application/javascript', body="window.VV_CONFIG={API_URL:'%s'};" % API))
        page.route(API, lambda r: r.fulfill(content_type='application/json', body=json.dumps(base.handle(json.loads(r.request.post_data)))))
        page.route('https://img.test/**', lambda r: r.fulfill(content_type='image/svg+xml', body=base.cover_svg(r.request.url)))
        page.goto(url)
        page.wait_for_selector('.spine')
        page.screenshot(path=os.path.join(SHOTS, 'desktop-spines.png'))
        rail = page.locator('.jump-rail').bounding_box()
        main = page.locator('main').bounding_box()
        check(rail and rail['x'] >= main['x'] + main['width'] - 30, 'desktop rail sits at the right edge of the content')
        page.click('#tabs >> text=Family'); page.wait_for_selector('.spine')
        check(page.locator('.spine-owner').count() > 0, 'Family spines show whose record it is')
        for t in ('classic', 'vhs', 'hifi', 'crate', 'mixtape', 'synthwave'):
            page.evaluate("document.documentElement.setAttribute('data-theme', '%s')" % t)
            page.screenshot(path=os.path.join(SHOTS, 'theme-%s-spines.png' % t))
        ctx.close()
        browser.close()
    srv.shutdown()
    check(not errors, 'no page errors' + ('' if not errors else ': ' + '; '.join(errors[:5])))
    print('\n%s' % ('ALL PASSED' if not failures else '%d FAILED' % len(failures)))
    sys.exit(1 if failures else 0)


if __name__ == '__main__':
    main()
