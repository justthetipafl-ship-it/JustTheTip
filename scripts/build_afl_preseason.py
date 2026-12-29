#!/usr/bin/env python3
"""AFL before Round 1: who is at which team now, and the games that have a time.

    python3 scripts/build_afl_preseason.py           # -> AFL/preseason.json
    python3 scripts/build_afl_preseason.py --check   # fails if the file is out of date

The stats files stop at the 2026 Grand Final, so every player who moved is still at his old team in
them. The 2027 team comes from AFL/supercoach_prices.csv, which lists every player on a list. The
game times come from AFL/fixture_2027_times.csv, and each one has to be a game in AFL/fixture_2027.csv
for that round, home and away the same way round, or this stops.
"""
import csv, datetime, json, os, sys
from zoneinfo import ZoneInfo

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'AFL')


def rows(name):
    with open(os.path.join(ROOT, name), encoding='utf-8') as f:
        return [r for r in csv.reader(line for line in f if not line.startswith('#')) if r]


def build():
    teams = {}
    for name, team, *_ in rows('supercoach_prices.csv')[1:]:
        have = teams.setdefault(name.strip(), [])
        if team.strip() not in have:
            have.append(team.strip())
    known = {(r[0], r[1], r[2]) for r in rows('fixture_2027.csv')}
    fixture = []
    for rnd, home, away, date, time, zone, venue in rows('fixture_2027_times.csv')[1:]:
        if (rnd, home, away) not in known:
            sys.exit('not in fixture_2027.csv: round %s, %s v %s' % (rnd, home, away))
        utc = datetime.datetime.fromisoformat(date + 'T' + time).replace(tzinfo=ZoneInfo(zone)).astimezone(datetime.timezone.utc)
        fixture.append({'home': home, 'away': away, 'venue': venue, 'round': int(rnd), 'date': date, 'time': time, 'utc': utc.strftime('%Y-%m-%dT%H:%M:%SZ')})
    fixture.sort(key=lambda g: g['utc'])
    return {'season': 2027, 'teams': teams, 'fixture': fixture}


if __name__ == '__main__':
    out, path = json.dumps(build(), ensure_ascii=False, separators=(',', ':')) + '\n', os.path.join(ROOT, 'preseason.json')
    if '--check' in sys.argv:
        ok = os.path.exists(path) and open(path, encoding='utf-8').read() == out
        print('AFL/preseason.json is ' + ('current' if ok else 'OUT OF DATE: run scripts/build_afl_preseason.py'))
        sys.exit(0 if ok else 1)
    open(path, 'w', encoding='utf-8').write(out)
    d = json.loads(out)
    print(len(d['teams']), 'players,', len(d['fixture']), 'games')
