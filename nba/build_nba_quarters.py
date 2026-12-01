#!/usr/bin/env python3
"""Per-quarter NBA production, from ESPN play-by-play.

    python nba/build_nba_quarters.py --out nba/data [--seasons 2026,2027]

WHY
Books price first-quarter points, rebounds and assists, and a game total tells you nothing about
them: a starter who sits the first six minutes and a man who plays the whole quarter can finish
with the same line. This aggregates the play-by-play by period so a Q1 market can be read off a
Q1 record.

HOW EACH STAT IS FOUND
  points   scoring plays, score_value summed against athlete_id_1
  assists  athlete_id_2 on a scoring play - ESPN records the assister there
           ("Jalen Brunson makes 25-foot three pointer (Mikal Bridges assists)")
  rebounds Offensive/Defensive Rebound events against athlete_id_1
  threes   scoring plays worth 3

The file is ~22 MB a season, so this is a build job and never something the page does. Output is
nba/data/quarters.json: one row per player per period with per-game averages and a game count.

CHECKED AGAINST THE BOX SCORES
Q1-Q4 should sum to a little under the season average, and across 363 players the median gap is
5.2% low. That is expected: overtime is excluded on purpose, because a quarter market does not pay
on it. A sum ABOVE the season average would mean the denominator is wrong - that was the first
version, which counted only games where a player recorded something in a period and so threw away
every quiet quarter.

MINUTES BY PERIOD
A first-quarter average means little without knowing how much of the quarter he played. The floor
is rebuilt the same way stints.json and without.json do it - the ten starters from the box score,
then every substitution replayed in order - and each man's stints are cut at the period boundaries.
A game only counts when the box score names exactly ten starters. Each row then carries:

  min        minutes in this period per game he played, over the same seasons as the averages
  on         games in which he was on the floor at all in this period
  minGames   the games that figure is divided by (tracked games he played)
  minNow     the same, latest season only, regular season only   (gamesNow)
  minL5      his last five of those

The reconstruction is checked against a number it never saw: each player's total for the game
against the minutes in the box score. That gap is printed on every run and written to the file as
minutesCheck, so a feed change that breaks the floor shows up as a number rather than as nothing.
"""
import argparse
import datetime
import io
import json
import os
import sys
import urllib.request

REL = 'https://github.com/sportsdataverse/sportsdataverse-data/releases/download'
PBP = REL + '/espn_nba_pbp/play_by_play_%s.parquet'
BOX = REL + '/espn_nba_player_boxscores/player_box_%s.parquet'
PERIODS = (1, 2, 3, 4)          # overtime is folded into 'OT' rather than given its own row


def grab(url):
    # RETRIED. These are GitHub release assets served through a short-lived signed redirect, and a
    # slow hop returns "HTTP Error 618: jwt:expired". One failure used to read as "season not
    # published", which on 2026-12-01 rebuilt the tool on last season. A 404 is a real absence
    # and is raised at once; anything else gets four more goes.
    import time
    last = None
    for go in range(5):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (JTT build)'})
            with urllib.request.urlopen(req, timeout=300) as r:
                return io.BytesIO(r.read())
        except Exception as e:
            if getattr(e, 'code', None) == 404:
                raise
            last = e
            time.sleep(3 * (go + 1))
    raise last


ALONE_GAMES = 150         # ~10 a team: the newest season is used alone from here


def cut_periods(spans, periods=(1, 2, 3, 4)):
    """{player: [[on, off], ...]} in game seconds -> {player: {period: seconds on the floor}}.

    Regulation periods are twelve minutes each, so period p runs from 720(p-1) to 720p. A man with
    no time in a period still gets a 0 for it - "sat the whole first quarter" is a fact about him,
    and leaving it out is what made the old presence figure a guess.
    """
    out = {}
    for who, ss in spans.items():
        d = {}
        for p in periods:
            lo, hi = 720 * (p - 1), 720 * p
            d[p] = sum(max(0, min(b, hi) - max(a, lo)) for a, b in ss)
        out[who] = d
    return out


