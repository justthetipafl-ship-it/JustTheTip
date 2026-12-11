#!/usr/bin/env python3
"""JTT shared ladder challenge -> writes <base>/ladder.json for one sport.
Usage: build_ladder.py <data_dir> [bookmaker]

Preferred mode (odds present): each day's pick is the best ~$2 same-game multi
(2-4 legs, any stat) from a single bookmaker, chosen by highest combined hit-rate.
Fallback mode (no odds, e.g. AFLW): a single-stat banker on [fallback_stat].

Each run grades the previous pending pick (all legs must clear), moves the bankroll,
then adds the next pick. Keeps a rolling 10 days. Handles split game-log files."""
import json
import math
import os
import re
import sys
import glob
import datetime
from itertools import combinations, product

START = 10.0
TARGET = 10000.0
MAX_RUNGS = 12
LADDER_BOOK = 'sportsbet'   # the ladder is placed at one set book
MIN_GAMES = 6
ODDS_LO = 1.85          # target SGM price window (~$2)
ODDS_HI = 2.20
LEG_LO = 1.14           # per-leg price floor/ceiling worth combining
LEG_HI = 1.75
HIT_WINDOW = 12         # recent games used for hit-rate
TOP_PER_GAME = 10       # legs per game/book fed to the combo search

# odds market -> game-log field (only markets we can grade)
MKT = {'disposals': 'disposals', 'goals': 'goals', 'marks': 'marks', 'tackles': 'tackles',
       'dreamteam': 'dreamteam', 'kicks': 'kicks', 'handballs': 'handballs',
       'clearances': 'clearances', 'hitouts': 'hitouts', 'fantasy': 'dreamteam',
       'points': 'points', 'rebounds': 'rebounds', 'assists': 'assists', 'threes': 'threes',
       'shots': 'shots', 'saves': 'saves', 'passYds': 'passYds', 'rushYds': 'rushYds',
       'recYds': 'recYds', 'receptions': 'receptions', 'H': 'H', 'TB': 'TB', 'HR': 'HR',
       'RBI': 'RBI', 'R': 'R', 'SB': 'SB', 'BB': 'BB', 'K': 'SO'}


def load(path):
    if os.path.exists(path):
        with open(path) as fh:
            return json.load(fh)
    return None


def load_gamelogs(base):
    rows = []
    for fp in sorted(glob.glob(os.path.join(base, 'gamelogs*.json'))):
        try:
            with open(fp) as fh:
                d = json.load(fh)
            if isinstance(d, list):
                rows.extend(d)
        except Exception:
            pass
    return rows


def rnum(name):
    m = re.search(r'(\d+)', str(name or ''))
    return int(m.group(1)) if m else 0


def _gkey(r):
    """Order and identity of one game row. Dated sports (NBA, NHL, NBL, MLB) have no round number,
    so keying on (year, round) made every game of a season the SAME game: the dedupe below kept one
    row per season and nobody ever had the six games a leg needs. That is why only NFL could offer
    a rung. A date, where the row has one, is the game."""
    d = str(r.get('Date') or r.get('date') or '')
    if d:
        return (d, str(r.get('MatchId') or ''))
    return ('%04d-%03d' % (int(r.get('Year', 0) or 0), rnum(r.get('RoundName') or r.get('Week'))), '')


def build_index(gl):
    byp = {}
    for r in gl:
        nm = r.get('Player')
        if not nm:
            continue
        rec = byp.setdefault(nm, {'team': r.get('Team'), 'games': []})
        rec['games'].append(r)
    for nm in byp:
        byp[nm]['games'].sort(key=_gkey)                              # stable: the fresh row stays first
        seen, ded = set(), []
        for r in byp[nm]['games']:
            k = _gkey(r)
            if k in seen:
                continue
            seen.add(k); ded.append(r)
        byp[nm]['games'] = ded
        byp[nm]['team'] = ded[-1].get('Team') if ded else byp[nm]['team']   # his latest team
    return byp


def _wilson_lower(hits, n, z=1.28):
    """~80% one-sided lower confidence bound on the hit rate. Rewards sample size:
    a 25/30 outranks a 4/4, so the ladder stops favouring thin-record players."""
    if n <= 0:
        return 0.0
    p = hits / float(n)
    z2 = z * z
    denom = 1.0 + z2 / n
    centre = p + z2 / (2.0 * n)
    margin = z * math.sqrt((p * (1.0 - p) + z2 / (4.0 * n)) / n)
    return max(0.0, (centre - margin) / denom)


def hit_rate(rec, field, line):
    vals = [r.get(field) for r in rec['games'][-HIT_WINDOW:] if r.get(field) is not None]
    vals = [float(v) for v in vals]
    n = len(vals)
    if n < 4:
        return None
    hits = sum(1 for v in vals if v >= line)
    return _wilson_lower(hits, n)


# A sport missing from here gets NO role gate at all (role_ok returns True), which is right for
# MLB - a batter has no minutes - and wrong for everyone else. The NBA was absent, so its ladder
# legs could have come from a man who averages six minutes and might not leave the bench.
# 20 minutes is NBL's 18 scaled from a 40-minute game to a 48-minute one.
ROLE_FIELD = {'AFL': 'tog', 'nfl': 'snapPct', 'nbl': 'minutes', 'nhl': 'toiMin', 'EPL': 'min',
              'nba': 'minutes'}
ROLE_FLOOR = {'AFL': 75, 'nfl': 55, 'nbl': 18, 'nhl': 12, 'EPL': 60, 'nba': 20}


def role_ok(rec, base):
    """Is he a regular, or a fringe player who might not take the field at all?

    Measured across every gamelog: a player who featured in 5 of his team's last 6 games still only
    features in the NEXT one 72.7% of the time under 45% snaps (NFL) or 68.6% under 70% TOG (AFL),
    against 86-92% for the regulars. A hit rate cannot see that coming - his record only contains
    games he played - and a leg that never starts kills the day's ladder.
    """
    sport = str(base).replace('\\', '/').strip('/').split('/')[-2] if '/' in str(base) else str(base)
    field = ROLE_FIELD.get(sport)
    if not field:
        return True                                    # MLB: no minutes to read
    vals = [float(g[field]) for g in rec['games'][-6:] if g.get(field) not in (None, '')]
    if not vals:
        return True                                    # nothing to judge on: leave him alone
    return (sum(vals) / len(vals)) >= ROLE_FLOOR.get(sport, 0)


def _mkleg(l, byp, base=''):
    nm = l.get('player'); mk = l.get('market'); ov = l.get('over')
    if nm is None or ov is None or mk not in MKT or ov < LEG_LO or ov > LEG_HI:
        return None
    rec = byp.get(nm)
    if not rec or len(rec['games']) < MIN_GAMES:
        return None
    if not role_ok(rec, base):
        return None
    hr = hit_rate(rec, MKT[mk], l.get('line'))
    if hr is None or hr < 0.5:
        return None
    return {'name': nm, 'market': mk, 'line': l.get('line'), 'over': ov, 'hr': hr}


def _combo_same_game(legs):
    """Best 2-4 distinct-player legs from one game, priced ~$2 (SGM)."""
    byname = {}
    for lg in legs:
        if lg['name'] not in byname or lg['hr'] > byname[lg['name']]['hr']:
            byname[lg['name']] = lg
    cand = sorted(byname.values(), key=lambda x: -x['hr'])[:TOP_PER_GAME]
    best = None
    n = len(cand)
    for size in (2, 3, 4):
        if n < size:
            break
        for combo in combinations(range(n), size):
            price = 1.0; hrp = 1.0
            for i in combo:
                price *= cand[i]['over']; hrp *= cand[i]['hr']
            if ODDS_LO <= price <= ODDS_HI and (best is None or hrp > best['hrp']):
                best = {'legs': [cand[i] for i in combo], 'hrp': hrp}
    return best


