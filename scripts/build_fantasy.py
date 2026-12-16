#!/usr/bin/env python3
"""The fantasy file: every AFL player's SuperCoach season, in one small file.

    python3 scripts/build_fantasy.py                 # AFL/data/gamelogs.json -> data/fantasy_afl.json
    python3 scripts/build_fantasy.py --print
    python3 scripts/build_fantasy.py --selftest

WHY A FILE OF ITS OWN
The AFL game logs are 27 MB - four seasons, forty columns, a row for every player in every game.
The Fantasy page needs a few numbers per player, so shipping the logs to a phone to compute an
average would be rude. This reads them once, here, and writes a file the page can load whole.

WHAT IT WORKS OUT, PER PLAYER
  his SuperCoach season    games, average, last five, and how far it moved across the year
  the same without the     a game cut short by injury or the sub vest drags an average down in a
  games he barely played   way that says nothing about next year; those are counted and set aside
  floor and ceiling        the score he beat in 9 games of 10, and the one he beat in 1 of 10
  how often he scores      80, 100 and 120
  the season before        to see whether this year was a step or a blip
  his role, and whether    centre bounce attendance and time on ground, first part of the season
  it moved                 against his last six games; kick-ins from the season file

ONLY THE HOME-AND-AWAY SEASON COUNTS. SuperCoach is played over it, and a finals average is an
average against the best eight teams in front of a different game plan.

WHAT IT DOES NOT HAVE
Next season's prices and SuperCoach's own positions. Neither is in the data. The position here is
the role the stats provider files him under, and the page says so.
"""
import argparse
import datetime
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

MIN_GAMES = 3            # fewer than this and an average is an anecdote; he is listed, not ranked
SHORT_TOG = 50.0         # a game at under half the minutes: injured out of it, or the sub
LATE_N = 6               # "late in the season" is his last six games
ROLE_MIN_EARLY = 5       # games needed before the last six to call anything a change
CBA_SHIFT = 15.0         # points of centre-bounce attendance that make a role change
TOG_SHIFT = 8.0          # points of time on ground
MARKS = (80, 100, 120)

POS = {
    'Midfielder': ['MID'], 'Mid-Forward': ['MID', 'FWD'], 'Ruck': ['RUC'],
    'Gen. Defender': ['DEF'], 'Key Defender': ['DEF'], 'Gen. Forward': ['FWD'], 'Key Forward': ['FWD'],
}


def round_no(name):
    """'Opening Round' -> 0, 'Round 7' -> 7. None for anything else."""
    s = str(name or '')
    if s.lower().startswith('opening'):
        return 0
    m = re.search(r'(\d+)', s)
    return int(m.group(1)) if m else None


def last_home_and_away(rows):
    """The last round of the home-and-away season: the last round in which more than half the
    teams that played that year took the field. Finals rounds have eight teams or fewer."""
    teams, by_round = set(), {}
    for r in rows:
        n = round_no(r.get('RoundName'))
        if n is None or not r.get('Team'):
            continue
        teams.add(r['Team'])
        by_round.setdefault(n, set()).add(r['Team'])
    full = [n for n, t in by_round.items() if len(t) > len(teams) / 2]
    return max(full) if full else None


def num(v):
    try:
        f = float(v)
        return f if f == f else None
    except (TypeError, ValueError):
        return None


def mean(a):
    a = [x for x in a if x is not None]
    return sum(a) / len(a) if a else None


def pct(sorted_vals, q):
    """The q-th quantile by linear interpolation; sorted_vals ascending."""
    if not sorted_vals:
        return None
    if len(sorted_vals) == 1:
        return sorted_vals[0]
    i = q * (len(sorted_vals) - 1)
    lo = int(i)
    hi = min(lo + 1, len(sorted_vals) - 1)
    return sorted_vals[lo] + (sorted_vals[hi] - sorted_vals[lo]) * (i - lo)


def r1(v):
    return None if v is None else round(v, 1)


