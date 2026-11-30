"""UI test for 1.12.0: Vinyl | Movies switch, movie wording, posters and badges, TMDB search, barcode lookup,
blu-ray.com list import, movie details/form, Watch it + cinema, views, and the vinyl Rarest sort / value figures.
Run: python3 tests/ui_movies_test.py
"""
import copy, functools, http.server, json, os, sys, threading
from playwright.sync_api import sync_playwright

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ui_test as base

ROOT, API, CODE = base.ROOT, base.API, base.CODE
SHOTS = os.path.join(base.SHOTS, 'movies')
os.makedirs(SHOTS, exist_ok=True)
CALLS = []


def mv(title, year, **kw):
    r = base.rec('Chris', kw.pop('artist', ''), title, year, media='movie', **kw)
    return r


def seed():
    base.DB.clear(); base.DB.update(copy.deepcopy(base.PRISTINE))
    for r in base.DB['records']:
        if r['owner'] == 'Mat' and r['title'] == 'Lateralus': r.update(have=180, want=2400, estValue=120)
        elif r['owner'] == 'Mat': r.update(have=25000, want=3000)
    base.DB['records'] += [
        mv('The Batman', '2022', artist='Matt Reeves', format='4K UHD + Blu-ray', variant='Steelbook, Best Buy Exclusive', genres='Crime, Mystery', runtime='176 min', tmdbId='movie:414906', estValue=60, spins=2),
        mv('Alien', '1979', artist='Ridley Scott', format='4K UHD', variant='', sealed='yes', genres='Horror, Science Fiction', runtime='117 min', tmdbId='movie:348'),
        mv('Dune: Part Two', '2024', artist='Denis Villeneuve', format='Blu-ray', genres='Science Fiction, Adventure', runtime='167 min'),
        mv('Seven Samurai', '1954', artist='Akira Kurosawa', format='Blu-ray', variant='Criterion', genres='Action, Drama'),
        mv('Gladiator', '2000', artist='Ridley Scott', format='DVD', genres='Action, Drama', coverUrl=''),
        mv('Heat', '1995', artist='Michael Mann', format='4K UHD', variant='Steelbook', genres='Crime, Drama', coverUrl='https://image.tmdb.org/t/p/w780/heat.jpg'),
    ]


SEARCH = [
    {'tmdbId': 'movie:603', 'kind': 'movie', 'title': 'The Matrix', 'year': '1999', 'poster': 'https://img.test/matrix.svg', 'overview': 'A hacker learns the truth.'},
    {'tmdbId': 'movie:604', 'kind': 'movie', 'title': 'The Matrix Reloaded', 'year': '2003', 'poster': 'https://img.test/reloaded.svg', 'overview': ''},
    {'tmdbId': 'tv:1399', 'kind': 'tv', 'title': 'Matrix (series)', 'year': '1993', 'poster': '', 'overview': ''},
]
DETAILS = {'media': 'movie', 'tmdbId': 'movie:603', 'title': 'The Matrix', 'artist': 'Lana Wachowski, Lilly Wachowski', 'year': '1999',
           'label': 'Village Roadshow', 'coverUrl': 'https://img.test/matrix-big.svg', 'runtime': '136 min', 'genres': 'Action, Science Fiction'}


