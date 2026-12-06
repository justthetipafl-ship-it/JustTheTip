#!/usr/bin/env python3
"""DATA GUARD. The last check before any job publishes to the data branch.

    python3 scripts/data_guard.py --before <git tree-ish> [--root .] [--changes FILE]
    python3 scripts/data_guard.py --selftest

WHY. Every incident this site has had with its data was a build that ran "successfully" on bad
input and published the result:

  1 Dec 2026  a source returned an auth error, the NBA build read that as "this season is not
              published yet", and rebuilt the whole tool on last season.
  6 Dec 2026  the bet entry page wrote a four-bet ledger where 1,086 had been.

Each builder can guard itself, and the NBA one now does, but that is a guard per builder and the
next builder will not have one. This sits in the one place every job goes through - data-out -
and compares what the job is about to publish with what was there when the job started. It knows
nothing about how any file is built. It only knows what a refresh never legitimately does:

  - step a sport back a season
  - lose a large share of a sport's players, or of this season's game logs
  - shrink a ledger (bets and graded signals are only ever added to or settled)
  - publish a data file that is empty or is not JSON

A job that trips it publishes NOTHING, fails red, and the site keeps the files it had.
To publish through it on purpose (a deliberate rebuild), set JTT_GUARD=off for that run.
"""
import argparse, json, os, subprocess, sys

PLAYERS_DROP = 0.25      # a refresh that loses a quarter of a sport's players is not a refresh
LOGS_DROP = 0.10         # nor one that loses a tenth of this season's games
LEDGER_DROP = 0.005      # ledgers only grow; half a percent allows a de-duplication pass
MIN_BASE = 40            # below this many rows a percentage means nothing

def as_rows(obj, *keys):
    if isinstance(obj, list):
        return obj
    if isinstance(obj, dict):
        for k in keys:
            if isinstance(obj.get(k), list):
                return obj[k]
    return None

def season_of(meta):
    try:
        return int(str((meta or {}).get('currentSeason') or 0)[:4] or 0)
    except ValueError:
        return 0

def season_rows(get, sport, meta):
    """How many game-log rows the sport has for its current season, or None if it cannot be told."""
    cur = str((meta or {}).get('currentSeason') or '')
    if not cur:
        return None
    per = get('%s/data/gamelogs_%s.json' % (sport, cur))
    if per is not None:
        rows = as_rows(per, 'rows', 'gamelogs')
        return len(rows) if rows is not None else None
    one = get('%s/data/gamelogs.json' % sport)
    rows = as_rows(one, 'rows', 'gamelogs')
    if rows is None:
        return None
    return sum(1 for r in rows if isinstance(r, dict) and str(r.get('Year', r.get('year'))) == cur)

def check(old, new, changed=None):
    """old(path), new(path) -> parsed JSON, None when absent, or the string 'BAD' when present
    and unreadable. `changed` limits the work to sports and ledgers this job touched."""
    problems, notes = [], []
    touched = lambda prefix: changed is None or any(p.startswith(prefix) for p in changed)

    for p in sorted(changed or []):
        if p.endswith('.json') and new(p) == 'BAD':
            problems.append('%s is empty or is not JSON' % p)

    sports = sorted({p.split('/')[0] for p in (changed or []) if '/data/' in p and not p.startswith('data/')}) \
        if changed is not None else ['nba', 'nfl', 'nhl', 'nbl', 'mlb', 'AFL']
    for s in sports:
        om, nm = old('%s/data/meta.json' % s), new('%s/data/meta.json' % s)
        if isinstance(om, dict) and isinstance(nm, dict):
            a, b = season_of(om), season_of(nm)
            if a and b and b < a:
                problems.append('%s: season would step back from %s to %s' % (s, a, b))
        op, np_ = old('%s/data/players.json' % s), new('%s/data/players.json' % s)
        a, b = as_rows(op, 'players'), as_rows(np_, 'players')
        if a is not None and b is not None and len(a) >= MIN_BASE and len(b) < len(a) * (1 - PLAYERS_DROP):
            problems.append('%s: players would fall from %d to %d' % (s, len(a), len(b)))
        if isinstance(om, dict) and isinstance(nm, dict) and season_of(om) == season_of(nm):
            a, b = season_rows(old, s, om), season_rows(new, s, nm)
            if a is not None and b is not None:
                if a >= MIN_BASE and b < a * (1 - LOGS_DROP):
                    problems.append("%s: this season's game logs would fall from %d to %d rows" % (s, a, b))
                else:
                    notes.append("%s: this season's game logs %d -> %d" % (s, a, b))

    for path, keys, what in (('data/results.json', ('bets',), 'the bet ledger'),
                             ('data/signal_log.json', ('rows', 'signals', 'log'), 'the signal ledger')):
        if not touched(path):
            continue
        a, b = as_rows(old(path), *keys), as_rows(new(path), *keys)
        if a is None or b is None:
            continue
        if len(a) >= MIN_BASE and len(b) < len(a) * (1 - LEDGER_DROP):
            problems.append('%s would shrink from %d to %d rows' % (what, len(a), len(b)))
        else:
            notes.append('%s %d -> %d' % (what, len(a), len(b)))
    return problems, notes

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--before'); ap.add_argument('--root', default='.')
    ap.add_argument('--changes'); ap.add_argument('--selftest', action='store_true')
    a = ap.parse_args()
    if a.selftest:
        return selftest()
    if os.environ.get('JTT_GUARD', '').lower() == 'off':
        print('data guard: switched off for this run (JTT_GUARD=off)'); return 0
    if not a.before:
        print('data guard: no --before given'); return 2
    changed = None
    if a.changes and os.path.exists(a.changes):
        parts = open(a.changes, 'rb').read().split(b'\0')
        changed = [parts[i + 1].decode() for i in range(0, len(parts) - 1, 2) if parts[i] != b'D']
    cache_o, cache_n = {}, {}
    def old(p):
        if p not in cache_o:
            r = subprocess.run(['git', 'show', '%s:%s' % (a.before, p)], capture_output=True)
            try:
                cache_o[p] = json.loads(r.stdout) if r.returncode == 0 else None
            except ValueError:
                cache_o[p] = None                    # an unreadable OLD file is nothing to compare with
        return cache_o[p]
    def new(p):
        if p not in cache_n:
            f = os.path.join(a.root, p)
            if not os.path.exists(f):
                cache_n[p] = None
            else:
                try:
                    raw = open(f, 'rb').read()
                    cache_n[p] = json.loads(raw) if raw.strip() else 'BAD'
                except ValueError:
                    cache_n[p] = 'BAD'
        return cache_n[p]
    problems, notes = check(old, new, changed)
    for n in notes:
        print('  ' + n)
    if problems:
        for p in problems:
            print('::error::data guard: ' + p)
        print('data guard: NOTHING PUBLISHED. The site keeps the files it had. If this change is '
              'intended, run the job again with JTT_GUARD=off.')
        return 1
    print('data guard: ok (%s file(s) checked)' % (len(changed) if changed is not None else 'all'))
    return 0