def season_of(rows, field):
    """One player's home-and-away games in one season, oldest first -> his summary for `field`."""
    games = [g for g in rows if num(g.get(field)) is not None]
    if not games:
        return None
    sc = [num(g[field]) for g in games]
    full = [num(g[field]) for g in games if (num(g.get('tog')) or 0) >= SHORT_TOG]
    srt = sorted(sc)
    out = {
        'g': len(games), 'avg': r1(mean(sc)), 'l5': r1(mean(sc[-5:])),
        'short': len(games) - len(full), 'adj': r1(mean(full)) if full else None,
        'floor': r1(pct(srt, 0.1)), 'ceil': r1(pct(srt, 0.9)), 'max': r1(srt[-1]), 'min': r1(srt[0]),
        'hit': {str(m): sum(1 for x in sc if x >= m) for m in MARKS},
        'by': [[round_no(g.get('RoundName')), int(round(num(g[field]))), int(round(num(g.get('tog')) or 0))] for g in games],
    }
    half = len(sc) // 2
    if half >= 3:
        out['h1'], out['h2'] = r1(mean(sc[:half])), r1(mean(sc[half:]))
    return out


def role_of(games):
    """Centre bounces and time on ground: the season, the last six, and what came before them."""
    # a game cut short is an injury or the sub vest, not his role: one of those in his last six
    # would otherwise read as "time on ground down"
    games = [g for g in games if (num(g.get('tog')) or 0) >= SHORT_TOG]
    cba = [num(g.get('cba')) for g in games]
    tog = [num(g.get('tog')) for g in games]
    out = {'cba': r1(mean(cba)), 'tog': r1(mean(tog))}
    if len(games) >= LATE_N + ROLE_MIN_EARLY:
        e, l = slice(0, len(games) - LATE_N), slice(len(games) - LATE_N, None)
        sc = [num(g.get('supercoach')) for g in games]
        out.update({'cbaEarly': r1(mean(cba[e])), 'cbaLate': r1(mean(cba[l])),
                    'togEarly': r1(mean(tog[e])), 'togLate': r1(mean(tog[l])),
                    # his scoring either side of the same line, so a role change can be read
                    # against what it did to his numbers
                    'scEarly': r1(mean(sc[e])), 'scLate': r1(mean(sc[l]))})
        flags = []
        if out['cbaEarly'] is not None and out['cbaLate'] is not None:
            d = out['cbaLate'] - out['cbaEarly']
            if d >= CBA_SHIFT:
                flags.append('cbaUp')
            elif d <= -CBA_SHIFT:
                flags.append('cbaDown')
        if out['togEarly'] is not None and out['togLate'] is not None:
            d = out['togLate'] - out['togEarly']
            if d >= TOG_SHIFT:
                flags.append('togUp')
            elif d <= -TOG_SHIFT:
                flags.append('togDown')
        if flags:
            out['flags'] = flags
    return out


