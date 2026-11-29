"""Stamp content hashes onto asset URLs in index.html so phones don't serve stale files.
Run before every commit:  python3 stamp.py
"""
import hashlib, os, re

ROOT = os.path.dirname(os.path.abspath(__file__))
INDEX = os.path.join(ROOT, 'index.html')

html = open(INDEX, encoding='utf-8').read()

def stamp(match):
    name = match.group(1)
    digest = hashlib.sha256(open(os.path.join(ROOT, name), 'rb').read()).hexdigest()[:10]
    return '%s?v=%s' % (name, digest)

new = re.sub(r'\b((?:js/\w+|config)\.js|(?:styles|themes)\.css)\?v=[\w-]+', stamp, html)
if new != html:
    open(INDEX, 'w', encoding='utf-8').write(new)
    print('index.html stamped')
else:
    print('index.html already current')
