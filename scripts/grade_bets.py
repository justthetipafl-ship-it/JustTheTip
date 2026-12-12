#!/usr/bin/env python3
"""Settle the published bet ledger from the game logs.

    python3 scripts/grade_bets.py                  # grade data/results.json in place
    python3 scripts/grade_bets.py --dry-run        # say what would change, write nothing
    python3 scripts/grade_bets.py --selftest       # synthetic cases, no repo data needed

WHY THIS EXISTS
A tipped record is only worth looking at if its losers appear in it, and the quickest way to lose
that is a human deciding which bets are settled. The page already grades a running tip from the
game logs and shows it on the card - but that is computed in the browser and written nowhere, so
data/results.json kept every bet at 'pending' for ever and the published record never moved.
Nothing else writes that file: only the entry tool, by hand, and the entry tool has no screen for
settling a bet it already saved. So this runs after each data build and closes the loop.

WHAT IT WILL AND WILL NOT DECIDE
It writes only outcomes that are unambiguous, and leaves everything else pending with a reason
printed, because a wrong settlement in a published record is far worse than a slow one:

  * every leg landed                  -> win, returned = stake x odds
  * any leg beaten                    -> loss, returned = 0 (the rest cannot save it)
  * a SINGLE that pushed or voided    -> void, stake refunded
  * a MULTI with a void leg           -> LEFT PENDING. The book dropped that leg and re-priced
                                         the ticket, and we do not know the new price; claiming
                                         a win at odds nobody was paid is the one thing a record
                                         must never do.
  * a player not in the game logs     -> LEFT PENDING, and named. A name that does not match is
                                         the single most likely reason a bet never settles.
  * a leg with no game to point at    -> LEFT PENDING, and named.

A row that is already settled is never touched, whatever the logs say now.

KEEPING IT HONEST
These rules also exist in JavaScript, in the page, so a reader can see a tip grade itself live.
Two implementations of one rule set is exactly how a record ends up saying "won" on the page and
"loss" in the ledger, so tests/grader_test.js runs both over the same bets and the same game logs
and fails on any disagreement. Change a rule here and that test tells you to change it there.
"""
import argparse
import json
import os
import sys

# a sport missing here is never graded, so its bets sit pending for ever
SPORT_DIR = {'afl': 'AFL', 'nfl': 'nfl', 'epl': 'EPL', 'mlb': 'mlb', 'nbl': 'nbl', 'nhl': 'nhl',
             'nba': 'nba'}

# --- these three tables mirror index.html exactly; grader_test.js is what keeps them in step ---
# a posted market does not always share its name with the gamelog column
MKT_FIELD = {'nfl': {'sacks': 'defSacks', 'anytimeTd': 'totalTds'}}
# a row whose minutes say he did not play is not a game, whatever else it carries
PLAY_GATE = {'epl': 'min', 'afl': 'tog', 'nbl': 'minutes', 'nhl': 'toiMin'}
# proof he was on the field, so an absent stat reads as a real zero rather than a missing one
COVER_FIELD = {'epl': {'field': 'passes', 'min': None}, 'nfl': {'field': 'snapPct', 'min': 0.1}}


# HE LEFT EARLY (12 Dec 2026). A player who takes the field and is hurt in the first quarter has a
# real stat line, so an over on him graded as a plain loss - but books often refund those, and the
# grader cannot know which they did. Jake Ferguson, 1 Nov 2026: 5% of snaps, no yards, refunded by
# the book, and only right in the record because it was settled by hand first.
# So a leg whose outcome an early exit would explain - an over that missed, an under that landed -
# is HELD for a person when he played well under this share of the game AND under half of what he
# usually plays (a backup who always plays 15% has not left early). A leg that is beaten anyway
# still loses its multi; nothing here ever turns a result into a win.
# Checked against the 220 settled NFL legs on file: 9 would have been held, Ferguson among them.
EARLY_EXIT = {'nfl': ('snapPct', 25), 'nba': ('minutes', 10), 'nbl': ('minutes', 10),
              'nhl': ('toiMin', 6), 'afl': ('tog', 30), 'epl': ('min', 25)}


