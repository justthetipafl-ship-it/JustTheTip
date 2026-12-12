#!/usr/bin/env python3
"""How each tip's price compares with the last price on file before its game.

    python3 scripts/build_clv.py --root .        # write data/clv.json
    python3 scripts/build_clv.py --selftest

WHY
A record of wins and losses takes hundreds of bets to say anything, because most of it is luck.
The price is not luck. If a tip was posted at $1.90 and the best price anywhere just before the
game was $1.80, the market moved toward the tip; if it was $2.00, the tip took a worse price than
waiting would have got. Over a season that gap says more about the tipping than the results do,
and it cannot be argued with afterwards.

WHAT IT COMPARES
A tip that is ONE player leg, at its own posted odds, against the BEST price across every book for
the same player, market, line and side in the odds archive (<sport>/odds-history/), as last seen
before the game. Best-of-all-books is a hard benchmark on purpose: a tip taken at one book is
being measured against the top of the whole board.

WHAT IT LEAVES OUT, AND SAYS SO
  - multis: a same-game multi is priced as a bundle, not as its legs multiplied
  - game legs: the archive only holds game markets from 12 Dec 2026
  - a line that was gone by the close: the archive keeps each line as LAST SEEN. When a market
    moves, the old line stops being quoted, and its last sighting is hours old - that is not a
    closing price and is not counted as one. Only a sighting within WINDOW_HOURS of the start is.
  - a tip whose line or side the archive never held
Every one of those is counted in the output, so the figure never looks more complete than it is.
"""
import argparse
import datetime
import glob
import gzip
import json
import os
import statistics
import sys

SPORT_DIR = {'afl': 'AFL', 'nfl': 'nfl', 'epl': 'EPL', 'mlb': 'mlb', 'nbl': 'nbl', 'nhl': 'nhl', 'nba': 'nba'}
WINDOW_HOURS = 3.0          # a last sighting this close to the start is treated as the closing price
LEVEL = 0.0005              # within this of each other, the tip and the close are the same price


def parse_ts(s):
    if not s:
        return None
    s = str(s).strip().replace('Z', '+00:00')
    try:
        if len(s) == 16 + 6 or len(s) == 16:          # 2026-12-06T10:43(+00:00): no seconds
            s = s[:16] + ':00' + s[16:]
        d = datetime.datetime.fromisoformat(s)
        return d if d.tzinfo else d.replace(tzinfo=datetime.timezone.utc)
    except ValueError:
        return None


class Archive:
    """One sport's odds-history, a day at a time, loaded only when asked for."""

    def __init__(self, root, sport):
        self.dir = os.path.join(root, SPORT_DIR.get(sport, sport), 'odds-history')
        self.have = {os.path.basename(p)[:10] for p in glob.glob(os.path.join(self.dir, '*.json.gz'))}
        self.cache = {}

    def day(self, d):
        if d not in self.have:
            return None
        if d not in self.cache:
            try:
                with gzip.open(os.path.join(self.dir, d + '.json.gz'), 'rt', encoding='utf-8') as fh:
                    doc = json.load(fh)
            except (OSError, ValueError):
                doc = {}
            rows = {}
            for r in doc.get('odds') or []:
                try:
                    rows[(r['player'], r['market'], float(r['line']))] = r
                except (KeyError, TypeError, ValueError):
                    pass
            self.cache[d] = (rows, doc.get('fixture') or [])
        return self.cache[d]


def game_start(leg, fixture):
    """When the leg's game started, from the fixture the archive saved with that day's prices."""
    game = str(leg.get('game') or '')
    away, _, home = game.partition(' @ ')
    if not (home and away):
        # older legs carry no matchup. An NFL game id spells it out: {season}_{week}_{away}_{home}
        bits = str(leg.get('matchId') or '').split('_')
        if len(bits) == 4 and bits[0].isdigit():
            away, home = bits[2], bits[3]
    games = [g for g in fixture if isinstance(g, dict)]
    for g in games:
        hs, as_ = {g.get('home'), g.get('homeAbbr')}, {g.get('away'), g.get('awayAbbr')}
        if home and away and home in hs and away in as_:
            return parse_ts(g.get('utc'))
    # failing that, the opponent: a team plays once a day, so one game in the day's fixture with
    # that team in it is the game - and two (a double-header) is not an answer
    opp = leg.get('opp')
    if opp:
        hit = [g for g in games if opp in (g.get('home'), g.get('homeAbbr'), g.get('away'), g.get('awayAbbr'))]
        if len(hit) == 1:
            return parse_ts(hit[0].get('utc'))
    return None


