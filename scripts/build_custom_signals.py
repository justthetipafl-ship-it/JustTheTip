#!/usr/bin/env python3
"""The files behind My signals: every settled main line this season (NBA, NFL, NHL, NBL), with what
was known before the start, so a reader's own rule can be tested on real prices in the browser.

  python3 scripts/build_custom_signals.py              # writes data/custom_<sport>.json for each
  python3 scripts/build_custom_signals.py --sport nfl  # just one
  python3 scripts/build_custom_signals.py --print      # what the written file holds
  python3 scripts/build_custom_signals.py --selftest

ONE ROW is one player, one market, one game: the main line as last seen before the game started,
the best over and the best under any bookmaker had on it, and whether it went over. The main line
is the two-sided line whose two prices are closest together in the last pull before tip-off.

NOTHING FROM THE FUTURE. Every other number on a row is worked out from games played on an earlier
date: how often he had cleared that line, his average, his minutes, and where the opponent ranked
for what it had given up to his position SO FAR. Only this season is used, on both sides.

A player who did not play is left out, as the bet would be void. Whole-number lines are left out:
they can tie, and there are next to none of them. An anytime touchdown or goal has no under at most
bookmakers, so for those the line is always 0.5 and a missing under price is a 0.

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
import math
import os
import re
import sys
import tempfile
import unicodedata

MAX_AHEAD_H = 36         # a price further from the next game than this is not matched to it
IN_PLAY_H = 4            # a price seen this soon after his team started is an in-play one

HOOPS = ['points', 'rebounds', 'assists', 'threes', 'steals', 'blocks', 'pra', 'pr', 'pa', 'ra']
NFL = ['recYds', 'receptions', 'longRec', 'rushYds', 'rushAtt', 'longRush', 'rushRecYds', 'passYds', 'passAtt', 'passComp',
       'passTds', 'passInt', 'longComp', 'anytimeTd', 'tackles', 'kickingPts', 'fgMade']
"""Per sport. tz: hours from UTC to the date its logs file a game under. wins: hit-rate windows.
lv: games in "a game" figures. rec/prev/least: a trend is the last `rec` against up to `prev` before
them, from `least` of those. minGames: before an average or a team's record is used. rank: teams
needed before teams are ranked. role: how much he plays. vol: what he gets to do; order matters, the
page reads a0, a1... and t0, t1... by place. one: markets priced as a yes, at 0.5 only."""
SPORTS = {
    'nba': {'markets': HOOPS, 'base': HOOPS[:6], 'tz': -5, 'wins': (5, 10, 20), 'lv': 10, 'rec': 3, 'prev': 10, 'least': 5, 'minGames': 5, 'rank': 25,
            'role': 'minutes', 'vol': ['fga', 'threesAtt', 'fta'], 'one': (), 'restCap': 3},
    'nbl': {'markets': HOOPS[:4] + HOOPS[6:], 'base': HOOPS[:4], 'tz': 10, 'wins': (3, 5, 10), 'lv': 10, 'rec': 3, 'prev': 10, 'least': 4, 'minGames': 4, 'rank': 8,
            'role': 'minutes', 'vol': ['fga', 'threesAtt', 'fta'], 'one': (), 'restCap': 14},
    'nhl': {'markets': ['shots', 'points', 'assists', 'goals'], 'base': ['shots', 'points', 'assists', 'goals'], 'tz': -5, 'wins': (5, 10, 20), 'lv': 10, 'rec': 3, 'prev': 10,
            'least': 5, 'minGames': 5, 'rank': 25, 'role': 'toiMin', 'vol': ['attempts', 'shots', 'ppPoints'], 'one': ('goals',), 'restCap': 3},
    'nfl': {'markets': NFL, 'base': NFL, 'tz': -5, 'wins': (3, 5, 10), 'lv': 5, 'rec': 2, 'prev': 6, 'least': 3, 'minGames': 4, 'rank': 26,
            'role': 'snapPct', 'vol': ['targets', 'tgtShare', 'adot', 'airYds', 'rushAtt', 'passAtt', 'rz'], 'one': ('anytimeTd',), 'restCap': 20},
}
# what an opponent has given up in a "longest" market is read off the yards behind it
ALLOWED_AS = {'longRec': 'recYds', 'longRush': 'rushYds', 'longComp': 'passYds'}
# Alt overs, one per player, market and price range: (from, up to, the price it is chosen nearest to).
# A ladder of a dozen rungs mostly wins and loses together, so counting them all would make a rule
# look far better tested than it is. The page's CS_BANDS must match.
BANDS = [(1.0, 1.5, 1.3), (1.5, 2.0, 1.75), (2.0, 3.0, 2.5), (3.0, 5.0001, 3.9)]
ADOT_MIN = 4             # targets needed before a depth of target means anything


def cols_of(cfg):
    n = range(len(cfg['vol']))
    return (['d', 'p', 'm', 'ln', 'o', 'u', 'w'] + ['h%d' % k for k in cfg['wins']] + ['av', 'op', 'mn', 'mt', 'hm', 'rs']
            + ['a%d' % i for i in n] + ['t%d' % i for i in n] + ['ls', 'pc', 'px', 'tt', 'sp', 'ml'])


def when(s):
    return datetime.datetime.fromisoformat(str(s).replace('Z', '')[:16])


def local_date(utc, tz=-5):
    """The date the game logs file a game under."""
    return (when(utc) + datetime.timedelta(hours=tz)).date().isoformat()


def num(v):
    v = v or 0
    return int(v) if v == int(v) else v


def days(a, b):
    return (datetime.date.fromisoformat(b) - datetime.date.fromisoformat(a)).days


def fold(n):
    n = unicodedata.normalize('NFD', re.sub(r'\(.*?\)', '', str(n or '')))
    return re.sub(r'[^a-z0-9]', '', ''.join(c for c in n if not unicodedata.combining(c)).lower())


def bare(n):
    return re.sub(r'[\s,]+(jr|sr|ii|iii|iv)\.?$', '', str(n or '').strip(), flags=re.I)


def name_matcher(names):
    """The bookmaker's spelling -> the log's, by the rules canonOddsNames uses on the page: accents
    and punctuation, a missing Jr, then first initial and surname where that is one player and the
    first names agree (Cameron and Cam, never Drew and Darryn). None when it is not sure."""
    full, short, ini = {}, collections.defaultdict(set), collections.defaultdict(set)

    def key(n):
        w = re.sub(r"[^A-Za-z' -]", ' ', ''.join(c for c in unicodedata.normalize('NFD', bare(re.sub(r'\(.*?\)', '', n))) if not unicodedata.combining(c))).split()
        return (re.sub('[^a-z]', '', w[0].lower()), re.sub('[^a-z]', '', w[-1].lower())) if len(w) > 1 else None
    for n in names:
        full[fold(n)] = n
        short[fold(bare(n))].add(n)
        if key(n) and key(n)[0]:
            ini[(key(n)[0][0], key(n)[1])].add(n)
    memo = {}

    def match(n):
        if n not in memo:
            hit = n if n in names else full.get(fold(n))
            if not hit and len(short.get(fold(bare(n)), ())) == 1:
                hit = next(iter(short[fold(bare(n))]))
            k = key(n)
            if not hit and k and k[0] and len(ini.get((k[0][0], k[1]), ())) == 1:
                c = next(iter(ini[(k[0][0], k[1])]))
                a, b = k[0], key(c)[0]
                hit = c if a.startswith(b) or b.startswith(a) else None
            memo[n] = hit
        return memo[n]
    return match


def played(logs):
    """Hoops: regular-season games he got on the floor in."""
    return [r for r in logs if r.get('st', 2) == 2 and (r.get('minutes') or 0) > 0]


def prep(sport, logs, root='.'):
    """The season's logs as build() wants them: only games he played, dated, with a position."""
    def load(f):
        path = os.path.join(root, sport, 'data', f)
        return json.load(open(path, encoding='utf-8')) if os.path.exists(path) else None
    if sport in ('nba', 'nbl'):
        return played(logs)
    out = []
    if sport == 'nhl':
        att = load('attempts.json') or {}
        shot = {(r[0], r[1]): r[2] for r in att.get('rows') or []}
        have = {int(g) for g in att.get('games') or []}
        for r in logs:
            if r.get('pos') == 'G' or not (r.get('toiMin') or 0) > 0 or str(r['MatchId'])[4:6] != '02':
                continue
            out.append(dict(r, attempts=shot.get((r['MatchId'], r['PlayerId']), 0) if r['MatchId'] in have else None))
    else:
        date = {(g['season'], g['week'], g['home'], g['away']): g['date'] for g in load('results.json') or []}
        pos = {p['name']: 'RB' if p.get('position') == 'FB' else p.get('position') for p in load('players.json') or []}
        air = collections.defaultdict(lambda: [0, 0])
        for r in logs:
            a = air[(r['MatchId'], r['Team'])]
            a[0] += r.get('airYds') or 0
            a[1] += r.get('targets') or 0
        for r in logs:
            if not (r.get('snapPct') or 0) > 0 and not any(r.get(k) for k in ('targets', 'rushAtt', 'passAtt', 'tackles', 'fgAtt', 'patAtt')):
                continue
            y, w, away, home = r['MatchId'].split('_')
            d = date.get((int(y), int(w), home, away))
            if not d:
                continue
            passer = (r.get('passAtt') or 0) >= 10             # a passer's depth is where his throws went
            a = air[(r['MatchId'], r['Team'])] if passer else (r.get('airYds') or 0, r.get('targets') or 0)
            out.append(dict(r, Date=d, pos=pos.get(r['Player']), adot=tuple(a), rz=(r.get('rzTgt_g') or 0) + (r.get('rzAtt_g') or 0),
                            snapPct=r.get('snapPct') or None))
    # two men of one name in one game (Vancouver has two Elias Petterssons): nobody can say whose price it is
    n = collections.Counter((r['Player'], r['MatchId']) for r in out)
    twice = {k[0] for k, v in n.items() if v > 1}
    return [r for r in out if r['Player'] not in twice]


