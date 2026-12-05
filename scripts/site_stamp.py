#!/usr/bin/env python3
"""Finishing pass over the assembled site, run by the Deploy site job just before upload.

1. STABLE FILE TIMES. GitHub Pages builds each file's ETag from its modified time and its size.
   A deploy unpacks every file afresh, so every file got a new time, a new ETag, and every
   returning visitor's browser was told all 330 MB had changed - on every deploy, about four an
   hour. Here each file's time is set from a hash of its CONTENT instead: the same bytes always
   carry the same time, so an unchanged file keeps its ETag across deploys and the browser's
   "has this changed?" is answered with a 304 and no download. The dates this produces
   (2000-2008) are meaningless as dates; they are only ever compared for equality.

2. A LIST OF WHAT EXISTS. manifest.json names the data files each sport actually has, so the
   page asks only for those. It used to ask for every optional file any sport has and collect
   15 to 21 "not found" responses per game opened.
"""
import hashlib, json, os, sys

BASE = 946684800                      # 2000-01-01T00:00:00Z


def stamp(path):
    h = hashlib.sha1()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    t = BASE + int(h.hexdigest()[:7], 16)          # 28 bits: about eight and a half years of seconds
    os.utime(path, (t, t))
    return t


def main(root):
    n = 0
    manifest = {}
    for d, _dirs, files in os.walk(root):
        rel = os.path.relpath(d, root).replace(os.sep, '/')
        for fn in files:
            p = os.path.join(d, fn)
            if os.path.islink(p):
                continue
            stamp(p); n += 1
        parts = rel.split('/')
        if len(parts) == 2 and parts[1] == 'data':
            manifest[parts[0]] = sorted(f for f in files if not f.startswith('.'))
    if not manifest:
        print('site_stamp: no <sport>/data folders found - refusing to write an empty manifest')
        return 1
    out = os.path.join(root, 'manifest.json')
    with open(out, 'w') as f:
        json.dump({'files': manifest}, f, separators=(',', ':'), sort_keys=True)
    stamp(out)
    print('site_stamp: %d files stamped, manifest lists %s'
          % (n, ', '.join('%s (%d)' % (k, len(v)) for k, v in sorted(manifest.items()))))
    return 0


def selftest():
    import tempfile, shutil
    r = tempfile.mkdtemp()
    try:
        os.makedirs(os.path.join(r, 'nba', 'data')); os.makedirs(os.path.join(r, 'x'))
        for p, c in (('nba/data/a.json', b'1'), ('nba/data/b.json', b'2'), ('x/c.txt', b'1')):
            open(os.path.join(r, p), 'wb').write(c)
        assert main(r) == 0
        m = lambda p: int(os.path.getmtime(os.path.join(r, p)))
        a, b, c = m('nba/data/a.json'), m('nba/data/b.json'), m('x/c.txt')
        assert a == c and a != b, 'same bytes same time, different bytes different time'
        os.utime(os.path.join(r, 'nba/data/a.json'), (5, 5)); main(r)
        assert m('nba/data/a.json') == a, 'a re-run puts the same time back'
        man = json.load(open(os.path.join(r, 'manifest.json')))
        assert man == {'files': {'nba': ['a.json', 'b.json']}}, man
        print('selftest ok')
    finally:
        shutil.rmtree(r)


if __name__ == '__main__':
    if '--selftest' in sys.argv:
        selftest()
    else:
        sys.exit(main(sys.argv[1]))