def early_exit(sport, row, logs):
    """Did he play so little of this game that the result needs a person? Mirrors betEarlyExit()."""
    spec = EARLY_EXIT.get(sport)
    if not spec:
        return False
    field, floor = spec
    p = num(row.get(field))
    if p is None or p >= floor:
        return False
    others = sorted(x for x in (num(r.get(field)) for r in (logs or []) if r is not row)
                    if x is not None and x > 0)
    if len(others) < 3:
        return True                      # nothing to compare with: a share this low is held
    mid = len(others) // 2
    usual = others[mid] if len(others) % 2 else (others[mid - 1] + others[mid]) / 2.0
    return p < usual * 0.5


def load(path, default=None):
    try:
        with open(path, encoding='utf-8') as fh:
            return json.load(fh)
    except (OSError, json.JSONDecodeError):
        return default


def num(v):
    """The float of v, or None - mirroring JS isFinite, where '' and bools are not numbers."""
    if v is None or isinstance(v, bool) or v == '':
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return None if f != f or f in (float('inf'), float('-inf')) else f


def gamelogs_for(root, sport):
    """Every gamelog row for a sport, whether it ships one file or one per season."""
    base = os.path.join(root, SPORT_DIR.get(sport, sport), 'data')
    rows = load(os.path.join(base, 'gamelogs.json'))
    out = list(rows) if isinstance(rows, list) else []
    meta = load(os.path.join(base, 'meta.json'), {}) or {}
    for name in (meta.get('gamelogFiles') or []):
        part = load(os.path.join(base, name))
        if isinstance(part, list):
            out.extend(part)
    if not out:
        # some sports ship only per-season files and no meta list
        try:
            for fn in sorted(os.listdir(base)):
                if fn.startswith('gamelogs') and fn.endswith('.json') and fn != 'gamelogs.json':
                    part = load(os.path.join(base, fn))
                    if isinstance(part, list):
                        out.extend(part)
        except OSError:
            pass
    return out


def index_logs(rows):
    """Game logs by player, de-duplicated per game, plus the columns this sport actually carries.

    Both halves mirror the page's buildIndexes. The dedupe matters because NHL's build emits each
    game three times; the column list matters because a market the logs never carry must read as
    unverifiable rather than as a confident zero (see stat_of).
    """
    by_name, fields, seen = {}, set(), set()
    for r in rows:
        if not isinstance(r, dict):
            continue
        name = r.get('Player') or r.get('player')
        if not name:
            continue
        gid = r.get('MatchId')
        if gid is None:
            gid = r.get('matchId')
        if gid is None:
            gid = str(r.get('Date') or r.get('date') or '') or None
        if gid is not None and gid != '':
            key = (name, str(gid))
            if key in seen:
                continue
            seen.add(key)
        by_name.setdefault(name, []).append(r)
        fields.update(r.keys())
    return by_name, fields


def stat_of(sport, row, market, fields):
    """The market's value on one gamelog row. Mirrors statOf() in index.html."""
    market = MKT_FIELD.get(sport, {}).get(market, market)
    gate = PLAY_GATE.get(sport)
    if gate and row.get(gate) is not None:
        g = num(row.get(gate))
        if g is not None and g <= 0:
            return None                       # on the sheet, did not take the field
    v = num(row.get(market))
    if v is not None:
        return v
    cover = COVER_FIELD.get(sport)
    if not cover:
        return None
    # a market this sport's logs do not carry at all is UNVERIFIABLE, never a zero: on an over a
    # confident zero is a silent loss on a bet nothing could check
    if fields and market not in fields:
        return None
    cv = num(row.get(cover['field']))
    if cv is None:
        return None
    if cover.get('min') is not None and cv < cover['min']:
        return None
    return 0.0