def mean(vals):
    """The average of what was recorded. A depth of target is (air yards, targets): total over total."""
    vals = [v for v in vals if v is not None]
    if vals and isinstance(vals[0], tuple):
        n = sum(v[1] for v in vals)
        return sum(v[0] for v in vals) / float(n) if n >= ADOT_MIN else None
    return sum(vals) / float(len(vals)) if vals else None


def level(vals, cfg=SPORTS['nba']):
    """(a game over the last `lv`, last `rec` against those before them), both x10; None until enough games."""
    rec, prev = cfg['rec'], cfg['prev']
    last, before, late = mean(vals[-cfg['lv']:]), vals[-(rec + prev):-rec], mean(vals[-rec:])
    was = mean(before) if len(before) >= cfg['least'] else None
    return (int(round(last * 10)) if len(vals) >= cfg['minGames'] and last is not None else None,
            int(round((late - was) * 10)) if was is not None and late is not None else None)


def player_facts(prev, cfg=SPORTS['nba']):
    """What is known about a player from the games in `prev` (oldest first), whatever the line: how
    much he plays, its trend, [volume a game], [volume trends], and whether he started his last game."""
    m10, mt = level([r.get(cfg['role']) for r in prev], cfg)
    att = [level([r.get(k) if k in ('adot', 'attempts') else r.get(k) or 0 for r in prev], cfg) for k in cfg['vol']]
    return m10, mt, [a[0] for a in att], [a[1] for a in att], (1 if prev[-1]['starter'] else 0) if prev and 'starter' in prev[-1] else None