def _combo_cross_game(by_game):
    """Best 2-4 legs, ONE per game, priced ~$2 (cross-game multi -> honest independent pricing)."""
    games = {}
    for gi, legs in by_game.items():
        byline = {}
        for lg in legs:
            if lg['line'] not in byline or lg['hr'] > byline[lg['line']]['hr']:
                byline[lg['line']] = lg
        vals = list(byline.values())
        safe = sorted(vals, key=lambda x: -x['hr'])[:4]                       # safest bankers
        longer = sorted([l for l in vals if l['hr'] >= 0.55], key=lambda x: -x['over'])[:4]   # + longer legs so a combo can reach the ~$2 window even with few games
        seen, pool = set(), []
        for l in safe + longer:
            k = (l['name'], l['line'])
            if k in seen: continue
            seen.add(k); pool.append(l)
        games[gi] = pool
    gis = sorted(games.keys(), key=lambda gi: -games[gi][0]['hr'])[:6]
    best = None
    for size in (2, 3, 4):
        if len(gis) < size:
            break
        for gset in combinations(gis, size):
            pools = [games[gi] for gi in gset]
            for pick in product(*pools):
                price = 1.0; hrp = 1.0
                for lg in pick:
                    price *= lg['over']; hrp *= lg['hr']
                if ODDS_LO <= price <= ODDS_HI and (best is None or hrp > best['hrp']):
                    best = {'legs': list(pick), 'hrp': hrp}
    return best


def best_pick(base, gl, byp, book=LADDER_BOOK, fixtures=None, pool_only=False):
    """Cross-game multi across the slate (one book); SGM only when a single game is on."""
    od = load(os.path.join(base, 'odds.json'))
    fx = load(os.path.join(base, 'fixture.json')) or []
    if not od or not od.get('lines'):
        return None
    legs_all = list(od.get('lines') or []) + list(od.get('alt') or [])

    pteam = {nm: rec['team'] for nm, rec in byp.items()}
    now = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
    aest = datetime.timedelta(hours=10)                 # Brisbane, UTC+10, no DST
    today = (now + aest).date()

    def _start(g):
        for k in ('utc', 'gameTimeUTC', 'commence_time', 'commence', 'start'):
            v = g.get(k)
            if v:
                try:
                    return datetime.datetime.fromisoformat(
                        str(v).replace('Z', '').replace('+00:00', ''))
                except Exception:
                    pass
        return None

    def _today_upcoming(g):
        """A game on today's AEST date that hasn't started yet."""
        st = _start(g)
        if st is None:                                  # no start time -> use the date field
            d = g.get('date')
            return bool(d) and str(d) == today.isoformat()
        if st <= now:                                   # already started
            return False
        return (st + aest).date() == today              # same AEST calendar day

    def _gdate(g):
        st = _start(g)
        if st is not None:
            return (st + aest).date().isoformat()
        return str(g.get('date') or '')[:10]

    def _future(g):
        st = _start(g)
        if st is not None:
            return st > now                              # hasn't started yet
        return bool(g.get('date')) and _gdate(g) >= today.isoformat()

    playable = [g for g in fx if g.get('home') and g.get('away') and _future(g)]
    todays = [g for g in playable if _gdate(g) == today.isoformat()]
    if todays:                                           # prefer today's slate
        slate = todays
    elif playable:
        # The soonest upcoming slate, but only within MAX_AHEAD days. Unbounded, a Monday run
        # reached a game played the following Thursday: the bet then sat four days undecided, the
        # ladder could not compound, and the staleness clock - which runs from the day the rung was
        # struck - wrote the day off before kick-off. A ladder that climbs daily has to bet on
        # games that are about to be played, and skip the day when there are none.
        soonest = min(_gdate(g) for g in playable if _gdate(g))
        try:
            ahead = (datetime.date.fromisoformat(soonest) - today).days
        except (TypeError, ValueError):
            ahead = 0
        if ahead > MAX_AHEAD:
            print('  ladder: nothing playable within %d day(s) - next slate is %s (%d days away), '
                  'no rung today' % (MAX_AHEAD, soonest, ahead))
            return None
        slate = [g for g in playable if _gdate(g) == soonest]
    else:
        print('    %s: no playable game - %d fixture(s) carry a date, none upcoming on %s'
              % (base, len([g for g in fx if g.get('date')]), today.isoformat()))
        return None
    games = [(g.get('home'), g.get('away')) for g in slate]
    if not games:
        print('    %s: slate has no games' % base)
        return None
    team_game = {}
    for i, (h, a) in enumerate(games):
        team_game[h] = i; team_game[a] = i
    single = len(games) == 1

    # priced, gradeable, short legs grouped by (book, game)
    by_book = {}
    for l in legs_all:
        if (l.get('book') or '').lower() != book.lower():
            continue                               # ladder is locked to one bookmaker
        gi = team_game.get(pteam.get(l.get('player')))
        if gi is None:
            continue
        lg = _mkleg(l, byp, base)
        if lg is None:
            continue
        tm = pteam.get(lg['name']); h, a = games[gi]
        lg['team'] = tm
        lg['opp'] = a if tm == h else h
        by_book.setdefault(l.get('book'), {}).setdefault(gi, []).append(lg)

    if pool_only:
        # The raw candidates, keyed by book - a cross-sport multi still has to be placeable at ONE
        # book. year/round come from the slate's own fixture here, since the usual derivation reads
        # them off the chosen legs and nothing has been chosen yet.
        out = {}
        for bk, by_game in by_book.items():
            flat = []
            for gi, lgs in by_game.items():
                for lg in lgs:
                    lg = dict(lg); lg['game'] = gi
                    flat.append(lg)
            if flat:
                out[bk] = flat
        pyr, prd = 0, 0
        for fxg in (fixtures or []):
            if fxg.get('week') is None and fxg.get('round') is None:
                continue
            try:
                pyr = int(fxg.get('season') or fxg.get('year') or 0)
                prd = rnum(fxg.get('week') if fxg.get('week') is not None else fxg.get('round'))
            except (TypeError, ValueError):
                continue
            break
        return {'pool': out, 'game_date': (_gdate(slate[0]) if slate else None),
                'year': pyr, 'round': prd}
    best = None
    for book, by_game in by_book.items():
        if single:
            gi = next(iter(by_game))
            c = _combo_same_game(by_game[gi]); typ = 'sgm'
        else:
            if len(by_game) < 2:            # need >=2 games for a cross-game multi
                continue
            c = _combo_cross_game(by_game); typ = 'multi'
        if c and (best is None or c['hrp'] > best['hrp']):
            price = 1.0
            for lg in c['legs']:
                price *= lg['over']
            best = {'legs': c['legs'], 'hrp': c['hrp'], 'price': price, 'book': book, 'type': typ}

    if not best:
        print('    %s: %d game(s) on the slate but no build cleared the filters '
              '(no priced legs at %s, or not enough history)' % (base, len(games), book))
        return None
    picked = set(l['name'] for l in best['legs'])
    subleg = None
    for gi2, legs2 in by_book.get(best['book'], {}).items():
        for l2 in legs2:
            if l2['name'] in picked:
                continue
            if subleg is None or l2['hr'] > subleg['hr']:
                subleg = l2
    latest = (0, 0)
    for lg in best['legs']:
        g = byp[lg['name']]['games'][-1]
        latest = max(latest, (int(g.get('Year', 0) or 0), rnum(g.get('RoundName') or g.get('Week'))))
    target = (latest[0], latest[1] + 1)
    # the fixture knows which round is actually being played; the gamelogs only know what has been
    # published, and they lag. Prefer the fixture for the leg's own team where it carries a round.
    teams = {lg.get('team') for lg in best['legs'] if lg.get('team')}
    for fxg in (fixtures or []):
        if fxg.get('week') is None and fxg.get('round') is None:
            continue
        if teams and not (teams & {fxg.get('home'), fxg.get('away')}):
            continue
        yr = int(fxg.get('season') or fxg.get('year') or latest[0] or 0)
        rd = rnum(fxg.get('week') if fxg.get('week') is not None else fxg.get('round'))
        if (yr, rd) >= (latest[0], latest[1]):
            target = (yr, rd)
            break
    # carry the date of the game the rung was actually struck on: the staleness clock should run
    # from when the bet can be decided, not from when it was placed
    _gd = None
    try:
        _gd = _gdate(slate[0])
    except (IndexError, TypeError, NameError):
        _gd = None
    return {'legs': best['legs'], 'price': round(best['price'], 2), 'book': best['book'],
            # `round` is the last COMPLETED round at pick time; grading takes the next game after it
            'type': best['type'], 'sub': subleg, 'year': target[0], 'round': target[1],
            # hrp is how often all the legs have landed together. It was being dropped here, so a
            # same-game build reported "lands 0%" and lost every comparison to a cross-sport one.
            'hrp': best.get('hrp'), 'game_date': _gd}



