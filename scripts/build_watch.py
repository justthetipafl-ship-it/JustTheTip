#!/usr/bin/env python3
"""The small file behind the fixture page's Closest / Highest scoring / Top teams / Best to watch.

  python3 scripts/build_watch.py              # writes data/watch.json
  python3 scripts/build_watch.py --selftest

The home page loads fixtures and prices only: results and game logs are megabytes and it has no other
use for them. So this boils the season down to what ranking a game needs:

  teams  {team: [games, average margin, average game total, rank by margin]}
  stars  {team: [[name, games missed since he last played], ...]}   who a neutral would tune in for
  home   the average home margin, so an even game can be judged before a spread is up
  hiTotal, hiPair   a high game total: the top quarter of bookmakers' totals this season, and the
                    same for two teams' own averages, for a game with no total up yet

Tested on earlier seasons (24 Dec 2026), ranking by the teams' results up to that day. NBA, 2,615
games: the most even fifth finished within 5 points 29% of the time against 19% of the biggest
mismatches; the highest-scoring fifth averaged 237 points against 219. NHL totals hardly separate
(6.3 v 6.1), so the page does not offer them there.
"""
import collections
import datetime
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_custom_signals as B

MIN = {'nba': 8, 'nbl': 5, 'nhl': 8, 'nfl': 5}       # games before a team is ranked


def quarter(vals):
    v = sorted(vals)
    return round(v[int(len(v) * 0.75)], 1) if len(v) >= 12 else None


def strength(results, least):
    """results: one season's rows. -> (teams, average home margin)"""
    rows = [r for r in results if r.get('hs') is not None and r.get('as') is not None]
    got = collections.defaultdict(list)
    for r in rows:
        got[r['home']].append((r['hs'] - r['as'], r['hs'] + r['as']))
        got[r['away']].append((r['as'] - r['hs'], r['hs'] + r['as']))
    avg = {t: (len(v), sum(x[0] for x in v) / len(v), sum(x[1] for x in v) / len(v)) for t, v in got.items() if len(v) >= least}
    teams = {t: [n, round(m, 2), round(tot, 1), 1 + sum(1 for x in avg.values() if x[1] > m)] for t, (n, m, tot) in sorted(avg.items())}
    return teams, round(sum(r['hs'] - r['as'] for r in rows) / len(rows), 2) if rows else 0


def stars(sport, logs):
    """The two men who score most for each team (points; skaters' points in hockey), among regulars.
    Football: the quarterback who has thrown most, and the man with most yards from scrimmage."""
    team_days, mine, last = collections.defaultdict(set), collections.defaultdict(list), {}
    for r in sorted(logs, key=lambda r: r['Date']):
        team_days[r['Team']].add(r['Date'])
        last[r['Player']] = r['Team']
        mine[(r['Player'], r['Team'])].append(r)
    pick = collections.defaultdict(list)
    for (p, t), rs in mine.items():
        if last[p] != t or len(rs) < 5:
            continue
        ave = lambda k: sum(r.get(k) or 0 for r in rs) / float(len(rs))
        miss = sum(1 for d in team_days[t] if d > rs[-1]['Date'])
        if sport == 'nfl':
            if rs[-1].get('pos') == 'QB':
                pick[(t, 'qb')].append((sum(r.get('passAtt') or 0 for r in rs), p, miss))
            else:
                pick[(t, 'x')].append((ave('recYds') + ave('rushYds'), p, miss))
        elif ave('toiMin' if sport == 'nhl' else 'minutes') >= {'nba': 28, 'nbl': 25, 'nhl': 16}[sport]:
            pick[(t, 'x')].append((ave('points'), p, miss))
    out = collections.defaultdict(list)
    for (t, kind), v in sorted(pick.items()):
        for _, p, miss in sorted(v, key=lambda x: (-x[0], x[1]))[:1 if sport == 'nfl' else 2]:
            out[t].append([p, miss])
    return dict(out)