def tempo(sport, r):
    """What one player's line adds to his team's pace: possessions, plays run, or shot attempts."""
    if sport == 'nfl':
        return (r.get('passAtt') or 0) + (r.get('sacks') or 0) + (r.get('rushAtt') or 0)
    if sport == 'nhl':
        return r.get('attempts') or 0
    return (r.get('fga') or 0) + 0.44 * (r.get('fta') or 0) - (r.get('oreb') or 0) + (r.get('turnovers') or 0)


class Pace:
    """How much happens in each team's games so far: possessions, plays or shot attempts, both teams
    averaged. `extra` is the sport's second reading of an opponent: passes thrown AGAINST an NFL
    defence, penalty minutes TAKEN by an NHL team."""

    def __init__(self, sport='nba'):
        self.sport, self.cfg = sport, SPORTS[sport]
        self.games, self.extra = collections.defaultdict(list), collections.defaultdict(list)

    def add_day(self, logs):
        by = collections.defaultdict(lambda: collections.defaultdict(float))
        ex = collections.defaultdict(float)
        for r in logs:
            by[r['MatchId']][r['Team']] += tempo(self.sport, r)
            if self.sport == 'nfl':
                ex[(r['MatchId'], r['Opp'])] += r.get('passAtt') or 0
            elif self.sport == 'nhl':
                ex[(r['MatchId'], r['Team'])] += r.get('pim') or 0
        for teams in by.values():
            for t in teams:
                self.games[t].append(sum(teams.values()) / len(teams))
        for (_, t), v in ex.items():
            self.extra[t].append(v)

    def rank(self, games):
        avg = {t: sum(v) / len(v) for t, v in games.items() if len(v) >= self.cfg['minGames']}
        return {t: 1 + sum(1 for x in avg.values() if x > avg[t]) for t in avg} if len(avg) >= self.cfg['rank'] else {}

    def ranks(self):
        """{team: rank}, 1 = the fastest games. {} until enough teams have enough games."""
        return self.rank(self.games)

    def extras(self):
        return self.rank(self.extra)