def leg_row(leg, by_name, fields):
    """Which gamelog row this leg is about. Mirrors betLegRow() in index.html."""
    if not by_name:
        return ('nodata', None)
    logs = by_name.get(leg.get('player'))
    if not logs:
        return ('noplayer', None)
    want_id = leg.get('matchId')
    want_id = None if want_id is None else str(want_id)
    want_date = str(leg.get('date'))[:10] if leg.get('date') else None
    want_opp = str(leg.get('opp')).upper() if leg.get('opp') else None
    dated = False
    for r in logs:
        if want_id is not None:
            if str(r.get('MatchId')) == want_id:
                return ('played', r)
            continue
        d = str(r.get('Date') or r.get('date') or '')[:10]
        if d:
            dated = True
        if not want_date or d != want_date:
            continue
        if want_opp and str(r.get('Opp') or r.get('opp') or '').upper() != want_opp:
            continue
        return ('played', r)
    if want_id is None and (not want_date or not dated):
        return ('unpinned', None)             # nothing to pin it to: it can never settle
    return ('notyet', None)


# ---- GAME LEGS (12 Dec 2026) --------------------------------------------------------------------
# A leg on the game rather than a player: head to head, line, total, team total. It settles from
# the scoreline in <sport>/data/results.json, the same file the page's "last 5" reads. Until now
# such a tip could only be typed as free text and settled by hand - the one kind of bet in the
# record whose outcome a person chose.
#
#   {'kind': 'team', 'sport': 'nfl', 'market': 'line', 'team': 'CLE', 'line': -4.5,
#    'home': 'CLE', 'away': 'ATL', 'date': '2026-12-13', 'matchId': '2026_15_ATL_CLE'}
#
#   h2h        team wins. A level score is a push (a two-way price has no draw to lose to).
#   line       team's score plus its line beats the other side's. Level after the line: push.
#   total      both scores added, over or under the line. Exactly on it: push.
#   teamTotal  that team's own score, over or under the line. Exactly on it: push.
#
# WHICH GAME is pinned the way a player leg's is: by the game's own id where the results carry one
# (NBA, NHL, NBL, MLB gameId; NFL's {season}_{week}_{away}_{home}), otherwise by the date and both
# teams. A final score is the whole game, overtime and shootout included, which is how books
# settle these in every sport carried here.
TEAM_MARKETS = ('h2h', 'line', 'total', 'teamTotal')


def results_for(root, sport):
    doc = load(os.path.join(root, SPORT_DIR.get(sport, sport), 'data', 'results.json'))
    if isinstance(doc, list):
        return doc
    if isinstance(doc, dict):
        for k in ('results', 'rows', 'games'):
            if isinstance(doc.get(k), list):
                return doc[k]
    return []


def result_id(sport, r):
    if r.get('gameId') is not None:
        return str(r.get('gameId'))
    if sport == 'nfl' and r.get('season') is not None and r.get('week') is not None:
        return '%s_%02d_%s_%s' % (r.get('season'), int(r.get('week')), r.get('away'), r.get('home'))
    return None


def team_row(leg, sport, rows):
    """Which result row this leg is about. Mirrors betTeamRow() in index.html."""
    if not rows:
        return ('nodata', None)
    home, away = leg.get('home'), leg.get('away')
    want_id = None if leg.get('matchId') is None else str(leg.get('matchId'))
    want_date = str(leg.get('date'))[:10] if leg.get('date') else None
    if not home or not away or (want_id is None and not want_date):
        return ('unpinned', None)
    def score(r):
        hs = num(r.get('hs') if r.get('hs') is not None else r.get('homeScore'))
        as_ = num(r.get('as') if r.get('as') is not None else r.get('awayScore'))
        return ('notyet', None) if hs is None or as_ is None else ('played', (hs, as_))

    by_date = []
    for r in rows:
        if not isinstance(r, dict):
            continue
        if want_id is not None and result_id(sport, r) == want_id:
            return score(r)
        if want_date and str(r.get('date') or '')[:10] == want_date \
                and r.get('home') == home and r.get('away') == away:
            by_date.append(r)
    # No row carries that id (or the leg has none): the date and both teams, but only when that
    # names ONE game - a double-header is two, and picking one would be a guess.
    if len(by_date) == 1:
        return score(by_date[0])
    return ('notyet', None)