DNP = 'dnp'
MAX_AHEAD = 1         # a rung may be struck for today or tomorrow, never further out
STALE_DAYS = 3        # a pending day older than this is written off rather than freezing the ladder          # he never took the field in the rounds after the bet


def grade_leg(byp, name, field, line, year, rnd, stale_by=0, after_date=None):
    """Grade the leg against the game it was actually struck on.

    Two anchors, because the sports carry different keys:
      * MLB / NBL / NHL / EPL gamelogs have dates -> the first game AFTER the day the bet was made.
      * NFL / AFL have only year+round -> the row for THAT round exactly. Not ">= round": with a
        week-3 target and no week-3 row, that silently graded the week-4 game instead.
    Unresolved is not the same as lost. While the round has not been played (or the logs lag, which
    is why NFL days sat pending with week 2 half-loaded) it stays pending. Once the league is past
    it and he still has no row, he did not take the field and the day is void.
    """
    rec = byp.get(name)
    if not rec:
        return None
    if after_date:
        for r in rec['games']:
            d = str(r.get('Date') or r.get('date') or '')
            if d and d > after_date and r.get(field) is not None:
                return float(r.get(field)) >= line
        return DNP if stale_by > 0 else None
    # exact round first
    for r in rec['games']:
        y = int(r.get('Year', 0) or 0)
        rd = rnum(r.get('RoundName') or r.get('Week'))
        if (y, rd) == (year, rnd) and r.get(field) is not None:
            return float(r.get(field)) >= line
    # AFL finals are named, not numbered ("Preliminary Final" gives no usable round), so allow the
    # very next round before giving up. Anything further away is a different game, not this bet.
    best = None
    for r in rec['games']:
        y = int(r.get('Year', 0) or 0)
        rd = rnum(r.get('RoundName') or r.get('Week'))
        if y == year and 0 < rd - rnd <= 1 and r.get(field) is not None:
            if best is None or rd < best[0]:
                best = (rd, float(r.get(field)) >= line)
    if best:
        return best[1]
    return DNP if stale_by > 0 else None

def league_round(gl):
    """The latest (year, round) anywhere in the gamelogs - how far the league has actually got."""
    latest = (0, 0)
    for r in gl:
        latest = max(latest, (int(r.get('Year', 0) or 0), rnum(r.get('RoundName') or r.get('Week'))))
    return latest



CROSS_SPORT = os.environ.get('LADDER_CROSS_SPORT', '1') != '0'   # set 0 to force same-game builds
CROSS_TARGET = 2.0        # the price the ladder aims at per rung


def _combo_cross_sport(pools):
    """Best 2-3 legs from DIFFERENT sports, at one book.

    A same-game multi's legs move together - a quarterback's yards and his receiver's - so the true
    price is not the product of the parts, and the book prices that correlation in its own favour.
    Legs from different sports are independent: the chance all of them land IS the product of their
    individual rates, and the book's price is the product too. No correlation to model, no shading
    to argue with, and the number the ladder reports is the number.

    One book only, because that is what you can actually place as a single ticket.

    `pools` is {book: {sport: [legs]}}. Returns the usual combo shape, or None.
    """
    best = None
    for book, by_sport in pools.items():
        if len(by_sport) < 2:                       # needs two sports to be cross-sport
            continue
        # strongest leg per sport, by how often it has landed
        tops = []
        for sport, legs in by_sport.items():
            top = max(legs, key=lambda l: (l.get('hr') or 0, -(l.get('over') or 99)))
            if (top.get('hr') or 0) <= 0 or not top.get('over'):
                continue
            top = dict(top); top['sport'] = sport
            tops.append(top)
        if len(tops) < 2:
            continue
        tops.sort(key=lambda l: -(l.get('hr') or 0))
        # grow the ticket while it is short of the target price, keeping the safest legs first
        pick, price, hrp = [], 1.0, 1.0
        for lg in tops[:3]:
            pick.append(lg)
            price *= float(lg['over'])
            hrp *= float(lg['hr'])
            if price >= CROSS_TARGET:
                break
        if len(pick) < 2:
            continue
        cand = {'legs': pick, 'hrp': hrp, 'price': price, 'book': book, 'type': 'cross'}
        if best is None or cand['hrp'] > best['hrp']:
            best = cand
    return best


def _rank(pick):
    """Sort key for competing picks: today first, then price."""
    import datetime as _dt
    gd = str(pick.get('game_date') or '')[:10]
    try:
        ahead = (_dt.date.fromisoformat(gd) - _dt.date.today()).days if gd else 99
    except ValueError:
        ahead = 99
    return (-ahead, pick.get('odds') or pick.get('price') or 0)


def mixed_pick(bases, book=LADDER_BOOK):
    """The best build across EVERY sport at once, for the mixed challenge.

    Each sport is asked for its own best pick, and the strongest is taken - legs inside one build
    still come from one sport and one book, because that is what a bookmaker will let you place as
    a single ticket. A genuinely cross-sport multi is possible at most books, but only within one
    book's own board, so this stays honest about what it is: the best single-sport build of the day.
    """
    best = None
    for base in bases:
        if not os.path.isdir(base):
            continue
        try:
            fresh = load(os.path.join(base, 'ladder_gamelogs.json'))
            fresh = fresh if isinstance(fresh, list) else []
            gl = fresh + load_gamelogs(base)
            fx = load(os.path.join(base, 'fixture.json')) or []
            byp = build_index(gl)
            pick = best_pick(base, gl, byp, book, fx)
        except Exception as e:
            print('  mixed: %s failed (%s)' % (base, e))
            continue
        sport_name = str(base).replace('\\', '/').strip('/').split('/')[-2]
        if not pick:
            # Silence here is what made this hard to diagnose: NHL, MLB and NBL all had games on
            # the day and simply produced nothing, so NFL won by being the only sport left. Say so.
            fxn = len([g for g in (fx or []) if g.get('date')])
            print('  mixed: %-4s no pick (%d fixtures on file)' % (sport_name, fxn))
            continue
        pick['sport'] = sport_name
        print('  mixed: %-4s offers %s on %s at $%.2f (lands %.0f%%)'
              % (sport_name, pick.get('type') or '?', pick.get('game_date') or '?',
                 pick.get('price') or pick.get('odds') or 0, (pick.get('hrp') or 0) * 100))
        # Rank on WHEN before how much. Choosing purely on price let a four-days-away NFL build
        # beat everything playing that night, which is how the ladder ended up holding a bet it
        # could not settle for most of a week. A game today beats a game tomorrow at any price;
        # within the same day, the bigger price wins.
        if best is None or _rank(pick) > _rank(best):
            best = pick
    # A cross-sport ticket, built from the same legs each sport already offered. It competes with
    # the same-game builds rather than replacing them: whichever is more likely to land wins.
    if CROSS_SPORT:
        cross = _cross_from_bases(bases, book)
        if cross and (best is None or (cross.get('hrp') or 0) > (best.get('hrp') or 0)):
            print('  mixed: cross-sport build preferred (%d legs, $%.2f, lands %.0f%%)'
                  % (len(cross['legs']), cross.get('price') or 0, (cross.get('hrp') or 0) * 100))
            best = cross
    return best