def game_lines(archive, tz=-5):
    """{(team, date): (game total x10, the team's own spread x10, its win price x100)} as last seen before the start.
    A negative spread is the favourite. The archive only holds these from 12 December 2026."""
    best = {}
    for d in archive:
        for m in d.get('matchOdds') or []:
            st, seen = m.get('start'), m.get('seen')
            if not st or not seen or when(seen) > when(st):
                continue
            k = (m['home'], m['away'], local_date(st, tz))
            if k not in best or best[k]['seen'] <= seen:
                best[k] = m
    out = {}
    for (h, a, dt), m in best.items():
        tot, ln, win = (m.get('total') or {}).get('points'), m.get('line') or {}, m.get('h2h') or {}
        for t, side in ((h, 'home'), (a, 'away')):
            out[(t, dt)] = (int(round(float(tot) * 10)) if tot else None, int(round(float(ln[side]) * 10)) if ln.get(side) is not None else None,
                            int(round(float(win[side]) * 100)) if win.get(side) else None)
    return out


def line_facts(vals, line, cfg=SPORTS['nba']):
    """How he had gone against this line: [overs in each window], and his average x10
    (halves up, as the page rounds; Python's round() goes to the even number)."""
    hit = [sum(1 for v in vals[-k:] if v > line) if len(vals) >= k else None for k in cfg['wins']]
    return hit, int(sum(vals) / float(len(vals)) * 10 + 0.5) if len(vals) >= cfg['minGames'] else None


class Allowed:
    """What each team has given up to each position, added to a date at a time."""

    def __init__(self, cfg=SPORTS['nba']):
        self.cfg = cfg
        self.tot = collections.defaultdict(lambda: collections.defaultdict(float))
        self.games = collections.defaultdict(set)

    def add(self, r):
        opp = r['Opp']
        self.games[opp].add(r['MatchId'])
        if r.get('pos'):
            for m in self.cfg['markets']:
                self.tot[(opp, r['pos'])][m] += r.get(ALLOWED_AS.get(m, m)) or 0

    def ranks(self):
        """{(team, pos): [rank per market]}, 1 = has given up the most. {} until enough games."""
        teams = [t for t in self.games if len(self.games[t]) >= self.cfg['minGames']]
        if len(teams) < self.cfg['rank']:
            return {}
        out = {}
        marks = self.cfg['markets']
        for pos in sorted({k[1] for k in self.tot}):
            per = {t: [self.tot[(t, pos)][m] / len(self.games[t]) if (t, pos) in self.tot else 0 for m in marks] for t in teams}
            for t in teams:
                out[(t, pos)] = [1 + sum(1 for x in teams if per[x][i] > per[t][i]) for i in range(len(marks))]
        return out