def settle_team_leg(leg, sport, rows):
    """One game leg's outcome. Mirrors betSettleTeamLeg() in index.html."""
    market = leg.get('market')
    if market not in TEAM_MARKETS:
        return {'res': 'pending', 'why': 'unverifiable', 'have': None}
    state, sc = team_row(leg, sport, rows)
    if state != 'played':
        return {'res': 'pending', 'why': state}
    hs, as_ = sc
    under = str(leg.get('side') or 'over') == 'under'
    if market == 'total':
        line = num(leg.get('line'))
        if line is None:
            return {'res': 'pending', 'why': 'noline', 'have': hs + as_}
        v = hs + as_
        if v == line:
            return {'res': 'void', 'why': 'push', 'have': v}
        return {'res': 'win' if (v < line if under else v > line) else 'loss', 'have': v}
    team = leg.get('team')
    if team not in (leg.get('home'), leg.get('away')):
        return {'res': 'pending', 'why': 'unpinned'}
    f, a = (hs, as_) if team == leg.get('home') else (as_, hs)
    if market == 'h2h':
        if f == a:
            return {'res': 'void', 'why': 'push', 'have': 0}
        return {'res': 'win' if f > a else 'loss', 'have': f - a}
    line = num(leg.get('line'))
    if line is None:
        return {'res': 'pending', 'why': 'noline', 'have': f}
    if market == 'line':
        d = f + line - a
        if d == 0:
            return {'res': 'void', 'why': 'push', 'have': f - a}
        return {'res': 'win' if d > 0 else 'loss', 'have': f - a}
    if f == line:
        return {'res': 'void', 'why': 'push', 'have': f}
    return {'res': 'win' if (f < line if under else f > line) else 'loss', 'have': f}


def settle_leg(leg, data, results=None):
    """One leg's outcome. Mirrors betSettleLeg() in index.html."""
    sport = str(leg.get('sport') or '').lower()
    if sport not in SPORT_DIR:
        return {'res': 'pending', 'why': 'nodata'}
    if leg.get('kind') == 'team':
        return settle_team_leg(leg, sport, results(sport) if results else [])
    by_name, fields = data(sport)
    state, row = leg_row(leg, by_name, fields)
    if state != 'played':
        return {'res': 'pending', 'why': state}
    # TWO VERY DIFFERENT REASONS A STAT READS AS NOTHING, and they do not settle the same way:
    #   he was named but did not take the field  -> a VOID, which books refund. Correct.
    #   the logs do not carry this market at all -> we do not know what happened, so refunding it
    #                                               publishes a neutral result for a bet that had
    #                                               a real outcome. That is a wrong answer, not a
    #                                               cautious one, so it is HELD for a human.
    field = MKT_FIELD.get(sport, {}).get(leg.get('market'), leg.get('market'))
    if fields and field not in fields:
        return {'res': 'pending', 'why': 'unverifiable', 'have': None}
    v = stat_of(sport, row, leg.get('market'), fields)
    if v is None:
        return {'res': 'void', 'why': 'didnotplay', 'have': None}
    line = num(leg.get('line'))
    if line is None:
        return {'res': 'pending', 'why': 'noline', 'have': v}
    if v == line:
        return {'res': 'void', 'why': 'push', 'have': v}
    over = str(leg.get('side') or 'over') != 'under'
    won = v > line if over else v < line
    if (over and not won) or (not over and won):
        if early_exit(sport, row, by_name.get(leg.get('player'))):
            return {'res': 'pending', 'why': 'earlyexit', 'have': v}
    return {'res': 'win' if won else 'loss', 'have': v}