def compare(bet, archive_for):
    """(status, row). status is 'close' when there is a closing price to compare with, else why not."""
    legs = bet.get('legs') or []
    odds = bet.get('odds')
    if not legs:
        return 'nolegs', None
    if len(legs) != 1:
        return 'multi', None
    leg = legs[0]
    if leg.get('kind') == 'team':
        return 'gameleg', None
    try:
        tip = float(odds)
        line = float(leg.get('line'))
    except (TypeError, ValueError):
        return 'noprice', None
    if tip <= 1:
        return 'noprice', None
    sport = str(leg.get('sport') or '').lower()
    if sport not in SPORT_DIR:
        return 'nosport', None
    arch = archive_for(sport)
    d0 = str(leg.get('date') or bet.get('date') or '')[:10]
    try:
        base = datetime.date.fromisoformat(d0)
    except ValueError:
        return 'nodate', None
    side = 'under' if str(leg.get('side') or 'over') == 'under' else 'over'
    # The archive files are UTC days and a game's date is local, so look either side. The start
    # comes from whichever day's saved fixture has the game; a sighting AFTER it is not a pre-game
    # price (the same player and line can be listed again for his next game) and is never used.
    days = [arch.day((base + datetime.timedelta(days=off)).isoformat()) for off in (-1, 0, 1)]
    days = [d for d in days if d is not None]
    any_day = bool(days)
    start = None
    for rows, fixture in days:
        start = start or game_start(leg, fixture)
    best = None
    for rows, fixture in days:
        r = rows.get((leg.get('player'), leg.get('market'), line))
        if not r:
            continue
        seen = parse_ts(r.get('seen'))
        if start is not None and seen is not None and seen > start:
            continue
        if best is None or (seen is not None and best[1] is not None and seen > best[1]):
            best = (r, seen, start)
    if not any_day:
        return 'noarchive', None
    if best is None:
        return 'noline', None
    r, seen, start = best
    price = r.get(side)
    if not price:
        return 'noside', None
    price = float(price)
    hours = None if (seen is None or start is None) else round((start - seen).total_seconds() / 3600.0, 2)
    row = {'id': bet.get('id'), 'date': bet.get('date'), 'sport': sport, 'bet': str(bet.get('bet') or '')[:90],
           'tip': round(tip, 3), 'close': round(price, 3), 'book': r.get(side + 'Book'), 'seen': r.get('seen'),
           'hoursBefore': hours, 'beat': round(tip / price - 1, 4), 'result': bet.get('result')}
    if hours is None:
        return 'nostart', row
    if hours > WINDOW_HOURS:
        return 'gonebyclose', row
    return 'close', row


def build(root, bets):
    cache = {}

    def archive_for(sport):
        if sport not in cache:
            cache[sport] = Archive(root, sport)
        return cache[sport]

    counts, rows = {}, []
    for b in bets:
        if not isinstance(b, dict):
            continue
        st, row = compare(b, archive_for)
        counts[st] = counts.get(st, 0) + 1
        if st == 'close':
            rows.append(row)
    return summarise(rows, counts)


def summarise(rows, counts):
    gaps = [r['beat'] for r in rows]
    by = {}
    for r in rows:
        s = by.setdefault(r['sport'], {'n': 0, 'beat': 0, 'level': 0, 'worse': 0, 'sum': 0.0})
        s['n'] += 1
        s['sum'] += r['beat']
        s['beat' if r['beat'] > LEVEL else 'worse' if r['beat'] < -LEVEL else 'level'] += 1
    for s in by.values():
        s['avg'] = round(s.pop('sum') / s['n'], 4) if s['n'] else None
    return {
        'updated': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%MZ'),
        'windowHours': WINDOW_HOURS,
        'n': len(rows),
        'beat': sum(1 for g in gaps if g > LEVEL),
        'level': sum(1 for g in gaps if abs(g) <= LEVEL),
        'worse': sum(1 for g in gaps if g < -LEVEL),
        'avg': round(statistics.mean(gaps), 4) if gaps else None,
        'median': round(statistics.median(gaps), 4) if gaps else None,
        'bySport': by,
        # everything that is NOT in the figure, by reason
        'left': {k: v for k, v in sorted(counts.items()) if k != 'close'},
        'rows': sorted(rows, key=lambda r: (str(r['date']), str(r['id']))),
    }