def floor_minutes(pbp, box, ST):
    """Every tracked game's per-period seconds. -> ([(date, gid, season_type, {pid: {p: secs}})], check)

    check = [player-games compared, summed |reconstructed - box| seconds, games skipped].
    """
    games, check = [], [0, 0.0, 0]
    box = box[(box.did_not_play != True) & (box.minutes.fillna(0) > 0)]     # noqa: E712
    by_game = {gid: bx for gid, bx in box.groupby('game_id')}
    for gid, g in pbp.groupby('game_id'):
        bx = by_game.get(gid)
        if bx is None or int(g.period_number.max()) < 4:
            check[2] += 1
            continue
        starters = [ST._pid(a) for a in bx[bx.starter == True].athlete_id]   # noqa: E712
        if len(starters) != 10:
            check[2] += 1
            continue
        g = g.sort_values(['period_number', 'game_play_number'])
        subs = g[g.type_text == 'Substitution']
        plays = [{'type': 'sub', 'period': int(r.period_number),
                  't': ST.elapsed(r.period_number, r.clock_minutes, r.clock_seconds),
                  'in_': ST._pid(r.athlete_id_1), 'out': ST._pid(r.athlete_id_2)}
                 for r in subs.itertuples()]
        # build_game sizes the game from the plays it is handed; give it the real last period
        plays.append({'type': 'end', 'period': int(g.period_number.max()), 't': 0})
        rec, _bad = ST.build_game(plays, starters, {})
        secs = cut_periods(rec['pl'])
        played = {}
        for r in bx.itertuples():
            who = ST._pid(r.athlete_id)
            if not who:
                continue
            played[who] = secs.get(who) or {1: 0, 2: 0, 3: 0, 4: 0}
            total = sum(b - a for a, b in rec['pl'].get(who, []))
            check[0] += 1
            check[1] += abs(total - float(r.minutes) * 60.0)
        st = int(g.season_type.iloc[0]) if 'season_type' in g.columns else 2
        games.append((str(g.game_date.iloc[0])[:10], gid, st, played))
    return games, check


def selftest():
    spans = {'a': [[0, 400], [700, 1500]], 'b': [[720, 1440]], 'c': [[2880, 3180]]}
    got = cut_periods(spans)
    assert got['a'] == {1: 420, 2: 720, 3: 60, 4: 0}, got['a']
    assert got['b'] == {1: 0, 2: 720, 3: 0, 4: 0}, got['b']
    assert got['c'] == {1: 0, 2: 0, 3: 0, 4: 0}, got['c']          # overtime only: nothing in regulation
    assert sum(got['a'].values()) == 400 + 800
    print('selftest ok')