def settle(bet, data, results=None):
    """A whole bet. Mirrors betSettle() in index.html; returns None for a bet with no legs."""
    legs = bet.get('legs') or []
    if not legs:
        return None
    out = [settle_leg(l, data, results) for l in legs]
    pending = [x for x in out if x['res'] == 'pending']
    lost = [x for x in out if x['res'] == 'loss']
    voided = [x for x in out if x['res'] == 'void']
    if lost:
        return {'result': 'loss', 'legs': out, 'ret': 0}
    if pending:
        return {'result': 'pending', 'legs': out, 'open': len(pending)}
    if voided:
        stake = num(bet.get('stake'))
        if len(legs) == 1:
            return {'result': 'void', 'legs': out,
                    'ret': round(stake, 2) if stake is not None else None}
        return {'result': 'review', 'legs': out,
                'why': '%d leg%s voided - the book will have re-priced this, so it needs settling '
                       'by hand' % (len(voided), '' if len(voided) == 1 else 's')}
    odds, stake = num(bet.get('odds')), num(bet.get('stake'))
    return {'result': 'win', 'legs': out,
            'ret': round(stake * odds, 2) if (odds is not None and stake is not None) else None}


WHY_TEXT = {
    'noplayer': 'that name is not in the game logs, so this bet can never settle itself',
    'unpinned': 'the leg names no game, so it can never settle itself',
    'nodata':   'no game logs loaded for that sport',
    'notyet':   'the game has not been played yet',
    'noline':   'the leg has no line',
    'unverifiable': 'the game logs do not carry that market, so it cannot be graded here',
    'earlyexit': 'he left the game early, and a book may have refunded it - settle it by hand',
}


def grade(root, path, dry_run=False, quiet=False):
    """Settle what can be settled. Returns (changed, held) counts."""
    doc = load(path)
    if doc is None:
        print('no ledger at %s - nothing to grade' % path)
        return 0, 0
    bets = doc if isinstance(doc, list) else (doc.get('bets') or [])
    cache = {}

    def data(sport):
        if sport not in cache:
            cache[sport] = index_logs(gamelogs_for(root, sport))
        return cache[sport]

    rcache = {}

    def results(sport):
        if sport not in rcache:
            rcache[sport] = results_for(root, sport)
        return rcache[sport]

    changed, held, notes = 0, 0, []
    for b in bets:
        if not isinstance(b, dict) or b.get('result') != 'pending':
            continue                          # a settled row is never re-graded
        if not (b.get('legs') or []):
            held += 1
            notes.append('%s  held: typed as free text, so it has to be settled by hand'
                         % (str(b.get('bet'))[:48]))
            continue
        s = settle(b, data, results)
        if s is None or s['result'] in ('pending', 'review'):
            held += 1
            if s and s['result'] == 'review':
                notes.append('%s  HELD: %s' % (str(b.get('bet'))[:48], s.get('why')))
            else:
                whys = {x.get('why') for x in (s or {}).get('legs', []) if x['res'] == 'pending'}
                loud = [w for w in whys if w in ('noplayer', 'unpinned', 'noline',
                                                  'unverifiable', 'earlyexit')]
                if loud:
                    notes.append('%s  HELD: %s'
                                 % (str(b.get('bet'))[:48],
                                    '; '.join(WHY_TEXT.get(w, w) for w in sorted(loud))))
            continue
        b['result'] = s['result']
        if s.get('ret') is not None:
            b['returned'] = s['ret']
        # The dashboard is in UNITS and prefers a stored returnedUnits over re-deriving one, which
        # is what every imported row carries. Writing it keeps a graded row the same shape as the
        # rest of the ledger instead of leaning on the page to work it out. Same number either
        # way - units x odds for a winner, the stake back for a void, nothing for a loser.
        u = num(b.get('units'))
        if u is not None:
            odds = num(b.get('odds'))
            if s['result'] == 'win' and odds is not None:
                b['returnedUnits'] = round(u * odds, 4)
            elif s['result'] == 'void':
                b['returnedUnits'] = round(u, 4)
            else:
                b['returnedUnits'] = 0
        changed += 1
        if not quiet:
            print('  %-50s -> %-5s %s' % (str(b.get('bet'))[:50], s['result'],
                                          ('$%.2f back' % s['ret']) if s.get('ret') else ''))
    for n in notes:
        print('  ' + n)
    if changed and not dry_run:
        if isinstance(doc, dict):
            doc['bets'] = bets
            doc['updated'] = __import__('datetime').datetime.utcnow().isoformat(
                timespec='seconds') + 'Z'
        with open(path, 'w', encoding='utf-8') as fh:
            json.dump(doc, fh, separators=(',', ':'))
    print('%s%d settled, %d still running' % ('(dry run) ' if dry_run else '', changed, held))
    return changed, held


