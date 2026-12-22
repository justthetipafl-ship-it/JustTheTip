#!/usr/bin/env python3
"""The file behind My signals: every settled NBA main line this season, with what was known before
tip-off, so a reader's own rule can be tested against real prices in the browser.

  python3 scripts/build_custom_signals.py              # writes data/custom_nba.json
  python3 scripts/build_custom_signals.py --print      # what the written file holds
  python3 scripts/build_custom_signals.py --selftest

ONE ROW is one player, one market, one game: the main line as last seen before the game started,
the best over and the best under any bookmaker had on it, and whether it went over. The main line
is the two-sided line whose two prices are closest together in the last pull before tip-off.

NOTHING FROM THE FUTURE. Every other number on a row is worked out from games played on an earlier
date: how often he had cleared that line, his average, his minutes, and where the opponent ranked
for what it had given up to his position SO FAR. Only this season is used, on both sides.

A player who did not play is left out, as the bet would be void. Whole-number lines are left out:
they can tie, and there are next to none of them.

`now` carries the same facts for today's players, before a line is applied, so the page can match
today's prices with the same arithmetic the test used.
"""
import argparse
import bisect
import collections
import datetime
import glob
import gzip
import json
import os
import sys

MARKETS = ['points', 'rebounds', 'assists', 'threes', 'steals', 'blocks', 'pra', 'pr', 'pa', 'ra']
BASE = ['points', 'rebounds', 'assists', 'threes', 'steals', 'blocks']
MIN_GAMES = 5            # games before an average, minutes or an opponent's record is used
MAX_AHEAD_H = 36         # a price further from the next game than this is not matched to it
IN_PLAY_H = 4            # a price seen this soon after his team started is an in-play one
TEAMS_FOR_RANK = 25      # teams with MIN_GAMES before the opponent ranking is used
COLS = ['d', 'p', 'm', 'ln', 'o', 'u', 'w', 'h5', 'h10', 'h20', 'av', 'op', 'mn', 'mt', 'hm', 'rs',
        'a0', 'a1', 'a2', 't0', 't1', 't2', 'ls', 'pc', 'tt', 'sp']
ATTEMPTS = ['fga', 'threesAtt', 'fta']       # a0-a2 a game over his last 10, t0-t2 last 3 against before


def when(s):
    return datetime.datetime.fromisoformat(str(s).replace('Z', '')[:16])


def et_date(utc):
    """The date the game logs file a game under."""
    return (when(utc) - datetime.timedelta(hours=5)).date().isoformat()


def days(a, b):
    return (datetime.date.fromisoformat(b) - datetime.date.fromisoformat(a)).days


def played(logs):
    return [r for r in logs if r.get('st', 2) == 2 and (r.get('minutes') or 0) > 0]


def level(vals):
    """(a game over the last 10, last 3 against the 10 before them), both x10; None until enough games."""
    last, before = vals[-10:], vals[-13:-3]
    lv = round(sum(last) / float(len(last)) * 10) if len(vals) >= MIN_GAMES else None
    tr = round((sum(vals[-3:]) / 3.0 - sum(before) / float(len(before))) * 10) if len(before) >= MIN_GAMES else None
    return lv, tr


def player_facts(prev):
    """What is known about a player from the games in `prev` (oldest first), whatever the line:
    minutes, minutes trend, [attempts a game], [attempt trends], and whether he started his last game."""
    m10, mt = level([r['minutes'] for r in prev])
    att = [level([r.get(k) or 0 for r in prev]) for k in ATTEMPTS]
    return m10, mt, [a[0] for a in att], [a[1] for a in att], (1 if prev[-1].get('starter') else 0) if prev else None


class Pace:
    """Possessions a game in each team's games so far, estimated from the box score."""

    def __init__(self):
        self.games = collections.defaultdict(list)

    def add_day(self, logs):
        by = collections.defaultdict(lambda: collections.defaultdict(float))
        for r in logs:
            by[r['MatchId']][r['Team']] += (r.get('fga') or 0) + 0.44 * (r.get('fta') or 0) - (r.get('oreb') or 0) + (r.get('turnovers') or 0)
        for teams in by.values():
            for t in teams:
                self.games[t].append(sum(teams.values()) / len(teams))

    def ranks(self):
        """{team: rank}, 1 = the fastest games. {} until enough teams have enough games."""
        avg = {t: sum(v) / len(v) for t, v in self.games.items() if len(v) >= MIN_GAMES}
        return {t: 1 + sum(1 for x in avg.values() if x > avg[t]) for t in avg} if len(avg) >= TEAMS_FOR_RANK else {}


