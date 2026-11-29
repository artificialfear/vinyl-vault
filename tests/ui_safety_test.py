"""UI test for 1.13.0 safety net + value history: delete → Undo, More… → Recently deleted → Restore,
est. value box → Value over time (chart, risers/fallers, nightly status).
Run: python3 tests/ui_safety_test.py
"""
import copy, datetime, functools, http.server, json, os, sys, threading
from playwright.sync_api import sync_playwright

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ui_test as base

ROOT, API, CODE = base.ROOT, base.API, base.CODE
SHOTS = os.path.join(base.SHOTS, 'safety')
os.makedirs(SHOTS, exist_ok=True)
DELETED = []
CALLS = []


def day(n):
    return (datetime.date.today() - datetime.timedelta(days=n)).isoformat()


def handle(body):
    CALLS.append(body)
    a = body.get('action')
    if body.get('code') == CODE:
        if a in ('ping', 'list'):
            out = base.handle(body); out['nightly'] = {'at': '2026-11-30T08:00:00Z', 'refreshed': 212, 'waiting': 188}; return out
        if a == 'delete':
            r = next(x for x in base.DB['records'] if x['id'] == body['id'])
            base.DB['records'].remove(r); d = dict(r); d['deletedAt'] = datetime.datetime.utcnow().isoformat() + 'Z'; DELETED.append(d)
            return {'ok': True, 'id': body['id']}
        if a == 'deleted':
            return {'ok': True, 'records': [d for d in DELETED if d['owner'] == body['owner']]}
        if a == 'restore':
            d = next(x for x in DELETED if x['id'] == body['id']); DELETED.remove(d)
            r = {k: v for k, v in d.items() if k != 'deletedAt'}; base.DB['records'].append(r); return {'ok': True, 'record': r}
        if a == 'history':
            mat = [r for r in base.DB['records'] if r['owner'] == 'Mat']
            lat = next(r for r in mat if r['title'] == 'Lateralus')
            return {'ok': True, 'points': [{'date': day(60), 'value': 90, 'count': 3}, {'date': day(30), 'value': 120, 'count': 3}, {'date': day(7), 'value': 140, 'count': 3}],
                    'risers': [{'id': lat['id'], 'title': 'Lateralus', 'artist': 'Tool', 'coverUrl': lat['coverUrl'], 'from': 80, 'to': 120, 'change': 40, 'since': day(30)}],
                    'fallers': [], 'nightly': {'at': '2026-11-30T08:00:00Z', 'refreshed': 212, 'waiting': 188}}
    return base.handle(body)


def main():
    base.DB.clear(); base.DB.update(copy.deepcopy(base.PRISTINE))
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
        ctx = browser.new_context(service_workers='block', viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True)
        ctx.add_init_script("if (!sessionStorage.getItem('i')) { sessionStorage.setItem('i','1'); localStorage.setItem('vv.code', JSON.stringify('%s')); localStorage.setItem('vv.me', JSON.stringify('Mat')); }" % CODE)
        page = ctx.new_page()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.route('**/config.js*', lambda r: r.fulfill(content_type='application/javascript', body="window.VV_CONFIG={API_URL:'%s'};" % API))
        page.route(API, lambda r: r.fulfill(content_type='application/json', body=json.dumps(handle(json.loads(r.request.post_data)))))
        page.route('https://img.test/**', lambda r: r.fulfill(content_type='image/svg+xml', body=base.cover_svg(r.request.url)))
        page.goto(url)
        page.wait_for_selector('.card')
        n0 = page.locator('.card').count()

        print('delete + undo')
        page.click('.card:has-text("Lateralus")'); page.wait_for_selector('dialog[open] .detail')
        page.click('dialog button:has-text("Delete")'); page.click('dialog button:has-text("Tap again to delete")')
        page.wait_for_selector('#toast.show:has-text("Record deleted")')
        check(page.locator('.card').count() == n0 - 1, 'the record disappears from the crate')
        check('undo' in page.inner_text('#toast').lower(), 'the pop-up offers Undo')
        page.click('#toast .toast-btn')
        page.wait_for_selector('#toast.show:has-text("Restored: Lateralus")')
        check(page.locator('.card').count() == n0 and page.locator('.card:has-text("Lateralus")').count() == 1, 'Undo brings it back')

        print('recently deleted')
        page.click('.card:has-text("Meliora")'); page.wait_for_selector('dialog[open] .detail')
        page.click('dialog button:has-text("Delete")'); page.click('dialog button:has-text("Tap again to delete")')
        page.wait_for_selector('#toast.show:has-text("Record deleted")'); page.wait_for_timeout(300)
        page.click('.more-btn'); page.click('.menu-item:has-text("Recently deleted")')
        page.wait_for_selector('.deleted-row')
        row = page.inner_text('.deleted-row')
        check('Meliora' in row and '30 days left' in row, 'Recently deleted lists it with days left (%s)' % row.replace('\n', ' | '))
        page.screenshot(path=os.path.join(SHOTS, '01-recently-deleted.png'))
        page.click('.deleted-row button:has-text("Restore")')
        page.wait_for_selector('#toast.show:has-text("Restored: Meliora")')
        check(page.locator('.deleted-row').count() == 0 and 'All restored' in page.inner_text('.deleted-list'), 'Restore removes it from the list')
        page.click('dialog [aria-label=Close]')
        check(page.locator('.card:has-text("Meliora")').count() == 1, 'and it’s back in the crate')

        print('value over time')
        page.click('.stat-btn')
        page.wait_for_selector('.vh-chart')
        dots = page.locator('.vh-dot').count()
        check(dots == 4, '3 weekly snapshots + today on the chart (%d)' % dots)
        check(page.locator('.vh-dot.live').count() == 1, 'today’s value is marked as live')
        txt = page.inner_text('dialog')
        check('Going up' in txt and 'Lateralus' in txt and '+$40.00' in txt and '$80.00 → $120.00' in txt, 'biggest riser listed with from → to')
        check('212 updated' in txt and '188 waiting' in txt, 'nightly status shown')
        check('since' in page.inner_text('.vh-summary'), 'summary of change since the first snapshot')
        page.screenshot(path=os.path.join(SHOTS, '02-value-over-time.png'))
        page.click('.vh-move:has-text("Lateralus")')
        page.wait_for_selector('dialog[open] .detail')
        check('Lateralus' in page.inner_text('dialog h2'), 'tapping a riser opens that record')
        check(next(c for c in CALLS if c.get('action') == 'history')['media'] == 'vinyl', 'asks for the vinyl history')
        ctx.close()
        browser.close()
    srv.shutdown()
    check(not errors, 'no page errors' + ('' if not errors else ': ' + '; '.join(errors[:5])))
    print('\n%s' % ('ALL PASSED' if not failures else '%d FAILED' % len(failures)))
    sys.exit(1 if failures else 0)


if __name__ == '__main__':
    main()