def selftest():
    fails = []

    def chk(name, cond, detail=''):
        print(('  ok   ' if cond else '  FAIL ') + name + ('  ' + detail if detail else ''))
        if not cond:
            fails.append(name)

    rows = [{'Player': 'A Man', 'MatchId': 'G1', 'Team': 'JAX', 'Opp': 'PHI', 'recYds': 49,
             'snapPct': 80, 'receptions': 0},
            {'Player': 'B Man', 'MatchId': 'G1', 'Team': 'PHI', 'Opp': 'JAX', 'recYds': 0,
             'snapPct': 0.05}]
    by_name, fields = index_logs(rows)
    data = lambda sport: (by_name, fields)
    leg = lambda **kw: dict({'sport': 'nfl', 'player': 'A Man', 'market': 'recYds',
                             'matchId': 'G1', 'side': 'over'}, **kw)
    bet = lambda legs, **kw: dict({'stake': 10, 'odds': 1.9, 'legs': legs}, **kw)

    chk('a clear over wins', settle(bet([leg(line=40)]), data)['result'] == 'win')
    chk('and pays stake x odds', settle(bet([leg(line=40)]), data)['ret'] == 19)
    chk('a clear over that misses loses', settle(bet([leg(line=60)]), data)['result'] == 'loss')
    chk('an under that lands wins',
        settle(bet([leg(line=60, side='under')]), data)['result'] == 'win')
    chk('exactly on the line is a push, refunded',
        settle(bet([leg(line=49)]), data)['result'] == 'void'
        and settle(bet([leg(line=49)]), data)['ret'] == 10)
    chk('a push inside a multi is held for a human',
        settle(bet([leg(line=40), leg(line=49)], odds=4), data)['result'] == 'review')
    chk('one leg down kills the multi',
        settle(bet([leg(line=40), leg(line=60)], odds=4), data)['result'] == 'loss')
    chk('an unknown player is held, never dropped',
        settle(bet([leg(player='Nobody')]), data)['legs'][0]['why'] == 'noplayer')
    chk('an unplayed game is held',
        settle(bet([leg(matchId='G9')]), data)['legs'][0]['why'] == 'notyet')
    chk('a leg with no game to point at is held and named',
        settle(bet([{'sport': 'nfl', 'player': 'A Man', 'market': 'recYds', 'line': 10}]),
               data)['legs'][0]['why'] == 'unpinned')
    r_un = settle(bet([leg(market='firstScorer', line=0.5)]), data)
    chk('a market the logs never carry is HELD, not refunded',
        r_un['result'] == 'pending' and r_un['legs'][0]['why'] == 'unverifiable',
        '(refunding it publishes a neutral result for a bet that had a real outcome)')
    chk('while a man who played and caught nothing is a real zero',
        settle(bet([leg(market='receptions', line=0.5)]), data)['result'] == 'loss')
    r_np = settle(bet([leg(player='B Man', market='receptions', line=0.5)]), data)
    chk('while a man who did not take the field is a void, which books refund',
        r_np['result'] == 'void' and r_np['legs'][0]['why'] == 'didnotplay',
        '(snapPct below the floor)')
    chk('a bet with no legs grades to nothing', settle(bet([]), data) is None)
    chk('a sport we do not carry is held',
        settle(bet([leg(sport='ncaaf')]), data)['legs'][0]['why'] == 'nodata')

    # he left early
    ee_rows = [{'Player': 'Hurt Man', 'MatchId': 'W%d' % i, 'recYds': 60, 'snapPct': 80} for i in range(1, 6)] \
        + [{'Player': 'Hurt Man', 'MatchId': 'W9', 'recYds': 0, 'snapPct': 5},
           {'Player': 'Hurt Man', 'MatchId': 'W10', 'recYds': 30, 'snapPct': 50}] \
        + [{'Player': 'Depth Man', 'MatchId': 'W%d' % i, 'recYds': 4, 'snapPct': 14} for i in range(1, 6)] \
        + [{'Player': 'Depth Man', 'MatchId': 'W9', 'recYds': 0, 'snapPct': 12}]
    eb, ef = index_logs(ee_rows)
    edata = lambda sport: (eb, ef)
    el = lambda **kw: dict({'sport': 'nfl', 'player': 'Hurt Man', 'market': 'recYds', 'matchId': 'W9', 'side': 'over', 'line': 14.5}, **kw)
    r_ee = settle(bet([el()]), edata)
    chk('an over that missed on 5% of snaps, by a man who plays 80%, is held for a person',
        r_ee['result'] == 'pending' and r_ee['legs'][0]['why'] == 'earlyexit' and r_ee['legs'][0]['have'] == 0)
    chk('so is an under that landed the same way',
        settle(bet([el(side='under')]), edata)['legs'][0]['why'] == 'earlyexit')
    chk('a miss on a normal share of the game is a plain loss',
        settle(bet([el(matchId='W10', line=40.5)]), edata)['result'] == 'loss')
    chk('a backup who always plays 14% has not left early: his miss is a loss',
        settle(bet([el(player='Depth Man')]), edata)['result'] == 'loss')
    chk('an early exit never rescues a multi with a leg that is beaten anyway',
        settle(bet([el(), el(matchId='W10', line=40.5)], odds=4), edata)['result'] == 'loss')
    chk('and holds a multi whose other legs landed',
        settle(bet([el(), el(matchId='W10', line=20.5)], odds=4), edata)['result'] == 'pending')

    # game legs, from the scoreline
    res_rows = [{'season': 2026, 'week': 15, 'home': 'CLE', 'away': 'ATL', 'hs': 24, 'as': 20, 'date': '2026-12-13'},
                {'season': 2026, 'week': 15, 'home': 'GB', 'away': 'BUF', 'hs': 17, 'as': 17, 'date': '2026-12-13'},
                {'season': 2026, 'week': 16, 'home': 'NE', 'away': 'MIN', 'date': '2026-12-20'}]
    results = lambda sport: res_rows
    tl = lambda **kw: dict({'kind': 'team', 'sport': 'nfl', 'home': 'CLE', 'away': 'ATL',
                            'matchId': '2026_15_ATL_CLE', 'date': '2026-12-13'}, **kw)
    one = lambda l, **kw: settle(bet([l], **kw), data, results)
    chk('head to head: the winner wins, the loser loses',
        one(tl(market='h2h', team='CLE'))['result'] == 'win' and one(tl(market='h2h', team='ATL'))['result'] == 'loss')
    chk('line -3.5 covers a four-point win, -4.5 does not',
        one(tl(market='line', team='CLE', line=-3.5))['result'] == 'win'
        and one(tl(market='line', team='CLE', line=-4.5))['result'] == 'loss')
    chk('the other side of that line is the mirror',
        one(tl(market='line', team='ATL', line=4.5))['result'] == 'win'
        and one(tl(market='line', team='ATL', line=3.5))['result'] == 'loss')
    chk('a line that lands exactly is a push, refunded',
        one(tl(market='line', team='CLE', line=-4))['result'] == 'void' and one(tl(market='line', team='ATL', line=4))['ret'] == 10)
    chk('total 43.5: 44 points is over, not under',
        one(tl(market='total', line=43.5))['result'] == 'win' and one(tl(market='total', line=43.5, side='under'))['result'] == 'loss')
    chk('total exactly 44 is a push either side',
        one(tl(market='total', line=44))['result'] == 'void' and one(tl(market='total', line=44, side='under'))['result'] == 'void')
    chk('team total is that team\'s own score',
        one(tl(market='teamTotal', team='ATL', line=20.5))['result'] == 'loss'
        and one(tl(market='teamTotal', team='ATL', line=20.5, side='under'))['result'] == 'win'
        and one(tl(market='teamTotal', team='CLE', line=20.5))['result'] == 'win')
    chk('a level game pushes a head to head',
        one(tl(market='h2h', team='GB', home='GB', away='BUF', matchId='2026_15_BUF_GB'))['result'] == 'void')
    chk('a game with no score yet is held',
        one(tl(market='total', line=40.5, home='NE', away='MIN', matchId='2026_16_MIN_NE', date='2026-12-20'))['legs'][0]['why'] == 'notyet')
    chk('a game found by date and teams when the leg has no id',
        one(tl(market='h2h', team='CLE', matchId=None))['result'] == 'win')
    chk('a game leg that names no game is held and named',
        one({'kind': 'team', 'sport': 'nfl', 'market': 'h2h', 'team': 'CLE', 'home': 'CLE', 'away': 'ATL'})['legs'][0]['why'] == 'unpinned')
    chk('a team that is not in the game is held, never guessed',
        one(tl(market='h2h', team='DAL'))['legs'][0]['why'] == 'unpinned')
    chk('a game market this grader does not know is held',
        one(tl(market='firstHalfTotal', line=20.5))['legs'][0]['why'] == 'unverifiable')
    chk('a player leg and a game leg settle together in one multi',
        settle(bet([leg(line=40), tl(market='total', line=43.5)], odds=3.5), data, results)['result'] == 'win'
        and settle(bet([leg(line=40), tl(market='total', line=44.5)], odds=3.5), data, results)['result'] == 'loss')
    chk('a pushed game leg holds a multi for a human',
        settle(bet([leg(line=40), tl(market='total', line=44)], odds=3.5), data, results)['result'] == 'review')

    print('\nselftest: ' + ('FAILED - ' + ', '.join(fails) if fails else 'ALL PASS ok'))
    return 1 if fails else 0