def build(logs, players, kickins, season=None):
    years = sorted({str(r.get('Year')) for r in logs if r.get('Year') is not None})
    if not years:
        return {'season': None, 'players': []}
    season = str(season or years[-1])
    prev = str(int(season) - 1)
    by_year = {}
    for r in logs:
        by_year.setdefault(str(r.get('Year')), []).append(r)
    cut = {y: last_home_and_away(rows) for y, rows in by_year.items()}

    def ha(y):
        c = cut.get(y)
        return [r for r in by_year.get(y, []) if c is not None and round_no(r.get('RoundName')) is not None
                and round_no(r['RoundName']) <= c]

    def by_player(rows):
        d = {}
        for r in rows:
            d.setdefault(r.get('Player'), []).append(r)
        for v in d.values():
            v.sort(key=lambda g: round_no(g.get('RoundName')))
        return d

    cur, old = by_player(ha(season)), by_player(ha(prev))
    info = {p.get('name'): p for p in (players or [])}
    out = []
    for name, games in cur.items():
        if not name:
            continue
        p = info.get(name, {})
        row = {'name': name, 'team': games[-1].get('Team'), 'role': p.get('position') or '',
               'pos': POS.get(p.get('position') or '', []), 'age': r1(num(p.get('age')))}
        if len({g.get('Team') for g in games}) > 1:
            row['moved'] = True
        row['sc'] = season_of(games, 'supercoach')
        af = season_of(games, 'dreamteam')          # AFL Fantasy: the headline only, until the page offers it
        if af:
            row['af'] = {'g': af['g'], 'avg': af['avg'], 'l5': af['l5']}
        if not row['sc']:
            continue
        row['ranked'] = row['sc']['g'] >= MIN_GAMES
        if name in old:
            ps = season_of(old[name], 'supercoach')
            if ps:
                row['prev'] = {'g': ps['g'], 'avg': ps['avg'], 'adj': ps['adj']}
        row['role2'] = role_of(games)
        k = (kickins or {}).get(name)
        if isinstance(k, dict) and num(k.get('kiPct')) is not None:
            row['ki'] = {'perGame': r1(num(k.get('ki'))), 'share': r1(num(k.get('kiPct'))), 'g': k.get('m')}
        out.append(row)
    out.sort(key=lambda r: (-(r['sc']['avg'] or 0), r['name']))
    return {'updated': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%MZ'),
            'sport': 'afl', 'season': season, 'prevSeason': prev, 'lastRound': cut.get(season),
            'rules': {'minGames': MIN_GAMES, 'shortTog': SHORT_TOG, 'lateGames': LATE_N,
                      'cbaShift': CBA_SHIFT, 'togShift': TOG_SHIFT, 'marks': list(MARKS)},
            'players': out}