def main_lines(rows, one=False):
    """rows: archive rows for one player, market and game -> the main line's row, or None."""
    if one:
        yes = [o for o in rows if o.get('over') and float(o['line']) == 0.5]
        return max(yes, key=lambda o: o['seen']) if yes else None
    two = [o for o in rows if o.get('over') and o.get('under') and float(o['line']) % 1 == 0.5]
    if not two:
        return None
    latest = max(o['seen'] for o in two)
    two = [o for o in two if o['seen'] == latest]
    return min(two, key=lambda o: (abs(o['over'] - o['under']), o['line']))


def merge(a, b):
    """One line under two spellings of a name in the same pull: the best of each price."""
    if not a or a['seen'] < b['seen']:
        return b
    if a['seen'] > b['seen']:
        return a
    return dict(a, over=max(a.get('over') or 0, b.get('over') or 0), under=max(a.get('under') or 0, b.get('under') or 0))


def alt_rungs(rungs, main_line):
    """rungs: [(line, over, seen)] for one player, market and game -> [(line, over) or None] per band."""
    rungs = [r for r in rungs if r[0] != main_line]
    if not rungs:
        return None
    latest = max(r[2] for r in rungs)
    out = []
    for lo, hi, mid in BANDS:
        fit = [r for r in rungs if r[2] == latest and lo <= r[1] < hi]
        best = min(fit, key=lambda r: (round(abs(math.log(r[1] / mid)), 9), r[0])) if fit else None
        out.append(best[:2] if best else None)
    return out if any(out) else None


def match_prices(archive, logs, cfg=SPORTS['nba']):
    """archive: iterable of daily archive files, oldest first.
    -> {(player, market, game utc): the main line's row}, and the same keys with their alt overs"""
    sched = collections.defaultdict(set)
    by = collections.defaultdict(list)
    for r in logs:
        by[r['Player']].append(r)
    for v in by.values():
        v.sort(key=lambda r: r['Date'])
    days_, who = list(archive), name_matcher(set(by))
    for d in days_:
        for g in d.get('fixture') or []:
            if g.get('utc'):
                sched[g['home']].add(g['utc'][:16])
                sched[g['away']].add(g['utc'][:16])
    sched = {k: sorted(v) for k, v in sched.items()}
    seen, ladder = {}, {}
    for d in days_:
        for o in d.get('odds') or []:
            one = o.get('market') in cfg['one']
            if o.get('market') not in cfg['markets'] or not o.get('seen') or not o.get('over'):
                continue
            name = who(o['player'])
            rs = by.get(name)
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
            k = (name, o['market'], games[i], float(o['line']))
            if not one and float(o['line']) % 1 == 0.5:
                ladder[k] = merge(ladder.get(k), o)
            if o.get('under') or one:
                seen[k] = merge(seen.get(k), o)
    grouped = collections.defaultdict(list)
    for (p, m, u, _), o in seen.items():
        grouped[(p, m, u)].append(o)
    out = {}
    for k, rows in grouped.items():
        best = main_lines(rows, k[1] in cfg['one'])
        if best:
            out[k] = best
    rungs = collections.defaultdict(list)
    for (p, m, u, line), o in ladder.items():
        if (p, m, u) in out:                                    # an alt borrows its facts from the main line's row
            rungs[(p, m, u)].append((line, o['over'], o['seen']))
    alts = {k: alt_rungs(v, float(out[k]['line'])) for k, v in rungs.items()}
    return out, {k: v for k, v in alts.items() if v}