def _cross_from_bases(bases, book=LADDER_BOOK):
    """Collect each sport's candidate legs and build one cross-sport ticket from them."""
    pools, meta = {}, {}
    for base in bases:
        if not os.path.isdir(base):
            continue
        sport = str(base).replace('\\', '/').strip('/').split('/')[-2]
        try:
            fresh = load(os.path.join(base, 'ladder_gamelogs.json'))
            fresh = fresh if isinstance(fresh, list) else []
            gl = fresh + load_gamelogs(base)
            fx = load(os.path.join(base, 'fixture.json')) or []
            got = best_pick(base, gl, build_index(gl), book, fx, pool_only=True)
        except Exception as e:
            print('  cross: %s failed (%s)' % (base, e))
            continue
        if not got or not got.get('pool'):
            continue
        for bk, legs in got['pool'].items():
            pools.setdefault(bk, {})[sport] = legs
        meta[sport] = got
    if not pools:
        return None
    c = _combo_cross_sport(pools)
    if not c:
        return None
    # the rung is settled per leg, so each one carries its own sport, year and round
    for lg in c['legs']:
        m = meta.get(lg.get('sport')) or {}
        lg['year'] = m.get('year')
        lg['round'] = m.get('round')
    first = meta.get(c['legs'][0].get('sport')) or {}
    return {'legs': c['legs'], 'price': round(c['price'], 2), 'odds': round(c['price'], 2),
            'book': c['book'], 'type': 'cross', 'sub': None, 'hrp': c['hrp'],
            'sport': 'mixed', 'game_date': first.get('game_date'),
            'year': first.get('year'), 'round': first.get('round')}


def main():
    if len(sys.argv) < 2:
        print('usage: build_ladder.py <data_dir> [fallback_stat]')
        print('       build_ladder.py --mixed <out_dir> <data_dir> [<data_dir> ...]')
        return
    if sys.argv[1] == '--selftest':
        return selftest()
    if sys.argv[1] == '--mixed':
        args, strike = sys.argv[3:], None
        if '--strike' in args:                       # AEST hours, e.g. --strike 6-11
            k = args.index('--strike')
            lo, hi = args[k + 1].split('-')
            strike = (int(lo), int(hi)); args = args[:k] + args[k + 2:]
        restart, regrade = '--restart' in args, '--regrade' in args
        args = [x for x in args if x not in ('--restart', '--regrade')]
        return main_mixed(sys.argv[2], args, strike, None, restart, regrade)
    base = sys.argv[1]
    book = sys.argv[2] if len(sys.argv) > 2 else LADDER_BOOK
    if not os.path.isdir(base):
        print('skip (no dir):', base)
        return

    fresh = load(os.path.join(base, 'ladder_gamelogs.json'))       # fitzRoy per-game feed (next-morning)
    fresh = fresh if isinstance(fresh, list) else []
    gl = fresh + load_gamelogs(base)
    if fresh:
        print('  ladder: +%d fresh player-games from fitzRoy' % len(fresh))
    fx = load(os.path.join(base, 'fixture.json')) or []
    lpath = os.path.join(base, 'ladder.json')
    lad = load(lpath) or {'bank': START, 'start': START, 'target': TARGET,
                          'attempt': 1, 'peak': START, 'days': []}
    # A hand-made or older file can carry the wrong challenge size - NHL's said it started at $100
    # while every other sport starts at $10. Normalise it, and restart a stub that never ran.
    if float(lad.get('start') or 0) != START:
        stale = not [d for d in lad.get('days', []) if d.get('result') not in (None, 'pending')]
        print('  ladder: start was $%s, resetting to $%s%s' % (lad.get('start'), START,
              ' (no graded days, starting fresh)' if stale else ''))
        lad['start'] = START
        lad['target'] = TARGET
        if stale:
            lad['bank'] = START
            lad['peak'] = START
            lad['days'] = []
            lad['attempt'] = lad.get('attempt') or 1
    byp = build_index(gl)

    # 1) grade the pending rung (all legs must clear); winnings compound, a loss busts
    for d in lad['days']:
        if d.get('result') not in (None, 'pending'):
            continue
        legs = d.get('legs') or []
        # days written before the boundary change stored "target week" = last completed + 1;
        # step back one so old and new days are graded the same way
        by, br = d.get('year', 0), d.get('round', 0)
        lr = league_round(gl)
        stale = (lr[1] - br) if lr[0] == by else (99 if lr[0] > by else 0)
        # does this sport's gamelogs carry dates? then the bet's own date is the anchor
        dated = any(str(r.get('Date') or r.get('date') or '') for r in gl[:50])
        if dated:
            newest = max((str(r.get('Date') or r.get('date') or '') for r in gl), default='')
            stale = 1 if (d.get('date') and newest and newest > d.get('date')) else 0
        outcomes = []
        for lg in legs:
            fld = MKT.get(lg.get('market'), lg.get('market'))
            outcomes.append(grade_leg(byp, lg.get('pick_name') or lg.get('name'), fld,
                                      lg.get('line'), by, br, stale, dated and d.get('date')))
        # A day that cannot be graded must not freeze the ladder. The round-based void needs the
        # league to move on, which never happens once a season ends - AFL and NFL both sat pending
        # from 20 September, so no new rung was ever added. After STALE_DAYS the day is written off
        # as a void, the bank is untouched and the next run picks a fresh rung.
        # measure from the day the bet could be DECIDED, falling back to the day it was struck
        _from = str(d.get('game_date') or d.get('date') or '')[:10]
        try:
            age = (datetime.date.today() - datetime.date.fromisoformat(_from)).days
        except (TypeError, ValueError):
            age = 0
        # The clock runs from the day the bet was STRUCK, which is not the day it is decided. An
        # NFL bet struck on the Monday for a game played the following Thursday is already four
        # days old at kick-off, so a winning rung was being written off before the ball was thrown.
        # If not one row exists for that round yet, the game has not been played and no amount of
        # waiting makes the day stale - hold it. Once rows for the round DO exist and this player
        # still has none, the round-based void below handles it properly.
        round_played = False
        if not dated and d.get('year') and d.get('round') is not None:
            want = (int(d['year']), rnum(d['round']))
            for r in gl:
                try:
                    if (int(r.get('Year', 0) or 0), rnum(r.get('RoundName') or r.get('Week'))) == want:
                        round_played = True
                        break
                except (TypeError, ValueError):
                    continue
            if not round_played:
                print('  ladder: %s held - round %s has not been played yet' % (d.get('date'), d.get('round')))
                continue
        if age > STALE_DAYS and (not outcomes or any(o is None for o in outcomes)):
            print('  ladder: %s voided - still ungraded after %s days' % (d.get('date'), age))
            d['result'] = 'void'
            d['bank_after'] = d.get('bank_before', lad['bank'])
            continue
        if DNP in outcomes:
            # a leg whose player never took the field is a void, not a loss: drop the day and let
            # today's run pick a fresh rung at the same bank
            print('  ladder: %s voided - %s did not play' % (d.get('date'),
                  ', '.join(lg.get('name') for lg, o in zip(legs, outcomes) if o == DNP)))
            d['result'] = 'void'
            d['bank_after'] = d.get('bank_before', lad['bank'])
            continue
        if not outcomes or any(o is None for o in outcomes):
            continue                              # not all legs played yet
        before = d.get('bank_before', lad['bank'])
        if all(outcomes):
            d['result'] = 'win'
            d['bank_after'] = round(before * d['odds'], 2)
            lad['bank'] = d['bank_after']
            lad['peak'] = max(lad.get('peak', START), lad['bank'])
            if lad['bank'] >= lad.get('target', TARGET):
                d['complete'] = True              # reached the top of the ladder
        else:
            d['result'] = 'loss'
            d['bank_after'] = 0.0                 # busted

    # 2) add the next rung once the latest is graded
    last = lad['days'][-1] if lad['days'] else None
    if (last is None) or last.get('result') in ('win', 'loss'):
        if last is None:
            bank, rung = START, 1
        elif last['result'] == 'win' and not last.get('complete'):
            bank, rung = lad['bank'], last['rung'] + 1      # climb: stake the whole balance
        else:                                                # busted or topped out -> new climb
            bank, rung = START, 1
            lad['attempt'] = lad.get('attempt', 1) + 1
            lad['days'] = []
        lad['bank'] = bank
        sgm = best_pick(base, gl, byp, book, fx)
        if sgm:
            legs = [{'name': lg['name'], 'pick_name': lg['name'], 'market': lg['market'],
                     'sport': lg.get('sport'), 'year': lg.get('year'), 'round': lg.get('round'),
                     'line': lg['line'], 'odds': lg['over'], 'team': lg.get('team'),
                     'opp': lg.get('opp')} for lg in sgm['legs']]
            desc = ' + '.join('%s %s+ %s' % (lg['name'].split(' ')[-1], lg['line'], lg['market'])
                              for lg in sgm['legs'])
            sb = sgm.get('sub')
            sub_rec = ({'name': sb['name'], 'market': sb['market'], 'line': sb['line'],
                        'odds': sb['over'], 'team': sb.get('team'), 'opp': sb.get('opp'),
                        'hr': round(sb.get('hr', 0), 2)} if sb else None)
            lad['days'].append({'date': datetime.date.today().isoformat(), 'rung': rung,
                                'legs': legs, 'pick': desc, 'odds': sgm['price'],
                                'book': sgm['book'], 'type': sgm.get('type'), 'sub': sub_rec,
                                'bank_before': round(bank, 2), 'bank_after': None,
                                'result': 'pending', 'year': sgm['year'], 'round': sgm['round'],
                                'game_date': sgm.get('game_date')})

    lad['days'] = lad['days'][-MAX_RUNGS:]
    with open(lpath, 'w') as fh:
        json.dump(lad, fh, indent=2)
    tail = lad['days'][-1] if lad['days'] else {}
    print('ladder %s: attempt %s, rung %s, bank $%s (peak $%s), latest: %s @ $%s' %
          (base, lad.get('attempt', 1), tail.get('rung', 0), lad['bank'], lad.get('peak', START),
           (tail.get('pick') or '-')[:60], tail.get('odds')))


