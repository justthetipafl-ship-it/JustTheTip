#!/usr/bin/env python3
"""Writes /data-manifest.json into the assembled site, run by the Deploy site job just before upload.

WHY. GitHub Pages builds every file's ETag from the time it was deployed, and tells browsers to
re-check after ten minutes. So after each deploy - about four an hour - a returning visitor's
browser asks "has this changed?", is told yes for every file, and downloads all of it again:
33 MB to open an NBA game. Setting the files' own modified times does not help; that was tried on
2026-12-05 and Pages ignores them.

So the page keeps its own cache, keyed by CONTENT. This file gives it the key: for every data
file a sport has, the first ten hex digits of its SHA-1. The page fetches this small manifest
fresh on every load, and for each data file either finds a stored copy with the same hash - and
makes no request at all - or fetches it once and stores it.

It also tells the page which files exist. A sport used to ask for every optional file any sport
has and collect 15 to 21 "not found" responses per game opened.

  {"files": {"nba": {"players.json": "3f2a9c1e5b", ...}, "nfl": {...}}}
"""
import hashlib, json, os, sys


def digest(path):
    h = hashlib.sha1()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()[:10]


def build(root):
    files = {}
    for name in sorted(os.listdir(root)):
        d = os.path.join(root, name, 'data')
        if not os.path.isdir(d):
            continue
        files[name] = {f: digest(os.path.join(d, f)) for f in sorted(os.listdir(d))
                       if os.path.isfile(os.path.join(d, f)) and not f.startswith('.')}
    return files


def main(root):
    files = build(root)
    if not files or not any(files.values()):
        print('site_stamp: no <sport>/data folders found - refusing to write an empty manifest')
        return 1
    with open(os.path.join(root, 'data-manifest.json'), 'w') as f:
        json.dump({'files': files}, f, separators=(',', ':'), sort_keys=True)
    print('site_stamp: manifest lists %s'
          % ', '.join('%s (%d)' % (k, len(v)) for k, v in sorted(files.items())))
    return 0


def selftest():
    import tempfile, shutil
    r = tempfile.mkdtemp()
    try:
        os.makedirs(os.path.join(r, 'nba', 'data', 'sub')); os.makedirs(os.path.join(r, 'x'))
        for p, c in (('nba/data/a.json', b'1'), ('nba/data/b.json', b'2'), ('x/c.txt', b'1'),
                     ('nba/data/sub/deep.json', b'3')):
            open(os.path.join(r, p), 'wb').write(c)
        assert main(r) == 0
        man = json.load(open(os.path.join(r, 'data-manifest.json')))['files']
        assert list(man) == ['nba'] and sorted(man['nba']) == ['a.json', 'b.json'], man
        assert man['nba']['a.json'] != man['nba']['b.json'] and len(man['nba']['a.json']) == 10
        first = dict(man['nba'])
        open(os.path.join(r, 'nba/data/b.json'), 'wb').write(b'22'); main(r)
        again = json.load(open(os.path.join(r, 'data-manifest.json')))['files']['nba']
        assert again['a.json'] == first['a.json'] and again['b.json'] != first['b.json']
        print('selftest ok')
    finally:
        shutil.rmtree(r)


if __name__ == '__main__':
    if '--selftest' in sys.argv:
        selftest()
    else:
        sys.exit(main(sys.argv[1]))