def build(logs, archive, updated=None, sport='nba'):
    """logs: from prep(). -> (the main file, the alt lines file)"""
    cfg = SPORTS[sport]
    marks, cols = cfg['markets'], cols_of(cfg)
    logs = sorted(logs, key=lambda r: (r['Date'], str(r['MatchId'])))
    archive = list(archive)
    (prices, alts), lines, pace = match_prices(archive, logs, cfg), game_lines(archive, cfg['tz']), Pace(sport)
    want = collections.defaultdict(dict)                       # (player, date) -> {market: row}
    for (p, m, u), o in prices.items():
        want[(p, local_date(u, cfg['tz']))][m] = dict(o, alts=alts.get((p, m, u)))
    hist, team_last, allowed = collections.defaultdict(list), {}, Allowed(cfg)
    dates = sorted({r['Date'] for r in logs})
    by_date = collections.defaultdict(list)
    for r in logs:
        by_date[r['Date']].append(r)
    players, pidx, rows = [], {}, []
    used_dates, didx = [], {}
    ranks = {}
    hk = ['h%d' % k for k in cfg['wins']]
    bands = [{k: [] for k in ['i', 'ln', 'o', 'w'] + hk} for _ in BANDS]      # i: which main row it borrows its facts from
    for d in dates:
        ranks, fast, extra = allowed.ranks(), pace.ranks(), pace.extras()
        for r in by_date[d]:
            got = want.get((r['Player'], d))
            if not got:
                continue
            prev = hist[r['Player']]
            m10, mt, att, trend, started = player_facts(prev, cfg)
            game = lines.get((r['Team'], d), (None, None, None))
            rest = min(cfg['restCap'], days(team_last[r['Team']], d) - 1) if r['Team'] in team_last else None
            rk = ranks.get((r['Opp'], r.get('pos')))
            for m in marks:
                o = got.get(m)
                if not o:
                    continue
                if r['Player'] not in pidx:
                    pidx[r['Player']] = len(players)
                    players.append(r['Player'])
                if d not in didx:
                    didx[d] = len(used_dates)
                    used_dates.append(d)
                hit, av = line_facts([x.get(m) or 0 for x in prev], float(o['line']), cfg)
                mi = marks.index(m)
                rows.append([didx[d], pidx[r['Player']], mi, int(round(float(o['line']) * 10)),
                             int(round(o['over'] * 100)), int(round((o.get('under') or 0) * 100)),
                             1 if (r.get(m) or 0) > float(o['line']) else 0] + hit + [av,
                             rk[mi] if rk else None, m10, mt, 1 if r.get('home') else 0, rest]
                            + att + trend + [started, fast.get(r['Opp']), extra.get(r['Opp'])] + list(game))
                for band, a in zip(bands, o['alts'] or ()):
                    if not a:
                        continue
                    hit, _ = line_facts([x.get(m) or 0 for x in prev], a[0], cfg)
                    for k, v in zip(['i', 'ln', 'o', 'w'] + hk, [len(rows) - 1, int(round(a[0] * 10)), int(round(a[1] * 100)), 1 if (r.get(m) or 0) > a[0] else 0] + hit):
                        band[k].append(v)
        for r in by_date[d]:                                    # only now does the day become history
            hist[r['Player']].append(r)
            allowed.add(r)
        for r in by_date[d]:
            team_last[r['Team']] = d
        pace.add_day(by_date[d])
    ranks = allowed.ranks()
    now, who = {}, name_matcher(set(hist))
    priced = {who(o['player']) for d in archive for o in d.get('odds') or []}      # nobody else can turn up in a price list
    for p, prev in hist.items():
        if p not in priced:
            continue
        m10, mt, att, trend, started = player_facts(prev, cfg)
        last = prev[-1]
        now[p] = {'t': last['Team'], 'pos': last.get('pos'), 'n': len(prev), 'mn': m10, 'mt': mt, 'a': att, 'at': trend, 'ls': started,
                  's': [num(sum(x.get(b) or 0 for x in prev)) for b in cfg['base']],
                  'g': [[num(x.get(b)) for b in cfg['base']] for x in prev[-cfg['wins'][-1]:]]}
    for band in bands:                                         # steps, not row numbers: a third of the size
        band['i'] = [b - a for a, b in zip([0] + band['i'], band['i'])]
    return {'updated': updated, 'sport': sport, 'markets': marks, 'base': cfg['base'], 'vol': cfg['vol'], 'wins': cfg['wins'], 'tz': cfg['tz'], 'one': cfg['one'], 'dates': used_dates,
            'players': players, 'n': len(rows), 'minGames': cfg['minGames'], 'teams': len(allowed.games),
            'cols': {c: [r[i] for r in rows] for i, c in enumerate(cols)},
            'now': now, 'opp': {'%s|%s' % k: v for k, v in sorted(ranks.items())}, 'last': team_last, 'pace': pace.ranks(), 'extra': pace.extras()}, {'updated': updated, 'sport': sport, 'n': len(rows), 'bands': bands}


def load_archive(root, sport):
    for f in sorted(glob.glob(os.path.join(root, sport, 'odds-history', '*.json.gz'))):
        with gzip.open(f, 'rt', encoding='utf-8') as fh:
            yield json.load(fh)