# =================================================================================================
# THE MIXED LADDER, AS REBUILT 10 DEC 2026
#
# What was wrong. The ladder showed rung 1 from 29 September for ten weeks. Three faults, stacked:
#   1. ladder.json carried "bank": null, and the first line that rounded it raised TypeError. The
#      workflow ran the script with "|| true", so every daily run crashed and was marked a success.
#   2. Only NFL could ever offer a rung (the index fault fixed in _gkey above).
#   3. It was locked to one bookmaker, and built same-game multis priced as the product of their
#      legs - a price no bookmaker pays on an SGM, so the bank it reported was not a real bank.
#
# How legs are chosen now. Measured on 5,257 settled overs in the ladder's price range from the
# signal record (5 Oct - 10 Dec 2026), each rebuilt as it stood before its game:
#     the old rule (recent hit rate 50%+)       3,271 legs   won 72.6%, price needed 77.1%
#     legs under $1.22 with a strong record       597 legs   won 79.7%, needed 85.8%
#     combined stats (PRA, P+A, R+A ...)          304 legs   won 76.6%, needed 81.9%
#     the rule below                              286 legs   won 83.6%, needed 78.5%
# and the rule below held in both halves of the period (+6.6 and +3.5 points). The short version:
# a strong record is not enough, because the price already knows about it - the leg also has to be
# PAID better than his long-run rate, and the very short prices never are.
#
# That sample is legs a signal had already flagged, not every leg on the board, and 286 is not a
# large number. It is evidence for the rule, not a promise about the ladder.
# =================================================================================================
SIMPLE = {'points', 'rebounds', 'assists', 'threes', 'steals', 'blocks', 'shots', 'goals', 'saves',
          'receptions', 'recYds', 'rushYds', 'passYds', 'tackles'}
MKT.update({'steals': 'steals', 'blocks': 'blocks', 'tackles': 'tackles'})
MIX_LEG_LO = 1.20        # under this the price is never paid for (see the table above)
MIX_LEG_HI = 1.75
MIX_RECENT = 0.70        # cautious (Wilson) hit rate over his last 12
MIX_VALUE = 0.05         # his last-40 hit rate has to beat the price's own break-even by this much
MIX_CUSHION = 0.8        # last-10 average sits this many standard deviations above the line
MIX_LONG = 40
MIX_WITHIN_H = 24        # a rung is struck on games starting in the next 24 hours, nothing later
MIX_LEAD_MIN = 20        # and not on one about to start
LOCAL_OFFSET_H = {'nbl': 10, 'AFL': 10}     # hours from UTC to the date the gamelog files a game under
LISTED_OK = ('probable', 'available', 'active')


def _sport_of(base):
    return str(base).replace('\\', '/').strip('/').split('/')[-2]


def _utc(g):
    for k in ('utc', 'gameTimeUTC', 'commence_time', 'commence', 'start'):
        v = g.get(k)
        if v:
            try:
                return datetime.datetime.fromisoformat(str(v).replace('Z', '').replace('+00:00', ''))
            except ValueError:
                pass
    return None


def _local_date(sport, st):
    return (st + datetime.timedelta(hours=LOCAL_OFFSET_H.get(sport, -6))).date().isoformat()


def _now():
    return datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)


def _aest_today(now=None):
    return ((now or _now()) + datetime.timedelta(hours=10)).date()


def leg_facts(rec, field, line, price, sport):
    """Everything the rule needs about one leg, or None when it fails. Pure: no files, no clock."""
    if price is None or line is None or price < MIX_LEG_LO or price > MIX_LEG_HI:
        return None
    vals = [float(g[field]) for g in rec['games'] if g.get(field) is not None]
    if len(vals) < MIN_GAMES:
        return None
    w12 = vals[-HIT_WINDOW:]
    recent = _wilson_lower(sum(1 for v in w12 if v >= line), len(w12))
    if recent < MIX_RECENT:
        return None
    long_ = vals[-MIX_LONG:]
    hits = sum(1 for v in long_ if v >= line)
    rate = hits / float(len(long_))
    if rate - 1.0 / price < MIX_VALUE:
        return None
    last10, last20 = vals[-10:], vals[-20:]
    mean20 = sum(last20) / len(last20)
    sd = math.sqrt(sum((v - mean20) ** 2 for v in last20) / len(last20)) or 0.01
    if (sum(last10) / len(last10) - line) / sd < MIX_CUSHION:
        return None
    # the chance used to rank tickets: his long-run rate pulled a little toward 75%, so 6 from 6
    # does not outrank 36 from 40
    p = (hits + 7.5) / (len(long_) + 10.0)
    return {'hr': p, 'hits': hits, 'of': len(long_), 'rate': rate}


def _listed(base):
    """Players on the injury list who are not marked fit. A leg on one of them is a void waiting
    to happen, and a hit rate cannot see it: his record only holds games he played."""
    out = set()
    inj = load(os.path.join(base, 'injury.json'))
    for r in (inj if isinstance(inj, list) else []):
        st = str(r.get('Status') or '').lower()
        if r.get('Player') and not any(st.startswith(ok) for ok in LISTED_OK):
            out.add(r['Player'])
    return out