def game_lines(archive):
    """{(team, date): (game total x10, the team's own spread x10)} as last seen before the start.
    A negative spread is the favourite. The archive only holds these from 12 December 2026."""
    best = {}
    for d in archive:
        for m in d.get('matchOdds') or []:
            st, seen = m.get('start'), m.get('seen')
            if not st or not seen or when(seen) > when(st):
                continue
            k = (m['home'], m['away'], et_date(st))
            if k not in best or best[k]['seen'] <= seen:
                best[k] = m
    out = {}
    for (h, a, dt), m in best.items():
        tot, ln = (m.get('total') or {}).get('points'), m.get('line') or {}
        for t, side in ((h, 'home'), (a, 'away')):
            out[(t, dt)] = (int(round(float(tot) * 10)) if tot else None, int(round(float(ln[side]) * 10)) if ln.get(side) is not None else None)
    return out


def line_facts(vals, line):
    """How he had gone against this line: overs in his last 5, 10 and 20, and his average x10
    (halves up, as the page rounds; Python's round() goes to the even number)."""
    hit = [sum(1 for v in vals[-k:] if v > line) if len(vals) >= k else None for k in (5, 10, 20)]
    avg = int(sum(vals) / float(len(vals)) * 10 + 0.5) if len(vals) >= MIN_GAMES else None
    return hit[0], hit[1], hit[2], avg


class Allowed:
    """What each team has given up to each position, added to a date at a time."""

    def __init__(self):
        self.tot = collections.defaultdict(lambda: collections.defaultdict(float))
        self.games = collections.defaultdict(set)

    def add(self, r):
        opp = r['Opp']
        self.games[opp].add(r['MatchId'])
        for m in MARKETS:
            self.tot[(opp, r['pos'])][m] += r.get(m) or 0

    def ranks(self):
        """{(team, pos): [rank per market]}, 1 = has given up the most. {} until enough games."""
        teams = [t for t in self.games if len(self.games[t]) >= MIN_GAMES]
        if len(teams) < TEAMS_FOR_RANK:
            return {}
        out = {}
        for pos in ('G', 'F', 'C'):
            per = {t: [self.tot[(t, pos)][m] / len(self.games[t]) for m in MARKETS] for t in teams}
            for t in teams:
                out[(t, pos)] = [1 + sum(1 for x in teams if per[x][i] > per[t][i]) for i in range(len(MARKETS))]
        return out


def main_lines(rows):
    """rows: archive rows for one player, market and game -> the main line's row, or None."""
    two = [o for o in rows if o.get('over') and o.get('under') and float(o['line']) % 1 == 0.5]
    if not two:
        return None
    latest = max(o['seen'] for o in two)
    two = [o for o in two if o['seen'] == latest]
    return min(two, key=lambda o: (abs(o['over'] - o['under']), o['line']))


def match_prices(archive, logs):
    """archive: iterable of daily archive files, oldest first. -> {(player, market, game utc): row}"""
    sched = collections.defaultdict(set)
    by = collections.defaultdict(list)
    for r in logs:
        by[r['Player']].append(r)
    for v in by.values():
        v.sort(key=lambda r: r['Date'])
    days_ = list(archive)
    for d in days_:
        for g in d.get('fixture') or []:
            if g.get('utc'):
                sched[g['home']].add(g['utc'][:16])
                sched[g['away']].add(g['utc'][:16])
    sched = {k: sorted(v) for k, v in sched.items()}
    seen = {}
    for d in days_:
        for o in d.get('odds') or []:
            if o.get('market') not in MARKETS or not o.get('over') or not o.get('under'):
                continue
            rs = by.get(o['player'])
            if not rs:
                continue
            s, team = o['seen'][:16], rs[0]['Team']
            for r in rs:
                if r['Date'] <= s[:10]:
                    team = r['Team']
            games = sched.get(team) or []
            i = bisect.bisect_left(games, s)
            if i >= len(games) or (when(games[i]) - when(s)).total_seconds() > MAX_AHEAD_H * 3600:
                continue
            if i and (when(s) - when(games[i - 1])).total_seconds() < IN_PLAY_H * 3600:
                continue
            seen[(o['player'], o['market'], games[i], float(o['line']))] = o
    grouped = collections.defaultdict(list)
    for (p, m, u, _), o in seen.items():
        grouped[(p, m, u)].append(o)
    out = {}
    for k, rows in grouped.items():
        best = main_lines(rows)
        if best:
            out[k] = best
    return out