def emit(root, path):
    """Every pending bet's full verdict as JSON on stdout. Writes nothing.

    This is what tests/grader_test.js reads to compare this grader against the page's engine,
    bet for bet and leg for leg. It reports the HELD ones too - "pending, because that name is
    not in the logs" is a verdict, and one the two have to agree on just as much as a win.
    """
    doc = load(path) or []
    bets = doc if isinstance(doc, list) else (doc.get('bets') or [])
    cache = {}

    def data(sport):
        if sport not in cache:
            cache[sport] = index_logs(gamelogs_for(root, sport))
        return cache[sport]

    rcache = {}

    def results(sport):
        if sport not in rcache:
            rcache[sport] = results_for(root, sport)
        return rcache[sport]

    out = {}
    for b in bets:
        if not isinstance(b, dict) or b.get('result') != 'pending':
            continue
        s = settle(b, data, results)
        out[b.get('id')] = None if s is None else {
            'result': s['result'], 'ret': s.get('ret'),
            'legs': [{'res': x['res'], 'why': x.get('why'), 'have': x.get('have')}
                     for x in s.get('legs', [])]}
    json.dump(out, sys.stdout)
    return 0


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--root', default='.', help='repo root (default .)')
    ap.add_argument('--file', default=None, help='the ledger (default <root>/data/results.json)')
    ap.add_argument('--dry-run', action='store_true')
    ap.add_argument('--selftest', action='store_true')
    ap.add_argument('--emit', action='store_true',
                    help='print every pending bet\'s verdict as JSON and write nothing')
    a = ap.parse_args()
    if a.selftest:
        sys.exit(selftest())
    if a.emit:
        sys.exit(emit(a.root, a.file or os.path.join(a.root, 'data', 'results.json')))
    sys.exit(0 if grade(a.root, a.file or os.path.join(a.root, 'data', 'results.json'),
                        dry_run=a.dry_run)[0] >= 0 else 1)