def handle(body):
    CALLS.append(body)
    a = body.get('action')
    if body.get('code') == CODE:
        if a in ('ping', 'list'):
            out = base.handle(body); out['tmdb'] = True; return out
        if a == 'tmdbSearch':
            q = body.get('q', '').lower()
            if 'nothing' in q: return {'ok': True, 'results': []}
            if 'jaws' in q: return {'ok': True, 'results': [{'tmdbId': 'movie:578', 'kind': 'movie', 'title': 'Jaws', 'year': '1975', 'poster': 'https://img.test/w342/jaws.svg'}]}
            if 'alien' in q: return {'ok': True, 'results': [{'tmdbId': 'movie:1', 'title': 'Alien', 'year': '2003', 'poster': ''}, {'tmdbId': 'movie:348', 'title': 'Alien', 'year': '1979', 'poster': 'https://img.test/w342/alien.svg'}]}
            return {'ok': True, 'results': SEARCH}
        if a == 'tmdbDetails':
            d = dict(DETAILS); d['tmdbId'] = body['tmdbId']; return {'ok': True, 'movie': d}
        if a == 'upcLookup':
            return {'ok': True, 'found': True, 'barcode': '883929799987', 'product': 'The Matrix (4K Ultra HD + Blu-ray) (Steelbook)', 'studio': 'Warner Bros.',
                    'title': 'The Matrix', 'format': '4K UHD + Blu-ray', 'edition': 'Steelbook', 'results': SEARCH[:1]}
        if a == 'bulkAdd':
            out = []
            for rr in body['records']:
                r = base.rec(body['owner'], '', '', ''); r.update(rr); base.DB['records'].append(r); out.append(r)
            return {'ok': True, 'records': out, 'skipped': 0}
        if a == 'update':
            r = next(x for x in base.DB['records'] if x['id'] == body['id']); r.update(body['record']); return {'ok': True, 'record': r}
    return base.handle(body)