def selftest():
    fails = []

    def ok(what, cond, extra=''):
        print(('  ok   ' if cond else '  FAIL ') + what + ((' ' + str(extra)) if extra and not cond else ''))
        if not cond:
            fails.append(what)

    ok('Opening Round is round 0', round_no('Opening Round') == 0 and round_no('Round 12') == 12 and round_no('Grand Final') is None)
    teams = ['T%d' % i for i in range(18)]
    logs = []

    def game(year, rnd, player, team, sc, tog=80, cba=10, dt=70):
        logs.append({'Year': str(year), 'RoundName': 'Round %d' % rnd if rnd else 'Opening Round', 'Player': player, 'Team': team,
                     'supercoach': sc, 'dreamteam': dt, 'tog': tog, 'cba': cba})

    for rnd in range(1, 25):                       # 24 home-and-away rounds, everybody plays
        for i, t in enumerate(teams):
            game(2026, rnd, 'Filler %d' % i, t, 60)
    for rnd in (25, 26, 27):                       # finals: eight teams
        for i, t in enumerate(teams[:8]):
            game(2026, rnd, 'Filler %d' % i, t, 300)
    ok('the home-and-away season ends at the last round most teams played', last_home_and_away(logs) == 24)
    # a star: 100 every week, one game cut short, and a finals 200 that must not count
    for rnd in range(1, 21):
        game(2026, rnd, 'Star', 'T0', 100, cba=80)
    game(2026, 21, 'Star', 'T0', 20, tog=30, cba=80)
    game(2026, 25, 'Star', 'T0', 200)
    for rnd in range(1, 11):
        game(2025, rnd, 'Star', 'T0', 90)
    for i, t in enumerate(teams):
        for rnd in range(1, 11):
            game(2025, rnd, 'Old %d' % i, t, 50)
    # a mover: bench midfielder for 10 games, then into the centre for the last six
    for rnd in range(1, 11):
        game(2026, rnd, 'Mover', 'T1', 70, tog=70, cba=20)
    for rnd in range(11, 17):
        game(2026, rnd, 'Mover', 'T1', 105, tog=82, cba=65)
    game(2026, 1, 'Cameo', 'T2', 150)
    out = build(logs, [{'name': 'Star', 'position': 'Midfielder', 'age': 25.4}, {'name': 'Mover', 'position': 'Mid-Forward', 'age': 21.0}],
                {'Star': {'team': 'T0', 'ki': 1.2, 'kiPct': 9.0, 'm': 20}})
    by = {p['name']: p for p in out['players']}
    s = by['Star']
    ok('finals do not count toward his games or average', s['sc']['g'] == 21 and s['sc']['avg'] == round((20 * 100 + 20) / 21, 1), s['sc'])
    ok('the game he barely played is counted and set aside', s['sc']['short'] == 1 and s['sc']['adj'] == 100.0)
    ok('how often he reached 80, 100 and 120', s['sc']['hit'] == {'80': 20, '100': 20, '120': 0})
    ok('floor and ceiling come from his own scores', s['sc']['ceil'] == 100.0 and s['sc']['floor'] == 100.0 and s['sc']['min'] == 20.0)
    ok('the season before sits beside it', s['prev'] == {'g': 10, 'avg': 90.0, 'adj': 90.0})
    ok('position groups come from the provider\'s role', s['pos'] == ['MID'] and by['Mover']['pos'] == ['MID', 'FWD'])
    ok('kick-ins are carried where the season file has him', s['ki'] == {'perGame': 1.2, 'share': 9.0, 'g': 20} and 'ki' not in by['Mover'])
    ok('a settled role raises no flag', 'flags' not in s['role2'])
    m = by['Mover']['role2']
    ok('into the centre and onto the ground for his last six is said', m.get('flags') == ['cbaUp', 'togUp'] and m['cbaEarly'] == 20.0 and m['cbaLate'] == 65.0, m)
    ok('his scoring before and after the change sits with it', m['scEarly'] == 70.0 and m['scLate'] == 105.0, m)
    ok('and his scoring either side of it is there', by['Mover']['sc']['h1'] == 70.0 and by['Mover']['sc']['h2'] == 96.2, by['Mover']['sc'])
    ok('one game is listed but not ranked', by['Cameo']['ranked'] is False and by['Star']['ranked'] is True)
    ok('ordered by average, best first', [p['name'] for p in out['players']][:2] == ['Cameo', 'Star'])
    ok('it says which season, and where the home-and-away ended', out['season'] == '2026' and out['prevSeason'] == '2025' and out['lastRound'] == 24)
    ok('no logs is an empty file, not a crash', build([], [], {}) == {'season': None, 'players': []})
    print(('\nFAILED: ' + ', '.join(fails)) if fails else '\nall good')
    return 1 if fails else 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--root', default=ROOT)
    ap.add_argument('--out', default=None)
    ap.add_argument('--print', action='store_true', dest='show')
    ap.add_argument('--selftest', action='store_true')
    a = ap.parse_args()
    if a.selftest:
        return selftest()
    out_path = a.out or os.path.join(a.root, 'data', 'fantasy_afl.json')
    if a.show:
        d = json.load(open(out_path, encoding='utf-8'))
        ps = d.get('players', [])
        print('season %s (home-and-away to round %s), %d players, %d ranked' % (d.get('season'), d.get('lastRound'), len(ps), sum(1 for p in ps if p.get('ranked'))))
        for p in ps[:8]:
            print('  %-24s %-18s %5.1f over %2d' % (p['name'], p['team'], p['sc']['avg'], p['sc']['g']))
        print('  role changes:', sum(1 for p in ps if p['role2'].get('flags')))
        return 0

    def load(name, default):
        p = os.path.join(a.root, 'AFL', 'data', name)
        try:
            return json.load(open(p, encoding='utf-8'))
        except (OSError, ValueError):
            return default

    logs = load('gamelogs.json', [])
    if not logs:
        print('no AFL game logs at %s - nothing written' % os.path.join(a.root, 'AFL', 'data', 'gamelogs.json'))
        return 0
    players = load('players.json', [])
    if isinstance(players, dict):
        players = players.get('players', [])
    out = build(logs, players, load('kickins.json', {}))
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, 'w', encoding='utf-8') as f:
        json.dump(out, f, separators=(',', ':'))
    print('wrote %s: season %s, %d players, %d bytes' % (out_path, out['season'], len(out['players']), os.path.getsize(out_path)))
    return 0


if __name__ == '__main__':
    sys.exit(main())