def build(logs, archive, updated=None):
    logs = sorted(played(logs), key=lambda r: (r['Date'], str(r['MatchId'])))
    archive = list(archive)
    prices, lines, pace = match_prices(archive, logs), game_lines(archive), Pace()
    want = collections.defaultdict(dict)                       # (player, date) -> {market: row}
    for (p, m, u), o in prices.items():
        want[(p, et_date(u))][m] = o
    hist, team_last, allowed = collections.defaultdict(list), {}, Allowed()
    dates = sorted({r['Date'] for r in logs})
    by_date = collections.defaultdict(list)
    for r in logs:
        by_date[r['Date']].append(r)
    players, pidx, rows = [], {}, []
    used_dates, didx = [], {}
    ranks = {}
    for d in dates:
        ranks, fast = allowed.ranks(), pace.ranks()
        for r in by_date[d]:
            got = want.get((r['Player'], d))
            if not got:
                continue
            prev = hist[r['Player']]
            m10, mt, att, trend, started = player_facts(prev)
            tot, spread = lines.get((r['Team'], d), (None, None))
            rest = min(3, days(team_last[r['Team']], d) - 1) if r['Team'] in team_last else None
            rk = ranks.get((r['Opp'], r['pos']))
            for m in MARKETS:
                o = got.get(m)
                if not o:
                    continue
                if r['Player'] not in pidx:
                    pidx[r['Player']] = len(players)
                    players.append(r['Player'])
                if d not in didx:
                    didx[d] = len(used_dates)
                    used_dates.append(d)
                h5, h10, h20, av = line_facts([x.get(m) or 0 for x in prev], float(o['line']))
                mi = MARKETS.index(m)
                rows.append([didx[d], pidx[r['Player']], mi, int(round(float(o['line']) * 10)),
                             int(round(o['over'] * 100)), int(round(o['under'] * 100)),
                             1 if (r.get(m) or 0) > float(o['line']) else 0, h5, h10, h20, av,
                             rk[mi] if rk else None, m10, mt, 1 if r.get('home') else 0, rest]
                            + att + trend + [started, fast.get(r['Opp']), tot, spread])
        for r in by_date[d]:                                    # only now does the day become history
            hist[r['Player']].append(r)
            allowed.add(r)
        for r in by_date[d]:
            team_last[r['Team']] = d
        pace.add_day(by_date[d])
    ranks = allowed.ranks()
    now = {}
    for p, prev in hist.items():
        m10, mt, att, trend, started = player_facts(prev)
        last = prev[-1]
        now[p] = {'t': last['Team'], 'pos': last['pos'], 'n': len(prev), 'mn': m10, 'mt': mt, 'a': att, 'at': trend, 'ls': started,
                  's': [sum(x.get(b) or 0 for x in prev) for b in BASE],
                  'g': [[x.get(b) or 0 for b in BASE] for x in prev[-20:]]}
    return {'updated': updated, 'sport': 'nba', 'markets': MARKETS, 'base': BASE, 'dates': used_dates,
            'players': players, 'n': len(rows), 'minGames': MIN_GAMES, 'teams': len(allowed.games),
            'cols': {c: [r[i] for r in rows] for i, c in enumerate(COLS)},
            'now': now, 'opp': {'%s|%s' % k: v for k, v in sorted(ranks.items())}, 'last': team_last, 'pace': pace.ranks()}


