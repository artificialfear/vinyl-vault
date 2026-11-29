"""Guards the multi-file layout (1.13.0): every js/*.js is loaded by index.html (main.js last), each parses,
no top-level name is defined twice across files, and none shadows a browser global.
Run: python3 tests/structure_test.py
"""
import glob, os, re, subprocess, sys
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
failures = []


def check(cond, msg):
    print(('  ✓ ' if cond else '  ✗ ') + msg)
    if not cond:
        failures.append(msg)


files = sorted(os.path.basename(f) for f in glob.glob(os.path.join(ROOT, 'js', '*.js')))
html = open(os.path.join(ROOT, 'index.html')).read()
loaded = re.findall(r'<script src="js/(\w+\.js)\?v=\w+"></script>', html)
check(sorted(loaded) == files, 'index.html loads every js file (%s)' % ', '.join(loaded))
check(loaded and loaded[-1] == 'main.js', 'main.js loads last')
check(loaded and loaded[0] == 'core.js', 'core.js loads first')
check(not os.path.exists(os.path.join(ROOT, 'app.js')), 'the old app.js is gone')
sw = os.path.join(ROOT, 'sw.js')
if os.path.exists(sw):
    swtext = open(sw).read()
    check(all('js/' + f in swtext for f in files), 'sw.js caches every js file for offline use')

names = {}
for f in files:
    src = open(os.path.join(ROOT, 'js', f)).read()
    r = subprocess.run(['node', '--check', os.path.join(ROOT, 'js', f)], capture_output=True, text=True)
    check(r.returncode == 0, '%s parses' % f)
    check(src.split('\n')[3].strip() == "'use strict';", '%s is strict' % f)
    for m in re.finditer(r'^(?:function|var|let|const) ([A-Za-z_$][\w$]*)', src, re.M):
        names.setdefault(m.group(1), []).append(f)
dups = {n: fs for n, fs in names.items() if len(fs) > 1}
check(not dups, 'no top-level name is defined twice (%s)' % dups)

with sync_playwright() as p:
    b = p.chromium.launch(channel='chromium')
    page = b.new_page()
    page.set_content('<html><body></body></html>')
    hits = page.evaluate('(n) => n.filter(x => x in window)', list(names))
    b.close()
check(not hits, '%d top-level names, none shadows a browser global %s' % (len(names), hits or ''))

print('\n%s' % ('ALL PASSED' if not failures else '%d FAILED' % len(failures)))
sys.exit(1 if failures else 0)
