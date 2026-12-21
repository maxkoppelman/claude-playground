# Stamps ?v=<hash of file> onto index.html's local css/js links so browsers fetch changed files fresh.
import hashlib, os, re, sys
APP = sys.argv[1] if len(sys.argv) > 1 else os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
p = os.path.join(APP, 'index.html'); s = open(p).read()
def rep(m):
    attr, path = m.group(1), m.group(2)
    h = hashlib.sha256(open(os.path.join(APP, path), 'rb').read()).hexdigest()[:8]
    return f'{attr}="{path}?v={h}"'
s2 = re.sub(r'(src|href)="((?:js|css)/[\w./-]+\.(?:js|css))(?:\?v=[0-9a-f]+)?"', rep, s)
open(p, 'w').write(s2); print('\n'.join(l for l in s2.split('\n') if '?v=' in l))