def roi(rows, side):
    rows = [r for r in rows if r[4 if side == 'over' else 5]]           # an anytime scorer has no under
    n = len(rows)
    ret = sum((r[4] if side == 'over' else r[5]) / 100.0 for r in rows if r[6] == (1 if side == 'over' else 0))
    return (100.0 * (ret - n) / n) if n else None


def show(out):
    c = out['cols']
    rows = list(zip(*[c[k] for k in ('d', 'p', 'm', 'ln', 'o', 'u', 'w')]))
    print(out['sport'].upper())
    print('%d settled main lines, %s to %s (%d dates), %d players, %d players in now, %d opponent ranks' % (
        out['n'], out['dates'][0] if out['dates'] else '-', out['dates'][-1] if out['dates'] else '-', len(out['dates']), len(out['players']), len(out['now']), len(out['opp'])))
    if rows:
        print('every over %.1f%%, every under %.1f%%' % (roi(rows, 'over') or 0, roi(rows, 'under') or 0))
        by = collections.Counter(c['m'])
        print('by market: ' + ', '.join('%s %d' % (out['markets'][m], n) for m, n in by.most_common()))
        print('known before tip: ' + ', '.join('%s %d%%' % (k, 100 * sum(1 for x in c[k] if x is not None) / len(rows)) for k in c if k not in ('d', 'p', 'm', 'ln', 'o', 'u', 'w', 'hm')))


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
    out, _ = build(played(logs), arch)
    row = {k: v[0] for k, v in out['cols'].items()} if out['n'] else {}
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
    m = name_matcher({'Cam Ward', 'Juraj Slafkovsk\u00fd', 'Drew Peterson', 'Brian Thomas Jr.', 'Al Smith', 'Abe Smith'})
    ok('a bookmaker\'s spelling finds the player', [m(x) for x in ('Cameron Ward', 'Juraj Slafkovsky', 'Brian Thomas', 'Cam Ward (TEN)')] == ['Cam Ward', 'Juraj Slafkovsk\u00fd', 'Brian Thomas Jr.', 'Cam Ward'], [m(x) for x in ('Cameron Ward', 'Juraj Slafkovsky', 'Brian Thomas', 'Cam Ward (TEN)')])
    ok('and never somebody else', [m(x) for x in ('Darryn Peterson', 'A Smith', 'Nobody Here')] == [None] * 3)
    root = tempfile.mkdtemp()
    os.makedirs(os.path.join(root, 'nfl', 'data'))
    wk = ['2026-09-%02d' % d for d in (13, 20, 27)] + ['2026-10-%02d' % d for d in (4, 11, 18)]
    json.dump([{'season': 2026, 'week': i + 1, 'home': 'AA', 'away': 'BB', 'date': d} for i, d in enumerate(wk)], open(os.path.join(root, 'nfl', 'data', 'results.json'), 'w'))
    json.dump([{'name': 'Wideout', 'position': 'WR'}, {'name': 'Passer', 'position': 'QB'}], open(os.path.join(root, 'nfl', 'data', 'players.json'), 'w'))
    raw = []
    for i in range(6):
        b = {'MatchId': '2026_%02d_BB_AA' % (i + 1), 'Team': 'AA', 'Opp': 'BB', 'home': 1, 'snapPct': 80.0}
        raw += [dict(b, Player='Wideout', targets=5.0 + i, airYds=10.0 * (5 + i), recYds=60.0, anytimeTd=i % 2), dict(b, Player='Passer', passAtt=30.0, targets=0, airYds=0),
                dict(b, Player='Sat Out', snapPct=0.0)]
    pl = prep('nfl', raw, root)
    nfl, alt = build(pl, [{'fixture': [{'home': 'AA', 'away': 'BB', 'utc': '2026-10-18T17:00Z'}], 'odds': [
        o(55.5, 1.9, 1.9, '2026-10-18T15:00Z', p='Wideout', m='recYds'),
        o(44.5, 1.35, None, '2026-10-18T15:00Z', p='Wideout', m='recYds'), o(49.5, 1.48, None, '2026-10-18T15:00Z', p='Wideout', m='recYds'), o(74.5, 3.8, None, '2026-10-18T15:00Z', p='Wideout', m='recYds'), o(64.5, 2.6, None, '2026-10-18T11:00Z', p='Wideout', m='recYds'), o(99.5, 9.0, None, '2026-10-18T15:00Z', p='Wideout', m='recYds'), o(0.5, 2.5, None, '2026-10-18T15:00Z', p='Wideout', m='anytimeTd'), o(1.5, 9.0, None, '2026-10-18T16:00Z', p='Wideout', m='anytimeTd')]}], sport='nfl')
    c = nfl['cols']
    ok('football: targets, share of the field and depth, before the game', (nfl['n'], c['a0'][0], c['a2'][0], c['t0'][0]) == (2, 70, 100, 25), {k: v for k, v in c.items()})
    b = alt['bands']
    ok('one alt over per price range, the nearest to its middle', [x['ln'] for x in b] == [[445], [], [], [745]] and [x['o'] for x in b] == [[135], [], [], [380]], b)
    ok('settled and form-checked on its own line', (b[0]['w'], b[3]['w'], b[0]['h5'], b[3]['h5']) == ([1], [0], [5], [0]), b)
    ok('a rung gone from the last pull is not bet, and one over $5 is left out', not b[2]['ln'] and all(x < 995 for y in b for x in y['ln']))
    ok('a week off is days, not a cap of three', c['rs'][0] == 6, c['rs'])
    ok('an anytime touchdown is the yes at 0.5, with no under', (c['ln'][1], c['o'][1], c['u'][1], c['w'][1]) == (5, 250, 0, 1), c)
    ok('a passer\'s depth is where his team threw', nfl['now'] and [r['adot'] for r in pl if r['Player'] == 'Passer'][0] == (50.0, 5.0))
    ok('somebody who never got on the field is not a game', not any(r['Player'] == 'Sat Out' for r in pl))
    print(('\nFAILED: ' + ', '.join(fails)) if fails else '\nall good')
    return 1 if fails else 0