def load_archive(root):
    for f in sorted(glob.glob(os.path.join(root, 'nba', 'odds-history', '*.json.gz'))):
        with gzip.open(f, 'rt', encoding='utf-8') as fh:
            yield json.load(fh)


def roi(rows, side):
    n = len(rows)
    ret = sum((r[4] if side == 'over' else r[5]) / 100.0 for r in rows if r[6] == (1 if side == 'over' else 0))
    return (100.0 * (ret - n) / n) if n else None


def show(out):
    c = out['cols']
    rows = list(zip(*[c[k] for k in COLS]))
    print('%d settled main lines, %s to %s (%d dates), %d players, %d players in now, %d opponent ranks' % (
        out['n'], out['dates'][0] if out['dates'] else '-', out['dates'][-1] if out['dates'] else '-', len(out['dates']), len(out['players']), len(out['now']), len(out['opp'])))
    if rows:
        print('every over %.1f%%, every under %.1f%%' % (roi(rows, 'over'), roi(rows, 'under')))
        print('known before tip: ' + ', '.join('%s %d%%' % (k, 100 * sum(1 for x in c[k] if x is not None) / len(rows)) for k in ('h5', 'h10', 'h20', 'av', 'op', 'mn', 'mt', 'rs', 'a0', 't0', 'ls', 'pc', 'tt', 'sp')))


