"""UI smoke test: serves the site locally, fakes the Apps Script API in Python,
drives the main flows and saves screenshots to tests/shots/.
Run: python3 tests/ui_test.py
"""
import copy, functools, http.server, json, os, sys, threading, uuid, datetime, hashlib
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHOTS = os.path.join(ROOT, 'tests', 'shots')
os.makedirs(SHOTS, exist_ok=True)
API = 'https://script.google.com/macros/s/TEST/exec'
CODE = 'needle-drop'
COLORS = ['#e4572e', '#2e86ab', '#7a9e3f', '#a23b72']

def now():
    return datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.000Z')

def rec(owner, artist, title, year, **kw):
    r = dict(id=str(uuid.uuid4()), owner=owner, artist=artist, title=title, year=year, label='', catno='', country='',
             format='', variant='', discogsId='', coverUrl='https://img.test/%s.svg' % hashlib.md5(title.encode()).hexdigest()[:8],
             tracklist='', mediaGrade='', sleeveGrade='', notes='', pricePaid='', estValue='', valueUpdated='',
             shelf='', spins=0, lastPlayed='', addedAt=now(), updatedAt=now())
    r.update(kw)
    return r

DB = {
    'members': [{'name': 'Mat', 'color': COLORS[0]}, {'name': 'Chris', 'color': COLORS[1]}, {'name': 'Dad', 'color': COLORS[2]}],
    'records': [
        rec('Mat', 'Tool', 'Lateralus', '2005', mediaGrade='NM', sleeveGrade='VG+', shelf='Crate A', spins=7, pricePaid=45, estValue=120,
            discogsId='111', label='Volcano', catno='82876-70590-1', format='2× Vinyl LP, Picture Disc', lastPlayed=now(),
            tracklist=json.dumps([{'position': 'A1', 'title': 'The Grudge', 'duration': '8:36'}, {'position': 'A2', 'title': 'Eon Blue Apocalypse', 'duration': '1:04'}, {'position': 'B1', 'title': 'The Patient', 'duration': '7:13'}])),
        rec('Mat', 'Ghost', 'Meliora', '2015', mediaGrade='M', shelf='Crate A', spins=3, pricePaid=28, estValue=35, variant='Clear w/ black splatter'),
        rec('Mat', 'Gojira', 'Magma', '2016', mediaGrade='VG+', shelf='Crate B', spins=1, pricePaid=25, estValue=30),
        rec('Mat', 'The Doors', 'L.A. Woman', '1971', mediaGrade='VG', sleeveGrade='G+', shelf='Crate B', pricePaid=12, estValue=22, notes='From Dad’s old collection'),
        rec('Chris', 'Fleetwood Mac', 'Rumours', '1977', mediaGrade='VG+', shelf='Den'),
        rec('Chris', 'Ghost', 'Meliora', '2015', mediaGrade='NM'),
        rec('Dad', 'Pink Floyd', 'The Dark Side of the Moon', '1973', mediaGrade='VG'),
        rec('Dad', 'Led Zeppelin', 'IV', '1971', mediaGrade='G+'),
    ],
}

PRISTINE = copy.deepcopy(DB)

SEARCH = [
    {'discogsId': '111', 'title': 'Tool - Lateralus', 'year': '2005', 'label': 'Volcano', 'catno': '82876-70590-1', 'country': 'US', 'format': 'Vinyl, LP, Picture Disc', 'thumb': 'https://img.test/a1.svg', 'cover': 'https://img.test/a1.svg'},
    {'discogsId': '222', 'title': 'Mastodon - Leviathan', 'year': '2004', 'label': 'Relapse Records', 'catno': 'RR 6623-1', 'country': 'US', 'format': 'Vinyl, LP, Album', 'thumb': 'https://img.test/b2.svg', 'cover': 'https://img.test/b2.svg'},
]
RELEASE = {'discogsId': '222', 'artist': 'Mastodon', 'title': 'Leviathan', 'year': '2004', 'label': 'Relapse Records', 'catno': 'RR 6623-1',
           'country': 'US', 'format': 'Vinyl LP, Album', 'coverUrl': 'https://img.test/b2.svg',
           'tracklist': json.dumps([{'position': 'A1', 'title': 'Blood And Thunder', 'duration': '3:48'}, {'position': 'A2', 'title': 'I Am Ahab', 'duration': '2:45'}]),
           'lowestPrice': 38.5, 'numForSale': 14}