def selftest():
    import tempfile
    fails = []

    def chk(name, cond, detail=''):
        print(('  ok   ' if cond else '  FAIL ') + name + ('  ' + str(detail) if detail and not cond else ''))
        if not cond:
            fails.append(name)

    root = tempfile.mkdtemp()
    os.makedirs(os.path.join(root, 'nfl', 'odds-history'))

    def day(d, odds, fixture):
        with gzip.open(os.path.join(root, 'nfl', 'odds-history', d + '.json.gz'), 'wt', encoding='utf-8') as fh:
            json.dump({'odds': odds, 'fixture': fixture}, fh)

    fx = [{'home': 'ATL', 'away': 'DET', 'utc': '2026-12-06T18:00:00Z'}]
    row = lambda player, line, over, under, seen: {'player': player, 'market': 'recYds', 'line': line, 'over': over,
                                                   'overBook': 'TAB', 'under': under, 'underBook': 'Bet365', 'seen': seen}
    day('2026-12-06', [row('A Man', 59.5, 1.80, 2.00, '2026-12-06T16:30Z'),      # 1.5h before: a close
                       row('B Man', 39.5, 1.95, 1.85, '2026-12-06T09:00Z'),      # 9h before: gone by the close
                       row('C Man', 19.5, 1.90, None, '2026-12-06T17:00Z'),      # no under on file
                       row('D Man', 29.5, 1.70, 2.10, '2026-12-06T19:30Z')], fx) # seen after the start
    day('2026-12-05', [row('D Man', 29.5, 1.75, 2.05, '2026-12-05T23:00Z')], fx)
    leg = lambda player, line, side='over', **kw: dict({'sport': 'nfl', 'player': player, 'market': 'recYds', 'line': line,
                                                         'side': side, 'date': '2026-12-06', 'game': 'DET @ ATL'}, **kw)
    bet = lambda i, odds, legs, **kw: dict({'id': i, 'date': '2026-12-06', 'bet': i, 'odds': odds, 'result': 'win', 'legs': legs}, **kw)
    arch = {}
    af = lambda s: arch.setdefault(s, Archive(root, s))
    st, r = compare(bet('a', 1.90, [leg('A Man', 59.5)]), af)
    chk('a tip at $1.90 against a $1.80 close beat it by 5.6%', st == 'close' and r['close'] == 1.80 and abs(r['beat'] - 0.0556) < 1e-4 and r['hoursBefore'] == 1.5, (st, r))
    st, r = compare(bet('a2', 1.90, [leg('A Man', 59.5, 'under')]), af)
    chk('the under is compared with the under', st == 'close' and r['close'] == 2.00 and r['beat'] < 0 and r['book'] == 'Bet365', (st, r))
    chk('a line last seen nine hours out is not a closing price', compare(bet('b', 2.0, [leg('B Man', 39.5)]), af)[0] == 'gonebyclose')
    chk('no price on that side is left out', compare(bet('c', 1.9, [leg('C Man', 19.5, 'under')]), af)[0] == 'noside')
    st, r = compare(bet('d', 1.80, [leg('D Man', 29.5)]), af)
    chk('a price seen after the game began is never used; the earlier sighting is, and it is too old to be a close',
        st == 'gonebyclose' and r['close'] == 1.75, (st, r))
    chk('a line the archive never held is left out', compare(bet('e', 1.9, [leg('A Man', 99.5)]), af)[0] == 'noline')
    chk('a multi is left out', compare(bet('f', 3.5, [leg('A Man', 59.5), leg('B Man', 39.5)]), af)[0] == 'multi')
    chk('a game leg is left out', compare(bet('g', 1.9, [{'kind': 'team', 'sport': 'nfl', 'market': 'h2h'}]), af)[0] == 'gameleg')
    chk('a bet with no legs is left out', compare(bet('h', 1.9, []), af)[0] == 'nolegs')
    chk('a day with no archive is left out', compare(bet('i', 1.9, [leg('A Man', 59.5, date='2026-01-01')], date='2026-01-01'), af)[0] == 'noarchive')
    out = build(root, [bet('a', 1.90, [leg('A Man', 59.5)]), bet('a2', 1.90, [leg('A Man', 59.5, 'under')]),
                       bet('a3', 1.80, [leg('A Man', 59.5)]), bet('b', 2.0, [leg('B Man', 39.5)]), bet('f', 3.5, [leg('A Man', 59.5), leg('B Man', 39.5)])])
    st, r = compare(bet('k', 1.90, [leg('A Man', 59.5, game=None, matchId='2026_13_DET_ATL')]), af)
    chk('an older leg with no matchup finds its game from an NFL game id', st == 'close' and r['hoursBefore'] == 1.5, (st, r))
    st, r = compare(bet('m', 1.90, [leg('A Man', 59.5, game=None, opp='DET')]), af)
    chk('or from its opponent, when one game that day has that team in it', st == 'close', (st, r))
    chk('the summary counts beat, level and worse', (out['n'], out['beat'], out['level'], out['worse']) == (3, 1, 1, 1), out)
    chk('and everything left out, by reason', out['left'] == {'gonebyclose': 1, 'multi': 1}, out['left'])
    chk('the average is of the counted tips only', abs(out['avg'] - (0.0556 + 0 - 0.05) / 3) < 1e-3, out['avg'])
    print('\nselftest: ' + ('FAILED - ' + ', '.join(fails) if fails else 'ALL PASS ok'))
    return 1 if fails else 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--root', default='.')
    ap.add_argument('--selftest', action='store_true')
    a = ap.parse_args()
    if a.selftest:
        return selftest()
    path = os.path.join(a.root, 'data', 'results.json')
    try:
        with open(path, encoding='utf-8') as fh:
            doc = json.load(fh)
    except (OSError, ValueError):
        print('no ledger at %s - nothing to compare' % path)
        return 0
    bets = doc if isinstance(doc, list) else (doc.get('bets') or [])
    out = build(a.root, bets)
    with open(os.path.join(a.root, 'data', 'clv.json'), 'w', encoding='utf-8') as fh:
        json.dump(out, fh, separators=(',', ':'))
    print('closing prices: %d tips compared - %d beat it, %d level, %d worse, average %s; left out %s' % (
        out['n'], out['beat'], out['level'], out['worse'],
        'n/a' if out['avg'] is None else '%+.1f%%' % (out['avg'] * 100), out['left']))
    return 0


if __name__ == '__main__':
    sys.exit(main())
