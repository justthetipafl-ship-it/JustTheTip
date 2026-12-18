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

  what each team gives up  SuperCoach points scored AGAINST each team by position, against the
                           league's average for that position: the draw, before there is a draw

PRICES AND SUPERCOACH'S OWN POSITIONS ARE NOT IN THE STATS FEED
They come from one file a person fills in, AFL/supercoach_prices.csv (name, team, position, price).
While that file is empty the position is the stats provider's role for him, there is no price, and
the page says so. Once it has rows, each player gets his price, SuperCoach's positions, the
average that price is set on, and the gap between that and what he scored when he played a full
game. No price here is ever estimated: a player with no row has no price.
"""
import argparse
import csv
import unicodedata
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


AGAINST_MIN = 20         # player-games against a team at a position before its number is shown
MAGIC_MIN_GAMES = 18     # a price is only read back into an average from players who played a season
SC_POS = ('DEF', 'MID', 'RUC', 'FWD')


def norm_name(n):
    """'Nasiah Wanganeen-Milera' and 'nasiah wanganeen milera' are one player."""
    s = unicodedata.normalize('NFKD', str(n or '')).encode('ascii', 'ignore').decode()
    return re.sub(r'[^a-z]', '', s.lower())


def read_prices(path):
    """AFL/supercoach_prices.csv -> [{name, team, pos:[..], price}]. Lines starting with # are notes.
    A row without a usable price is skipped and counted, never guessed."""
    try:
        lines = [l for l in open(path, encoding='utf-8-sig').read().splitlines() if l.strip() and not l.lstrip().startswith('#')]
    except OSError:
        return [], 0
    if len(lines) < 2:
        return [], 0
    rows, bad = [], 0
    for r in csv.DictReader(lines):
        r = {str(k or '').strip().lower(): str(v or '').strip() for k, v in r.items()}
        name = r.get('name') or r.get('player')
        price = re.sub(r'[^0-9.]', '', r.get('price') or '')
        if not name or not price:
            bad += 1
            continue
        price = float(price)
        if price < 10000:            # typed as 612.3 (thousands) rather than 612300
            price *= 1000
        pos = [x for x in re.split(r'[^A-Za-z]+', (r.get('position') or r.get('pos') or '').upper()) if x]
        pos = [{'DEFENDER': 'DEF', 'MIDFIELDER': 'MID', 'RUCK': 'RUC', 'FORWARD': 'FWD'}.get(x, x[:3]) for x in pos]
        rows.append({'name': name, 'team': r.get('team') or '', 'pos': [x for x in pos if x in SC_POS], 'price': int(round(price))})
    return rows, bad


def read_fixture(path, teams):
    """AFL/fixture_<year>.csv (round,home,away) -> ({round: [[home, away], ...]}, rows skipped).
    A row naming a team the game logs do not know, or a team twice in a round, is skipped and
    counted: a wrong opponent is worse than a gap."""
    try:
        lines = [l for l in open(path, encoding='utf-8-sig').read().splitlines() if l.strip() and not l.lstrip().startswith('#')]
    except OSError:
        return {}, 0
    if len(lines) < 2:
        return {}, 0
    out, seen, bad = {}, {}, 0
    for r in csv.DictReader(lines):
        r = {str(k or '').strip().lower(): str(v or '').strip() for k, v in r.items()}
        try:
            rd = int(r.get('round') or '')
        except ValueError:
            bad += 1
            continue
        h, a = r.get('home'), r.get('away')
        used = seen.setdefault(rd, set())
        if not h or not a or h == a or h not in teams or a not in teams or h in used or a in used:
            bad += 1
            continue
        used.update((h, a))
        out.setdefault(rd, []).append([h, a])
    return out, bad


def median(a):
    a = sorted(a)
    if not a:
        return None
    m = len(a) // 2
    return a[m] if len(a) % 2 else (a[m - 1] + a[m]) / 2


def against(rows, pos_of, field='supercoach'):
    """rows: the season's home-and-away games. pos_of: name -> ['MID', ...].
    -> per team, per position: the average full-game score of the players it faced there, the
    league's average for that position, and the difference. Positive is a soft matchup."""
    by_match = {}
    for r in rows:
        by_match.setdefault(r.get('MatchId'), set()).add(r.get('Team'))
    faced, league = {}, {}
    for r in rows:
        teams = by_match.get(r.get('MatchId')) or set()
        sc = num(r.get(field))
        if len(teams) != 2 or sc is None or (num(r.get('tog')) or 0) < SHORT_TOG:
            continue
        opp = next(iter(teams - {r.get('Team')}))
        for ps in pos_of.get(r.get('Player'), []):
            faced.setdefault(opp, {}).setdefault(ps, []).append(sc)
            league.setdefault(ps, []).append(sc)
    lg = {ps: r1(mean(v)) for ps, v in league.items()}
    out = []
    for team in sorted(faced):
        row = {'team': team}
        for ps in SC_POS:
            v = faced[team].get(ps, [])
            if len(v) >= AGAINST_MIN and lg.get(ps) is not None:
                row[ps] = {'avg': r1(mean(v)), 'diff': r1(mean(v) - lg[ps]), 'n': len(v), 'tons': sum(1 for x in v if x >= 100)}
        out.append(row)
    return {'league': lg, 'teams': out}