def season_logs(root, sport):
    """This season's logs, ready for build()."""
    files = sorted(glob.glob(os.path.join(root, sport, 'data', 'gamelogs*.json')))
    logs = json.load(open(files[-1], encoding='utf-8')) if files else []          # the newest season's file only
    if sport == 'nfl' and logs:                                                  # one file holds every season
        year = max(r['Year'] for r in logs)
        logs = [r for r in logs if r['Year'] == year]
    return prep(sport, logs, root)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--root', default='.')
    ap.add_argument('--sport', choices=sorted(SPORTS))
    ap.add_argument('--selftest', action='store_true')
    ap.add_argument('--print', dest='show', action='store_true')
    ap.add_argument('--before', help='ignore games on or after this date (for checking the page against the builder)')
    ap.add_argument('--out')
    a = ap.parse_args()
    if a.selftest:
        return selftest()
    for sport in [a.sport] if a.sport else list(SPORTS):
        path = a.out or os.path.join(a.root, 'data', 'custom_%s.json' % sport)
        if a.show:
            show(json.load(open(path, encoding='utf-8')))
            continue
        logs = season_logs(a.root, sport)
        if a.before:
            logs = [r for r in logs if r['Date'] < a.before]
        out, alt = build(logs, load_archive(a.root, sport), datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%MZ'), sport)
        if not out['n'] and os.path.exists(path):
            print('%s: nothing settled, keeping the file as it is' % sport)
            continue
        os.makedirs(os.path.dirname(path) or '.', exist_ok=True)
        json.dump(out, open(path, 'w', encoding='utf-8'), separators=(',', ':'))
        json.dump(alt, open(path.replace('.json', '_alt.json'), 'w', encoding='utf-8'), separators=(',', ':'))
        show(out)
        print('alt overs by price: ' + ', '.join('$%.2f-%.2f %d (%+.1f%%)' % (lo, hi, len(b['o']), 100 * (sum(o / 100. for o, w in zip(b['o'], b['w']) if w) / max(1, len(b['o'])) - 1)) for (lo, hi, _), b in zip(BANDS, alt['bands'])))
    return 0


if __name__ == '__main__':
    sys.exit(main())