def main():
    seed()
    import ui_cover_test
    ui_cover_test.make_photo()   # writes /tmp/vv-photo.jpg for the case-photo check
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(base.Quiet, directory=ROOT))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = 'http://127.0.0.1:%d/' % srv.server_address[1]
    errors, failures = [], []

    def check(cond, msg):
        print(('  ✓ ' if cond else '  ✗ ') + msg)
        if not cond:
            failures.append(msg)

    def last(action):
        return [c for c in CALLS if c.get('action') == action][-1]

    with sync_playwright() as p:
        browser = p.chromium.launch(channel='chromium')
        ctx = browser.new_context(service_workers='block', viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True)
        ctx.add_init_script("window.__vvTest = true; if (!sessionStorage.getItem('i')) { sessionStorage.setItem('i','1'); localStorage.setItem('vv.code', JSON.stringify('%s')); localStorage.setItem('vv.me', JSON.stringify('Chris')); localStorage.setItem('vv.theme', JSON.stringify('dark')); }" % CODE)
        page = ctx.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.route('**/config.js*', lambda r: r.fulfill(content_type='application/javascript', body="window.VV_CONFIG={API_URL:'%s'};" % API))
        page.route(API, lambda r: r.fulfill(content_type='application/json', body=json.dumps(handle(json.loads(r.request.post_data)))))
        page.route('https://img.test/**', lambda r: r.fulfill(content_type='image/svg+xml', body=base.cover_svg(r.request.url)))
        page.route('https://image.tmdb.org/**', lambda r: r.fulfill(content_type='image/svg+xml', body=base.cover_svg(r.request.url)))
        page.goto(url)
        page.wait_for_selector('.media-switch')

        print('switch')
        txt = page.inner_text('.media-switch')
        check('Vinyl' in txt and 'Movies' in txt and '6' in txt, 'switch shows Vinyl | Movies with Chris’s movie count (%s)' % txt.replace('\n', ' '))
        page.click('.media-btn:has-text("Movies")')
        page.wait_for_selector('.card')
        check(page.inner_text('#tabs') .split('\n')[0:3] == ['My Shelf', 'Family', 'Watch'], 'tabs read My Shelf / Family / Watch (%s)' % page.inner_text('#tabs').replace('\n', ' | '))
        check(page.locator('.card').count() == 6, 'only Chris’s 6 movies are shown')
        check('movies' in page.inner_text('.stats'), 'the count says “movies”')
        titles = page.locator('.card .t').all_inner_texts()
        check(titles[:3] == ['Alien', 'The Batman', 'Dune: Part Two'], 'Title A–Z ignores “The” (%s)' % ', '.join(titles[:4]))
        b = page.locator('.card .cover').first.bounding_box()
        check(1.45 < b['height'] / b['width'] < 1.55, 'posters are 2:3 (%.2f)' % (b['height'] / b['width']))
        bat = page.locator('.card:has-text("The Batman")').inner_text()
        check('4K' in bat and 'Steelbook' in bat and '2 watches' in bat, 'cards show 4K / Steelbook badges and watch count')
        check('Sealed' in page.locator('.card:has-text("Alien")').inner_text(), 'sealed movies get a Sealed badge')
        page.screenshot(path=os.path.join(SHOTS, '01-shelf.png'))
        page.reload(); page.wait_for_selector('.card')
        check(page.locator('.media-btn.active').inner_text().strip().startswith('🎬'), 'Movies stays selected after a reload')

        print('image sizes')
        cases = page.evaluate('''[imgUrl('https://image.tmdb.org/t/p/w780/a.jpg', 'xs'), imgUrl('https://image.tmdb.org/t/p/w780/a.jpg'), imgUrl('https://image.tmdb.org/t/p/w780/a.jpg', 'full'),
          imgUrl('https://drive.google.com/thumbnail?id=F1&sz=w1000', 'sm'), imgUrl('https://i.discogs.com/sig/rs:fit/w:600/x.jpg', 'xs'), imgUrl('http://insecure/x.jpg', 'md')]''')
        check(cases == ['https://image.tmdb.org/t/p/w154/a.jpg', 'https://image.tmdb.org/t/p/w500/a.jpg', 'https://image.tmdb.org/t/p/w780/a.jpg',
                        'https://drive.google.com/thumbnail?id=F1&sz=w400', 'https://i.discogs.com/sig/rs:fit/w:600/x.jpg', ''], 'imgUrl: TMDB/Drive sizes, Discogs untouched, http refused (%s)' % cases)
        src = page.locator('.card:has-text("Heat") img').get_attribute('src')
        check(src == 'https://image.tmdb.org/t/p/w500/heat.jpg', 'cards load the medium poster, not the 780px one (%s)' % src)

        print('sorts and views')
        page.click('.filter-btn')
        opts = page.locator('dialog select[aria-label=Sort] option').all_inner_texts()
        check('Sort: Title A–Z' in opts and not any('Rarest' in o for o in opts), 'movie sorts: Title A–Z, no vinyl-only Rarest (%s)' % ', '.join(opts))
        page.click('dialog [aria-label=Close]')
        for v in ('Crate', 'Flow', 'Timeline'):
            page.click('.view-switch button:has-text("%s")' % v); page.wait_for_timeout(400)
            page.screenshot(path=os.path.join(SHOTS, '02-view-%s.png' % v.lower()))
        page.click('.view-switch button:has-text("Flow")'); page.wait_for_timeout(400)
        fb = page.evaluate("(() => { const e = document.querySelector('.flow-item.front'); return e.offsetHeight / e.offsetWidth; })()")
        check(1.45 < fb < 1.55, 'Flow shows 2:3 posters (%.2f)' % fb)
        page.click('.view-switch button:has-text("Grid")'); page.wait_for_timeout(200)
        page.click('.density-btn[title="Spines"]'); page.wait_for_selector('.spine')
        check(page.locator('.spine-steel').count() == 2 and page.locator('.spine-4k').count() == 1 and page.locator('.spine-bd').count() == 2,
              'spines look like cases: steelbooks metallic, 4K black, Blu-ray blue')
        page.screenshot(path=os.path.join(SHOTS, '03-spines.png'))
        page.click('.density-btn[title="List"]'); page.wait_for_selector('.list-row')
        check(page.locator('.list-row:has-text("Heat") img').get_attribute('src').endswith('/w154/heat.jpg'), 'list thumbnails load the tiny poster')
        page.click('.density-btn[title="Big"]')
        page.click('.card:has-text("Heat")'); page.wait_for_selector('dialog[open] .detail img')
        check(page.locator('dialog .detail img').get_attribute('src').endswith('/w780/heat.jpg'), 'details load the full-size poster (for zoom)')
        page.click('dialog [aria-label=Close]')

        print('details + watch')
        page.click('.card:has-text("The Batman")')
        page.wait_for_selector('dialog[open] .detail-movie')
        kv = page.inner_text('dialog .kv')
        for k in ('Director', 'Matt Reeves', 'Format', 'Edition', 'Steelbook', 'Runtime', '176 min', 'Genres', 'Watched'):
            check(k in kv, 'details show %s' % k)
        check(page.locator('dialog a:has-text("View on TMDB")').get_attribute('href') == 'https://www.themoviedb.org/movie/414906', 'View on TMDB link')
        check(page.locator('dialog button:has-text("Refresh value")').count() == 0, 'no Discogs “Refresh value” for movies')
        check(page.inner_text('dialog .spin-btn') == '▶ Watch it', 'button says “▶ Watch it”')
        page.click('dialog .spin-btn')
        page.wait_for_selector('#nowPlaying[open] .np-cinema')
        page.wait_for_timeout(1500)
        check('Watch #3' in page.inner_text('#nowPlaying') and 'now showing' in page.inner_text('#nowPlaying').lower(), 'Now showing a cinema screen, Watch #3')
        page.screenshot(path=os.path.join(SHOTS, '04-now-showing.png'))
        page.click('#nowPlaying button:has-text("Undo")'); page.wait_for_selector('#toast.show:has-text("Watch undone")')
        check(True, 'Undo says “Watch undone”')

        print('find on TMDB (unlinked movie)')
        page.click('.card:has-text("Gladiator")'); page.wait_for_selector('dialog[open] .detail')
        page.click('dialog button:has-text("Find on TMDB")'); page.wait_for_selector('.result-movie')
        page.click('.result-movie >> nth=0'); page.wait_for_selector('#toast.show:has-text("Linked to TMDB")')
        upd = last('update')['record']
        check(upd['tmdbId'] == 'movie:603' and upd['coverUrl'] == 'https://img.test/matrix-big.svg' and upd['runtime'] == '136 min' and 'artist' not in upd,
              'Find on TMDB links it and fills only the blanks (poster, runtime), keeping the typed director')
        page.click('dialog [aria-label=Close]')

        print('add: search')
        page.click('#tabs >> text=+ Add'); page.wait_for_selector('.add-wrap')
        segs = page.locator('.add-wrap .seg-btn').all_inner_texts()
        check(segs == ['Search', 'Scan', 'Import'], 'movie add methods: Search, Scan, Import (%s)' % segs)
        check(page.inner_text('.add-head h2').startswith('Add movies'), 'heading “Add movies”')
        page.fill('input[type=search]', 'matrix'); page.click('form button[type=submit]')
        page.wait_for_selector('.result-movie')
        check(page.locator('.result-movie').count() == 3 and '(TV)' in page.inner_text('.results'), 'TMDB results with TV shows marked')
        check('not endorsed or certified by TMDB' in page.inner_text('.results'), 'TMDB credit shown under results')
        page.screenshot(path=os.path.join(SHOTS, '05-search.png'))
        page.click('.result-movie >> nth=0')
        page.wait_for_selector('dialog[open] form input[name=title]')
        check(page.input_value('input[name=artist]') == 'Lana Wachowski, Lilly Wachowski', 'form: director filled from TMDB')
        check(page.locator('dialog .form-section:has-text("The movie")').count() == 1, 'movie form sections')
        page.fill('input[name=format]', '4K UHD')
        page.click('.edition-chips .chip:has-text("Steelbook")')
        page.click('.edition-chips .chip:has-text("Best Buy Exclusive")')
        check(page.input_value('input[name=variant]') == 'Steelbook, Best Buy Exclusive', 'edition chips fill the Edition field')
        page.check('input[name=sealed]')
        page.select_option('select[name=mediaGrade]', 'Like New')
        page.screenshot(path=os.path.join(SHOTS, '06-form.png'), full_page=True)
        page.set_input_files('.cover-edit input[type=file]:not(.cam-input)', '/tmp/vv-photo.jpg')
        page.wait_for_selector('.corner-editor:not([hidden])')
        page.wait_for_timeout(600)
        prev = page.evaluate("(() => { const c = document.querySelector('.corner-preview'); return [c.width, c.height]; })()")
        check(prev == [192, 240], 'case photos straighten to a 4:5 case shape, not a square (%s)' % prev)
        check('case' in page.inner_text('.corner-editor').lower(), 'photo tips talk about cases/steelbooks')
        page.click('.corner-editor button:has-text("Cancel photo")')
        page.click('dialog form button[type=submit]')
        page.wait_for_selector('#toast.show:has-text("Added to your shelf")')
        rec = last('add')['record']
        check(rec['media'] == 'movie' and rec['tmdbId'] == 'movie:603' and rec['runtime'] == '136 min' and rec['genres'] == 'Action, Science Fiction', 'saved as a movie with TMDB id, runtime and genres')
        check(rec['sealed'] == 'yes' and rec['mediaGrade'] == 'Like New' and rec['variant'] == 'Steelbook, Best Buy Exclusive', 'saved sealed, condition and edition')
        page.click('dialog [aria-label=Close]')

        print('add: barcode')
        page.click('#tabs >> text=+ Add'); page.click('.seg-btn:has-text("Scan")')
        page.fill('input[aria-label="Barcode number"]', '883929799987'); page.click('form:has(input[aria-label="Barcode number"]) button[type=submit]')
        page.wait_for_selector('.results .notice:has-text("Barcode")')
        check('4K UHD + Blu-ray · Steelbook' in page.inner_text('.results .notice'), 'barcode shows the product and what will be filled in')
        page.click('.result-movie >> nth=0')
        page.wait_for_selector('dialog[open] form input[name=title]')
        check(page.input_value('input[name=format]') == '4K UHD + Blu-ray' and page.input_value('input[name=variant]') == 'Steelbook'
              and page.input_value('input[name=barcode]') == '883929799987' and page.input_value('input[name=label]') == 'Warner Bros.',
              'form gets format, edition, barcode and distributor from the barcode')
        page.click('dialog [aria-label=Close]')

        print('import')
        page.click('.seg-btn:has-text("Import")')
        check('blu-ray.com' in page.inner_text('.add-wrap'), 'import explains the blu-ray.com copy/paste')
        page.fill('textarea', 'The Batman 4K (Blu-ray)\nJaws (1975) Steelbook\nAlien (1979) 4K (Blu-ray)\nNothing Found Here (Blu-ray)\tBlu-ray\t$19.99')
        page.click('text=Use pasted list')
        page.wait_for_selector('.review-row')
        rows = page.locator('.review-row').all_inner_texts()
        check(len(rows) == 4, '4 movies read from the pasted list')
        check(page.locator('.review-row.off').count() == 2, 'The Batman and Alien are already on the shelf, so unchecked')
        jaws = [r for r in rows if 'Jaws' in r][0]
        check('1975' in jaws and 'Steelbook' in jaws, 'year and edition picked out of “Jaws (1975) Steelbook”')
        check('$19.99' in [r for r in rows if 'Nothing Found' in r][0], 'price picked out of a pasted table')
        page.click('button:has-text("Match with TMDB")')
        page.wait_for_selector('button:has-text("Match with TMDB")', state='detached')
        page.wait_for_function("!document.querySelector('.progress')")
        picked = page.evaluate("(() => { const row = [...document.querySelectorAll('.review-row')].find(r => r.querySelector('.r-title').textContent === 'Alien'); const s = row && row.querySelector('select'); return s ? s.options[s.selectedIndex].textContent : null; })()")
        check(picked and '1979' in picked, 'matching prefers the same year (Alien → %s)' % picked)
        check('No TMDB match' in [r for r in page.locator('.review-row').all_inner_texts() if 'Nothing Found' in r][0], 'unmatched rows are added as typed')
        page.screenshot(path=os.path.join(SHOTS, '07-import-review.png'), full_page=True)
        page.click('.review-actions button.primary')
        page.wait_for_selector('#toast.show:has-text("Imported 2 movies")')
        bulk = last('bulkAdd')['records']
        j = [r for r in bulk if r['title'] == 'Jaws'][0]
        check(j['media'] == 'movie' and j['tmdbId'] == 'movie:578' and '/w780/' in j['coverUrl'] and j['variant'] == 'Steelbook', 'import saves movies with TMDB id, a large poster and the edition')
        page.wait_for_function("!document.querySelector('#bulkBar') || document.querySelector('#bulkBar').hidden || /Finished/.test(document.querySelector('#bulkBar').textContent)", timeout=15000)
        upd = [c for c in CALLS if c.get('action') == 'update']
        check(any(c['record'].get('runtime') == '136 min' for c in upd), 'after import, directors/runtimes/genres are filled in from TMDB')

        print('watch tab')
        page.click('#tabs >> text=Watch')
        segs = page.locator('.spin-seg .seg-btn').all_inner_texts()
        check(segs[:2] == ['What should we watch?', 'Year on Screen'], 'Watch tab sections (%s)' % segs)
        check(page.locator('select[aria-label="Pick from genre"]').count() == 1, 'movie picker can filter by genre')
        page.select_option('select[aria-label="Pick from genre"]', 'Horror')
        page.click('.pick-btn'); page.wait_for_selector('.pick-card', timeout=6000)
        check('Alien' in page.inner_text('.pick-card'), 'genre filter: Horror picks Alien')
        page.click('.spin-seg .seg-btn:has-text("Year on Screen")')
        page.click('button:has-text("Play my Year on Screen")'); page.wait_for_selector('.wax-slide')
        slides = []
        for _ in range(12):
            slides.append(page.inner_text('.wax-slide'))
            if 'Roll credits' in slides[-1]: break
            page.click('.wax-next'); page.wait_for_timeout(80)
        allt = ' '.join(slides).lower()
        check('on screen' in allt and 'favorite director' in allt and 'ridley scott' in allt and 'steelbook' in allt, 'Year on Screen: director, steelbooks, credits')
        page.keyboard.press('Escape')

        print('family + vinyl separation')
        page.click('#tabs >> text=Family')
        check(page.locator('.card').count() == 9 and 'Lateralus' not in page.inner_text('#app'), 'Family in Movies shows only movies')
        page.click('.media-btn:has-text("Vinyl")'); page.wait_for_timeout(300)
        check('The Batman' not in page.inner_text('#app') and page.locator('.card').count() > 0, 'Family in Vinyl shows only records')
        ctx.close()

        print('vinyl: value + rarity')
        ctx = browser.new_context(service_workers='block', viewport={'width': 390, 'height': 844})
        ctx.add_init_script("if (!sessionStorage.getItem('i')) { sessionStorage.setItem('i','1'); localStorage.setItem('vv.code', JSON.stringify('%s')); localStorage.setItem('vv.me', JSON.stringify('Mat')); localStorage.setItem('vv.sortMine', JSON.stringify('rare')); }" % CODE)
        page = ctx.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.route('**/config.js*', lambda r: r.fulfill(content_type='application/javascript', body="window.VV_CONFIG={API_URL:'%s'};" % API))
        page.route(API, lambda r: r.fulfill(content_type='application/json', body=json.dumps(handle(json.loads(r.request.post_data)))))
        page.route('https://img.test/**', lambda r: r.fulfill(content_type='image/svg+xml', body=base.cover_svg(r.request.url)))
        page.goto(url); page.wait_for_selector('.card')
        check(page.locator('.media-btn.active').inner_text().strip().startswith('💿'), 'Vinyl is the default')
        first = page.locator('.card').first.inner_text()
        check('Lateralus' in first and '💎 Rare' in first and '180 own · 2,400 want' in first, 'Rarest sort: fewest owners first, with 💎 and own/want figures')
        check(page.locator('.tag-rare').count() == 1, 'only the genuinely rare record gets 💎')
        page.screenshot(path=os.path.join(SHOTS, '08-rarest.png'))
        page.evaluate("localStorage.setItem('vv.sortMine', JSON.stringify('value'))"); page.reload(); page.wait_for_selector('.card')
        check('$120.00' in page.locator('.card').first.inner_text(), 'Value sort shows the $ value on each card')
        page.click('.density-btn[title="Small"]'); page.wait_for_selector('.tile')
        check(page.locator('.tile .tile-fig').first.inner_text() == '$120.00', 'Small view shows values on the covers too')
        page.click('.density-btn[title="Big"]')
        page.click('.card:has-text("Lateralus")'); page.wait_for_selector('dialog[open] .kv')
        check('180 Discogs members own this pressing' in page.inner_text('dialog .kv'), 'details explain the rarity')
        ctx.close()
        browser.close()
    srv.shutdown()
    check(not errors, 'no page errors' + ('' if not errors else ': ' + '; '.join(errors[:5])))
    print('\n%s' % ('ALL PASSED' if not failures else '%d FAILED' % len(failures)))
    sys.exit(1 if failures else 0)


if __name__ == '__main__':
    main()