TEAM_CBA_MIN = 3.0       # a player is named in a team's centre-bounce chart from this share of the season's bounces


def team_profiles(rows, field='supercoach'):
    """rows: the season's home-and-away games. -> per team, round by round: who it played, each
    player's share of its centre-bounce attendances, and each player's share of its SuperCoach
    points. A game is credited to the team he played it FOR, so a player who moved mid-season sits
    in both teams' charts for the rounds he was there.
    -> ([{team, rounds, opp, cba:[{name, avg, by}]}], {(name) -> average share of his team's points})"""
    by_match, games = {}, {}
    for r in rows:
        by_match.setdefault(r.get('MatchId'), set()).add(r.get('Team'))
        rd = round_no(r.get('RoundName'))
        if rd is not None and r.get('Team'):
            games.setdefault(r['Team'], {}).setdefault(rd, []).append(r)
    out, share = [], {}
    for team in sorted(games):
        rounds = sorted(games[team])
        opp, cba = [], {}
        for i, rd in enumerate(rounds):
            g = games[team][rd]
            other = (by_match.get(g[0].get('MatchId')) or set()) - {team}
            opp.append(next(iter(other)) if len(other) == 1 else None)
            tot_cba = sum(num(r.get('cba')) or 0 for r in g)
            tot_sc = sum(num(r.get(field)) or 0 for r in g)
            for r in g:
                if tot_cba > 0 and (num(r.get('cba')) or 0) > 0:
                    cba.setdefault(r.get('Player'), [None] * len(rounds))[i] = (num(r.get('cba')) or 0) * 100.0 / tot_cba
                if tot_sc > 0 and num(r.get(field)) is not None:
                    share.setdefault(r.get('Player'), []).append(num(r[field]) * 100.0 / tot_sc)
        named = []
        for name, by in cba.items():
            avg = sum(x or 0 for x in by) / float(len(rounds))      # over the team's season: a round he missed is a nought
            if avg >= TEAM_CBA_MIN:
                named.append({'name': name, 'avg': r1(avg), 'by': [None if x is None else int(round(x)) for x in by]})
        named.sort(key=lambda x: (-x['avg'], x['name']))
        out.append({'team': team, 'rounds': rounds, 'opp': opp, 'cba': named})
    return out, {k: r1(mean(v)) for k, v in share.items()}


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
        af = [num(g.get('dreamteam')) for g in games]
        if all(x is not None for x in af):
            out.update({'afEarly': r1(mean(af[e])), 'afLate': r1(mean(af[l]))})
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