def selftest():
    P = lambda n: [{'name': 'p%d' % i} for i in range(n)]
    L = lambda n, y: [{'Year': str(y)} for _ in range(n)]
    base = {'nba/data/meta.json': {'currentSeason': '2027'}, 'nba/data/players.json': P(500),
            'nba/data/gamelogs_2027.json': L(6000, 2027),
            'nfl/data/meta.json': {'currentSeason': '2026'}, 'nfl/data/players.json': P(2300),
            'nfl/data/gamelogs.json': L(9000, 2026) + L(20000, 2025),
            'data/results.json': {'bets': P(1086)}, 'data/signal_log.json': {'rows': P(13000)}}
    def run(change, changed):
        newd = dict(base); newd.update(change)
        return check(lambda p: base.get(p), lambda p: newd.get(p), changed)[0]
    ok = lambda why, got, want: (print(('  ok   ' if bool(got) == want else '  FAIL ') + why + (' -> ' + '; '.join(got) if got else '')), bool(got) == want)[1]
    res = [
        ok('an ordinary refresh passes', run({'nba/data/players.json': P(503), 'nba/data/gamelogs_2027.json': L(6100, 2027)},
                                             ['nba/data/players.json', 'nba/data/gamelogs_2027.json', 'nba/data/meta.json']), False),
        ok('1 Dec: the NBA rebuilt on last season is stopped',
           run({'nba/data/meta.json': {'currentSeason': '2026'}}, ['nba/data/meta.json']), True),
        ok('6 Dec: a four-bet ledger over 1,086 is stopped', run({'data/results.json': {'bets': P(4)}}, ['data/results.json']), True),
        ok('adding bets passes', run({'data/results.json': {'bets': P(1090)}}, ['data/results.json']), False),
        ok('losing a third of the players is stopped', run({'nfl/data/players.json': P(1500)}, ['nfl/data/players.json']), True),
        ok("losing this season's logs in a single-file sport is stopped",
           run({'nfl/data/gamelogs.json': L(100, 2026) + L(20000, 2025)}, ['nfl/data/gamelogs.json']), True),
        ok('a new season starting (fewer rows, later season) passes',
           run({'nba/data/meta.json': {'currentSeason': '2028'}, 'nba/data/gamelogs_2028.json': L(30, 2028)},
               ['nba/data/meta.json', 'nba/data/gamelogs_2028.json']), False),
        ok('an empty or broken JSON file is stopped', run({'nhl/data/odds.json': 'BAD'}, ['nhl/data/odds.json']), True),
        ok('a job that only touched odds is not judged on files it did not touch',
           run({'nba/data/odds.json': {'lines': []}}, ['nba/data/odds.json']), False),
        ok('the signal ledger shrinking is stopped', run({'data/signal_log.json': {'rows': P(9000)}}, ['data/signal_log.json']), True),
    ]
    print('data guard selftest: %d of %d' % (sum(res), len(res)))
    return 0 if all(res) else 1

if __name__ == '__main__':
    sys.exit(main())