def sport_legs(base, now=None):
    """Every leg that passes the rule for one sport's games in the next 24 hours.
    Returns {book: {(sport, game index): [legs]}} and says why when it has nothing."""
    now = now or _now()
    sport = _sport_of(base)
    od = load(os.path.join(base, 'odds.json')) or {}
    fx = load(os.path.join(base, 'fixture.json')) or []
    rows = list(od.get('lines') or []) + list(od.get('alt') or [])
    games = []
    for g in (fx if isinstance(fx, list) else []):
        st = _utc(g)
        if not st or not g.get('home') or not g.get('away'):
            continue
        mins = (st - now).total_seconds() / 60.0
        if MIX_LEAD_MIN <= mins <= MIX_WITHIN_H * 60:
            games.append((g, st))
    if not games or not rows:
        print('  mixed: %-4s nothing to offer (%d game(s) in the next %dh, %d priced rows)'
              % (sport, len(games), MIX_WITHIN_H, len(rows)))
        return {}
    fresh = load(os.path.join(base, 'ladder_gamelogs.json'))
    byp = build_index((fresh if isinstance(fresh, list) else []) + load_gamelogs(base))
    team_game = {}
    for gi, (g, st) in enumerate(games):
        team_game[g['home']] = gi; team_game[g['away']] = gi
    listed = _listed(base)
    out, seen, n_leg = {}, set(), 0
    why = {'not in a game': 0, 'injury list': 0, 'role': 0, 'rule': 0}
    for l in rows:
        nm, mk, bk = l.get('player'), l.get('market'), l.get('book')
        if not nm or not bk or mk not in SIMPLE or mk not in MKT or l.get('over') is None:
            continue
        key = (bk, nm, mk, l.get('line'))
        if key in seen:
            continue
        seen.add(key)
        rec = byp.get(nm)
        if not rec:
            continue
        gi = team_game.get(rec.get('team'))
        if gi is None:
            why['not in a game'] += 1; continue
        if nm in listed:
            why['injury list'] += 1; continue
        if not role_ok(rec, base):
            why['role'] += 1; continue
        f = leg_facts(rec, MKT[mk], l.get('line'), float(l['over']), sport)
        if not f:
            why['rule'] += 1; continue
        g, st = games[gi]
        tm = rec.get('team')
        leg = {'name': nm, 'market': mk, 'line': l.get('line'), 'over': float(l['over']),
               'hr': f['hr'], 'hits': f['hits'], 'of': f['of'], 'sport': sport, 'team': tm,
               'opp': g['away'] if tm == g['home'] else g['home'],
               'game_utc': st.strftime('%Y-%m-%dT%H:%MZ'), 'game_date': _local_date(sport, st),
               'year': int(g.get('season') or g.get('year') or 0) or None,
               'round': (rnum(g.get('week') if g.get('week') is not None else g.get('round'))
                         if (g.get('week') is not None or g.get('round') is not None) else None)}
        out.setdefault(bk, {}).setdefault((sport, gi), []).append(leg)
        n_leg += 1
    print('  mixed: %-4s %d game(s), %d leg(s) pass at %d book(s)  [turned away - %s]'
          % (sport, len(games), n_leg, len(out), ', '.join('%s %d' % kv for kv in why.items())))
    return out


def best_ticket(pools):
    """The ticket most likely to land at about $2: 2-4 legs, ONE PER GAME, all at one book.

    One per game because legs in the same game move together, and a same-game multi is not paid
    at the product of its legs. Legs in different games are independent, so the product of the
    prices is the price a book actually pays on the multi and the product of the chances is the
    chance. `pools` is {book: {game key: [legs]}}.
    """
    best = None
    for book in sorted(pools):
        games = {}
        for gk, legs in pools[book].items():
            byname = {}
            for lg in legs:                                  # one leg a player: his likeliest
                if lg['name'] not in byname or lg['hr'] > byname[lg['name']]['hr']:
                    byname[lg['name']] = lg
            games[gk] = sorted(byname.values(), key=lambda x: (-x['hr'], -x['over']))[:4]
        gks = sorted(games, key=lambda gk: (-games[gk][0]['hr'], str(gk)))[:8]
        for size in (2, 3, 4):
            if len(gks) < size:
                break
            for gset in combinations(gks, size):
                for pick in product(*[games[gk] for gk in gset]):
                    price, hrp = 1.0, 1.0
                    for lg in pick:
                        price *= lg['over']; hrp *= lg['hr']
                    if ODDS_LO <= price <= ODDS_HI and (best is None or
                                                        (hrp, price) > (best['hrp'], best['price'])):
                        best = {'legs': list(pick), 'hrp': hrp, 'price': price, 'book': book}
    return best


def mixed_ticket(bases, now=None):
    pools = {}
    for base in bases:
        if not os.path.isdir(base):
            continue
        try:
            got = sport_legs(base, now)
        except Exception as e:                               # one sport's bad file is not the day's
            print('  mixed: %s failed (%s)' % (base, e))
            continue
        for bk, by_game in got.items():
            pools.setdefault(bk, {}).update(by_game)
    t = best_ticket(pools)
    if not t:
        print('  mixed: no ticket of 2-4 legs in different games lands between $%.2f and $%.2f at '
              'any one book - no rung today' % (ODDS_LO, ODDS_HI))
    return t


def _next_day(d):
    try:
        return (datetime.date.fromisoformat(d) + datetime.timedelta(days=1)).isoformat()
    except (TypeError, ValueError):
        return None


def grade_mixed_leg(byp, lg, team_days, team_rounds):
    """True / False / DNP / None (not played yet) for a leg struck by the rebuilt ladder.

    Dated sports: the row for THAT game - his row on the game's own local date, against that
    opponent. Not "his first game after the bet", which graded the wrong game whenever the logs
    were a day behind. NFL: the row for that season and week exactly.

    "Did not play" needs proof: his TEAM'S rows for that game are on file and his is not. The
    first version took "the logs hold a later date" as proof, and on its first night voided a
    rung both legs of which had landed - the newest rows were filed a day ahead (UTC, not the US
    date), so no row matched the game's date and a later date was there to see. A row one day
    ahead against the same opponent is that game, and is read as it.
    """
    rec = byp.get(lg.get('pick_name') or lg.get('name'))
    fld = MKT.get(lg.get('market'), lg.get('market'))
    gd, opp, team = lg.get('game_date'), lg.get('opp'), lg.get('team')
    if gd and team_days is not None:
        nxt = _next_day(gd)
        games = rec['games'] if rec else []
        hit = [r for r in games if str(r.get('Date') or r.get('date') or '') == gd
               and (not opp or not r.get('Opp') or r.get('Opp') == opp)]
        if not hit and opp:
            hit = [r for r in games if str(r.get('Date') or r.get('date') or '') == nxt and r.get('Opp') == opp]
        if hit:
            r = hit[0]
            return (float(r[fld]) >= lg['line']) if r.get(fld) is not None else DNP
        filed = team and ((team, gd) in team_days or (opp and (team, nxt, opp) in team_days))
        return DNP if filed else None
    yr, rd = lg.get('year'), lg.get('round')
    if yr and rd is not None:
        for r in (rec['games'] if rec else []):
            if (int(r.get('Year', 0) or 0), rnum(r.get('RoundName') or r.get('Week'))) == (int(yr), int(rd)):
                return (float(r[fld]) >= lg['line']) if r.get(fld) is not None else DNP
        return DNP if (int(yr), int(rd), lg.get('team')) in team_rounds else None
    return None


def repair_bank(lad):
    """The bank is whatever the last settled day left it at. Never trust a stored null."""
    for d in reversed(lad.get('days') or []):
        if d.get('result') == 'win' and d.get('bank_after') is not None:
            return float(d['bank_after'])
        if d.get('result') == 'void' and d.get('bank_before') is not None:
            return float(d['bank_before'])
        if d.get('result') == 'loss':
            return START
        if d.get('result') in (None, 'pending') and d.get('bank_before') is not None:
            return float(d['bank_before'])
    return START