def season(sport, results, logs, archive):
    res = [r for r in results if r.get('season') is not None]
    if not res:
        return None
    new = max(str(r['season']) for r in res)
    teams, home = strength([r for r in res if str(r['season']) == new], MIN[sport])
    marks = {}
    for d in archive:
        for m in d.get('matchOdds') or []:
            pts = (m.get('total') or {}).get('points')
            if pts and m.get('start'):
                marks[(m['home'], m['away'], m['start'][:10])] = float(pts)
    t = list(teams.values())
    pairs = [(a[2] + b[2]) / 2 for i, a in enumerate(t) for b in t[i + 1:]]
    return {'teams': teams, 'home': home, 'stars': stars(sport, logs), 'hiTotal': quarter(marks.values()), 'hiPair': quarter(pairs)}


def main():
    if '--selftest' in sys.argv:
        return selftest()
    root = sys.argv[sys.argv.index('--root') + 1] if '--root' in sys.argv else '.'
    path = os.path.join(root, 'data', 'watch.json')
    out = {'updated': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%MZ'), 'sports': {}}
    for sport in ('nba', 'nfl', 'nhl', 'nbl'):
        d = os.path.join(root, sport, 'data')
        try:
            results = json.load(open(os.path.join(d, 'results.json'), encoding='utf-8'))
            s = season(sport, results, B.season_logs(root, sport), B.load_archive(root, sport))
        except (OSError, ValueError) as e:
            print('%s: %s' % (sport, e))
            continue
        if s and s['teams']:
            out['sports'][sport] = s
            top = sorted(s['teams'], key=lambda t: s['teams'][t][3])[:5]
            print('%s: %d teams, home margin %+.1f, best %s, high total %s, stars for %d teams' % (sport, len(s['teams']), s['home'], ' '.join(top), s['hiTotal'], len(s['stars'])))
    if not out['sports']:
        print('nothing to write')
        return 1
    os.makedirs(os.path.dirname(path), exist_ok=True)
    json.dump(out, open(path, 'w', encoding='utf-8'), separators=(',', ':'))
    return 0


def selftest():
    bad = []

    def ok(name, cond, detail=''):
        print(('  ok   ' if cond else '  FAIL ') + name + ('' if cond else '  %s' % (detail,)))
        if not cond:
            bad.append(name)
    res = [{'season': 2027, 'home': 'AA', 'away': 'BB', 'hs': 110, 'as': 100}] * 5 + [{'season': 2027, 'home': 'BB', 'away': 'AA', 'hs': 90, 'as': 96}] * 5 + [{'season': 2026, 'home': 'BB', 'away': 'AA', 'hs': 200, 'as': 0}]
    s = season('nba', res, [], [])
    ok('this season only, margin from each team\'s side', s['teams'] == {'AA': [10, 8.0, 198.0, 1], 'BB': [10, -8.0, 198.0, 2]}, s['teams'])
    ok('the home margin', s['home'] == 2.0, s['home'])
    ok('too few games is no rank', strength(res[:3], 8)[0] == {})
    g = lambda p, d, pts, t='AA', mins=30: {'Player': p, 'Team': t, 'Date': '2026-11-%02d' % d, 'points': pts, 'minutes': mins}
    logs = [g('Star', d, 30) for d in range(1, 7)] + [g('Second', d, 20) for d in range(1, 10)] + [g('Third', d, 10) for d in range(1, 10)] + [g('Bench', d, 40, mins=10) for d in range(1, 10)] + [g('Gone', d, 50) for d in range(1, 7)] + [g('Gone', 9, 50, t='BB')]
    st = stars('nba', logs)
    ok('the two top scorers among regulars, and how many each has missed', st['AA'] == [['Star', 3], ['Second', 0]], st)
    f = lambda p, d, pos, **k: dict({'Player': p, 'Team': 'AA', 'Date': '2026-11-%02d' % d, 'pos': pos}, **k)
    st = stars('nfl', [f('Passer', d, 'QB', passAtt=30) for d in range(1, 7)] + [f('Backup', d, 'QB', passAtt=3) for d in range(1, 7)] + [f('Wideout', d, 'WR', recYds=80) for d in range(1, 7)] + [f('Runner', d, 'RB', rushYds=60) for d in range(1, 7)])
    ok('football: the starting quarterback and the top man for yards', [x[0] for x in st['AA']] == ['Passer', 'Wideout'], st)
    ok('a quarter mark needs a dozen games', quarter([1] * 11) is None and quarter(range(100)) == 75)
    print(('\nFAILED: ' + ', '.join(bad)) if bad else '\nall good')
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())