def price_up(out, prices, bad, game, known_teams):
    """Lay a game's price file over the players. game 'sc' writes the row's own price fields (and
    SuperCoach's positions over the provider's role); game 'af' writes the same fields under
    row['afx'], so the two games never overwrite each other.

    A price row is matched by name AND team first, then by name alone when only one player of
    that name is left - two players called Max King are two rows, and a player who changed teams
    over summer still gets his price. The team on a price row is where he is listed NOW: when
    that differs from where he finished last season, the row says so in 'now'."""
    if not prices:
        return None
    stat = 'sc' if game == 'sc' else 'af'
    by_key, by_name = {}, {}
    for r in out:
        by_key[(norm_name(r['name']), r['team'])] = r
        by_name.setdefault(norm_name(r['name']), []).append(r)
    done, matched, new, todo = set(), 0, [], []
    for pr in prices:                                  # exact name and team first
        row = by_key.get((norm_name(pr['name']), pr['team']))
        if row is not None and id(row) not in done:
            done.add(id(row)); todo.append((pr, row))
        else:
            todo.append((pr, None))
    names_in_file = {}
    for pr in prices:
        names_in_file[norm_name(pr['name'])] = names_in_file.get(norm_name(pr['name']), 0) + 1
    for pr, row in todo:
        if row is None:
            left = [r for r in by_name.get(norm_name(pr['name']), []) if id(r) not in done]
            if len(left) == 1 and names_in_file[norm_name(pr['name'])] == 1:
                row = left[0]; done.add(id(row))
        if row is None:
            new.append({'name': pr['name'], 'team': pr['team'], 'pos': pr['pos'], 'price': pr['price']})
            continue
        matched += 1
        tgt = row if game == 'sc' else row.setdefault('afx', {})
        tgt['price'] = pr['price']
        if pr['pos']:
            tgt['pos'] = pr['pos']
            if game == 'sc':
                row['scPos'] = True
        if pr['team'] in known_teams and pr['team'] != row['team']:
            row['now'] = pr['team']
    # What average is a dollar set on? Read it back from the prices themselves, off players who
    # played a full season, rather than trusting a number someone remembers from last year.
    def px(r):
        return r if game == 'sc' else (r.get('afx') or {})
    ratios = [px(r)['price'] / r[stat]['avg'] for r in out if px(r).get('price') and r.get(stat) and r[stat]['g'] >= MAGIC_MIN_GAMES and r[stat]['avg']]
    magic = median(ratios)
    for r in out:
        t = px(r)
        if not t.get('price') or not r.get(stat):
            continue
        t['per100k'] = r1(r[stat]['avg'] / (t['price'] / 100000.0))
        if magic:
            t['pricedAt'] = r1(t['price'] / magic)
            base = r[stat]['adj'] if r[stat]['adj'] is not None else r[stat]['avg']
            t['gap'] = r1(base - t['pricedAt'])
    new.sort(key=lambda x: -x['price'])
    return {'n': len(prices), 'matched': matched, 'skipped': bad, 'perPoint': int(round(magic)) if magic else None,
            'from': len(ratios), 'new': new}