def handle(body):
    if body.get('code') != CODE:
        return {'ok': False, 'error': 'Wrong family passcode.', 'authError': True}
    a = body.get('action')
    if a == 'ping': return {'ok': True, 'discogs': True}
    if a == 'list': return {'ok': True, 'members': DB['members'], 'records': DB['records'], 'discogs': True}
    if a == 'addMember':
        m = {'name': body['name'], 'color': COLORS[len(DB['members']) % 4]}
        DB['members'].append(m); return {'ok': True, 'member': m, 'members': DB['members']}
    if a == 'discogsSearch': return {'ok': True, 'results': SEARCH}
    if a == 'discogsRelease': return {'ok': True, 'release': RELEASE}
    if a == 'add':
        r = rec(body['owner'], '', '', '')
        r.update(body['record']); r['coverUrl'] = body['record'].get('coverUrl', '')
        for k in ('pricePaid', 'estValue'):
            if r[k] != '': r[k] = float(r[k])
        DB['records'].append(r); return {'ok': True, 'record': r}
    if a == 'spin':
        r = next(x for x in DB['records'] if x['id'] == body['id'])
        r['spins'] += 1; r['lastPlayed'] = now(); return {'ok': True, 'record': r}
    if a == 'unspin':
        r = next(x for x in DB['records'] if x['id'] == body['id'])
        r['spins'] = max(0, r['spins'] - 1); return {'ok': True, 'record': r}
    if a == 'delete':
        DB['records'] = [x for x in DB['records'] if x['id'] != body['id']]; return {'ok': True}
    return {'ok': False, 'error': 'unhandled ' + str(a)}

def cover_svg(seed):
    h = int(hashlib.md5(seed.encode()).hexdigest()[:6], 16)
    c1 = '#%06x' % h; c2 = '#%06x' % (h ^ 0x5a5a5a)
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">'
            '<stop offset="0" stop-color="%s"/><stop offset="1" stop-color="%s"/></linearGradient></defs>'
            '<rect width="100" height="100" fill="url(#g)"/><circle cx="70" cy="35" r="18" fill="rgba(255,255,255,.25)"/></svg>') % (c1, c2)

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass

def main():
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=ROOT))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = 'http://127.0.0.1:%d/' % srv.server_address[1]
    errors = []
    failures = []

    def check(cond, msg):
        print(('  ✓ ' if cond else '  ✗ ') + msg)
        if not cond: failures.append(msg)

    with sync_playwright() as p:
        browser = p.chromium.launch(channel='chromium')
        for label, vp in (('desktop', {'width': 1280, 'height': 860}), ('mobile', {'width': 390, 'height': 844})):
            print(label)
            DB.clear(); DB.update(copy.deepcopy(PRISTINE))
            ctx = browser.new_context(service_workers='block', viewport=vp, device_scale_factor=1)
            page = ctx.new_page()
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.on('console', lambda m: m.type == 'error' and errors.append(m.text))
            page.route('**/config.js*', lambda r: r.fulfill(content_type='application/javascript', body="window.VV_CONFIG={API_URL:'%s'};" % API))
            page.route(API, lambda r: r.fulfill(content_type='application/json', body=json.dumps(handle(json.loads(r.request.post_data)))))
            page.route('https://img.test/**', lambda r: r.fulfill(content_type='image/svg+xml', body=cover_svg(r.request.url)))
            page.goto(base)

            # Gate
            page.fill('input[type=password]', 'wrong')
            page.click('text=Open the vault')
            page.wait_for_selector('#toast.show')
            check('Wrong family passcode' in page.inner_text('#toast'), 'wrong passcode shows error')
            page.fill('input[type=password]', CODE)
            if label == 'desktop': page.screenshot(path=os.path.join(SHOTS, '01-gate.png'))
            page.click('text=Open the vault')
            page.wait_for_selector('text=Who’s digging?')
            if label == 'desktop': page.screenshot(path=os.path.join(SHOTS, '02-who.png'))
            page.click('.member-btn:has-text("Mat")')

            # My crate
            page.wait_for_selector('.card')
            check(page.locator('.card').count() == 4, 'My Crate shows 4 of Mat’s records')
            check(page.locator('.stat b').first.inner_text() == '4', 'record count stat')
            check('$207' in page.inner_text('.stats'), 'est. value total')
            first = page.locator('.card .a').first.inner_text()
            check(first == 'The Doors', 'artist sort ignores "The" (Doors before Ghost)')
            page.wait_for_timeout(300)
            page.screenshot(path=os.path.join(SHOTS, '03-crate-%s.png' % label), full_page=True)

            page.click('.filter-btn')
            page.fill('.sheet input[type=search]', 'gojira')
            check(page.locator('.card').count() == 1, 'search filters crate')
            page.fill('.sheet input[type=search]', '')
            page.select_option('.sheet select[aria-label=Shelf]', 'Crate B')
            check(page.locator('.card').count() == 2, 'shelf filter')
            page.click('.sheet >> text=Clear filters')
            page.click('.sheet >> text=Done')

            # Detail + spin
            page.click('.card:has-text("Lateralus")')
            page.wait_for_selector('dialog[open] .tracklist')
            check('The Grudge' in page.inner_text('dialog'), 'detail shows tracklist')
            page.wait_for_timeout(200)
            page.screenshot(path=os.path.join(SHOTS, '04-detail-%s.png' % label))
            page.click('dialog .spin-btn')
            page.wait_for_selector('#nowPlaying[open] .np-stage')
            check('Spin #8' in page.inner_text('#nowPlaying'), 'Now Playing shows spin #8')
            if label == 'mobile': page.screenshot(path=os.path.join(SHOTS, '10-now-playing.png'))
            page.locator('#nowPlaying .np-actions .btn').nth(1).click()
            page.wait_for_selector('text=Spin undone')
            page.click('.card:has-text("Lateralus")')
            page.wait_for_selector('dialog[open] .tracklist')
            check('7 ·' in page.inner_text('dialog'), 'undo restores spin count to 7')
            page.click('dialog [aria-label=Close]')

            # Duplicate note on Meliora
            page.click('.card:has-text("Meliora")')
            check('Also in the family: Chris' in page.inner_text('dialog'), 'detail notes family duplicate')
            page.click('dialog [aria-label=Close]')

            # Family
            page.click('#tabs >> text=Family')
            page.wait_for_selector('.chip')
            check(page.locator('.card').count() == 8, 'family view shows everyone’s records')
            page.fill('input[type=search]', 'rumours')
            check(page.locator('.card').count() == 1 and 'Chris' in page.inner_text('.card'), 'who-has-it search finds Chris')
            page.fill('input[type=search]', '')
            page.wait_for_timeout(300)
            page.screenshot(path=os.path.join(SHOTS, '05-family-%s.png' % label), full_page=True)
            page.click('.chip:has-text("Dad")')
            check(page.locator('.card').count() == 2, 'member chip filters to Dad')
            page.click('.card:has-text("Zeppelin")')
            check(page.locator('dialog >> text=Spin it').count() == 0, 'no edit actions on someone else’s record')
            page.click('dialog [aria-label=Close]')

            if label == 'desktop':
                # Add via Discogs
                page.click('#tabs >> text=+ Add')
                page.fill('input[type=search]', 'mastodon')
                page.click('form button[type=submit]')
                page.wait_for_selector('.result')
                check('Owned by you' in page.inner_text('.results'), 'search result flags a record you own')
                page.wait_for_timeout(300)
                page.screenshot(path=os.path.join(SHOTS, '06-search.png'))
                page.click('.result:has-text("Leviathan")')
                page.wait_for_selector('dialog form')
                check(page.input_value('input[name=estValue]') == '38.5', 'est. value prefilled from Discogs')
                page.select_option('select[name=mediaGrade]', 'NM')
                page.fill('input[name=shelf]', 'Crate B')
                page.fill('input[name=pricePaid]', '30')
                page.screenshot(path=os.path.join(SHOTS, '07-add-form.png'))
                page.click('dialog button[type=submit]')
                page.wait_for_selector('text=Added to your crate')
                page.click('dialog [aria-label=Close]')
                check(page.locator('.card').count() == 5, 'new record appears in My Crate')

                # Delete (two taps)
                page.click('.card:has-text("Leviathan")')
                page.click('dialog >> text=Delete')
                page.click('dialog >> text=Tap again to delete')
                page.wait_for_selector('text=Record deleted')
                check(page.locator('.card').count() == 4, 'delete removes record')

                # Light theme via the picker
                page.click('#themeBtn')
                page.click('.theme-card:has-text("Classic Light")')
                page.click('dialog[open] [aria-label=Close]')
                page.wait_for_timeout(200)
                page.screenshot(path=os.path.join(SHOTS, '08-light.png'), full_page=True)
            ctx.close()

        print('magic link')
        DB.clear(); DB.update(copy.deepcopy(PRISTINE))
        def fresh_page():
            c = browser.new_context(service_workers='block', viewport={'width': 390, 'height': 844})
            pg = c.new_page()
            pg.on('pageerror', lambda e: errors.append(str(e)))
            pg.route('**/config.js*', lambda r: r.fulfill(content_type='application/javascript', body="window.VV_CONFIG={API_URL:'%s'};" % API))
            pg.route(API, lambda r: r.fulfill(content_type='application/json', body=json.dumps(handle(json.loads(r.request.post_data)))))
            pg.route('https://img.test/**', lambda r: r.fulfill(content_type='image/svg+xml', body=cover_svg(r.request.url)))
            return c, pg

        c, pg = fresh_page()
        pg.goto(base + '?code=' + CODE)
        pg.wait_for_selector('text=Who\u2019s digging?')
        check('code=' not in pg.url, 'passcode removed from address bar')
        check(json.loads(pg.evaluate("localStorage.getItem('vv.code')")) == CODE, 'passcode saved on device')
        pg.click('.member-btn:has-text("Chris")')
        pg.wait_for_selector('.card')
        pg.reload()
        pg.wait_for_selector('.card')
        check(pg.locator('.card').count() == 2, 'stays signed in after reload (no passcode prompt)')
        pg.click('.more-btn')
        pg.click('.menu-item:has-text("Invite family")')
        pg.wait_for_selector('dialog[open] input[aria-label="Invite link"]')
        link = pg.input_value('input[aria-label="Invite link"]')
        check(link.endswith('/?code=' + CODE), 'invite modal builds the magic link')
        pg.screenshot(path=os.path.join(SHOTS, '09-invite.png'))
        c.close()

        c, pg = fresh_page()
        pg.goto(base + '?code=bogus')
        pg.wait_for_selector('input[type=password]')
        check('code=' not in pg.url, 'bad link also cleaned from address bar')
        check(pg.evaluate("localStorage.getItem('vv.code')") is None, 'bad link code is discarded, gate shown')
        # Pasting a whole invite link into the passcode box (iPhone home-screen case)
        pg.fill('input[type=password]', 'Join us! https://artificialfear.github.io/vinyl-vault/?code=' + CODE)
        pg.click('text=Open the vault')
        pg.wait_for_selector('text=Who\u2019s digging?')
        check(json.loads(pg.evaluate("localStorage.getItem('vv.code')")) == CODE, 'pasted invite link signs in')
        # App icons + link preview
        head = pg.evaluate('''() => ({
          icon: !!document.querySelector('link[rel=icon][href="img/favicon-32.png"]'),
          touch: !!document.querySelector('link[rel=apple-touch-icon]'),
          manifest: !!document.querySelector('link[rel=manifest]'),
          og: (document.querySelector('meta[property="og:image"]') || {}).content || ''
        })''')
        check(head['icon'] and head['touch'] and head['manifest'], 'favicon, home-screen icon and manifest linked')
        check(head['og'].endswith('/img/og.jpg'), 'link preview image tag present')
        statuses = pg.evaluate('''async () => Promise.all(['img/favicon-32.png','img/apple-touch-icon.png','img/icon-192.png','img/icon-512.png','img/icon-maskable-512.png','img/og.jpg','manifest.webmanifest']
          .map(u => fetch(u).then(r => r.status)))''')
        check(all(x == 200 for x in statuses), 'all icon/preview files exist')
        c.close()
        browser.close()
    srv.shutdown()
    check(not errors, 'no console/page errors' + ('' if not errors else ': ' + '; '.join(errors[:5])))
    print('\n%s' % ('ALL PASSED' if not failures else '%d FAILED' % len(failures)))
    sys.exit(1 if failures else 0)

if __name__ == '__main__':
    main()