def main_mixed(out_dir, bases, strike=None, now=None, restart=False, regrade=False):
    """One challenge across every sport: $10, the whole bank on one ~$2 multi, until it busts or
    reaches the target. Settles what is pending on every run; strikes a new rung only inside the
    `strike` window (AEST hours, e.g. (6, 11)) so the rung is drawn from the whole day's games.
    """
    if not bases:
        print('mixed: no sport dirs given')
        return
    now = now or _now()
    lpath = os.path.join(out_dir, 'ladder.json')
    lad = load(lpath) or {'start': START, 'target': TARGET, 'attempt': 1, 'peak': START, 'days': []}
    lad['mixed'] = True
    lad['start'], lad['target'] = START, TARGET
    lad.setdefault('days', []); lad.setdefault('past', [])
    if lad.get('bank') is None:
        lad['bank'] = repair_bank(lad)
        print('  mixed: the stored bank was empty - rebuilt from the last settled day as $%s' % lad['bank'])
    lad['peak'] = max(float(lad.get('peak') or START), float(lad['bank']))
    if restart and lad['days']:
        # A clean start asked for by hand: the attempt so far goes on the record as it stood, and
        # the next rung is rung 1 on the starting bank. Nothing about the old attempt is rewritten.
        lad['past'].append({'attempt': lad.get('attempt', 1),
                            'rungs': len([x for x in lad['days'] if x.get('result') == 'win']),
                            'peak': lad.get('peak', START), 'ended': _aest_today(now).isoformat(),
                            'how': 'restarted by hand'})
        lad['attempt'] = lad.get('attempt', 1) + 1
        lad['days'] = []; lad['bank'] = START; lad['peak'] = START
        print('  mixed: restarted - attempt %s begins at $%s' % (lad['attempt'], START))

    cache = {}
    def sport_data(sport):
        if sport not in cache:
            base = next((b for b in bases if _sport_of(b) == sport), None)
            gl = []
            if base and os.path.isdir(base):
                fresh = load(os.path.join(base, 'ladder_gamelogs.json'))
                gl = (fresh if isinstance(fresh, list) else []) + load_gamelogs(base)
            dated = any(r.get('Date') or r.get('date') for r in gl[-50:])
            days, rounds = (set() if dated else None), set()
            for r in gl:
                d = str(r.get('Date') or r.get('date') or '')
                if dated and d:
                    days.add((r.get('Team'), d)); days.add((r.get('Team'), d, r.get('Opp')))
                elif not dated:
                    try:
                        rounds.add((int(r.get('Year', 0) or 0), rnum(r.get('RoundName') or r.get('Week')), r.get('Team')))
                    except (TypeError, ValueError):
                        pass
            cache[sport] = (build_index(gl), days, rounds)
        return cache[sport]

    if regrade and lad['days'] and lad['days'][-1].get('result') == 'void':
        # asked for by hand: read the last voided rung again against the logs as they now stand
        lad['days'][-1]['result'] = 'pending'; lad['days'][-1]['bank_after'] = None
        print('  mixed: rung %s (%s) put back to pending to be settled again' % (lad['days'][-1].get('rung'), lad['days'][-1].get('date')))

    # 1) settle what is pending, each leg against its own league's logs
    for d in lad['days']:
        if d.get('result') not in (None, 'pending'):
            continue
        outcomes = []
        for lg in (d.get('legs') or []):
            byp, days, rounds = sport_data(lg.get('sport') or d.get('sport') or '')
            outcomes.append(grade_mixed_leg(byp, lg, days, rounds))
        ref = str(d.get('game_date') or d.get('date') or '')[:10]
        try:
            age = (_aest_today(now) - datetime.date.fromisoformat(ref)).days
        except (TypeError, ValueError):
            age = 0
        before = d.get('bank_before', lad['bank'])
        legs = d.get('legs') or []
        for lg, o in zip(legs, outcomes):
            lg['result'] = 'win' if o is True else 'loss' if o is False else 'dnp' if o == DNP else None
        if DNP in outcomes:
            # A string is truthy: all() used to read a leg that never played as a leg that won.
            print('  mixed: %s void - %s did not play' % (d.get('date'),
                  ', '.join(lg.get('name') for lg, o in zip(legs, outcomes) if o == DNP)))
            d['result'] = 'void'; d['bank_after'] = before
            continue
        if any(o is False for o in outcomes):                # one miss settles it, whatever is unplayed
            d['result'] = 'loss'; d['bank_after'] = 0.0; lad['bank'] = 0.0
            continue
        if not outcomes or any(o is None for o in outcomes):
            if age > STALE_DAYS:
                print('  mixed: %s void - still not settled %s days after its games' % (d.get('date'), age))
                d['result'] = 'void'; d['bank_after'] = before
            continue
        d['result'] = 'win'; d['bank_after'] = round(before * d['odds'], 2)
        lad['bank'] = d['bank_after']; lad['peak'] = max(lad.get('peak', START), lad['bank'])
        if lad['bank'] >= lad.get('target', TARGET):
            d['complete'] = True

    # 2) strike the next rung once the last one is settled
    last = lad['days'][-1] if lad['days'] else None
    hour = (now + datetime.timedelta(hours=10)).hour
    open_now = strike is None or (strike[0] <= hour < strike[1])
    if last is not None and last.get('result') in (None, 'pending'):
        print('  mixed: rung %s is still to be settled - nothing new struck' % last.get('rung'))
    elif not open_now:
        print('  mixed: %02d:00 AEST is outside the %02d-%02d window for striking a rung - settled only'
              % (hour, strike[0], strike[1]))
    else:
        if last is None:
            bank, rung = float(lad['bank']), 1
        elif last.get('result') == 'void':
            bank, rung = float(last.get('bank_after', lad['bank'])), last.get('rung', 1)   # same rung, same bank
        elif last.get('result') == 'win' and not last.get('complete'):
            bank, rung = float(lad['bank']), last.get('rung', 1) + 1
        else:
            bank, rung = None, 1                                 # bust or topped out: a new attempt
        pick = mixed_ticket(bases, now)
        if pick:                                                 # the old rung is only replaced by a new one
            if last is not None and last.get('result') == 'void':
                lad['days'] = [x for x in lad['days'] if x is not last]
            if bank is None:
                lad['past'].append({'attempt': lad.get('attempt', 1), 'rungs': len([x for x in lad['days'] if x.get('result') == 'win']),
                                    'peak': lad.get('peak', START), 'ended': last.get('date'),
                                    'how': 'reached the target' if last.get('complete') else 'bust'})
                lad['past'] = lad['past'][-20:]
                bank = START
                lad['attempt'] = lad.get('attempt', 1) + 1
                lad['days'] = []; lad['peak'] = START
            lad['bank'] = bank
            legs = [{'name': lg['name'], 'pick_name': lg['name'], 'market': lg['market'],
                     'line': lg['line'], 'odds': lg['over'], 'team': lg.get('team'), 'opp': lg.get('opp'),
                     'sport': lg['sport'], 'year': lg.get('year'), 'round': lg.get('round'),
                     'game_utc': lg['game_utc'], 'game_date': lg['game_date'],
                     'hits': lg['hits'], 'of': lg['of'], 'p': round(lg['hr'], 3)} for lg in pick['legs']]
            sports = sorted(set(lg['sport'] for lg in legs))
            lad['days'].append({
                'date': _aest_today(now).isoformat(), 'rung': rung,
                # one sport names itself; a ticket across sports names none, and each leg carries its own
                'sport': sports[0] if len(sports) == 1 else None, 'legs': legs,
                'pick': ' + '.join('%s %s+ %s' % (lg['name'].split(' ')[-1], lg['line'], lg['market']) for lg in legs),
                'odds': round(pick['price'], 2), 'book': pick['book'], 'type': 'multi',
                'lands': round(pick['hrp'], 3), 'rule': 2,
                'bank_before': round(bank, 2), 'bank_after': None, 'result': 'pending',
                'game_date': max(lg['game_date'] for lg in legs),
                'year': legs[0].get('year') or 0, 'round': legs[0].get('round') or 0})

    lad['days'] = lad['days'][-MAX_RUNGS:]
    lad['checked'] = now.strftime('%Y-%m-%dT%H:%MZ')
    os.makedirs(out_dir, exist_ok=True)
    with open(lpath, 'w') as fh:
        json.dump(lad, fh, indent=2)
    tail = lad['days'][-1] if lad['days'] else {}
    print('ladder MIXED: attempt %s, rung %s (%s), bank $%s, latest: %s @ $%s at %s' %
          (lad.get('attempt', 1), tail.get('rung', 0), tail.get('result') or '-', lad['bank'],
           (tail.get('pick') or '-')[:70], tail.get('odds'), tail.get('book')))
    return lad