def selftest():
    fails = []

    def ok(name, cond, detail=''):
        print(('  ok   ' if cond else '  FAIL ') + name + ('' if cond else '  %s' % (detail,)))
        if not cond:
            fails.append(name)

    def log(p, team, opp, d, pts, mins=30, home=1, pos='G', st=2):
        return {'Player': p, 'Team': team, 'Opp': opp, 'Date': d, 'MatchId': d + '-'.join(sorted((team, opp))), 'st': st, 'minutes': mins,
                'home': home, 'pos': pos, 'points': pts, 'rebounds': 5, 'assists': 5, 'threes': 1, 'steals': 1, 'blocks': 0,
                'fga': pts, 'threesAtt': 2, 'fta': 4, 'oreb': 0, 'turnovers': 0, 'starter': 1 if mins > 25 else 0, 'pra': pts + 10, 'pr': pts + 5, 'pa': pts + 5, 'ra': 10}

    def o(line, over, under, seen, p='Al', m='points'):
        return {'player': p, 'market': m, 'line': line, 'over': over, 'under': under, 'seen': seen}
    ds = ['2026-11-%02d' % i for i in range(1, 13)]
    logs = [log('Al', 'AA', 'BB', d, 10 + i, mins=20 if i < 9 else 32) for i, d in enumerate(ds)]
    logs.append(log('Al', 'AA', 'BB', '2026-11-13', 25))
    logs.append(log('Dnp', 'AA', 'BB', '2026-11-13', 0, mins=0))
    fx = [{'home': 'AA', 'away': 'BB', 'utc': '2026-11-13T00:30Z'}, {'home': 'AA', 'away': 'BB', 'utc': '2026-11-14T00:30Z'}]
    mo = {'home': 'AA', 'away': 'BB', 'start': '2026-11-14T00:30:00'}
    arch = [{'fixture': fx, 'matchOdds': [dict(mo, seen='2026-11-13T23:00Z', total={'points': 221.5}, line={'home': -4.5, 'away': 4.5}), dict(mo, seen='2026-11-14T01:30Z', total={'points': 250.5}, line={'home': -20.5, 'away': 20.5})], 'odds': [
        o(18.5, 1.9, 1.9, '2026-11-13T20:00Z'), o(19.5, 1.85, 1.95, '2026-11-13T23:50Z'), o(17.5, 1.5, 2.6, '2026-11-13T23:50Z'),
        o(20.0, 1.9, 1.9, '2026-11-13T23:50Z'), o(30.5, 4.0, None, '2026-11-13T23:50Z'),
        o(5.5, 1.9, 1.9, '2026-11-13T02:00Z', m='assists'), o(4.5, 1.9, 1.9, '2026-11-13T23:50Z', p='Dnp')]}]
    out = build(logs, arch)
    row = dict(zip(COLS, [out['cols'][k][0] for k in COLS])) if out['n'] else {}
    ok('one row per player, market and game', out['n'] == 1, out['n'])
    ok('the main line is the closest two-sided line in the last pull, never a whole number', row.get('ln') == 195 and row.get('o') == 185, row)
    ok('a price seen while his last game was on is not taken for the next one', 2 not in out['cols']['m'], out['cols']['m'])
    ok('it settles on the box score', row.get('w') == 1 and out['dates'] == ['2026-11-13'], row)
    ok('hit counts look only at earlier games', row.get('h5') == 2 and row.get('h10') == 2 and row.get('h20') is None, row)
    ok('the average leaves the game itself out', row.get('av') == 155, row)
    ok('minutes and their trend come from earlier games', row.get('mn') == 236 and row.get('mt') == 120, row)
    ok('attempts and their trend come from earlier games', (row.get('a0'), row.get('a1'), row.get('t0')) == (165, 20, 60), row)
    ok('starting is what he did last game, not this one', row.get('ls') == 1 and row.get('pc') is None, row)
    ok('the game total and spread are the last ones before the start', (row.get('tt'), row.get('sp')) == (2215, -45), row)
    ok('back to back is nought days of rest', row.get('rs') == 0, row)
    ok('no opponent rank until enough teams have played', row.get('op') is None, row)
    ok('a player who did not play is not a row', 'Dnp' not in out['players'], out['players'])
    ok('today\'s facts include the latest game', out['now']['Al']['n'] == 13 and out['now']['Al']['g'][-1][0] == 25, out['now']['Al'])
    a = Allowed()
    names = ['T%02d' % i for i in range(30)]
    for g in range(5):
        for i, t in enumerate(names):
            a.add(log('x', 'ZZ', t, '2026-11-%02d' % (g + 1), i))
    rk = a.ranks()
    pc = Pace()
    for g in range(5):
        pc.add_day([log('x%d' % i, 'T%02d' % i, 'T%02d' % (i ^ 1), '2026-11-%02d' % (g + 1), i - i % 2) for i in range(30)])
    ok('pace rank one plays the fastest games, both teams in a game alike', pc.ranks()['T28'] == 1 and pc.ranks()['T29'] == 1 and pc.ranks()['T00'] == 29, pc.ranks())
    ok('rank one gives up the most', rk[('T29', 'G')][0] == 1 and rk[('T00', 'G')][0] == 30, (rk[('T29', 'G')], rk[('T00', 'G')]))
    ok('a level rank is shared', rk[('T10', 'G')][1] == 1, rk[('T10', 'G')])
    ok('a preseason or playoff game is not counted', len(played([log('a', 'A', 'B', '2026-11-01', 1, st=1)])) == 0)
    print(('\nFAILED: ' + ', '.join(fails)) if fails else '\nall good')
    return 1 if fails else 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--root', default='.')
    ap.add_argument('--selftest', action='store_true')
    ap.add_argument('--print', dest='show', action='store_true')
    ap.add_argument('--before', help='ignore games on or after this date (for checking the page against the builder)')
    ap.add_argument('--out')
    a = ap.parse_args()
    if a.selftest:
        return selftest()
    path = a.out or os.path.join(a.root, 'data', 'custom_nba.json')
    if a.show:
        show(json.load(open(path, encoding='utf-8')))
        return 0
    logs = []
    files = sorted(glob.glob(os.path.join(a.root, 'nba', 'data', 'gamelogs_20*.json')))
    if files:
        logs = json.load(open(files[-1], encoding='utf-8'))      # the newest season's file only
    if a.before:
        logs = [r for r in logs if r['Date'] < a.before]
    out = build(logs, load_archive(a.root), datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%MZ'))
    if not out['n'] and os.path.exists(path):
        print('nothing settled: keeping the file as it is')
        return 0
    os.makedirs(os.path.dirname(path) or '.', exist_ok=True)
    json.dump(out, open(path, 'w', encoding='utf-8'), separators=(',', ':'))
    show(out)
    return 0


if __name__ == '__main__':
    sys.exit(main())
