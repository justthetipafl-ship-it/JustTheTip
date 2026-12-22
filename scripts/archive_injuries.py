#!/usr/bin/env python3
"""Keep what the injury report SAID, and when.

  python3 scripts/archive_injuries.py nba nhl nfl     # <sport>/injury-history/<UTC date>.json.gz
  python3 scripts/archive_injuries.py --selftest

injury.json is overwritten every pull, so the only record of who was out has been who played. That
knows about late scratches nobody could have seen in time, and testing "a teammate is out" on it
would flatter the rule. This keeps each status with the first and last time it was seen, so a test
can ask what was public before tip-off.

A day's file is added to through the day. A pull is stamped with the report's own time where the
sport has an injury_meta.json, so a fetch that was skipped or failed does not look like a fresh one.
A sport without one (NFL) is only kept when the report has changed since the last pull kept, stamped
with the time the change was noticed: an old list sitting there is not a new report.
"""
import datetime
import gzip
import hashlib
import json
import os
import sys
import tempfile


def read(path):
    try:
        with (gzip.open(path, 'rt', encoding='utf-8') if path.endswith('.gz') else open(path, encoding='utf-8')) as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return None


def merge(day, rows, stamp):
    """day: the file so far or None. -> the file with this pull in it, or None if nothing is new."""
    day = day or {'pulls': [], 'rows': []}
    if stamp in day['pulls']:
        return None
    at = {(r['Team'], r['Player'], r['Status']): r for r in day['rows']}
    for r in rows:
        if not r.get('Player') or not r.get('Status'):
            continue
        k = (r.get('Team') or '', r['Player'], r['Status'])
        if k in at:
            at[k]['last'] = max(at[k]['last'], stamp)
            at[k]['first'] = min(at[k]['first'], stamp)
        else:
            at[k] = {'Team': k[0], 'Player': k[1], 'Status': k[2], 'Injury': r.get('Injury') or '', 'first': stamp, 'last': stamp}
    day['rows'] = [at[k] for k in sorted(at)]
    day['pulls'] = sorted(day['pulls'] + [stamp])
    return day


def run(root, sport, now):
    rows = read(os.path.join(root, sport, 'data', 'injury.json'))
    if not isinstance(rows, list) or not rows:
        return '%s: no report' % sport
    own = (read(os.path.join(root, sport, 'data', 'injury_meta.json')) or {}).get('updated')
    stamp, folder = own or now, os.path.join(root, sport, 'injury-history')
    path = os.path.join(folder, stamp[:10] + '.json.gz')
    sig = hashlib.sha1(json.dumps(rows, sort_keys=True).encode('utf-8')).hexdigest()[:12]
    if not own:
        kept = sorted(f for f in (os.listdir(folder) if os.path.isdir(folder) else []) if f.endswith('.json.gz'))
        if kept and (read(os.path.join(folder, kept[-1])) or {}).get('sig') == sig:
            return '%s: unchanged since it was last kept' % sport
    day = merge(read(path), rows, stamp)
    if day is None:
        return '%s: %s already kept' % (sport, stamp)
    day['sport'], day['sig'] = sport, sig
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'wb') as raw, gzip.GzipFile(fileobj=raw, mode='wb', mtime=0) as gz:   # same content, same bytes
        gz.write(json.dumps(day, separators=(',', ':')).encode('utf-8'))
    return '%s: %s kept, %d rows from %d pulls today' % (sport, stamp, len(day['rows']), len(day['pulls']))


def selftest():
    bad = []

    def ok(name, cond, detail=''):
        print(('  ok   ' if cond else '  FAIL ') + name + ('' if cond else '  %s' % (detail,)))
        if not cond:
            bad.append(name)
    root = tempfile.mkdtemp()
    os.makedirs(os.path.join(root, 'nba', 'data'))

    def put(rows, up):
        json.dump(rows, open(os.path.join(root, 'nba', 'data', 'injury.json'), 'w'))
        json.dump({'updated': up}, open(os.path.join(root, 'nba', 'data', 'injury_meta.json'), 'w'))
    f = os.path.join(root, 'nba', 'injury-history', '2026-12-22.json.gz')
    put([{'Team': 'A', 'Player': 'P', 'Status': 'Questionable', 'Injury': 'Knee'}], '2026-12-22T05:00Z')
    run(root, 'nba', 'x')
    put([{'Team': 'A', 'Player': 'P', 'Status': 'Out', 'Injury': 'Knee'}], '2026-12-22T23:00Z')
    run(root, 'nba', 'x')
    d = read(f)
    ok('a change of status keeps both, with their times', [(r['Status'], r['first'], r['last']) for r in d['rows']] == [('Out', '2026-12-22T23:00Z', '2026-12-22T23:00Z'), ('Questionable', '2026-12-22T05:00Z', '2026-12-22T05:00Z')], d['rows'])
    before = open(f, 'rb').read()
    ok('the same report twice changes nothing', 'already kept' in run(root, 'nba', 'x') and open(f, 'rb').read() == before)
    put([{'Team': 'A', 'Player': 'P', 'Status': 'Out'}], '2026-12-22T23:30Z')
    run(root, 'nba', 'x')
    ok('a status still standing moves its last time only', [r['last'] for r in read(f)['rows'] if r['Status'] == 'Out'] == ['2026-12-22T23:30Z'] and len(read(f)['pulls']) == 3)
    os.makedirs(os.path.join(root, 'nfl', 'data'))
    g = os.path.join(root, 'nfl', 'data', 'injury.json')
    json.dump([{'Team': 'B', 'Player': 'Q', 'Status': 'Out'}], open(g, 'w'))
    run(root, 'nfl', '2026-12-22T05:00Z')
    same = [run(root, 'nfl', t) for t in ('2026-12-22T05:30Z', '2026-12-23T05:30Z')]
    json.dump([{'Team': 'B', 'Player': 'Q', 'Status': 'Doubtful'}], open(g, 'w'))
    run(root, 'nfl', '2026-12-23T06:00Z')
    ok('a report with no time of its own is kept only when it changes', all('unchanged' in x for x in same) and
       read(os.path.join(root, 'nfl', 'injury-history', '2026-12-22.json.gz'))['pulls'] == ['2026-12-22T05:00Z'] and
       read(os.path.join(root, 'nfl', 'injury-history', '2026-12-23.json.gz'))['pulls'] == ['2026-12-23T06:00Z'], same)
    ok('a sport with no report is left alone', 'no report' in run(root, 'nhl', 'x'))
    print(('\nFAILED: ' + ', '.join(bad)) if bad else '\nall good')
    return 1 if bad else 0


if __name__ == '__main__':
    if '--selftest' in sys.argv:
        sys.exit(selftest())
    t = datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%MZ')
    for s in sys.argv[1:]:
        print(run('.', s, t))