def selftest():
    """python scripts/build_ladder.py --selftest  - no files, no network, no clock."""
    import tempfile
    bad = []
    def ok(what, cond):
        print(('  ok   ' if cond else '  FAIL ') + what)
        if not cond:
            bad.append(what)
    # --- the index keeps every game of a dated sport
    rows = [{'Player': 'A', 'Team': 'X', 'Opp': 'Y', 'Year': '2027', 'Date': '2026-11-%02d' % d, 'points': 20 + d % 3}
            for d in range(1, 21)]
    byp = build_index(rows)
    ok('a dated sport keeps all 20 games (it used to keep one a season)', len(byp['A']['games']) == 20)
    nfl = [{'Player': 'B', 'Team': 'X', 'Year': '2026', 'Week': w, 'recYds': 50} for w in (1, 2, 2, 3)]
    ok('a round sport still drops the repeated week', len(build_index(nfl)['B']['games']) == 3)
    # --- the leg rule
    rec = {'games': [{'points': v} for v in [22, 25, 21, 24, 23, 26, 22, 25, 24, 23] * 4]}
    ok('a leg paid better than his record passes', leg_facts(rec, 'points', 19.5, 1.30, 'nba') is not None)
    ok('the same leg under $1.20 is turned away', leg_facts(rec, 'points', 19.5, 1.15, 'nba') is None)
    weak = {'games': [{'points': v} for v in [22, 14, 21, 12, 23, 26, 15, 25, 24, 13] * 4]}
    ok('a 60% record is turned away', leg_facts(weak, 'points', 19.5, 1.60, 'nba') is None)
    thin = {'games': [{'points': 25}] * 4}
    ok('four games is not a record', leg_facts(thin, 'points', 19.5, 1.30, 'nba') is None)
    f = leg_facts({'games': [{'points': 25 + i % 2} for i in range(6)]}, 'points', 19.5, 1.40, 'nba')
    ok('6 from 6 is ranked below a long record, not at 100%', f is not None and f['hr'] < 0.9)
    # --- the ticket: one leg a game, one book, about $2
    def L(n, g, price, hr):
        return {'name': n, 'over': price, 'hr': hr, 'sport': 'nba', 'market': 'points', 'line': 9.5}
    pools = {'BookA': {('nba', 0): [L('a', 0, 1.40, .85), L('b', 0, 1.45, .80)],
                       ('nba', 1): [L('c', 1, 1.42, .84)]},
             'BookB': {('nba', 0): [L('a', 0, 1.50, .85)]}}
    t = best_ticket(pools)
    ok('a ticket is built at one book from different games',
       t is not None and t['book'] == 'BookA' and sorted(l['name'] for l in t['legs']) == ['a', 'c'])
    ok('and it is priced inside the window', t is not None and ODDS_LO <= t['price'] <= ODDS_HI)
    ok('two legs in the same game are never a ticket',
       best_ticket({'BookA': {('nba', 0): [L('a', 0, 1.40, .85), L('b', 0, 1.45, .80)]}}) is None)
    # --- settling
    g = build_index([{'Player': 'A', 'Team': 'X', 'Opp': 'Y', 'Date': '2026-12-09', 'points': 30},
                     {'Player': 'A', 'Team': 'X', 'Opp': 'Z', 'Date': '2026-12-11', 'points': 5}])
    leg = {'name': 'A', 'team': 'X', 'market': 'points', 'line': 19.5, 'game_date': '2026-12-11', 'opp': 'Z'}
    days = {('X', '2026-12-09'), ('X', '2026-12-09', 'Y'), ('X', '2026-12-11'), ('X', '2026-12-11', 'Z'), ('W', '2026-12-13')}
    ok('a leg is settled on its own game, not the one before', grade_mixed_leg(g, leg, days, set()) is False)
    ok('a later date in the logs is NOT proof he sat out', grade_mixed_leg(g, dict(leg, game_date='2026-12-12', opp='Q'), days, set()) is None)
    ok('his team on file for that game and no row of his: he did not play',
       grade_mixed_leg(g, dict(leg, name='Nobody'), days, set()) == DNP)
    ok('a row filed a day ahead against the same opponent is that game',
       grade_mixed_leg(g, dict(leg, game_date='2026-12-10'), days, set()) is False
       and grade_mixed_leg(g, dict(leg, game_date='2026-12-08', opp='Y'), days, set()) is True)
    # --- the whole run, on a file like the one that broke it
    with tempfile.TemporaryDirectory() as tmp:
        out = os.path.join(tmp, 'data'); os.makedirs(out)
        json.dump({'bank': None, 'start': 10, 'target': 10000, 'attempt': 1, 'peak': 19, 'mixed': True,
                   'days': [{'date': '2026-09-29', 'rung': 1, 'legs': [], 'odds': 1.9, 'result': 'win',
                             'bank_before': 10, 'bank_after': 19}]}, open(os.path.join(out, 'ladder.json'), 'w'))
        base = os.path.join(tmp, 'nba', 'data'); os.makedirs(base)
        now = datetime.datetime(2026, 12, 10, 21, 0)
        fx, gl, lines = [], [], []
        for gi in range(3):
            h, a = 'H%d' % gi, 'A%d' % gi
            fx.append({'home': h, 'away': a, 'utc': '2026-12-11T0%d:00Z' % gi})
            for d in range(1, 31):
                gl.append({'Player': 'P%d' % gi, 'Team': h, 'Opp': a, 'Year': '2027', 'Date': '2026-11-%02d' % d,
                           'points': 24 + d % 4, 'minutes': 32})
            lines.append({'player': 'P%d' % gi, 'market': 'points', 'line': 19.5, 'over': 1.42, 'book': 'BookA'})
        gl.append({'Player': 'Hurt', 'Team': 'H0', 'Opp': 'A0', 'Year': '2027', 'Date': '2026-11-30', 'points': 30, 'minutes': 30})
        json.dump(fx, open(os.path.join(base, 'fixture.json'), 'w'))
        json.dump(gl, open(os.path.join(base, 'gamelogs_2027.json'), 'w'))
        json.dump({'lines': lines}, open(os.path.join(base, 'odds.json'), 'w'))
        json.dump([{'Player': 'P2', 'Status': 'Out'}], open(os.path.join(base, 'injury.json'), 'w'))
        lad = main_mixed(out, [base], (6, 11), now)                 # 07:00 AEST
        d = lad['days'][-1]
        ok('a null bank no longer stops the run, and is rebuilt as $19', lad['bank'] == 19.0)
        ok('the next rung is rung 2 on the $19', d['rung'] == 2 and d['bank_before'] == 19.0 and d['result'] == 'pending')
        ok('the injured player is not on the ticket', all(l['name'] != 'P2' for l in d['legs']) and len(d['legs']) == 2)
        ok('every leg carries its own sport, game and record', all(l.get('sport') == 'nba' and l.get('game_date') and l.get('of') for l in d['legs']))
        # the games are played: one leg lands, the other never takes the floor
        for l in d['legs'][:1]:
            gl.append({'Player': l['name'], 'Team': l['team'], 'Opp': l['opp'], 'Year': '2027', 'Date': l['game_date'], 'points': 30, 'minutes': 33})
        other = d['legs'][1]                                         # his team-mate is on file for that game; he is not
        gl.append({'Player': 'Mate', 'Team': other['team'], 'Opp': other['opp'], 'Year': '2027', 'Date': other['game_date'], 'points': 1})
        json.dump(gl, open(os.path.join(base, 'gamelogs_2027.json'), 'w'))
        lad = main_mixed(out, [base], (6, 11), datetime.datetime(2026, 12, 12, 3, 0))    # 13:00 AEST: settle only
        d = lad['days'][-1]
        ok('a leg that never played voids the day - it is not read as a win', d['result'] == 'void' and lad['bank'] == 19.0)
        ok('outside the strike window nothing new is struck', len(lad['days']) == 2)
        # his row turns up after all (filed late, and a day ahead): a regrade reads the void again
        gl.append({'Player': other['name'], 'Team': other['team'], 'Opp': other['opp'], 'Year': '2027',
                   'Date': _next_day(other['game_date']), 'points': 30, 'minutes': 33})
        json.dump(gl, open(os.path.join(base, 'gamelogs_2027.json'), 'w'))
        lad = main_mixed(out, [base], (6, 11), datetime.datetime(2026, 12, 12, 3, 0), False, True)
        ok('a wrongly voided rung can be settled again, and wins', lad['days'][-1]['result'] == 'win'
           and lad['bank'] == round(19 * lad['days'][-1]['odds'], 2))
        lad = main_mixed(out, [base], None, datetime.datetime(2026, 12, 12, 3, 0), True)
        ok('a restart files the old attempt and begins attempt 2 at $10',
           lad['attempt'] == 2 and lad['bank'] == START and lad['past'][-1]['attempt'] == 1
           and lad['past'][-1]['rungs'] == 2 and all(x.get('bank_before') == START for x in lad['days']))
    print('%d failed' % len(bad))
    if bad:
        sys.exit(1)


if __name__ == '__main__':
    main()