def build(logs, players, kickins, season=None, prices=None, prices_bad=0, fixture_path=None, af_prices=None, af_prices_bad=0):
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
    teams, pts_share = team_profiles(ha(season))
    af_share = team_profiles(ha(season), 'dreamteam')[1]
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
        af = season_of(games, 'dreamteam')          # AFL Fantasy: the same summary, for the page's second game
        if af:
            row['af'] = af
            if af_share.get(name) is not None:
                af['share'] = af_share[name]
        if not row['sc']:
            continue
        if pts_share.get(name) is not None:
            row['sc']['share'] = pts_share[name]      # of his team's SuperCoach points, in the games he played
        row['ranked'] = row['sc']['g'] >= MIN_GAMES
        if name in old:
            ps = season_of(old[name], 'supercoach')
            if ps:
                row['prev'] = {'g': ps['g'], 'avg': ps['avg'], 'adj': ps['adj']}
            pa = season_of(old[name], 'dreamteam')
            if pa:
                row['afPrev'] = {'g': pa['g'], 'avg': pa['avg'], 'adj': pa['adj']}
        row['role2'] = role_of(games)
        k = (kickins or {}).get(name)
        if isinstance(k, dict) and num(k.get('kiPct')) is not None:
            row['ki'] = {'perGame': r1(num(k.get('ki'))), 'share': r1(num(k.get('kiPct'))), 'g': k.get('m')}
        out.append(row)
    out.sort(key=lambda r: (-(r['sc']['avg'] or 0), r['name']))
    # The AFL Fantasy round list is nearly always the SuperCoach one over again (same games, same
    # time on ground). Where it is, keep only the scores: the page lays them over sc.by.
    for r in out:
        af = r.get('af')
        if af and [g[0] for g in af['by']] == [g[0] for g in r['sc']['by']]:
            af['by'] = [g[1] for g in af['by']]
    known = {t['team'] for t in teams}
    price_info = price_up(out, prices, prices_bad, 'sc', known)
    price_info_af = price_up(out, af_prices, af_prices_bad, 'af', known)
    pos_af = {r['name']: (r.get('afx') or {}).get('pos') or r['pos'] for r in out}
    pos_of = {r['name']: r['pos'] for r in out}
    # ---- next season's draw, when its file is in the repo
    nxt = str(int(season) + 1)
    fx, fx_bad = read_fixture(fixture_path % nxt if fixture_path else '', {t['team'] for t in teams})
    fixture = {'season': nxt, 'skipped': fx_bad, 'rounds': [{'r': rd, 'games': fx[rd]} for rd in sorted(fx)]} if fx else None
    return {'updated': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%MZ'),
            'sport': 'afl', 'season': season, 'prevSeason': prev, 'lastRound': cut.get(season),
            'rules': {'minGames': MIN_GAMES, 'shortTog': SHORT_TOG, 'lateGames': LATE_N,
                      'cbaShift': CBA_SHIFT, 'togShift': TOG_SHIFT, 'marks': list(MARKS)},
            'against': against(ha(season), pos_of), 'prices': price_info,
            'againstAf': against(ha(season), pos_af, 'dreamteam'), 'pricesAf': price_info_af, 'teams': teams, 'fixture': fixture,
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
    ok('with no price file there are no prices, and nobody has one', out['prices'] is None and 'price' not in s)

    # ---- what each team gives up, by position
    al, pos_of = [], {}
    def ag(mid, player, team, sc, tog=80):
        al.append({'Year': '2026', 'RoundName': 'Round 1', 'MatchId': mid, 'Player': player, 'Team': team, 'supercoach': sc, 'tog': tog})
    for i in range(AGAINST_MIN):                     # Soft concede 110 to every midfielder, Hard 70
        ag('s%d' % i, 'M%d' % i, 'X', 110); ag('s%d' % i, 'filler', 'Soft', 50)
        ag('h%d' % i, 'N%d' % i, 'Y', 70); ag('h%d' % i, 'filler', 'Hard', 50)
        pos_of['M%d' % i] = ['MID']; pos_of['N%d' % i] = ['MID']
    ag('s0', 'Subbed', 'X', 5, tog=20); pos_of['Subbed'] = ['MID']
    A = against(al, pos_of)
    at = {r['team']: r for r in A['teams']}
    ok('the league average for a position is every full game at it', A['league']['MID'] == 90.0, A['league'])
    ok('a soft team reads above it and a hard team below', at['Soft']['MID']['diff'] == 20.0 and at['Hard']['MID']['diff'] == -20.0, at)
    ok('a game cut short is not held against the defence', at['Soft']['MID']['n'] == AGAINST_MIN)
    ok('hundreds conceded are counted', at['Soft']['MID']['tons'] == AGAINST_MIN and at['Hard']['MID']['tons'] == 0)
    ok('too few games at a position shows nothing rather than a guess', 'RUC' not in at['Soft'] and 'MID' not in at.get('X', {}))

    # ---- prices
    import tempfile
    with tempfile.NamedTemporaryFile('w', suffix='.csv', delete=False, encoding='utf-8') as f:
        f.write('# notes are ignored\nname,team,position,price\nStar,T0,MID,"$570,000"\nmover,T1,MID/FWD,400.0\nDraftee Kid,T3,DEF,123900\nNo Price,T4,MID,\n')
    pr, bad = read_prices(f.name)
    os.unlink(f.name)
    ok('the price file reads dollars, thousands and positions', [(x['name'], x['pos'], x['price']) for x in pr] ==
       [('Star', ['MID'], 570000), ('mover', ['MID', 'FWD'], 400000), ('Draftee Kid', ['DEF'], 123900)], pr)
    ok('a row with no price is skipped and counted, not guessed', bad == 1)
    ok('a header and nothing else is no prices', read_prices(os.devnull) == ([], 0))
    out2 = build(logs, [{'name': 'Star', 'position': 'Midfielder'}, {'name': 'Mover', 'position': 'Gen. Defender'}], {}, prices=pr, prices_bad=bad)
    b2 = {p['name']: p for p in out2['players']}
    ok('a price is matched by name whatever the capitals', b2['Mover']['price'] == 400000 and b2['Star']['price'] == 570000)
    ok('SuperCoach positions replace the provider role', b2['Mover']['pos'] == ['MID', 'FWD'] and b2['Mover'].get('scPos') is True)
    pi = out2['prices']
    ok('dollars per point are read back from full-season players only', pi['from'] == 1 and pi['perPoint'] == int(round(570000 / b2['Star']['sc']['avg'])), pi)
    ok('the average a price is set on, and the gap to his full games', b2['Star']['pricedAt'] == b2['Star']['sc']['avg'] and b2['Star']['gap'] == r1(100.0 - b2['Star']['sc']['avg']), b2['Star'])
    ok('points per $100k', b2['Mover']['per100k'] == r1(b2['Mover']['sc']['avg'] / 4.0))
    ok('a priced player with no games is listed as new, with no numbers invented', pi['new'] == [{'name': 'Draftee Kid', 'team': 'T3', 'pos': ['DEF'], 'price': 123900}] and pi['matched'] == 2 and pi['skipped'] == 1)
    ok('a player with no row has no price', 'price' not in b2['Cameo'])
    # team profiles: shares are of the team's own total that round, credited to the team he played for
    tl = []
    def tg(rnd, player, team, sc, cba, mid):
        tl.append({'Year': '2026', 'RoundName': 'Round %d' % rnd, 'MatchId': mid, 'Player': player, 'Team': team, 'supercoach': sc, 'cba': cba, 'tog': 80})
    for rnd in (1, 2):
        tg(rnd, 'Mid A', 'AA', 120, 80, 'm%d' % rnd); tg(rnd, 'Mid B', 'AA', 80, 20, 'm%d' % rnd); tg(rnd, 'Opp', 'BB' if rnd == 1 else 'CC', 100, 50, 'm%d' % rnd)
    tg(3, 'Mid A', 'AA', 100, 60, 'm3'); tg(3, 'Mover', 'AA', 100, 40, 'm3'); tg(3, 'Opp3', 'BB', 90, 50, 'm3')
    tg(4, 'Mover', 'BB', 50, 100, 'm4'); tg(4, 'Mid A', 'AA', 150, 100, 'm4')
    tp, sh = team_profiles(tl)
    aa = [t for t in tp if t['team'] == 'AA'][0]
    ma = [c for c in aa['cba'] if c['name'] == 'Mid A'][0]
    ok('a team profile lists its rounds and who it played', aa['rounds'] == [1, 2, 3, 4] and aa['opp'] == ['BB', 'CC', 'BB', 'BB'], aa)
    ok('centre-bounce share is of the team\'s own attendances that round', ma['by'] == [80, 80, 60, 100] and ma['avg'] == 80.0, ma)
    ok('a round he missed is a gap in the row and a nought in the average', [c for c in aa['cba'] if c['name'] == 'Mid B'][0]['by'] == [20, 20, None, None] and [c for c in aa['cba'] if c['name'] == 'Mid B'][0]['avg'] == 10.0, aa['cba'])
    ok('a player who moved is credited to the team he played each game for', [c['by'] for c in aa['cba'] if c['name'] == 'Mover'] == [[None, None, 40, None]] and [c['by'] for t in tp if t['team'] == 'BB' for c in t['cba'] if c['name'] == 'Mover'] == [[None, None, 100]], tp)
    ok('share of team points averages over the games he played', sh['Mid A'] == r1((60 + 60 + 50 + 100) / 4.0) and sh['Mid B'] == 40.0, sh)
    # ---- the second game: AFL Fantasy rides the same players
    ok('AFL Fantasy carries the same summary as SuperCoach', s['af']['g'] == 21 and s['af']['avg'] == 70.0 and s['af']['hit'] == {'80': 0, '100': 0, '120': 0} and len(s['af']['by']) == 21, s['af'])
    ok('and its own season before', s.get('afPrev') == {'g': 10, 'avg': 70.0, 'adj': 70.0}, s.get('afPrev'))
    ok('a role change carries AFL Fantasy scoring either side too', m.get('afEarly') == 70.0 and m.get('afLate') == 70.0, m)
    afp = [{'name': 'Star', 'team': 'T9', 'pos': ['DEF'], 'price': 700000}, {'name': 'Mover', 'team': 'T1', 'pos': ['FWD'], 'price': 350000},
           {'name': 'Mover', 'team': 'T7', 'pos': ['MID'], 'price': 200000},
           {'name': 'Rookie', 'team': 'T5', 'pos': ['RUC'], 'price': 230000}]
    out3 = build(logs, [{'name': 'Star', 'position': 'Midfielder'}], {}, prices=pr, prices_bad=bad, af_prices=afp)
    b3 = {p['name']: p for p in out3['players']}
    ok('each game keeps its own price and position', b3['Star']['price'] == 570000 and b3['Star']['pos'] == ['MID'] and b3['Star']['afx']['price'] == 700000 and b3['Star']['afx']['pos'] == ['DEF'], b3['Star'])
    ok('a price row at another team finds him by name and says where he is now', b3['Star'].get('now') == 'T9' and 'now' not in b3['Mover'], b3['Star'].get('now'))
    ok('two price rows with one name are not guessed between', b3['Mover']['afx']['price'] == 350000 and [n['team'] for n in out3['pricesAf']['new'] if n['name'] == 'Mover'] == ['T7'], out3['pricesAf']['new'])
    ok('AFL Fantasy value is measured on AFL Fantasy scoring', b3['Star']['afx']['per100k'] == 10.0 and out3['pricesAf']['perPoint'] == 10000 and b3['Star']['afx']['pricedAt'] == 70.0, (b3['Star']['afx'], out3['pricesAf']['perPoint']))
    ok('points against exist for both games', 'againstAf' in out3 and 'against' in out3)
    import tempfile
    fp = os.path.join(tempfile.mkdtemp(), 'fx.csv')
    open(fp, 'w').write('# note\nround,home,away\n1,AA,BB\n1,CC,AA\n1,CC,ZZ\n2,BB,CC\nx,AA,BB\n')
    fxr, fxb = read_fixture(fp, {'AA', 'BB', 'CC'})
    ok('the fixture file reads round by round, home first', fxr == {1: [['AA', 'BB']], 2: [['BB', 'CC']]}, fxr)
    ok('a team twice in a round, an unknown team and a bad round are skipped and counted', fxb == 3, fxb)
    ok('no file is no fixture, not an error', read_fixture('/nonexistent.csv', {'AA'}) == ({}, 0))
    print(('\nFAILED: ' + ', '.join(fails)) if fails else '\nall good')
    return 1 if fails else 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--root', default=ROOT)
    ap.add_argument('--out', default=None)
    ap.add_argument('--prices', default=None)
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
    prices, bad = read_prices(a.prices or os.path.join(a.root, 'AFL', 'supercoach_prices.csv'))
    afp, afbad = read_prices(os.path.join(a.root, 'AFL', 'aflfantasy_prices.csv'))
    out = build(logs, players, load('kickins.json', {}), prices=prices, prices_bad=bad, af_prices=afp, af_prices_bad=afbad,
                fixture_path=os.path.join(a.root, 'AFL', 'fixture_%s.csv'))
    fxo = out.get('fixture')
    print('fixture: ' + ('%s, %d rounds, %d games, %d rows skipped' % (fxo['season'], len(fxo['rounds']), sum(len(r['games']) for r in fxo['rounds']), fxo['skipped']) if fxo else 'none in the repo for next season'))
    if out.get('prices'):
        pi = out['prices']
        print('prices: %d rows, %d matched to a player with games, %d new, %d skipped' % (pi['n'], pi['matched'], len(pi['new']), pi['skipped']))
    else:
        print('prices: none yet (AFL/supercoach_prices.csv has no rows)')
    pa = out.get('pricesAf')
    print('AFL Fantasy prices: ' + ('%d rows, %d matched, %d new, %d skipped, $%s a point off %d full-season players' % (pa['n'], pa['matched'], len(pa['new']), pa['skipped'], pa['perPoint'], pa['from']) if pa else 'none'))
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, 'w', encoding='utf-8') as f:
        json.dump(out, f, separators=(',', ':'))
    print('wrote %s: season %s, %d players, %d bytes' % (out_path, out['season'], len(out['players']), os.path.getsize(out_path)))
    return 0


if __name__ == '__main__':
    sys.exit(main())