def pid(v):
    """ESPN ids arrive as floats through pandas; the rest of the build keys on the integer."""
    t = str(v).strip()
    if t.endswith('.0'):
        t = t[:-2]
    return t if t.isdigit() else ''


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default='nba/data')
    ap.add_argument('--seasons', default=None)
    ap.add_argument('--selftest', action='store_true')
    ap.add_argument('--min-games', type=int, default=3)
    a = ap.parse_args()
    if a.selftest:
        selftest(); return
    try:
        import pandas as pd
    except ImportError:
        print('pandas and pyarrow are required'); sys.exit(1)

    today = datetime.date.today()
    nxt = today.year + 1 if today.month >= 9 else today.year
    seasons = [s.strip() for s in (a.seasons or '%d,%d' % (nxt - 1, nxt)).split(',') if s.strip()]
    print('quarters: seasons %s' % ', '.join(seasons))

    names = {}
    acc = {}          # (pid, period) -> totals
    games = {}        # (pid, period) -> games where he recorded something in that period
    appear = {}       # pid -> games he actually played, the honest denominator
    done = []
    missed = []       # seasons where a download failed
    mins = {}         # pid -> [(season, date, season_type, {period: secs})]
    mcheck = [0, 0.0, 0]

    # THIS SEASON ALONE, ONCE THERE IS ENOUGH OF IT. Pooling last season in is right in October,
    # when a dozen games is all anyone has, and wrong by December: roles, teams and minutes have
    # moved and a first-quarter average over 83 games is mostly about a year ago. The newest
    # season is read first, and if it holds ALONE_GAMES games (about ten a team) the older one is
    # not read at all. An explicit --seasons list is taken as given.
    auto = not a.seasons
    dropped = []
    order = list(reversed(seasons)) if auto else list(seasons)
    for season in order:
        try:
            pbp = pd.read_parquet(grab(PBP % season), columns=[
                'game_id', 'period_number', 'type_text', 'athlete_id_1', 'athlete_id_2',
                'scoring_play', 'score_value', 'clock_minutes', 'clock_seconds',
                'game_play_number', 'season_type', 'game_date'])
        except Exception as e:
            print('  %s: play-by-play not available (%s)' % (season, str(e)[:60]))
            missed.append(season)
            continue
        try:
            box = pd.read_parquet(grab(BOX % season),
                                  columns=['athlete_id', 'athlete_display_name', 'team_abbreviation',
                                           'game_id', 'minutes', 'did_not_play', 'starter'])
            for _, r in box.drop_duplicates(subset=['athlete_id']).iterrows():
                k = pid(r['athlete_id'])
                if k:
                    names[k] = {'name': str(r['athlete_display_name']),
                                'team': str(r.get('team_abbreviation') or '')}
            # GAMES PLAYED, which is the denominator these averages need. Counting only the games
            # where a player recorded something in a period silently drops his quiet quarters - a
            # scoreless Q1 leaves no event at all - and every average came out 4% high.
            played = box[(box.did_not_play != True) & (box.minutes.fillna(0) > 0)]
            for _, r in played.iterrows():
                k = pid(r['athlete_id'])
                if k:
                    appear.setdefault(k, set()).add(r['game_id'])
        except Exception as e:
            print('  %s: box scores unavailable (%s) - averages will use event games'
                  % (season, str(e)[:50]))
            missed.append(season)
            box = None

        if box is not None:
            try:
                import build_nba_stints as ST
                gm, ck = floor_minutes(pbp, box, ST)
                for date, _gid, st, played in gm:
                    for who, d in played.items():
                        mins.setdefault(who, []).append((season, date, st, d))
                for i in range(3):
                    mcheck[i] += ck[i]
                print('  %s: floor rebuilt for %d games (%d skipped)' % (season, len(gm), ck[2]))
            except Exception as e:
                print('  %s: minutes by period not built (%s)' % (season, str(e)[:80]))

        pbp = pbp[pbp.period_number.isin(PERIODS)]
        scoring = pbp.scoring_play.fillna(False).astype(bool)
        print('  %s: %d plays across %d games' % (season, len(pbp), pbp.game_id.nunique()))

        def bump(key, field, n, gid):
            d = acc.setdefault(key, {})
            d[field] = d.get(field, 0) + n
            games.setdefault(key, set()).add(gid)

        for _, r in pbp[scoring].iterrows():
            per, gid = int(r.period_number), r.game_id
            scorer = pid(r.athlete_id_1)
            val = int(r.score_value or 0)
            if scorer and val:
                bump((scorer, per), 'points', val, gid)
                if val == 3:
                    bump((scorer, per), 'threes', 1, gid)
            assister = pid(r.athlete_id_2)
            if assister:
                bump((assister, per), 'assists', 1, gid)

        reb = pbp[pbp.type_text.isin(['Offensive Rebound', 'Defensive Rebound'])]
        for _, r in reb.iterrows():
            who = pid(r.athlete_id_1)
            if who:
                bump((who, int(r.period_number)), 'rebounds', 1, r.game_id)
        done.append(season)
        if auto and season == order[0] and pbp.game_id.nunique() >= ALONE_GAMES:
            dropped = order[1:]
            print('  %s stands alone (%d games) - not pooling %s'
                  % (season, pbp.game_id.nunique(), ', '.join(dropped)))
            break
    done.sort()

    if not acc:
        print('nothing aggregated - no file written'); sys.exit(1)

    rows = []
    for (who, per), tot in acc.items():
        # games PLAYED, not games with an event in this period
        n = len(appear.get(who) or games.get((who, per), ()))
        if n < a.min_games:
            continue
        who_name = names.get(who, {})
        row = {'playerId': who, 'name': who_name.get('name', ''), 'team': who_name.get('team', ''),
               'period': per, 'games': n,
               'activeIn': len(games.get((who, per), ()))}
        for k in ('points', 'rebounds', 'assists', 'threes'):
            row[k] = round(tot.get(k, 0) / n, 2)
            row[k + 'Tot'] = tot.get(k, 0)
        mg = mins.get(who)
        if mg:
            row['min'] = round(sum(d[per] for _s, _d, _t, d in mg) / 60.0 / len(mg), 1)
            row['on'] = sum(1 for _s, _d, _t, d in mg if d[per] > 0)
            row['minGames'] = len(mg)
            now = sorted([(dt_, d[per]) for s_, dt_, t_, d in mg
                          if s_ == done[-1] and t_ == 2])
            if now:
                row['minNow'] = round(sum(v for _d, v in now) / 60.0 / len(now), 1)
                row['gamesNow'] = len(now)
                last = now[-5:]
                row['minL5'] = round(sum(v for _d, v in last) / 60.0 / len(last), 1)
        rows.append(row)
    rows.sort(key=lambda r: (r['period'], -r['points']))

    # KEEP THE LAST GOOD FILE WHEN A DOWNLOAD FAILS. Without box scores there are no names, and the
    # page matches by name; without a season's play-by-play the file silently loses that season.
    # Both happened on 2026-12-01 ("HTTP Error 618: jwt:expired") and the Q1 tab went blank.
    dest = os.path.join(a.out, 'quarters.json')
    if os.path.exists(dest):
        try:
            prev = json.load(open(dest))
        except Exception:
            prev = None
        if prev and prev.get('players'):
            lost = [s for s in (prev.get('seasons') or []) if s not in done and s not in dropped]
            if missed or lost:
                print('quarters: download failed for %s%s - keeping the existing file'
                      % (', '.join(sorted(set(missed))) or 'none',
                         ('; would lose ' + ', '.join(lost)) if lost else ''))
                return
    os.makedirs(a.out, exist_ok=True)
    out = {'seasons': done, 'periods': list(PERIODS), 'minGames': a.min_games,
           'updated': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%MZ'),
           'source': 'ESPN play-by-play via sportsdataverse-data',
           'players': rows}
    if mcheck[0]:
        out['minutesCheck'] = {'playerGames': mcheck[0], 'skippedGames': mcheck[2],
                               'avgGapMin': round(mcheck[1] / mcheck[0] / 60.0, 2),
                               'nowSeason': done[-1]}
        print('  minutes check: %d player-games, average gap to the box score %.2f min'
              % (mcheck[0], mcheck[1] / mcheck[0] / 60.0))
    with open(os.path.join(a.out, 'quarters.json'), 'w') as fh:
        json.dump(out, fh, separators=(',', ':'))
    print('  wrote quarters.json - %d player-period rows' % len(rows))
    q1 = sorted([r for r in rows if r['period'] == 1], key=lambda r: -r['points'])[:5]
    for r in q1:
        print('    Q1  %-24s %-4s %5.1f pts  %4.1f reb  %4.1f ast  (%d games)'
              % (r['name'], r['team'], r['points'], r['rebounds'], r['assists'], r['games']))


if __name__ == '__main__':
    main()
